import type { AppData, Block, DayKey, List, Week } from './types'
import { DAY_KEYS } from './types'
import type { Loc, View } from './store'
import { plainText } from './text'
import { formatWeekRange, formatWeekShort, parseISODate } from './week'

/**
 * The ⌘K index: everything in the planner as flat rows a person can type
 * towards. Built from the whole document each time the palette opens; the
 * document is small enough that this stays instant.
 */

export type EntryIcon = 'todo' | 'text' | 'page' | 'journal' | 'board' | 'gantt' | 'social' | 'week' | 'task' | 'cmd'

export interface Entry {
  id: string
  kind: 'block' | 'page' | 'week' | 'task' | 'command'
  /** What the row shows. */
  title: string
  /** Where it lives, e.g. "Tuesday · this week". */
  where: string
  /** Results are grouped under this. */
  section: string
  /** Searchable text that isn't shown (board card fields). */
  extra?: string
  /** Newer and nearer things win ties. */
  weight: number
  icon: EntryIcon
  done?: boolean
  view?: View
  blockId?: string
  /** Live blocks only: where the block lives, for expanding a collapsed toggle above it. */
  loc?: Loc
  /** Enclosing blocks, nearest first: opened on the way in, or scrolled to if the block itself is hidden. */
  ancestors?: { id: string; parentId?: string; collapsed: boolean }[]
  command?: string
}

export interface Group {
  section: string
  entries: Entry[]
}

const DAY_LABEL: Record<DayKey, string> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  weekend: 'Weekend',
  notes: 'Notes',
}

const KIND_LABEL: Record<NonNullable<List['kind']>, string> = {
  list: 'Page',
  doc: 'Page',
  journal: 'Journal',
  board: 'Board',
  gantt: 'Gantt',
  social: 'Social',
}

const ISO = /^\d{4}-\d{2}-\d{2}$/

function shortDate(iso: string): string {
  const d = parseISODate(iso)
  const thisYear = d.getFullYear() === new Date().getFullYear()
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(thisYear ? {} : { year: 'numeric' }) })
}

/** Every block with text, at any depth, with the chain of blocks above it. */
function walk(
  blocks: Block[],
  fn: (b: Block, ancestors: Entry['ancestors']) => void,
  ancestors: NonNullable<Entry['ancestors']> = [],
) {
  for (const b of blocks) {
    fn(b, ancestors)
    if (b.children?.length) {
      const parentId = ancestors[0]?.id
      walk(b.children, fn, [{ id: b.id, parentId, collapsed: b.type === 'toggle' && !!b.collapsed }, ...ancestors])
    }
  }
}

const iconFor = (b: Block): EntryIcon => (b.type === 'todo' ? 'todo' : 'text')

export function buildIndex(data: AppData): Entry[] {
  const out: Entry[] = []

  const addBlocks = (
    blocks: Block[],
    make: (b: Block) => Omit<Entry, 'id' | 'kind' | 'title' | 'icon' | 'done' | 'blockId' | 'ancestors' | 'extra'>,
    loc?: Loc,
  ) =>
    walk(blocks, (b, ancestors) => {
      const title = plainText(b.text)
      const extra = b.fields ? Object.values(b.fields).map(plainText).filter(Boolean).join(' ') : ''
      if (!title && !extra) return
      out.push({
        id: `b:${b.id}`,
        kind: 'block',
        title: title || '(untitled card)',
        icon: iconFor(b),
        done: b.type === 'todo' ? b.done : undefined,
        blockId: b.id,
        extra: extra || undefined,
        loc,
        ancestors,
        ...make(b),
      })
    })

  // Commands and places first: they are what an empty query shows.
  out.push({ id: 'cmd:week', kind: 'command', command: 'week', title: 'Go to this week', where: '', section: 'Commands', weight: 95, icon: 'cmd' })
  if (data.archive.length) {
    out.push({ id: 'cmd:review', kind: 'command', command: 'review', title: 'Review last week', where: '', section: 'Commands', weight: 94, icon: 'cmd' })
  }
  out.push(
    { id: 'cmd:light', kind: 'command', command: 'theme:light', title: 'Theme: light', where: '', section: 'Commands', weight: 90, icon: 'cmd' },
    { id: 'cmd:dark', kind: 'command', command: 'theme:dark', title: 'Theme: dark', where: '', section: 'Commands', weight: 90, icon: 'cmd' },
    { id: 'cmd:auto', kind: 'command', command: 'theme:system', title: 'Theme: match the system', where: '', section: 'Commands', weight: 89, icon: 'cmd' },
  )

  for (const l of data.lists) {
    const kind = l.kind ?? 'doc'
    const folder = l.folderId ? data.folders.find((f) => f.id === l.folderId)?.name : undefined
    out.push({
      id: `p:${l.id}`,
      kind: 'page',
      title: l.name,
      where: folder ? `${KIND_LABEL[kind]} · ${folder}` : KIND_LABEL[kind],
      section: 'Pages',
      weight: 85,
      icon: kind === 'doc' || kind === 'list' ? 'page' : kind,
      view: { name: 'list', listId: l.id },
    })
  }

  data.archive.forEach((w, i) => {
    out.push({
      id: `w:${w.id}`,
      kind: 'week',
      title: `Week of ${formatWeekShort(w.start)}`,
      where: formatWeekRange(w.start),
      section: 'Past weeks',
      weight: 70 - i,
      icon: 'week',
      view: { name: 'archive', weekId: w.id },
    })
  })

  // This week's blocks.
  for (const day of DAY_KEYS) {
    addBlocks(
      data.week.days[day],
      () => ({ where: `${DAY_LABEL[day]} · this week`, section: 'This week', weight: 100, view: { name: 'week' } }),
      { kind: 'day', day },
    )
  }

  // What lives on pages, grouped under each page's name.
  for (const l of data.lists) {
    const kind = l.kind ?? 'doc'
    const view: View = { name: 'list', listId: l.id }
    if (kind === 'journal') {
      for (const e of l.entries ?? []) {
        addBlocks(
          e.blocks,
          () => ({ where: `${l.name} · ${shortDate(e.date)}`, section: l.name, weight: 80, view }),
          { kind: 'entry', listId: l.id, entryId: e.id },
        )
      }
      continue
    }
    if (kind === 'board') {
      for (const c of l.columns ?? []) {
        addBlocks(
          c.blocks,
          () => ({ where: `${l.name} · ${c.name}`, section: l.name, weight: 80, view }),
          { kind: 'column', listId: l.id, columnId: c.id },
        )
      }
      continue
    }
    if (kind === 'gantt') {
      for (const t of l.tasks ?? []) {
        if (!t.name.trim()) continue
        out.push({
          id: `t:${t.id}`,
          kind: 'task',
          title: t.name,
          where: `${l.name} · ${shortDate(t.start)} – ${shortDate(t.end)}`,
          section: l.name,
          weight: 80,
          icon: 'task',
          view,
        })
      }
    }
    if (kind === 'social') {
      for (const [slot, blocks] of Object.entries(l.schedule ?? {})) {
        const label = ISO.test(slot) ? shortDate(slot) : slot
        addBlocks(blocks, () => ({ where: `${l.name} · ${label}`, section: l.name, weight: 80, view }))
      }
    }
    // Docs, and the notes under a Gantt or Social page.
    addBlocks(l.items, () => ({ where: l.name, section: l.name, weight: 80, view }), { kind: 'list', listId: l.id })
  }

  // Archived weeks, newest first.
  data.archive.forEach((w: Week, i) => {
    const label = `Week of ${formatWeekShort(w.start)}`
    for (const day of DAY_KEYS) {
      addBlocks(w.days[day], () => ({
        where: `${DAY_LABEL[day]} · ${label}`,
        section: 'Past weeks',
        weight: 60 - i,
        view: { name: 'archive', weekId: w.id },
      }))
    }
  })

  return out
}

const MAX_RESULTS = 60

/** Rows for a query, grouped by section in order of their best match. */
export function search(entries: Entry[], query: string, pageNames: string[]): Group[] {
  const q = query.trim().toLowerCase()
  const tokens = q.split(/\s+/).filter(Boolean)

  let hits: Entry[]
  if (!tokens.length) {
    // Nothing typed: places to go, not everything ever written.
    hits = entries.filter((e) => e.kind !== 'block' && e.kind !== 'task').slice(0, 24)
  } else {
    hits = entries
      .map((e) => ({ e, score: score(e, q, tokens) }))
      .filter((h) => h.score > 0)
      .sort((a, b) => b.score - a.score || b.e.weight - a.e.weight)
      .slice(0, MAX_RESULTS)
      .map((h) => h.e)
    if (!pageNames.some((n) => n.toLowerCase() === q)) {
      hits.push({
        id: 'cmd:create',
        kind: 'command',
        command: 'create-page',
        title: `Create page “${query.trim()}”`,
        where: 'New page',
        section: 'Commands',
        weight: 0,
        icon: 'cmd',
      })
    }
  }

  const groups: Group[] = []
  for (const e of hits) {
    const g = groups.find((x) => x.section === e.section)
    if (g) g.entries.push(e)
    else groups.push({ section: e.section, entries: [e] })
  }
  return groups
}

/** 0 when a token is missing; otherwise higher for matches in the title, at its start, and on open items. */
function score(e: Entry, q: string, tokens: string[]): number {
  const title = e.title.toLowerCase()
  const rest = `${e.where} ${e.extra ?? ''}`.toLowerCase()
  let s = 0
  for (const t of tokens) {
    if (title.includes(t)) s += 3
    else if (rest.includes(t)) s += 1
    else return 0
  }
  // A small nudge for the phrase itself, so recency (weight) still decides between near-equal hits.
  if (title.startsWith(q)) s += 1.5
  else if (title.includes(q)) s += 1
  if (e.done === false) s += 0.5
  return s
}
