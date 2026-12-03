import { atom, computed } from '@reatom/core'
import type { Block } from '../lib/types'
import { dataAtom, type Loc } from '../lib/store'
import { parseISODate, toISODate } from '../lib/week'
import { monthGrid, monthItemCount, monthLabel, monthOf, shiftMonth } from '../lib/months'
import { AddBlock, blockRows } from './BlockItem'
import { DropLine, todoDrop } from './drop'
import { keyed } from './each'

const NONE: Block[] = []
const todayISO = () => toISODate(new Date())

export const IconChevron = ({ dir }: { dir: 'left' | 'right' }) => (
  <svg:svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <svg:path d={dir === 'left' ? 'M10 3.5 5.5 8l4.5 4.5' : 'M6 3.5 10.5 8 6 12.5'} />
  </svg:svg>
)

/** One day: its items as a small checklist, and a drop target for lines from the page or from other days. */
function DayCell({ listId, date, month, today }: { listId: string; date: string; month: string; today: string }) {
  const loc: Loc = { kind: 'schedule', listId, date }
  const items = computed(() => dataAtom().lists.find((l) => l.id === listId)?.schedule?.[date] ?? NONE, `cal.${date}.items`)
  // The calendar itself stays on the page: dropped onto one of its own days it would show inside itself.
  const { over, slot, dropProps } = todoDrop(loc, false, { accept: (b) => b.type !== 'calendar' }, `cal.${date}.drop`)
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
        <span class="cal-day-name">{d.toLocaleDateString(undefined, { weekday: 'short' })}</span>
        <span class="cal-day-num">{d.getDate()}</span>
        {d.getDate() === 1 ? <span class="cal-day-month">{d.toLocaleDateString(undefined, { month: 'short' })}</span> : null}
      </div>
      <div
        class="cal-day-body"
        on:click={(e) => {
          // Click anywhere empty in the day → start an item there. The calendar sits inside a block of
          // its own, so only the day's items count as one.
          const target = e.target as HTMLElement
          if (target.closest('.cal-items .block, button, input, label, [contenteditable="true"]')) return
          e.currentTarget.querySelector<HTMLInputElement>('.add-input')?.focus()
        }}
      >
        <ul class="todos cal-items">{blockRows(items, { loc, grabAnywhere: true, className: 'cal-item' }, `cal.${date}.rows`)}</ul>
        <AddBlock loc={loc} placeholder="+ Add" />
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
export function CalendarBlock({ loc }: { loc?: Loc }) {
  const listId = loc && loc.kind !== 'day' ? loc.listId : undefined
  const list = computed(() => (listId ? dataAtom().lists.find((l) => l.id === listId) : undefined), 'cal.list')
  const month = atom(monthOf(todayISO()), 'cal.month')

  if (!listId || loc?.kind === 'schedule') {
    return <div class="cal cal-note">A calendar shows the dated items of the page it sits on; put it on a page, among its lines.</div>
  }

  const thisMonth = monthOf(todayISO())
  const count = computed(() => {
    const l = list()
    return l ? monthItemCount(l, month()) : 0
  }, 'cal.count')

  return (
    <div class="cal" aria-label="Calendar">
      <div class="cal-bar">
        <button class="week-nav" aria-label="Previous month" on:click={() => month.set(shiftMonth(month(), -1))}>
          <IconChevron dir="left" />
        </button>
        <span class="cal-month">{() => monthLabel(month())}</span>
        <button class="week-nav" aria-label="Next month" on:click={() => month.set(shiftMonth(month(), 1))}>
          <IconChevron dir="right" />
        </button>
        {() =>
          month() !== thisMonth ? (
            <button class="ghost-btn subtle cal-today" on:click={() => month.set(thisMonth)}>
              Today
            </button>
          ) : null
        }
        {() => {
          const n = count()
          return n > 0 ? (
            <span class="cal-count">
              {n} {n === 1 ? 'item' : 'items'}
            </span>
          ) : null
        }}
      </div>
      {keyed(month, (m) => {
        const today = todayISO()
        const rows = monthGrid(m)
        return (
          <>
            <div class="cal-dow" aria-hidden="true">
              {rows[0].map((date) => (
                <span>{parseISODate(date).toLocaleDateString(undefined, { weekday: 'short' })}</span>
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
      }, 'cal.grid')}
      {() => {
        const any = Object.keys(list()?.schedule ?? {}).length > 0
        if (!any) return <div class="cal-hint">Click a day to add something, or drag lines from the page onto a day.</div>
        return count() === 0 ? <div class="cal-hint cal-quiet">Nothing this month.</div> : null
      }}
    </div>
  )
}
