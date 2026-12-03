import type { Block, List } from './types'

import { getLocale } from '#paraglide/runtime.js'

import { dayDate, parseISODate, toISODate, weekStart } from './week'

/**
 * A month calendar on a page. The page's dated items live in `list.schedule`, where a social page
 * keeps its posts, so moving, searching and syncing them needs nothing new: the calendar block is
 * only the view. These helpers lay a month out, Monday-first rows from the week of the 1st to the
 * week of the last day, and say which pages can carry one.
 */

/** "2026-10": the month an ISO date falls in. */
export const monthOf = (iso: string): string => iso.slice(0, 7)

/** The first day of a month, as an ISO date. */
const monthStart = (month: string): string => `${month}-01`

/** `n` months on from `month`; negative goes back. */
export function shiftMonth(month: string, n: number): string {
	const [y = 0, m = 1] = month.split('-').map(Number)
	return monthOf(toISODate(new Date(y, m - 1 + n, 1)))
}

/** "October 2026" */
export function monthLabel(month: string): string {
	return parseISODate(monthStart(month)).toLocaleDateString(getLocale(), {
		month: 'long',
		year: 'numeric',
	})
}

/** The month's days in Monday-to-Sunday rows, padded out with the days of the months either side. */
export function monthGrid(month: string): string[][] {
	const [y = 0, m = 1] = month.split('-').map(Number)
	const last = toISODate(new Date(y, m, 0))
	const rows: string[][] = []
	for (
		let row = weekStart(parseISODate(monthStart(month)));
		row <= last;
		row = toISODate(dayDate(row, 7))
	) {
		rows.push(Array.from({ length: 7 }, (_, i) => toISODate(dayDate(row, i))))
	}
	return rows
}

/** Pages that read as documents can carry a calendar; the other kinds have their own shape. */
export const canHoldCalendar = (list: Pick<List, 'kind'>): boolean =>
	!list.kind || list.kind === 'list' || list.kind === 'doc'

/** True when a calendar block sits among these blocks, at any depth. */
export function holdsCalendar(blocks: Block[]): boolean {
	return blocks.some(
		(b) => b.type === 'calendar' || (b.children?.length ? holdsCalendar(b.children) : false),
	)
}

/** How many of the page's dated items fall in `month`. */
export function monthItemCount(list: Pick<List, 'schedule'>, month: string): number {
	let n = 0
	for (const [date, blocks] of Object.entries(list.schedule ?? {}))
		if (date.startsWith(month)) n += blocks.length
	return n
}
