import type { Computed } from '@reatom/core'

import { atom } from '@reatom/core'

/** The signed-in account. */
interface Account {
	id: string
	email: string
}

/** Email sign-in and the handoff between a browser tab and the installed app. */
interface Accounts {
	/** Emails a sign-in code and link; resolves once the email is on its way. */
	sendCode(email: string): Promise<void>
	verifyCode(email: string, code: string): Promise<void>
	/** Signs in with a one-time token a signed-in tab handed over. */
	verifyHandoff(token: string): Promise<void>
	/** A one-time token for the installed app, or null without a session. */
	createHandoff(): Promise<string | null>
	signOut(): Promise<void>
	/** Lets this tab go of its session without ending it on the device that holds it now. */
	forget(): Promise<void>
}

/** The account's planner as the server keeps it. */
export interface CloudCopy {
	/** The document as JSON text. */
	text: string
	updatedAt: number | null
	/** How many commands of the asking device's stream this copy holds. */
	taken: number
}

export interface SaveRequest {
	text: string
	updatedAt: number | null
	/** The `updatedAt` of the copy this device last saw. */
	base: number | null
	/** Stores the account's first planner; refused when there is one. */
	first: boolean
	stream: string | null
}
/** A refused save brings the copy that stood in its way (null: the account has none). */
export type SaveResult = { saved: true } | { saved: false; copy: CloudCopy | null }

export interface RunRequest {
	stream: string
	/** The number in the stream of the first of `commands`, counted from 1. */
	from: number
	commands: string[]
	base: number | null
}
export interface RunResult {
	/**
	 * `stopped`: a command does not fit the copy. `lost`: the server cannot tell where this stream
	 * stands. After either, the device merges documents.
	 */
	status: 'done' | 'stopped' | 'lost'
	taken: number
	updatedAt: number | null
	/** The copy, when it is anything but this device's own with the commands on top. */
	copy: CloudCopy | null
}

export interface Backend {
	/** True until the stored session was looked up. */
	checking: Computed<boolean>
	account: Computed<Account | null>
	/** Whether the server can tell this device about other devices' saves right now. */
	live: Computed<boolean>
	/** The `updatedAt` of the newest copy the server told of; null before any. */
	newest: Computed<number | null>
	load(stream: string | null): Promise<CloudCopy | null>
	save(request: SaveRequest): Promise<SaveResult>
	run(request: RunRequest): Promise<RunResult>
	/** Keeps a picture for the account and gives its address; null when the server refuses it. */
	publish(picture: Blob): Promise<string | null>
	accounts: Accounts
}

/** The app's server: `main.tsx` sets the real one, a story its fake. Null until then. */
export const backendAtom = atom<Backend | null>(null, 'backend')
