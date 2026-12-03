import type { Block, DayKey, List } from '#entities/planner'
import type { JSX } from '@reatom/jsx'

import { atom, computed } from '@reatom/core'

import {
	dataAtom,
	store,
	type BlockRef,
	type Loc,
	carryCount,
	formatWeekRange,
	formatWeekTitle,
	reviewStats,
	weekNumber,
	describeBalance,
	goalBalance,
	goals,
	celebrateWeek,
	snoozeReview,
} from '#entities/planner'
import { m } from '#paraglide/messages.js'
import { cleanHtml } from '#shared/lib'
import { notify, paletteAtom, reviewOpenAtom } from '#shared/model'
import { listen, each, keyed, when, closesOutside } from '#shared/ui'

const DAY_LABEL: Record<DayKey, string> = {
	mon: m.review_monday(),
	tue: m.review_tuesday(),
	wed: m.review_wednesday(),
	thu: m.review_thursday(),
	fri: m.review_friday(),
	weekend: m.review_weekend(),
	notes: m.review_notes(),
}

const DAY_SHORT: Record<DayKey, string> = {
	mon: m.review_mon(),
	tue: m.review_tue(),
	wed: m.review_wed(),
	thu: m.review_thu(),
	fri: m.review_fri(),
	weekend: m.review_wknd(),
	notes: m.review_notes(),
}

const NOTES: Loc = { kind: 'day', day: 'notes' }

/** Where a triaged item can go: the day cards of this week. */
const SCHEDULE: DayKey[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'weekend']

interface TriageItem {
	id: string
	block: Block
	ref: BlockRef
}

/** Every open to-do in Notes, at any depth, with the reference needed to act on it. */
function triageItems(blocks: Block[], parentId?: string): TriageItem[] {
	return blocks.flatMap((b) => {
		const own: TriageItem[] =
			b.type === 'todo' && !b.done
				? [{ id: b.id, block: b, ref: { id: b.id, loc: NOTES, parentId } }]
				: []
		return [...own, ...(b.children?.length ? triageItems(b.children, b.id) : [])]
	})
}

interface PageTarget {
	label: string
	loc: Loc
}

/** Pages an item can be sent to: docs, and boards (into their first column). */
function pageTargets(lists: List[]): PageTarget[] {
	return lists.flatMap((l): PageTarget[] => {
		if (l.kind === 'journal' || l.kind === 'gantt') return []
		if (l.kind === 'board') {
			const col = l.columns?.[0]
			return col ? [{ label: l.name, loc: { kind: 'column', listId: l.id, columnId: col.id } }] : []
		}
		return [{ label: l.name, loc: { kind: 'list', listId: l.id } }]
	})
}

/** Inline editor HTML, shown read-only. */
const Rich = ({ html, className }: { html: string; className: string }) =>
	html.trim() ? (
		<span class={className} prop:innerHTML={cleanHtml(html)} />
	) : (
		<span class={className + ' empty'}>{m.review_untitled_to_do()}</span>
	)

function TriageRow({
	item,
	icebox,
	pages,
}: {
	item: () => TriageItem
	icebox: () => PageTarget | undefined
	pages: () => PageTarget[]
}) {
	const menu = atom(false, 'triage.menu')
	const send = (to: Loc, label: string) => {
		store.moveMany([item().ref], to)
		notify(m.review_moved_to({ label }))
	}
	return (
		<li class="triage-item">
			{() => <Rich html={item().block.text} className="triage-text" />}
			{() => {
				const weeks = carryCount(item().block)
				return weeks > 0 ? (
					<span
						class={'age-pill' + (weeks >= 3 ? ' stale' : '')}
						title={
							weeks === 1
								? m.review_rolled_over_once()
								: m.review_rolled_over_weeks_running({ weeks })
						}
					>
						{m.review_weeks_short({ count: weeks })}
					</span>
				) : null
			}}
			<div class="triage-actions">
				<span class="day-seg" role="group" aria-label={m.review_schedule_for()}>
					{SCHEDULE.map((k) => (
						<button
							title={m.review_schedule_for_2({ DAY_LABELk: DAY_LABEL[k] })}
							aria-label={m.review_schedule_for_2({ DAY_LABELk: DAY_LABEL[k] })}
							on:click={() => send({ kind: 'day', day: k }, DAY_LABEL[k])}
						>
							{DAY_SHORT[k]}
						</button>
					))}
				</span>
				{() => {
					const ice = icebox()
					return ice ? (
						<button class="triage-btn" on:click={() => send(ice.loc, ice.label)}>
							{ice.label}
						</button>
					) : null
				}}
				{when(
					() => pages().length > 0,
					() => (
						<span class="triage-menu-wrap">
							<button
								class={() => 'triage-btn' + (menu() ? ' open' : '')}
								aria-expanded={menu}
								on:click={() => menu.set(!menu())}
							>
								{m.review_send_to()}
							</button>
							{when(menu, () => (
								<div
									class="slash-menu triage-menu"
									on:mousedown={(e) => e.stopPropagation()}
									ref={closesOutside('.triage-menu-wrap', () => menu.set(false))}
								>
									<div class="menu-label">{m.review_pages()}</div>
									{pages().map((p) => (
										<button
											on:click={() => {
												menu.set(false)
												send(p.loc, p.label)
											}}
										>
											{p.label}
										</button>
									))}
								</div>
							))}
						</span>
					),
				)}
				<button
					class="triage-btn"
					on:click={() => {
						store.setDoneMany([item().ref], true)
						notify(m.review_checked_off())
					}}
				>
					{m.review_done()}
				</button>
				<button class="triage-btn danger" on:click={() => store.deleteMany([item().ref])}>
					{m.review_drop()}
				</button>
			</div>
		</li>
	)
}

const Stat = ({ num, label }: { num: () => string | number; label: string }) => (
	<div class="stat">
		<span class="stat-num">{num}</span>
		<span class="stat-label">{label}</span>
	</div>
)

/** The review floats over the week; a click outside or Escape means "later". */
function Sheet({ onDismiss, children }: { onDismiss: () => void; children?: JSX.ElementChildren }) {
	return (
		<div class="review-overlay" on:mousedown={(e) => e.target === e.currentTarget && onDismiss()}>
			<div
				class="review-sheet"
				role="dialog"
				aria-modal="true"
				aria-label={m.review_weekly_review()}
				tabindex={-1}
				ref={(el: HTMLElement) => {
					queueMicrotask(() => el.focus())
					return listen(document, 'keydown', (e) => {
						if (e.key !== 'Escape') return
						// The palette and a triage menu each close on Escape themselves; the sheet stays.
						if (paletteAtom() || document.querySelector('.triage-menu')) return
						onDismiss()
					})
				}}
			>
				{children}
			</div>
		</div>
	)
}

/**
 * The Monday review: how last week went, and a pass over what rolled into
 * Notes so each item gets a day, a page, a check, or the bin. It floats over
 * whatever is open, so finishing it lands you right where you were.
 */
function Review() {
	const close = () => reviewOpenAtom.set(false)
	return (
		<>
			{keyed(
				() => dataAtom().archive[0]?.id ?? null,
				(weekId) => {
					if (!weekId) {
						return (
							<Sheet onDismiss={close}>
								<div class="view review-view">
									<header class="view-head">
										<div class="view-heading">
											<span class="eyebrow">{m.review_weekly_review()}</span>
											<h1 class="view-title">{m.review_nothing_to_review_yet()}</h1>
										</div>
										<div class="view-tools">
											<button class="ghost-btn" on:click={close}>
												{m.review_close()}
											</button>
										</div>
									</header>
									<p class="day-hint">{m.review_the_first_review_opens_once()}</p>
								</div>
							</Sheet>
						)
					}
					const week = computed(
						() => dataAtom().archive.find((w) => w.id === weekId)!,
						'review.week',
					)
					const stats = computed(() => reviewStats(week()), 'review.stats')
					// Where last week's finished time went, goal by goal, and which goals got nothing.
					const goalText = computed(() => {
						const all = goals(dataAtom())
						return all.length
							? describeBalance(
									goalBalance(all, week(), dataAtom().archive.slice(1)),
									m.goals_when_last_week(),
								)
							: null
					}, 'review.goalText')
					const items = computed(
						() =>
							[...triageItems(dataAtom().week.days.notes)].sort(
								(a, b) => carryCount(b.block) - carryCount(a.block),
							),
						'review.items',
					)
					const targets = computed(() => pageTargets(dataAtom().lists), 'review.targets')
					const icebox = () => targets().find((t) => /icebox/i.test(t.label))
					const pages = () => targets().filter((t) => t !== icebox())

					/** Not now: the sheet stays away for the rest of today, and the week header keeps its dot. */
					const later = () => {
						if (!week().reviewed) snoozeReview(weekId)
						close()
					}
					const finish = () => {
						celebrateWeek(week())
						store.markReviewed(weekId)
						close()
					}
					/** No time to triage: everything stays in Notes and the review is done. */
					const carryAll = () => {
						const n = items().length
						finish()
						notify(m.review_carried_over({ count: n }))
					}

					return (
						<Sheet onDismiss={later}>
							<div class="view review-view">
								<header class="view-head">
									<div class="view-heading">
										<span class="eyebrow">
											{() =>
												m.review_eyebrow({
													number: weekNumber(week().start),
													range: formatWeekRange(week().start),
												})
											}
										</span>
										<h1 class="view-title">
											{() => m.week_title({ date: formatWeekTitle(week().start) })}
										</h1>
									</div>
									<div class="view-tools">
										{() =>
											week().reviewed ? (
												<>
													<span class="chip">{m.review_reviewed()}</span>
													<button class="ghost-btn" on:click={close}>
														{m.review_close()}
													</button>
												</>
											) : (
												<>
													<button class="ghost-btn subtle" on:click={later}>
														{m.review_later()}
													</button>
													<button class="primary-btn small" on:click={finish}>
														{m.review_finish_review()}
													</button>
												</>
											)
										}
									</div>
								</header>

								<section class="review-stats" aria-label={m.review_how_last_week_went()}>
									<Stat num={() => stats().done} label={m.review_done()} />
									<Stat num={() => stats().carried} label={m.review_carried()} />
									<Stat
										num={() => (stats().finished === null ? '—' : `${stats().finished}%`)}
										label={m.review_finished()}
									/>
									<div class="stat by-day">
										<span class="stat-label">{m.review_by_day()}</span>
										<div class="rd-row">
											{() =>
												stats().days.map((d) => (
													<div
														class={'rd' + (d.key === stats().bestDay ? ' best' : '')}
														title={d.key === stats().bestDay ? m.review_most_done() : undefined}
													>
														<span class="rd-name">{DAY_SHORT[d.key]}</span>
														<span class="rd-num">{d.done}</span>
														<span class="rd-of">
															{m.review_of()} {d.total}
														</span>
													</div>
												))
											}
										</div>
									</div>
								</section>
								{() => (goalText() ? <p class="review-goals">{goalText()}</p> : null)}

								<div class="review-cols">
									<section class="day-card review-card" aria-label={m.review_to_triage()}>
										<header class="day-head">
											<div class="day-title">
												<span class="day-name">{m.review_to_triage()}</span>
												<span class="day-meta">
													{() =>
														items().length === 0
															? m.review_nothing_waiting()
															: m.review_in_notes({ count: items().length })
													}
												</span>
											</div>
											{() =>
												items().length > 0 && !week().reviewed ? (
													<button
														class="ghost-btn carry-all"
														title={m.review_keep_everything_in_notes_and()}
														on:click={carryAll}
													>
														{m.review_carry_all_over()}
													</button>
												) : null
											}
										</header>
										{when(
											() => items().length === 0,
											() => (
												<p class="day-hint">{m.review_nothing_waiting_in_notes_clean()}</p>
											),
										)}
										{when(
											() => items().length > 0,
											() => (
												<>
													<ul class="triage-list">
														{each(
															items,
															(item) => (
																<TriageRow item={item} icebox={icebox} pages={pages} />
															),
															'review.triage',
														)}
													</ul>
													<p class="review-foot">{m.review_anything_you_dont_place_stays()}</p>
												</>
											),
										)}
									</section>

									<section class="day-card review-card" aria-label={m.review_done_last_week()}>
										<header class="day-head">
											<div class="day-title">
												<span class="day-name">{m.review_done()}</span>
												<span class="day-meta">
													{() =>
														stats().done === 0
															? m.review_nothing_checked()
															: m.review_checked_off_count({ count: stats().done })
													}
												</span>
											</div>
										</header>
										{() =>
											stats().doneByDay.length === 0 ? (
												<p class="day-hint">{m.review_nothing_was_checked_off_last()}</p>
											) : (
												stats().doneByDay.map((g) => (
													<div class="done-group">
														<div class="menu-label">{DAY_LABEL[g.key]}</div>
														<ul class="done-list">
															{g.blocks.map((b) => (
																<li class="done-item">
																	<span class="done-check" aria-hidden="true">
																		<svg:svg width="10" height="10" viewBox="0 0 10 10" fill="none">
																			<svg:path
																				d="M1.5 5.5L4 8l4.5-6"
																				stroke="currentColor"
																				stroke-width="1.8"
																				stroke-linecap="round"
																				stroke-linejoin="round"
																			/>
																		</svg:svg>
																	</span>
																	<Rich html={b.text} className="done-text" />
																</li>
															))}
														</ul>
													</div>
												))
											)
										}
									</section>
								</div>
							</div>
						</Sheet>
					)
				},
				'review.week',
			)}
		</>
	)
}

export const ReviewView = () => (
	<>
		{when(
			reviewOpenAtom,
			() => (
				<Review />
			),
			'review',
		)}
	</>
)
