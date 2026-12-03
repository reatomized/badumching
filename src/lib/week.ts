import type { AppData, Block, BlockType, DayKey, Routine, RoutineDay, Week } from './types'
import { DAY_KEYS, WEEKDAYS } from './types'

const uid = () => crypto.randomUUID()

/**
 * An id derived from a seed, for blocks the app makes on its own (rollover copies, routine
 * instances). Two devices that derive the same block get the same id, so sync merges them
 * instead of keeping one of each.
 */
export function stableId(seed: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x9747b28c
  for (let i = 0; i < seed.length; i++) {
    const c = seed.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193)
    h2 = Math.imul(h2 ^ c, 0x01000193)
  }
  return `s${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`
}

export function toISODate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function parseISODate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}

/** ISO date of the Monday of the week containing `d`. */
export function weekStart(d = new Date()): string {
  const date = new Date(d)
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7))
  return toISODate(date)
}

export function emptyWeek(start: string): Week {
  return {
    id: uid(),
    start,
    days: Object.fromEntries(DAY_KEYS.map((k) => [k, []])) as unknown as Week['days'],
  }
}

export const WEEKDAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri'] as const

/** Every day a routine can land on, in week order. */
export const ROUTINE_DAYS: RoutineDay[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'weekend']

/** `days` as a routine stores them: known days only, each once, in week order. */
export function orderDays(days: Iterable<RoutineDay>): RoutineDay[] {
  const chosen = new Set(days)
  return ROUTINE_DAYS.filter((d) => chosen.has(d))
}

/** The days a routine comes back on, in week order. */
export function routineDays(r: Routine): RoutineDay[] {
  return r.repeat === 'custom' ? orderDays(r.days ?? []) : [...WEEKDAY_KEYS]
}

/** How a routine repeats, for a badge or a reply: "every weekday", "every Wednesday", "on Mon, Wed, weekend", "every day". */
export function repeatLabel(r: Routine): string {
  const days = routineDays(r)
  if (!days.length) return 'never'
  if (days.length === ROUTINE_DAYS.length) return 'every day'
  if (days.length === WEEKDAY_KEYS.length && !days.includes('weekend')) return 'every weekday'
  const name = (d: RoutineDay) => (d === 'weekend' ? 'weekend' : WEEKDAYS.find((w) => w.key === d)!.label)
  if (days.length === 1) return `every ${name(days[0])}`
  return `on ${days.map((d) => (d === 'weekend' ? 'weekend' : name(d).slice(0, 3))).join(', ')}`
}

/** A fresh instance of a routine for one day; with a seed (the week and day), the same one on every device. */
export function routineInstance(r: Routine, seed?: string): Block {
  return {
    id: seed ? stableId(`routine:${r.id}:${seed}`) : uid(),
    type: 'todo',
    text: r.text,
    done: false,
    routineId: r.id,
    ...(r.minutes ? { minutes: r.minutes } : {}),
    ...(r.goalId ? { goalId: r.goalId } : {}),
  }
}

/** Give each day a routine covers an instance of it, where it doesn't have one yet. */
export function stampRoutines(week: Week, routines: Routine[]): Week {
  if (!routines.length) return week
  const days = { ...week.days }
  for (const k of ROUTINE_DAYS) {
    const missing = routines.filter((r) => routineDays(r).includes(k) && !days[k].some((b) => b.routineId === r.id))
    if (!missing.length) continue
    // After the calendar events, ahead of the day's other to-dos.
    let cut = 0
    while (cut < days[k].length && days[k][cut].eventId) cut++
    days[k] = [...days[k].slice(0, cut), ...missing.map((r) => routineInstance(r, `${week.start}:${k}`)), ...days[k].slice(cut)]
  }
  return { ...week, days }
}

/** Take a routine off the days it no longer covers: open instances go, done ones stay as plain to-dos. */
export function trimRoutine(week: Week, routine: Routine): Week {
  const keep = new Set<DayKey>(routineDays(routine))
  const days = { ...week.days }
  for (const k of DAY_KEYS) {
    if (keep.has(k) || !days[k].some((b) => b.routineId === routine.id)) continue
    days[k] = days[k].flatMap((b) => (b.routineId !== routine.id ? [b] : b.done ? [{ ...b, routineId: undefined }] : []))
  }
  return { ...week, days }
}

export function dayDate(start: string, offset: number): Date {
  const d = parseISODate(start)
  d.setDate(d.getDate() + offset)
  return d
}

export function formatWeekTitle(start: string): string {
  return parseISODate(start).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })
}

export function formatWeekShort(start: string): string {
  return parseISODate(start).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/** Upgrade data saved before blocks existed: bare items become to-dos. */
export function migrate(data: AppData): AppData {
  const fix = (blocks: Block[]): Block[] =>
    blocks.map((b) => ({
      ...b,
      type: (b.type ?? 'todo') as BlockType,
      children: b.children && fix(b.children),
    }))
  // Calendar events lead each day; earlier imports appended them after the to-dos.
  const eventsFirst = (blocks: Block[]): Block[] => [
    ...blocks.filter((b) => b.eventId),
    ...blocks.filter((b) => !b.eventId),
  ]
  const fixWeek = (w: Week): Week => ({
    ...w,
    days: Object.fromEntries(
      DAY_KEYS.map((k) => [k, eventsFirst(fix(w.days[k] ?? []))]),
    ) as unknown as Week['days'],
  })
  return {
    ...data,
    week: fixWeek(data.week),
    archive: data.archive.map(fixWeek),
    folders: data.folders ?? [],
    routines: data.routines ?? [],
    lists: data.lists.map((l) => ({
      ...l,
      // 'list' and 'doc' merged into one freeform Page kind.
      kind: l.kind === 'journal' || l.kind === 'board' || l.kind === 'gantt' || l.kind === 'social' ? l.kind : 'doc',
      items: fix(l.items),
    })),
  }
}

/**
 * Unfinished to-dos, including ones nested inside toggles, under calendar
 * events or under other to-dos, as fresh flat copies that count one more
 * rollover. Events belong to their week and recurring to-dos regenerate, so
 * neither is carried.
 */
function unfinishedTodos(blocks: Block[], seed: string): Block[] {
  return blocks.flatMap((b) => {
    const nested = b.children?.length ? unfinishedTodos(b.children, seed) : []
    if (b.eventId || b.routineId) return nested
    if (b.type === 'todo' && !b.done) {
      return [
        { ...b, id: stableId(`carry:${b.id}:${seed}`), children: undefined, carried: true, carries: (b.carries ?? 0) + 1 },
        ...nested,
      ]
    }
    return nested
  })
}

/**
 * Fresh copies with completed to-dos removed; other block types survive, and
 * the to-dos still open have sat through one more rollover.
 */
function pruneDone(blocks: Block[], seed: string): Block[] {
  return blocks
    .filter((b) => !(b.type === 'todo' && b.done))
    .map((b) => ({
      ...b,
      id: stableId(`keep:${b.id}:${seed}`),
      carries: b.type === 'todo' ? (b.carries ?? 0) + 1 : b.carries,
      children: b.children && pruneDone(b.children, seed),
    }))
}

/**
 * Archive the stored week untouched, start the week beginning `start`, and copy
 * unfinished weekday to-dos into Notes for triage (marked `carried`). Notes keeps
 * everything except completed to-dos. Everything the rollover creates gets an id
 * derived from what it came from, so two devices rolling the same week over
 * produce the same blocks and sync merges them rather than doubling them.
 */
function rollover(data: AppData, start: string): AppData {
  const carried = DAY_KEYS.filter((k) => k !== 'notes').flatMap((k) =>
    unfinishedTodos(data.week.days[k], start),
  )
  const fresh = stampRoutines({ ...emptyWeek(start), id: stableId(`week:${start}`) }, data.routines ?? [])
  fresh.days.notes = [...pruneDone(data.week.days.notes, start), ...carried]

  return { ...data, week: fresh, archive: [data.week, ...data.archive] }
}

/** If the stored week is older than the current one, roll it over into a fresh current week. */
export function rolloverIfNeeded(data: AppData): AppData {
  const current = weekStart()
  return data.week.start >= current ? data : rollover(data, current)
}

export function isWeekend(d = new Date()): boolean {
  const dow = d.getDay()
  return dow === 0 || dow === 6
}

/** ISO date of the Monday after the week containing `d`. */
export function nextWeekStart(d = new Date()): string {
  const date = parseISODate(weekStart(d))
  date.setDate(date.getDate() + 7)
  return toISODate(date)
}

/**
 * The weekdays of the week beginning `start` that are still ahead, today included: where
 * something new can land. All five once next week is up early; none on a weekend while the
 * board still shows the week that is ending.
 */
export function weekdaysAhead(start: string, now = new Date()): DayKey[] {
  const today = toISODate(now)
  return WEEKDAYS.filter((d) => toISODate(dayDate(start, d.offset)) >= today).map((d) => d.key)
}

/**
 * `count` picks from `days` at random but spread evenly: every pass hands one to each day in
 * a fresh shuffled order before any day gets a second. Empty when there are no days.
 */
export function dealAcross<T>(days: readonly T[], count: number, random: () => number = Math.random): T[] {
  const out: T[] = []
  while (days.length && out.length < count) {
    const pass = [...days]
    for (let i = pass.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      ;[pass[i], pass[j]] = [pass[j], pass[i]]
    }
    out.push(...pass.slice(0, count - out.length))
  }
  return out
}

/**
 * Whether the week can be closed early: it is Saturday or Sunday and the board still
 * shows the week that is ending, so the review and the triage into next week can
 * happen now instead of waiting for Monday's rollover.
 */
export function canStartNextWeek(data: AppData, now = new Date()): boolean {
  return isWeekend(now) && data.week.start === weekStart(now)
}

/**
 * The weekend head start: the rollover Monday would do, done now. The week goes to
 * the archive with its review open, next week takes the board, and whatever was left
 * (the weekend's open to-dos included) waits in Notes. Unchanged when it is not the
 * weekend or next week is already up.
 */
export function earlyRollover(data: AppData, now = new Date()): AppData {
  return canStartNextWeek(data, now) ? rollover(data, nextWeekStart(now)) : data
}

/** ISO-8601 week number of the week starting on `start` (a Monday). */
export function weekNumber(start: string): number {
  const thu = dayDate(start, 3)
  const jan4 = new Date(thu.getFullYear(), 0, 4)
  const jan4Week = new Date(jan4)
  jan4Week.setDate(jan4.getDate() - ((jan4.getDay() + 6) % 7))
  return Math.round((thu.getTime() - jan4Week.getTime()) / (7 * 86_400_000)) + 1
}

/** "Aug 31 – Sep 6" */
export function formatWeekRange(start: string): string {
  const fmt = (d: Date) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  return `${fmt(parseISODate(start))} – ${fmt(dayDate(start, 6))}`
}

/** Open and done to-do counts, including ones nested inside toggles. */
export function countTodos(blocks: Block[]): { open: number; done: number } {
  return blocks.reduce(
    (acc, b) => {
      if (b.type === 'todo') acc[b.done ? 'done' : 'open']++
      if (b.children?.length) {
        const nested = countTodos(b.children)
        acc.open += nested.open
        acc.done += nested.done
      }
      return acc
    },
    { open: 0, done: 0 },
  )
}

export function weekTotals(week: Week): { open: number; done: number } {
  return countTodos(DAY_KEYS.flatMap((k) => week.days[k]))
}

/** The most recent archived week, while its Monday review is still open. */
export function pendingReview(data: AppData): Week | null {
  const last = data.archive[0]
  return last && !last.reviewed ? last : null
}

/** How many rollovers a to-do has survived; older data only knows that it was carried once. */
export function carryCount(b: Block): number {
  return b.carries ?? (b.carried ? 1 : 0)
}

/** To-dos at any depth, leaving calendar events out: they are attended, not done. */
function workTodos(blocks: Block[]): Block[] {
  return blocks.flatMap((b) => {
    const nested = b.children?.length ? workTodos(b.children) : []
    return b.type === 'todo' && !b.eventId ? [b, ...nested] : nested
  })
}

export interface DayStat {
  key: DayKey
  done: number
  total: number
}

export interface ReviewStats {
  /** To-dos checked off anywhere in the week, Notes included. */
  done: number
  /** What rolled into Notes: the day cards' unfinished to-dos. */
  carried: number
  /** Of the day cards' to-dos, the share that got done (0–100), or null with nothing to measure. */
  finished: number | null
  /** Monday to Friday and the weekend. */
  days: DayStat[]
  /** The day with the most to-dos done; null when nothing was. */
  bestDay: DayKey | null
  /** Done to-dos by day, in week order, for days that have any. */
  doneByDay: { key: DayKey; blocks: Block[] }[]
}

/** The numbers behind the Monday review of an archived week. */
export function reviewStats(week: Week): ReviewStats {
  const dayKeys: DayKey[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'weekend']
  const days = dayKeys.map((key) => {
    const todos = workTodos(week.days[key])
    return { key, done: todos.filter((t) => t.done).length, total: todos.length }
  })
  const doneByDay = DAY_KEYS.map((key) => ({
    key,
    blocks: workTodos(week.days[key]).filter((t) => t.done),
  })).filter((g) => g.blocks.length > 0)
  const done = doneByDay.reduce((n, g) => n + g.blocks.length, 0)
  const doneOnDays = days.reduce((n, d) => n + d.done, 0)
  const carried = dayKeys.flatMap((k) => unfinishedTodos(week.days[k], week.start)).length
  const planned = doneOnDays + carried
  const best = days.reduce<DayStat | null>((b, d) => (d.done > 0 && (!b || d.done > b.done) ? d : b), null)
  return {
    done,
    carried,
    finished: planned ? Math.round((doneOnDays / planned) * 100) : null,
    days,
    bestDay: best?.key ?? null,
    doneByDay,
  }
}
