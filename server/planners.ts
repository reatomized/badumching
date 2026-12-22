import type { CloudCopy, RunRequest, RunResult, SaveRequest, SaveResult } from '#shared/api'

import { MAX_SAVE_BYTES, takeCommands, takeSave, type Stored } from '#entities/planner/model/inbox'
import { RpcError } from '#shared/rpc'

import { transact, type Db } from './db'

/** Streams kept per account; a device whose stream was dropped merges documents once and goes on. */
const MAX_STREAMS = 32
const MAX_COMMANDS = 500

export interface Planners {
	load(userId: string, stream: string | null): CloudCopy | null
	save(userId: string, request: SaveRequest): SaveResult
	run(userId: string, request: RunRequest): RunResult
}

const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max
const isStamp = (v: unknown): v is number | null => v === null || Number.isFinite(v)
const isStream = (v: unknown): v is string => isText(v, 64) && v.length > 0

function assert(ok: boolean): asserts ok {
	if (!ok) throw new RpcError('Malformed request')
}

function isPlanner(text: string): boolean {
	try {
		const doc: unknown = JSON.parse(text)
		return typeof doc === 'object' && doc !== null && 'week' in doc && 'lists' in doc
	} catch {
		return false
	}
}

/** The accounts' planners in `db`; `onSaved` hears of every new copy. */
export function createPlanners(
	db: Db,
	onSaved: (userId: string, updatedAt: number | null) => void,
): Planners {
	const readPlanner = db.prepare('SELECT text, updated_at FROM planners WHERE user_id = ?')
	const writePlanner = db.prepare(
		`INSERT INTO planners (user_id, text, updated_at) VALUES (?, ?, ?)
		 ON CONFLICT (user_id) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at`,
	)
	const readStream = db.prepare('SELECT taken FROM streams WHERE user_id = ? AND stream = ?')
	const writeStream = db.prepare(
		`INSERT INTO streams (user_id, stream, taken, used_at) VALUES (?, ?, ?, ?)
		 ON CONFLICT (user_id, stream) DO UPDATE SET taken = excluded.taken, used_at = excluded.used_at`,
	)
	const dropStreams = db.prepare(
		`DELETE FROM streams WHERE user_id = ?1 AND stream NOT IN
		 (SELECT stream FROM streams WHERE user_id = ?1 ORDER BY used_at DESC, rowid DESC LIMIT ?2)`,
	)

	const copyOf = (userId: string): Stored | null => {
		const row = readPlanner.get(userId)
		return row
			? { text: row['text'] as string, updatedAt: row['updated_at'] as number | null }
			: null
	}
	const takenOf = (userId: string, stream: string | null): number | null =>
		stream === null
			? null
			: ((readStream.get(userId, stream)?.['taken'] as number | undefined) ?? null)
	const store = (userId: string, { text, updatedAt }: Stored) =>
		writePlanner.run(userId, text, updatedAt)

	return {
		load: (userId, stream) => {
			assert(stream === null || isStream(stream))
			const copy = copyOf(userId)
			return copy && { ...copy, taken: takenOf(userId, stream) ?? 0 }
		},
		save: (userId, request) => {
			const { text, updatedAt, base, first, stream } = request
			assert(isStamp(updatedAt) && isStamp(base) && typeof first === 'boolean')
			assert(stream === null || isStream(stream))
			assert(isText(text, MAX_SAVE_BYTES) && isPlanner(text))
			if (Buffer.byteLength(text) > MAX_SAVE_BYTES)
				throw new RpcError('The planner is too big', 413)
			const { stored, result } = transact(db, () => {
				const taken = takeSave(copyOf(userId), takenOf(userId, stream), request)
				if (taken.stored) store(userId, taken.stored)
				return taken
			})
			if (stored) onSaved(userId, stored.updatedAt)
			return result
		},
		run: (userId, request) => {
			const { stream, commands, base } = request
			assert(isStream(stream) && isStamp(base))
			assert(
				Array.isArray(commands) &&
					commands.length > 0 &&
					commands.length <= MAX_COMMANDS &&
					commands.every((c) => typeof c === 'string'),
			)
			const { stored, result } = transact(db, () => {
				const out = takeCommands(copyOf(userId), takenOf(userId, stream), request)
				if (out.stored) store(userId, out.stored)
				if (out.taken !== null) {
					writeStream.run(userId, stream, out.taken, Date.now())
					dropStreams.run(userId, MAX_STREAMS)
				}
				return out
			})
			if (stored) onSaved(userId, stored.updatedAt)
			return result
		},
	}
}
