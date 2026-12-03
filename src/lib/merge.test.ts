import { describe, expect, it } from 'vitest'
import type { AppData, Block, DayKey } from './types'
import { deepEqual, mergeDocs } from './merge'
import { rolloverIfNeeded, weekStart } from './week'

const todo = (id: string, text: string, extra: Partial<Block> = {}): Block => ({ id, type: 'todo', text, done: false, ...extra })

const days = (over: Partial<Record<DayKey, Block[]>> = {}) => ({
  mon: [],
  tue: [],
  wed: [],
  thu: [],
  fri: [],
  weekend: [],
  notes: [],
  ...over,
})

function doc(over: Partial<AppData> = {}): AppData {
  return {
    version: 1,
    updatedAt: 1000,
    week: { id: 'w1', start: weekStart(), days: days() },
    archive: [],
    lists: [{ id: 'p1', name: 'Icebox', kind: 'doc', items: [] }],
    folders: [],
    routines: [],
    settings: { accent: 'iris', theme: 'system' },
    ...over,
  }
}

const clone = <T>(x: T): T => structuredClone(x)
const ids = (blocks: Block[] | undefined) => (blocks ?? []).map((b) => b.id)
const texts = (blocks: Block[] | undefined) => (blocks ?? []).map((b) => b.text)

/** Every block id in the document, to check nothing appears twice. */
function allIds(d: AppData): string[] {
  const out: string[] = []
  const walk = (blocks: Block[] | undefined) => {
    for (const b of blocks ?? []) {
      out.push(b.id)
      walk(b.children)
    }
  }
  for (const w of [d.week, ...d.archive]) for (const k of Object.keys(w.days) as DayKey[]) walk(w.days[k])
  for (const l of d.lists) {
    walk(l.items)
    for (const e of l.entries ?? []) walk(e.blocks)
    walk(l.template)
    for (const c of l.columns ?? []) walk(c.blocks)
    for (const bs of Object.values(l.schedule ?? {})) walk(bs)
  }
  return out
}

const unique = (xs: string[]) => new Set(xs).size === xs.length

describe('mergeDocs', () => {
  it('keeps edits made on different days on both devices', () => {
    const base = doc({ week: { id: 'w1', start: weekStart(), days: days({ mon: [todo('a', 'Plan')], tue: [todo('b', 'Write')] }) } })
    const local = clone(base)
    local.updatedAt = 2000
    local.week.days.mon.push(todo('c', 'Call mum'))
    const remote = clone(base)
    remote.updatedAt = 3000
    remote.week.days.tue[0].done = true
    const out = mergeDocs(base, local, remote)
    expect(ids(out.week.days.mon)).toEqual(['a', 'c'])
    expect(out.week.days.tue[0].done).toBe(true)
  })

  it('follows a block moved on one device and edited on the other, without doubling it', () => {
    const base = doc({ week: { id: 'w1', start: weekStart(), days: days({ tue: [todo('x', 'Ship it'), todo('y', 'Other')] }) } })
    const local = clone(base)
    local.updatedAt = 2000
    local.week.days.wed = [local.week.days.tue.shift()!]
    const remote = clone(base)
    remote.updatedAt = 3000
    remote.week.days.tue[0].text = 'Ship it today'
    const out = mergeDocs(base, local, remote)
    expect(ids(out.week.days.tue)).toEqual(['y'])
    expect(texts(out.week.days.wed)).toEqual(['Ship it today'])
    expect(unique(allIds(out))).toBe(true)
  })

  it('lets a deletion stand when the other side left the block alone, but not when it edited it', () => {
    const base = doc({ week: { id: 'w1', start: weekStart(), days: days({ mon: [todo('a', 'A'), todo('b', 'B')] }) } })
    const local = clone(base)
    local.updatedAt = 2000
    local.week.days.mon = [] // deleted both
    const remote = clone(base)
    remote.updatedAt = 3000
    remote.week.days.mon[1].text = 'B, revised'
    const out = mergeDocs(base, local, remote)
    expect(texts(out.week.days.mon)).toEqual(['B, revised'])
  })

  it('keeps additions from both sides in a sensible order', () => {
    const base = doc({ week: { id: 'w1', start: weekStart(), days: days({ mon: [todo('a', 'A'), todo('b', 'B')] }) } })
    const local = clone(base)
    local.updatedAt = 2000
    local.week.days.mon.splice(1, 0, todo('l', 'after A, local'))
    const remote = clone(base)
    remote.updatedAt = 3000
    remote.week.days.mon.push(todo('r', 'at the end, remote'))
    const out = mergeDocs(base, local, remote)
    expect(ids(out.week.days.mon)).toEqual(['a', 'l', 'b', 'r'])
  })

  it('gives a field both sides changed to the newer document', () => {
    const base = doc({ week: { id: 'w1', start: weekStart(), days: days({ mon: [todo('a', 'A')] }) } })
    const local = clone(base)
    local.updatedAt = 5000
    local.week.days.mon[0].text = 'A from the laptop'
    const remote = clone(base)
    remote.updatedAt = 3000
    remote.week.days.mon[0].text = 'A from the phone'
    remote.week.days.mon[0].done = true
    const out = mergeDocs(base, local, remote)
    expect(out.week.days.mon[0].text).toBe('A from the laptop')
    // The other side's change to a different field still lands.
    expect(out.week.days.mon[0].done).toBe(true)
  })

  it('merges nested children with their parent', () => {
    const base = doc({
      week: {
        id: 'w1',
        start: weekStart(),
        days: days({ mon: [{ id: 't', type: 'toggle', text: 'Errands', children: [todo('c1', 'Milk')] }] }),
      },
    })
    const local = clone(base)
    local.updatedAt = 2000
    local.week.days.mon[0].collapsed = true
    const remote = clone(base)
    remote.updatedAt = 3000
    remote.week.days.mon[0].children!.push(todo('c2', 'Bread'))
    const out = mergeDocs(base, local, remote)
    expect(out.week.days.mon[0].collapsed).toBe(true)
    expect(ids(out.week.days.mon[0].children)).toEqual(['c1', 'c2'])
  })

  it('lands a stale edit in the archived week after the other device rolled over', () => {
    const old = '2026-08-31'
    const base = doc({ week: { id: 'wold', start: old, days: days({ tue: [todo('a', 'A'), todo('b', 'B', { done: true })] }) } })
    const remote = { ...rolloverIfNeeded(clone(base)), updatedAt: 3000 }
    expect(remote.week.start).not.toBe(old)
    const local = clone(base)
    local.updatedAt = 2000
    local.week.days.tue[0].text = 'A, edited late'
    const out = mergeDocs(base, local, remote)
    expect(out.week.start).toBe(remote.week.start)
    expect(out.archive).toHaveLength(1)
    expect(texts(out.archive[0].days.tue)).toEqual(['A, edited late', 'B'])
    // The carried copy in Notes is the one the rollover made.
    expect(texts(out.week.days.notes)).toEqual(['A'])
    expect(unique(allIds(out))).toBe(true)
  })

  it('does not double carried items when both devices rolled the week over', () => {
    const old = '2026-08-31'
    const base = doc({
      week: { id: 'wold', start: old, days: days({ mon: [todo('a', 'A')], notes: [todo('n', 'Note')] }) },
      routines: [{ id: 'r1', text: 'Stretch', repeat: 'weekdays' }],
    })
    const local = { ...rolloverIfNeeded(clone(base)), updatedAt: 2000 }
    const remoteSrc = clone(base)
    remoteSrc.week.days.mon.push(todo('b', 'B'))
    const remote = { ...rolloverIfNeeded(remoteSrc), updatedAt: 3000 }
    const out = mergeDocs(base, local, remote)
    expect(out.archive).toHaveLength(1)
    expect(texts(out.week.days.notes)).toEqual(['Note', 'A', 'B'])
    expect(out.week.days.mon.filter((b) => b.routineId)).toHaveLength(1)
    expect(unique(allIds(out))).toBe(true)
  })

  it('keeps everything from both sides when there is no base', () => {
    const local = doc({ updatedAt: 2000, week: { id: 'w1', start: weekStart(), days: days({ mon: [todo('a', 'A')] }) } })
    const remote = doc({ updatedAt: 3000, week: { id: 'w1', start: weekStart(), days: days({ mon: [todo('b', 'B')] }) } })
    remote.lists.push({ id: 'p2', name: 'Trips', kind: 'doc', items: [todo('t', 'Pack')] })
    const out = mergeDocs(null, local, remote)
    expect(ids(out.week.days.mon).sort()).toEqual(['a', 'b'])
    expect(out.lists.map((l) => l.id)).toEqual(['p1', 'p2'])
    expect(texts(out.lists[1].items)).toEqual(['Pack'])
  })

  it('keeps API keys from this device only', () => {
    const base = doc()
    const local = clone(base)
    local.updatedAt = 2000
    local.settings.anthropicKey = 'sk-local'
    const remote = clone(base)
    remote.updatedAt = 3000
    remote.settings.accent = '#123456'
    remote.settings.anthropicKey = 'sk-other'
    const out = mergeDocs(base, local, remote)
    expect(out.settings.accent).toBe('#123456')
    expect(out.settings.anthropicKey).toBe('sk-local')
  })

  it('merges page changes: a rename here, a new page and a folder move there', () => {
    const base = doc({ folders: [{ id: 'f1', name: 'Work' }] })
    const local = clone(base)
    local.updatedAt = 2000
    local.lists[0].name = 'Someday'
    const remote = clone(base)
    remote.updatedAt = 3000
    remote.lists[0].folderId = 'f1'
    remote.lists.push({ id: 'p2', name: 'Reading', kind: 'doc', items: [todo('r', 'Dune')] })
    remote.order = ['p2', 'f1']
    const out = mergeDocs(base, local, remote)
    expect(out.lists[0]).toMatchObject({ id: 'p1', name: 'Someday', folderId: 'f1' })
    expect(out.lists[1].id).toBe('p2')
    expect(out.order).toEqual(['p2', 'f1'])
  })

  it('handles journal entries, board columns and social schedules', () => {
    const base = doc({
      lists: [
        { id: 'j', name: 'Journal', kind: 'journal', items: [], entries: [{ id: 'e1', date: '2026-09-10', blocks: [todo('jb', 'Grateful')] }] },
        { id: 'b', name: 'Board', kind: 'board', items: [], columns: [{ id: 'c1', name: 'Todo', blocks: [todo('card', 'Card')] }, { id: 'c2', name: 'Done', blocks: [] }] },
        { id: 's', name: 'Social', kind: 'social', items: [], schedule: {} },
      ],
    })
    const local = clone(base)
    local.updatedAt = 2000
    local.lists[0].entries!.unshift({ id: 'e2', date: '2026-09-11', blocks: [todo('jb2', 'Today')] })
    local.lists[1].columns![1].blocks.push(local.lists[1].columns![0].blocks.pop()!) // card moved to Done
    const remote = clone(base)
    remote.updatedAt = 3000
    remote.lists[0].entries![0].blocks[0].text = 'Grateful for rain'
    remote.lists[2].schedule!['2026-09-15'] = [todo('post', 'Launch thread')]
    const out = mergeDocs(base, local, remote)
    const [journal, board, social] = out.lists
    expect(journal.entries!.map((e) => e.id)).toEqual(['e2', 'e1'])
    expect(texts(journal.entries![1].blocks)).toEqual(['Grateful for rain'])
    expect(ids(board.columns![0].blocks)).toEqual([])
    expect(ids(board.columns![1].blocks)).toEqual(['card'])
    expect(texts(social.schedule!['2026-09-15'])).toEqual(['Launch thread'])
  })

  it('drops a block whose page was deleted on the other device unless it had somewhere to go back to', () => {
    const base = doc({ lists: [{ id: 'p1', name: 'Icebox', kind: 'doc', items: [todo('a', 'A')] }, { id: 'p2', name: 'Old', kind: 'doc', items: [] }] })
    const local = clone(base)
    local.updatedAt = 2000
    local.lists[1].items.push(local.lists[0].items.pop()!) // moved A into Old
    const remote = clone(base)
    remote.updatedAt = 3000
    remote.lists.splice(1, 1) // deleted Old
    const out = mergeDocs(base, local, remote)
    expect(out.lists.map((l) => l.id)).toEqual(['p1'])
    expect(ids(out.lists[0].items)).toEqual(['a'])
  })

  it('is a no-op when only one side changed', () => {
    const base = doc({ week: { id: 'w1', start: weekStart(), days: days({ mon: [todo('a', 'A')] }) } })
    const local = clone(base)
    local.updatedAt = 2000
    local.week.days.mon[0].text = 'A!'
    const strip = (d: AppData) => {
      const { updatedAt: _s, ...rest } = d
      void _s
      return rest
    }
    expect(deepEqual(strip(mergeDocs(base, local, base)), strip(local))).toBe(true)
    expect(deepEqual(strip(mergeDocs(base, base, local)), strip(local))).toBe(true)
    expect(deepEqual(strip(mergeDocs(base, base, base)), strip(base))).toBe(true)
  })
})
