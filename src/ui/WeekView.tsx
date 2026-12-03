import { computed } from '@reatom/core'
import { calendarStatusAtom, dataAtom, notify, reviewOpenAtom, store } from '../lib/store'
import { canStartNextWeek, formatWeekRange, formatWeekTitle, pendingReview, weekNumber, weekTotals } from '../lib/week'
import { WEEKDAYS, type CalendarProvider } from '../lib/types'
import { DEFAULT_DAY_HOURS, dayLoad, formatMinutes, totalMinutes } from '../lib/capacity'
import { importWeekMeetings } from '../lib/calendar'
import { Cover, type CoverHandle } from './Cover'
import { Intention } from './Intention'
import { ScreenshotImport, type ScreenshotHandle } from './ScreenshotImport'
import { WeekGrid } from './WeekGrid'
import { MoreMenu } from './Menu'
import { when } from './each'

const PROVIDER: Record<CalendarProvider, string> = { google: 'Google', outlook: 'Outlook' }

/**
 * Weekend head start: close the week now and the review floats up with what is left to triage.
 * Undo steps back over the meeting import too, so it lands on the week as it was.
 */
export const startEarly = () => {
  const mark = store.historyLength()
  if (!store.startNextWeek()) return
  const data = dataAtom()
  if (data.settings.calendar) void importWeekMeetings(false)
  notify(`Started the week of ${formatWeekTitle(data.week.start)}`, {
    label: 'Undo',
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
  const reading = () => calendarStatusAtom() === 'reading screenshot…'
  // While a screenshot is being read or meetings are coming in, the header says so; afterwards what the
  // import came back with stays readable next to the count.
  const live = () => (reading() ? 'Reading screenshot…' : importing() ? 'Importing meetings…' : null)
  const message = () => {
    const status = calendarStatusAtom()
    return live() ?? (status && status !== 'needs-auth' ? status : null)
  }
  const cover: Partial<CoverHandle> = {}
  const shot: Partial<ScreenshotHandle> = {}
  const range = () => `Week ${weekNumber(week().start)} · ${formatWeekRange(week().start)}`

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
            searchHint={() => 'calm workspace'}
            onCover={store.setCover}
            onPos={store.setCoverPos}
            onHide={() => store.setCoverHidden(true)}
          />
        ),
        'weekView.cover',
      )}
      <header class={() => 'view-head week-head' + (early() ? ' early stacked' : message() ? ' stacked' : '')}>
        <div class="view-heading">
          <span class="eyebrow">{range}</span>
          <h1 class="view-title">{() => `Week of ${formatWeekTitle(week().start)}`}</h1>
          <Intention text={() => week().intention} />
        </div>
        <div class="view-tools">
          <span class="view-range">{range}</span>
          {() => {
            const m = message()
            return m ? (
              <span class={'cal-status' + (live() ? ' busy' : '')} role="status">
                {m}
              </span>
            ) : null
          }}
          <span class="view-meta">
            {() => `${totals().open} open · ${totals().done} done`}
            {() => {
              const { planned, assumed, capacity } = load()
              if (planned <= 0) return null
              return (
                <>
                  {' · '}
                  <span
                    class={planned > capacity ? 'over' : undefined}
                    title={`Meetings and estimated to-dos, Monday to Friday, against ${formatMinutes(capacity)}`}
                  >
                    {assumed ? '~' : ''}
                    {formatMinutes(planned)} of {formatMinutes(capacity)}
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
                title="It’s the weekend: archive this week now, review it, and triage what’s left into next week"
                on:click={startEarly}
              >
                Start next week
              </button>
            ),
            'weekView.early',
          )}
          <MoreMenu
            label="Week options"
            buttonClass={() => 'more-btn' + (pending() ? ' pending' : '') + (early() ? ' early' : '')}
            title={() => (pending() ? 'Last week is waiting to be reviewed' : undefined)}
            items={(pick) => (
              <>
                {() =>
                  early() ? (
                    <>
                      <button role="menuitem" class="menu-start" on:click={pick(startEarly)}>
                        <span class="menu-dot" aria-hidden="true" />
                        Start next week
                        <span class="menu-hint">Weekend</span>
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
                        Review last week
                        {pending() ? <span class="menu-hint">Waiting</span> : null}
                      </button>
                      <div class="menu-sep" role="separator" />
                    </>
                  ) : null
                }
                <div class="menu-label">Calendar</div>
                {() => {
                  const calendar = settings().calendar
                  if (!calendar) return null
                  const status = calendarStatusAtom()
                  return (
                    <button role="menuitem" disabled={importing()} on:click={pick(() => void importWeekMeetings(true))}>
                      {status === 'needs-auth' ? 'Sign in & import meetings' : importing() ? 'Importing…' : 'Import meetings'}
                      <span class="menu-hint">{PROVIDER[calendar.provider] ?? calendar.provider}</span>
                    </button>
                  )
                }}
                <button role="menuitem" disabled={reading} on:click={pick(() => shot.start?.())}>
                  {() => (reading() ? 'Reading…' : 'Import a screenshot')}
                </button>
                <div class="menu-sep" role="separator" />
                <div class="menu-label">Cover</div>
                {() =>
                  settings().coverHidden ? (
                    <button role="menuitem" on:click={pick(() => store.setCoverHidden(false))}>
                      Add cover
                    </button>
                  ) : (
                    <>
                      <button role="menuitem" on:click={pick(() => cover.upload?.())}>
                        {settings().cover ? 'Change cover' : 'Upload a cover'}
                      </button>
                      <button role="menuitem" on:click={pick(() => cover.unsplash?.())}>
                        Pick from Unsplash
                      </button>
                      {settings().cover ? (
                        <button role="menuitem" on:click={pick(() => cover.reposition?.())}>
                          Reposition
                        </button>
                      ) : null}
                      <button role="menuitem" on:click={pick(() => store.setCoverHidden(true))}>
                        Hide cover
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
