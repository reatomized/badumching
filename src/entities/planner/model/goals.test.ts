import type { AppData, Block, DayKey, Week } from './types'

import { describe, expect, it, vi } from 'vite-plus/test'

// Block text is HTML and the real helper reads it through the DOM; here a tag-stripper does.
vi.mock('#shared/lib', () => {
	const plainText = (html: string) =>
		html
			.replace(/<[^>]+>/g, '')
			.replace(/\s+/g, ' ')
			.trim()
	return {
		plainText,
		textLength: (html: string) => plainText(html).length,
		isBlankHtml: (html: string) => plainText(html) === '',
		looksLikeUrl: () => false,
		normalizeUrl: (s: string) => s,
	}
})

import {
	describeBalance,
	goalBalance,
	goalStats,
	goals,
	goalsPages,
	isGoalsList,
	plannedLinks,
	readout,
	weekLinks,
} from './goals'

const todo = (id: string, text: string, extra: Partial<Block> = {}): Block => ({
	id,
	type: 'todo',
	text,
	done: false,
	...extra,
})
const goal = (id: string, text: string): Block => ({ id, type: 'goal', text })

const days = (over: Partial<Record<DayKey, Block[]>> = {}): Week['days'] => ({
	mon: [],
	tue: [],
	wed: [],
	thu: [],
	fri: [],
	weekend: [],
	notes: [],
	...over,
})

const week = (id: string, start: string, over: Partial<Record<DayKey, Block[]>> = {}): Week => ({
	id,
	start,
	days: days(over),
})

function data(): AppData {
	return {
		version: 1,
		week: week('w1', '2026-09-07', {
			mon: [
				todo('a', 'Screen candidates', { done: true, minutes: 90, goalId: 'hiring' }),
				todo('b', 'Debrief', { done: true, minutes: 60, goalId: 'hiring' }),
			],
			tue: [
				todo('c', 'Migrate covers', { done: true, minutes: 45, goalId: 'migration' }),
				todo('d', 'Write tests', { minutes: 120, goalId: 'migration' }),
			],
			wed: [todo('e', 'Expenses', { done: true, minutes: 30 })],
			notes: [todo('f', 'Intro chat', { goalId: 'mentoring' })],
		}),
		archive: [
			week('w0', '2026-08-31', { thu: [todo('g', '1:1', { done: true, goalId: 'mentoring' })] }),
		],
		lists: [
			{
				id: 'meta',
				name: 'IC Meta',
				kind: 'doc',
				items: [
					goal('hiring', 'Hiring'),
					goal('migration', 'The migration'),
					goal('mentoring', 'Mentoring'),
				],
			},
		],
		folders: [],
		routines: [],
		settings: { accent: 'iris', theme: 'system', goalsPageId: 'meta' },
	}
}

describe('goalBalance', () => {
	it('splits finished time by goal and leaves Notes out of what counts as planned', () => {
		const d = data()
		const b = goalBalance(goals(d), d.week, d.archive)
		const by = Object.fromEntries(b.goals.map((s) => [s.goal.id, s]))
		expect(by['hiring']!.doneMinutes).toBe(150)
		expect(by['hiring']!.doneCount).toBe(2)
		expect(by['migration']!.doneMinutes).toBe(45)
		expect(by['migration']!.openMinutes).toBe(120)
		// The mentoring item sits in Notes, so the goal is starving, and last week's 1:1 says when it was last touched.
		expect(by['mentoring']!.starving).toBe(true)
		expect(by['mentoring']!.lastTouched).toBe('2026-08-31')
		expect(b.unlinkedDoneMinutes).toBe(30)
		expect(b.totalDoneMinutes).toBe(225)
	})

	it('reads like the review sentence', () => {
		const d = data()
		const text = describeBalance(goalBalance(goals(d), d.week, d.archive))
		expect(text).toBe(
			'67% of your finished time went to Hiring (2h30, 2 done), The migration got 45m (1 done), and Mentoring got nothing. ' +
				"13% (30m, 1 done) wasn't on any goal. Nothing planned this week for Mentoring (last touched Aug 31).",
		)
	})

	it('falls back to counts when nothing was estimated, and says so when nothing was finished', () => {
		const d = data()
		for (const day of Object.keys(d.week.days) as DayKey[])
			for (const b of d.week.days[day]) delete b.minutes
		expect(describeBalance(goalBalance(goals(d), d.week, d.archive))).toMatch(
			/^Finished this week by count, since none of it had an estimate: Hiring 2, The migration 1, not on a goal 1\./,
		)
		for (const day of Object.keys(d.week.days) as DayKey[])
			for (const b of d.week.days[day]) b.done = false
		expect(describeBalance(goalBalance(goals(d), d.week, d.archive))).toMatch(
			/^Nothing was finished this week\./,
		)
	})
})

describe('weekLinks', () => {
	it('lists an item linked from any column of the week, Notes last', () => {
		const d = data()
		expect(weekLinks(d.week, 'mentoring').map((l) => [l.day, l.block.id])).toEqual([['notes', 'f']])
		expect(weekLinks(d.week, 'migration').map((l) => l.block.id)).toEqual(['c', 'd'])
		expect(plannedLinks(d.week, 'mentoring')).toEqual([])
	})

	it('counts a Notes item as open in the readout without counting its time', () => {
		const d = data()
		d.week.days.notes[0]!.minutes = 60
		const stats = goalStats(d.week, d.archive, 'mentoring')
		expect(stats).toMatchObject({ minutes: 0, open: 1, done: 0 })
		expect(stats.lastTouched).toBeUndefined()
		expect(readout(stats)).toBe('1 open')
		expect(readout(goalStats(d.week, d.archive, 'migration'))).toBe(
			'2h45 this week · 1 open · 1 done',
		)
	})
})

describe('several goals pages', () => {
	const withSecond = (): AppData => {
		const d = data()
		return {
			...d,
			lists: [
				...d.lists,
				{
					id: 'side',
					name: 'Side projects',
					kind: 'doc',
					goals: true,
					items: [goal('book', 'The book')],
				},
			],
		}
	}

	it("keeps the first page's goals when a second page is marked", () => {
		const d = withSecond()
		expect(goalsPages(d).map((l) => l.id)).toEqual(['meta', 'side'])
		expect(goals(d).map((g) => [g.id, g.pageId])).toEqual([
			['hiring', 'meta'],
			['migration', 'meta'],
			['mentoring', 'meta'],
			['book', 'side'],
		])
		expect(isGoalsList(d, 'meta')).toBe(true)
		expect(isGoalsList(d, 'side')).toBe(true)
	})

	it('returns the same array until one of the goals pages changes', () => {
		const d = withSecond()
		const first = goals(d)
		expect(goals({ ...d, settings: { ...d.settings, accent: 'moss' } })).toBe(first)
		const edited = {
			...d,
			lists: d.lists.map((l) =>
				l.id === 'side' ? { ...l, items: [...l.items, goal('garden', 'The garden')] } : l,
			),
		}
		expect(goals(edited)).not.toBe(first)
		expect(goals(edited).map((g) => g.id)).toContain('garden')
	})

	it("keeps a page's goals after it is unmarked, as long as a Goal block is still on it", () => {
		const d = withSecond()
		const off = {
			...d,
			lists: d.lists.map((l) => (l.id === 'side' ? { ...l, goals: undefined } : l)),
		}
		expect(goals(off).map((g) => g.id)).toEqual(['hiring', 'migration', 'mentoring', 'book'])
		expect(isGoalsList(off, 'side')).toBe(true)
		// With the last goal gone, the unmarked page is an ordinary one again.
		const empty = {
			...off,
			lists: off.lists.map((l) =>
				l.id === 'side' ? { ...l, items: [todo('x', 'Just a to-do')] } : l,
			),
		}
		expect(goals(empty).map((g) => g.id)).toEqual(['hiring', 'migration', 'mentoring'])
		expect(isGoalsList(empty, 'side')).toBe(false)
	})

	it('counts a page that was never marked once a Goal block sits on it, even nested', () => {
		const d = data()
		const toggle: Block = {
			id: 't',
			type: 'toggle',
			text: 'Later',
			children: [goal('garden', 'The garden')],
		}
		const lists = [
			...d.lists,
			{
				id: 'plain',
				name: 'Scratch',
				kind: 'doc' as const,
				items: [todo('y', 'Buy soil'), toggle],
			},
		]
		const withNested = { ...d, lists }
		expect(isGoalsList(withNested, 'plain')).toBe(true)
		expect(goals(withNested).map((g) => [g.id, g.pageId])).toContainEqual(['garden', 'plain'])
		expect(
			isGoalsList(
				{
					...d,
					lists: [
						...d.lists,
						{ id: 'bare', name: 'Bare', kind: 'doc' as const, items: [todo('z', 'Nothing here')] },
					],
				},
				'bare',
			),
		).toBe(false)
	})
})
