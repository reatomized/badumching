import { computed } from '@reatom/core'

import {
	dataAtom,
	store,
	canStartNextWeek,
	formatWeekRange,
	formatWeekTitle,
	pendingReview,
	weekNumber,
	weekTotals,
	WEEKDAYS,
	type CalendarProvider,
	DEFAULT_DAY_HOURS,
	dayLoad,
	formatMinutes,
	totalMinutes,
} from '#entities/planner'
import { Cover, type CoverHandle } from '#features/cover'
import {
	calendarStatusAtom,
	importWeekMeetings,
	ScreenshotImport,
	type ScreenshotHandle,
} from '#features/import-meetings'
import { m } from '#paraglide/messages.js'
import { notify, reviewOpenAtom } from '#shared/model'
import { MoreMenu, when } from '#shared/ui'
import { Intention, WeekGrid } from '#widgets/week'

const PROVIDER: Record<CalendarProvider, string> = {
	google: m.week_google(),
	outlook: m.week_outlook(),
}

/**
 * Weekend head start: close the week now and the review floats up with what is left to triage.
 * Undo steps back over the meeting import too, so it lands on the week as it was.
 */
const startEarly = () => {
	const mark = store.historyLength()
	if (!store.startNextWeek()) return
	const data = dataAtom()
	if (data.settings.calendar) void importWeekMeetings(false)
	notify(m.week_started_the_week_of({ formatWeekTitle: formatWeekTitle(data.week.start) }), {
		label: m.week_undo(),
		run: () => {
			while (store.historyLength() > mark && store.undo()) {
				/* back to before the head start */
			}
			reviewOpenAtom.set(false)
		},
	})
}

export function WeekView() {
	const week = computed(() => dataAtom().week, 'weekView.week')
	const settings = computed(() => dataAtom().settings, 'weekView.settings')
	const pending = computed(() => !!pendingReview(dataAtom()), 'weekView.pending')
	const early = computed(() => canStartNextWeek(dataAtom()), 'weekView.early')
	const totals = computed(() => weekTotals(week()), 'weekView.totals')
	// Hours on the weekdays against the week's capacity, so an overloaded week reads at the top.
	const load = computed(() => {
		const loads = WEEKDAYS.map((d) => dayLoad(week().days[d.key]))
		return {
			planned: loads.reduce((n, l) => n + totalMinutes(l), 0),
			assumed: loads.some((l) => l.assumed > 0),
			capacity: (settings().dayHours ?? DEFAULT_DAY_HOURS) * 60 * WEEKDAYS.length,
		}
	}, 'weekView.load')
	const importing = () => calendarStatusAtom() === 'importing'
	const reading = () => calendarStatusAtom() === 'reading'
	// While a screenshot is being read or meetings are coming in, the header says so; afterwards what the
	// import came back with stays readable next to the count.
	const live = () =>
		reading() ? m.week_reading_screenshot() : importing() ? m.week_importing_meetings() : null
	const message = () => {
		const status = calendarStatusAtom()
		return live() ?? (status && status !== 'needs-auth' ? status : null)
	}
	const cover: Partial<CoverHandle> = {}
	const shot: Partial<ScreenshotHandle> = {}
	const range = () =>
		m.week_range({ number: weekNumber(week().start), range: formatWeekRange(week().start) })

	return (
		<div class="view">
			{when(
				() => !settings().coverHidden,
				() => (
					<Cover
						handle={cover}
						cover={() => settings().cover}
						pos={() => settings().coverPos ?? 50}
						credit={() => settings().coverCredit}
						searchHint={() => m.week_cover_search()}
						onCover={store.setCover}
						onPos={store.setCoverPos}
						onHide={() => store.setCoverHidden(true)}
					/>
				),
				'weekView.cover',
			)}
			<header
				class={() =>
					'view-head week-head' + (early() ? ' early stacked' : message() ? ' stacked' : '')
				}
			>
				<div class="view-heading">
					<span class="eyebrow">{range}</span>
					<h1 class="view-title">{() => m.week_title({ date: formatWeekTitle(week().start) })}</h1>
					<Intention text={() => week().intention} />
				</div>
				<div class="view-tools">
					<span class="view-range">{range}</span>
					{() => {
						const text = message()
						return text ? (
							<span class={'cal-status' + (live() ? ' busy' : '')} role="status">
								{text}
							</span>
						) : null
					}}
					<span class="view-meta">
						{() => m.week_counts({ open: totals().open, done: totals().done })}
						{() => {
							const { planned, assumed, capacity } = load()
							if (planned <= 0) return null
							return (
								<>
									{' · '}
									<span
										class={planned > capacity ? 'over' : undefined}
										title={m.week_meetings_and_estimated_to_dos({
											formatMinutes: formatMinutes(capacity),
										})}
									>
										{assumed ? '~' : ''}
										{m.week_planned_of({
											planned: formatMinutes(planned),
											capacity: formatMinutes(capacity),
										})}
									</span>
								</>
							)
						}}
					</span>
					{when(
						early,
						() => (
							<button
								class="ghost-btn start-next"
								title={m.week_its_the_weekend_archive_this()}
								on:click={startEarly}
							>
								{m.week_start_next_week()}
							</button>
						),
						'weekView.early',
					)}
					<MoreMenu
						label={m.week_week_options()}
						buttonClass={() =>
							'more-btn' + (pending() ? ' pending' : '') + (early() ? ' early' : '')
						}
						title={() => (pending() ? m.week_last_week_is_waiting_to() : undefined)}
						items={(pick) => (
							<>
								{() =>
									early() ? (
										<>
											<button role="menuitem" class="menu-start" on:click={pick(startEarly)}>
												<span class="menu-dot" aria-hidden="true" />
												{m.week_start_next_week()}
												<span class="menu-hint">{m.week_weekend()}</span>
											</button>
											<div class="menu-sep menu-start" role="separator" />
										</>
									) : null
								}
								{() =>
									dataAtom().archive.length > 0 ? (
										<>
											<button role="menuitem" on:click={pick(() => reviewOpenAtom.set(true))}>
												{pending() ? <span class="menu-dot" aria-hidden="true" /> : null}
												{m.week_review_last_week()}
												{pending() ? <span class="menu-hint">{m.week_waiting()}</span> : null}
											</button>
											<div class="menu-sep" role="separator" />
										</>
									) : null
								}
								<div class="menu-label">{m.week_calendar()}</div>
								{() => {
									const calendar = settings().calendar
									if (!calendar) return null
									const status = calendarStatusAtom()
									return (
										<button
											role="menuitem"
											disabled={importing()}
											on:click={pick(() => void importWeekMeetings(true))}
										>
											{status === 'needs-auth'
												? m.week_sign_in_import_meetings()
												: importing()
													? m.week_importing()
													: m.week_import_meetings()}
											<span class="menu-hint">
												{PROVIDER[calendar.provider] ?? calendar.provider}
											</span>
										</button>
									)
								}}
								<button role="menuitem" disabled={reading} on:click={pick(() => shot.start?.())}>
									{() => (reading() ? m.week_reading() : m.week_import_a_screenshot())}
								</button>
								<div class="menu-sep" role="separator" />
								<div class="menu-label">{m.week_cover()}</div>
								{() =>
									settings().coverHidden ? (
										<button role="menuitem" on:click={pick(() => store.setCoverHidden(false))}>
											{m.week_add_cover()}
										</button>
									) : (
										<>
											<button role="menuitem" on:click={pick(() => cover.upload?.())}>
												{settings().cover ? m.week_change_cover() : m.week_upload_a_cover()}
											</button>
											<button role="menuitem" on:click={pick(() => cover.unsplash?.())}>
												{m.week_pick_from_unsplash()}
											</button>
											{settings().cover ? (
												<button role="menuitem" on:click={pick(() => cover.reposition?.())}>
													{m.week_reposition()}
												</button>
											) : null}
											<button role="menuitem" on:click={pick(() => store.setCoverHidden(true))}>
												{m.week_hide_cover()}
											</button>
										</>
									)
								}
							</>
						)}
					/>
					<ScreenshotImport handle={shot} />
				</div>
			</header>
			<WeekGrid week={week} live />
		</div>
	)
}
