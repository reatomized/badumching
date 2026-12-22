import type { AppData, Command, Journal } from '#entities/planner'

import { action, addChangeHook, atom, computed, peek, wrap } from '@reatom/core'

import {
	dataAtom,
	store,
	migrate,
	rolloverIfNeeded,
	carryImages,
	isDataUrl,
	migrateCovers,
	slimEmbedded,
	withoutEmbeddedImages,
	deepEqual,
	MAX_SAVE_BYTES,
	mergeDocs,
	hasUnrecorded,
	journalAtom,
	replicaAtom,
	restartJournal,
	runCommands,
} from '#entities/planner'
import { m } from '#paraglide/messages.js'
import { backendAtom, type Backend, type CloudCopy } from '#shared/api'

/**
 * Keeps the planner document in sync with the server for a signed-in account.
 *
 * One JSON document per account. localStorage stays the source on this device (the app works
 * offline and signed out exactly the same). A store action runs here at once and is sent as a
 * command after a short pause; the server runs the same action on its copy (see commands.ts). When
 * another device's save arrives, this device takes the server's copy and runs its own unsent
 * commands on top.
 *
 * What commands cannot carry goes up as a whole document: undo, pictures, a restored backup, edits
 * from before the app was last closed. Nothing is ever replaced wholesale then either: a save only
 * lands if the cloud still holds the copy this device last saw (`base`). If another device wrote
 * first, the two documents are merged block by block against the base (see merge.ts) and the
 * merged result is saved instead. A command that does not fit the server's copy, because its block
 * is gone there, ends up in the same merge.
 */

export type SyncStatus = 'signed-out' | 'syncing' | 'synced' | 'error'

interface SyncState {
	status: SyncStatus
	email: string | null
	error: string | null
	/** When the last save or reconcile finished (ms since epoch). */
	syncedAt: number | null
	/** True while this device holds changes the cloud copy doesn't have yet. */
	pending: boolean
	/**
	 * True in a phone's browser that a sign-in link just signed in: the Home Screen app keeps its own
	 * storage, so the app offers to hand the sign-in over (see HandoffSheet).
	 */
	handoff: boolean
	/** True while the connection to the server is up, so other devices' saves arrive at once. */
	live: boolean
}

/** Where sync stands. */
export const syncAtom = atom<SyncState>(
	{
		status: 'signed-out',
		email: null,
		error: null,
		syncedAt: null,
		pending: false,
		handoff: false,
		live: false,
	},
	'sync',
)

export const syncStatusAtom = computed(() => syncAtom().status, 'sync.status')

const setSync = (patch: Partial<SyncState>) => syncAtom.set((state) => ({ ...state, ...patch }))

/** Running as an installed app (from the Home Screen or a desktop dock) rather than in a browser tab. */
export const isStandalone = (): boolean =>
	typeof window !== 'undefined' &&
	(window.matchMedia?.('(display-mode: standalone)').matches ||
		(navigator as { standalone?: boolean }).standalone === true)

/** A touch screen as the main pointer: a phone or a tablet, where links from Mail open the browser, never the app. */
export const onTouchScreen = (): boolean =>
	typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches

/** localStorage ring of this device's documents from just before a merge changed them (newest first). */
export const BACKUPS_KEY = 'badumching:backups'
const MAX_BACKUPS = 3
/** Set once a device has synced with an account; until then the cloud copy is the truth. */
const joinedKey = (uid: string) => `badumching:synced:${uid}`
/** IndexedDB key of the document this device last knew the cloud to hold. */
const baseKey = (uid: string) => `base:${uid}`
/** How long after the last edit to push (ms). Typing produces many edits; one upload is plenty. */
const PUSH_DELAY = 800
const RETRY_MIN = 5_000
const RETRY_MAX = 60_000
/** Conflict rounds one push goes through before giving the other device a moment. */
const MAX_ROUNDS = 5
/** Commands sent in one request. */
const MAX_BATCH = 200
/** How long a sign-in link waits to learn who is signed in here before asking as if nobody were. */
const SESSION_CHECK_MS = 5_000

let userId: string | null = null
let pushTimer: number | undefined
let retryTimer: number | undefined
let retryDelay = RETRY_MIN
/** True while a document from elsewhere is being applied, so the change hook doesn't push it straight back. */
let applyingRemote = false
/** The document as the cloud last had it, as far as this device knows. Merges are measured against it. */
let base: AppData | null = null
/** True once this session took its first look at the cloud copy (see join); until then nothing is sent. */
let looked = false
/** Cloud steps run one after another, so a remote document never lands in the middle of a save. */
let queue: Promise<void> = Promise.resolve()

/* ---------- a little IndexedDB, for the base document (too big for localStorage) ---------- */

const DB_NAME = 'badumching-sync'
const DB_STORE = 'kv'
let db: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
	db ??= new Promise((resolve, reject) => {
		const req = indexedDB.open(DB_NAME, 1)
		req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE)
		req.onsuccess = () => resolve(req.result)
		req.onerror = () => reject(req.error)
	})
	return db
}

async function kvGet<T>(key: string): Promise<T | null> {
	try {
		const d = await openDb()
		return await new Promise<T | null>((resolve, reject) => {
			const req = d.transaction(DB_STORE).objectStore(DB_STORE).get(key)
			req.onsuccess = () => resolve((req.result as T | undefined) ?? null)
			req.onerror = () => reject(req.error)
		})
	} catch {
		return null
	}
}

async function kvSet(key: string, value: unknown): Promise<void> {
	try {
		const d = await openDb()
		await new Promise<void>((resolve, reject) => {
			const tx = d.transaction(DB_STORE, 'readwrite')
			tx.objectStore(DB_STORE).put(value, key)
			tx.oncomplete = () => resolve()
			tx.onerror = () => reject(tx.error)
		})
	} catch {
		// Without IndexedDB the base lives in memory only; the next start reconciles by union instead.
	}
}

/* ---------- documents ---------- */

/** The document as stored remotely: API keys the user pasted stay on this device. */
export function forRemote(data: AppData): AppData {
	const settings = { ...data.settings }
	delete settings.anthropicKey
	delete settings.unsplashKey
	delete settings.geminiKey
	return { ...data, settings }
}

/** A remote document with this device's local-only keys put back. */
function withLocalOnly(remote: AppData, local: AppData): AppData {
	const settings = { ...remote.settings }
	if (local.settings.anthropicKey) settings.anthropicKey = local.settings.anthropicKey
	if (local.settings.unsplashKey) settings.unsplashKey = local.settings.unsplashKey
	if (local.settings.geminiKey) settings.geminiKey = local.settings.geminiKey
	return { ...remote, settings }
}

const stamp = (d: AppData) => d.updatedAt ?? 0

/** The stamp for a document that supersedes `over`, even when that device's clock ran ahead. */
const after = (over: AppData) => Math.max(Date.now(), stamp(over) + 1)

/** Whether two documents say the same thing, stamps and device-only keys aside. */
function sameContent(a: AppData, b: AppData): boolean {
	const norm = (d: AppData) => {
		const { updatedAt: _s, ...rest } = forRemote(d)
		void _s
		return rest
	}
	return deepEqual(norm(a), norm(b))
}

const isDoc = (x: unknown): x is AppData =>
	typeof x === 'object' && x !== null && 'week' in x && 'lists' in x && 'archive' in x

/**
 * How much the user has actually written: blocks on the week, archived weeks, page items, journal
 * text, board cards, Gantt tasks and dated items (social posts, a page calendar's items).
 */
export function contentCount(d: AppData): number {
	const week = Object.values(d.week.days).reduce((n, blocks) => n + blocks.length, 0)
	const lists = d.lists.reduce(
		(n, l) =>
			n +
			l.items.length +
			(l.entries?.reduce((m, e) => m + e.blocks.filter((b) => b.text.trim()).length, 0) ?? 0) +
			(l.columns?.reduce((m, c) => m + c.blocks.length, 0) ?? 0) +
			(l.tasks?.length ?? 0) +
			Object.values(l.schedule ?? {}).reduce((m, blocks) => m + blocks.length, 0),
		0,
	)
	return week + d.archive.length + lists
}

interface Backup {
	at: number
	data: AppData
}

export function listBackups(): Backup[] {
	try {
		return JSON.parse(localStorage.getItem(BACKUPS_KEY) ?? '[]') as Backup[]
	} catch {
		return []
	}
}

/** Keep a copy of a document before sync changes it. Embedded covers and photos are left out to fit in storage. */
function saveBackup(data: AppData) {
	if (contentCount(data) === 0) return
	const settings = { ...data.settings }
	if (isDataUrl(settings.cover)) delete settings.cover
	const lists = data.lists.map((l) => {
		if (!isDataUrl(l.cover)) return l
		const { cover: _c, ...rest } = l
		void _c
		return rest
	})
	const slim = withoutEmbeddedImages({ ...data, settings, lists })
	const next = [{ at: Date.now(), data: slim }, ...listBackups()].slice(0, MAX_BACKUPS)
	try {
		localStorage.setItem(BACKUPS_KEY, JSON.stringify(next))
	} catch {
		// Storage full: better to skip the backup than to block the sync.
	}
}

/** Bring a backup back as the live document; it then syncs like any other edit. */
export function restoreBackup(backup: Backup) {
	saveBackup(peek(dataAtom))
	store.replaceData({ ...backup.data, updatedAt: Date.now() })
}

/* ---------- state ---------- */

const local = () => peek(dataAtom)
const journal = () => peek(journalAtom)
const hasLocalChanges = () =>
	base !== null && (hasUnrecorded() || (journal()?.pending.length ?? 0) > 0)

function refreshPending() {
	const pending = hasLocalChanges()
	if (peek(syncAtom).pending !== pending) setSync({ pending })
}

function setBase(doc: AppData | null) {
	base = doc
	if (userId) void kvSet(baseKey(userId), doc)
	refreshPending()
}

function fail(message: string) {
	setSync({ status: 'error', error: message })
	refreshPending()
}

/** A step that couldn't reach the cloud: say so, and try again after a growing pause. */
function failLater(message: string) {
	fail(!navigator.onLine ? m.account_offline() : message)
	clearTimeout(retryTimer)
	retryTimer = window.setTimeout(
		wrap(() => void run(() => doPush())),
		retryDelay,
	)
	retryDelay = Math.min(retryDelay * 2, RETRY_MAX)
}

function settle(problem?: string | null) {
	retryDelay = RETRY_MIN
	clearTimeout(retryTimer)
	retryTimer = undefined
	if (problem) fail(problem)
	else setSync({ status: 'synced', syncedAt: Date.now(), error: null })
	refreshPending()
}

function run(step: () => Promise<void>): Promise<void> {
	const next = queue
		.then(wrap(step))
		.catch(wrap((e: unknown) => failLater(e instanceof Error ? e.message : String(e))))
	queue = next
	return next
}

/** Apply a document from elsewhere without the change hook pushing it straight back. */
function quietly(fn: () => void) {
	applyingRemote = true
	try {
		fn()
	} finally {
		applyingRemote = false
	}
}

/**
 * Make `doc` this device's document; true when it is exactly that. A rollover it needs on top is a
 * local change, so it pushes.
 */
function apply(doc: AppData): boolean {
	const next = migrate(withLocalOnly(doc, local()))
	const rolled = rolloverIfNeeded(next)
	quietly(() => store.replaceData(rolled === next ? next : { ...rolled, updatedAt: after(next) }))
	return rolled === next
}

/** Take the stamp of a cloud document that says what this one already says; undo history stays. */
function adopt(updatedAt: number | undefined) {
	quietly(() => store.houseKeep({ ...local(), updatedAt }))
}

const setJournal = (patch: Partial<Journal>) => {
	const was = journal()
	if (was) journalAtom.set({ ...was, ...patch })
}

/**
 * The server holds this stream's commands up to number `taken`. Returns what this device's planner
 * said right after the last of them, which is where it and the server's copy were last the same.
 */
function settleCommands(taken: number): AppData | null {
	const was = journal()
	if (!was || taken <= was.taken) return null
	const count = Math.min(taken - was.taken, was.pending.length)
	setJournal({
		taken,
		pending: was.pending.slice(count),
		sent: Math.max(0, was.sent - count),
	})
	return was.pending[count - 1]?.after ?? null
}

/** `remote` with this device's unsent commands on top, or null when one of them does not fit it. */
function rebuild(remote: AppData): { doc: AppData; pending: Command[] } | null {
	const pending = journal()?.pending ?? []
	if (!pending.length) return { doc: remote, pending }
	const { docs, problem } = runCommands(
		withLocalOnly(remote, local()),
		pending.map((command) => command.wire),
	)
	if (problem) return null
	return {
		doc: { ...docs.at(-1)!, updatedAt: after(remote) },
		pending: pending.map((command, i) => ({ ...command, after: docs[i]! })),
	}
}

/**
 * Take in a cloud document that differs from the one this device last synced. When everything done
 * here since is a command, those run again on top of it. Otherwise the two are merged against the
 * last document both sides had; the merged result becomes the local document and, being newer than
 * the cloud, is pushed by the caller.
 */
function reconcile({ doc: remote, taken }: Remote) {
	const mine = local()
	const common = settleCommands(taken) ?? base
	const rebuilt = base !== null && !hasUnrecorded() ? rebuild(remote) : null
	if (rebuilt) {
		const { doc, pending } = rebuilt
		const same = sameContent(mine, doc)
		if (same) adopt(doc.updatedAt)
		// A rollover on top has no command, so it leaves the journal without a head.
		const exact = same || apply(doc)
		setJournal({ pending, head: exact ? local() : null })
		setBase(remote)
		return
	}
	if (sameContent(mine, remote)) {
		adopt(remote.updatedAt)
		restartJournal(local())
	} else if (contentCount(mine) === 0 && contentCount(remote) > 0) {
		// An empty planner never deletes anything: it takes the cloud copy instead.
		restartJournal(apply(remote) ? local() : null)
	} else {
		saveBackup(mine)
		const merged = mergeDocs(common, mine, remote)
		const plain = sameContent(merged, remote)
		const exact = apply(plain ? remote : { ...merged, updatedAt: after(remote) })
		restartJournal(plain && exact ? local() : null)
	}
	setBase(remote)
}

/* ---------- the cloud copy ---------- */

/** The account's planner on the server, read. */
interface Remote {
	doc: AppData
	taken: number
}

/** The cloud document; null before the account's first save, or when the copy cannot be read. */
function readCopy(copy: CloudCopy | null): Remote | null {
	if (!copy) return null
	try {
		const doc: unknown = JSON.parse(copy.text)
		return isDoc(doc) ? { doc, taken: copy.taken } : null
	} catch {
		return null
	}
}

const server = (): Backend => {
	const backend = peek(backendAtom)
	if (!backend) throw new Error('Sync has no server')
	return backend
}

const load = async (): Promise<Remote | null> =>
	readCopy(await wrap(server().load(journal()?.stream ?? null)))

/** Uploaded covers and photos travel as hosted images, not as base64 inside the document. */
async function hosted(data: AppData): Promise<{ data: AppData; problem: string | null }> {
	try {
		// Pictures are brought within budget first, so what gets hosted is the light copy.
		const slim = await wrap(slimEmbedded(data))
		const moved = await wrap(migrateCovers(slim ?? data))
		const next = moved ?? slim
		// Slimming and uploading take seconds, and the planner may have been edited meanwhile. What goes
		// up is the document as it stands now, never the one this started from.
		const current = local()
		if (!next) return { data: current, problem: null }
		if (current === data) {
			quietly(() => store.replaceData(next))
			return { data: next, problem: null }
		}
		// Edited since: keep those edits (and their undo history) and bring only the finished pictures across.
		const carried = carryImages(data, next, current)
		if (carried !== current) quietly(() => store.houseKeep(carried))
		return { data: carried, problem: null }
	} catch (e) {
		return { data: local(), problem: e instanceof Error ? e.message : String(e) }
	}
}

const coverNote = (problem: string | null) => problem && m.account_picture_embedded({ problem })

/**
 * Store `data` whole if the cloud still holds `base`; `first` stores the account's first document.
 * Resolves to the copy that stood in the way, or to true. Changes made while it is on its way are
 * recorded on top of `data`.
 */
async function save(data: AppData, first: boolean): Promise<Remote | null | true> {
	const held = journal()
	restartJournal(data)
	const giveBack = () => {
		const now = journal()
		// Whatever was recorded meanwhile is in the document, and so goes up with it next time.
		if (now && held) journalAtom.set({ ...held, head: null })
	}
	try {
		const result = await wrap(
			server().save({
				text: JSON.stringify(forRemote(data)),
				updatedAt: data.updatedAt ?? null,
				base: base?.updatedAt ?? null,
				first,
				stream: held?.stream ?? null,
			}),
		)
		if (result.saved) return true
		giveBack()
		return readCopy(result.copy)
	} catch (e) {
		giveBack()
		throw e
	}
}

const tooLarge = (data: AppData) =>
	new TextEncoder().encode(JSON.stringify(forRemote(data))).length > MAX_SAVE_BYTES

/** Send the commands the server has not taken, a batch at a time. */
async function pushCommands(round: number): Promise<void> {
	const { stream, taken, pending } = journal()!
	const batch = pending.slice(0, MAX_BATCH)
	setJournal({ sent: Math.max(journal()!.sent, batch.length) })
	setSync({ status: 'syncing' })
	const result = await wrap(
		server().run({
			stream,
			from: taken + 1,
			commands: batch.map((command) => command.wire),
			base: base?.updatedAt ?? null,
		}),
	)
	if (journal()?.stream !== stream) return doPush(round + 1)
	const remote = readCopy(result.copy)
	if (result.status === 'done' && !result.copy) {
		// The server ran the same actions on the same copy, so its result is the one already here.
		const mine = settleCommands(result.taken)
		if (mine) setBase({ ...forRemote(mine), updatedAt: result.updatedAt ?? undefined })
		if (!hasLocalChanges()) {
			adopt(result.updatedAt ?? undefined)
			setJournal({ head: local() })
		}
	} else {
		// Commands that do not fit leave it to the merge: from here on nothing here has a command.
		if (result.status !== 'done') setJournal({ head: null })
		if (!remote) return doInsert(local())
		reconcile(remote)
	}
	if (!hasLocalChanges()) return settle()
	if (round >= MAX_ROUNDS) return failLater(m.account_device_kept_saving())
	return doPush(round + 1)
}

async function doPush(round = 0): Promise<void> {
	if (!userId) return
	clearTimeout(pushTimer)
	pushTimer = undefined
	// The first look at the cloud copy decides what happens. If that look failed, or its save did,
	// this retry takes it again.
	if (!looked) return firstLook(userId)
	if (base === null) return join(userId, await wrap(load()))
	if (!hasLocalChanges()) return settle()
	if (!hasUnrecorded()) return pushCommands(round)
	if (contentCount(local()) === 0 && contentCount(base) > 0) {
		return fail(m.account_not_replacing())
	}
	setSync({ status: 'syncing' })
	// The server stamps what it makes of commands by its own clock. A document that goes up over
	// such a copy needs a later stamp, or other devices take it for the one they have.
	const seen = base
	if (stamp(local()) <= stamp(seen))
		quietly(() => store.houseKeep({ ...local(), updatedAt: after(seen) }))
	const { data, problem } = await wrap(hosted(local()))
	// No retry: only a smaller planner gets through, and the next edit tries again.
	if (tooLarge(data)) return fail(m.account_too_large())
	const landed = await wrap(save(data, false))
	if (landed === true) {
		setBase(data)
		return settle(coverNote(problem))
	}
	if (!landed) return doInsert(data)
	// Another device wrote since this one last looked.
	reconcile(landed)
	if (!hasLocalChanges()) return settle(coverNote(problem))
	if (round >= MAX_ROUNDS) return failLater(m.account_device_kept_saving())
	return doPush(round + 1)
}

/** The first document on an account. If another device got there first, start from its copy. */
async function doInsert(mine: AppData): Promise<void> {
	if (!userId) return
	setSync({ status: 'syncing' })
	const { data, problem } = await wrap(hosted(mine))
	if (tooLarge(data)) return fail(m.account_too_large())
	const landed = await wrap(save(data, true))
	if (landed === true) {
		setBase(data)
		return settle(coverNote(problem))
	}
	if (landed) {
		reconcile(landed)
		if (hasLocalChanges()) return doPush()
	}
	settle()
}

/** The first cloud copy this device sees after signing in. */
async function join(uid: string, remote: Remote | null): Promise<void> {
	const mine = local()
	const joined = localStorage.getItem(joinedKey(uid)) === '1'
	setSync({ status: 'syncing', error: null })
	if (!remote) {
		// Nothing in the cloud yet: this device seeds it.
		await wrap(doInsert(mine))
	} else if (!joined || base === null) {
		// First sign-in on this device: the cloud copy is the truth, whatever this device's clock says.
		// What was here is kept as a backup, and only fills a cloud copy that is empty.
		const localHas = contentCount(mine) > 0
		if (joined && localHas) {
			// Synced here before, but the record of the last synced copy is gone: union the two.
			reconcile(remote)
			if (hasLocalChanges()) await wrap(doPush())
		} else {
			if (localHas) saveBackup(mine)
			const taken = contentCount(remote.doc) > 0 || !localHas
			restartJournal(taken && apply(remote.doc) ? local() : null)
			setBase(remote.doc)
			if (hasLocalChanges()) await wrap(doPush())
		}
	} else {
		reconcile(remote)
		if (hasLocalChanges()) await wrap(doPush())
	}
	localStorage.setItem(joinedKey(uid), '1')
	if (peek(syncAtom).status !== 'error') settle()
}

/** The first look at the cloud copy after the account arrived. */
async function firstLook(uid: string): Promise<void> {
	if (userId !== uid || looked) return
	const saved = await wrap(kvGet<unknown>(baseKey(uid)))
	if (userId !== uid) return
	base = isDoc(saved) ? saved : null
	// Edits from before the app was last closed have no commands.
	restartJournal(base && stamp(base) === stamp(local()) ? local() : null)
	const remote = await wrap(load())
	if (userId !== uid) return
	looked = true
	await wrap(join(uid, remote))
}

/** The server has a copy stamped `newest`: fetch it, unless it is the one this device made. */
async function catchUp(uid: string, newest: number): Promise<void> {
	if (userId !== uid || !looked || (base && stamp(base) === newest)) return
	const remote = await wrap(load())
	if (userId !== uid || !remote || (base && stamp(remote.doc) === stamp(base))) return
	reconcile(remote)
	if (hasLocalChanges()) await wrap(doPush())
	else settle()
}

function schedulePush() {
	clearTimeout(pushTimer)
	pushTimer = window.setTimeout(
		wrap(() => void run(() => doPush())),
		PUSH_DELAY,
	)
}

/* ---------- session ---------- */

function onAccount(account: { id: string; email: string } | null) {
	const uid = account?.id ?? null
	if (uid === userId) {
		if (uid) setSync({ email: account?.email ?? null })
		return
	}
	clearTimeout(pushTimer)
	pushTimer = undefined
	clearTimeout(retryTimer)
	retryTimer = undefined
	userId = uid
	base = null
	looked = false
	journalAtom.set(null)
	if (!uid) {
		setSync({ status: 'signed-out', email: null, error: null, syncedAt: null, pending: false })
		return
	}
	setSync({ status: 'syncing', email: account?.email ?? null, error: null })
	void run(() => firstLook(uid))
	// A link tapped on a phone lands in the browser, not the Home Screen app: offer to carry the sign-in over.
	if (openedFromSignInLink && !isStandalone() && onTouchScreen()) setSync({ handoff: true })
}

/** Forgets the session's state, so the next start begins from nothing. */
function reset() {
	clearTimeout(pushTimer)
	clearTimeout(retryTimer)
	pushTimer = retryTimer = undefined
	retryDelay = RETRY_MIN
	userId = null
	base = null
	looked = false
	journalAtom.set(null)
	applyingRemote = false
	queue = Promise.resolve()
	void db?.then((d) => d.close())
	db = null
}

/** Keeps the planner in sync while the app is mounted; returns the stop. */
export function startSync(): () => void {
	const b = peek(backendAtom)
	if (!b) return () => {}

	const unwatch = computed(
		() => ({ account: b.account(), newest: b.newest(), live: b.live() }),
		'sync.watch',
	).subscribe(({ account, newest, live }) => {
		if (peek(syncAtom).live !== live) setSync({ live })
		onAccount(account)
		if (account && newest !== null) void run(() => catchUp(account.id, newest))
	})

	const unhook = addChangeHook(dataAtom, () => {
		// The hook also runs for the throwaway context commands are replayed in.
		if (replicaAtom() || applyingRemote || !userId) return
		refreshPending()
		schedulePush()
	})

	// A first save that failed leaves no base, so there is something to send all the same.
	const unsent = () => hasLocalChanges() || !looked || base === null
	// Leaving the window with an edit waiting: push now rather than lose the moment.
	// Browser events arrive outside any Reatom frame: bind them to this one.
	const onHide = wrap(() => {
		if (!userId || !document.hidden) return
		if (pushTimer !== undefined || unsent()) void run(() => doPush())
	})
	const onOnline = wrap(() => {
		if (userId && unsent()) void run(() => doPush())
	})
	document.addEventListener('visibilitychange', onHide)
	window.addEventListener('online', onOnline)
	return () => {
		unwatch()
		unhook()
		document.removeEventListener('visibilitychange', onHide)
		window.removeEventListener('online', onOnline)
		reset()
	}
}

/** A full reconcile with the cloud copy right now: the button in the Sync panel. */
export function syncNow(): Promise<void> {
	return run(async () => {
		if (!userId) return
		// A first save that failed: this takes the first look again rather than reporting success.
		if (base === null) return await wrap(doPush())
		const remote = await wrap(load())
		if (remote) reconcile(remote)
		if (hasLocalChanges()) await wrap(doPush())
		else settle()
	})
}

/* ---------- sign-in ---------- */

/** Read once at startup: a sign-in link (`?email=…&code=…`) that opened this page. */
const launch = typeof window !== 'undefined' ? new URL(window.location.href) : null
const launchEmail = launch?.searchParams.get('email') ?? null
const launchCode = launch?.searchParams.get('code') ?? null

/** True when this page was opened from the sign-in email's link. */
export const openedFromSignInLink = !!(launchEmail && launchCode)

/** What went wrong with the link that opened this page, if anything; set once the link was tried. */
export const signInLinkError = atom<string | null>(null, 'signInLinkError')

/**
 * Resolves once the stored session has been checked, so `account()` says who is signed in, or
 * after a few seconds without an answer (offline); the link then asks as it would signed out.
 */
const sessionChecked = (backend: Backend) =>
	new Promise<void>((resolve) => {
		let stop = () => {}
		const finish = () => {
			clearTimeout(timer)
			resolve()
			queueMicrotask(() => stop())
		}
		const timer = setTimeout(finish, SESSION_CHECK_MS)
		stop = computed(() => backend.checking(), 'sync.sessionChecked').subscribe((checking) => {
			if (!checking) finish()
		})
	})

/**
 * Signs in with the link that opened the page, if any, and takes its code out of the address.
 *
 * Anyone can send a link for their own account, so a link never silently swaps the account this
 * device is signed in to, or carries what is on this device into an account: unless this device is
 * already signed in as the link's address, it asks first, naming that address.
 */
export const completeSignInLink = action(async () => {
	if (!launch || !launchEmail || !launchCode) return
	launch.searchParams.delete('email')
	launch.searchParams.delete('code')
	history.replaceState(history.state, '', launch.pathname + launch.search + launch.hash)
	const backend = peek(backendAtom)
	if (!backend) return
	// The link carries a code for its own address and nothing else: anything the paste box also
	// takes (a whole link with another address, a handoff) would sign in as someone not named below.
	if (!/^\d{4,10}$/.test(launchCode)) {
		signInLinkError.set(m.account_link_not_code())
		return
	}
	await wrap(sessionChecked(backend))
	const current = peek(backend.account)
	if (current?.email.toLowerCase() === launchEmail.trim().toLowerCase()) return
	// Asked even on a device that looks empty: a session still being checked, or work that no count
	// sees, must not go into someone else's account unasked.
	const question = current
		? m.account_link_switch({ from: current.email, to: launchEmail })
		: m.account_link_confirm({ email: launchEmail })
	if (!confirm(question)) return
	try {
		await wrap(signInWithEmailToken(launchEmail, launchCode))
	} catch (e) {
		signInLinkError.set(e instanceof Error ? e.message : String(e))
	}
}, 'completeSignInLink')

/** Email a sign-in link and code; resolves once the email is on its way. */
export async function signIn(email: string): Promise<void> {
	await accounts().sendCode(email)
}

const accounts = () => {
	const backend = peek(backendAtom)
	if (!backend) throw new Error('Sync is not configured')
	return backend.accounts
}

/** What a signed-in browser tab hands to the installed app: a one-time token behind a marker the parser knows. */
const HANDOFF_PREFIX = 'bdc1:'

/**
 * What the user pasted or typed from the sign-in email: the link itself (its `code` query
 * parameter), the code, or the handoff a signed-in browser tab copied for the app. Null when it is
 * none of those.
 */
export function parseEmailToken(
	input: string,
): { code: string; email?: string } | { handoff: string } | null {
	const text = input.trim()
	if (!text) return null
	if (text.startsWith(HANDOFF_PREFIX)) {
		const handoff = text.slice(HANDOFF_PREFIX.length).trim()
		return handoff ? { handoff } : null
	}
	const link = /https?:\/\/\S+/.exec(text)?.[0]
	if (link) {
		let url: URL
		try {
			url = new URL(link)
		} catch {
			return null
		}
		const code = url.searchParams.get('code')
		if (!code) return null
		const email = url.searchParams.get('email')
		return email ? { code, email } : { code }
	}
	const code = text.replace(/[\s-]/g, '')
	return /^\d{4,10}$/.test(code) ? { code } : null
}

/**
 * Sign in with what the email carried, brought here by hand: the link (long-press it in Mail, Copy
 * Link, paste it) or the code. This is the way in when the link can't open inside the app, such as
 * the app on an iPhone's home screen, whose storage is separate from Safari's.
 */
export async function signInWithEmailToken(email: string, input: string): Promise<void> {
	const auth = accounts()
	const parsed = parseEmailToken(input)
	if (!parsed) throw new Error(m.account_token_unrecognized())
	if ('handoff' in parsed) {
		try {
			await auth.verifyHandoff(parsed.handoff)
		} catch (e) {
			throw new Error(
				m.account_handoff_failed({ error: e instanceof Error ? e.message : String(e) }),
				{ cause: e },
			)
		}
		return
	}
	try {
		await auth.verifyCode(parsed.email ?? email, parsed.code)
	} catch (e) {
		throw new Error(m.account_code_failed(), { cause: e })
	}
}

/** The code a signed-in browser tab hands to the installed app, to paste under Sign in there. */
export async function handoffCode(): Promise<string | null> {
	const token = await peek(backendAtom)?.accounts.createHandoff()
	return token ? HANDOFF_PREFIX + token : null
}

/** The browser tab offers the handoff once; this takes the offer down. A signed-in tab can ask again from Sync. */
export const dismissHandoff = () => setSync({ handoff: false })

/** Offer the handoff again from a signed-in browser tab, for someone who installed the app after signing in here. */
export const offerHandoff = () => setSync({ handoff: true })

/** Sign out on this device; the local copy of the planner stays. */
export async function signOut(): Promise<void> {
	await peek(backendAtom)?.accounts.signOut()
}

/**
 * Lets this tab go of its sign-in without ending it anywhere else, once the handoff is copied: the
 * app holds the same session now, and signing out here would end it there too.
 */
export function releaseSession(): void {
	// Offline, the tab just stays signed in.
	void peek(backendAtom)
		?.accounts.forget()
		.catch(() => {})
}
