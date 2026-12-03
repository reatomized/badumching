import { computed } from '@reatom/core'
import type { JSX } from '@reatom/jsx'
import type { Block } from '../lib/types'
import type { Loc } from '../lib/store'
import { dayLoad, formatLoad, formatMinutes, totalMinutes } from '../lib/capacity'
import { AddBlock, AddLine, BlockItem } from './BlockItem'
import { DropLine, todoDrop } from './drop'
import { each } from './each'
import type { Source } from './dom'

const read = <T,>(source: Source<T>): T => (source as () => T)()

interface Props {
  title?: JSX.ElementChildren
  /** Small secondary text after the title, e.g. "9 items". */
  meta?: string
  /** Month label and day numeral shown at the right of the header. */
  date?: { month: string; day: string }
  hint?: string
  blocks: Source<Block[]>
  loc?: Loc // absent → read-only (archive)
  className?: Source<string>
  /** A document, not a checklist: new lines are paragraphs, and the page ends in a line to keep writing on. */
  doc?: boolean
  /**
   * Show the hours the day holds: meetings plus estimated to-dos. A number is the day's capacity
   * in minutes and draws the bar against it; null shows the total alone (the weekend).
   */
  capacity?: Source<number | null>
  name?: string
}

/**
 * Index of the block a separator should precede, when a day holds both
 * calendar events and to-dos. Events normally lead the list; if an older
 * import left them at the bottom, the rule goes above the first one instead.
 */
function ruleBefore(blocks: Block[]): number {
  let leading = 0
  while (leading < blocks.length && blocks[leading].eventId) leading++
  if (leading > 0) return leading < blocks.length ? leading : -1
  const first = blocks.findIndex((b) => b.eventId)
  return first > 0 ? first : -1
}

export function TodoSection({ title, meta, date, hint, blocks, loc, className, capacity, doc = false, name = 'section' }: Props) {
  const { over, slot, dropProps } = todoDrop(loc, true, {}, `${name}.drop`)
  const ruleId = computed(() => {
    const all = read(blocks)
    const i = ruleBefore(all)
    return i < 0 ? null : all[i].id
  }, `${name}.rule`)

  // ————— the day's hours —————
  const load = computed(() => (capacity !== undefined ? dayLoad(read(blocks)) : null), `${name}.load`)
  const loadLabel = computed(() => {
    const l = load()
    return !l || !totalMinutes(l) ? null : formatLoad(l)
  }, `${name}.loadLabel`)
  const loadTitle = () => {
    const l = load()
    if (!l) return undefined
    const c = capacity === undefined ? null : read(capacity)
    const cap = typeof c === 'number' ? c : null
    return (
      `${formatMinutes(l.meetings)} in meetings + ${formatMinutes(l.todos)} of to-dos${cap ? `, of ${formatMinutes(cap)}` : ''}` +
      (l.assumed ? `. ~ means ${formatMinutes(l.assumed)} of it is assumed: import meetings again for real lengths.` : '')
    )
  }

  return (
    <section
      class={() => 'day-card' + (className ? ` ${read(className)}` : '') + (over() ? ' drag-over' : '')}
      on:click={(e) => {
        // Click anywhere empty in the card → start adding an item. A drag that selected text is not
        // that click, and neither is one that started on one line and ended on another.
        if (!loc) return
        const target = e.target as HTMLElement
        if (target.closest('.block, .todos, button, input, [contenteditable="true"]')) return
        if (!window.getSelection()?.isCollapsed) return
        e.currentTarget.querySelector<HTMLElement>('.add-input, .add-line')?.focus()
      }}
      {...dropProps}
    >
      {title !== undefined || meta || date ? (
        <header class="day-head">
          <div class="day-title">
            <span class="day-name">{title}</span>
            {meta ? <span class="day-meta">{meta}</span> : null}
            {() =>
              loadLabel() ? (
                <span class="day-meta day-load-label" title={loadTitle()}>
                  {loadLabel()}
                </span>
              ) : null
            }
          </div>
          {date ? (
            <span class="day-date">
              <span class="day-month">{date.month}</span>
              <span class="day-num">{date.day}</span>
            </span>
          ) : null}
        </header>
      ) : null}
      {hint ? <>{() => (read(blocks).length === 0 ? <p class="day-hint">{hint}</p> : null)}</> : null}
      <ul class="todos">
        {each(
          blocks,
          (block, id) => (
            <>
              {() => (ruleId() === id ? <li class="todos-rule" role="separator" aria-label="To-dos" /> : null)}
              <BlockItem block={block} siblings={blocks} loc={loc} doc={doc} />
            </>
          ),
          `${name}.rows`,
        )}
      </ul>
      {loc ? (
        doc ? (
          <AddLine loc={loc} placeholder={() => (read(blocks).length ? '' : 'Start writing, or type / for a list, heading or to-do')} />
        ) : (
          <AddBlock loc={loc} />
        )
      ) : null}
      <DropLine slot={slot} />
    </section>
  )
}
