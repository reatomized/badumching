import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  const mem = new Map<string, string>()
  Object.assign(globalThis, {
    localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) },
  })
})
vi.mock('./text', () => {
  const plainText = (html: string) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
  return { plainText, textLength: (h: string) => plainText(h).length, isBlankHtml: (h: string) => plainText(h) === '', looksLikeUrl: () => false, normalizeUrl: (s: string) => s }
})

import { useStore } from './store'
import { parseISODate } from './week'
import type { DayKey, Meeting } from './types'

const days = () => useStore.getState().data.week.days
const titles = (k: DayKey) => days()[k].map((b) => b.text.replace(/<[^>]+>/g, '').replace(/^\S+(\s[AP]M)?\s/, ''))
/** A meeting on the nth day of the week on the board (0 = Monday), at an hour. */
const meeting = (id: string, title: string, offset: number, hour = 10): Meeting => {
  const start = parseISODate(useStore.getState().data.week.start)
  start.setDate(start.getDate() + offset)
  start.setHours(hour, 0, 0, 0)
  return { id, title, start, end: new Date(start.getTime() + 30 * 60_000), allDay: false }
}

beforeEach(() => {
  const s = useStore.getState()
  s.replaceData({ ...s.data, week: { ...s.data.week, days: { mon: [], tue: [], wed: [], thu: [], fri: [], weekend: [], notes: [] } } })
})

describe('addMeetings', () => {
  it('moves a rescheduled meeting to its new day instead of adding it twice', () => {
    const s = useStore.getState()
    expect(s.addMeetings([meeting('e1', 'Design review', 1)])).toBe(1)
    expect(s.addMeetings([meeting('e1', 'Design review', 3, 14)])).toBe(0)
    expect(titles('tue')).toEqual([])
    expect(titles('thu')).toEqual(['Design review'])
    expect(days().thu[0].text).toMatch(/^<b>(2|14)[:.]00/)
  })

  it('leaves a meeting the user moved by hand where it was put, without a second copy', () => {
    const s = useStore.getState()
    s.addMeetings([meeting('e1', 'Design review', 1)])
    const block = days().tue[0]
    s.moveMany([{ id: block.id, loc: { kind: 'day', day: 'tue' } }], { kind: 'day', day: 'notes' })
    expect(s.addMeetings([meeting('e1', 'Design review', 1)])).toBe(0)
    expect(titles('tue')).toEqual([])
    expect(titles('notes')).toEqual(['Design review'])
    // Rescheduled after that: the time follows the calendar, the block stays where the user put it.
    s.addMeetings([meeting('e1', 'Design review', 3, 14)])
    expect(titles('thu')).toEqual([])
    expect(days().notes[0].text).toMatch(/^<b>(2|14)[:.]00/)
  })

  it('does not duplicate a meeting imported before days were kept', () => {
    const s = useStore.getState()
    s.insertBlocks({ kind: 'day', day: 'wed' }, undefined, [{ id: 'old', type: 'todo', done: false, text: '<b>10:00 AM</b> Standup', eventId: 'e2' }], undefined, false)
    expect(s.addMeetings([meeting('e2', 'Standup', 0)])).toBe(0)
    expect(days().mon).toEqual([])
    expect(days().wed).toHaveLength(1)
  })
})
