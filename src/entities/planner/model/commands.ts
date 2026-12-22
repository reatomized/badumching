import type { AppData } from './types'

import { atom, context, peek, withActionMiddleware } from '@reatom/core'
import { parse, stringify } from 'devalue'

import { getLocale, isLocale, overwriteGetLocale } from '#paraglide/runtime.js'

import { callVar, replicaAtom, type CallInput } from './call'
import { dataAtom, store } from './store'
import { collect, touched } from './touched'
import { migrate } from './week'

/**
 * Store actions as commands. A signed-in device runs an action at once and keeps its name,
 * arguments and call input; the server runs the same action on the account's copy. When the cloud
 * copy moves on, the device rebuilds its planner from that copy and the commands the server has not
 * taken yet, so there is nothing to roll back.
 *
 * A change made any other way (undo, a restored backup, hosted pictures) has no command. The journal
 * notices, and sync then saves the whole document as it always could.
 */

type StoreName = Exclude<keyof typeof store, 'data'>

/**
 * The actions that travel. Left out: selection and history (this device's own), whole-document
 * swaps, the API keys that never leave the device, and `addMeetings`, whose dates are in the
 * device's time zone.
 */
const SHARED = [
	'addBlock',
	'insertAfter',
	'insertBlocks',
	'spliceAfter',
	'mergeBlocks',
	'updateBlock',
	'convertBlock',
	'convertMany',
	'setDoneMany',
	'deleteMany',
	'moveMany',
	'setFieldsMany',
	'setCalendarView',
	'shiftBlock',
	'deleteBlock',
	'setRepeat',
	'addRoutine',
	'updateRoutine',
	'removeRoutine',
	'moveBlock',
	'indentBlock',
	'indentMany',
	'outdentMany',
	'outdentBlock',
	'addList',
	'renameList',
	'deleteList',
	'addFolder',
	'renameFolder',
	'deleteFolder',
	'movePageToFolder',
	'moveSidebarItem',
	'setPageCover',
	'setPageCoverPos',
	'addJournalEntry',
	'updateEntryDate',
	'deleteEntry',
	'addColumn',
	'renameColumn',
	'deleteColumn',
	'addCardField',
	'renameCardField',
	'deleteCardField',
	'addBoardTag',
	'renameBoardTag',
	'setTagColor',
	'setTagTarget',
	'deleteBoardTag',
	'addTask',
	'updateTask',
	'deleteTask',
	'ensureTaskHues',
	'setTasks',
	'setAccent',
	'setTheme',
	'setLook',
	'setGoalMarker',
	'setGoalsPage',
	'setDayHours',
	'setDoneToTop',
	'setHideMeetingTimes',
	'setIntention',
	'setCover',
	'setCoverPos',
	'setCoverHidden',
	'setPageCoverHidden',
	'setCalendarConfig',
	'markReviewed',
	'startNextWeek',
] as const satisfies StoreName[]
type SharedName = (typeof SHARED)[number]
const sharedNames: ReadonlySet<string> = new Set(SHARED)

/** Actions that set one value outright, with how many leading arguments say which one it is. */
const LAST_WINS: Partial<Record<SharedName, number>> = {
	setAccent: 0,
	setCoverPos: 0,
	setIntention: 0,
	setPageCoverPos: 1,
	renameList: 1,
	renameFolder: 1,
	renameColumn: 2,
	renameCardField: 2,
	renameBoardTag: 2,
	setTagColor: 2,
}

/** Two commands with the same key in a row are one: only the second needs to be sent. */
function foldKey(name: SharedName, args: unknown[]): string | null {
	const lead = LAST_WINS[name]
	if (lead !== undefined) return JSON.stringify([name, ...args.slice(0, lead)])
	if (name !== 'updateBlock') return null
	const [loc, id, patch, parentId] = args as Parameters<typeof store.updateBlock>
	const [field, ...more] = Object.keys(patch)
	return !more.length && (field === 'text' || field === 'fields' || field === 'rows')
		? JSON.stringify([name, loc, id, field, parentId])
		: null
}

/** A command as it travels. */
interface Wire {
	name: string
	args: unknown[]
	call: CallInput
	/** What the action added and removed on the device that ran it. */
	added: string[]
	removed: string[]
}

export interface Command {
	wire: string
	key: string | null
	/** The planner on this device right after it: what the server's copy says once it took this one. */
	after: AppData
}

export interface Journal {
	/** Names this device's run of commands to the server, which counts them. */
	stream: string
	/** How many of the stream's commands the server has taken. */
	taken: number
	pending: Command[]
	/** How many of `pending` were sent at least once, so the server may have them already. */
	sent: number
	/** The document the last recorded change left; anything else means a change had no command. */
	head: AppData | null
}

/** Null while there is no account to keep commands for. */
export const journalAtom = atom<Journal | null>(null, 'store.journal')

/** The most one command holds. A bigger change goes up with the whole document. */
const MAX_COMMAND_CHARS = 60_000

const newStream = () => ({ stream: crypto.randomUUID(), taken: 0 })

/**
 * Begins keeping commands on top of `head`, a document that says what the cloud copy says, or null
 * when this device has changes nothing recorded.
 */
export function restartJournal(head: AppData | null): void {
	const was = peek(journalAtom)
	// Commands that may still land under the old numbers must not be taken for the new ones.
	const kept = was && !was.sent ? { stream: was.stream, taken: was.taken } : newStream()
	journalAtom.set({ ...kept, pending: [], sent: 0, head })
}

/** Whether the planner holds a change that no pending command accounts for. */
export function hasUnrecorded(): boolean {
	const journal = peek(journalAtom)
	return journal !== null && journal.head !== peek(dataAtom)
}

function note(
	name: SharedName,
	args: string | null,
	key: string | null,
	call: CallInput,
	before: AppData,
) {
	const journal = peek(journalAtom)!
	const after = peek(dataAtom)
	if (after === before || journal.head !== before) return
	const { changed, added, removed } = touched(before, after)
	if (!changed) return void journalAtom.set({ ...journal, head: after })
	// Pictures are hosted before they go up, which the whole-document path does.
	if (args === null || args.includes('data:image/')) return
	const wire = stringify({
		name,
		args: parse(args) as unknown[],
		call,
		added,
		removed,
	} satisfies Wire)
	if (wire.length > MAX_COMMAND_CHARS) return
	const last = journal.pending.at(-1)
	const folds = key !== null && last?.key === key && journal.pending.length > journal.sent
	journalAtom.set({
		...journal,
		pending: [...(folds ? journal.pending.slice(0, -1) : journal.pending), { wire, key, after }],
		head: after,
	})
}

const encode = (args: unknown[]) => {
	try {
		return stringify(args)
	} catch {
		return null
	}
}

const withCommand = (name: SharedName) =>
	withActionMiddleware(() => (next, ...args: unknown[]) => {
		// Replayed, or called by another store action that is recorded itself.
		if (!peek(journalAtom) || callVar.has()) return next(...args) as unknown
		const at = new Date()
		const call: CallInput = {
			id: crypto.randomUUID(),
			at: at.getTime(),
			offset: at.getTimezoneOffset(),
			locale: getLocale(),
		}
		// Encoded first: the action owns its arguments from here on.
		const encoded = encode(args)
		const before = peek(dataAtom)
		const result = callVar.run({ ...call, ids: 0 }, next, ...args) as unknown
		note(name, encoded, foldKey(name, args), call, before)
		return result
	})

for (const name of SHARED) store[name].extend(withCommand(name) as never)

/** Runs `fn` with messages in the caller's language. Store actions are synchronous, so no other call sees it. */
function inLocale(locale: string, fn: () => void) {
	if (!isLocale(locale)) throw new Error(`Unknown language ${locale}`)
	const was = getLocale
	overwriteGetLocale(() => locale)
	try {
		fn()
	} finally {
		overwriteGetLocale(was)
	}
}

const isStrings = (v: unknown): v is string[] =>
	Array.isArray(v) && v.every((s) => typeof s === 'string')

function decode(wire: string): Wire & { name: SharedName } {
	const { name, args, call, added, removed } = parse(wire) as Partial<Wire>
	if (typeof name !== 'string' || !sharedNames.has(name)) throw new Error('Unknown command')
	if (!Array.isArray(args) || !isStrings(added) || !isStrings(removed))
		throw new Error('Malformed command')
	if (
		typeof call?.id !== 'string' ||
		typeof call.locale !== 'string' ||
		!Number.isFinite(call.at) ||
		!Number.isFinite(call.offset)
	)
		throw new Error('Malformed command input')
	return { name: name as SharedName, args, call, added, removed }
}

interface Replayed {
	/** The document after each command that went through. */
	docs: AppData[]
	/** Why the first command that did not go through stopped here. */
	problem: string | null
}

/**
 * Runs commands on a document in a context of their own: on the server, and on a device that
 * catches up with the cloud copy. It stops at the first one that throws, or that does something
 * else here than on the device it came from: its block is gone, or a page it deletes has new items.
 * The caller then merges the two documents, which knows how to keep both sides.
 */
export function runCommands(doc: AppData, wires: readonly string[]): Replayed {
	return context.start(() => {
		replicaAtom.set(true)
		dataAtom.set(migrate(doc))
		const docs: AppData[] = []
		for (const wire of wires) {
			const before = dataAtom()
			try {
				const { name, args, call, added, removed } = decode(wire)
				// A batch given up on can still arrive after its effects got here another way.
				const here = added.length ? collect(before, new Set()) : null
				if (added.some((id) => here?.has(id)))
					return { docs, problem: `${name} adds what is already here` }
				const run = store[name] as (...args: unknown[]) => unknown
				inLocale(call.locale, () => void callVar.run({ ...call, ids: 0 }, run, ...args))
				const after = dataAtom()
				const did = touched(before, after)
				const foreseen = new Set(removed)
				const made = new Set(did.added)
				if (!did.changed) return { docs, problem: `${name} found nothing to change` }
				if (did.removed.some((id) => !foreseen.has(id)))
					return { docs, problem: `${name} would remove more than it did on the device` }
				if (added.some((id) => !made.has(id)))
					return { docs, problem: `${name} found no place for what it adds` }
				docs.push(after)
			} catch (e) {
				return { docs, problem: e instanceof Error ? e.message : String(e) }
			}
		}
		return { docs, problem: null }
	})
}
