import type { Block } from '#entities/planner'

import { atom, computed } from '@reatom/core'

import {
	dataAtom,
	type Loc,
	parseISODate,
	toISODate,
	monthGrid,
	monthItemCount,
	monthLabel,
	monthOf,
	shiftMonth,
} from '#entities/planner'
import { m } from '#paraglide/messages.js'
import { getLocale } from '#paraglide/runtime.js'
import { keyed } from '#shared/ui'

// A calendar block's days hold blocks, and BlockItem renders calendar blocks.
// fallow-ignore-next-line circular-dependency
import { AddBlock, blockRows } from './BlockItem' // oxlint-disable-line import/no-cycle
import { DropLine, todoDrop } from './drop'

const NONE: Block[] = []
const todayISO = () => toISODate(new Date())

const IconChevron = ({ dir }: { dir: 'left' | 'right' }) => (
	<svg:svg
		viewBox="0 0 16 16"
		width="12"
		height="12"
		fill="none"
		stroke="currentColor"
		stroke-width="1.5"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<svg:path d={dir === 'left' ? 'M10 3.5 5.5 8l4.5 4.5' : 'M6 3.5 10.5 8 6 12.5'} />
	</svg:svg>
)

/** One day: its items as a small checklist, and a drop target for lines from the page or from other days. */
function DayCell({
	listId,
	date,
	month,
	today,
}: {
	listId: string
	date: string
	month: string
	today: string
}) {
	const loc: Loc = { kind: 'schedule', listId, date }
	const items = computed(
		() => dataAtom().lists.find((l) => l.id === listId)?.schedule?.[date] ?? NONE,
		`cal.${date}.items`,
	)
	// The calendar itself stays on the page: dropped onto one of its own days it would show inside itself.
	const { over, slot, dropProps } = todoDrop(
		loc,
		false,
		{ accept: (b) => b.type !== 'calendar' },
		`cal.${date}.drop`,
	)
	const d = parseISODate(date)
	const dow = d.getDay()
	const cls = () =>
		[
			'cal-day',
			date === today && 'today',
			date < today && 'past',
			(dow === 0 || dow === 6) && 'weekend',
			!date.startsWith(month) && 'other',
			dow === 1 && 'first',
			!items().length && 'empty',
			over() && 'drag-over',
		]
			.filter(Boolean)
			.join(' ')

	return (
		<div class={cls} data-date={date} {...dropProps}>
			<div class="cal-day-head">
				<span class="cal-day-name">{d.toLocaleDateString(getLocale(), { weekday: 'short' })}</span>
				<span class="cal-day-num">{d.getDate()}</span>
				{d.getDate() === 1 ? (
					<span class="cal-day-month">{d.toLocaleDateString(getLocale(), { month: 'short' })}</span>
				) : null}
			</div>
			<div
				class="cal-day-body"
				on:click={(e) => {
					// Click anywhere empty in the day → start an item there. The calendar sits inside a block of
					// its own, so only the day's items count as one.
					const target = e.target as HTMLElement
					if (target.closest('.cal-items .block, button, input, label, [contenteditable="true"]'))
						return
					e.currentTarget.querySelector<HTMLInputElement>('.add-input')?.focus()
				}}
			>
				<ul class="todos cal-items">
					{blockRows(items, { loc, grabAnywhere: true, className: 'cal-item' }, `cal.${date}.rows`)}
				</ul>
				<AddBlock loc={loc} placeholder={m.blocks_add()} />
			</div>
			<DropLine slot={slot} />
		</div>
	)
}

/**
 * A month calendar on a page, showing the page's dated items (its `schedule`) and taking new ones:
 * typed onto a day, or dragged there from the page or another day. The month shown is the block's
 * own passing state; the items are the page's, so a second calendar on the page would show the same
 * days, and the page keeps one.
 */
export function CalendarBlock({ loc }: { loc?: Loc | undefined }) {
	const listId = loc && loc.kind !== 'day' ? loc.listId : undefined
	const list = computed(
		() => (listId ? dataAtom().lists.find((l) => l.id === listId) : undefined),
		'cal.list',
	)
	const month = atom(monthOf(todayISO()), 'cal.month')

	if (!listId || loc?.kind === 'schedule') {
		return <div class="cal cal-note">{m.blocks_calendar_needs_page()}</div>
	}

	const thisMonth = monthOf(todayISO())
	const count = computed(() => {
		const l = list()
		return l ? monthItemCount(l, month()) : 0
	}, 'cal.count')

	return (
		<div class="cal" aria-label={m.blocks_calendar()}>
			<div class="cal-bar">
				<button
					class="week-nav"
					aria-label={m.blocks_previous_month()}
					on:click={() => month.set(shiftMonth(month(), -1))}
				>
					<IconChevron dir="left" />
				</button>
				<span class="cal-month">{() => monthLabel(month())}</span>
				<button
					class="week-nav"
					aria-label={m.blocks_next_month()}
					on:click={() => month.set(shiftMonth(month(), 1))}
				>
					<IconChevron dir="right" />
				</button>
				{() =>
					month() !== thisMonth ? (
						<button class="ghost-btn subtle cal-today" on:click={() => month.set(thisMonth)}>
							{m.blocks_today()}
						</button>
					) : null
				}
				{() => {
					const n = count()
					return n > 0 ? (
						<span class="cal-count">{m.blocks_calendar_count({ count: n })}</span>
					) : null
				}}
			</div>
			{keyed(
				month,
				(m) => {
					const today = todayISO()
					const rows = monthGrid(m)
					return (
						<>
							<div class="cal-dow" aria-hidden="true">
								{rows[0]!.map((date) => (
									<span>
										{parseISODate(date).toLocaleDateString(getLocale(), { weekday: 'short' })}
									</span>
								))}
							</div>
							{rows.map((row) => (
								<div class="cal-week">
									{row.map((date) => (
										<DayCell listId={listId} date={date} month={m} today={today} />
									))}
								</div>
							))}
						</>
					)
				},
				'cal.grid',
			)}
			{() => {
				const any = Object.keys(list()?.schedule ?? {}).length > 0
				if (!any) return <div class="cal-hint">{m.blocks_click_a_day_to_add()}</div>
				return count() === 0 ? (
					<div class="cal-hint cal-quiet">{m.blocks_nothing_this_month()}</div>
				) : null
			}}
		</div>
	)
}
