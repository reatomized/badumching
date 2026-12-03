import { describe, expect, it } from 'vite-plus/test'

import { celebrationFor } from './celebration'
import { emptyWeek } from './week'

function completed(count: number) {
	const week = emptyWeek('2026-09-21')
	week.days.mon = Array.from({ length: count }, (_, i) => ({
		id: String(i),
		type: 'todo' as const,
		text: 'Done',
		done: true,
	}))
	return week
}
describe('weekly celebrations', () => {
	it('requires strictly more than twenty completed tasks', () => {
		expect(celebrationFor(completed(20))).toBeNull()
		expect(celebrationFor(completed(21))?.done).toBe(21)
	})
	it('excludes calendar events and open tasks but counts nested completed tasks', () => {
		const week = completed(20)
		week.days.tue = [
			{ id: 'meeting', type: 'todo', text: 'Meeting', done: true, eventId: 'event' },
			{ id: 'open', type: 'todo', text: 'Open', done: false },
		]
		expect(celebrationFor(week)).toBeNull()
		week.days.notes = [
			{
				id: 'group',
				type: 'toggle',
				text: 'Group',
				children: [{ id: 'nested', type: 'todo', text: 'Done', done: true }],
			},
		]
		expect(celebrationFor(week)?.done).toBe(21)
	})
	it('does not celebrate an already reviewed week', () => {
		expect(celebrationFor({ ...completed(30), reviewed: true })).toBeNull()
	})
	it('is stable within a week and varies across adjacent weeks', () => {
		const week = completed(21)
		expect(celebrationFor(week)).toEqual(celebrationFor(week))
		expect(celebrationFor({ ...week, start: '2026-09-28' })?.theme).not.toBe(
			celebrationFor(week)?.theme,
		)
	})
})
