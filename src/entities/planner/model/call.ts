import { atom, variable } from '@reatom/core'

/**
 * What a store action reads besides its arguments and the document: fresh ids, the clock, the
 * language. The device that made the change records them and sends them along, so running the same
 * action on the server gives the same planner.
 */
export interface CallInput {
	/** The first id the action makes; the ones after it are numbered from this. */
	id: string
	/** The device's clock when the action ran (ms since epoch). */
	at: number
	/** Its `getTimezoneOffset()`: "today" is the day on the device, not on the server. */
	offset: number
	locale: string
}

export const callVar = variable<CallInput & { ids: number }>('store.call')

/**
 * True in a context that only replays commands (see `runCommands`): the server's, and the throwaway
 * one a device rebuilds its planner in. Nothing there may reach the page or the browser's storage.
 */
export const replicaAtom = atom(false, 'store.replica')

/** A new id, the same one wherever the action that asks for it runs. */
export function uid(): string {
	const call = callVar.get()
	if (!call) return crypto.randomUUID()
	const n = call.ids++
	return n ? `${call.id}-${n}` : call.id
}

/** The device's date and time, readable with the local getters (`getDate()`) in any time zone. */
export function now(): Date {
	const call = callVar.get()
	if (!call) return new Date()
	const here = new Date(call.at).getTimezoneOffset()
	return new Date(call.at - (call.offset - here) * 60_000)
}
