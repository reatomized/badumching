import type { Block, Meeting } from './types'

import { m } from '#paraglide/messages.js'

/**
 * Capacity: how much of a day is spoken for. Meetings bring their length from the calendar;
 * to-dos carry an optional estimate. Pure helpers, shared by the week view and the WebMCP tools.
 */

/** Hours of work a weekday holds when the setting is unset. */
export const DEFAULT_DAY_HOURS = 8

/**
 * "2h", "2.5h", "90m", "1h30", "1:30", "30 min", "2 hours", "2" (hours) → minutes.
 * Empty → undefined; unreadable or zero → null, so callers can say what went wrong.
 */
export function parseMinutes(raw: string): number | undefined | null {
	const s = raw.trim().toLowerCase().replace(/\s+/g, '')
	if (!s) return undefined
	let m: RegExpExecArray | null
	if ((m = /^(\d{1,2}):(\d{2})h?$/.exec(s))) return check(Number(m[1]) * 60 + Number(m[2]))
	if ((m = /^(\d+)(?:h|hr|hrs|hour|hours)(\d{1,2})(?:m|min|mins)?$/.exec(s)))
		return check(Number(m[1]) * 60 + Number(m[2]))
	if ((m = /^(\d+(?:[.,]\d+)?)(?:h|hr|hrs|hour|hours)$/.exec(s)))
		return check(Math.round(Number(m[1]!.replace(',', '.')) * 60))
	if ((m = /^(\d+)(?:m|min|mins|minute|minutes)$/.exec(s))) return check(Number(m[1]))
	if ((m = /^(\d+(?:[.,]\d+)?)$/.exec(s))) {
		// A bare number reads as hours up to a day's worth, minutes beyond that ("90").
		const n = Number(m[1]!.replace(',', '.'))
		return check(n <= 24 ? Math.round(n * 60) : Math.round(n))
	}
	return null
}

const check = (n: number) => (n > 0 ? n : null)

/** 45 → "45m", 60 → "1h", 90 → "1h30". */
export function formatMinutes(min: number): string {
	const hours = Math.floor(min / 60)
	const minutes = Math.round(min % 60)
	if (hours === 0) return m.week_time_minutes({ minutes })
	return minutes
		? m.week_time_hours_minutes({ hours, minutes: String(minutes).padStart(2, '0') })
		: m.week_time_hours({ hours })
}

const TRAILING =
	/\s+(\d+(?:[.,]\d+)?\s?(?:h|hr|hrs|hours?)|\d+\s?(?:m|min|mins|minutes?)|\d+h\s?\d{1,2}m?|\d{1,2}:\d{2}h)$/i

/** "Write the docs 2h" → the text without its trailing length, and the length in minutes. */
export function stripDuration(text: string): { text: string; minutes?: number } {
	const m = TRAILING.exec(text)
	if (!m) return { text }
	const minutes = parseMinutes(m[1]!)
	return minutes ? { text: text.slice(0, m.index).trim(), minutes } : { text }
}

/** What a timed meeting is taken to last while its real length is unknown. */
const DEFAULT_MEETING_MINUTES = 30

/** A calendar event's length in minutes; 0 when it is all-day or the end never came through. */
export function meetingMinutes(m: Meeting): number {
	if (m.allDay || !m.end) return 0
	return Math.max(0, Math.round((m.end.getTime() - m.start.getTime()) / 60_000))
}

/** An imported meeting with a start time (its text leads with the bold time), as `addMeetings` writes it. */
function isTimedEvent(b: Block): boolean {
	return !!b.eventId && /^<b>\s*\d/.test(b.text)
}

/**
 * Minutes a block takes. A timed meeting whose length never arrived (an older import, a screenshot
 * without end times) is assumed to last the default, and says so, until an import fills it in.
 */
export function blockMinutes(b: Block): { minutes: number; assumed: boolean } {
	if (b.minutes && b.minutes > 0) return { minutes: b.minutes, assumed: false }
	if (isTimedEvent(b)) return { minutes: DEFAULT_MEETING_MINUTES, assumed: true }
	return { minutes: 0, assumed: false }
}

interface Load {
	/** Minutes of imported meetings. */
	meetings: number
	/** Minutes of estimated to-dos, done or not: they are still the day's work. */
	todos: number
	/** How many of the meeting minutes are assumed rather than known. */
	assumed: number
}

/** Minutes a set of blocks (and anything nested in them) will take, split by kind. */
export function dayLoad(blocks: Block[]): Load {
	const load: Load = { meetings: 0, todos: 0, assumed: 0 }
	const walk = (bs: Block[]) => {
		for (const b of bs) {
			const { minutes, assumed } = blockMinutes(b)
			if (b.eventId) {
				load.meetings += minutes
				if (assumed) load.assumed += minutes
			} else {
				load.todos += minutes
			}
			if (b.children?.length) walk(b.children)
		}
	}
	walk(blocks)
	return load
}

export const totalMinutes = (l: Load) => l.meetings + l.todos

/** "4h45", or "~4h45" when some of it is assumed. */
export function formatLoad(l: Load): string {
	return `${l.assumed ? '~' : ''}${formatMinutes(totalMinutes(l))}`
}
