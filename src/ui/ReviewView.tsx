import { atom, computed } from '@reatom/core'
import type { JSX } from '@reatom/jsx'
import type { Block, DayKey, List } from '../lib/types'
import { dataAtom, notify, paletteAtom, reviewOpenAtom, store, type BlockRef, type Loc } from '../lib/store'
import { carryCount, formatWeekRange, formatWeekTitle, reviewStats, weekNumber } from '../lib/week'
import { describeBalance, goalBalance, goals } from '../lib/goals'
import { celebrateWeek } from '../lib/celebration'
import { snoozeReview } from '../lib/review'
import { listen } from './dom'
import { each, keyed, when } from './each'
import { closesOutside } from './BoardView'

const DAY_LABEL: Record<DayKey, string> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  weekend: 'Weekend',
  notes: 'Notes',
}

const DAY_SHORT: Record<DayKey, string> = {
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  weekend: 'Wknd',
  notes: 'Notes',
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
    const own: TriageItem[] = b.type === 'todo' && !b.done ? [{ id: b.id, block: b, ref: { id: b.id, loc: NOTES, parentId } }] : []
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
  html.trim() ? <span class={className} prop:innerHTML={html} /> : <span class={className + ' empty'}>Untitled to-do</span>

function TriageRow({ item, icebox, pages }: { item: () => TriageItem; icebox: () => PageTarget | undefined; pages: () => PageTarget[] }) {
  const menu = atom(false, 'triage.menu')
  const send = (to: Loc, label: string) => {
    store.moveMany([item().ref], to)
    notify(`Moved to ${label}`)
  }
  return (
    <li class="triage-item">
      {() => <Rich html={item().block.text} className="triage-text" />}
      {() => {
        const weeks = carryCount(item().block)
        return weeks > 0 ? (
          <span class={'age-pill' + (weeks >= 3 ? ' stale' : '')} title={weeks === 1 ? 'Rolled over once' : `Rolled over ${weeks} weeks running`}>
            {weeks} {weeks === 1 ? 'wk' : 'wks'}
          </span>
        ) : null
      }}
      <div class="triage-actions">
        <span class="day-seg" role="group" aria-label="Schedule for">
          {SCHEDULE.map((k) => (
            <button title={`Schedule for ${DAY_LABEL[k]}`} aria-label={`Schedule for ${DAY_LABEL[k]}`} on:click={() => send({ kind: 'day', day: k }, DAY_LABEL[k])}>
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
              <button class={() => 'triage-btn' + (menu() ? ' open' : '')} aria-expanded={menu} on:click={() => menu.set(!menu())}>
                Send to…
              </button>
              {when(menu, () => (
                <div class="slash-menu triage-menu" on:mousedown={(e) => e.stopPropagation()} ref={closesOutside('.triage-menu-wrap', () => menu.set(false))}>
                  <div class="menu-label">Pages</div>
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
            notify('Checked off')
          }}
        >
          Done
        </button>
        <button class="triage-btn danger" on:click={() => store.deleteMany([item().ref])}>
          Drop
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
        aria-label="Weekly review"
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
                      <span class="eyebrow">Weekly review</span>
                      <h1 class="view-title">Nothing to review yet</h1>
                    </div>
                    <div class="view-tools">
                      <button class="ghost-btn" on:click={close}>
                        Close
                      </button>
                    </div>
                  </header>
                  <p class="day-hint">The first review opens once a week has been archived.</p>
                </div>
              </Sheet>
            )
          }
          const week = computed(() => dataAtom().archive.find((w) => w.id === weekId)!, 'review.week')
          const stats = computed(() => reviewStats(week()), 'review.stats')
          // Where last week's finished time went, goal by goal, and which goals got nothing.
          const goalText = computed(() => {
            const all = goals(dataAtom())
            return all.length ? describeBalance(goalBalance(all, week(), dataAtom().archive.slice(1)), 'last week') : null
          }, 'review.goalText')
          const items = computed(() => [...triageItems(dataAtom().week.days.notes)].sort((a, b) => carryCount(b.block) - carryCount(a.block)), 'review.items')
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
            notify(n === 1 ? '1 item carried over in Notes' : `${n} items carried over in Notes`)
          }

          return (
            <Sheet onDismiss={later}>
              <div class="view review-view">
                <header class="view-head">
                  <div class="view-heading">
                    <span class="eyebrow">{() => `Weekly review · Week ${weekNumber(week().start)} · ${formatWeekRange(week().start)}`}</span>
                    <h1 class="view-title">{() => `Week of ${formatWeekTitle(week().start)}`}</h1>
                  </div>
                  <div class="view-tools">
                    {() =>
                      week().reviewed ? (
                        <>
                          <span class="chip">Reviewed</span>
                          <button class="ghost-btn" on:click={close}>
                            Close
                          </button>
                        </>
                      ) : (
                        <>
                          <button class="ghost-btn subtle" on:click={later}>
                            Later
                          </button>
                          <button class="primary-btn small" on:click={finish}>
                            Finish review
                          </button>
                        </>
                      )
                    }
                  </div>
                </header>

                <section class="review-stats" aria-label="How last week went">
                  <Stat num={() => stats().done} label="Done" />
                  <Stat num={() => stats().carried} label="Carried" />
                  <Stat num={() => (stats().finished === null ? '—' : `${stats().finished}%`)} label="Finished" />
                  <div class="stat by-day">
                    <span class="stat-label">By day</span>
                    <div class="rd-row">
                      {() =>
                        stats().days.map((d) => (
                          <div class={'rd' + (d.key === stats().bestDay ? ' best' : '')} title={d.key === stats().bestDay ? 'Most done' : undefined}>
                            <span class="rd-name">{DAY_SHORT[d.key]}</span>
                            <span class="rd-num">{d.done}</span>
                            <span class="rd-of">of {d.total}</span>
                          </div>
                        ))
                      }
                    </div>
                  </div>
                </section>
                {() => (goalText() ? <p class="review-goals">{goalText()}</p> : null)}

                <div class="review-cols">
                  <section class="day-card review-card" aria-label="To triage">
                    <header class="day-head">
                      <div class="day-title">
                        <span class="day-name">To triage</span>
                        <span class="day-meta">{() => (items().length === 0 ? 'nothing waiting' : `${items().length} in Notes`)}</span>
                      </div>
                      {() =>
                        items().length > 0 && !week().reviewed ? (
                          <button class="ghost-btn carry-all" title="Keep everything in Notes and finish the review" on:click={carryAll}>
                            Carry all over
                          </button>
                        ) : null
                      }
                    </header>
                    {when(
                      () => items().length === 0,
                      () => <p class="day-hint">Nothing waiting in Notes. Clean slate.</p>,
                    )}
                    {when(
                      () => items().length > 0,
                      () => (
                        <>
                          <ul class="triage-list">{each(items, (item) => <TriageRow item={item} icebox={icebox} pages={pages} />, 'review.triage')}</ul>
                          <p class="review-foot">Anything you don’t place stays in Notes.</p>
                        </>
                      ),
                    )}
                  </section>

                  <section class="day-card review-card" aria-label="Done last week">
                    <header class="day-head">
                      <div class="day-title">
                        <span class="day-name">Done</span>
                        <span class="day-meta">{() => (stats().done === 0 ? 'nothing checked off' : `${stats().done} checked off`)}</span>
                      </div>
                    </header>
                    {() =>
                      stats().doneByDay.length === 0 ? (
                        <p class="day-hint">Nothing was checked off last week.</p>
                      ) : (
                        stats().doneByDay.map((g) => (
                          <div class="done-group">
                            <div class="menu-label">{DAY_LABEL[g.key]}</div>
                            <ul class="done-list">
                              {g.blocks.map((b) => (
                                <li class="done-item">
                                  <span class="done-check" aria-hidden="true">
                                    <svg:svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                                      <svg:path d="M1.5 5.5L4 8l4.5-6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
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

export const ReviewView = () => <>{when(reviewOpenAtom, () => <Review />, 'review')}</>
