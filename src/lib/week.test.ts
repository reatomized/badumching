import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AppData, Block, DayKey, Routine, Week } from './types'
import { canStartNextWeek, dealAcross, earlyRollover, nextWeekStart, repeatLabel, rolloverIfNeeded, stableId, stampRoutines, trimRoutine, weekdaysAhead } from './week'

const todo = (id: string, text: string, extra: Partial<Block> = {}): Block => ({ id, type: 'todo', text, done: false, ...extra })

const days = (over: Partial<Record<DayKey, Block[]>> = {}): Week['days'] => ({
  mon: [],
  tue: [],
  wed: [],
  thu: [],
  fri: [],
  weekend: [],
  notes: [],
  ...over,
})

const week = (id: string, start: string, over: Partial<Record<DayKey, Block[]>> = {}): Week => ({ id, start, days: days(over) })

/** The week of Monday 2026-09-07, mid-flight: some done, some open, one thing on the weekend. */
function data(start = '2026-09-07'): AppData {
  return {
    version: 1,
    week: week('w1', start, {
      mon: [todo('a', 'Screen candidates', { done: true }), todo('b', 'Debrief')],
      thu: [todo('c', 'Write tests', { carries: 1 })],
      weekend: [todo('d', 'Groceries')],
      notes: [todo('e', 'Intro chat'), todo('f', 'Old thing', { done: true })],
    }),
    archive: [{ ...week('w0', '2026-08-31'), reviewed: true }],
    lists: [],
    folders: [],
    routines: [{ id: 'r1', text: 'Inbox', repeat: 'weekdays' }],
    settings: { accent: 'iris', theme: 'system' },
  }
}

const sat = new Date(2026, 8, 12, 10)
const sun = new Date(2026, 8, 13, 21)
const fri = new Date(2026, 8, 11, 17)
const mon = new Date(2026, 8, 14, 9)

afterEach(() => vi.useRealTimers())

describe('nextWeekStart', () => {
  it('is the Monday after the week containing the date', () => {
    expect(nextWeekStart(sat)).toBe('2026-09-14')
    expect(nextWeekStart(sun)).toBe('2026-09-14')
    expect(nextWeekStart(mon)).toBe('2026-09-21')
  })
})

describe('canStartNextWeek', () => {
  it('is only offered on the weekend, while the board still shows the week that is ending', () => {
    expect(canStartNextWeek(data(), fri)).toBe(false)
    expect(canStartNextWeek(data(), sat)).toBe(true)
    expect(canStartNextWeek(data(), sun)).toBe(true)
    // Next week is already up.
    expect(canStartNextWeek(data('2026-09-14'), sun)).toBe(false)
    // The board is behind the calendar; the ordinary rollover has to catch it up first.
    expect(canStartNextWeek(data('2026-08-31'), sat)).toBe(false)
  })
})

describe('earlyRollover', () => {
  it('leaves the data alone outside the weekend', () => {
    const d = data()
    expect(earlyRollover(d, fri)).toBe(d)
    // Next week is already up: nothing more to start.
    const up = data('2026-09-14')
    expect(earlyRollover(up, sat)).toBe(up)
  })

  it('archives the week untouched, opens next week and carries the leftovers into Notes', () => {
    const d = data()
    const out = earlyRollover(d, sat)
    expect(out.week.start).toBe('2026-09-14')
    expect(out.week.id).toBe(stableId('week:2026-09-14'))
    // The old week is archived as it was, with its review open.
    expect(out.archive[0]).toBe(d.week)
    expect(out.archive[0].reviewed).toBeUndefined()
    expect(out.archive[1].id).toBe('w0')
    // Open to-dos from the days, the weekend's included, wait in Notes marked carried; done ones are gone.
    const notes = out.week.days.notes.map((b) => [b.text, b.carried ?? false, b.carries ?? 0])
    expect(notes).toEqual([
      ['Intro chat', false, 1],
      ['Debrief', true, 1],
      ['Write tests', true, 2],
      ['Groceries', true, 1],
    ])
    // Routines are stamped on the new week's weekdays.
    expect(out.week.days.mon.map((b) => b.routineId)).toEqual(['r1'])
    expect(out.week.days.weekend).toEqual([])
  })

  it('produces exactly what the Monday rollover would, so two devices merge instead of doubling', () => {
    const d = data()
    const early = earlyRollover(d, sun)
    vi.useFakeTimers()
    vi.setSystemTime(mon)
    const late = rolloverIfNeeded(d)
    expect(late).toEqual(early)
  })
})

describe('weekdaysAhead', () => {
  it('runs from today to Friday mid-week', () => {
    expect(weekdaysAhead('2026-09-07', new Date(2026, 8, 9, 15))).toEqual(['wed', 'thu', 'fri'])
  })

  it('is the whole week on Monday and just Friday on Friday', () => {
    expect(weekdaysAhead('2026-09-07', new Date(2026, 8, 7, 8))).toEqual(['mon', 'tue', 'wed', 'thu', 'fri'])
    expect(weekdaysAhead('2026-09-07', new Date(2026, 8, 11, 23))).toEqual(['fri'])
  })

  it('is empty on the weekend while the board still shows the week ending', () => {
    expect(weekdaysAhead('2026-09-07', new Date(2026, 8, 12))).toEqual([])
    expect(weekdaysAhead('2026-09-07', new Date(2026, 8, 13))).toEqual([])
  })

  it('is all five once next week is up early', () => {
    expect(weekdaysAhead('2026-09-14', new Date(2026, 8, 12))).toEqual(['mon', 'tue', 'wed', 'thu', 'fri'])
  })
})

describe('dealAcross', () => {
  /** A fixed sequence stands in for Math.random, so the shuffle is repeatable. */
  const fixed = (...seq: number[]) => {
    let i = 0
    return () => seq[i++ % seq.length]
  }

  it('gives every day one before any day gets a second', () => {
    const days = ['mon', 'tue', 'wed'] as const
    const out = dealAcross(days, 7, fixed(0.1, 0.7, 0.4, 0.9, 0.2))
    expect(out).toHaveLength(7)
    const count = (d: string) => out.filter((x) => x === d).length
    expect([count('mon'), count('tue'), count('wed')].sort()).toEqual([2, 2, 3])
    expect(new Set(out.slice(0, 3)).size).toBe(3)
    expect(new Set(out.slice(3, 6)).size).toBe(3)
  })

  it('shuffles, so the first item does not always go to Monday', () => {
    const days = ['mon', 'tue', 'wed', 'thu', 'fri'] as const
    const firsts = new Set(Array.from({ length: 40 }, (_, i) => dealAcross(days, 1, fixed((i * 0.37) % 1, (i * 0.61) % 1, (i * 0.83) % 1))[0]))
    expect(firsts.size).toBeGreaterThan(1)
  })

  it('is empty with no days or nothing to deal', () => {
    expect(dealAcross([], 3)).toEqual([])
    expect(dealAcross(['mon'], 0)).toEqual([])
  })
})

describe('routines on chosen days', () => {
  const inbox: Routine = { id: 'r1', text: 'Inbox', repeat: 'weekdays' }
  const gym: Routine = { id: 'r2', text: 'Gym', repeat: 'custom', days: ['mon', 'wed', 'weekend'] }

  it('stamps a weekday routine on Monday to Friday and a custom one on its days only', () => {
    const w = stampRoutines(week('w', '2026-09-07'), [inbox, gym])
    const on = (k: DayKey) => w.days[k].map((b) => b.routineId)
    expect(on('mon')).toEqual(['r1', 'r2'])
    expect(on('tue')).toEqual(['r1'])
    expect(on('wed')).toEqual(['r1', 'r2'])
    expect(on('fri')).toEqual(['r1'])
    expect(on('weekend')).toEqual(['r2'])
    expect(on('notes')).toEqual([])
  })

  it('takes a rescheduled routine off the days it left, keeping ticked-off copies as plain to-dos', () => {
    const w = stampRoutines(week('w', '2026-09-07'), [gym])
    w.days.mon = w.days.mon.map((b) => ({ ...b, done: true }))
    const moved: Routine = { ...gym, days: ['wed', 'fri'] }
    const out = stampRoutines(trimRoutine(w, moved), [moved])
    expect(out.days.mon.map((b) => [b.text, b.done, b.routineId])).toEqual([['Gym', true, undefined]])
    expect(out.days.weekend).toEqual([])
    expect(out.days.wed.map((b) => b.routineId)).toEqual(['r2'])
    expect(out.days.fri.map((b) => b.routineId)).toEqual(['r2'])
  })

  it('names the schedule', () => {
    expect(repeatLabel(inbox)).toBe('every weekday')
    expect(repeatLabel({ ...gym, days: ['fri', 'mon', 'tue', 'wed', 'thu'] })).toBe('every weekday')
    expect(repeatLabel({ ...gym, days: ['wed'] })).toBe('every Wednesday')
    expect(repeatLabel({ ...gym, days: ['weekend'] })).toBe('every weekend')
    expect(repeatLabel(gym)).toBe('on Mon, Wed, weekend')
    expect(repeatLabel({ ...gym, days: ['mon', 'tue', 'wed', 'thu', 'fri', 'weekend'] })).toBe('every day')
  })
})
