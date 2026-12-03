import type { AppData, Block, DayKey, List, Week } from './types'

import { m } from '#paraglide/messages.js'
import { getLocale } from '#paraglide/runtime.js'
import { plainText } from '#shared/lib'

import { blockMinutes, formatMinutes } from './capacity'
import { TAG_COLORS } from './store'
import { DAY_KEYS } from './types'
import { formatWeekShort } from './week'

/**
 * Goals: blocks of type `goal` on every page marked "Use for goals", and on any page that holds one.
 * Any item anywhere may carry one optional `goalId`; most carry none, and nothing here assumes otherwise.
 */

export interface Goal {
	id: string
	block: Block
	/** The goal's name as plain text. */
	name: string
	/**
	 * The name to show and match: the name alone, or "name · page" when another goal on another
	 * page has the same name, so two "Launch" goals can be told apart.
	 */
	label: string
	/** The goal's colour, from the tag palette. */
	hue: string
	/** The goals page it sits on. */
	pageId: string
	/** That page's name. */
	page: string
}

const holds = new WeakMap<Block[], boolean>()

/** Whether a Goal block sits anywhere in these blocks. Remembered per array, so a page is scanned once per edit. */
export function holdsGoal(blocks: Block[]): boolean {
	let hit = holds.get(blocks)
	if (hit === undefined) {
		hit = blocks.some((b) => b.type === 'goal' || (!!b.children?.length && holdsGoal(b.children)))
		holds.set(blocks, hit)
	}
	return hit
}

/**
 * A page marked "Use for goals", the one the older single-page setting names, or any page that holds
 * a Goal block: a goal is a goal wherever it sits, so a link to it never goes quiet because its page
 * was unmarked (or was never marked on this device).
 */
const isGoalsPage = (data: AppData, list: List): boolean =>
	!!list.goals || list.id === data.settings.goalsPageId || holdsGoal(list.items)

/** Every goals page, in sidebar order. A fresh array each call; selectors want `goals()` or `isGoalsList()`. */
export const goalsPages = (data: AppData): List[] => data.lists.filter((l) => isGoalsPage(data, l))

export const isGoalsList = (data: AppData, listId?: string): boolean => {
	const list = listId ? data.lists.find((l) => l.id === listId) : undefined
	return !!list && isGoalsPage(data, list)
}

/** A stable palette index for a goal that never chose a colour. */
function hueIndex(id: string): number {
	let h = 0
	for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
	return h % TAG_COLORS.length
}

export const goalHue = (b: Block): string =>
	TAG_COLORS[(b.hue ?? hueIndex(b.id)) % TAG_COLORS.length]!

function collect(blocks: Block[], page: List, out: Goal[]) {
	for (const b of blocks) {
		if (b.type === 'goal') {
			const name = plainText(b.text).trim() || m.goals_untitled()
			out.push({
				id: b.id,
				block: b,
				name,
				label: name,
				hue: goalHue(b),
				pageId: page.id,
				page: page.name,
			})
		}
		if (b.children?.length) collect(b.children, page, out)
	}
}

/** Goals that share a name with one on another page take their page into their label. */
function labelled(list: Goal[]): Goal[] {
	const pagesByName = new Map<string, Set<string>>()
	for (const g of list) {
		const key = g.name.toLowerCase()
		pagesByName.set(key, (pagesByName.get(key) ?? new Set()).add(g.pageId))
	}
	return list.map((g) =>
		(pagesByName.get(g.name.toLowerCase())?.size ?? 0) > 1
			? { ...g, label: `${g.name} · ${g.page}` }
			: g,
	)
}

let cache: { pages: { id: string; name: string; items: Block[] }[]; list: Goal[] } | null = null

/** Every goal on every goals page, in page order. The same array comes back until one of those pages changes, so selectors stay stable. */
export function goals(data: AppData): Goal[] {
	const pages = goalsPages(data)
	if (
		cache &&
		cache.pages.length === pages.length &&
		pages.every(
			(p, i) =>
				p.id === cache!.pages[i]!.id &&
				p.name === cache!.pages[i]!.name &&
				p.items === cache!.pages[i]!.items,
		)
	) {
		return cache.list
	}
	const list: Goal[] = []
	for (const p of pages) collect(p.items, p, list)
	cache = {
		pages: pages.map((p) => ({ id: p.id, name: p.name, items: p.items })),
		list: labelled(list),
	}
	return cache.list
}

export const goalById = (data: AppData, id?: string): Goal | undefined =>
	id ? goals(data).find((g) => g.id === id) : undefined

interface Linked {
	day: DayKey
	block: Block
	parentId?: string | undefined
}

function linkedIn(
	blocks: Block[],
	goalId: string,
	day: DayKey,
	parentId: string | undefined,
	out: Linked[],
) {
	for (const b of blocks) {
		if (b.goalId === goalId) out.push({ day, block: b, parentId })
		if (b.children?.length) linkedIn(b.children, goalId, day, b.id, out)
	}
}

/** The days that count as planned: Notes is the unplanned pile, so it stays out of time and balance readouts. */
const PLANNED: DayKey[] = DAY_KEYS.filter((d) => d !== 'notes')

/**
 * Everything on the week that serves a goal, in column order with Notes last. An item linked from
 * any column of the week shows under its goal; whether it is planned is a separate question.
 */
export function weekLinks(week: Week, goalId: string): Linked[] {
	const out: Linked[] = []
	for (const day of DAY_KEYS) linkedIn(week.days[day] ?? [], goalId, day, undefined, out)
	return out
}

/** The links on planned days only, for anything that measures the week's plan. */
export const plannedLinks = (week: Week, goalId: string): Linked[] =>
	weekLinks(week, goalId).filter((l) => l.day !== 'notes')

interface GoalStats {
	/** Estimated time on planned days; a Notes item counts as open or done but not as time this week. */
	minutes: number
	open: number
	done: number
	/** Start of the most recent archived week with an item for this goal, when this week has none. */
	lastTouched?: string | undefined
}

export function goalStats(week: Week, archive: Week[], goalId: string): GoalStats {
	const links = weekLinks(week, goalId)
	let minutes = 0
	let open = 0
	let done = 0
	for (const { day, block } of links) {
		if (day !== 'notes') minutes += blockMinutes(block).minutes
		if (block.type === 'todo') {
			if (block.done) done++
			else open++
		}
	}
	let lastTouched: string | undefined
	if (!links.length) {
		// Archived weeks are newest first.
		const past = archive.find((w) => weekLinks(w, goalId).length > 0)
		lastTouched = past?.start
	}
	return { minutes, open, done, lastTouched }
}

/** "3h 45m this week · 2 open · 2 done", or what stands in for it when the week has nothing. */
export function readout(stats: GoalStats): string {
	if (!stats.open && !stats.done && !stats.minutes) {
		return stats.lastTouched
			? m.goals_nothing_last_touched({ week: formatWeekShort(stats.lastTouched) })
			: m.goals_nothing_this_week()
	}
	const parts = [
		stats.minutes ? m.goals_minutes_this_week({ minutes: formatMinutes(stats.minutes) }) : null,
		stats.open ? m.goals_open({ count: stats.open }) : null,
		stats.done ? m.goals_done({ count: stats.done }) : null,
	]
	return parts.filter(Boolean).join(' · ')
}

/** How much of the week is on a goal: planned to-dos with a link, over all planned to-dos. */
export function weekAlignment(week: Week): { linked: number; total: number } {
	let linked = 0
	let total = 0
	const walk = (blocks: Block[]) => {
		for (const b of blocks) {
			if (b.type === 'todo' && !b.eventId) {
				total++
				if (b.goalId) linked++
			}
			if (b.children?.length) walk(b.children)
		}
	}
	for (const day of PLANNED) walk(week.days[day] ?? [])
	return { linked, total }
}

/* ---------- where the time went ---------- */

interface GoalShare {
	goal: Goal
	/** Estimated minutes behind the done to-dos on the week, and how many there were. */
	doneMinutes: number
	doneCount: number
	openMinutes: number
	openCount: number
	/** Nothing planned on the week at all. */
	starving: boolean
	/** For a starving goal: the start of the most recent earlier week that had something for it. */
	lastTouched?: string | undefined
}

interface Balance {
	goals: GoalShare[]
	/** Finished time and items that were not on any goal. */
	unlinkedDoneMinutes: number
	unlinkedDoneCount: number
	totalDoneMinutes: number
	totalDoneCount: number
}

/** How a week's finished work split across the goals. `earlier` are the weeks before it, newest first. */
export function goalBalance(all: Goal[], week: Week, earlier: Week[]): Balance {
	const shares: GoalShare[] = all.map((goal) => {
		const links = plannedLinks(week, goal.id)
		const share: GoalShare = {
			goal,
			doneMinutes: 0,
			doneCount: 0,
			openMinutes: 0,
			openCount: 0,
			starving: links.length === 0,
		}
		for (const { block } of links) {
			if (block.type !== 'todo') continue
			const { minutes } = blockMinutes(block)
			if (block.done) {
				share.doneMinutes += minutes
				share.doneCount++
			} else {
				share.openMinutes += minutes
				share.openCount++
			}
		}
		if (share.starving)
			share.lastTouched = earlier.find((w) => plannedLinks(w, goal.id).length > 0)?.start
		return share
	})
	const ids = new Set(all.map((g) => g.id))
	let unlinkedDoneMinutes = 0
	let unlinkedDoneCount = 0
	const walk = (blocks: Block[]) => {
		for (const b of blocks) {
			if (b.type === 'todo' && b.done && !b.eventId && !(b.goalId && ids.has(b.goalId))) {
				unlinkedDoneMinutes += blockMinutes(b).minutes
				unlinkedDoneCount++
			}
			if (b.children?.length) walk(b.children)
		}
	}
	for (const day of PLANNED) walk(week.days[day] ?? [])
	const totalDoneMinutes = shares.reduce((n, s) => n + s.doneMinutes, 0) + unlinkedDoneMinutes
	const totalDoneCount = shares.reduce((n, s) => n + s.doneCount, 0) + unlinkedDoneCount
	return { goals: shares, unlinkedDoneMinutes, unlinkedDoneCount, totalDoneMinutes, totalDoneCount }
}

const pct = (part: number, whole: number) => `${Math.round((part / whole) * 100)}%`

/** "a, b, and c", in the chosen language. */
const list = (parts: string[]): string =>
	new Intl.ListFormat(getLocale(), { type: 'conjunction' }).format(parts)

/**
 * The balance in two sentences: where the finished time went ("60% of your finished time went to
 * hiring, the migration got 45m, and mentoring got nothing"), then which goals had nothing planned.
 */
export function describeBalance(b: Balance, when: string = m.goals_when_this_week()): string {
	if (!b.goals.length) return m.goals_none_yet()
	const lines: string[] = []
	const withTime = [...b.goals]
		.filter((s) => s.doneMinutes > 0)
		.sort((x, y) => y.doneMinutes - x.doneMinutes)
	const countOnly = b.goals.filter((s) => s.doneMinutes === 0 && s.doneCount > 0)
	const nothingDone = b.goals.filter((s) => s.doneCount === 0)
	if (b.totalDoneMinutes > 0) {
		const parts = withTime.map((s, i) =>
			i === 0
				? m.goals_share_first({
						share: pct(s.doneMinutes, b.totalDoneMinutes),
						goal: s.goal.label,
						minutes: formatMinutes(s.doneMinutes),
						count: s.doneCount,
					})
				: m.goals_share({
						goal: s.goal.label,
						minutes: formatMinutes(s.doneMinutes),
						count: s.doneCount,
					}),
		)
		for (const s of countOnly)
			parts.push(m.goals_count_only({ goal: s.goal.label, count: s.doneCount }))
		for (const s of nothingDone) parts.push(m.goals_got_nothing({ goal: s.goal.label }))
		lines.push(list(parts) + '.')
		if (b.unlinkedDoneMinutes > 0) {
			lines.push(
				m.goals_unlinked({
					share: pct(b.unlinkedDoneMinutes, b.totalDoneMinutes),
					minutes: formatMinutes(b.unlinkedDoneMinutes),
					count: b.unlinkedDoneCount,
				}),
			)
		}
	} else if (b.totalDoneCount > 0) {
		const parts = countOnly.map((s) =>
			m.goals_count_part({ goal: s.goal.label, count: s.doneCount }),
		)
		if (b.unlinkedDoneCount) parts.push(m.goals_count_unlinked({ count: b.unlinkedDoneCount }))
		lines.push(m.goals_finished_by_count({ when, parts: parts.join(', ') }))
	} else {
		lines.push(m.goals_nothing_finished({ when }))
	}
	const starving = b.goals.filter((s) => s.starving)
	if (starving.length) {
		lines.push(
			m.goals_starving({
				when,
				goals: list(
					starving.map((s) =>
						s.lastTouched
							? m.goals_starving_last_touched({
									goal: s.goal.label,
									week: formatWeekShort(s.lastTouched),
								})
							: m.goals_starving_never({ goal: s.goal.label }),
					),
				),
			}),
		)
	} else {
		lines.push(m.goals_all_planned())
	}
	return lines.join(' ')
}
