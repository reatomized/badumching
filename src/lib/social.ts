import type { Block, BoardTag, List } from './types'
import type { Loc } from './store'
import { dayDate, toISODate, weekStart } from './week'
import { isWorkingDay, nextWorkingDay, prevWorkingDay } from './workback'

/**
 * Social pages: ideas and drafts in two lanes up top, and the weeks ahead below. A post's stage
 * (idea, draft, scheduled, posted) and its place (a lane, or a day) are independent: an idea can be
 * pencilled onto a day and still show in the Ideas lane, a draft likewise. Only scheduled and posted
 * count toward a platform's weekly target.
 */

/** Post properties on a social page, stored on the block like board card fields. */
export const PLATFORMS_FIELD = 'platforms'
export const STATUS_FIELD = 'status'

export type Stage = 'idea' | 'draft' | 'scheduled' | 'posted'
export const STAGES: readonly Stage[] = ['idea', 'draft', 'scheduled', 'posted']
export const STAGE_LABEL: Record<Stage, string> = { idea: 'Idea', draft: 'Draft', scheduled: 'Scheduled', posted: 'Posted' }

/**
 * What a post on a day shows: its stage, or the question it asks once its day has passed: a scheduled
 * post is unconfirmed, a draft has lapsed. Both ask whether it went out.
 */
export type PostState = Stage | 'unconfirmed' | 'lapsed'

/** Waiting for a yes: the day has passed and nobody has said the post went out. */
export const asking = (state: PostState): boolean => state === 'unconfirmed' || state === 'lapsed'

/** The stage a post was at before its day passed. */
export const stageBehind = (state: PostState): Stage => (state === 'unconfirmed' ? 'scheduled' : state === 'lapsed' ? 'draft' : state)

export const platformIds = (b: Block): string[] => (b.fields?.[PLATFORMS_FIELD] ?? '').split(',').filter(Boolean)

const isStage = (s: unknown): s is Stage => typeof s === 'string' && (STAGES as readonly string[]).includes(s)

/**
 * Where a post stands. Older data carries no stage, so a bare block in the lanes is an idea and a
 * bare block on a day is a draft (what the week view used to show). Scheduled and posted only mean
 * something on a day; off the calendar they read as drafts.
 */
export function stageOf(b: Block, onCalendar: boolean): Stage {
  const s = b.fields?.[STATUS_FIELD]
  if (!isStage(s)) return onCalendar ? 'draft' : 'idea'
  if (!onCalendar && (s === 'scheduled' || s === 'posted')) return 'draft'
  return s
}

/**
 * A scheduled post whose day has passed is unconfirmed until someone says it went out; a draft still
 * sitting on a day that has passed has lapsed, and asks the same. Ideas and posted ones are what they are.
 */
export function stateOf(b: Block, date: string, today: string): PostState {
  const stage = stageOf(b, true)
  if (date >= today) return stage
  return stage === 'scheduled' ? 'unconfirmed' : stage === 'draft' ? 'lapsed' : stage
}

/** Counts toward a platform's target: on a day and meant to go out, or gone out. Ideas and drafts do not. */
export const committed = (state: PostState): boolean => state === 'scheduled' || state === 'posted' || state === 'unconfirmed'

/** The patch that puts a block at a stage, keeping its other fields. */
export const withStage = (b: Block, stage: Stage): Partial<Block> => ({ fields: { ...b.fields, [STATUS_FIELD]: stage } })

/** The next stage a click on the status moves to. Off the calendar only idea and draft make sense. */
export function nextStage(stage: Stage, onCalendar: boolean): Stage {
  if (!onCalendar) return stage === 'idea' ? 'draft' : 'idea'
  return STAGES[(STAGES.indexOf(stage) + 1) % STAGES.length]
}

export interface Placed {
  block: Block
  loc: Loc
  /** Set when the block sits on a day. */
  date?: string
}

const laneLoc = (list: List): Loc => ({ kind: 'list', listId: list.id })

/** Every block on the page's days, by date. */
export function scheduled(list: List): Placed[] {
  const out: Placed[] = []
  for (const date of Object.keys(list.schedule ?? {}).sort()) {
    for (const block of list.schedule?.[date] ?? []) out.push({ block, loc: { kind: 'schedule', listId: list.id, date }, date })
  }
  return out
}

/** Every idea (or draft) on the page: the lane's own rows in their order, then the ones pencilled onto days, by date. */
export function laneBlocks(list: List, stage: 'idea' | 'draft'): Placed[] {
  const own = list.items.filter((b) => stageOf(b, false) === stage).map((block) => ({ block, loc: laneLoc(list) }))
  const placed = scheduled(list).filter((p) => stageOf(p.block, true) === stage)
  return [...own, ...placed]
}

/** Scheduled posts whose day has passed without a yes, oldest first. */
export function unconfirmed(list: List, today: string): Placed[] {
  return scheduled(list).filter((p) => stateOf(p.block, p.date!, today) === 'unconfirmed')
}

/** Drafts pencilled onto a day that has passed, oldest first: still drafts, so they ask whether they went out. */
export function lapsed(list: List, today: string): Placed[] {
  return scheduled(list).filter((p) => stateOf(p.block, p.date!, today) === 'lapsed')
}

/** Everything on the page waiting for a yes, unconfirmed posts and lapsed drafts together, oldest first. */
export function awaiting(list: List, today: string): Placed[] {
  return scheduled(list).filter((p) => asking(stateOf(p.block, p.date!, today)))
}

/** Committed posts per platform in the week starting `start`, leaving out the block `except` (one being moved). */
export function weekCounts(list: List, start: string, today: string, except?: string): Map<string, number> {
  const counts = new Map<string, number>()
  for (let i = 0; i < 7; i++) {
    const date = toISODate(dayDate(start, i))
    for (const b of list.schedule?.[date] ?? []) {
      if (b.id === except || !committed(stateOf(b, date, today))) continue
      for (const id of platformIds(b)) counts.set(id, (counts.get(id) ?? 0) + 1)
    }
  }
  return counts
}

export interface Tally {
  tag: BoardTag
  count: number
  /** True when the week has met this platform's target (or it has none). */
  met: boolean
}

/** Each platform's committed count for the week against its target, for the gutter beside the row. */
export function weekTally(list: List, start: string, today: string): Tally[] {
  const counts = weekCounts(list, start, today)
  return (list.tags ?? []).map((tag) => {
    const count = counts.get(tag.id) ?? 0
    return { tag, count, met: !tag.target || count >= tag.target }
  })
}

/**
 * The first day from `from` on where this post fits under its platforms' weekly targets; with no
 * targets to respect, the first day with nothing committed on it. Looks eight weeks ahead and falls
 * back to `from` itself.
 */
export function nextDayWithRoom(list: List, block: Block, from: string, today: string): string {
  const tags = list.tags ?? []
  const targets = platformIds(block)
    .map((id) => tags.find((t) => t.id === id))
    .filter((t): t is BoardTag => !!t?.target)
  const weeks = new Map<string, Map<string, number>>()
  for (let i = 0; i < 56; i++) {
    const d = dayDate(from, i)
    const date = toISODate(d)
    if (targets.length === 0) {
      const busy = (list.schedule?.[date] ?? []).some((b) => b.id !== block.id && committed(stateOf(b, date, today)))
      if (!busy) return date
      continue
    }
    const start = weekStart(d)
    let counts = weeks.get(start)
    if (!counts) {
      counts = weekCounts(list, start, today, block.id)
      weeks.set(start, counts)
    }
    if (targets.every((t) => (counts?.get(t.id) ?? 0) < (t.target ?? 0))) return date
  }
  return from
}

/* ————— campaigns: the posts around an event ————— */

export type BeatKey = 'announce' | 'teaser' | 'day-of' | 'recap' | 'newsletter'

export interface Beat {
  key: BeatKey
  label: string
  /** Calendar days from the event. A weekend slides to the working day on the event's side of it. */
  offset: number
  /** Goes to the newsletter-like platforms rather than the social ones. */
  newsletter?: boolean
  text: (event: string) => string
  /** What the post is for, kept under it as a note. */
  note: string
}

/** The shape of a campaign around a talk or a launch, earliest beat first. */
export const BEATS: readonly Beat[] = [
  {
    key: 'announce',
    label: 'Announce',
    offset: -14,
    text: (e) => `Announcing: ${e}`,
    note: 'Two weeks out. What it is, when and where, why to come, how to sign up.',
  },
  {
    key: 'teaser',
    label: 'Teaser',
    offset: -7,
    text: (e) => `One week out: ${e}`,
    note: 'One week out. One concrete thing people will learn, or the question it answers.',
  },
  {
    key: 'day-of',
    label: 'Day of',
    offset: 0,
    text: (e) => `Today: ${e}`,
    note: 'Today. Where to watch, when it starts, and a thread to follow along.',
  },
  {
    key: 'recap',
    label: 'Recap',
    offset: 2,
    text: (e) => `How ${e} went`,
    note: 'Two days after. Slides or the recording, the three points that landed, thanks.',
  },
  {
    key: 'newsletter',
    label: 'Write-up',
    offset: 7,
    newsletter: true,
    text: (e) => `${e.charAt(0).toUpperCase()}${e.slice(1)}: the write-up`,
    note: 'A week after. The long version: the argument, what you would change, links.',
  },
]

export const BEAT_KEYS: readonly BeatKey[] = BEATS.map((b) => b.key)

/** Platforms that carry long-form mail rather than posts. */
export const NEWSLETTER_LIKE = /substack|newsletter|letter|mail|beehiiv|buttondown|ghost/i

export interface CampaignPost {
  key: BeatKey
  label: string
  date: string
  text: string
  note: string
  /** Platform names, as given. */
  platforms: string[]
}

export interface CampaignPlan {
  posts: CampaignPost[]
  /** Beats left out, each with why. */
  skipped: string[]
}

/**
 * Where each beat of a campaign lands. Posts before the event slide off a weekend to the Friday
 * before, posts after it to the Monday after; the event's own post stays on its day. A beat whose
 * day has passed is dropped, except that anything meant to run ahead of an event still to come
 * goes out today. Two beats on one day keep the earlier one.
 */
export function planCampaign(o: { event: string; date: string; today: string; platforms: string[]; beats?: BeatKey[] }): CampaignPlan {
  const wanted = o.beats?.length ? BEATS.filter((b) => o.beats?.includes(b.key)) : BEATS
  const letters = o.platforms.filter((n) => NEWSLETTER_LIKE.test(n))
  const social = o.platforms.filter((n) => !NEWSLETTER_LIKE.test(n))
  const posts: CampaignPost[] = []
  const skipped: string[] = []
  const taken = new Set<string>()
  for (const b of wanted) {
    const platforms = b.newsletter ? letters : social.length ? social : o.platforms
    if (!platforms.length) {
      skipped.push(`${b.label}: no newsletter platform among ${o.platforms.join(', ')}`)
      continue
    }
    let d = dayDate(o.date, b.offset)
    if (b.offset !== 0 && !isWorkingDay(d)) d = b.offset < 0 ? prevWorkingDay(d) : nextWorkingDay(d)
    let date = toISODate(d)
    if (date < o.today) {
      if (b.offset < 0 && o.date >= o.today) date = o.today
      else {
        skipped.push(`${b.label}: its day (${date}) has passed`)
        continue
      }
    }
    if (taken.has(date)) {
      skipped.push(`${b.label}: would land on the same day as an earlier beat`)
      continue
    }
    taken.add(date)
    posts.push({ key: b.key, label: b.label, date, text: b.text(o.event), note: b.note, platforms })
  }
  return { posts, skipped }
}

/** How the page header sums itself up: ideas and drafts wherever they sit, and posts meant to go out. */
export function pageCounts(list: List): { ideas: number; drafts: number; posts: number } {
  let ideas = 0
  let drafts = 0
  let posts = 0
  for (const b of list.items) {
    if (stageOf(b, false) === 'idea') ideas++
    else drafts++
  }
  for (const { block } of scheduled(list)) {
    const stage = stageOf(block, true)
    if (stage === 'idea') ideas++
    else if (stage === 'draft') drafts++
    else posts++
  }
  return { ideas, drafts, posts }
}
