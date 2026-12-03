import type { AppData, Block, Week } from './types'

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

import { mineIdeas, minedSources, SOURCE_FIELD } from './mine'

const todo = (id: string, text: string, extra: Partial<Block> = {}): Block => ({
	id,
	type: 'todo',
	text,
	done: true,
	...extra,
})
const week = (start: string, days: Partial<Week['days']>): Week => ({
	id: 'w' + start,
	start,
	days: { mon: [], tue: [], wed: [], thu: [], fri: [], weekend: [], notes: [], ...days },
})

const TODAY = new Date(2026, 8, 26) // Saturday

/** This week from Sep 21, one archived week before it, a journal, a goals page and the social page. */
const data = (): AppData =>
	({
		version: 1,
		week: week('2026-09-21', {
			tue: [
				todo('merge', 'Ship the three-way merge', {
					minutes: 120,
					goalId: 'g-sync',
					children: [{ id: 'n1', type: 'text', text: 'The empty-push guard was the hard part' }],
				}),
				todo('open', 'Write the conflict tests', { done: false, goalId: 'g-sync' }),
			],
			wed: [
				todo('mom', 'Call mom'),
				todo('standup', 'Stand-up', { eventId: 'ev1' }),
				todo('inbox', 'Clear the inbox', { routineId: 'r1' }),
			],
			fri: [todo('guard', 'Add the first-sign-in guard', { goalId: 'g-sync', minutes: 45 })],
		}),
		archive: [
			week('2026-09-14', {
				mon: [todo('talk', 'Outline the second-audience talk', { minutes: 90 })],
			}),
			week('2026-09-07', { mon: [todo('old', 'Set up the sandbox origin')] }),
		],
		lists: [
			{
				id: 'j',
				name: 'Gratitude Journal',
				kind: 'journal',
				items: [],
				entries: [
					{
						id: 'e1',
						date: '2026-09-24',
						blocks: [
							{
								id: 'j1',
								type: 'bullet',
								text: 'Docs are the product: the ones that get read are the ones someone owns',
							},
							{ id: 'j2', type: 'bullet', text: 'Rain' },
						],
					},
					{
						id: 'e0',
						date: '2026-08-01',
						blocks: [
							{ id: 'j0', type: 'bullet', text: 'An old line from long before the window opened' },
						],
					},
				],
			},
			{
				id: 'goals',
				name: 'Goals',
				kind: 'doc',
				goals: true,
				items: [{ id: 'g-sync', type: 'goal', text: 'Ship sync' }],
			},
			{ id: 's', name: 'Social', kind: 'social', items: [], schedule: {} },
		],
		folders: [],
		routines: [],
		settings: { accent: '#5b5bd6', theme: 'system' },
	}) as unknown as AppData

describe('mining the week', () => {
	it('takes finished to-dos and leaves open ones, meetings and routines alone', () => {
		const ids = mineIdeas(data(), { today: TODAY }).map((c) => c.id)
		expect(ids).toContain('merge')
		expect(ids).toContain('guard')
		expect(ids).not.toContain('open')
		expect(ids).not.toContain('standup')
		expect(ids).not.toContain('inbox')
	})

	it('ranks a goal-linked, estimated, annotated to-do first and a terse chore below the rest of the week', () => {
		const list = mineIdeas(data(), { today: TODAY })
		const at = (id: string) => list.findIndex((c) => c.id === id)
		expect(list[0]!.id).toBe('merge')
		expect(list[0]!.lines).toEqual(['The empty-push guard was the hard part'])
		expect(list[0]!.source).toBe('Tuesday, done, 2h, goal Ship sync, 1 note, this week')
		expect(at('mom')).toBeGreaterThan(at('guard'))
		expect(at('mom')).toBeGreaterThan(at('talk'))
	})

	it('brings in journal lines inside the window, long enough to be about something', () => {
		const list = mineIdeas(data(), { today: TODAY })
		const journal = list.filter((c) => c.kind === 'journal')
		expect(journal.map((c) => c.id)).toEqual(['j1'])
		expect(journal[0]!.note).toBe('From your Gratitude Journal entry of Sep 24.')
	})

	it('turns a goal with two or more finished items into a candidate listing them', () => {
		const goal = mineIdeas(data(), { today: TODAY }).find((c) => c.kind === 'goal')
		expect(goal?.text).toBe('Ship sync')
		expect(goal?.lines).toEqual(['Ship the three-way merge', 'Add the first-sign-in guard'])
		expect(goal?.longForm).toBe(true)
	})

	it('looks back only as many weeks as asked', () => {
		const near = mineIdeas(data(), { today: TODAY, weeks: 1 }).map((c) => c.id)
		expect(near).toContain('talk')
		expect(near).not.toContain('old')
		expect(mineIdeas(data(), { today: TODAY, weeks: 2 }).map((c) => c.id)).toContain('old')
	})

	it('skips what the social page has already mined', () => {
		const d = data()
		const social = d.lists[2]!
		social.items.push({
			id: 'idea1',
			type: 'bullet',
			text: 'Shipping the merge',
			fields: { [SOURCE_FIELD]: 'merge' },
		})
		const used = minedSources(social)
		expect(used.has('merge')).toBe(true)
		expect(mineIdeas(d, { today: TODAY, used }).map((c) => c.id)).not.toContain('merge')
	})
})
