import type { CloudCopy, RunRequest, RunResult, SaveRequest, SaveResult } from '#shared/api'
import type { AppData } from './types'

import { runCommands } from './commands'

/** The largest planner an account keeps, in UTF-8 bytes. */
export const MAX_SAVE_BYTES = 8_000_000

/** An account's planner as stored. */
export interface Stored {
	text: string
	updatedAt: number | null
}

/** What to store, if anything, and what to answer. */
interface Taken {
	stored: Stored | null
	/** The stream's new count, when it moved. */
	taken: number | null
	result: RunResult
}

/**
 * What the server does with a device's commands, given its copy and how many of the stream's
 * commands that copy holds (null for a stream it does not know). Commands it already took are
 * skipped, so sending a batch again after a lost answer is safe.
 */
export function takeCommands(
	copy: Stored | null,
	known: number | null,
	{ from, commands, base }: RunRequest,
): Taken {
	const had = known ?? 0
	const whole = (): CloudCopy | null => copy && { ...copy, taken: had }
	const lost = (): Taken => ({
		stored: null,
		taken: null,
		result: { status: 'lost', taken: had, updatedAt: copy?.updatedAt ?? null, copy: whole() },
	})
	if (!copy || !Number.isSafeInteger(from) || from < 1 || from > had + 1) return lost()
	const fresh = commands.slice(had - from + 1)
	// A device that saw this very copy knows what it says with the commands on top.
	const followed = copy.updatedAt === base
	if (!fresh.length)
		return {
			stored: null,
			taken: null,
			result: { status: 'done', taken: had, updatedAt: copy.updatedAt, copy: whole() },
		}
	const { docs, problem } = runCommands(JSON.parse(copy.text) as AppData, fresh)
	const last = docs.at(-1)
	const text = last && JSON.stringify(last)
	const fits = !text || new TextEncoder().encode(text).length <= MAX_SAVE_BYTES
	if (!last || !text || !fits)
		return {
			stored: null,
			taken: null,
			result: { status: 'stopped', taken: had, updatedAt: copy.updatedAt, copy: whole() },
		}
	const taken = had + docs.length
	const stored = { text, updatedAt: last.updatedAt ?? null }
	return {
		stored,
		taken,
		result: {
			status: problem ? 'stopped' : 'done',
			taken,
			updatedAt: stored.updatedAt,
			copy: followed && !problem ? null : { ...stored, taken },
		},
	}
}

/** What the server does with a whole planner: it lands only over the copy the device last saw. */
export function takeSave(
	copy: Stored | null,
	known: number | null,
	{ text, updatedAt, base, first }: SaveRequest,
): { stored: Stored | null; result: SaveResult } {
	const fits = copy ? !first && copy.updatedAt === base : first
	return fits
		? { stored: { text, updatedAt }, result: { saved: true } }
		: { stored: null, result: { saved: false, copy: copy && { ...copy, taken: known ?? 0 } } }
}
