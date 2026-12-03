import type { AppData, Block, DayKey, List, Week } from './types'
import { DAY_KEYS } from './types'
import { plainText } from './text'
import { goals as goalsOf } from './goals'
import { formatMinutes } from './capacity'
import { dayDate, formatWeekShort, parseISODate, toISODate } from './week'
import { scheduled } from './social'

/**
 * Mining the week for things to post about. The planner already knows what got done: to-dos
 * finished this week and in the weeks before, journal lines, and goals that moved. This turns them
 * into candidates a social page can file as ideas, each pointing back at where it came from, so
 * the second audience gets the week the way it actually went.
 */

/** On a filed idea: the id of what it was mined from, so a later pass skips it. */
export const SOURCE_FIELD = 'source'

export type SourceKind = 'todo' | 'journal' | 'goal'

export interface Candidate {
  /** Stable handle: the source block's id, or the goal's. */
  id: string
  kind: SourceKind
  /** The thing itself, as plain text. */
  text: string
  /** Where it came from, short, for a listing: "Tuesday, done, 2h, goal Sync, week of Sep 21". */
  source: string
  /** The line kept under the filed idea, pointing back. */
  note: string
  /** Further lines worth keeping under the idea: the to-do's own notes, or a goal's finished items. */
  lines: string[]
  /** Higher is more worth a post. */
  score: number
  /** Long-form material (a journal line, a goal) rather than one finished task. */
  longForm: boolean
}

const DAY_NAME: Record<DayKey, string> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  weekend: 'the weekend',
  notes: 'Notes',
}

const MAX_LINES = 3

const textLines = (blocks: Block[] | undefined): string[] =>
  (blocks ?? [])
    .filter((b) => b.type !== 'image' && b.type !== 'table' && b.type !== 'rule' && b.type !== 'calendar')
    .map((b) => plainText(b.text).trim())
    .filter(Boolean)

/** Every finished to-do on a week, top level or nested, with the day it sat on. */
function finished(week: Week): { block: Block; day: DayKey }[] {
  const out: { block: Block; day: DayKey }[] = []
  const walk = (blocks: Block[], day: DayKey) => {
    for (const b of blocks) {
      if (b.type === 'todo' && b.done && !b.eventId && !b.routineId) out.push({ block: b, day })
      if (b.children?.length) walk(b.children, day)
    }
  }
  for (const day of DAY_KEYS) walk(week.days[day] ?? [], day)
  return out
}

/** Ids of what the page's ideas and posts were mined from. */
export function minedSources(list: List): Set<string> {
  const ids = new Set<string>()
  for (const b of [...list.items, ...scheduled(list).map((p) => p.block)]) {
    const s = b.fields?.[SOURCE_FIELD]
    if (s) ids.add(s)
  }
  return ids
}

/**
 * Candidates from this week and `weeks` archived weeks before it, weightiest first. Weight comes
 * from serving a goal, a real estimate, notes underneath, and recency; a line too short to be about
 * anything drops down. Anything in `used` (already mined) is left out.
 */
export function mineIdeas(data: AppData, opts: { weeks?: number; today?: Date; used?: Set<string> } = {}): Candidate[] {
  const back = Math.max(0, Math.min(12, Math.round(opts.weeks ?? 3)))
  const today = opts.today ?? new Date()
  const todayISO = toISODate(today)
  const used = opts.used ?? new Set<string>()
  // Newest first, the way the archive keeps them.
  const window = [data.week, ...data.archive.slice(0, back)]
  const windowStart = toISODate(dayDate(data.week.start, -7 * back))
  const goalName = new Map(goalsOf(data).map((g) => [g.id, g.name]))
  const out: Candidate[] = []

  // Finished to-dos.
  window.forEach((week, i) => {
    const recency = i === 0 ? 2 : i === 1 ? 1 : 0
    const when = i === 0 ? 'this week' : `week of ${formatWeekShort(week.start)}`
    for (const { block, day } of finished(week)) {
      if (used.has(block.id)) continue
      const text = plainText(block.text).trim()
      if (!text) continue
      const goal = block.goalId ? goalName.get(block.goalId) : undefined
      const lines = textLines(block.children).slice(0, MAX_LINES)
      const minutes = block.minutes ?? 0
      const score = 1 + recency + (goal ? 3 : 0) + (minutes >= 60 ? 2 : minutes >= 30 ? 1 : 0) + lines.length + (text.length < 12 ? -2 : 0)
      const detail = [minutes ? formatMinutes(minutes) : '', goal ? `goal ${goal}` : '', lines.length ? `${lines.length} ${lines.length === 1 ? 'note' : 'notes'}` : '']
        .filter(Boolean)
        .join(', ')
      out.push({
        id: block.id,
        kind: 'todo',
        text,
        source: `${DAY_NAME[day]}, done${detail ? `, ${detail}` : ''}, ${when}`,
        note: `Finished on ${DAY_NAME[day]}, ${when}${minutes ? `, ${formatMinutes(minutes)}` : ''}${goal ? `, for the goal ${goal}` : ''}.`,
        lines,
        score,
        longForm: false,
      })
    }
  })

  // Journal lines.
  for (const list of data.lists) {
    if (list.kind !== 'journal') continue
    for (const entry of list.entries ?? []) {
      if (entry.date < windowStart || entry.date > todayISO) continue
      const daysAgo = Math.round((parseISODate(todayISO).getTime() - parseISODate(entry.date).getTime()) / 86_400_000)
      const recency = daysAgo <= 7 ? 2 : daysAgo <= 14 ? 1 : 0
      const when = parseISODate(entry.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
      for (const b of entry.blocks) {
        if (used.has(b.id) || b.type === 'image' || b.type === 'table' || b.type === 'rule' || b.type === 'calendar') continue
        const text = plainText(b.text).trim()
        if (text.length < 12) continue
        out.push({
          id: b.id,
          kind: 'journal',
          text,
          source: `${list.name}, ${when}`,
          note: `From your ${list.name} entry of ${when}.`,
          lines: [],
          score: 2 + recency + (text.length >= 60 ? 1 : 0),
          longForm: true,
        })
      }
    }
  }

  // Goals that moved: two or more items finished for them in the window.
  for (const [id, name] of goalName) {
    if (used.has(id)) continue
    const done: string[] = []
    let thisWeek = 0
    window.forEach((week, i) => {
      for (const { block } of finished(week)) {
        if (block.goalId !== id) continue
        done.push(plainText(block.text).trim())
        if (i === 0) thisWeek++
      }
    })
    if (done.length < 2) continue
    const since = back ? `since ${formatWeekShort(windowStart)}` : 'this week'
    out.push({
      id,
      kind: 'goal',
      text: name,
      source: `goal, ${done.length} finished ${since}`,
      note: `From the goal ${name}: ${done.length} items finished ${since}.`,
      lines: done.slice(0, MAX_LINES),
      score: 2 + Math.min(done.length, 5) + (thisWeek >= 2 ? 2 : 0),
      longForm: true,
    })
  }

  return out.sort((a, b) => b.score - a.score || a.text.localeCompare(b.text))
}
