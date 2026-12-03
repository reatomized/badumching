import type { Week } from '#entities/planner'
import type { Source } from '#shared/ui'

import { WEEKDAYS, dayDate, toISODate, dataAtom, DEFAULT_DAY_HOURS } from '#entities/planner'
import { m } from '#paraglide/messages.js'
import { getLocale } from '#paraglide/runtime.js'
import { keyed } from '#shared/ui'

import { TodoSection } from './TodoSection'

const month = (d: Date) => d.toLocaleDateString(getLocale(), { month: 'short' })

/** The Mon–Fri / Weekend / Notes grid. `live` wires up editing; false renders an archived week. */
export function WeekGrid({ week, live }: { week: Source<Week>; live: boolean }) {
	const read = () => (week as () => Week)()
	// Dates are laid out per week; the items inside follow the document.
	return (
		<>
			{keyed(
				() => read().start,
				(start) => {
					const todayISO = toISODate(new Date())
					const sat = dayDate(start, 5)
					const sun = dayDate(start, 6)
					const weekendMonth =
						sat.getMonth() === sun.getMonth() ? month(sat) : `${month(sat)}–${month(sun)}`
					const weekendIsToday =
						live && (toISODate(sat) === todayISO || toISODate(sun) === todayISO)
					const capacity = () => (dataAtom().settings.dayHours ?? DEFAULT_DAY_HOURS) * 60
					return (
						<div class="week-grid">
							{WEEKDAYS.map(({ key, label, offset }) => {
								const date = dayDate(start, offset)
								const isToday = live && toISODate(date) === todayISO
								return (
									<TodoSection
										name={`day.${key}`}
										className={() => 'weekday' + (isToday ? ' today' : '')}
										title={label}
										date={{ month: month(date), day: String(date.getDate()) }}
										blocks={() => read().days[key]}
										loc={live ? { kind: 'day', day: key } : undefined}
										capacity={capacity}
									/>
								)
							})}
							<TodoSection
								name="day.weekend"
								className={() => 'weekend' + (weekendIsToday ? ' today' : '')}
								title={m.week_weekend()}
								date={{ month: weekendMonth, day: `${sat.getDate()}–${sun.getDate()}` }}
								blocks={() => read().days.weekend}
								loc={live ? { kind: 'day', day: 'weekend' } : undefined}
								capacity={() => null}
							/>
							<TodoSection
								name="day.notes"
								className={() => 'notes'}
								title={m.week_notes()}
								meta={m.week_notes_meta()}
								hint={live ? m.week_unfinished_items_from_last_week() : undefined}
								blocks={() => read().days.notes}
								loc={live ? { kind: 'day', day: 'notes' } : undefined}
							/>
						</div>
					)
				},
				'weekGrid',
			)}
		</>
	)
}
