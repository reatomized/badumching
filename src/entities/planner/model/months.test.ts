import type { Block } from './types'

import { describe, expect, it } from 'vite-plus/test'

import {
	canHoldCalendar,
	holdsCalendar,
	monthGrid,
	monthItemCount,
	monthOf,
	shiftMonth,
} from './months'

const block = (type: Block['type'], children?: Block[]): Block => ({
	id: type,
	type,
	text: '',
	...(children ? { children } : {}),
})

describe('monthGrid', () => {
	it('runs Monday to Sunday from the week of the 1st to the week of the last day', () => {
		// October 2026 starts on a Thursday and ends on a Saturday: five rows, padded either side.
		const rows = monthGrid('2026-10')
		expect(rows).toHaveLength(5)
		expect(rows[0]).toEqual([
			'2026-09-28',
			'2026-09-29',
			'2026-09-30',
			'2026-10-01',
			'2026-10-02',
			'2026-10-03',
			'2026-10-04',
		])
		expect(rows[4]![0]).toBe('2026-10-26')
		expect(rows[4]![6]).toBe('2026-11-01')
	})

	it('needs no padding for a month that fills its weeks exactly', () => {
		// February 2027 starts on a Monday and has 28 days.
		const rows = monthGrid('2027-02')
		expect(rows).toHaveLength(4)
		expect(rows[0]![0]).toBe('2027-02-01')
		expect(rows[3]![6]).toBe('2027-02-28')
	})
})

describe('shiftMonth', () => {
	it('crosses year ends both ways', () => {
		expect(shiftMonth('2026-12', 1)).toBe('2027-01')
		expect(shiftMonth('2026-01', -1)).toBe('2025-12')
		expect(shiftMonth('2026-10', 0)).toBe('2026-10')
		expect(monthOf('2026-10-11')).toBe('2026-10')
	})
})

describe('pages and calendars', () => {
	it('finds a calendar block at any depth, and knows which pages can carry one', () => {
		expect(holdsCalendar([block('todo'), block('toggle', [block('calendar')])])).toBe(true)
		expect(holdsCalendar([block('todo'), block('rule')])).toBe(false)
		expect(canHoldCalendar({})).toBe(true)
		expect(canHoldCalendar({ kind: 'doc' })).toBe(true)
		expect(canHoldCalendar({ kind: 'social' })).toBe(false)
		expect(canHoldCalendar({ kind: 'board' })).toBe(false)
	})

	it('counts the dated items that fall in a month', () => {
		const schedule = {
			'2026-10-02': [block('todo')],
			'2026-10-20': [block('todo'), block('text')],
			'2026-11-01': [block('todo')],
		}
		expect(monthItemCount({ schedule }, '2026-10')).toBe(3)
		expect(monthItemCount({ schedule }, '2026-11')).toBe(1)
		expect(monthItemCount({}, '2026-10')).toBe(0)
	})
})
