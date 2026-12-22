import type { AppData, Block, DayKey } from '#entities/planner'
import type { Backend } from '#shared/api'

/**
 * Two devices against one fake server. Each device is a fresh copy of the store and sync modules
 * with its own backend; they share the server's row. The server answers with the functions the real
 * one runs (inbox.ts), in its own copy of the store, and tells every connected device of a new copy.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { takeCommands, takeSave } from '#entities/planner/model/inbox'

const H = vi.hoisted(() => {
	const mem = new Map<string, string>()
	const state = {
		current: '',
		row: null as { text: string; updatedAt: number | null } | null,
		streams: new Map<string, number>(),
		writes: 0,
		/** Commands and whole documents the server was sent. */
		commands: 0,
		documents: 0,
		/** The next answer is lost after the server did its work. */
		dropAnswer: false,
		offline: false,
		localStorage: {
			getItem: (k: string) => mem.get(k) ?? null,
			setItem: (k: string, v: string) => void mem.set(k, v),
			removeItem: (k: string) => void mem.delete(k),
			clear: () => mem.clear(),
		},
		/** Called after every successful save, to deliver the row to connected devices. */
		publish: () => {},
		backends: new Map<string, any>(),
	}
	return state
})

interface FakeBackend {
	name: string
	account: import('@reatom/core').Atom<{ id: string; email: string } | null>
	/** The newest copy this device was told of. */
	newest: import('@reatom/core').Atom<number | null>
	connected: boolean
}
const backends = H.backends as Map<string, FakeBackend>

vi.mock('#entities/planner/api/covers', () => ({
	isDataUrl: (s: unknown) => typeof s === 'string' && s.startsWith('data:'),
	hasHeavyImages: () => false,
	migrateCovers: async () => null,
	slimEmbedded: async () => null,
	carryImages: (_a: unknown, _b: unknown, c: unknown) => c,
	withoutEmbeddedImages: (d: unknown) => d,
}))

/** A backend of its own for the device being booted. */
const fakeBackend = async () => {
	const { atom, computed } = await import('@reatom/core')
	const name = H.current
	const fake: FakeBackend = {
		name,
		account: atom<{ id: string; email: string } | null>(null, `${name}.account`),
		newest: atom<number | null>(null, `${name}.newest`),
		connected: true,
	}
	H.backends.set(name, fake)
	const answer = async <T>(work: () => T): Promise<T> => {
		await Promise.resolve()
		if (H.offline) throw new Error('Failed to fetch')
		const result = work()
		if (H.dropAnswer) {
			H.dropAnswer = false
			throw new Error('Failed to fetch')
		}
		return result
	}
	const land = (row: typeof H.row) => {
		if (!row) return
		H.row = row
		H.writes++
		H.publish()
	}
	const known = (stream: string | null) => H.streams.get(stream ?? '') ?? null
	const backend: Partial<Backend> = {
		account: fake.account,
		newest: computed(() => fake.newest(), `${name}.told`),
		live: computed(() => true, `${name}.live`),
		checking: computed(() => false, `${name}.checking`),
		load: (stream) => answer(() => H.row && { ...H.row, taken: known(stream) ?? 0 }),
		save: (request) =>
			answer(() => {
				H.documents++
				const { stored, result } = takeSave(H.row, known(request.stream), request)
				land(stored)
				return result
			}),
		run: (request) =>
			answer(() => {
				H.commands += request.commands.length
				const { stored, taken, result } = takeCommands(H.row, known(request.stream), request)
				if (taken !== null) H.streams.set(request.stream, taken)
				land(stored)
				return result
			}),
	}
	return backend
}

type StoreModule = typeof import('#entities/planner')
type SyncModule = typeof import('./sync')
interface Device {
	name: string
	backend: FakeBackend
	store: StoreModule
	sync: SyncModule
}

const UID = 'u1'
const winListeners = new Map<string, Array<() => void>>()
const docListeners = new Map<string, Array<() => void>>()
const listen = (map: Map<string, Array<() => void>>) => (type: string, cb: () => void) => {
	map.set(type, [...(map.get(type) ?? []), cb])
}
const fire = (map: Map<string, Array<() => void>>, type: string) =>
	map.get(type)?.forEach((cb) => cb())
const fakeDocument = { hidden: false, addEventListener: listen(docListeners) }
const fakeWindow = {
	setTimeout: (fn: () => void, ms?: number) => globalThis.setTimeout(fn, ms),
	clearTimeout: (...a: Parameters<typeof clearTimeout>) => globalThis.clearTimeout(...a),
	setInterval: (fn: () => void, ms?: number) => globalThis.setInterval(fn, ms),
	clearInterval: (...a: Parameters<typeof clearInterval>) => globalThis.clearInterval(...a),
	addEventListener: listen(winListeners),
	location: { href: 'http://localhost/' },
}
const fakeNavigator = { onLine: true }

const todo = (id: string, text: string): Block => ({ id, type: 'todo', text, done: false })

/** Tell every connected device which copy the server holds. */
const deliver = () => {
	for (const b of backends.values()) if (b.connected) b.newest.set(H.row?.updatedAt ?? null)
}

async function boot(name: string, initial?: (d: AppData) => AppData): Promise<Device> {
	H.current = name
	vi.resetModules()
	const { backendAtom } = await import('#shared/api')
	backendAtom.set((await fakeBackend()) as never)
	const store: StoreModule = await import('#entities/planner')
	if (initial) store.store.replaceData(initial(store.defaultData()))
	const sync: SyncModule = await import('./sync')
	sync.startSync()
	const backend = backends.get(name)!
	backend.newest.set(H.row?.updatedAt ?? null)
	return { name, backend, store, sync }
}

/** Let timers, pushes (800 ms) and fake network round-trips run. */
const settle = (ms = 2000) => vi.advanceTimersByTimeAsync(ms)

async function signIn(d: Device) {
	d.backend.account.set({ id: UID, email: 'me@example.com' })
	await settle()
}

const local = (d: Device) => d.store.dataAtom()
const cloud = (): AppData => JSON.parse(H.row!.text) as AppData
const dayIds = (doc: AppData, day: DayKey) => doc.week.days[day].map((b) => b.id)
const status = (d: Device) => d.sync.syncAtom()

/** A change with no command (as undo and hosted pictures are): it goes up as a whole document. */
async function edit(d: Device, fn: (doc: AppData) => AppData) {
	d.store.store.houseKeep({ ...fn(local(d)), updatedAt: Date.now() })
	await settle()
}
const withBlock = (day: DayKey, b: Block) => (doc: AppData) => ({
	...doc,
	week: { ...doc.week, days: { ...doc.week.days, [day]: [...doc.week.days[day], b] } },
})

beforeEach(() => {
	vi.useFakeTimers()
	H.row = null
	H.streams.clear()
	H.writes = H.commands = H.documents = 0
	H.offline = H.dropAnswer = false
	H.localStorage.clear()
	H.publish = deliver
	backends.clear()
	vi.stubGlobal('window', fakeWindow)
	vi.stubGlobal('document', fakeDocument)
	vi.stubGlobal('navigator', fakeNavigator)
	vi.stubGlobal('localStorage', H.localStorage)
	vi.stubGlobal('history', { state: null, replaceState: () => {} })
	fakeDocument.hidden = false
	fakeNavigator.onLine = true
	winListeners.clear()
	docListeners.clear()
})

afterEach(() => {
	vi.useRealTimers()
	vi.unstubAllGlobals()
})

describe('sync between two devices', () => {
	it('seeds the cloud from the first device and hands it to a fresh second device', async () => {
		const A = await boot('A', withBlock('mon', todo('a1', 'From A')))
		await signIn(A)
		expect(dayIds(cloud(), 'mon')).toEqual(['a1'])
		expect(status(A).status).toBe('synced')
		expect(status(A).pending).toBe(false)

		const B = await boot('B')
		await signIn(B)
		expect(dayIds(local(B), 'mon')).toEqual(['a1'])
		expect(status(B).status).toBe('synced')
	})

	it('carries an edit to the other device live, and the echo does not push again', async () => {
		const A = await boot('A', withBlock('mon', todo('a1', 'From A')))
		await signIn(A)
		const B = await boot('B')
		await signIn(B)
		const writes = H.writes

		await edit(B, withBlock('tue', todo('b1', 'From B')))
		expect(dayIds(cloud(), 'tue')).toEqual(['b1'])
		expect(dayIds(local(A), 'tue')).toEqual(['b1'])
		expect(H.writes).toBe(writes + 1)
		expect(status(A).pending).toBe(false)
		expect(status(B).pending).toBe(false)
	})

	it('merges instead of overwriting when a device that missed updates makes an edit', async () => {
		const A = await boot('A', withBlock('mon', todo('a1', 'From A')))
		await signIn(A)
		const B = await boot('B')
		await signIn(B)

		// A stops hearing anything (asleep laptop, dropped socket). B keeps working.
		A.backend.connected = false
		await edit(B, withBlock('tue', todo('b1', 'From B')))
		expect(dayIds(cloud(), 'tue')).toEqual(['b1'])
		expect(dayIds(local(A), 'tue')).toEqual([])

		// Stale A makes its own edit: its save is refused with the copy that is there, and A merges.
		await edit(A, withBlock('wed', todo('a2', 'Later from A')))
		expect(dayIds(cloud(), 'tue')).toEqual(['b1'])
		expect(dayIds(cloud(), 'wed')).toEqual(['a2'])
		expect(dayIds(local(A), 'tue')).toEqual(['b1'])
		expect(dayIds(local(B), 'wed')).toEqual(['a2'])
		expect(status(A).pending).toBe(false)
	})

	it('keeps offline edits and sends them, merged, once the connection is back', async () => {
		const A = await boot('A', withBlock('mon', todo('a1', 'From A')))
		await signIn(A)
		const B = await boot('B')
		await signIn(B)

		H.offline = true
		fakeNavigator.onLine = false
		A.backend.connected = false
		await edit(A, withBlock('fri', todo('a2', 'Written offline')))
		expect(status(A).status).toBe('error')
		expect(status(A).error).toMatch(/Offline/)
		expect(status(A).pending).toBe(true)
		expect(dayIds(cloud(), 'fri')).toEqual([])

		// Meanwhile B (on a network that works) adds something too.
		H.offline = false
		await edit(B, withBlock('fri', todo('b1', 'From B while A was offline')))
		// A reconnects: the live query brings the cloud copy, and the browser says it is online.
		fakeNavigator.onLine = true
		A.backend.connected = true
		A.backend.newest.set(H.row!.updatedAt)
		fire(winListeners, 'online')
		await settle(10_000)
		expect(dayIds(cloud(), 'fri').sort()).toEqual(['a2', 'b1'])
		expect(dayIds(local(A), 'fri').sort()).toEqual(['a2', 'b1'])
		expect(status(A).status).toBe('synced')
		expect(status(A).pending).toBe(false)
	})

	it('never lets an emptied planner replace a cloud copy with work in it', async () => {
		const A = await boot('A', withBlock('mon', todo('a1', 'From A')))
		await signIn(A)
		await edit(A, (doc) => ({
			...doc,
			week: { ...doc.week, days: { ...doc.week.days, mon: [] } },
			lists: [],
		}))
		expect(status(A).status).toBe('error')
		expect(status(A).error).toMatch(/empty/)
		expect(dayIds(cloud(), 'mon')).toEqual(['a1'])
	})

	it('takes the cloud copy on a device signing in for the first time, keeping what was there as a backup', async () => {
		const A = await boot('A', withBlock('mon', todo('a1', 'From A')))
		await signIn(A)
		// The devices share one fake localStorage; B is a device that never signed in.
		H.localStorage.removeItem(`badumching:synced:${UID}`)
		const B = await boot('B', withBlock('tue', todo('b0', 'Only on B')))
		await signIn(B)
		expect(dayIds(local(B), 'mon')).toEqual(['a1'])
		expect(dayIds(local(B), 'tue')).toEqual([])
		const backups = B.sync.listBackups()
		expect(backups).toHaveLength(1)
		expect(dayIds(backups[0]!.data, 'tue')).toEqual(['b0'])
	})

	it('unions a device that synced before but lost its record of the last synced copy', async () => {
		const A = await boot('A', withBlock('mon', todo('a1', 'From A')))
		await signIn(A)
		await edit(A, withBlock('tue', todo('a2', 'Also from A')))

		// C synced with this account before (marker set) but has no base, and drifted: it has c1 and lacks a2.
		H.localStorage.setItem(`badumching:synced:${UID}`, '1')
		const C = await boot('C', (d) => ({
			...withBlock('wed', todo('c1', 'From C'))(withBlock('mon', todo('a1', 'From A'))(d)),
			updatedAt: Date.now() - 100_000,
		}))
		await signIn(C)
		expect(dayIds(local(C), 'tue')).toEqual(['a2'])
		expect(dayIds(local(C), 'wed')).toEqual(['c1'])
		expect(dayIds(cloud(), 'wed')).toEqual(['c1'])
		expect(dayIds(cloud(), 'tue')).toEqual(['a2'])
		expect(status(C).pending).toBe(false)
	})

	it('pushes a waiting edit at once when the window is hidden', async () => {
		const A = await boot('A', withBlock('mon', todo('a1', 'From A')))
		await signIn(A)
		// An edit still inside the 800 ms window when A is hidden goes up at once.
		A.store.store.houseKeep({
			...withBlock('mon', todo('a2', 'Quick'))(local(A)),
			updatedAt: Date.now(),
		})
		fakeDocument.hidden = true
		fire(docListeners, 'visibilitychange')
		await settle(100)
		expect(dayIds(cloud(), 'mon')).toEqual(['a1', 'a2'])
	})

	it('stops syncing on sign-out and keeps the planner on the device', async () => {
		const A = await boot('A', withBlock('mon', todo('a1', 'From A')))
		await signIn(A)
		A.backend.account.set(null)
		await settle()
		expect(status(A).status).toBe('signed-out')
		const writes = H.writes
		await edit(A, withBlock('tue', todo('a2', 'Signed out')))
		expect(H.writes).toBe(writes)
		expect(dayIds(local(A), 'tue')).toEqual(['a2'])
	})
})

describe('sync failures', () => {
	it('retries a first save that failed instead of stalling', async () => {
		H.offline = true
		const A = await boot('A', withBlock('mon', todo('a1', 'From A')))
		await signIn(A)
		expect(status(A).status).toBe('error')
		expect(H.row).toBeNull()

		H.offline = false
		await settle(10_000)
		expect(dayIds(cloud(), 'mon')).toEqual(['a1'])
		expect(status(A).status).toBe('synced')
	})

	it('uploads on Sync now after a failed first save instead of reporting success', async () => {
		H.offline = true
		const A = await boot('A', withBlock('mon', todo('a1', 'From A')))
		await signIn(A)
		H.offline = false
		await A.sync.syncNow()
		expect(dayIds(cloud(), 'mon')).toEqual(['a1'])
		expect(status(A).status).toBe('synced')
	})

	it('sends a planner of any size the server keeps', async () => {
		const long = 'x'.repeat(700_000)
		const A = await boot('A', withBlock('mon', todo('a1', long)))
		await signIn(A)
		expect(cloud().week.days.mon[0]!.text).toBe(long)
		expect(status(A).status).toBe('synced')
	})

	it('refuses a planner too big for the cloud, says so, and does not keep retrying', async () => {
		const huge = 'x'.repeat(8_100_000)
		const A = await boot('A', withBlock('mon', todo('a1', huge)))
		await signIn(A)
		expect(status(A).status).toBe('error')
		expect(status(A).error).toMatch(/too big/)
		await settle(120_000)
		expect(H.writes).toBe(0)
	})

	it('sends an edit stamped in the same millisecond as the last synced one', async () => {
		const A = await boot('A', withBlock('mon', todo('a1', 'From A')))
		await signIn(A)
		const loc = { kind: 'day', day: 'mon' } as const
		A.store.store.updateBlock(loc, 'a1', { text: 'One' })
		const first = local(A).updatedAt!
		await settle()
		expect(cloud().week.days.mon[0]!.text).toBe('One')
		// The clock reads the same again (two edits within a millisecond, or a clock stepped back).
		vi.setSystemTime(first)
		A.store.store.updateBlock(loc, 'a1', { text: 'Two' })
		await settle()
		expect(cloud().week.days.mon[0]!.text).toBe('Two')
		expect(status(A).pending).toBe(false)
	})
})

describe('commands', () => {
	const mon = { kind: 'day', day: 'mon' } as const
	const tue = { kind: 'day', day: 'tue' } as const
	const texts = (doc: AppData, day: DayKey) => doc.week.days[day].map((b) => b.text)

	async function pair() {
		const A = await boot('A', withBlock('mon', todo('a1', 'One')))
		await signIn(A)
		const B = await boot('B')
		await signIn(B)
		H.documents = H.commands = 0
		return { A, B }
	}
	/** Both devices and the server say the same, and nobody has anything left to send. */
	const agree = (...devices: Device[]) => {
		const { updatedAt: _u, ...said } = cloud()
		void _u
		for (const d of devices) {
			expect(JSON.parse(JSON.stringify(local(d)))).toMatchObject(said)
			expect(status(d)).toMatchObject({ status: 'synced', pending: false, error: null })
		}
	}

	it('sends an edit as a command, never the document, and keeps undo', async () => {
		const { A, B } = await pair()
		A.store.store.addBlock(mon, 'Two')
		expect(texts(local(A), 'mon')).toEqual(['One', 'Two'])
		await settle()
		expect(texts(local(B), 'mon')).toEqual(['One', 'Two'])
		expect(H).toMatchObject({ commands: 1, documents: 0 })
		// The id was made here and is the same on the server.
		expect(dayIds(cloud(), 'mon')).toEqual(dayIds(local(A), 'mon'))
		expect(A.store.store.historyLength()).toBeGreaterThan(0)
		agree(A, B)
	})

	it('folds typing into one command', async () => {
		const { A } = await pair()
		for (const text of ['O', 'On', 'Once']) A.store.store.updateBlock(mon, 'a1', { text })
		await settle()
		expect(texts(cloud(), 'mon')).toEqual(['Once'])
		expect(H).toMatchObject({ commands: 1, documents: 0 })
	})

	it('runs its unsent commands on top of what another device saved', async () => {
		const { A, B } = await pair()
		A.store.store.addBlock(tue, 'From A')
		B.store.store.addBlock(tue, 'From B')
		B.store.store.updateBlock(mon, 'a1', { done: true })
		await settle()
		expect(texts(cloud(), 'tue').sort()).toEqual(['From A', 'From B'])
		expect(cloud().week.days.mon[0]!.done).toBe(true)
		expect(H.documents).toBe(0)
		agree(A, B)
	})

	it('runs a command once when its answer is lost', async () => {
		const { A, B } = await pair()
		A.backend.connected = false
		H.dropAnswer = true
		A.store.store.addBlock(mon, 'Two')
		await settle(900)
		expect(status(A).status).toBe('error')
		A.store.store.addBlock(mon, 'Three')
		await settle(10_000)
		expect(texts(cloud(), 'mon')).toEqual(['One', 'Two', 'Three'])
		expect(H.documents).toBe(0)
		agree(A, B)
	})

	it('keeps an edit to something another device deleted, through the merge', async () => {
		const { A, B } = await pair()
		A.backend.connected = false
		B.store.store.deleteBlock(mon, 'a1')
		await settle()
		expect(texts(cloud(), 'mon')).toEqual([])
		A.store.store.updateBlock(mon, 'a1', { text: 'Still needed' })
		await settle()
		expect(texts(cloud(), 'mon')).toEqual(['Still needed'])
		expect(H.documents).toBe(1)
		agree(A, B)
	})

	it('does not lose a to-do moved to a page another device deleted', async () => {
		const { A, B } = await pair()
		const listId = local(A).lists[0]!.id
		A.backend.connected = false
		B.store.store.deleteList(listId)
		await settle()
		// Run as is on the server's copy, the move would take the to-do off Monday and put it nowhere.
		A.store.store.moveMany([{ id: 'a1', loc: mon }], { kind: 'list', listId })
		await settle()
		expect(cloud().lists.some((l) => l.id === listId)).toBe(false)
		expect(texts(cloud(), 'mon')).toEqual(['One'])
		agree(A, B)
	})

	it('undoes a command the server already took', async () => {
		const { A, B } = await pair()
		A.store.store.addBlock(mon, 'Two')
		await settle()
		A.store.store.undo()
		await settle()
		expect(texts(cloud(), 'mon')).toEqual(['One'])
		expect(H).toMatchObject({ commands: 1, documents: 1 })
		// Back on commands after the document went up.
		A.store.store.addBlock(mon, 'Again')
		await settle()
		expect(H).toMatchObject({ commands: 2, documents: 1 })
		agree(A, B)
	})

	it('keeps an undo made while the command it undoes is on its way', async () => {
		const { A, B } = await pair()
		A.store.store.addBlock(mon, 'Two')
		H.publish = () => {
			// The server has just taken the command; its answer is not here yet.
			H.publish = deliver
			A.store.store.undo()
			deliver()
		}
		await settle(4000)
		expect(texts(cloud(), 'mon')).toEqual(['One'])
		agree(A, B)
	})

	it('empties the planner when each item was deleted by hand', async () => {
		const { A, B } = await pair()
		for (const { id } of local(A).lists) A.store.store.deleteList(id)
		A.store.store.deleteBlock(mon, 'a1')
		await settle()
		expect(cloud().lists).toEqual([])
		expect(texts(cloud(), 'mon')).toEqual([])
		agree(A, B)
	})
})

describe('contentCount', () => {
	it('counts board cards, Gantt tasks and dated posts as work', async () => {
		const { contentCount } = await import('./sync')
		const { defaultData } = await import('#entities/planner')
		const empty = defaultData()
		const page = (extra: object) => ({
			...empty,
			lists: [{ id: 'p', name: 'P', items: [], ...extra }],
		})
		expect(contentCount({ ...empty, lists: [] })).toBe(0)
		expect(
			contentCount(page({ columns: [{ id: 'c', name: 'C', blocks: [todo('k', 'Card')] }] })),
		).toBe(1)
		expect(
			contentCount(
				page({ tasks: [{ id: 't', text: 'Task', start: '2026-01-01', end: '2026-01-02' }] }),
			),
		).toBe(1)
		expect(contentCount(page({ schedule: { '2026-01-01': [todo('s', 'Post')] } }))).toBe(1)
	})
})

describe('parseEmailToken', () => {
	it('reads the code and address out of a pasted sign-in link', async () => {
		const { parseEmailToken } = await boot('P').then((d) => d.sync)
		expect(parseEmailToken('https://app.example/?email=me%40example.com&code=123456')).toEqual({
			code: '123456',
			email: 'me@example.com',
		})
		expect(parseEmailToken('Open: https://app.example/?code=654321 thanks')).toEqual({
			code: '654321',
		})
	})

	it('accepts a code with spaces or dashes, and the handoff a browser tab copied for the app', async () => {
		const { parseEmailToken } = (await boot('P')).sync
		expect(parseEmailToken(' 123 456 ')).toEqual({ code: '123456' })
		expect(parseEmailToken('123-456')).toEqual({ code: '123456' })
		expect(parseEmailToken('bdc1:abcDEF123')).toEqual({ handoff: 'abcDEF123' })
	})

	it('rejects links without a code and text that is neither', async () => {
		const { parseEmailToken } = (await boot('P')).sync
		expect(parseEmailToken('https://app.example/?email=x')).toBeNull()
		expect(parseEmailToken('hello')).toBeNull()
		expect(parseEmailToken('bdc1:')).toBeNull()
	})
})
