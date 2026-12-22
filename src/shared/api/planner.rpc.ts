import type { CloudCopy, RunRequest, RunResult, SaveRequest, SaveResult } from './backend'

import { action, wrap } from '@reatom/core'

import { onServer, requestVar, withRpc } from '#shared/rpc'

/** The account's planner, or null before its first save. `stream` asks how far its commands got. */
export const loadPlanner = action(async (stream: string | null): Promise<CloudCopy | null> => {
	if (import.meta.env.SSR) {
		const { planners } = await wrap(import('#server/services'))
		return planners.load(requestVar.require().userId, stream)
	}
	return onServer()
}, 'planner.load').extend(withRpc())

/** Stores a whole planner, only over the copy this device last saw. */
export const savePlanner = action(async (request: SaveRequest): Promise<SaveResult> => {
	if (import.meta.env.SSR) {
		const { planners } = await wrap(import('#server/services'))
		return planners.save(requestVar.require().userId, request)
	}
	return onServer()
}, 'planner.save').extend(withRpc({ maxBytes: 20_000_000 }))

/** Runs store actions on the account's planner, in order, each at most once. */
export const runPlanner = action(async (request: RunRequest): Promise<RunResult> => {
	if (import.meta.env.SSR) {
		const { planners } = await wrap(import('#server/services'))
		return planners.run(requestVar.require().userId, request)
	}
	return onServer()
}, 'planner.run').extend(withRpc({ maxBytes: 4_000_000 }))

/** Keeps a picture and gives its address, or null when the bytes are not a picture the app makes. */
export const publishPicture = action(
	async (bytes: Uint8Array, type: string): Promise<string | null> => {
		if (import.meta.env.SSR) {
			const { pictures } = await wrap(import('#server/services'))
			return pictures.publish(requestVar.require().userId, bytes, type)
		}
		return onServer()
	},
	'planner.publishPicture',
).extend(withRpc({ maxBytes: 8_000_000 }))
