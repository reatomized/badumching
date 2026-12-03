import type { Block, BlockType, DayKey, GanttTask, List, Routine, RoutineDay, Theme, Week } from './types'
import { DAY_KEYS, GOAL_MARKERS, goalMarkerOf } from './types'
import { syncStatusAtom } from './sync'
import {
  newBlock,
  nextHue,
  panelRequestAtom,
  reviewOpenAtom,
  store,
  type BlockRef,
  type Loc,
} from './store'
import { goView, viewAtom } from './routes'
import { ACCENTS } from './accents'
import { canStartNextWeek, carryCount, dayDate, dealAcross, formatWeekRange, formatWeekShort, isWeekend, nextWeekStart, parseISODate, repeatLabel, reviewStats, routineDays, toISODate, weekdaysAhead, weekStart } from './week'
import {
  BEAT_KEYS,
  NEWSLETTER_LIKE,
  PLATFORMS_FIELD,
  STAGES,
  STATUS_FIELD,
  committed,
  laneBlocks,
  nextDayWithRoom,
  pageCounts,
  planCampaign,
  platformIds,
  scheduled,
  stageOf,
  stateOf,
  awaiting,
  weekCounts,
  weekTally,
  withStage,
  type BeatKey,
  type CampaignPlan,
  type Placed,
  type Stage,
} from './social'
import { SOURCE_FIELD, mineIdeas, minedSources, type Candidate } from './mine'
import { importWeekMeetings } from './calendar'
import { STARTER_TASKS, parseKickoffTasks, planKickoff, type KickoffTask } from './kickoff'
import { canHoldCalendar, holdsCalendar } from './months'
import { formatEstimate, parseEstimate, planForward, planWorkback, prevWorkingDay, workingDaysBetween, type PlannedTask, type WorkbackCard } from './workback'
import { plainText } from './text'
import { DEFAULT_DAY_HOURS, blockMinutes, dayLoad, formatLoad, formatMinutes, parseMinutes, totalMinutes } from './capacity'
import { describeBalance, goalBalance, goalById, goals as goalsOf, goalsPages, goalStats, readout, weekAlignment, weekLinks, type Goal } from './goals'

/**
 * WebMCP tools: the planner's actions exposed to browser agents through document.modelContext.
 * A progressive enhancement — nothing here changes how the app works without it.
 *
 * These are the definitions; `WebMcpTools` registers each one with the `use-webmcp-tool` hook,
 * which handles the browser lifecycle and turns thrown errors into `isError` results.
 *
 * Items are addressed by their text (or the short id that get_items shows), places by the day
 * name or page name a person would use, so an agent can pass what the user said straight through.
 */

type Args = Record<string, unknown>

export interface ToolSpec {
  name: string
  description: string
  inputSchema: object
  annotations?: { readOnlyHint?: boolean; untrustedContentHint?: boolean; consequentialHint?: boolean }
  /** Returns a short, agent-readable summary; throws a ToolError with what to do instead. */
  execute: (args: Args) => string | Promise<string>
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

const DAY_BY_NAME: Record<string, DayKey> = {
  monday: 'mon', mon: 'mon',
  tuesday: 'tue', tue: 'tue', tues: 'tue',
  wednesday: 'wed', wed: 'wed',
  thursday: 'thu', thu: 'thu', thur: 'thu', thurs: 'thu',
  friday: 'fri', fri: 'fri',
  weekend: 'weekend', saturday: 'weekend', sat: 'weekend', sunday: 'weekend', sun: 'weekend',
  notes: 'notes', note: 'notes',
}

/**
 * The days a routine should come back on, from a list or a comma-separated string of day names.
 * undefined → not given; [] → "weekdays" (Monday to Friday); otherwise the chosen days.
 */
function parseRoutineDays(input: unknown): RoutineDay[] | undefined {
  const raw = Array.isArray(input) ? input.map(String) : str(input).split(/[,/&+]|\band\b/)
  const names = raw.map((n) => n.trim().toLowerCase()).filter(Boolean)
  if (!names.length) return undefined
  if (names.length === 1 && /^(every ?)?weekdays?$|^mon(day)?\s*(to|-|–)\s*fri(day)?$/.test(names[0])) return []
  return names.map((n) => {
    const d = DAY_BY_NAME[n]
    if (!d || d === 'notes') throw new ToolError(`"${n}" is not a day. Use mon, tue, wed, thu, fri, or weekend; or "weekdays" for Monday to Friday.`)
    return d
  })
}

const BLOCK_TYPE: Record<string, BlockType> = {
  todo: 'todo', 'to-do': 'todo', task: 'todo',
  bullet: 'bullet',
  number: 'number', numbered: 'number', ol: 'number',
  heading: 'h2', h2: 'h2',
  title: 'h1', h1: 'h1',
  text: 'text', paragraph: 'text',
  goal: 'goal', objective: 'goal',
  divider: 'rule', rule: 'rule', hr: 'rule', separator: 'rule',
  calendar: 'calendar',
}

/** What edit_item can turn an item into, and from: the kinds that are a line of text. */
const EDITABLE_KINDS: BlockType[] = ['todo', 'bullet', 'number', 'h2', 'h1', 'text']

const MAX_OUTPUT = 1400

/** A tool problem the agent can act on: the message says what to do instead. */
export class ToolError extends Error {}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Block text is stored as HTML; agents get plain text. */
const plain = plainText

const shortId = (id: string) => id.slice(0, 6)

function dayKeyForToday(): DayKey {
  const dow = new Date().getDay()
  return dow === 0 || dow === 6 ? 'weekend' : DAY_KEYS[dow - 1]
}

/** Whether today falls inside the week on the board; false after a weekend head start, when next week is up already. */
function weekBegun(): boolean {
  return toISODate(new Date()) >= store.data.week.start
}

interface Place {
  label: string
  loc?: Loc
  list?: List
  /** Boards named without a column: every column, so lookups cover the whole board. */
  searchLocs?: { loc: Loc; label: string }[]
  /** Journals: the day asked for has no entry yet. Looking a place up never makes one; `openEntry` does, when something is about to be written. */
  missingEntry?: string
}

const ISO = /^\d{4}-\d{2}-\d{2}$/
/** A real calendar day written YYYY-MM-DD; 2026-02-31 is not one, though Date.parse would roll it into March. */
function isIsoDate(v: string): boolean {
  if (!ISO.test(v)) return false
  const t = Date.parse(`${v}T00:00:00Z`)
  return !isNaN(t) && new Date(t).toISOString().slice(0, 10) === v
}

/** The journal's entry for a day, started from the page's template when there is none yet. */
function openEntry(listId: string, day: string): Loc {
  const entries = () => store.data.lists.find((l) => l.id === listId)?.entries ?? []
  let entry = entries().find((e) => e.date === day)
  if (!entry) {
    const { addJournalEntry, updateEntryDate } = store
    addJournalEntry(listId)
    entry = entries()[0]
    if (entry && entry.date !== day) updateEntryDate(listId, entry.id, day)
  }
  if (!entry) throw new ToolError(`Couldn't open the ${day} entry.`)
  return { kind: 'entry', listId, entryId: entry.id }
}

function placeNames(): string {
  const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Weekend', 'Notes', 'today']
  const pages = store.data.lists.map((l) => l.name)
  return `days: ${days.join(', ')}; pages: ${pages.join(', ') || '(none)'}`
}

/** Turn what the user said ("Tuesday", "today", "Icebox") into a place items live. Reads only: nothing is created. */
function resolvePlace(where: string, column?: string, date?: string): Place {
  const q = where.trim().toLowerCase()
  if (!q) throw new ToolError(`Say where: ${placeNames()}.`)
  const { data } = store

  const dayKey = q === 'today' ? dayKeyForToday() : q === 'tomorrow' ? nextDay(dayKeyForToday()) : DAY_BY_NAME[q]
  if (dayKey) return { label: DAY_LABEL[dayKey], loc: { kind: 'day', day: dayKey } }

  const exact = data.lists.filter((l) => l.name.toLowerCase() === q)
  const partial = exact.length ? exact : data.lists.filter((l) => l.name.toLowerCase().includes(q))
  if (partial.length > 1) throw new ToolError(`Several pages match "${where}": ${partial.map((l) => l.name).join(', ')}. Use the full name.`)
  const list = partial[0]
  if (!list) throw new ToolError(`No day or page called "${where}". Choose from ${placeNames()}.`)

  const kind = list.kind ?? 'doc'
  if (kind === 'gantt') return { label: list.name, list }
  if (kind === 'board') {
    const cols = list.columns ?? []
    const col = column
      ? cols.find((c) => c.name.toLowerCase() === column.trim().toLowerCase()) ??
        cols.find((c) => c.name.toLowerCase().includes(column.trim().toLowerCase()))
      : cols[0]
    if (!col) throw new ToolError(`Board "${list.name}" has no column "${column}". Columns: ${cols.map((c) => c.name).join(', ')}.`)
    const colLoc = (c: { id: string; name: string }): Loc => ({ kind: 'column', listId: list.id, columnId: c.id })
    return {
      label: `${list.name} › ${col.name}`,
      loc: colLoc(col),
      list,
      searchLocs: column ? undefined : cols.map((c) => ({ loc: colLoc(c), label: `${list.name} › ${c.name}` })),
    }
  }
  if (kind === 'journal') {
    const named = date?.trim()
    const day = named || toISODate(new Date())
    if (!isIsoDate(day)) throw new ToolError('date must be written as YYYY-MM-DD.')
    const entries = list.entries ?? []
    const entryLoc = (id: string): Loc => ({ kind: 'entry', listId: list.id, entryId: id })
    const entry = entries.find((e) => e.date === day)
    const when = day === toISODate(new Date()) ? "today's entry" : day
    return {
      label: `${list.name} (${when})`,
      list,
      ...(entry ? { loc: entryLoc(entry.id) } : { missingEntry: day }),
      // With no day named, lookups cover every entry; additions still go to today's.
      searchLocs: named ? (entry ? undefined : []) : entries.map((e) => ({ loc: entryLoc(e.id), label: `${list.name} (${e.date})` })),
    }
  }
  if (kind === 'social') {
    // Posts live in the lanes or on days; lookups cover both, additions go to the lanes.
    const lanes: Loc = { kind: 'list', listId: list.id }
    const days = Object.keys(list.schedule ?? {})
      .sort()
      .map((date) => ({ loc: { kind: 'schedule', listId: list.id, date } as Loc, label: `${list.name} · ${date}` }))
    return { label: list.name, loc: lanes, list, searchLocs: [{ loc: lanes, label: `${list.name} › lanes` }, ...days] }
  }
  // A page that reads as a document. With a date, one day of its calendar; without, its lines, and
  // its days too for lookups, so an item on the calendar is found by name like any other.
  const own: Loc = { kind: 'list', listId: list.id }
  if (date?.trim()) {
    const day = date.trim()
    if (!isIsoDate(day)) throw new ToolError('date must be written as YYYY-MM-DD.')
    return { label: `${list.name} · ${day}`, loc: { kind: 'schedule', listId: list.id, date: day }, list }
  }
  const days = Object.keys(list.schedule ?? {})
    .sort()
    .map((d) => ({ loc: { kind: 'schedule', listId: list.id, date: d } as Loc, label: `${list.name} · ${d}` }))
  return { label: list.name, loc: own, list, searchLocs: days.length ? [{ loc: own, label: list.name }, ...days] : undefined }
}

/**
 * An item on a day of a page shows on the page's calendar, so a page without one gets a calendar at
 * its end when the first dated item lands. True when one was added; reads the page afresh, so several
 * items in one call add it once.
 */
function ensureCalendar(listId: string): boolean {
  const list = store.data.lists.find((l) => l.id === listId)
  if (!list || !canHoldCalendar(list) || holdsCalendar(list.items)) return false
  store.insertBlocks({ kind: 'list', listId }, undefined, [newBlock('calendar')], undefined, false)
  return true
}

const calendarNote = (names: string[]): string =>
  names.length ? ` ${names.join(', ')} had no calendar, so one went in at the end of the page.` : ''

function nextDay(key: DayKey): DayKey {
  const order: DayKey[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'weekend']
  const i = order.indexOf(key)
  return order[Math.min(i + 1, order.length - 1)]
}

/** Same container, compared by value. */
const sameLocLoose = (a: Loc, b: Loc) => JSON.stringify(a) === JSON.stringify(b)

function blocksAt(loc: Loc): Block[] {
  const { data } = store
  if (loc.kind === 'day') return data.week.days[loc.day]
  const list = data.lists.find((l) => l.id === loc.listId)
  if (!list) return []
  if (loc.kind === 'entry') return list.entries?.find((e) => e.id === loc.entryId)?.blocks ?? []
  if (loc.kind === 'template') return list.template ?? []
  if (loc.kind === 'column') return list.columns?.find((c) => c.id === loc.columnId)?.blocks ?? []
  if (loc.kind === 'schedule') return list.schedule?.[loc.date] ?? []
  return list.items
}

interface Found {
  ref: BlockRef
  block: Block
  where: string
}

function walk(blocks: Block[], loc: Loc, where: string, parentId: string | undefined, out: Found[]) {
  for (const b of blocks) {
    out.push({ ref: { id: b.id, loc, parentId }, block: b, where })
    if (b.children?.length) walk(b.children, loc, where, b.id, out)
  }
}

/** Every item in the week, or in one place. */
function allItems(place?: Place): Found[] {
  const out: Found[] = []
  if (place?.searchLocs) {
    for (const { loc, label } of place.searchLocs) walk(blocksAt(loc), loc, label, undefined, out)
    return out
  }
  if (place?.loc) {
    walk(blocksAt(place.loc), place.loc, place.label, undefined, out)
    return out
  }
  for (const day of DAY_KEYS) {
    const loc: Loc = { kind: 'day', day }
    walk(blocksAt(loc), loc, DAY_LABEL[day], undefined, out)
  }
  return out
}

/** Find one item by text (or short id); ambiguity and misses come back as instructions. */
function findItem(item: string, where?: string): Found {
  const place = where ? resolvePlace(where) : undefined
  return pickItem(item, allItems(place), place ? `on ${place.label}` : 'this week', place ? '' : ' Pages are searched only when you name one with "where".')
}

/** The ids get_items shows are six characters; anything shorter is read as text, so "ad" finds "Ad copy", not an id that starts that way. */
const ID_PREFIX_MIN = 4

/** One item out of a pool: by its whole id, its exact text, the start of its id, then part of its text. */
function pickItem(item: string, pool: Found[], scope: string, hint = ''): Found {
  const q = item.trim()
  if (!q) throw new ToolError('Say which item, by its text or the id from get_items.')
  const lower = q.toLowerCase()
  const tiers = [
    () => pool.filter((f) => f.block.id === q),
    () => pool.filter((f) => plain(f.block.text).toLowerCase() === lower),
    () => (lower.length >= ID_PREFIX_MIN ? pool.filter((f) => f.block.id.startsWith(lower)) : []),
    () => pool.filter((f) => plain(f.block.text).toLowerCase().includes(lower)),
  ]
  let hits: Found[] = []
  for (const tier of tiers) {
    hits = tier()
    if (hits.length) break
  }
  if (hits.length === 1) return hits[0]
  if (hits.length > 1) {
    const list = hits.slice(0, 6).map((f) => `"${plain(f.block.text)}" (${f.where}, id ${shortId(f.block.id)})`).join('; ')
    throw new ToolError(`"${q}" matches ${hits.length} items: ${list}. Use more of the text, the id, or say where it is.`)
  }
  const sample = pool.slice(0, 8).map((f) => `"${plain(f.block.text)}"`).join(', ')
  throw new ToolError(`No item matching "${q}" ${scope}. ${pool.length ? `Items there: ${sample}${pool.length > 8 ? ', …' : ''}.` : 'It is empty.'}${hint}`)
}

/** A page by name, optionally of one kind; misses list what exists. */
function pageByName(name: string, kind?: List['kind']): List {
  const q = name.trim().toLowerCase()
  const { data } = store
  const pool = kind ? data.lists.filter((l) => (l.kind ?? 'doc') === kind) : data.lists
  if (!q) {
    if (pool.length === 1) return pool[0]
    throw new ToolError(pool.length ? `Which page? ${pool.map((l) => l.name).join(', ')}.` : `There is no ${kind ?? ''} page yet. Use create_page first.`)
  }
  const list = pool.find((l) => l.name.toLowerCase() === q) ?? pool.find((l) => l.name.toLowerCase().includes(q))
  if (!list) throw new ToolError(pool.length ? `No ${kind ?? ''} page called "${name}". Pages: ${pool.map((l) => l.name).join(', ')}.` : `There is no ${kind ?? ''} page yet. Use create_page first.`)
  return list
}

function findTask(query: string, page?: string) {
  const list = pageByName(page ?? '', 'gantt')
  const q = query.trim().toLowerCase()
  if (!q) throw new ToolError('Say which task, by its name or the id from get_items.')
  const tasks = list.tasks ?? []
  const byId = tasks.filter((t) => t.id.startsWith(q))
  const exact = tasks.filter((t) => t.name.toLowerCase() === q)
  const hits = byId.length ? byId : exact.length ? exact : tasks.filter((t) => t.name.toLowerCase().includes(q))
  if (hits.length === 1) return { list, task: hits[0] }
  if (hits.length > 1) throw new ToolError(`"${query}" matches ${hits.length} tasks: ${hits.map((t) => `"${t.name}" (id ${shortId(t.id)})`).join(', ')}. Use the id.`)
  throw new ToolError(`No task matching "${query}" on ${list.name}. Tasks: ${tasks.map((t) => `"${t.name}"`).join(', ') || '(none)'}.`)
}

function describe(b: Block): string {
  if (b.type === 'rule') return '——— (divider)'
  if (b.type === 'calendar') return '[calendar] (its dated items are listed by day)'
  const t = plain(b.text) || '(empty)'
  const mark =
    b.type === 'todo' ? (b.done ? '[x]' : '[ ]') : b.type === 'bullet' ? '•' : b.type === 'number' ? '1.' : b.type === 'h1' || b.type === 'h2' ? '#' : b.type === 'image' ? '[image]' : b.type === 'table' ? '[table]' : b.type === 'goal' ? '◎' : '–'
  const { minutes, assumed } = blockMinutes(b)
  const goal = goalById(store.data, b.goalId)
  return `${mark} ${t}${minutes ? ` (${assumed ? '~' : ''}${formatMinutes(minutes)})` : ''}${goal ? ` [goal: ${goal.label}]` : ''}`
}

/** A goal by what the user called it; misses list what exists, and none at all says how to start. */
function resolveGoal(name: string): Goal {
  const q = name.trim().toLowerCase()
  const all = goalsOf(store.data)
  if (!all.length) {
    throw new ToolError('There are no goals yet. Open a page, press "Use for goals" in its header, and add Goal blocks to it (type / then Goal).')
  }
  if (!q) throw new ToolError(`Say which goal: ${all.map((g) => `"${g.label}"`).join(', ')}.`)
  const one = (hits: Goal[]) => (hits.length === 1 ? hits[0] : undefined)
  const exact = one(all.filter((g) => g.name.toLowerCase() === q)) ?? one(all.filter((g) => g.label.toLowerCase() === q))
  if (exact) return exact
  // Two pages with a "Launch" each: "Launch on Q4 plan", "Launch · Q4 plan" or "Launch (Q4 plan)" picks one.
  const qualified = /^(.+?)\s*(?:\((.+)\)|·\s*(.+)|\bon\s+(.+))$/.exec(q)
  if (qualified) {
    const goalName = qualified[1].trim()
    const pageName = (qualified[2] ?? qualified[3] ?? qualified[4]).trim()
    const onPage = one(all.filter((g) => g.name.toLowerCase() === goalName && g.page.toLowerCase().includes(pageName)))
    if (onPage) return onPage
  }
  const hits = all.filter((g) => g.label.toLowerCase().includes(q))
  if (hits.length === 1) return hits[0]
  if (hits.length > 1) {
    const shared = hits.some((g) => g.label !== g.name)
    throw new ToolError(
      `"${name}" matches ${hits.length} goals: ${hits.map((g) => `"${g.label}"`).join(', ')}. ${shared ? `Name the page too, like "${hits[0].name} on ${hits[0].page}".` : 'Use more of the name.'}`,
    )
  }
  throw new ToolError(`No goal matching "${name}". Goals: ${all.map((g) => `"${g.label}"`).join(', ')}.`)
}

/** " (5h of 8h, over by 1h: 3h meetings, 2h to-dos)" for a day with hours on it. */
function loadNote(blocks: Block[], capacity: number | null): string {
  const load = dayLoad(blocks)
  const total = totalMinutes(load)
  if (!total) return ''
  const cap = capacity ? ` of ${formatMinutes(capacity)}${total > capacity ? `, over by ${formatMinutes(total - capacity)}` : ''}` : ''
  const assumed = load.assumed ? `; ~ = ${formatMinutes(load.assumed)} assumed at 30m per meeting` : ''
  return ` (${formatLoad(load)}${cap}: ${formatMinutes(load.meetings)} meetings, ${formatMinutes(load.todos)} to-dos${assumed})`
}

/**
 * Keep any output inside the size agents handle comfortably. What does not fit is cut at the end of
 * a line, and the answer says how much is missing and how to get it, so a cut is never read as "that
 * was all".
 */
export function clipOutput(s: string): string {
  if (s.length <= MAX_OUTPUT) return s
  const room = MAX_OUTPUT - 190
  const lines = s.split('\n')
  const kept: string[] = []
  let size = 0
  for (const line of lines) {
    if (size + line.length + 1 > room) break
    kept.push(line)
    size += line.length + 1
  }
  const how = 'Ask for less at once to see the rest: one day or page (where), a date, a narrower query, or a lower limit.'
  if (!kept.length) {
    // One long line: cut between its items when it has them, else between words.
    const head = s.slice(0, room)
    const at = head.lastIndexOf(' · ')
    return `${at > room / 2 ? head.slice(0, at) : head.replace(/\s+\S*$/, '')}\n… cut here: the answer was too long to show whole. ${how}`
  }
  const left = lines.length - kept.length
  return `${kept.join('\n')}\n… cut here: ${left} more line${left === 1 ? '' : 's'} not shown. ${how}`
}

function cardById(list: List, id: string): Block | undefined {
  for (const c of list.columns ?? []) {
    const hit = c.blocks.find((b) => b.id === id)
    if (hit) return hit
  }
  return undefined
}

/** A card's estimate and what it waits for, for listings: ` · 3d · after "Sketch the idea"`. */
function cardMeta(list: List, b: Block): string {
  const parts: string[] = []
  for (const def of list.cardFields ?? []) {
    const v = b.fields?.[def.id]
    if (!v) continue
    if (def.type === 'estimate') {
      const days = parseEstimate(v)
      if (days != null) parts.push(formatEstimate(days))
    } else if (def.type === 'depends') {
      const names = v.split(',').map((id) => cardById(list, id)).filter((c): c is Block => !!c).map((c) => `"${plain(c.text)}"`)
      if (names.length) parts.push(`after ${names.join(', ')}`)
    }
  }
  return parts.length ? ` · ${parts.join(' · ')}` : ''
}

/** A board's cards as planner input: every column but Done, leaving out checked-off to-dos and dividers. */
function boardCards(list: List): { cards: WorkbackCard[]; skipped: number } {
  const estimateDef = (list.cardFields ?? []).find((c) => c.type === 'estimate')
  const dependsDef = (list.cardFields ?? []).find((c) => c.type === 'depends')
  const cards: WorkbackCard[] = []
  let skipped = 0
  for (const col of list.columns ?? []) {
    if (/^done$/i.test(col.name.trim())) {
      skipped += col.blocks.length
      continue
    }
    for (const b of col.blocks) {
      if (b.type === 'rule') continue
      if (b.type === 'todo' && b.done) {
        skipped++
        continue
      }
      const est = estimateDef ? parseEstimate(b.fields?.[estimateDef.id] ?? '') : undefined
      cards.push({
        id: b.id,
        name: plain(b.text) || 'Untitled card',
        estimate: est ?? undefined,
        dependsOn: dependsDef ? (b.fields?.[dependsDef.id] ?? '').split(',').filter(Boolean) : [],
      })
    }
  }
  if (!cards.length) throw new ToolError(`"${list.name}" has no cards to schedule${skipped ? ' outside Done' : ''}. Add some with add_items first.`)
  return { cards, skipped }
}

/**
 * Put a plan's tasks on the Gantt page built from this board, making the page when there is none:
 * the one named, else the board's page planned the same way (a workback and a forward plan of one
 * board are two pages). Tasks keep their id and colour across re-runs, matched by their card.
 */
function buildPlanPage(
  board: List,
  tasks: PlannedTask[],
  wanted: string,
  defaultName: string,
  from: NonNullable<List['workback']>,
): { name: string; id: string; existing: boolean; built: GanttTask[] } {
  const gantts = store.data.lists.filter((l) => l.kind === 'gantt')
  const sameWay = (l: List) => l.workback?.boardId === board.id && !!l.workback.start === !!from.start
  const existing = wanted ? gantts.find((l) => l.name.toLowerCase() === wanted.toLowerCase()) : gantts.find(sameWay)
  if (existing && existing.workback?.boardId !== board.id && (existing.tasks ?? []).length) {
    throw new ToolError(`"${existing.name}" is a Gantt page with ${existing.tasks!.length} tasks that were not built from ${board.name}. Give the plan another name.`)
  }
  const name = existing?.name ?? (wanted || defaultName)
  const id = existing?.id ?? store.addList(name, 'gantt')

  const prev = existing?.tasks ?? []
  const built: GanttTask[] = []
  const idFor = new Map<string, string>()
  for (const t of tasks) {
    const old = prev.find((p) => p.cardId === t.cardId)
    const taskId = old?.id ?? crypto.randomUUID()
    idFor.set(t.cardId, taskId)
    built.push({ id: taskId, name: t.name, start: t.start, end: t.end, cardId: t.cardId, hue: old?.hue ?? nextHue(built) })
  }
  tasks.forEach((t, i) => {
    const deps = t.dependsOn.map((c) => idFor.get(c)).filter((x): x is string => !!x)
    if (deps.length) built[i].dependsOn = deps
  })
  store.setTasks(id, built, from)
  goView({ name: 'list', listId: id })
  return { name, id, existing: !!existing, built }
}

/** One line per task in plan order, naming what each one waits for. */
function taskLines(cards: WorkbackCard[], tasks: PlannedTask[]): string[] {
  const names = new Map(cards.map((c) => [c.id, c.name]))
  const q = (n: string) => `"${n}"`
  return tasks.map(
    (t) => `- ${t.name}: ${t.start} → ${t.end}, ${t.days}d${t.dependsOn.length ? ` after ${t.dependsOn.map((id) => q(names.get(id) ?? '?')).join(', ')}` : ''}`,
  )
}

function listPlace(place: Place): string {
  const list = place.list
  if (list && (list.kind ?? 'doc') === 'gantt') {
    const tasks = list.tasks ?? []
    const names = new Map(tasks.map((t) => [t.id, t.name]))
    const after = (t: GanttTask) => {
      const deps = (t.dependsOn ?? []).map((id) => names.get(id)).filter(Boolean)
      return deps.length ? `, after ${deps.map((n) => `"${n}"`).join(', ')}` : ''
    }
    const from = list.workback?.start ? ` (planned forward from ${list.workback.start})` : list.workback?.due ? ` (workback due ${list.workback.due})` : ''
    const head = `${list.name}${from} tasks:\n`
    return tasks.length
      ? head + tasks.map((t) => `- ${t.name}: ${t.start} → ${t.end}${after(t)} (id ${shortId(t.id)})`).join('\n')
      : `${list.name} has no tasks yet.`
  }
  if (list && list.kind === 'social') return listSocial(list)
  if (list && list.kind === 'board' && place.searchLocs) {
    return `${list.name} board:\n` + (list.columns ?? []).map((c) => `${c.name}: ${c.blocks.map((b) => `${describe(b)}${cardMeta(list, b)} (${shortId(b.id)})`).join(' · ') || '(empty)'}`).join('\n')
  }
  if (list && list.kind === 'journal') {
    const entries = (list.entries ?? []).slice(0, 5)
    return `${list.name}, newest entries:\n` + entries.map((e) => `${e.date}: ${e.blocks.map(describe).join(' · ') || '(empty)'}`).join('\n')
  }
  const line = (f: Found) => `${f.ref.parentId ? '  ' : ''}${describe(f.block)} (id ${shortId(f.block.id)})`
  if (list && canHoldCalendar(list) && place.loc?.kind === 'list' && Object.keys(list.schedule ?? {}).length) {
    // A page with dated items: its lines, then its calendar day by day.
    const own: Found[] = []
    walk(list.items, place.loc, list.name, undefined, own)
    const days = Object.entries(list.schedule ?? {})
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, bs]) => `${date}: ${bs.map((b) => `${describe(b)} (${shortId(b.id)})`).join(' · ')}`)
    return `${list.name}:\n${own.map(line).join('\n') || '(nothing besides the calendar)'}\nOn its calendar:\n${days.join('\n')}`
  }
  const items = allItems(place)
  return items.length ? `${place.label}:\n` + items.map(line).join('\n') : `${place.label} is empty.`
}

function listWeek(): string {
  const { data } = store
  const lines = [`Week of ${data.week.start}:`]
  const capacity = (data.settings.dayHours ?? DEFAULT_DAY_HOURS) * 60
  const head = (day: DayKey) => `${DAY_LABEL[day]}${day === 'notes' ? '' : loadNote(data.week.days[day], day === 'weekend' ? null : capacity)}`
  const days = DAY_KEYS.map((day) => {
    const items = data.week.days[day]
    return { day, line: `${head(day)}: ${items.length ? items.map((b) => `${describe(b)} (${shortId(b.id)})`).join(' · ') : '—'}`, short: false }
  })
  // A full week can outgrow one answer. Rather than lose the last days to the cut, the fullest days
  // give way to a count and a pointer, so every day is accounted for and none reads as empty.
  const size = () => lines[0].length + days.reduce((n, d) => n + d.line.length + 1, 0)
  while (size() > MAX_OUTPUT) {
    const longest = days.filter((d) => !d.short).sort((a, b) => b.line.length - a.line.length)[0]
    if (!longest) break
    const items = data.week.days[longest.day]
    const open = items.filter((b) => b.type === 'todo' && !b.done).length
    longest.line = `${head(longest.day)}: ${items.length} item${items.length === 1 ? '' : 's'}, ${open} open; get_items with where: "${DAY_LABEL[longest.day]}" lists them`
    longest.short = true
  }
  return [lines[0], ...days.map((d) => d.line)].join('\n')
}

const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v))

const DAY_SHORT: Record<DayKey, string> = {
  mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', weekend: 'Wknd', notes: 'Notes',
}

/** An archived week by its Monday, any date inside it, or (empty) the most recent one. */
function archivedWeek(when: string): Week {
  const { archive } = store.data
  if (!archive.length) throw new ToolError('There is no past week yet: the first review opens once a week has been archived.')
  const q = when.trim().toLowerCase()
  if (!q || q === 'last week') return archive[0]
  if (!isIsoDate(q)) throw new ToolError('Say which week as a date inside it, written YYYY-MM-DD, or leave it out for last week.')
  const t = parseISODate(q).getTime()
  const hit = archive.find((w) => {
    const start = parseISODate(w.start).getTime()
    return t >= start && t < start + 7 * 86_400_000
  })
  if (!hit) {
    throw new ToolError(`No archived week holds ${q}. Past weeks start on ${archive.slice(0, 6).map((w) => w.start).join(', ')}${archive.length > 6 ? ', …' : ''}.`)
  }
  return hit
}

/** Open to-dos in Notes at any depth: what the Monday review asks about. */
function notesToTriage(): Block[] {
  const out: Block[] = []
  const walkTodos = (blocks: Block[]) => {
    for (const b of blocks) {
      if (b.type === 'todo' && !b.done) out.push(b)
      if (b.children?.length) walkTodos(b.children)
    }
  }
  walkTodos(store.data.week.days.notes)
  return out
}

const weeksLabel = (n: number) => (n === 1 ? '1 week' : `${n} weeks`)

/** A routine by its text (or id prefix); misses list what exists. */
function findRoutine(query: string): Routine {
  const q = query.trim().toLowerCase()
  const { routines } = store.data
  if (!q) throw new ToolError(routines.length ? `Say which routine: ${routines.map((r) => `"${plain(r.text)}"`).join(', ')}.` : 'There are no routines yet.')
  const byId = routines.filter((r) => r.id.startsWith(q))
  const exact = routines.filter((r) => plain(r.text).toLowerCase() === q)
  const hits = byId.length ? byId : exact.length ? exact : routines.filter((r) => plain(r.text).toLowerCase().includes(q))
  if (hits.length === 1) return hits[0]
  if (hits.length > 1) throw new ToolError(`"${query}" matches ${hits.length} routines: ${hits.map((r) => `"${plain(r.text)}"`).join(', ')}. Use more of the text.`)
  throw new ToolError(`No routine matching "${query}". Routines: ${routines.map((r) => `"${plain(r.text)}"`).join(', ') || '(none)'}.`)
}

interface Prepared {
  loc: Loc
  parentId?: string
  block: Block
  label: string
  goalName?: string
  /** Filed under its goal on the goals page rather than on a day or page. */
  underGoal: boolean
  /** The page it lands on, when it is a page. */
  list?: List
  /** A journal day with no entry yet: `landing` starts it once everything in the call has been checked. */
  entryDay?: string
}

/** Where a prepared item goes, starting the journal entry it was waiting on. Call only once nothing can fail any more. */
function landing(p: Prepared): Loc {
  if (p.entryDay && p.list) p.loc = openEntry(p.list.id, p.entryDay)
  return p.loc
}

/** Check one item's fields and work out where it goes; nothing is added yet. */
function prepareAdd(a: Args, fallbackWhere = ''): Prepared {
  const t = str(a.text).trim()
  const kind = BLOCK_TYPE[str(a.type).trim().toLowerCase() || 'todo']
  if (!kind) throw new ToolError('type must be one of todo, bullet, number, heading, text, divider, calendar, goal.')
  if (!t && kind !== 'rule' && kind !== 'calendar') throw new ToolError('Give the item some text.')
  if (kind === 'calendar' && str(a.date).trim()) throw new ToolError('A calendar goes on the page itself, not on a day: leave date out. Items given a date then land on it.')
  const place = resolvePlace(str(a.where).trim() || fallbackWhere, str(a.column) || undefined, str(a.date) || undefined)
  if (place.missingEntry && place.list) place.loc = { kind: 'entry', listId: place.list.id, entryId: '' }
  if (!place.loc) throw new ToolError(`"${place.label}" is a timeline. Use add_task for it.`)
  if (place.list?.kind === 'social') throw new ToolError(`"${place.label}" is a social media page. Use add_post for it: it takes the stage, the platforms and the day.`)
  if (kind === 'goal' && (place.loc.kind !== 'list' || !place.list || !canHoldCalendar(place.list))) {
    throw new ToolError('A goal goes on a page that reads as a document, not on a day of the week, a board or a journal. Name the page with where.')
  }
  if (kind === 'calendar') {
    if (place.loc.kind !== 'list' || !place.list || !canHoldCalendar(place.list)) throw new ToolError('A calendar goes on a page that reads as a document, not on a day of the week, a board or a journal.')
    if (holdsCalendar(place.list.items)) throw new ToolError(`"${place.list.name}" already has a calendar; items given a date land on it.`)
  }
  const est = str(a.estimate).trim()
  const minutes = est ? parseMinutes(est) : undefined
  if (est && !minutes) throw new ToolError('estimate should be a length of time, such as 30m, 2h, or 1h30.')
  const g = str(a.goal).trim() ? resolveGoal(str(a.goal)) : undefined
  // On the goal's own page, an item for it goes under that goal; it reaches the week only when moved there.
  const underGoal = !!g && place.loc.kind === 'list' && place.loc.listId === g.pageId
  const block: Block = { ...newBlock(kind, esc(t)), ...(minutes ? { minutes } : {}), ...(g ? { goalId: g.id } : {}) }
  return { loc: place.loc, parentId: underGoal ? g!.id : undefined, block, label: place.label, goalName: g?.label, underGoal, list: place.list, entryDay: place.missingEntry }
}

/** The page a prepared item's calendar day belongs to, when it lands on one. */
const calendarPageOf = (p: Prepared): List | undefined => (p.loc.kind === 'schedule' && p.list && canHoldCalendar(p.list) ? p.list : undefined)

const describeAdded = (p: Prepared) =>
  `"${plain(p.block.text)}"${p.block.minutes ? ` (${formatMinutes(p.block.minutes)})` : ''}${p.goalName && !p.underGoal ? ` [goal: ${p.goalName}]` : ''} (id ${shortId(p.block.id)})`

/**
 * Where `count` items land when no day or page was named: weekdays still ahead this week,
 * picked at random and spread evenly, so a brain dump fills the week instead of piling up
 * in Notes. On a weekend, once the week is the one ending, they wait in Notes for Monday.
 */
function unplacedDays(count: number, what = count === 1 ? 'it was' : 'they were'): { where: string[]; note: string } {
  const ahead = weekdaysAhead(store.data.week.start)
  if (!ahead.length) {
    return {
      where: Array<string>(count).fill('Notes'),
      note: `No day was named and none of this week's weekdays is left, so ${what.replace(/ (was|were)$/, '')} went to Notes; start next week to spread things over its days.`,
    }
  }
  const names = ahead.map((d) => DAY_LABEL[d])
  const spread =
    names.length === 1 ? `put on ${names[0]}, the only weekday left`
    : count === 1 ? 'put on a weekday still ahead, picked at random'
    : `spread at random across the weekdays still ahead (${names.join(', ')})`
  return { where: dealAcross(ahead, count).map((d) => DAY_LABEL[d]), note: `No day was named, so ${what} ${spread}.` }
}

/* ————— social pages: posts in two lanes and on days ————— */

const socialPage = (name: string) => pageByName(name, 'social')

const currentList = (id: string): List => store.data.lists.find((l) => l.id === id)!

const platformNames = (list: List, b: Block): string =>
  platformIds(b)
    .map((id) => list.tags?.find((t) => t.id === id)?.name)
    .filter(Boolean)
    .join(', ')

/** Platform names as the page shows them → tag ids, adding any the page has not seen. */
function resolvePlatforms(list: List, csv: string): string[] {
  const names = csv.split(',').map((n) => n.trim()).filter(Boolean)
  return names.map((n) => {
    const hit = (currentList(list.id).tags ?? []).find((t) => t.name.toLowerCase() === n.toLowerCase())
    return hit ? hit.id : store.addBoardTag(list.id, n)
  })
}

const OFF_CALENDAR = /^(none|off|no|lane|lanes|unschedule|unscheduled|remove)$/i

const WEEKDAY_INDEX: Record<string, number> = {
  sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2, wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thurs: 4, friday: 5, fri: 5, saturday: 6, sat: 6,
}

/** A day as the user said it: YYYY-MM-DD, today, tomorrow, a weekday (the next one), or "next day with room" for `post`. */
function postDate(value: string, list: List, post: Block): string {
  const q = value.trim().toLowerCase()
  const today = toISODate(new Date())
  if (isIsoDate(q)) return q
  if (q === 'today') return today
  if (q === 'tomorrow') return toISODate(dayDate(today, 1))
  if (/\b(room|open)\b/.test(q)) return nextDayWithRoom(list, post, today, today)
  const next = q.startsWith('next ')
  const dow = WEEKDAY_INDEX[q.replace(/^next /, '')]
  if (dow !== undefined) {
    const ahead = (dow - new Date().getDay() + 7) % 7
    return toISODate(dayDate(today, ahead === 0 && next ? 7 : ahead))
  }
  throw new ToolError('date must be YYYY-MM-DD, today, tomorrow, a weekday name, "next day with room", or "none" to take the post off the calendar.')
}

const fmtPostDay = (iso: string) => parseISODate(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })

/**
 * The platform to suggest for something mined: long-form material goes to a newsletter when the
 * page has one, the rest to the platform with the most room under its target this week.
 */
function suggestPlatform(list: List, c: Candidate, today: string): string | undefined {
  const tags = currentList(list.id).tags ?? []
  if (!tags.length) return undefined
  const letters = tags.filter((t) => NEWSLETTER_LIKE.test(t.name))
  const social = tags.filter((t) => !NEWSLETTER_LIKE.test(t.name))
  const pool = c.longForm && letters.length ? letters : social.length ? social : tags
  const counts = weekCounts(list, weekStart(), today)
  const room = (t: { id: string; target?: number }) => (t.target ?? 0) - (counts.get(t.id) ?? 0)
  return [...pool].sort((a, b) => room(b) - room(a))[0].name
}

/** "day of", "write-up", "announcement" and the like → the beat they mean. */
/** The campaign's beats, one numbered line each. */
const campaignLines = (plan: CampaignPlan): string[] =>
  plan.posts.map((p, i) => `${i + 1}. ${p.label} · ${fmtPostDay(p.date)} · ${p.platforms.join(', ')}: "${p.text}"`)

/** Files a campaign's posts on the page as drafts, each with a note on its role and `extra` under it; one line per post back. */
function placeCampaign(list: List, what: string, plan: CampaignPlan, names: string[], extra: string): string[] {
  const ids = resolvePlatforms(list, names.join(','))
  const idOf = new Map(names.map((n, i) => [n.toLowerCase(), ids[i]]))
  const added: string[] = []
  for (const p of plan.posts) {
    const notes = [newBlock('text', esc(`${p.label}, for ${what}: ${p.note}`)), ...(extra ? [newBlock('text', esc(extra))] : [])]
    const block: Block = {
      ...newBlock('bullet', esc(p.text)),
      fields: { [PLATFORMS_FIELD]: p.platforms.map((n) => idOf.get(n.toLowerCase())).filter(Boolean).join(','), [STATUS_FIELD]: 'draft' },
      children: notes,
    }
    store.insertBlocks({ kind: 'schedule', listId: list.id, date: p.date }, undefined, [block], undefined, false)
    added.push(`${p.label} ${fmtPostDay(p.date)} (id ${shortId(block.id)})`)
  }
  return added
}

function beatKey(raw: string): BeatKey {
  const q = raw.trim().toLowerCase().replace(/[\s_]+/g, '-')
  const key = /^announc/.test(q) ? 'announce' : /^teas/.test(q) ? 'teaser' : /^day(-of)?$/.test(q) ? 'day-of' : /^recap/.test(q) ? 'recap' : /^(newsletter|write-?up|long-?form)$/.test(q) ? 'newsletter' : q
  if (!(BEAT_KEYS as readonly string[]).includes(key)) throw new ToolError(`"${raw.trim()}" is not a beat. Choose from ${BEAT_KEYS.join(', ')}.`)
  return key as BeatKey
}

/** One post by text or id, wherever it sits on the page: a lane or a day. */
function findPost(list: List, query: string): Placed {
  const q = query.trim()
  if (!q) throw new ToolError('Say which post, by its text or the id from get_items.')
  const lower = q.toLowerCase()
  const pool: Placed[] = [...list.items.map((block) => ({ block, loc: { kind: 'list', listId: list.id } as Loc })), ...scheduled(list)]
  const byId = pool.filter((p) => p.block.id === q || p.block.id.startsWith(lower))
  const exact = pool.filter((p) => plain(p.block.text).toLowerCase() === lower)
  const partial = pool.filter((p) => plain(p.block.text).toLowerCase().includes(lower))
  const hits = byId.length ? byId : exact.length ? exact : partial
  if (hits.length === 1) return hits[0]
  if (hits.length > 1) {
    const some = hits.slice(0, 6).map((p) => `"${plain(p.block.text)}" (${p.date ?? 'in a lane'}, id ${shortId(p.block.id)})`).join('; ')
    throw new ToolError(`"${q}" matches ${hits.length} posts on ${list.name}: ${some}. Use more of the text, or the id.`)
  }
  throw new ToolError(`No post matching "${q}" on ${list.name}. get_items with where "${list.name}" lists them with ids.`)
}

/** `"text" [X, LinkedIn] scheduled, 2 notes (id abc123)`; the state is left out where the lane already says it. */
function describePost(list: List, p: Placed, today: string, withState = true): string {
  const names = platformNames(list, p.block)
  const raw = p.date ? stateOf(p.block, p.date, today) : stageOf(p.block, false)
  const state = raw === 'lapsed' ? 'draft, day passed' : raw
  const notes = p.block.children?.length ? `, ${p.block.children.length} ${p.block.children.length === 1 ? 'note' : 'notes'}` : ''
  return `"${plain(p.block.text) || '(untitled)'}"${names ? ` [${names}]` : ''}${withState ? ` ${state}` : ''}${notes} (id ${shortId(p.block.id)})`
}

/** A social page for an agent: the lanes, what still needs a yes, and five weeks day by day. */
function listSocial(list: List, from?: string): string {
  const today = toISODate(new Date())
  const start = from ? weekStart(parseISODate(from)) : weekStart()
  const { ideas, drafts, posts } = pageCounts(list)
  const platforms = (list.tags ?? []).map((t) => `${t.name}${t.target ? ` (${t.target}/wk)` : ''}`).join(', ')
  const n = (count: number, one: string) => `${count} ${count === 1 ? one : one + 's'}`
  const lines = [`${list.name}: ${n(ideas, 'idea')} · ${n(drafts, 'draft')} · ${n(posts, 'post')}. Platforms: ${platforms || '(none yet)'}.`]
  for (const [stage, title] of [['idea', 'Ideas'], ['draft', 'Drafts']] as const) {
    const rows = laneBlocks(list, stage)
    lines.push(`${title}: ${rows.length ? rows.map((p) => `${describePost(list, p, today, false)}${p.date ? ` on ${p.date}` : ''}`).join('; ') : '(none)'}`)
  }
  const late = awaiting(list, today)
  if (late.length) {
    const row = (p: Placed) => `${p.date} ${describePost(list, p, today, false)}${stateOf(p.block, p.date!, today) === 'lapsed' ? ' (still a draft)' : ''}`
    lines.push(`Waiting for a yes, the day passed (did they go out?): ${late.map(row).join('; ')}`)
  }
  for (let w = 0; w < 5; w++) {
    const ws = toISODate(dayDate(start, w * 7))
    const tally = weekTally(list, ws, today)
      .filter((t) => t.tag.target)
      .map((t) => `${t.tag.name} ${t.count} of ${t.tag.target}`)
      .join(', ')
    const days = Array.from({ length: 7 }, (_, i) => toISODate(dayDate(ws, i))).filter((d) => list.schedule?.[d]?.length)
    if (!days.length) {
      lines.push(`${formatWeekRange(ws)}: nothing yet`)
      continue
    }
    const shown = days
      .map((d) => `${d}: ${(list.schedule?.[d] ?? []).map((b) => describePost(list, { block: b, loc: { kind: 'schedule', listId: list.id, date: d }, date: d }, today)).join(' · ')}`)
      .join('; ')
    lines.push(`${formatWeekRange(ws)}${tally ? ` (${tally})` : ''}: ${shown}`)
  }
  return lines.join('\n')
}

/**
 * A change made through a tool, as the undo stack saw it: how many steps it took, and the serials of
 * its first and last step, which is how the steps are recognised later whatever else the stack did.
 */
interface Action {
  tool: string
  summary: string
  steps: number
  first: number
  top: number
}

/** Tool calls that changed the document, newest last; `undo_last` pops them, `redo_last` puts them back. */
const actions: Action[] = []
/** Each with where the history stood when it was undone; redo only holds while it still stands there. */
const undone: (Action & { serial: number; depth: number })[] = []

/** Remember what a tool call changed, if anything, counting from the serial the history stood at before it. */
function recordAction(tool: string, summary: string, before: number) {
  const steps = store.historySince(before)
  if (!steps) return
  const top = store.historySerial()
  actions.push({ tool, summary, steps, first: top - steps + 1, top })
  undone.length = 0
}

const RAW_SPECS: ToolSpec[] = [
  {
    name: 'get_items',
    description:
      'Read what is on the planner: the whole week (default), one day, or a page such as Icebox, a board, a journal, a Gantt, or a social media page (its lanes, posts to confirm, and five weeks of posts). A page with a calendar lists its lines, then its dated items by day. Each item comes with its done state, any estimate, and a short id the other tools take; each weekday shows its hours against its capacity. A very full week shows its fullest days as a count: ask for those days by name.',
    inputSchema: {
      type: 'object',
      properties: {
        where: { type: 'string', description: 'A day (Monday…Friday, Weekend, Notes, today) or a page name. Leave out for the whole week.' },
        date: { type: 'string', description: 'YYYY-MM-DD. Journal: that entry (default: the newest five). Social: first of five weeks shown (default this week). Ordinary page: one calendar day.' },
      },
    },
    // Meeting titles come from calendar invites, which anyone can send: not the user's own words.
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    execute: ({ where, date }) => {
      const w = str(where).trim()
      if (!w || /^(this )?week$/i.test(w)) return listWeek()
      const d = str(date).trim()
      if (d && !isIsoDate(d)) throw new ToolError('date must be written as YYYY-MM-DD.')
      const place = resolvePlace(w, undefined, d || undefined)
      if (place.list?.kind === 'social') return listSocial(place.list, d || undefined)
      if (d && place.missingEntry && place.list) {
        const dates = (place.list.entries ?? []).slice(0, 8).map((e) => e.date)
        return `${place.list.name} has no entry for ${d}. ${dates.length ? `Its newest entries: ${dates.join(', ')}.` : 'It has no entries yet.'} add_journal_entry starts one.`
      }
      if (d && place.loc?.kind === 'entry') {
        const items = allItems(place)
        return items.length ? `${place.label}:\n` + items.map((f) => `${describe(f.block)} (id ${shortId(f.block.id)})`).join('\n') : `${place.label} is empty.`
      }
      return listPlace(place)
    },
  },
  {
    name: 'add_items',
    description:
      'Add one item or many, each to its own day of this week or page: a single to-do, or a whole brain dump sorted in one call. Each is a to-do unless typed. Items with no where are spread at random across the weekdays still ahead. On a board an item becomes a card (first column unless one is named); in a journal it goes into today\'s entry; with a date on an ordinary page it goes on that day of the page\'s calendar. All are checked first: they all land, or none do and the answer names the problem.',
    inputSchema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          description: 'One to 30 items, in the order they should appear. A single item is a list of one.',
          items: {
            type: 'object',
            properties: {
              text: { type: 'string', description: 'The item, as the user phrased it.' },
              where: { type: 'string', description: 'Day (Monday…Friday, Weekend, Notes, today, tomorrow) or page name. Falls back to the call\'s where; with neither, a random weekday still ahead.' },
              type: { type: 'string', enum: ['todo', 'bullet', 'number', 'heading', 'text', 'divider', 'calendar', 'goal'], description: 'Kind of item; todo by default. calendar: a month view on a page, one per page. goal: a Goal block on a page.' },
              column: { type: 'string', description: 'Board pages only: the column.' },
              date: { type: 'string', description: 'YYYY-MM-DD. Journal pages: the entry. Ordinary pages: the day of the page\'s calendar.' },
              estimate: { type: 'string', description: 'How long it will take, such as 30m, 2h, or 1h30.' },
              goal: { type: 'string', description: 'A goal this item serves, by name.' },
            },
            required: ['text'],
          },
        },
        where: { type: 'string', description: 'Where items without a where of their own go. Leave out to spread them at random across the weekdays still ahead; say Notes to park them there.' },
      },
      required: ['items'],
    },
    execute: ({ items, where, ...rest }) => {
      // One item is a list of one; an item's fields given bare, with no list around them, are read as that.
      const list = Array.isArray(items) ? (items as Args[]) : items && typeof items === 'object' ? [items as Args] : str(rest.text).trim() || str(rest.type).trim() ? [rest] : []
      if (!list.length) throw new ToolError('Give at least one item: items: [{ text, where?, type?, estimate?, goal? }].')
      if (list.length > 30) throw new ToolError('At most 30 items in one call; send the rest in another.')
      const fallback = str(where).trim()
      // Items that name nowhere, with no call-wide where either, are dealt across the week.
      const loose = fallback ? 0 : list.filter((it) => !str(it.where).trim()).length
      const dealt = loose ? unplacedDays(loose, loose === list.length ? (loose === 1 ? 'it was' : 'they were') : `${loose} of them ${loose === 1 ? 'was' : 'were'}`) : undefined
      let k = 0
      const prepared = list.map((it, i) => {
        try {
          return prepareAdd(it, str(it.where).trim() ? '' : fallback || dealt!.where[k++])
        } catch (e) {
          const what = str(it.text).trim()
          throw new ToolError(`Item ${i + 1}${what ? ` ("${what}")` : ''}: ${e instanceof Error ? e.message : String(e)} Nothing was added.`)
        }
      })
      // Everything checked out: journal entries that were missing are started now, not before.
      for (const p of prepared) landing(p)
      // One insert per landing spot keeps the order the items were given in.
      const groups = new Map<string, Prepared[]>()
      for (const p of prepared) {
        const key = JSON.stringify([p.loc, p.parentId ?? ''])
        const g = groups.get(key)
        if (g) g.push(p)
        else groups.set(key, [p])
      }
      const cal: string[] = []
      for (const p of prepared) {
        const page = calendarPageOf(p)
        if (page && ensureCalendar(page.id)) cal.push(page.name)
      }
      for (const ps of groups.values()) store.insertBlocks(ps[0].loc, undefined, ps.map((p) => p.block), ps[0].parentId, false)
      const byLabel = new Map<string, string[]>()
      for (const p of prepared) {
        const label = p.underGoal ? `${p.label} › under "${p.goalName}"` : p.label
        const xs = byLabel.get(label)
        if (xs) xs.push(describeAdded(p))
        else byLabel.set(label, [describeAdded(p)])
      }
      return `Added ${prepared.length} ${prepared.length === 1 ? 'item' : 'items'}.${dealt ? ` ${dealt.note}` : ''}${calendarNote(cal)}\n` + [...byLabel].map(([label, xs]) => `${label}: ${xs.join('; ')}`).join('\n')
    },
  },
  {
    name: 'complete_item',
    description:
      'Mark a to-do done, or not done. Find it by its text (part of it is fine) or by the id from get_items; name the day or page when the same text appears in several places.',
    inputSchema: {
      type: 'object',
      properties: {
        item: { type: 'string', description: 'The to-do, by text or id.' },
        where: { type: 'string', description: 'Day or page to look in. Optional.' },
        done: { type: 'boolean', description: 'true to check it off (default), false to reopen it.' },
      },
      required: ['item'],
    },
    execute: ({ item, where, done }) => {
      const f = findItem(str(item), str(where) || undefined)
      if (f.block.type !== 'todo') throw new ToolError(`"${plain(f.block.text)}" is a ${f.block.type}, not a to-do. Use edit_item to turn it into one first.`)
      const value = done === undefined ? true : Boolean(done)
      store.updateBlock(f.ref.loc, f.ref.id, { done: value }, f.ref.parentId)
      return `${value ? 'Checked off' : 'Reopened'} "${plain(f.block.text)}" on ${f.where}.`
    },
  },
  {
    name: 'edit_item',
    description:
      'Change an item\'s text, turn it into another kind of item (todo, bullet, heading, text), or set how long a to-do will take. Find it by text or id, naming the day or page if needed.',
    inputSchema: {
      type: 'object',
      properties: {
        item: { type: 'string', description: 'The item to change, by text or id.' },
        where: { type: 'string', description: 'Day or page to look in. Optional.' },
        text: { type: 'string', description: 'New text for the item.' },
        type: { type: 'string', enum: ['todo', 'bullet', 'number', 'heading', 'text'], description: 'New kind of item.' },
        estimate: { type: 'string', description: 'How long it will take, such as 30m, 2h, or 1h30; "none" clears it.' },
        repeat: { type: 'boolean', description: 'true makes a weekday to-do repeat every weekday (a routine); false stops it.' },
      },
      required: ['item'],
    },
    execute: ({ item, where, text, type, estimate, repeat }) => {
      const f = findItem(str(item), str(where) || undefined)
      const newText = str(text).trim()
      const newType = str(type).trim().toLowerCase()
      const est = str(estimate).trim()
      if (!newText && !newType && !est && typeof repeat !== 'boolean') throw new ToolError('Give new text, a new type, an estimate, repeat, or a mix of them.')
      // Every field is checked before anything changes, so a bad one leaves the item as it was.
      const { loc, parentId } = f.ref
      if (typeof repeat === 'boolean' && (loc.kind !== 'day' || loc.day === 'notes' || parentId || f.block.type !== 'todo' || f.block.eventId)) {
        throw new ToolError('Only a top-level to-do on a weekday can repeat. Move it to a day first. Nothing was changed.')
      }
      const clearEstimate = /^(none|clear|0)$/i.test(est)
      const minutes = est && !clearEstimate ? parseMinutes(est) : undefined
      if (est && !clearEstimate && !minutes) throw new ToolError('estimate should be a length of time, such as 30m, 2h, or 1h30, or none to clear it. Nothing was changed.')
      const kind = newType ? BLOCK_TYPE[newType] : undefined
      // Only the kinds a line of text can turn into: goals, dividers and calendars are added, not converted to.
      if (newType && (!kind || !EDITABLE_KINDS.includes(kind))) throw new ToolError('type must be one of todo, bullet, number, heading, text. Nothing was changed.')
      if (kind && !EDITABLE_KINDS.includes(f.block.type)) {
        throw new ToolError(`"${plain(f.block.text) || f.block.type}" is a ${f.block.type}, which cannot be turned into another kind of item. Nothing was changed.`)
      }
      const changes: string[] = []
      if (repeat === true && !f.block.routineId) {
        store.setRepeat(loc, f.ref.id, 'weekdays')
        changes.push('it now repeats every weekday')
      } else if (repeat === false && f.block.routineId) {
        store.setRepeat(loc, f.ref.id, false)
        changes.push('it no longer repeats')
      }
      if (clearEstimate) {
        store.updateBlock(loc, f.ref.id, { minutes: undefined }, parentId)
        changes.push('the estimate is cleared')
      } else if (minutes) {
        store.updateBlock(loc, f.ref.id, { minutes }, parentId)
        changes.push(`it should take ${formatMinutes(minutes)}`)
      }
      if (newText) {
        store.updateBlock(loc, f.ref.id, { text: esc(newText) }, parentId)
        changes.push(`text is now "${newText}"`)
      }
      if (kind) {
        store.convertBlock(loc, f.ref.id, kind, parentId)
        changes.push(`it is now a ${newType}`)
      }
      if (!changes.length) return `"${plain(f.block.text)}" on ${f.where} was already like that; nothing changed.`
      return `Updated "${plain(f.block.text)}" on ${f.where}: ${changes.join('; ')}.`
    },
  },
  {
    name: 'move_item',
    description:
      'Move an item to another day of this week or to a page, or reorder it within its list. It lands at the end unless "before" names the item it should sit above. With a date and an ordinary page it goes onto that day of the page\'s calendar (added if the page has none); a date of "none" takes it off the calendar back onto the page. Find it by text or id, naming where it is now if the text is not unique.',
    inputSchema: {
      type: 'object',
      properties: {
        item: { type: 'string', description: 'The item to move, by text or id.' },
        to: { type: 'string', description: 'Destination day (Monday…Friday, Weekend, Notes, today, tomorrow) or page.' },
        from: { type: 'string', description: 'Where the item is now. Optional.' },
        column: { type: 'string', description: 'Board destinations only: the column to move it to.' },
        date: { type: 'string', description: 'Ordinary pages: the day of the page\'s calendar to put it on, as YYYY-MM-DD; "none" takes it off the calendar.' },
        before: { type: 'string', description: 'An item already at the destination, by text or id, to place this one directly above. Leave out for the end.' },
      },
      required: ['item', 'to'],
    },
    execute: ({ item, to, from, column, date, before }) => {
      const f = findItem(str(item), str(from) || undefined)
      const day = str(date).trim()
      const dest = resolvePlace(str(to), str(column) || undefined, /^none$/i.test(day) ? undefined : day || undefined)
      if (!dest.loc && !dest.missingEntry) throw new ToolError(`"${dest.label}" is a timeline and holds tasks, not items.`)
      let index: number | undefined
      let anchorName = ''
      const anchor = str(before).trim()
      if (anchor) {
        // Looked for among the destination's own top-level items, whatever kind of place it is.
        const there: Found[] = dest.loc ? blocksAt(dest.loc).map((b) => ({ ref: { id: b.id, loc: dest.loc! }, block: b, where: dest.label })) : []
        const target = pickItem(anchor, there, `at the top level of ${dest.label}`, ' Name an item that is there, or leave "before" out. Nothing was moved.')
        index = there.findIndex((t) => t.block.id === target.block.id)
        anchorName = plain(target.block.text)
      }
      // Nothing can fail from here on: only now is a missing journal entry or calendar added.
      if (dest.missingEntry && dest.list) dest.loc = openEntry(dest.list.id, dest.missingEntry)
      if (!dest.loc) throw new ToolError(`"${dest.label}" is a timeline and holds tasks, not items.`)
      const cal = dest.loc.kind === 'schedule' && dest.list && canHoldCalendar(dest.list) && ensureCalendar(dest.list.id) ? [dest.list.name] : []
      store.moveMany([f.ref], dest.loc, index)
      const placed = anchorName ? ` above "${anchorName}"` : ''
      return (
        (sameLocLoose(f.ref.loc, dest.loc)
          ? `Moved "${plain(f.block.text)}" within ${dest.label}${placed}.`
          : `Moved "${plain(f.block.text)}" from ${f.where} to ${dest.label}${placed}.`) + calendarNote(cal)
      )
    },
  },
  {
    name: 'delete_item',
    description:
      'Remove an item from the planner for good. Find it by text or id, naming the day or page when needed. Prefer complete_item when the user just finished something.',
    inputSchema: {
      type: 'object',
      properties: {
        item: { type: 'string', description: 'The item to delete, by text or id.' },
        where: { type: 'string', description: 'Day or page to look in. Optional.' },
      },
      required: ['item'],
    },
    annotations: { consequentialHint: true },
    execute: ({ item, where }) => {
      const f = findItem(str(item), str(where) || undefined)
      store.deleteBlock(f.ref.loc, f.ref.id, f.ref.parentId)
      return `Deleted "${plain(f.block.text)}" from ${f.where}.`
    },
  },
  {
    name: 'add_task',
    description:
      'Add a task with a start and end date to a Gantt timeline page. Dates are written as YYYY-MM-DD; the end date is inclusive.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'What the task is.' },
        start: { type: 'string', description: 'First day, as YYYY-MM-DD.' },
        end: { type: 'string', description: 'Last day, as YYYY-MM-DD. Defaults to a week after start.' },
        page: { type: 'string', description: 'The Gantt page. Optional when there is only one.' },
      },
      required: ['name', 'start'],
    },
    execute: ({ name, start, end, page }) => {
      const n = str(name).trim()
      if (!n) throw new ToolError('Give the task a name.')
      const iso = /^\d{4}-\d{2}-\d{2}$/
      const s = str(start).trim()
      if (!iso.test(s) || isNaN(Date.parse(s))) throw new ToolError('start must be a date written as YYYY-MM-DD.')
      let e = str(end).trim()
      if (!e) {
        // Parse as a local date; a bare YYYY-MM-DD would be read as UTC and can slip a day.
        const d = new Date(s + 'T00:00:00')
        d.setDate(d.getDate() + 7)
        e = toISODate(d)
      } else if (!iso.test(e) || isNaN(Date.parse(e))) throw new ToolError('end must be a date written as YYYY-MM-DD.')
      if (e < s) throw new ToolError('end must not be before start.')
      const { data, addTask, updateTask } = store
      const gantts = data.lists.filter((l) => l.kind === 'gantt')
      const p = str(page).trim().toLowerCase()
      const list = p ? gantts.find((l) => l.name.toLowerCase() === p) ?? gantts.find((l) => l.name.toLowerCase().includes(p)) : gantts.length === 1 ? gantts[0] : undefined
      if (!list) throw new ToolError(gantts.length ? `Which timeline? ${gantts.map((l) => l.name).join(', ')}.` : 'There is no Gantt page yet. Create one from New page first.')
      addTask(list.id)
      const created = store.data.lists.find((l) => l.id === list.id)?.tasks?.at(-1)
      if (!created) throw new ToolError('The task could not be created.')
      updateTask(list.id, created.id, { name: n, start: s, end: e })
      return `Added task "${n}" to ${list.name}, ${s} → ${e}.`
    },
  },
  {
    name: 'get_goals',
    description:
      'Read the goals: each goal from every page marked "Use for goals" (with its page when there is more than one), how much of this week is on it (hours, open and done items), the items on the week with their day and id, the goal\'s own items still waiting on the goals page, and how much of the week is on any goal at all. Nothing moves onto the week on its own; use move_item or add_items for that. Goals are optional; a week with none on them is fine.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
    execute: () => {
      const { data } = store
      const all = goalsOf(data)
      if (!all.length) {
        return goalsPages(data).length
          ? 'The goals page has no Goal blocks yet. Add one with add_items (type goal) or by typing / then Goal on the page.'
          : 'No goals page yet. Open a page and press "Use for goals" in its header; its Goal blocks become the goals.'
      }
      const pages = goalsPages(data)
      const pageName = (g: Goal) => (pages.length > 1 ? ` · on ${pages.find((p) => p.id === g.pageId)?.name ?? 'a page'}` : '')
      const lines = all.map((g) => {
        const links = weekLinks(data.week, g.id)
        const items = links.map((l) => `    ${DAY_LABEL[l.day]}: ${describe(l.block).replace(/ \[goal:[^\]]*\]$/, '')} (id ${shortId(l.block.id)})`)
        const waiting = (g.block.children ?? []).map((b) => `    waiting: ${describe(b).replace(/ \[goal:[^\]]*\]$/, '')} (id ${shortId(b.id)})`)
        return `◎ ${g.name} (id ${shortId(g.id)})${pageName(g)}\n  ${readout(goalStats(data.week, data.archive, g.id))}${items.length ? '\n' + items.join('\n') : ''}${waiting.length ? '\n' + waiting.join('\n') : ''}`
      })
      const a = weekAlignment(data.week)
      return `${lines.join('\n')}\n\nThis week: ${a.linked} of ${a.total} to-dos are on a goal.`
    },
  },
  {
    name: 'set_goal',
    description: 'Point an item at one of the goals, or take it off its goal. Find the item by text or id, naming the day or page if needed.',
    inputSchema: {
      type: 'object',
      properties: {
        item: { type: 'string', description: 'The item, by text or id.' },
        where: { type: 'string', description: 'Day or page to look in. Optional.' },
        goal: { type: 'string', description: 'The goal by name, or "none" to unlink.' },
      },
      required: ['item', 'goal'],
    },
    execute: ({ item, where, goal }) => {
      const f = findItem(str(item), str(where) || undefined)
      if (f.block.type === 'goal') throw new ToolError('That item is a goal itself; goals point at nothing.')
      const g = str(goal).trim()
      if (/^(none|no goal|clear|off)$/i.test(g)) {
        store.updateBlock(f.ref.loc, f.ref.id, { goalId: undefined }, f.ref.parentId)
        return `"${plain(f.block.text)}" on ${f.where} is no longer on a goal.`
      }
      const target = resolveGoal(g)
      store.updateBlock(f.ref.loc, f.ref.id, { goalId: target.id }, f.ref.parentId)
      return `"${plain(f.block.text)}" on ${f.where} now serves "${target.label}".`
    },
  },
  {
    name: 'goal_balance',
    description:
      'Where a week\'s finished work went, goal by goal: the share of estimated time behind done to-dos for each goal, what was finished without a goal, what is still open per goal, and which goals are starving (nothing planned on the week at all, with when each was last touched). Answers "which goals got nothing this week?" and "where did my time go?". Notes doesn\'t count as planned.',
    inputSchema: {
      type: 'object',
      properties: {
        week: { type: 'string', description: '"this" (default), "last", or a date inside a past week as YYYY-MM-DD.' },
      },
    },
    annotations: { readOnlyHint: true },
    execute: ({ week }) => {
      const { data } = store
      const goalList = goalsOf(data)
      if (!goalList.length) {
        return goalsPages(data).length
          ? 'The goals page has no Goal blocks yet, so there is nothing to balance.'
          : 'No goals page yet. Open a page and press "Use for goals" in its header; its Goal blocks become the goals.'
      }
      const q = str(week).trim().toLowerCase()
      let w: Week
      let earlier: Week[]
      let when: string
      if (!q || q === 'this' || q === 'this week' || q === 'current') {
        w = data.week
        earlier = data.archive
        when = 'this week'
      } else {
        w = q === 'last' || q === 'last week' ? archivedWeek('') : archivedWeek(q)
        const at = data.archive.findIndex((x) => x.id === w.id)
        earlier = data.archive.slice(at + 1)
        when = `the week of ${formatWeekShort(w.start)}`
      }
      const b = goalBalance(goalList, w, earlier)
      const rows = b.goals.map((s) => {
        if (s.starving) return `◎ ${s.goal.label} — nothing planned${s.lastTouched ? ` · last touched ${formatWeekShort(s.lastTouched)}` : ' · never touched'}`
        const share = b.totalDoneMinutes && s.doneMinutes ? ` · ${Math.round((s.doneMinutes / b.totalDoneMinutes) * 100)}% of finished time` : ''
        return `◎ ${s.goal.label} — finished ${formatMinutes(s.doneMinutes)} (${s.doneCount} done)${share} · open ${formatMinutes(s.openMinutes)} (${s.openCount})`
      })
      return `${describeBalance(b, when)}\n\n${rows.join('\n')}${b.unlinkedDoneCount ? `\nNot on a goal — finished ${formatMinutes(b.unlinkedDoneMinutes)} (${b.unlinkedDoneCount} done)` : ''}`
    },
  },
  {
    name: 'goal_context',
    description:
      'Everything an agent needs to propose next steps for one goal: what is on the week for it (done and open, with estimates), what is waiting under it on the goals page, what past weeks did for it, and how many free hours each weekday still has. Read this, then propose a few concrete next actions with a day and an estimate each, show them to the user, and add them with plan_goal only after they agree.',
    inputSchema: {
      type: 'object',
      properties: { goal: { type: 'string', description: 'The goal, by name.' } },
      required: ['goal'],
    },
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    execute: ({ goal }) => {
      const g = resolveGoal(str(goal))
      const { data } = store
      const lines: string[] = [`◎ ${g.label} (id ${shortId(g.id)})`]
      const item = (b: Block) => `${describe(b).replace(/ \[goal:[^\]]*\]$/, '')} (id ${shortId(b.id)})`

      const links = weekLinks(data.week, g.id)
      lines.push(`This week: ${readout(goalStats(data.week, data.archive, g.id))}`)
      for (const l of links) lines.push(`  ${DAY_LABEL[l.day]}: ${item(l.block)}`)

      const waiting = g.block.children ?? []
      lines.push(waiting.length ? `Waiting under the goal (not on a day yet):` : 'Nothing is waiting under the goal.')
      for (const b of waiting) lines.push(`  ${item(b)}`)

      const past = data.archive.map((w) => ({ w, links: weekLinks(w, g.id) })).filter((x) => x.links.length).slice(0, 6)
      if (!past.length) lines.push('No past week has anything for this goal yet.')
      else {
        lines.push('Past weeks:')
        for (const { w, links: ls } of past) {
          lines.push(`  Week of ${formatWeekShort(w.start)}: ${ls.map((l) => describe(l.block).replace(/ \[goal:[^\]]*\]$/, '')).join('; ')}`)
        }
      }

      const capacity = (data.settings.dayHours ?? DEFAULT_DAY_HOURS) * 60
      const room = (['mon', 'tue', 'wed', 'thu', 'fri'] as DayKey[]).map((d) => {
        const used = totalMinutes(dayLoad(data.week.days[d]))
        const free = capacity - used
        return `${DAY_SHORT[d]} ${free > 0 ? `${formatMinutes(free)} free` : free === 0 ? 'full' : `over by ${formatMinutes(-free)}`}`
      })
      lines.push(`Room this week (of ${formatMinutes(capacity)} a day): ${room.join(', ')}.`)
      lines.push(
        'Next: propose 3–5 concrete next actions for this goal, each with a day that has room (or "under the goal" to leave it waiting) and an estimate. Show them to the user as a list and ask. Only when they say yes, call plan_goal with exactly those items and confirmed: true.',
      )
      return lines.join('\n')
    },
  },
  {
    name: 'plan_goal',
    description:
      'Add an agreed set of next actions for a goal, each linked to it: on a day of this week, or under the goal on the goals page to wait there. Call this only after the user has seen the exact items (text, day, estimate) and agreed; the call is refused otherwise.',
    inputSchema: {
      type: 'object',
      properties: {
        goal: { type: 'string', description: 'The goal, by name.' },
        items: {
          type: 'array',
          description: 'The actions the user agreed to, in order. At most 8.',
          items: {
            type: 'object',
            properties: {
              text: { type: 'string', description: 'The action, as agreed.' },
              where: { type: 'string', description: 'A day (Monday…Friday, Weekend, today, tomorrow), or "goal" to leave it waiting under the goal. Defaults to "goal".' },
              estimate: { type: 'string', description: 'How long it will take, such as 30m, 2h, or 1h30. Optional.' },
            },
            required: ['text'],
          },
        },
        confirmed: { type: 'boolean', description: 'true only after the user has seen this exact list and said yes. Never set it on your own.' },
      },
      required: ['goal', 'items', 'confirmed'],
    },
    annotations: { consequentialHint: true },
    execute: ({ goal, items, confirmed }) => {
      if (confirmed !== true) {
        throw new ToolError('Not added. Show the user the exact items first (text, day, estimate), ask, and call again with confirmed: true once they agree.')
      }
      const g = resolveGoal(str(goal))
      const list = Array.isArray(items) ? (items as Args[]) : []
      if (!list.length) throw new ToolError('Give at least one item: { text, where?, estimate? }.')
      if (list.length > 8) throw new ToolError('At most 8 items in one plan; agree on the first 8 and add the rest separately.')
      // Every item is checked before the first is added, so they all land or none do.
      const ready = list.map((it, i) => {
        const text = str(it.text).trim()
        const fail = (why: string) => new ToolError(`Item ${i + 1}${text ? ` ("${text}")` : ''}: ${why} Nothing was added.`)
        if (!text) throw fail('every item needs text.')
        const w = str(it.where).trim().toLowerCase()
        const est = str(it.estimate).trim()
        const minutes = est ? parseMinutes(est) : undefined
        if (est && !minutes) throw fail(`"${est}" is not a length of time; use 30m, 2h, or 1h30.`)
        const extra = { goalId: g.id, ...(minutes ? { minutes } : {}) }
        const took = minutes ? ` (${formatMinutes(minutes)})` : ''
        if (!w || w === 'goal' || w === 'under the goal' || w === 'waiting') {
          return { text, extra, loc: { kind: 'list', listId: g.pageId } as Loc, parentId: g.id as string | undefined, note: `"${text}" under the goal${took}` }
        }
        let place: Place
        try {
          place = resolvePlace(w)
        } catch {
          throw fail(`"${str(it.where)}" is not a day of this week. Use Monday…Friday, Weekend, today, tomorrow, or "goal".`)
        }
        if (place.loc?.kind !== 'day') throw fail(`"${str(it.where)}" is not a day of this week. Use Monday…Friday, Weekend, today, tomorrow, or "goal".`)
        return { text, extra, loc: place.loc, parentId: undefined as string | undefined, note: `"${text}" on ${place.label}${took}` }
      })
      for (const r of ready) store.addBlock(r.loc, esc(r.text), 'todo', r.parentId, r.extra)
      return `Added for "${g.label}": ${ready.map((r) => r.note).join('; ')}.`
    },
  },
  {
    name: 'get_stale',
    description:
      'The items that keep getting pushed: open to-dos on the week that have rolled over at least once, longest-carried first, each with where it sits, its estimate, its goal and its id, plus how much room today has. Made for a walk-through: for each one, do it today (move_item to today, or complete_item), pick a day (move_item), park it (move_item to Icebox or a page), or drop it (delete_item).',
    inputSchema: {
      type: 'object',
      properties: {
        weeks: { type: 'number', description: 'Only items carried at least this many weeks. Defaults to 1.' },
        limit: { type: 'number', description: 'How many to list. Defaults to 20.' },
      },
    },
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    execute: ({ weeks, limit }) => {
      const min = Math.max(1, Math.floor(Number(weeks) || 1))
      const max = Math.max(1, Math.floor(Number(limit) || 20))
      const { data } = store
      const stale = allItems()
        .filter((f) => f.block.type === 'todo' && !f.block.done && carryCount(f.block) >= min)
        .sort((a, b) => carryCount(b.block) - carryCount(a.block))
      if (!stale.length) {
        return min === 1 ? 'Nothing on the week has been carried over. Nothing to triage.' : `Nothing on the week has been carried ${min} weeks or more.`
      }
      const today = dayKeyForToday()
      const capacity = (data.settings.dayHours ?? DEFAULT_DAY_HOURS) * 60
      const free = capacity - totalMinutes(dayLoad(data.week.days[today]))
      const room = !weekBegun()
        ? 'Next week is on the board ahead of time, so every day of it is still open.'
        : today === 'weekend' ? 'It is the weekend, so nothing is timed today.' : `${DAY_LABEL[today]} has ${free > 0 ? `${formatMinutes(free)} free` : free === 0 ? 'no room left' : `no room left (over by ${formatMinutes(-free)})`}.`
      const lines = [`${stale.length} item${stale.length === 1 ? '' : 's'} you keep pushing (carried ${min === 1 ? 'at least once' : `${min}+ weeks`}), longest first:`]
      stale.slice(0, max).forEach((f, i) => {
        const b = f.block
        const goal = goalById(data, b.goalId)
        const { minutes } = blockMinutes(b)
        const bits = [weeksLabel(carryCount(b)), f.where, minutes ? formatMinutes(minutes) : null, goal ? `goal: ${goal.label}` : null].filter(Boolean)
        lines.push(`${i + 1}. "${plain(b.text)}" · ${bits.join(' · ')} (id ${shortId(b.id)})`)
      })
      if (stale.length > max) lines.push(`… and ${stale.length - max} more; raise limit to see them.`)
      lines.push(room)
      lines.push(
        'Go one at a time: say what it is and how long it has waited, then ask. Do it today → move_item to today (complete_item if it is already done); pick a day → move_item; park it → move_item to Icebox or a page; drop it → delete_item. Never change anything without an answer.',
      )
      return lines.join('\n')
    },
  },
  {
    name: 'get_routines',
    description: 'The routines: to-dos that come back on a schedule (every weekday, or chosen days), each with its estimate, its goal, and how many of this week\'s instances are done.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
    execute: () => {
      const { data } = store
      if (!data.routines.length) return 'No routines yet. add_routine makes one, or edit_item with repeat: true turns a weekday to-do into one.'
      return data.routines
        .map((r) => {
          const goal = goalById(data, r.goalId)
          const instances = routineDays(r).flatMap((d) => data.week.days[d].filter((b) => b.routineId === r.id))
          const done = instances.filter((b) => b.done).length
          return `↻ ${plain(r.text)}${r.minutes ? ` (${formatMinutes(r.minutes)})` : ''}${goal ? ` [goal: ${goal.label}]` : ''} · ${repeatLabel(r)} · this week ${done} of ${instances.length} done (id ${shortId(r.id)})`
        })
        .join('\n')
    },
  },
  {
    name: 'add_routine',
    description: 'Make a to-do that comes back every weekday, or on the days given, with an instance on each of those days this week and of every week after. Give it an estimate so it counts toward each day\'s hours, and a goal if it serves one.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'The routine, as the user phrased it.' },
        days: { type: 'array', items: { type: 'string' }, description: 'The days it comes back, such as ["mon", "wed", "fri"] or ["weekend"]. Leave out for every weekday.' },
        estimate: { type: 'string', description: 'How long it takes each day, such as 20m or 1h. Optional.' },
        goal: { type: 'string', description: 'A goal it serves, by name. Optional.' },
      },
      required: ['text'],
    },
    execute: ({ text, days, estimate, goal }) => {
      const chosen = parseRoutineDays(days)
      const t = str(text).trim()
      if (!t) throw new ToolError('Give the routine some text.')
      const est = str(estimate).trim()
      const minutes = est ? parseMinutes(est) : undefined
      if (est && !minutes) throw new ToolError('estimate should be a length of time, such as 20m, 1h, or 1h30.')
      const g = str(goal).trim() ? resolveGoal(str(goal)) : undefined
      const { data } = store
      const dup = data.routines.find((r) => plain(r.text).toLowerCase() === t.toLowerCase())
      if (dup) throw new ToolError(`"${t}" already repeats ${repeatLabel(dup)}. edit_routine changes it; remove_routine stops it.`)
      const id = store.addRoutine(esc(t), { ...(chosen?.length ? { days: chosen } : {}), ...(minutes ? { minutes } : {}), ...(g ? { goalId: g.id } : {}) })
      const made = store.data.routines.find((r) => r.id === id)!
      return `"${t}" now repeats ${repeatLabel(made)}${minutes ? `, ${formatMinutes(minutes)} each` : ''}${g ? `, for the goal "${g.label}"` : ''}: it is on those days this week already and comes back every week (id ${shortId(id)}).`
    },
  },
  {
    name: 'edit_routine',
    description: 'Change a routine and every instance of it this week: its text, its estimate ("none" clears it), its goal ("none" unlinks), or the days it comes back on.',
    inputSchema: {
      type: 'object',
      properties: {
        routine: { type: 'string', description: 'The routine, by text or id.' },
        text: { type: 'string', description: 'New text.' },
        days: { type: 'array', items: { type: 'string' }, description: 'The days it comes back from now on, such as ["mon", "wed", "fri"] or ["weekend"]; ["weekdays"] for Monday to Friday.' },
        estimate: { type: 'string', description: 'New estimate, such as 20m; "none" clears it.' },
        goal: { type: 'string', description: 'A goal by name, or "none".' },
      },
      required: ['routine'],
    },
    execute: ({ routine, days, text, estimate, goal }) => {
      const r = findRoutine(str(routine))
      const patch: Partial<Pick<Routine, 'text' | 'minutes' | 'goalId' | 'days'>> = {}
      const changes: string[] = []
      const chosen = parseRoutineDays(days)
      if (chosen) {
        patch.days = chosen.length ? chosen : undefined
        changes.push(`it comes back ${repeatLabel({ ...r, repeat: chosen.length ? 'custom' : 'weekdays', days: chosen })}`)
      }
      const t = str(text).trim()
      if (t) {
        patch.text = esc(t)
        changes.push(`it is now "${t}"`)
      }
      const est = str(estimate).trim()
      if (est) {
        if (/^(none|clear|0)$/i.test(est)) {
          patch.minutes = undefined
          changes.push('the estimate is cleared')
        } else {
          const minutes = parseMinutes(est)
          if (!minutes) throw new ToolError('estimate should be a length of time, such as 20m or 1h, or none to clear it.')
          patch.minutes = minutes
          changes.push(`it takes ${formatMinutes(minutes)} each day`)
        }
      }
      const gq = str(goal).trim()
      if (gq) {
        if (/^(none|no goal|clear|off)$/i.test(gq)) {
          patch.goalId = undefined
          changes.push('it is off its goal')
        } else {
          const g = resolveGoal(gq)
          patch.goalId = g.id
          changes.push(`it serves "${g.label}"`)
        }
      }
      if (!changes.length) throw new ToolError('Give new text, days, an estimate, a goal, or a mix of them.')
      store.updateRoutine(r.id, patch)
      return `Updated the routine "${plain(r.text)}": ${changes.join('; ')}.`
    },
  },
  {
    name: 'remove_routine',
    description: 'Stop a routine. Its open instances this week go; any already done stay as ordinary to-dos.',
    inputSchema: {
      type: 'object',
      properties: { routine: { type: 'string', description: 'The routine, by text or id.' } },
      required: ['routine'],
    },
    annotations: { consequentialHint: true },
    execute: ({ routine }) => {
      const r = findRoutine(str(routine))
      store.removeRoutine(r.id)
      return `"${plain(r.text)}" no longer repeats; this week's open copies are gone and the done ones stay.`
    },
  },
  {
    name: 'prep_meetings',
    description:
      'Give this week\'s meetings a prep to-do each: for every imported calendar event, a short "Prep: …" item on the day before (or the same day) with an estimate, linked to the meeting\'s goal if it has one. Meetings that already have prep or have already happened are skipped. Only this week is on the board; next week\'s meetings arrive with Monday\'s rollover and import, so ask again then. Without confirmed it only lists what it would add: read that back, ask, then call again with confirmed: true.',
    inputSchema: {
      type: 'object',
      properties: {
        meetings: { type: 'array', items: { type: 'string' }, description: 'Which meetings, each by its text. Leave out for every meeting from today on.' },
        estimate: { type: 'string', description: 'How long each prep takes, such as 15m or 30m. Defaults to 15m.' },
        when: { type: 'string', enum: ['day before', 'same day'], description: 'Where the prep goes. Defaults to the day before; a Monday meeting\'s prep stays on Monday, since the week starts there.' },
        confirmed: { type: 'boolean', description: 'true to add them. Leave it out to get the plan read back first.' },
      },
    },
    annotations: { consequentialHint: true, untrustedContentHint: true },
    execute: ({ meetings, estimate, when, confirmed }) => {
      const { data } = store
      const est = str(estimate).trim()
      const minutes = est ? parseMinutes(est) : 15
      if (!minutes) throw new ToolError('estimate should be a length of time, such as 15m or 30m.')
      const mode = str(when).trim().toLowerCase() || 'day before'
      if (mode !== 'day before' && mode !== 'same day') throw new ToolError('when must be "day before" or "same day".')
      const ORDER: DayKey[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'weekend']
      // After a weekend head start the board shows next week, so none of its days has passed yet.
      const todayIdx = weekBegun() ? ORDER.indexOf(dayKeyForToday()) : -1
      const dayOf = (f: Found): DayKey | null => (f.ref.loc.kind === 'day' && f.ref.loc.day !== 'notes' ? f.ref.loc.day : null)
      const everything = allItems()
      const all = everything.filter((f) => f.block.eventId && dayOf(f))
      if (!all.length) return 'There are no meetings on this week. Import them (the ⋯ menu on the week) or add them, then ask again.'
      const asked = Array.isArray(meetings) ? (meetings as unknown[]).map((q) => str(q)).filter((q) => q.trim()) : []
      // Named meetings are matched among the meetings only, so a "Prep: …" item never shadows the meeting it is for.
      const meetingByText = (q: string): Found => {
        const lower = q.trim().toLowerCase()
        const byId = all.filter((f) => f.block.id === q || f.block.id.startsWith(lower))
        const exact = all.filter((f) => plain(f.block.text).toLowerCase() === lower)
        const hits = byId.length ? byId : exact.length ? exact : all.filter((f) => plain(f.block.text).toLowerCase().includes(lower))
        if (hits.length === 1) return hits[0]
        if (hits.length > 1) throw new ToolError(`"${q}" matches ${hits.length} meetings: ${hits.map((f) => `"${plain(f.block.text)}" (${f.where})`).join('; ')}. Use more of the text or the id.`)
        const other = everything.find((f) => plain(f.block.text).toLowerCase().includes(lower))
        throw new ToolError(
          other
            ? `"${plain(other.block.text)}" is not an imported meeting; add_items can add prep for it by hand.`
            : `No meeting matching "${q}" this week. Meetings: ${all.map((f) => `"${plain(f.block.text)}" (${f.where})`).join('; ')}.`,
        )
      }
      const chosen = asked.length ? asked.map(meetingByText) : all.filter((f) => ORDER.indexOf(dayOf(f)!) >= todayIdx)
      const prepped = new Set(everything.map((f) => f.block.prepFor).filter(Boolean))
      const title = (b: Block) => plain(b.text).replace(/^\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*/i, '').trim() || 'meeting'
      const capacity = (data.settings.dayHours ?? DEFAULT_DAY_HOURS) * 60
      const room = (d: DayKey) => (d === 'weekend' ? 'no hours set' : (() => { const free = capacity - totalMinutes(dayLoad(data.week.days[d])); return free > 0 ? `${formatMinutes(free)} free` : free === 0 ? 'full' : `over by ${formatMinutes(-free)}` })())

      interface Plan { f: Found; day: DayKey; target: DayKey; title: string; note: string }
      const plans: Plan[] = []
      const skipped: string[] = []
      for (const f of chosen) {
        const day = dayOf(f)!
        const t = title(f.block)
        const idx = ORDER.indexOf(day)
        if (idx < todayIdx) {
          skipped.push(`"${t}" on ${DAY_LABEL[day]} has already happened`)
          continue
        }
        if (prepped.has(f.block.eventId!)) {
          skipped.push(`"${t}" already has a prep item`)
          continue
        }
        let target = day
        let note = ''
        if (mode === 'day before') {
          if (idx === 0) note = ' (the week starts on Monday, so it stays on the day)'
          else if (idx - 1 < todayIdx) note = ' (the day before has passed, so it goes on the day)'
          else target = ORDER[idx - 1]
        }
        plans.push({ f, day, target, title: t, note })
      }
      if (!plans.length) {
        return `Nothing to add${skipped.length ? `: ${skipped.join('; ')}` : ''}.`
      }
      const going = confirmed === true
      const lines = [`${going ? 'Added' : 'Would add'} ${plans.length} prep item${plans.length === 1 ? '' : 's'}, ${formatMinutes(minutes)} each:`]
      for (const p of plans) {
        lines.push(`- "Prep: ${p.title}" on ${DAY_LABEL[p.target]} for ${DAY_LABEL[p.day]}'s ${plain(p.f.block.text)}${p.note} · ${DAY_LABEL[p.target]} ${room(p.target)}`)
      }
      if (skipped.length) lines.push(`Skipped: ${skipped.join('; ')}.`)
      if (!going) {
        lines.push('Read this back and ask. Call again with confirmed: true to add them; undo_last takes them all back.')
        return lines.join('\n')
      }
      const byDay = new Map<DayKey, Block[]>()
      for (const p of plans) {
        const block: Block = {
          ...newBlock('todo', esc(`Prep: ${p.title}`)),
          minutes,
          prepFor: p.f.block.eventId,
          ...(p.f.block.goalId ? { goalId: p.f.block.goalId } : {}),
        }
        const xs = byDay.get(p.target)
        if (xs) xs.push(block)
        else byDay.set(p.target, [block])
      }
      for (const [d, blocks] of byDay) store.insertBlocks({ kind: 'day', day: d }, undefined, blocks, undefined, false)
      return lines.join('\n')
    },
  },
  {
    name: 'search',
    description:
      'Find items anywhere: this week, every archived week, and the pages (items, journal entries, board cards, social posts). Match by words in the text, by goal, by done or open, and by a date range (weeks and journal entries carry dates; page items don\'t, so a date range leaves them out). Newest first, so the first hit answers "when did I last touch X?"; goal + done + a date range answers "what did I finish for hiring in August?".',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Words to look for in the text; all of them must appear. Optional when a goal is given.' },
        goal: { type: 'string', description: 'Only items linked to this goal, by name.' },
        status: { type: 'string', enum: ['any', 'done', 'open'], description: 'Only done or only open to-dos. Defaults to any.' },
        from: { type: 'string', description: 'Earliest date, as YYYY-MM-DD. Weeks that touch the range count.' },
        to: { type: 'string', description: 'Latest date, as YYYY-MM-DD.' },
        where: { type: 'string', enum: ['all', 'week', 'archive', 'pages'], description: 'Where to look. Defaults to all.' },
        limit: { type: 'number', description: 'How many hits to list. Defaults to 25.' },
      },
    },
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    execute: ({ query, goal, status, from, to, where, limit }) => {
      const words = str(query).toLowerCase().split(/\s+/).filter(Boolean)
      const g = str(goal).trim() ? resolveGoal(str(goal)) : undefined
      if (!words.length && !g) throw new ToolError('Give some words to look for, a goal, or both.')
      const want = str(status).trim().toLowerCase() || 'any'
      if (!['any', 'done', 'open'].includes(want)) throw new ToolError('status must be any, done or open.')
      const lo = str(from).trim()
      const hi = str(to).trim()
      if ((lo && !isIsoDate(lo)) || (hi && !isIsoDate(hi))) throw new ToolError('from and to must be dates written as YYYY-MM-DD.')
      const scope = str(where).trim().toLowerCase() || 'all'
      if (!['all', 'week', 'archive', 'pages'].includes(scope)) throw new ToolError('where must be all, week, archive or pages.')
      const max = Math.max(1, Math.floor(Number(limit) || 25))
      const { data } = store

      const dated = !!(lo || hi)
      const inRange = (start: string, end = start) => (!lo || end >= lo) && (!hi || start <= hi)
      const matches = (b: Block) => {
        if (g && b.goalId !== g.id) return false
        if (want === 'done' && !(b.type === 'todo' && b.done)) return false
        if (want === 'open' && !(b.type === 'todo' && !b.done)) return false
        if (words.length) {
          const t = plain(b.text).toLowerCase()
          if (!words.every((w) => t.includes(w))) return false
        }
        return true
      }
      interface Hit { place: string; block: Block }
      const hits: Hit[] = []
      let inWeek = 0
      let inArchive = 0
      let onPages = 0
      const collect = (blocks: Block[], place: string, bump: () => void) => {
        for (const b of blocks) {
          if (matches(b)) {
            hits.push({ place, block: b })
            bump()
          }
          if (b.children?.length) collect(b.children, place, bump)
        }
      }
      const weekEnd = (w: Week) => toISODate(dayDate(w.start, 6))
      if (scope === 'all' || scope === 'week') {
        if (inRange(data.week.start, weekEnd(data.week))) {
          for (const d of DAY_KEYS) collect(data.week.days[d], `This week · ${DAY_LABEL[d]}`, () => inWeek++)
        }
      }
      if (scope === 'all' || scope === 'archive') {
        for (const w of data.archive) {
          if (!inRange(w.start, weekEnd(w))) continue
          for (const d of DAY_KEYS) collect(w.days[d], `Week of ${formatWeekShort(w.start)} · ${DAY_LABEL[d]}`, () => inArchive++)
        }
      }
      if ((scope === 'all' || scope === 'pages')) {
        for (const l of data.lists) {
          const bump = () => onPages++
          if (!dated) {
            collect(l.items, l.name, bump)
            if (l.template) collect(l.template, `${l.name} › template`, bump)
            for (const c of l.columns ?? []) collect(c.blocks, `${l.name} › ${c.name}`, bump)
          }
          for (const e of l.entries ?? []) if (inRange(e.date)) collect(e.blocks, `${l.name} · ${e.date}`, bump)
          for (const [date, bs] of Object.entries(l.schedule ?? {})) if (inRange(date)) collect(bs, `${l.name} · ${date}`, bump)
        }
      }

      const what = [words.length ? `"${words.join(' ')}"` : null, g ? `goal "${g.label}"` : null, want !== 'any' ? want : null].filter(Boolean).join(', ')
      const span = lo || hi ? ` between ${lo || 'the start'} and ${hi || 'now'}` : ''
      if (!hits.length) return `Nothing matches ${what}${span}${dated && scope !== 'archive' && scope !== 'week' ? ' (page items have no dates, so a date range skips them)' : ''}.`
      const lines = [`${hits.length} hit${hits.length === 1 ? '' : 's'} for ${what}${span}: ${inWeek} this week, ${inArchive} in past weeks, ${onPages} on pages.`]
      const newest = hits.find((h) => h.place.startsWith('This week') || h.place.startsWith('Week of'))
      if (newest) lines.push(`Last touched: ${newest.place} — ${describe(newest.block)}.`)
      let last = ''
      for (const h of hits.slice(0, max)) {
        if (h.place !== last) {
          lines.push(`${h.place}:`)
          last = h.place
        }
        lines.push(`  ${describe(h.block)} (id ${shortId(h.block.id)})`)
      }
      if (hits.length > max) lines.push(`… and ${hits.length - max} more; raise limit or narrow the search.`)
      return lines.join('\n')
    },
  },
  {
    name: 'close_day',
    description:
      'Wrap up a day in one go: check off what the user says got done, move the day\'s remaining open to-dos to tomorrow (or Notes), and open today\'s journal entry, with a line in it if given. Meetings and repeating to-dos stay where they are. Without confirmed it only describes what it would do: read that back, ask, then call again with confirmed: true.',
    inputSchema: {
      type: 'object',
      properties: {
        done: { type: 'array', items: { type: 'string' }, description: 'What got done, each by text or id, all on that day. Optional.' },
        rest: { type: 'string', enum: ['tomorrow', 'notes', 'keep'], description: 'Where the rest of the day\'s open to-dos go. Defaults to tomorrow; on Friday and at the weekend that means Notes.' },
        day: { type: 'string', description: 'The day to close: Monday…Friday, Weekend, today, tomorrow. Defaults to today.' },
        journal: { type: 'string', description: 'A line for today\'s journal entry. Optional; the entry opens either way when there is a journal page.' },
        confirmed: { type: 'boolean', description: 'true to go ahead. Leave it out to get the plan read back first.' },
      },
    },
    annotations: { consequentialHint: true },
    execute: ({ done, rest, day, journal, confirmed }) => {
      const { data } = store
      const today = dayKeyForToday()
      if (!str(day).trim() && !weekBegun()) throw new ToolError('Next week is on the board ahead of time, so there is no today on it yet. Say which day to close.')
      const place = str(day).trim() ? resolvePlace(str(day)) : { label: DAY_LABEL[today], loc: { kind: 'day', day: today } as Loc }
      if (place.loc?.kind !== 'day' || place.loc.day === 'notes') throw new ToolError('Say a day of the week: Monday…Friday, Weekend, today or tomorrow.')
      const dayKey = place.loc.day
      const label = DAY_LABEL[dayKey]
      const mode = str(rest).trim().toLowerCase() || 'tomorrow'
      if (!['tomorrow', 'notes', 'keep'].includes(mode)) throw new ToolError('rest must be tomorrow, notes or keep.')

      const finished = (Array.isArray(done) ? done : []).map((q) => findItem(str(q), label))
      for (const f of finished) if (f.block.type !== 'todo') throw new ToolError(`"${plain(f.block.text)}" is not a to-do, so it cannot be checked off.`)
      const doneIds = new Set(finished.map((f) => f.ref.id))
      const todos = allItems(place).filter((f) => f.block.type === 'todo' && !f.block.done && !doneIds.has(f.ref.id))
      const stays = todos.filter((f) => f.block.eventId || f.block.routineId)
      const open = todos.filter((f) => !f.block.eventId && !f.block.routineId)
      const weekEnds = dayKey === 'fri' || dayKey === 'weekend'
      const toKey: DayKey | null = mode === 'keep' ? null : mode === 'notes' || weekEnds ? 'notes' : nextDay(dayKey)
      const journalPage = data.lists.find((l) => l.kind === 'journal')
      const line = str(journal).trim()
      const going = confirmed === true
      const names = (fs: Found[]) => fs.map((f) => `"${plain(f.block.text)}"`).join(', ')

      const lines = [`${going ? 'Wrapped up' : 'Wrapping up'} ${label}:`]
      lines.push(finished.length ? `- ${going ? 'Checked off' : 'Check off'} ${names(finished)}` : '- Nothing new to check off')
      if (!open.length) lines.push('- Nothing left to move')
      else if (toKey) lines.push(`- ${going ? 'Moved' : 'Move'} ${open.length} to ${DAY_LABEL[toKey]}: ${names(open)}${weekEnds && mode === 'tomorrow' ? ' (the week is ending, so they wait in Notes)' : ''}`)
      else lines.push(`- ${open.length} open to-do${open.length === 1 ? ' stays' : 's stay'} on ${label}: ${names(open)}`)
      if (stays.length) lines.push(`- ${stays.length} meeting${stays.length === 1 ? '' : 's'} or repeating to-do${stays.length === 1 ? '' : 's'} stay put`)
      if (journalPage) lines.push(`- ${going ? 'Opened' : 'Open'} today's entry in ${journalPage.name}${line ? ` with "${line}"` : ''}`)
      else if (line) lines.push('- There is no journal page to write in (create_page can make one)')
      if (!going) {
        lines.push('Read this back and ask. Call again with confirmed: true to do it; undo_last takes the whole thing back.')
        return lines.join('\n')
      }
      if (finished.length) store.setDoneMany(finished.map((f) => f.ref), true)
      if (toKey && open.length) store.moveMany(open.map((f) => f.ref), { kind: 'day', day: toKey })
      if (journalPage) {
        const entry = openEntry(journalPage.id, toISODate(new Date()))
        if (line) store.addBlock(entry, esc(line), 'text')
        goView({ name: 'list', listId: journalPage.id })
      }
      return lines.join('\n')
    },
  },
  {
    name: 'undo_last',
    description:
      'Put back the last change made through these tools, whole: an add, a batch, a move, a plan. Say what was undone. If things were changed by hand since, undoing would take those changes too, so it stops and says so unless force is true. Call again to undo the change before that.',
    inputSchema: {
      type: 'object',
      properties: { force: { type: 'boolean', description: 'true to undo even though later hand-made changes go with it. Only after the user says so.' } },
    },
    execute: ({ force }) => {
      const last = actions[actions.length - 1]
      if (!last) return 'Nothing to put back: no change has been made through these tools yet.'
      if (!store.historyHas(last.top) || !store.historyHas(last.first)) {
        actions.pop()
        return `"${last.tool}" can no longer be put back: it was already undone by hand (⌘Z), or the history has moved on since (a sync, a new week, or too many changes). Change it by hand instead.`
      }
      const later = store.historySince(last.top)
      if (later > 0 && force !== true) {
        throw new ToolError(`${later} change${later === 1 ? '' : 's'} made by hand since would be undone too. Ask, then call again with force: true to go ahead, or change it by hand instead.`)
      }
      let taken = 0
      while (store.historyHas(last.first) && store.undo()) taken++
      // A weekend head start taken back leaves the review sheet showing a week that is no longer up for review.
      if (last.tool === 'start_next_week') reviewOpenAtom.set(false)
      actions.pop()
      undone.push({ ...last, serial: store.historySerial(), depth: store.historyLength() })
      return `Put back: ${last.summary.split('\n')[0].replace(/[.:]$/, '')}${later > 0 ? ` (and ${later} later hand-made change${later === 1 ? '' : 's'})` : ''}. ${taken} step${taken === 1 ? '' : 's'} undone.`
    },
  },
  {
    name: 'redo_last',
    description: 'Do the last undone tool change again, whole. Only works right after undo_last, before anything else changes.',
    inputSchema: { type: 'object', properties: {} },
    execute: () => {
      const last = undone[undone.length - 1]
      if (!last) return 'Nothing to redo.'
      const before = store.historySerial()
      const stands = before === last.serial && store.historyLength() === last.depth
      let taken = 0
      for (let i = 0; stands && i < last.steps && store.redo(); i++) taken++
      undone.pop()
      if (!taken) return 'That change cannot be redone any more: something else changed since it was undone.'
      actions.push({ tool: last.tool, summary: last.summary, steps: taken, first: before + 1, top: store.historySerial() })
      return `Done again: ${last.summary.split('\n')[0].replace(/[.:]$/, '')}.`
    },
  },
  {
    name: 'set_appearance',
    description:
      'Change how the planner looks: light, auto or dark theme; the accent colour (iris, teal, green, amber, rose, graphite, or any hex colour); the look, clean (the paper design) or modern (tonal, dark-first); and whether imported meetings show their times. Set one or several at once.',
    inputSchema: {
      type: 'object',
      properties: {
        theme: { type: 'string', enum: ['light', 'auto', 'dark'], description: 'Colour theme.' },
        accent: { type: 'string', description: 'Accent colour: a preset name (iris, teal, green, amber, rose, graphite) or a hex colour like #5b979f.' },
        look: { type: 'string', enum: ['clean', 'modern'], description: 'The look: clean or modern.' },
        meeting_times: { type: 'string', enum: ['shown', 'hidden'], description: 'Whether imported meetings show their start time ahead of the title.' },
      },
    },
    execute: ({ theme, accent, look, meeting_times }) => {
      const changes: string[] = []
      const t = str(theme).trim().toLowerCase()
      if (t) {
        const map: Record<string, Theme> = { light: 'light', auto: 'system', system: 'system', dark: 'dark' }
        if (!map[t]) throw new ToolError('theme must be light, auto, or dark.')
        store.setTheme(map[t])
        changes.push(`theme ${t}`)
      }
      const a = str(accent).trim().toLowerCase()
      if (a) {
        const preset = ACCENTS.find((p) => p.id === a)
        if (preset) store.setAccent(preset.id)
        else if (/^#[0-9a-f]{6}$/.test(a)) store.setAccent(a)
        else throw new ToolError(`accent must be one of ${ACCENTS.map((p) => p.id).join(', ')}, or a hex colour like #5b979f.`)
        changes.push(`accent ${a}`)
      }
      const l = str(look).trim().toLowerCase()
      if (l) {
        if (l !== 'clean' && l !== 'modern') throw new ToolError('look must be clean or modern.')
        store.setLook(l)
        changes.push(`${l} look`)
      }
      const mt = str(meeting_times).trim().toLowerCase()
      if (mt) {
        if (mt !== 'shown' && mt !== 'hidden') throw new ToolError('meeting_times must be shown or hidden.')
        store.setHideMeetingTimes(mt === 'hidden')
        changes.push(`meeting times ${mt}`)
      }
      if (!changes.length) throw new ToolError('Say what to change: theme, accent, look, or meeting_times.')
      return `Appearance updated: ${changes.join(', ')}.`
    },
  },
  {
    name: 'get_settings',
    description:
      'Every setting in Settings: theme, accent, look, meeting times, goal labels, weekday capacity, where checked-off to-dos go, the goals page, the cover, and which connections (calendar sync, cloud sync, voice & chat) are set up. Read-only; never returns keys.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
    execute: () => {
      const { data } = store
      const s = data.settings
      const accent = ACCENTS.find((a) => a.id === s.accent)
      const goalPages = goalsPages(data).map((l) => l.name)
      const theme = s.theme === 'system' ? 'auto' : s.theme
      const cover = s.coverHidden ? 'hidden' : s.cover ? 'a photo' : 'the placeholder art'
      return [
        `Theme: ${theme}`,
        `Accent: ${accent ? accent.id : s.accent}`,
        `Look: ${s.look ?? 'clean'}`,
        `Meeting times: ${s.hideMeetingTimes ? 'hidden' : 'shown'}`,
        `Goal labels: ${goalMarkerOf(s.goalMarker)}`,
        `Capacity: ${s.dayHours ?? DEFAULT_DAY_HOURS} hours of work in a weekday`,
        `Checked off: ${s.doneToTop ? 'rises to the top' : 'stays put'}`,
        `Goals ${goalPages.length > 1 ? 'pages' : 'page'}: ${goalPages.length ? goalPages.join(', ') : 'none (goals are off)'}`,
        `Cover: ${cover}`,
        `Calendar sync: ${s.calendar ? s.calendar.provider : 'off'}`,
        `Cloud sync: ${{ unconfigured: 'not set up', 'signed-out': 'signed out', syncing: 'on, syncing', synced: 'on', error: 'on, with an error' }[syncStatusAtom()]}`,
        `Voice & chat: ${s.geminiKey ? 'on' : 'off'}`,
      ].join('\n')
    },
  },
  {
    name: 'set_preferences',
    description:
      'Change the planner\'s working preferences: how linked items show their goal (tag, plain, dot, or none), how many hours of work a weekday holds for the capacity readout, and whether a checked-off to-do rises to the top of its list or stays put. Set one or several at once. Appearance settings live in set_appearance.',
    inputSchema: {
      type: 'object',
      properties: {
        goal_labels: { type: 'string', enum: ['tag', 'plain', 'dot', 'none'], description: 'How an item shows the goal it is linked to.' },
        weekday_hours: { type: 'number', description: 'Hours of work a weekday holds, 1 to 16; omit to leave as is, or pass 0 to go back to the default.' },
        checked_off: { type: 'string', enum: ['stays put', 'rises to the top'], description: 'Where a to-do goes when it is checked off.' },
      },
    },
    execute: ({ goal_labels, weekday_hours, checked_off }) => {
      const changes: string[] = []
      const g = str(goal_labels).trim().toLowerCase()
      if (g) {
        const marker = GOAL_MARKERS.find((m) => m.id === g)
        if (!marker) throw new ToolError('goal_labels must be tag, plain, dot, or none.')
        store.setGoalMarker(marker.id)
        changes.push(`goal labels ${marker.id}`)
      }
      if (weekday_hours !== undefined && weekday_hours !== null && weekday_hours !== '') {
        const h = Number(weekday_hours)
        if (!Number.isFinite(h) || h < 0 || h > 16) throw new ToolError('weekday_hours must be a number from 1 to 16, or 0 for the default.')
        store.setDayHours(h > 0 ? h : undefined)
        changes.push(h > 0 ? `${h} hours in a weekday` : `the default ${DEFAULT_DAY_HOURS} hours in a weekday`)
      }
      const c = str(checked_off).trim().toLowerCase()
      if (c) {
        const rise = /^(rise|rises|top|rises to the top)$/.test(c)
        if (!rise && !/^(stay|stays|stays put|put)$/.test(c)) throw new ToolError('checked_off must be "stays put" or "rises to the top".')
        store.setDoneToTop(rise)
        changes.push(`checked-off to-dos ${rise ? 'rise to the top' : 'stay put'}`)
      }
      if (!changes.length) throw new ToolError('Say what to change: goal_labels, weekday_hours, or checked_off.')
      return `Preferences updated: ${changes.join(', ')}.`
    },
  },
  {
    name: 'open_settings',
    description:
      'Open Settings for the user, or one of its connection panels: calendar sync (Google or Outlook sign-in), cloud sync (sign in by email), or voice & chat (the assistant\'s key). Signing in and keys are done by the user in the panel; this only opens it.',
    inputSchema: {
      type: 'object',
      properties: {
        panel: { type: 'string', enum: ['settings', 'calendar', 'sync', 'voice'], description: 'Which panel; omit for the Settings drawer itself.' },
      },
    },
    execute: ({ panel }) => {
      const p = str(panel).trim().toLowerCase() || 'settings'
      // The guide is a view, not a panel: one tool opens it.
      if (p === 'help' || p === 'guide') throw new ToolError('The guide opens with open_view: { view: "guide" }.')
      if (p !== 'settings' && p !== 'calendar' && p !== 'sync' && p !== 'voice') throw new ToolError('panel must be settings, calendar, sync, or voice.')
      panelRequestAtom.set(p)
      const names = { settings: 'Settings', calendar: 'Calendar sync', sync: 'Sync', voice: 'Voice & chat' } as const
      return `Opened ${names[p]}.${p === 'settings' ? '' : ' The user finishes signing in there.'}`
    },
  },
  {
    name: 'open_view',
    description: 'Bring this week or a page (Icebox, Board, Gratitude Journal, Gantt, …) onto the screen so the user can see it.',
    inputSchema: {
      type: 'object',
      properties: {
        view: { type: 'string', description: '"this week", "review" (the weekly review of last week), "guide" (how this works), or a page name.' },
      },
      required: ['view'],
    },
    execute: ({ view }) => {
      const v = str(view).trim()
      if (!v || /^(this )?week$/i.test(v) || DAY_BY_NAME[v.toLowerCase()]) {
        reviewOpenAtom.set(false)
        goView({ name: 'week' })
        return 'Showing this week.'
      }
      if (/^(the )?(guide|help|how (this|it) works)$/i.test(v)) {
        const view = viewAtom()
        const from = view.name === 'guide' ? view.from : view
        reviewOpenAtom.set(false)
        goView({ name: 'guide', from })
        return 'Showing the guide: how this works.'
      }
      if (/^(the |weekly )?review$|^last week/i.test(v)) {
        if (!store.data.archive.length) throw new ToolError('There is no past week to review yet.')
        reviewOpenAtom.set(true)
        return 'Showing the weekly review of last week.'
      }
      const place = resolvePlace(v)
      if (!place.list) {
        goView({ name: 'week' })
        return `Showing this week (${place.label}).`
      }
      reviewOpenAtom.set(false)
      goView({ name: 'list', listId: place.list.id })
      return `Showing ${place.list.name}.`
    },
  },
  {
    name: 'set_card_field',
    description:
      "Fill in a field on a board card: assignee, due date (YYYY-MM-DD), description, tags (comma-separated; new names are created), estimate (working days, e.g. 3d or 2w), or what it depends on (other cards by name, comma-separated; 'none' clears). Field names are the board's own, such as Assignee, Due, Estimate, Depends on.",
    inputSchema: {
      type: 'object',
      properties: {
        item: { type: 'string', description: 'The card, by text or id.' },
        board: { type: 'string', description: 'The board page. Optional when there is only one.' },
        field: { type: 'string', description: 'Field name, e.g. Assignee, Due, Tags, Description.' },
        value: { type: 'string', description: 'The value; empty clears it. Tags, or the cards a card depends on, as a comma-separated list.' },
      },
      required: ['item', 'field', 'value'],
    },
    execute: ({ item, board, field, value }) => {
      const list = pageByName(str(board), 'board')
      const f = findItem(str(item), list.name)
      const fname = str(field).trim().toLowerCase()
      const def = (list.cardFields ?? []).find((c) => c.name.toLowerCase() === fname) ?? (list.cardFields ?? []).find((c) => c.name.toLowerCase().includes(fname))
      if (!def) throw new ToolError(`"${list.name}" has no field "${field}". Fields: ${(list.cardFields ?? []).map((c) => c.name).join(', ')}.`)
      let stored = str(value).trim()
      let shown = stored
      if (stored && def.type === 'date' && !isIsoDate(stored)) throw new ToolError(`${def.name} needs a date written as YYYY-MM-DD.`)
      if (stored && def.type === 'estimate') {
        const days = parseEstimate(stored)
        if (days == null) throw new ToolError(`${def.name} needs a number of working days, such as 3, 3d, or 2w.`)
        stored = String(days)
        shown = formatEstimate(days)
      }
      if (def.type === 'depends') {
        const names = /^(none|nothing|clear|-)$/i.test(stored) ? [] : stored.split(',').map((n) => n.trim()).filter(Boolean)
        const found = names.map((n) => findItem(n, list.name))
        if (found.some((c) => c.block.id === f.block.id)) throw new ToolError(`"${plain(f.block.text)}" can't depend on itself.`)
        stored = [...new Set(found.map((c) => c.block.id))].join(',')
        shown = found.map((c) => `"${plain(c.block.text)}"`).join(', ')
      }
      if (def.type === 'tags') {
        const names = stored.split(',').map((n) => n.trim()).filter(Boolean)
        const ids = names.map((n) => {
          const existing = (store.data.lists.find((l) => l.id === list.id)?.tags ?? []).find((t) => t.name.toLowerCase() === n.toLowerCase())
          return existing ? existing.id : store.addBoardTag(list.id, n)
        })
        stored = ids.join(',')
        shown = names.join(', ')
      }
      store.updateBlock(f.ref.loc, f.ref.id, { fields: { ...(f.block.fields ?? {}), [def.id]: stored } }, f.ref.parentId)
      return stored ? `Set ${def.name} of "${plain(f.block.text)}" to ${shown}.` : `Cleared ${def.name} on "${plain(f.block.text)}".`
    },
  },
  {
    name: 'add_column',
    description: 'Add a new column to a board page, after the existing ones.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'The column name.' },
        board: { type: 'string', description: 'The board page. Optional when there is only one.' },
      },
      required: ['name'],
    },
    execute: ({ name, board }) => {
      const n = str(name).trim()
      if (!n) throw new ToolError('Give the column a name.')
      const list = pageByName(str(board), 'board')
      if ((list.columns ?? []).some((c) => c.name.toLowerCase() === n.toLowerCase())) throw new ToolError(`"${list.name}" already has a column called "${n}".`)
      store.addColumn(list.id, n)
      return `Added column "${n}" to ${list.name}.`
    },
  },
  {
    name: 'add_journal_entry',
    description:
      "Start a new entry in a journal page, seeded from the page's template, dated today or a given day. Use add_items with the journal's name to write into it afterwards.",
    inputSchema: {
      type: 'object',
      properties: {
        page: { type: 'string', description: 'The journal page. Optional when there is only one.' },
        date: { type: 'string', description: 'Entry date as YYYY-MM-DD. Defaults to today.' },
      },
    },
    execute: ({ page, date }) => {
      const list = pageByName(str(page), 'journal')
      const d = str(date).trim() || toISODate(new Date())
      if (!isIsoDate(d)) throw new ToolError('date must be written as YYYY-MM-DD.')
      if ((list.entries ?? []).some((e) => e.date === d)) return `${list.name} already has an entry for ${d}; add_items writes into it.`
      openEntry(list.id, d)
      return `Started the ${d} entry in ${list.name}.`
    },
  },
  {
    name: 'edit_task',
    description: 'Rename or reschedule a task on a Gantt timeline page. Dates are written as YYYY-MM-DD.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'The task, by name or id from get_items.' },
        page: { type: 'string', description: 'The Gantt page. Optional when there is only one.' },
        name: { type: 'string', description: 'New name.' },
        start: { type: 'string', description: 'New first day, YYYY-MM-DD.' },
        end: { type: 'string', description: 'New last day, YYYY-MM-DD.' },
      },
      required: ['task'],
    },
    execute: ({ task, page, name, start, end }) => {
      const { list, task: t } = findTask(str(task), str(page) || undefined)
      const patch: { name?: string; start?: string; end?: string } = {}
      const n = str(name).trim()
      const s0 = str(start).trim()
      const e0 = str(end).trim()
      if (n) patch.name = n
      if (s0) {
        if (!isIsoDate(s0)) throw new ToolError('start must be a date written as YYYY-MM-DD.')
        patch.start = s0
      }
      if (e0) {
        if (!isIsoDate(e0)) throw new ToolError('end must be a date written as YYYY-MM-DD.')
        patch.end = e0
      }
      if (!Object.keys(patch).length) throw new ToolError('Give a new name, start, or end.')
      if ((patch.end ?? t.end) < (patch.start ?? t.start)) throw new ToolError('end must not be before start.')
      store.updateTask(list.id, t.id, patch)
      return `Updated "${t.name}" on ${list.name}: ${patch.name ?? t.name}, ${patch.start ?? t.start} → ${patch.end ?? t.end}.`
    },
  },
  {
    name: 'delete_task',
    description: 'Remove a task from a Gantt timeline page for good.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'The task, by name or id.' },
        page: { type: 'string', description: 'The Gantt page. Optional when there is only one.' },
      },
      required: ['task'],
    },
    annotations: { consequentialHint: true },
    execute: ({ task, page }) => {
      const { list, task: t } = findTask(str(task), str(page) || undefined)
      store.deleteTask(list.id, t.id)
      return `Deleted task "${t.name}" from ${list.name}.`
    },
  },
  {
    name: 'create_workback',
    description:
      "Plan a board backwards from a due date onto a Gantt page: each card becomes a task sized by its Estimate (working days, 1 when unset) and placed so whatever it depends on finishes first, with the final tasks ending on the due date. Cards in a Done column are left out. Running it again for the same board rebuilds that page. To plan from a start date instead, use plan_forward.",
    inputSchema: {
      type: 'object',
      properties: {
        board: { type: 'string', description: 'The board page. Optional when there is only one.' },
        due: { type: 'string', description: 'The date everything must be finished by, as YYYY-MM-DD.' },
        name: { type: 'string', description: 'Name for the Gantt page. Defaults to "<board> workback".' },
      },
      required: ['due'],
    },
    execute: ({ board, due, name }) => {
      const list = pageByName(str(board), 'board')
      const d = str(due).trim()
      if (!isIsoDate(d)) throw new ToolError('due must be a date written as YYYY-MM-DD.')
      const { cards, skipped } = boardCards(list)
      let plan: ReturnType<typeof planWorkback>
      try {
        plan = planWorkback(cards, d)
      } catch (e) {
        throw new ToolError(`${(e as Error).message} Change a "Depends on" with set_card_field, then try again.`)
      }
      const page = buildPlanPage(list, plan.tasks, str(name).trim(), `${list.name} workback`, { boardId: list.id, due: d })

      const q = (n: string) => `"${n}"`
      const lines = [
        `${page.existing ? 'Rebuilt' : 'Created'} "${page.name}": ${page.built.length} tasks working back from ${plan.due}${plan.due !== d ? ` (${d} is a weekend)` : ''} on working days${skipped ? `; ${skipped} done card${skipped === 1 ? '' : 's'} left out` : ''}.`,
      ]
      if (plan.late.length) {
        lines.push(`Warning: "${plan.late[0].name}" would have to start ${plan.late[0].start}, which has passed${plan.late.length > 1 ? ` (${plan.late.length} tasks start in the past)` : ''}. Move the due date out or cut estimates.`)
      }
      if (plan.defaulted.length) lines.push(`No estimate on ${plan.defaulted.map(q).join(', ')}: given 1 day each. Set one with set_card_field.`)
      if (plan.unlinked.length) {
        const one = plan.unlinked.length === 1
        lines.push(`Not linked to anything: ${plan.unlinked.map(q).join(', ')}. ${one ? 'It ends' : 'They run side by side and end'} on the due date; add a "Depends on" to sequence ${one ? 'it' : 'them'}.`)
      }
      lines.push(...taskLines(cards, plan.tasks))
      return lines.join('\n')
    },
  },
  {
    name: 'plan_forward',
    description:
      "Plan a board forwards from a start date (today unless given) onto a Gantt page: each card becomes a task sized by its Estimate (working days, 1 when unset); cards that wait for nothing start on the first day, and every other card starts the working day after the last card it depends on ends. The reply names what to start with and the finish day, and says whether a due date fits. Done-column cards are left out; running it again rebuilds the page. To plan back from a due date, use create_workback.",
    inputSchema: {
      type: 'object',
      properties: {
        board: { type: 'string', description: 'The board page. Optional when there is only one.' },
        start: { type: 'string', description: 'The day to start, as YYYY-MM-DD. Defaults to today; a weekend slides to the Monday after.' },
        due: { type: 'string', description: 'Optional: a date everything should be finished by, as YYYY-MM-DD, to check the plan against.' },
        name: { type: 'string', description: 'Name for the Gantt page. Defaults to "<board> plan".' },
      },
    },
    execute: ({ board, start, due, name }) => {
      const list = pageByName(str(board), 'board')
      const s = str(start).trim()
      if (s && !isIsoDate(s)) throw new ToolError('start must be a date written as YYYY-MM-DD.')
      const d = str(due).trim()
      if (d && !isIsoDate(d)) throw new ToolError('due must be a date written as YYYY-MM-DD.')
      const from = s || toISODate(new Date())
      const { cards, skipped } = boardCards(list)
      let plan: ReturnType<typeof planForward>
      try {
        plan = planForward(cards, from)
      } catch (e) {
        throw new ToolError(`${(e as Error).message} Change a "Depends on" with set_card_field, then try again.`)
      }
      const page = buildPlanPage(list, plan.tasks, str(name).trim(), `${list.name} plan`, { boardId: list.id, start: plan.start })

      const q = (n: string) => `"${n}"`
      const n = page.built.length
      const lines = [
        `${page.existing ? 'Rebuilt' : 'Created'} "${page.name}": ${n} task${n === 1 ? '' : 's'} planned forward from ${plan.start}${plan.start !== from ? ` (${from} is a weekend)` : ''} on working days, finishing ${plan.finish}${skipped ? `; ${skipped} done card${skipped === 1 ? '' : 's'} left out` : ''}.`,
      ]
      if (plan.unlinked.length === n && n > 1) {
        lines.push(`No card depends on another, so all ${n} start on ${plan.start} side by side and the plan is only as long as the longest estimate. Add a "Depends on" with set_card_field to sequence them.`)
      } else {
        lines.push(`Start with ${plan.first.map(q).join(', ')}: ${plan.first.length === 1 ? 'it waits for nothing' : 'they wait for nothing, so they run side by side'}.`)
        if (plan.unlinked.length) {
          const one = plan.unlinked.length === 1
          lines.push(`Not linked to anything: ${plan.unlinked.map(q).join(', ')}. ${one ? 'It starts' : 'They start'} on the first day beside the rest; add a "Depends on" to sequence ${one ? 'it' : 'them'}.`)
        }
      }
      if (d) {
        const dueDay = toISODate(prevWorkingDay(parseISODate(d)))
        const dueText = dueDay === d ? `the due date ${d}` : `${dueDay}, the last working day before ${d}`
        const over = workingDaysBetween(dueDay, plan.finish)
        const days = (k: number) => `${k} working day${k === 1 ? '' : 's'}`
        if (over > 0) lines.push(`That runs ${days(over)} past ${dueText}. Cut estimates, drop a "Depends on" so more runs side by side, or start earlier.`)
        else if (over === 0) lines.push(`That lands right on ${dueText}.`)
        else lines.push(`That fits, with ${days(-over)} to spare before ${dueText}.`)
      }
      if (plan.defaulted.length) lines.push(`No estimate on ${plan.defaulted.map(q).join(', ')}: given 1 day each. Set one with set_card_field.`)
      lines.push(...taskLines(cards, plan.tasks))
      return lines.join('\n')
    },
  },
  {
    name: 'add_post',
    description:
      'Add a post to a social media page. Without a date it goes into the Ideas or Drafts lane; with a date it sits on that day at its stage, so an idea or a draft can be pencilled onto a day while a scheduled post is one meant to go out. Platforms are named the way the page shows them (X, LinkedIn…); new names are added. Notes go under the post.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'The post, or the idea for one, as the user phrased it.' },
        page: { type: 'string', description: 'The social media page. Optional when there is only one.' },
        stage: { type: 'string', enum: ['idea', 'draft', 'scheduled', 'posted'], description: 'Defaults to idea without a date, scheduled with one (posted for a past day).' },
        date: { type: 'string', description: 'The day: YYYY-MM-DD, today, tomorrow, a weekday name, or "next day with room" under the platform targets.' },
        platforms: { type: 'string', description: 'Comma-separated platform names, e.g. "X, LinkedIn".' },
        notes: { type: 'string', description: 'Lines to keep under the post: the angle, a draft, links. One per line.' },
      },
      required: ['text'],
    },
    execute: (a) => {
      const list = socialPage(str(a.page))
      const text = str(a.text).trim()
      if (!text) throw new ToolError('Give the post some text.')
      const stageIn = str(a.stage).trim().toLowerCase()
      if (stageIn && !(STAGES as readonly string[]).includes(stageIn)) throw new ToolError('stage must be idea, draft, scheduled, or posted.')
      const ids = str(a.platforms).trim() ? resolvePlatforms(list, str(a.platforms)) : []
      const block: Block = { ...newBlock('bullet', esc(text)), fields: { [PLATFORMS_FIELD]: ids.join(','), [STATUS_FIELD]: 'idea' } }
      const notes = str(a.notes).split('\n').map((l) => l.trim()).filter(Boolean)
      if (notes.length) block.children = notes.map((l) => newBlock('text', esc(l)))
      const today = toISODate(new Date())
      const dateIn = str(a.date).trim()
      const date = dateIn && !OFF_CALENDAR.test(dateIn) ? postDate(dateIn, list, block) : undefined
      const stage = (stageIn || (date ? (date < today ? 'posted' : 'scheduled') : 'idea')) as Stage
      if (!date && (stage === 'scheduled' || stage === 'posted')) throw new ToolError(`A ${stage} post needs a day. Give a date, or make it an idea or a draft.`)
      block.fields![STATUS_FIELD] = stage
      const loc: Loc = date ? { kind: 'schedule', listId: list.id, date } : { kind: 'list', listId: list.id }
      store.insertBlocks(loc, undefined, [block], undefined, false)
      const names = platformNames(currentList(list.id), block)
      const as = stage === 'idea' ? 'an idea' : stage === 'draft' ? 'a draft' : stage
      const where = date ? `on ${fmtPostDay(date)}` : `in ${stage === 'idea' ? 'Ideas' : 'Drafts'}`
      return `Added "${text}" as ${as}${names ? ` for ${names}` : ''} ${where}${notes.length ? `, with ${notes.length} ${notes.length === 1 ? 'note' : 'notes'}` : ''} (id ${shortId(block.id)}).`
    },
  },
  {
    name: 'edit_post',
    description:
      'Change a post on a social media page: its stage (idea, draft, scheduled, posted), its platforms, or the day it sits on; a date of "none" takes it off the calendar back to its lane. A past post asking "did it go out?" is answered with stage posted, or given a new day when it did not. The words themselves change with edit_item.',
    inputSchema: {
      type: 'object',
      properties: {
        post: { type: 'string', description: 'The post, by text or the id from get_items.' },
        page: { type: 'string', description: 'The social media page. Optional when there is only one.' },
        stage: { type: 'string', enum: ['idea', 'draft', 'scheduled', 'posted'], description: 'Scheduled and posted need the post on a day.' },
        date: { type: 'string', description: 'YYYY-MM-DD, today, tomorrow, a weekday name, "next day with room", or "none" to take it off the calendar.' },
        platforms: { type: 'string', description: 'Comma-separated platform names; replaces the current ones. Empty clears them.' },
      },
      required: ['post'],
    },
    execute: ({ post, page, stage, date, platforms }) => {
      const list = socialPage(str(page))
      const p = findPost(list, str(post))
      const text = plain(p.block.text)
      const s = str(stage).trim().toLowerCase()
      if (s && !(STAGES as readonly string[]).includes(s)) throw new ToolError('stage must be idea, draft, scheduled, or posted.')
      const d = str(date).trim()
      const hasPlatforms = platforms !== undefined && platforms !== null
      if (!s && !d && !hasPlatforms) throw new ToolError('Say what to change: stage, date, or platforms.')
      const ref: BlockRef = { id: p.block.id, loc: p.loc }
      const changes: string[] = []
      if (d && OFF_CALENDAR.test(d)) {
        if (s === 'scheduled' || s === 'posted') throw new ToolError(`A ${s} post lives on a day. Give it a date, or make it an idea or a draft.`)
        const lane = (s || stageOf(p.block, false)) as Stage
        if (p.date) store.moveMany([ref], { kind: 'list', listId: list.id }, undefined, undefined, (b) => withStage(b, lane))
        else if (s) store.updateBlock(p.loc, p.block.id, withStage(p.block, lane))
        changes.push(`off the calendar, ${lane === 'idea' ? 'in Ideas' : 'in Drafts'}`)
      } else if (d) {
        const to = postDate(d, list, p.block)
        const keep = (s || stageOf(p.block, !!p.date)) as Stage
        if (to !== p.date) store.moveMany([ref], { kind: 'schedule', listId: list.id, date: to }, undefined, undefined, (b) => withStage(b, keep))
        else if (s) store.updateBlock(p.loc, p.block.id, withStage(p.block, keep))
        changes.push(`${keep} on ${fmtPostDay(to)}`)
      } else if (s) {
        if ((s === 'scheduled' || s === 'posted') && !p.date) throw new ToolError(`"${text}" is not on a day yet. Give it a date too, or make it an idea or a draft.`)
        store.updateBlock(p.loc, p.block.id, withStage(p.block, s as Stage))
        changes.push(s)
      }
      if (hasPlatforms) {
        const ids = resolvePlatforms(list, str(platforms))
        const now = findPost(currentList(list.id), p.block.id)
        store.updateBlock(now.loc, now.block.id, { fields: { ...now.block.fields, [PLATFORMS_FIELD]: ids.join(',') } })
        const names = platformNames(currentList(list.id), { ...now.block, fields: { ...now.block.fields, [PLATFORMS_FIELD]: ids.join(',') } })
        changes.push(names ? `for ${names}` : 'with no platform')
      }
      return `"${text}" is now ${changes.join(', ')}.`
    },
  },
  {
    name: 'confirm_posts',
    description:
      'Mark posts whose day has passed as posted, answering the "did it go out?" they ask on a social media page: scheduled posts and drafts that were pencilled onto a day alike. Every one of them, only the ones named, or all but the ones named. A post that did not go out keeps asking until edit_post gives it a new day or takes it back to a lane.',
    inputSchema: {
      type: 'object',
      properties: {
        page: { type: 'string', description: 'The social media page. Optional when there is only one.' },
        posts: { type: 'string', description: 'Comma-separated posts (text or id) to confirm. Leave out for all of them.' },
        except: { type: 'string', description: 'Comma-separated posts that did not go out; they stay unconfirmed.' },
      },
    },
    execute: ({ page, posts, except }) => {
      const list = socialPage(str(page))
      const today = toISODate(new Date())
      const late = awaiting(list, today)
      if (!late.length) return `Nothing to confirm on ${list.name}: every post whose day has passed is marked posted.`
      const named = (csv: string) => csv.split(',').map((n) => n.trim()).filter(Boolean).map((n) => findPost(list, n))
      const only = str(posts).trim() ? named(str(posts)) : undefined
      const skip = new Set(named(str(except)).map((p) => p.block.id))
      for (const p of only ?? []) {
        if (!late.some((l) => l.block.id === p.block.id)) throw new ToolError(`"${plain(p.block.text)}" is not waiting to be confirmed: it is ${p.date ? stateOf(p.block, p.date, today) : 'in a lane'}.`)
      }
      const chosen = (only ?? late).filter((p) => !skip.has(p.block.id))
      if (!chosen.length) throw new ToolError('Every post named was excepted, so nothing changed.')
      store.setFieldsMany(chosen.map((p) => ({ id: p.block.id, loc: p.loc })), { [STATUS_FIELD]: 'posted' })
      const left = late.filter((p) => !chosen.some((c) => c.block.id === p.block.id))
      const done = chosen.map((p) => `"${plain(p.block.text)}" (${p.date}${stateOf(p.block, p.date!, today) === 'lapsed' ? ', was a draft' : ''})`).join(', ')
      return `Marked ${chosen.length === 1 ? '' : `${chosen.length} `}as posted: ${done}.${left.length ? ` Still asking: ${left.map((p) => `"${plain(p.block.text)}" (${p.date})`).join(', ')}.` : ''}`
    },
  },
  {
    name: 'set_target',
    description:
      'Set how many posts a week a platform aims for on a social media page; the calendar counts scheduled and posted ones against it week by week. A platform the page has not seen yet is added. A target of 0 clears it.',
    inputSchema: {
      type: 'object',
      properties: {
        platform: { type: 'string', description: 'The platform, as the page names it (X, LinkedIn, Substack…).' },
        target: { type: 'number', description: 'Posts a week to aim for; 0 clears the target.' },
        page: { type: 'string', description: 'The social media page. Optional when there is only one.' },
      },
      required: ['platform', 'target'],
    },
    execute: ({ platform, target, page }) => {
      const list = socialPage(str(page))
      const name = str(platform).trim()
      if (!name) throw new ToolError('Say which platform.')
      const n = Number(target)
      if (!Number.isInteger(n) || n < 0 || n > 99) throw new ToolError('target must be a whole number of posts a week, 0 to clear it.')
      const [id] = resolvePlatforms(list, name)
      store.setTagTarget(list.id, id, n || undefined)
      const shown = currentList(list.id).tags?.find((t) => t.id === id)?.name ?? name
      return n ? `${shown} now aims for ${n} ${n === 1 ? 'post' : 'posts'} a week on ${list.name}.` : `${shown} has no weekly target on ${list.name} now.`
    },
  },
  {
    name: 'mine_ideas',
    description:
      'Find things worth posting about in what the planner already knows: to-dos finished this week and the weeks before, journal lines, and goals that moved, weightiest first (a goal, an estimate, notes), each with a platform to suggest. Without confirmed it only lists them: offer the user a hook for each, then call again with confirmed: true and picks to file the chosen ones into Ideas on the social page, each with a note on where it came from.',
    inputSchema: {
      type: 'object',
      properties: {
        page: { type: 'string', description: 'The social media page. Optional when there is only one.' },
        weeks: { type: 'number', description: 'How many past weeks to look back over besides this one. Defaults to 3, at most 12.' },
        limit: { type: 'number', description: 'How many to list. Defaults to 8, at most 15.' },
        picks: {
          type: 'array',
          description: 'With confirmed: the ones to file, in order.',
          items: {
            type: 'object',
            properties: {
              pick: { type: 'string', description: 'The number or the id from the list.' },
              text: { type: 'string', description: 'The idea reworded as a hook. Defaults to the listed text.' },
              platforms: { type: 'string', description: 'Comma-separated platform names. Defaults to the suggestion.' },
            },
            required: ['pick'],
          },
        },
        confirmed: { type: 'boolean', description: 'true to file the picks. Leave it out to get the list first.' },
      },
    },
    annotations: { consequentialHint: true },
    execute: ({ page, weeks, limit, picks, confirmed }) => {
      const list = socialPage(str(page))
      const back = str(weeks).trim() === '' ? 3 : Number(weeks)
      if (!Number.isInteger(back) || back < 0 || back > 12) throw new ToolError('weeks must be a whole number from 0 to 12.')
      const max = str(limit).trim() === '' ? 8 : Number(limit)
      if (!Number.isInteger(max) || max < 1 || max > 15) throw new ToolError('limit must be a whole number from 1 to 15.')
      const today = toISODate(new Date())
      const all = mineIdeas(store.data, { weeks: back, used: minedSources(currentList(list.id)) })
      const shown = all.slice(0, max)
      const span = back ? `this week and the ${back === 1 ? 'one' : back} before it` : 'this week'
      if (!shown.length) throw new ToolError(`Nothing to mine from ${span}: no finished to-dos, journal lines or goal progress that ${list.name} has not already turned into an idea. Try more weeks.`)
      const suggest = (c: Candidate) => suggestPlatform(list, c, today)

      if (confirmed !== true) {
        const lines = [`${shown.length} things you could post about, from ${span}:`]
        shown.forEach((c, i) => {
          const p = suggest(c)
          lines.push(`${i + 1}. "${c.text}" · ${c.source}${p ? ` · ${p}` : ''} (id ${shortId(c.id)})`)
        })
        if (all.length > shown.length) lines.push(`${all.length - shown.length} more behind these; raise limit to see them.`)
        lines.push('Nothing is filed yet. Offer the user a hook for each, then call again with confirmed: true and picks (number or id, with text and platforms if reworded) for the ones they want.')
        return lines.join('\n')
      }

      const wanted = Array.isArray(picks) ? (picks as Args[]) : []
      if (!wanted.length) throw new ToolError('With confirmed, say which to file: picks: [{ pick: "1" }, …], using the numbers or ids from the list.')
      const filed: string[] = []
      // Every pick is matched to the list before the first is filed, so they all land or none do.
      const chosen = new Map<string, { c: Candidate; w: Args }>()
      for (const w of wanted) {
        const key = str(w.pick).trim()
        const n = Number(key)
        const c =
          key && Number.isInteger(n) && n >= 1 && n <= shown.length
            ? shown[n - 1]
            : all.find((x) => x.id === key) ?? (key.length >= ID_PREFIX_MIN ? all.find((x) => x.id.startsWith(key.toLowerCase())) : undefined)
        if (!c) throw new ToolError(`"${key}" is not in the list. Use a number from 1 to ${shown.length}, or an id the list shows. Nothing was filed.`)
        if (!chosen.has(c.id)) chosen.set(c.id, { c, w })
      }
      for (const { c, w } of chosen.values()) {
        const text = str(w.text).trim() || c.text
        const platform = str(w.platforms).trim() || suggest(c) || ''
        const ids = platform ? resolvePlatforms(list, platform) : []
        const block: Block = {
          ...newBlock('bullet', esc(text)),
          fields: { [PLATFORMS_FIELD]: ids.join(','), [STATUS_FIELD]: 'idea', [SOURCE_FIELD]: c.id },
          children: [c.note, ...c.lines].map((l) => newBlock('text', esc(l))),
        }
        store.insertBlocks({ kind: 'list', listId: list.id }, undefined, [block], undefined, false)
        filed.push(`"${text}"${platform ? ` [${platform}]` : ''} (id ${shortId(block.id)})`)
      }
      return `Filed ${filed.length} into Ideas on ${list.name}: ${filed.join('; ')}. Each carries a note on where it came from.`
    },
  },
  {
    name: 'plan_campaign',
    description:
      'Plan the posts around an event on a social media page, such as a talk or a launch: an announcement two weeks before, a teaser a week before, a post on the day, a recap two days after, and a write-up a week after on a newsletter platform. Each lands as a draft on a working day with a note on its role. Without confirmed it only describes the plan: read it back, ask, then call again with confirmed: true.',
    inputSchema: {
      type: 'object',
      properties: {
        event: { type: 'string', description: 'What it is for, as the user says it, e.g. "the WebMCP talk at JSConf".' },
        date: { type: 'string', description: 'The event day: YYYY-MM-DD, today, tomorrow, or a weekday name.' },
        page: { type: 'string', description: 'The social media page. Optional when there is only one.' },
        platforms: { type: 'string', description: 'Comma-separated platform names. Defaults to every platform on the page; newsletter-like ones get the write-up.' },
        beats: { type: 'string', description: 'Comma-separated subset of announce, teaser, day-of, recap, newsletter. Defaults to all five.' },
        details: { type: 'string', description: 'A line kept under every post, such as the link or the venue. Optional.' },
        confirmed: { type: 'boolean', description: 'true to add the drafts. Leave it out to get the plan read back first.' },
      },
      required: ['event', 'date'],
    },
    annotations: { consequentialHint: true },
    execute: ({ event, date, page, platforms, beats, details, confirmed }) => {
      const list = socialPage(str(page))
      const what = str(event).trim()
      if (!what) throw new ToolError('Say what the campaign is for, such as "the WebMCP talk at JSConf".')
      const when = str(date).trim()
      if (!when) throw new ToolError('Say the event day: YYYY-MM-DD, today, tomorrow, or a weekday name.')
      if (/\b(room|open|none)\b/i.test(when)) throw new ToolError('The event needs a real day: YYYY-MM-DD, today, tomorrow, or a weekday name.')
      const today = toISODate(new Date())
      const eventDay = postDate(when, list, newBlock('bullet'))
      const names = str(platforms).trim()
        ? str(platforms).split(',').map((n) => n.trim()).filter(Boolean)
        : (currentList(list.id).tags ?? []).map((t) => t.name)
      if (!names.length) throw new ToolError(`${list.name} has no platforms yet. Name them, e.g. platforms: "X, LinkedIn, Substack".`)
      const keys = str(beats).trim() ? str(beats).split(',').filter((b) => b.trim()).map(beatKey) : undefined
      const plan = planCampaign({ event: what, date: eventDay, today, platforms: names, beats: keys })
      if (!plan.posts.length) throw new ToolError(`Nothing left to plan: ${plan.skipped.join('; ')}. For something that has passed, add a recap with add_post.`)
      const busy = plan.posts.filter((p) => (list.schedule?.[p.date] ?? []).some((b) => committed(stateOf(b, p.date, today))))

      if (confirmed !== true) {
        const lines = [`Campaign for "${what}" on ${fmtPostDay(eventDay)}: ${plan.posts.length} drafts on ${list.name}.`]
        lines.push(...campaignLines(plan))
        if (plan.skipped.length) lines.push(`Left out: ${plan.skipped.join('; ')}.`)
        if (busy.length) lines.push(`Already posting those days: ${busy.map((p) => fmtPostDay(p.date)).join(', ')}; the drafts would sit beside what is there.`)
        lines.push('Nothing is added yet. Read this back, adjust the date, platforms or beats if needed, then call again with confirmed: true.')
        return lines.join('\n')
      }

      const added = placeCampaign(list, what, plan, names, str(details).trim())
      return `Added ${added.length} drafts for "${what}" on ${list.name}: ${added.join('; ')}. Each carries a note on its role; write the words with edit_item, and edit_post marks one scheduled or moves it.`
    },
  },
  {
    name: 'kickoff',
    description:
      "Set up a launch, a talk or any dated project in one go: a board of cards with estimates and what each waits for, a goal the week's items can point at, a timeline worked back from the day, and, when there is a social media page, the campaign posts around it. Pass the pieces of work as tasks, or leave them out for a starter set to edit. Without confirmed it only describes what it would make: read it back, ask, then call again with confirmed: true. One undo_last takes the whole thing back.",
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'What is launching, e.g. "WebMCP talk". Names the board, the goal and the timeline.' },
        date: { type: 'string', description: 'The launch or event day, as YYYY-MM-DD.' },
        tasks: {
          type: 'array',
          description:
            'The pieces of work, in order: each has text, an estimate in working days ("2d", "1w", "4h"; 1 day when unset) and after, the texts of the tasks it waits for, comma-separated. Leave out for a starter set.',
          items: {
            type: 'object',
            properties: {
              text: { type: 'string' },
              estimate: { type: 'string' },
              after: { type: 'string' },
            },
            required: ['text'],
          },
        },
        platforms: { type: 'string', description: 'Comma-separated platforms for the campaign posts. Defaults to every platform on the social page; "none" skips the campaign.' },
        social: { type: 'string', description: 'The social media page for the campaign. Optional when there is only one.' },
        goals_page: { type: 'string', description: 'The page to put the goal on. Defaults to the first goals page; with none, a page called "Goals" is made.' },
        confirmed: { type: 'boolean', description: 'true to make it all. Leave it out to get the plan read back first.' },
      },
      required: ['name', 'date'],
    },
    annotations: { consequentialHint: true },
    execute: ({ name, date, tasks, platforms, social, goals_page, confirmed }) => {
      const what = str(name).trim()
      if (!what) throw new ToolError('Say what is launching, such as "WebMCP talk".')
      const d = str(date).trim()
      if (!isIsoDate(d)) throw new ToolError('date must be a day written as YYYY-MM-DD.')
      const today = toISODate(new Date())
      if (d < today) throw new ToolError(`${d} has passed. A kickoff needs a day still to come.`)
      const { data } = store
      const pageNamed = (n: string) => data.lists.find((l) => l.name.toLowerCase() === n.toLowerCase())
      const timelineName = `${what} timeline`
      for (const n of [what, timelineName]) if (pageNamed(n)) throw new ToolError(`A page called "${n}" already exists. Pick another name for the launch.`)

      // The work: the tasks as given, or the starter set.
      const given = Array.isArray(tasks) ? tasks.length > 0 : !!str(tasks).trim()
      let parsed: KickoffTask[]
      try {
        parsed = parseKickoffTasks(given ? tasks : STARTER_TASKS, () => crypto.randomUUID())
      } catch (e) {
        throw new ToolError((e as Error).message)
      }

      // The goal: one of that name already there is reused; otherwise it goes on a goals page.
      const existingGoal = goalsOf(data).find((g) => g.name.toLowerCase() === what.toLowerCase())
      const gp = str(goals_page).trim()
      const goalsPage = existingGoal ? undefined : gp ? pageByName(gp) : (goalsPages(data)[0] ?? pageNamed('Goals'))

      // The campaign: on the social page, when there is one and it has platforms.
      const wantNone = /^(none|no|skip)$/i.test(str(platforms).trim())
      const socials = data.lists.filter((l) => l.kind === 'social')
      const sp = str(social).trim()
      let socialList: List | undefined
      if (!wantNone) {
        if (sp) socialList = socialPage(sp)
        else if (socials.length > 1) throw new ToolError(`Which social media page for the campaign? ${socials.map((l) => l.name).join(', ')}. Name it with social, or platforms: "none" to skip the posts.`)
        else socialList = socials[0]
      }
      const named = wantNone ? [] : str(platforms).split(',').map((n) => n.trim()).filter(Boolean)
      if (named.length && !socialList) throw new ToolError('There is no social media page for the campaign posts. Create one with create_page (kind social) first, or leave platforms out.')
      const names = socialList ? (named.length ? named : (socialList.tags ?? []).map((t) => t.name)) : []

      let kick: ReturnType<typeof planKickoff>
      try {
        kick = planKickoff({ name: what, date: d, today, tasks: parsed, platforms: names })
      } catch (e) {
        throw new ToolError(`${(e as Error).message} Change what those tasks wait for, then try again.`)
      }
      const { plan, campaign } = kick
      const q = (n: string) => `"${n}"`
      const n = parsed.length
      const first = plan.tasks[0].start
      const lateLine = plan.late.length
        ? `Warning: ${q(plan.late[0].name)} would have to start ${plan.late[0].start}, which has passed${plan.late.length > 1 ? ` (${plan.late.length} tasks start in the past)` : ''}. Move the day out or cut estimates.`
        : ''
      const goalLine = existingGoal
        ? `Goal ${q(existingGoal.label)} is already on ${existingGoal.page}, so it is reused.`
        : `Goal ${q(what)} on ${goalsPage ? goalsPage.name : 'a new page called "Goals"'}, for the week's items to point at.`
      const campaignHead = campaign
        ? `Campaign on ${socialList!.name}: ${campaign.posts.length} draft${campaign.posts.length === 1 ? '' : 's'} for ${names.join(', ')}`
        : socialList
          ? `No campaign: ${socialList.name} has no platforms yet. Name some with platforms, e.g. "X, LinkedIn".`
          : wantNone
            ? 'No campaign, as asked.'
            : 'No campaign: there is no social media page. Create one with create_page (kind social) to plan the posts.'

      if (confirmed !== true) {
        const lines = [`Kickoff for ${q(what)} on ${fmtPostDay(d)}. It would make:`]
        lines.push(`1. Board ${q(what)}: ${n} card${n === 1 ? '' : 's'} in To do with estimates and what each waits for${given ? '' : ' (a starter set, since no tasks were given; pass tasks to use your own)'}.`)
        lines.push(`2. ${goalLine}`)
        lines.push(`3. Timeline ${q(timelineName)}: ${n} task${n === 1 ? '' : 's'} working back from ${plan.due}${plan.due !== d ? ` (${d} is a weekend)` : ''} on working days, starting ${first}.`)
        if (lateLine) lines.push(`   ${lateLine}`)
        if (plan.defaulted.length) lines.push(`   No estimate on ${plan.defaulted.map(q).join(', ')}: 1 day each.`)
        lines.push(...taskLines(kick.cards, plan.tasks).map((l) => `   ${l}`))
        lines.push(`4. ${campaignHead}${campaign ? ':' : ''}`)
        if (campaign) {
          lines.push(...campaignLines(campaign).map((l) => `   ${l}`))
          if (campaign.skipped.length) lines.push(`   Left out: ${campaign.skipped.join('; ')}.`)
        }
        lines.push('Nothing is made yet. Read this back, adjust the name, day, tasks or platforms if needed, then call again with confirmed: true.')
        return lines.join('\n')
      }

      // Make it all. Every step lands on the undo stack of this one call, so undo_last takes it back together.
      const estimate = { id: crypto.randomUUID(), name: 'Estimate', type: 'estimate' as const }
      const depends = { id: crypto.randomUUID(), name: 'Depends on', type: 'depends' as const }
      const cards: Block[] = parsed.map((t) => ({
        id: t.id,
        type: 'text',
        text: esc(t.text),
        fields: { ...(t.estimate != null ? { [estimate.id]: String(t.estimate) } : {}), ...(t.after.length ? { [depends.id]: t.after.join(',') } : {}) },
      }))
      const boardId = store.addList(what, 'board', {
        columns: [
          { id: crypto.randomUUID(), name: 'To do', blocks: cards },
          { id: crypto.randomUUID(), name: 'In progress', blocks: [] },
          { id: crypto.randomUUID(), name: 'Done', blocks: [] },
        ],
        cardFields: [
          { id: crypto.randomUUID(), name: 'Assignee', type: 'person' },
          { id: crypto.randomUUID(), name: 'Due', type: 'date' },
          estimate,
          depends,
          { id: crypto.randomUUID(), name: 'Tags', type: 'tags' },
          { id: crypto.randomUUID(), name: 'Description', type: 'text' },
        ],
        tags: [],
      })
      let goalWhere = existingGoal?.page ?? ''
      if (!existingGoal) {
        const goal = newBlock('goal', esc(what))
        if (goalsPage) store.insertBlocks({ kind: 'list', listId: goalsPage.id }, undefined, [goal], undefined, false)
        else store.addList('Goals', 'doc', { items: [goal] })
        goalWhere = goalsPage?.name ?? 'Goals'
      }
      const page = buildPlanPage(currentList(boardId), plan.tasks, timelineName, timelineName, { boardId, due: d })
      const added = campaign && socialList ? placeCampaign(socialList, what, campaign, names, '') : []

      const lines = [
        `Set up ${q(what)} for ${fmtPostDay(d)}: board ${q(what)} with ${n} card${n === 1 ? '' : 's'} in To do; goal ${q(what)} on ${goalWhere}${existingGoal ? ' (already there)' : ''}; timeline ${q(page.name)} with ${n} task${n === 1 ? '' : 's'} working back from ${plan.due}, starting ${first}; ${added.length ? `${added.length} campaign drafts on ${socialList!.name}: ${added.join('; ')}` : 'no campaign posts'}. undo_last takes it all back.`,
      ]
      if (lateLine) lines.push(lateLine)
      lines.push(...taskLines(kick.cards, plan.tasks))
      return lines.join('\n')
    },
  },
  {
    name: 'create_page',
    description:
      'Create a new page in the sidebar and show it: a doc (a simple list), a kanban board, a journal with dated entries, a Gantt timeline, or a social media page (ideas and drafts over the weeks ahead, posts tagged by platform). New pages come with starter content to edit.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'The page name.' },
        kind: { type: 'string', enum: ['doc', 'board', 'journal', 'gantt', 'social'], description: 'What kind of page. Defaults to doc.' },
      },
      required: ['name'],
    },
    execute: ({ name, kind }) => {
      const n = str(name).trim()
      if (!n) throw new ToolError('Give the page a name.')
      const k = (str(kind).trim().toLowerCase() || 'doc') as List['kind']
      if (!['doc', 'board', 'journal', 'gantt', 'social'].includes(k as string)) throw new ToolError('kind must be doc, board, journal, gantt, or social.')
      const { data, addList } = store
      if (data.lists.some((l) => l.name.toLowerCase() === n.toLowerCase())) throw new ToolError(`A page called "${n}" already exists.`)
      goView({ name: 'list', listId: addList(n, k) })
      return `Created the ${k} page "${n}" and opened it.`
    },
  },
  {
    name: 'delete_page',
    description: 'Delete a page from the sidebar for good, with everything on it. Ask the user before using this.',
    inputSchema: {
      type: 'object',
      properties: {
        page: { type: 'string', description: 'The page name, exactly.' },
      },
      required: ['page'],
    },
    annotations: { consequentialHint: true },
    execute: ({ page }) => {
      const n = str(page).trim().toLowerCase()
      const { data, deleteList } = store
      const list = data.lists.find((l) => l.name.toLowerCase() === n)
      if (!list) throw new ToolError(`No page called "${page}" (the name must match exactly). Pages: ${data.lists.map((l) => l.name).join(', ')}.`)
      deleteList(list.id)
      goView({ name: 'week' })
      return `Deleted the page "${list.name}".`
    },
  },
  {
    name: 'get_review',
    description:
      'Read the weekly review: how a past week went (to-dos done, carried and finished, by day) and, for last week, what is still waiting in Notes with how many weeks each item has rolled over and its id. Use it to sum up the week or before triaging with move_item, complete_item and delete_item.',
    inputSchema: {
      type: 'object',
      properties: {
        week: { type: 'string', description: 'A date inside the week, as YYYY-MM-DD. Leave out for last week.' },
      },
    },
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    execute: ({ week }) => {
      const w = archivedWeek(str(week))
      const { archive } = store.data
      const isLast = w.id === archive[0].id
      const s = reviewStats(w)
      const lines: string[] = []
      lines.push(`Week of ${formatWeekShort(w.start)} (${formatWeekRange(w.start)}) · ${w.reviewed ? 'reviewed' : isLast ? 'review still open' : 'not reviewed'}`)
      lines.push(
        `Done ${s.done} · carried ${s.carried} · finished ${s.finished === null ? 'n/a' : `${s.finished}%`}` +
          (s.bestDay ? ` · best day ${DAY_LABEL[s.bestDay]}` : ''),
      )
      lines.push('By day: ' + s.days.map((d) => `${DAY_SHORT[d.key]} ${d.done}/${d.total}`).join(', '))
      const goalList = goalsOf(store.data)
      if (goalList.length) {
        const at = archive.findIndex((x) => x.id === w.id)
        lines.push('Goals: ' + describeBalance(goalBalance(goalList, w, archive.slice(at + 1)), 'that week'))
      }
      const done = s.doneByDay.flatMap((g) => g.blocks.map((b) => `${plain(b.text)} (${DAY_SHORT[g.key]})`))
      if (done.length) lines.push(`Done: ${done.slice(0, 8).join('; ')}${done.length > 8 ? `; +${done.length - 8} more` : ''}`)
      if (isLast) {
        const waiting = notesToTriage()
        if (!waiting.length) lines.push('Nothing is waiting in Notes.')
        else {
          lines.push(`Waiting in Notes (${waiting.length}):`)
          for (const b of waiting.slice(0, 12)) {
            const age = carryCount(b)
            lines.push(`- ${plain(b.text)}${age ? ` · ${weeksLabel(age)}` : ''} (id ${shortId(b.id)})`)
          }
          if (waiting.length > 12) lines.push(`… and ${waiting.length - 12} more; get_items with where=Notes lists them all.`)
          lines.push('Place each with move_item (a day, Icebox or a page), complete_item or delete_item; finish_review closes the review.')
        }
      }
      return lines.join('\n')
    },
  },
  {
    name: 'finish_review',
    description:
      'Close last week\'s review: mark it reviewed and put the review sheet away. Whatever is still in Notes stays there, so this also serves as "carry everything over" when the user has no time to triage.',
    inputSchema: { type: 'object', properties: {} },
    execute: () => {
      const { data, markReviewed } = store
      const w = data.archive[0]
      if (!w) throw new ToolError('There is no past week to review yet.')
      const label = `the week of ${formatWeekShort(w.start)}`
      if (w.reviewed) {
        reviewOpenAtom.set(false)
        return `The review of ${label} was already finished.`
      }
      const waiting = notesToTriage().length
      markReviewed(w.id)
      reviewOpenAtom.set(false)
      return `Finished the review of ${label}. ${waiting === 0 ? 'Notes is clear.' : `${waiting} item${waiting === 1 ? '' : 's'} stay in Notes.`}`
    },
  },
  {
    name: 'start_next_week',
    description:
      'On a Saturday or Sunday, close the week early instead of waiting for Monday: this week goes to the archive, next week takes the board, and the review comes up with every unfinished to-do (the weekend\'s too) waiting in Notes. Use it when the user wants to review the week or triage and plan next week over the weekend. Then get_review lists what is waiting, move_item, complete_item and delete_item place each item, and finish_review closes the review.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { consequentialHint: true },
    execute: () => {
      const { data, startNextWeek } = store
      const now = new Date()
      if (!isWeekend(now)) {
        throw new ToolError(`It is ${DAY_LABEL[dayKeyForToday()]}, so the week is still running; it rolls over on its own on Monday. Next week can be started early on Saturday or Sunday.`)
      }
      if (data.week.start >= nextWeekStart(now)) {
        throw new ToolError(`Next week (the week of ${formatWeekShort(data.week.start)}) is already on the board. get_review shows what is waiting in Notes.`)
      }
      if (!canStartNextWeek(data, now) || !startNextWeek()) {
        throw new ToolError('The week on the board is behind the calendar. Reload the page so it catches up, then ask again.')
      }
      const after = store.data
      if (after.settings.calendar) void importWeekMeetings(false)
      reviewOpenAtom.set(true)
      const waiting = notesToTriage().length
      return (
        `Started the week of ${formatWeekShort(after.week.start)}. The week of ${formatWeekShort(data.week.start)} is archived and its review is open` +
        (after.settings.calendar ? '; next week\'s meetings are being imported' : '') +
        `. ${waiting === 0 ? 'Nothing is waiting in Notes.' : `${waiting} to-do${waiting === 1 ? '' : 's'} waiting in Notes to triage: get_review lists them; move_item, complete_item and delete_item place each; finish_review closes the review.`}`
      )
    },
  },
]

const UNTRACKED = new Set(['undo_last', 'redo_last'])

/** Every tool, with changes to the document remembered so undo_last can take a whole call back. */
export const TOOL_SPECS: ToolSpec[] = RAW_SPECS.map((spec) => {
  if (spec.annotations?.readOnlyHint || UNTRACKED.has(spec.name)) return spec
  return {
    ...spec,
    execute: async (args) => {
      const before = store.historySerial()
      let result: string
      try {
        result = await spec.execute(args)
      } catch (e) {
        // Whatever a failed call did get done is still one thing undo_last can take back.
        recordAction(spec.name, `What "${spec.name}" changed before it failed`, before)
        throw e
      }
      recordAction(spec.name, result, before)
      return result
    },
  }
})
