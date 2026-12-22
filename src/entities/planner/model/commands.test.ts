import type { AppData, Block } from './types'

import { context } from '@reatom/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { overwriteGetLocale } from '#paraglide/runtime.js'

import { hasUnrecorded, journalAtom, restartJournal, runCommands } from './commands'
import { dataAtom, defaultData, patchEach, store, type Loc } from './store'

const mon: Loc = { kind: 'day', day: 'mon' }
const tue: Loc = { kind: 'day', day: 'tue' }
const todo = (id: string, text: string): Block => ({ id, type: 'todo', text, done: false })

/** A planner with something in every kind of container. */
function planner(): AppData {
	const doc = defaultData()
	const page = doc.lists[0]!
	return {
		...doc,
		// A fixed Monday, so the week can be closed on the weekend after it.
		week: {
			...doc.week,
			start: '2026-12-14',
			days: { ...doc.week.days, mon: [todo('a', 'A'), todo('b', 'B'), todo('c', 'C')] },
		},
		lists: [
			{ ...page, items: [todo('p', 'P'), { ...todo('q', 'Q'), type: 'toggle' }] },
			...doc.lists.slice(1),
		],
	}
}

const json = (doc: AppData) => {
	const { updatedAt: _u, ...rest } = doc
	void _u
	return JSON.parse(JSON.stringify(rest)) as unknown
}
const wires = () => journalAtom()!.pending.map((command) => command.wire)

const frame = context.start()
const here = <T>(fn: () => T): T => frame.run(fn)

beforeEach(() => {
	vi.useFakeTimers()
	vi.setSystemTime(new Date(2026, 11, 19, 23, 30))
	vi.stubGlobal('localStorage', { setItem: () => {}, getItem: () => null, removeItem: () => {} })
	overwriteGetLocale(() => 'en')
	here(() => {
		dataAtom.set(planner())
		journalAtom.set(null)
		restartJournal(dataAtom())
	})
})
afterEach(() => {
	vi.useRealTimers()
	vi.unstubAllGlobals()
})

/** Every shared action, called once in a way that changes the planner. */
const CALLS: Record<string, () => unknown> = {
	addBlock: () => store.addBlock(mon, 'New', 'todo', undefined, { minutes: 5 }),
	insertAfter: () => store.insertAfter(mon, 'a', 'todo'),
	insertBlocks: () => store.insertBlocks(mon, 1, [todo('n', 'N')]),
	spliceAfter: () => store.spliceAfter(mon, 'a', { text: 'A1' }, [todo('n', 'A2')]),
	mergeBlocks: () => store.mergeBlocks(mon, 'b'),
	updateBlock: () => store.updateBlock(mon, 'a', { minutes: 30, goalId: undefined }),
	convertBlock: () => store.convertBlock(mon, 'a', 'bullet'),
	convertMany: () => store.convertMany([{ id: 'a', loc: mon }], 'h1'),
	setDoneMany: () => store.setDoneMany([{ id: 'a', loc: mon }], true),
	deleteMany: () => store.deleteMany([{ id: 'a', loc: mon }]),
	moveMany: () => {
		const refs = [{ id: 'a', loc: mon }]
		store.moveMany(
			refs,
			tue,
			0,
			undefined,
			patchEach(dataAtom(), refs, (b) => ({ text: `${b.text}!` })),
		)
	},
	setFieldsMany: () => store.setFieldsMany([{ id: 'a', loc: mon }], { f: '1' }),
	shiftBlock: () => store.shiftBlock(mon, 'a', 1),
	deleteBlock: () => store.deleteBlock(mon, 'a'),
	setRepeat: () => store.setRepeat(mon, 'a', 'weekdays'),
	addRoutine: () => store.addRoutine('Stretch', { days: ['mon', 'fri'] }),
	moveBlock: () => store.moveBlock(mon, 'a', tue),
	indentBlock: () => store.indentBlock(mon, 'b'),
	indentMany: () => store.indentMany([{ id: 'b', loc: mon }]),
	addList: () => store.addList('Launch', 'board'),
	addSocialList: () => store.addList('Posts', 'social'),
	addGanttList: () => store.addList('Plan', 'gantt'),
	renameList: () => store.renameList(store.data.lists[0]!.id, 'Renamed'),
	deleteList: () => store.deleteList(store.data.lists[0]!.id),
	addFolder: () => store.addFolder('Folder'),
	setPageCover: () => store.setPageCover(store.data.lists[0]!.id, '/covers/week.jpg'),
	addJournalEntry: () => store.addJournalEntry(store.data.lists[2]!.id),
	addColumn: () => store.addColumn(store.data.lists[1]!.id, 'Review'),
	addCardField: () => store.addCardField(store.data.lists[1]!.id, 'date'),
	addBoardTag: () => store.addBoardTag(store.data.lists[1]!.id, 'Urgent'),
	addTask: () => store.addTask(store.data.lists[3]!.id),
	setTheme: () => store.setTheme('dark'),
	setIntention: () => store.setIntention('Ship it'),
	setDayHours: () => store.setDayHours(6),
	startNextWeek: () => store.startNextWeek(),
}

describe('runCommands', () => {
	it.each(Object.keys(CALLS))('%s gives the same planner on the server', (name) => {
		vi.stubGlobal('document', {
			implementation: {
				createHTMLDocument: () => ({
					createElement: () => ({ innerHTML: '', textContent: 'A' }),
				}),
			},
		})
		const before = here(() => json(dataAtom()))
		here(CALLS[name]!)
		// The server: another day in its zone's terms, no page, other ids and another language.
		vi.unstubAllGlobals()
		vi.setSystemTime(new Date(2026, 11, 24, 12))
		overwriteGetLocale(() => 'ru')
		const sent = here(wires)
		expect(sent).toHaveLength(1)
		const { docs, problem } = runCommands(before as AppData, sent)
		expect(problem).toBeNull()
		expect(json(docs[0]!)).toEqual(here(() => json(dataAtom())))
		expect(json(docs[0]!)).not.toEqual(before)
	})

	it("dates things by the device's day, not the server's", async () => {
		const { parse, stringify } = await import('devalue')
		here(CALLS['addTask']!)
		const wire = parse(here(wires)[0]!) as { call: { at: number; offset: number } }
		// Half past midnight on the 20th in Auckland is still the 19th in UTC.
		wire.call.at = Date.UTC(2026, 11, 19, 11, 30)
		wire.call.offset = -13 * 60
		const start = here(() => ({
			...dataAtom(),
			lists: dataAtom().lists.map((l) => (l.kind === 'gantt' ? { ...l, tasks: [] } : l)),
		}))
		const task = runCommands(start, [stringify(wire)]).docs[0]!.lists.find(
			(l) => l.kind === 'gantt',
		)!.tasks![0]!
		expect([task.start, task.end]).toEqual(['2026-12-20', '2026-12-27'])
	})

	it('touches neither the planner on screen nor its storage', () => {
		const setItem = vi.fn()
		vi.stubGlobal('localStorage', { setItem })
		here(() => {
			store.addBlock(mon, 'New')
			const shown = dataAtom()
			vi.runAllTicks()
			setItem.mockClear()
			runCommands(planner(), wires())
			vi.runAllTicks()
			expect(dataAtom()).toBe(shown)
		})
		expect(setItem).not.toHaveBeenCalled()
	})

	it.each([
		['not a command', 'nonsense'],
		['an action that is not shared', { name: 'replaceData', args: [{}] }],
		['a name from the prototype', { name: 'constructor', args: [] }],
		['no arguments', { name: 'addBlock' }],
	])('refuses %s', async (_what, wire) => {
		const { stringify } = await import('devalue')
		const call = { id: 'x', at: 0, offset: 0, locale: 'en' }
		const text =
			typeof wire === 'string' ? wire : stringify({ call, added: [], removed: [], ...wire })
		const { docs, problem } = runCommands(planner(), [text])
		expect(docs).toEqual([])
		expect(problem).toBeTruthy()
	})

	it('does not add the same thing twice', () => {
		const start = planner()
		here(() => store.addBlock(mon, 'New'))
		const [wire] = here(wires)
		const { docs, problem } = runCommands(start, [wire!, wire!])
		expect(docs).toHaveLength(1)
		expect(problem).toMatch(/already here/)
	})
})

describe('the journal', () => {
	it('sees a change that no command made', () => {
		here(() => {
			store.addBlock(mon, 'New')
			expect(hasUnrecorded()).toBe(false)
			store.undo()
			expect(hasUnrecorded()).toBe(true)
			store.addBlock(mon, 'Later')
			expect(hasUnrecorded()).toBe(true)
			expect(wires()).toHaveLength(1)
		})
	})

	it.each([
		[
			'a picture',
			() =>
				store.insertBlocks(mon, 0, [
					{ id: 'i', type: 'image', text: '', src: 'data:image/png;base64,AA' },
				]),
		],
		['a change too big for a command', () => store.addBlock(mon, 'x'.repeat(100_000))],
		['a key that stays on this device', () => store.setAnthropicKey('sk-secret')],
	])('leaves %s to the whole document', (_what, change) => {
		here(() => {
			change()
			expect(wires()).toEqual([])
			expect(hasUnrecorded()).toBe(true)
		})
	})

	it('keeps nothing while signed out', () => {
		here(() => {
			journalAtom.set(null)
			store.addBlock(mon, 'New')
			expect(journalAtom()).toBeNull()
		})
	})
})
