import { parseISODate, toISODate } from './week'

/**
 * Planning a board onto a timeline, on working days, from its cards' estimates and dependencies.
 *
 * Pure functions over plain data, so the WebMCP tools and any UI share one scheduler. A workback
 * runs backwards from a due date: each card is placed as late as it can be, the tasks nothing waits
 * for end on the due date, and every other task ends the working day before the earliest task that
 * depends on it. A forward plan runs the other way from a start date: whatever waits for nothing
 * starts on the first day, and every other task starts the working day after the last thing it
 * waits for ends.
 */

const DAY = 86_400_000

export interface WorkbackCard {
  id: string
  name: string
  /** Working days; absent → 1. */
  estimate?: number
  /** Ids of cards this one waits for. Unknown ids are ignored. */
  dependsOn: string[]
}

export interface PlannedTask {
  cardId: string
  name: string
  /** ISO dates, inclusive; both fall on working days. */
  start: string
  end: string
  /** Working days the bar covers. */
  days: number
  /** Card ids this task waits for, in the board's order. */
  dependsOn: string[]
}

/** The name the workback used before there were forward plans; the same shape. */
export type WorkbackTask = PlannedTask

export interface WorkbackPlan {
  /** Earliest start first, so the chart reads top to bottom. */
  tasks: PlannedTask[]
  /** The due date, or the last working day before it when it falls on a weekend. */
  due: string
  /** Names of cards that had no usable estimate and were given one day. */
  defaulted: string[]
  /** Names of cards linked to nothing, so they run side by side and all end on the due date. */
  unlinked: string[]
  /** Tasks whose start has already passed, earliest first. */
  late: { name: string; start: string }[]
}

export interface ForwardPlan {
  /** Earliest start first, so the chart reads top to bottom. */
  tasks: PlannedTask[]
  /** The start date, or the Monday after it when it falls on a weekend. */
  start: string
  /** The day the last task ends. */
  finish: string
  /** Names of the cards that wait for nothing, in the board's order: the ones to start with. */
  first: string[]
  /** Names of cards that had no usable estimate and were given one day. */
  defaulted: string[]
  /** Names of cards linked to nothing, so they start on the first day beside the rest. */
  unlinked: string[]
}

/**
 * "3", "3d", "3 days", "1.5", "2w", "2 weeks", "4h" → working days.
 * Empty → undefined; anything else → null, so callers can say what went wrong.
 */
export function parseEstimate(raw: string): number | undefined | null {
  const s = raw.trim().toLowerCase()
  if (!s) return undefined
  const m = /^(\d+(?:\.\d+)?)\s*(d|days?|w|wks?|weeks?|h|hrs?|hours?)?$/.exec(s)
  if (!m) return null
  const n = Number(m[1])
  const unit = m[2]?.[0]
  const days = unit === 'w' ? n * 5 : unit === 'h' ? n / 8 : n
  return days > 0 ? Math.round(days * 100) / 100 : null
}

/** Days for people: 3 → "3d", 1.5 → "1.5d". */
export function formatEstimate(days: number): string {
  return `${Number.isInteger(days) ? days : days.toFixed(1).replace(/\.0$/, '')}d`
}

export function isWorkingDay(d: Date): boolean {
  const w = d.getDay()
  return w !== 0 && w !== 6
}

/** The day itself when it is a working day, otherwise the Friday before. */
export function prevWorkingDay(d: Date): Date {
  const out = new Date(d)
  while (!isWorkingDay(out)) out.setDate(out.getDate() - 1)
  return out
}

/** The day itself when it is a working day, otherwise the Monday after. */
export function nextWorkingDay(d: Date): Date {
  const out = new Date(d)
  while (!isWorkingDay(out)) out.setDate(out.getDate() + 1)
  return out
}

/** `n` working days away from a working day (`n` < 0 goes back), skipping weekends. */
export function shiftWorkingDays(d: Date, n: number): Date {
  const out = new Date(d)
  const step = n < 0 ? -1 : 1
  for (let left = Math.abs(n); left > 0; ) {
    out.setDate(out.getDate() + step)
    if (isWorkingDay(out)) left--
  }
  return out
}

/** Working days from one day to another: positive when `to` is later, negative when earlier, 0 for the same day. */
export function workingDaysBetween(fromISO: string, toISO: string): number {
  const from = parseISODate(fromISO)
  const to = parseISODate(toISO)
  const step = to >= from ? 1 : -1
  let n = 0
  for (const d = new Date(from); step > 0 ? d < to : d > to; ) {
    d.setDate(d.getDate() + step)
    if (isWorkingDay(d)) n += step
  }
  return n
}

/** Dependencies first. Throws naming the cycle when the links loop. */
function topoOrder(cards: WorkbackCard[]): WorkbackCard[] {
  const byId = new Map(cards.map((c) => [c.id, c]))
  const indeg = new Map(cards.map((c) => [c.id, 0]))
  const dependents = new Map<string, string[]>(cards.map((c) => [c.id, []]))
  for (const c of cards) {
    for (const dep of c.dependsOn) {
      if (!byId.has(dep)) continue
      indeg.set(c.id, (indeg.get(c.id) ?? 0) + 1)
      dependents.get(dep)!.push(c.id)
    }
  }
  const ready = cards.filter((c) => indeg.get(c.id) === 0)
  const out: WorkbackCard[] = []
  while (ready.length) {
    const c = ready.shift()!
    out.push(c)
    for (const id of dependents.get(c.id) ?? []) {
      const n = (indeg.get(id) ?? 1) - 1
      indeg.set(id, n)
      if (n === 0) ready.push(byId.get(id)!)
    }
  }
  if (out.length < cards.length) {
    const stuck = cards.filter((c) => (indeg.get(c.id) ?? 0) > 0)
    // Walk the loop from one stuck card so the message reads as a chain.
    const chain = [stuck[0]]
    const seen = new Set([stuck[0].id])
    for (;;) {
      const next = chain[chain.length - 1].dependsOn.map((id) => byId.get(id)).find((c) => c && (indeg.get(c.id) ?? 0) > 0)
      if (!next || seen.has(next.id)) {
        if (next) chain.push(next)
        break
      }
      seen.add(next.id)
      chain.push(next)
    }
    throw new Error(`These cards depend on each other in a loop: ${chain.map((c) => `"${c.name}"`).join(' → ')}.`)
  }
  return out
}

/** The cards with links to cards off the board, and to themselves, dropped. */
function cleanLinks(cards: WorkbackCard[]): WorkbackCard[] {
  const ids = new Set(cards.map((c) => c.id))
  return cards.map((c) => ({ ...c, dependsOn: c.dependsOn.filter((id) => ids.has(id) && id !== c.id) }))
}

/** Every card's dependents, so a pass can look either way along the links. */
function dependentsOf(cards: WorkbackCard[]): Map<string, WorkbackCard[]> {
  const out = new Map<string, WorkbackCard[]>(cards.map((c) => [c.id, []]))
  for (const c of cards) for (const dep of c.dependsOn) out.get(dep)!.push(c)
  return out
}

/** Working days a card takes: its estimate rounded up, one when it has none. */
const sizeOf = (c: WorkbackCard): number => Math.max(1, Math.ceil(c.estimate ?? 1))

/** Earliest start first, then earliest end, then the board's order. */
function byStart(cards: WorkbackCard[], tasks: PlannedTask[]): PlannedTask[] {
  const index = new Map(cards.map((c, i) => [c.id, i]))
  return [...tasks].sort(
    (a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end) || index.get(a.cardId)! - index.get(b.cardId)!,
  )
}

/** Cards linked to nothing either way, once there is more than one card to link. */
function unlinkedNames(cards: WorkbackCard[], dependents: Map<string, WorkbackCard[]>): string[] {
  return cards.length > 1 ? cards.filter((c) => !c.dependsOn.length && !(dependents.get(c.id) ?? []).length).map((c) => c.name) : []
}

/** Schedule `cards` backwards from `dueISO` on working days. */
export function planWorkback(cards: WorkbackCard[], dueISO: string, today = new Date()): WorkbackPlan {
  const clean = cleanLinks(cards)
  const ordered = topoOrder(clean)
  const dueDay = prevWorkingDay(parseISODate(dueISO))
  const dependents = dependentsOf(clean)

  // Backward pass: a task ends the working day before the earliest task waiting on it.
  const starts = new Map<string, Date>()
  const tasks: PlannedTask[] = []
  const defaulted: string[] = []
  for (const c of [...ordered].reverse()) {
    let end = dueDay
    for (const w of dependents.get(c.id) ?? []) {
      const before = shiftWorkingDays(starts.get(w.id)!, -1)
      if (before < end) end = before
    }
    if (c.estimate == null) defaulted.push(c.name)
    const days = sizeOf(c)
    const start = shiftWorkingDays(end, -(days - 1))
    starts.set(c.id, start)
    tasks.push({ cardId: c.id, name: c.name, start: toISODate(start), end: toISODate(end), days, dependsOn: c.dependsOn })
  }

  const sorted = byStart(clean, tasks)
  const todayISO = toISODate(new Date(today.getFullYear(), today.getMonth(), today.getDate()))
  const late = sorted.filter((t) => t.start < todayISO).map((t) => ({ name: t.name, start: t.start }))

  return { tasks: sorted, due: toISODate(dueDay), defaulted, unlinked: unlinkedNames(clean, dependents), late }
}

/**
 * Schedule `cards` forwards from `startISO` on working days: whatever waits for nothing starts on
 * the first day, and every other task starts the working day after the last thing it waits for ends.
 */
export function planForward(cards: WorkbackCard[], startISO: string): ForwardPlan {
  const clean = cleanLinks(cards)
  const ordered = topoOrder(clean)
  const startDay = nextWorkingDay(parseISODate(startISO))

  // Forward pass: a task starts the working day after the latest task it waits for ends.
  const ends = new Map<string, Date>()
  const tasks: PlannedTask[] = []
  const defaulted: string[] = []
  for (const c of ordered) {
    let start = startDay
    for (const dep of c.dependsOn) {
      const after = shiftWorkingDays(ends.get(dep)!, 1)
      if (after > start) start = after
    }
    if (c.estimate == null) defaulted.push(c.name)
    const days = sizeOf(c)
    const end = shiftWorkingDays(start, days - 1)
    ends.set(c.id, end)
    tasks.push({ cardId: c.id, name: c.name, start: toISODate(start), end: toISODate(end), days, dependsOn: c.dependsOn })
  }

  const sorted = byStart(clean, tasks)
  const start = toISODate(startDay)
  const finish = sorted.reduce((last, t) => (t.end > last ? t.end : last), start)
  const first = clean.filter((c) => !c.dependsOn.length).map((c) => c.name)

  return { tasks: sorted, start, finish, first, defaulted, unlinked: unlinkedNames(clean, dependentsOf(clean)) }
}

/** Calendar days between two ISO dates, for callers that size bars. */
export function spanDays(startISO: string, endISO: string): number {
  return Math.round((parseISODate(endISO).getTime() - parseISODate(startISO).getTime()) / DAY) + 1
}
