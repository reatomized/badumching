import type { Week } from '../lib/types'
import { WEEKDAYS } from '../lib/types'
import { dayDate, toISODate } from '../lib/week'
import { dataAtom } from '../lib/store'
import { DEFAULT_DAY_HOURS } from '../lib/capacity'
import { TodoSection } from './TodoSection'
import { keyed } from './each'
import type { Source } from './dom'

const month = (d: Date) => d.toLocaleDateString(undefined, { month: 'short' })

/** The Mon–Fri / Weekend / Notes grid. `live` wires up editing; false renders an archived week. */
export function WeekGrid({ week, live }: { week: Source<Week>; live: boolean }) {
  const read = () => (week as () => Week)()
  // Dates are laid out per week; the items inside follow the document.
  return <>{keyed(
    () => read().start,
    (start) => {
      const todayISO = toISODate(new Date())
      const sat = dayDate(start, 5)
      const sun = dayDate(start, 6)
      const weekendMonth = sat.getMonth() === sun.getMonth() ? month(sat) : `${month(sat)}–${month(sun)}`
      const weekendIsToday = live && (toISODate(sat) === todayISO || toISODate(sun) === todayISO)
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
            title="Weekend"
            date={{ month: weekendMonth, day: `${sat.getDate()}–${sun.getDate()}` }}
            blocks={() => read().days.weekend}
            loc={live ? { kind: 'day', day: 'weekend' } : undefined}
            capacity={() => null}
          />
          <TodoSection
            name="day.notes"
            className={() => 'notes'}
            title="Notes"
            meta="icebox · meta · triage"
            hint={live ? 'Unfinished items from last week land here each Monday.' : undefined}
            blocks={() => read().days.notes}
            loc={live ? { kind: 'day', day: 'notes' } : undefined}
          />
        </div>
      )
    },
    'weekGrid',
  )}</>
}
