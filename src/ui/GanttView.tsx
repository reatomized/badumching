import { atom, computed, peek, reatomMediaQuery, type Computed } from '@reatom/core'
import type { GanttTask, List } from '../lib/types'
import { dataAtom, store, TASK_HUES, type Loc } from '../lib/store'
import { parseISODate, toISODate, weekStart } from '../lib/week'
import { isEnter } from '../lib/keys'
import { goView } from '../lib/routes'
import { AddBlock, blockRows } from './BlockItem'
import { all, follow, listen } from './dom'
import { each, keyed, when } from './each'

const DAY = 86_400_000

/** One shared empty list for pages without tasks. */
const NO_TASKS: GanttTask[] = []

const fmt = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

/** Bar padding around a name that rides inside it, and the gap to text placed beside a bar. */
const BAR_PAD = 9
const GAP_IN = 10
const GAP_OUT = 8

type DragMode = 'move' | 'start' | 'end'

// Names and dates are placed around each bar by measured width, so text never spills past the track.
let measureCtx: CanvasRenderingContext2D | null | undefined
let bodyFont = ''

function textWidth(text: string, size: number, weight = 400): number {
  if (measureCtx === undefined) measureCtx = document.createElement('canvas').getContext('2d')
  if (!measureCtx) return text.length * size * 0.55
  if (!bodyFont) bodyFont = getComputedStyle(document.body).fontFamily
  measureCtx.font = `${weight} ${size}px ${bodyFont}`
  return Math.ceil(measureCtx.measureText(text).width)
}

/** Phone layout: the name and dates stack beside a bar that can't hold the name. */
const compactAtom = reatomMediaQuery('(max-width: 760px)', 'gantt.compact')
/** Bumped once web fonts have loaded, so text measured with fallback metrics is placed again. */
const fontsReady = atom(0, 'gantt.fontsReady')
if (typeof document !== 'undefined') void document.fonts?.ready.then(() => fontsReady.set((n) => n + 1))

interface Chart {
  start: number
  end: number
  days: number
  weeks: number
  todayTime: number
  thisWeek: number
}

function chartOf(tasks: GanttTask[]): Chart {
  const now = new Date()
  const todayTime = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const thisWeek = parseISODate(weekStart(now)).getTime()
  const times = tasks.flatMap((t) => [parseISODate(t.start).getTime(), parseISODate(t.end).getTime()])
  const rawMin = Math.min(todayTime, ...times)
  const rawMax = Math.max(todayTime + 21 * DAY, ...times)
  const start = parseISODate(weekStart(new Date(rawMin))).getTime()
  const end = start + Math.ceil((rawMax + DAY - start) / (7 * DAY)) * 7 * DAY
  const days = Math.round((end - start) / DAY)
  return { start, end, days, weeks: days / 7, todayTime, thisWeek }
}

function DatePopover({
  listId,
  task,
  align,
  waitsFor,
  onClose,
}: {
  listId: string
  task: Computed<GanttTask>
  align: 'left' | 'right'
  /** Names of the tasks this one waits for. */
  waitsFor: () => string[]
  onClose: () => void
}) {
  const id = peek(task).id
  const length = () => Math.round((parseISODate(task().end).getTime() - parseISODate(task().start).getTime()) / DAY) + 1
  return (
    <div
      class={'date-pop' + (align === 'left' ? ' align-left' : '')}
      role="dialog"
      aria-label={() => `Dates for ${task().name || 'task'}`}
      ref={() =>
        all(
          listen(document, 'mousedown', (e) => {
            if (!(e.target as HTMLElement).closest('.date-pop, .gantt-dates')) onClose()
          }),
          listen(document, 'keydown', (e) => {
            if (e.key === 'Escape' || isEnter(e)) onClose()
          }),
        )
      }
    >
      <label>
        Start
        <input
          type="date"
          ref={(el: HTMLInputElement) => queueMicrotask(() => el.focus())}
          prop:value={() => task().start}
          on:change={(e) => e.currentTarget.value && store.updateTask(listId, id, { start: e.currentTarget.value })}
        />
      </label>
      <label>
        End
        <input type="date" prop:value={() => task().end} on:change={(e) => e.currentTarget.value && store.updateTask(listId, id, { end: e.currentTarget.value })} />
      </label>
      {() => (waitsFor().length > 0 ? <p class="date-pop-after">After {waitsFor().join(', ')}</p> : null)}
      <div class="date-pop-foot">
        <span class="date-pop-len">{() => `${length()} ${length() === 1 ? 'day' : 'days'}`}</span>
        <button class="primary-btn small" on:click={onClose}>
          Done
        </button>
      </div>
    </div>
  )
}

interface RowProps {
  listId: string
  task: Computed<GanttTask>
  index: () => number
  chart: Computed<Chart>
  /** Pixel width of a row's track, for placing text around the bar. */
  trackW: () => number
  /** Names of the tasks this one waits for, shown in the dates popover. */
  waitsFor: () => string[]
}

function GanttRow({ listId, task, index, chart, trackW, waitsFor }: RowProps) {
  const id = peek(task).id
  const editing = atom(false, `gantt#${id}.editing`)
  const drag = atom<{ mode: DragMode; delta: number } | null>(null, `gantt#${id}.drag`)
  let dragState: { mode: DragMode; originX: number; pxPerDay: number; delta: number } | null = null
  let datesButton: HTMLButtonElement | undefined
  let nameInput: HTMLInputElement | undefined

  /** The range a drag of `mode` by `delta` days would produce. */
  const rangeFor = (mode: DragMode, delta: number): [number, number] => {
    const s0 = parseISODate(peek(task).start).getTime()
    const e0 = parseISODate(peek(task).end).getTime()
    const d = delta * DAY
    if (mode === 'move') return [s0 + d, e0 + d]
    if (mode === 'start') return [Math.min(s0 + d, e0), e0]
    return [s0, Math.max(e0 + d, s0)]
  }

  // Preview range while dragging; falls back to the stored range.
  const range = computed((): [number, number] => {
    const t = task()
    const d = drag()
    return d ? rangeFor(d.mode, d.delta) : [parseISODate(t.start).getTime(), parseISODate(t.end).getTime()]
  }, `gantt#${id}.range`)

  const pct = (t: number) => ((t - chart().start) / (chart().end - chart().start)) * 100

  const beginDrag = (mode: DragMode) => (ev: PointerEvent) => {
    const target = ev.currentTarget as HTMLElement
    // A name being edited keeps its native caret and selection.
    if (target === nameInput && document.activeElement === nameInput) return
    if (ev.pointerType === 'mouse' && ev.button !== 0) return
    ev.preventDefault()
    ev.stopPropagation()
    const track = target.closest('.gantt-row')?.querySelector('.gantt-track')
    if (!track) return
    dragState = { mode, originX: ev.clientX, pxPerDay: track.getBoundingClientRect().width / chart().days, delta: 0 }
    target.setPointerCapture(ev.pointerId)
    drag.set({ mode, delta: 0 })
  }

  const onPointerMove = (ev: PointerEvent) => {
    const d = dragState
    if (!d) return
    d.delta = Math.round((ev.clientX - d.originX) / d.pxPerDay)
    drag.set({ mode: d.mode, delta: d.delta })
  }

  // Commit from the drag record, not the atom: a quick flick can release before the last move has rendered.
  const endDrag = () => {
    const d = dragState
    if (!d) return
    dragState = null
    if (d.delta !== 0) {
      const [ns, ne] = rangeFor(d.mode, d.delta)
      store.updateTask(listId, id, { start: toISODate(new Date(ns)), end: toISODate(new Date(ne)) })
    } else if (d.mode === 'move' && nameInput) {
      // A press that never moved is a click on the bar: rename, with the caret at the end.
      nameInput.focus()
      nameInput.setSelectionRange(nameInput.value.length, nameInput.value.length)
    }
    drag.set(null)
  }

  const closeDates = () => {
    editing.set(false)
    datesButton?.focus()
  }

  // ————— placing the name and the dates around the bar —————
  const layout = computed(() => {
    fontsReady()
    const [s, e] = range()
    const c = chart()
    const w = trackW()
    const compact = compactAtom()
    const name = task().name
    const pxPerDay = w / c.days
    const barL = ((s - c.start) / DAY) * pxPerDay
    const barW = ((e + DAY - s) / DAY) * pxPerDay
    const barR = barL + barW
    const len = Math.round((e - s) / DAY) + 1
    const datesText = `${fmt(s)} – ${fmt(e)}`
    const nameW = textWidth(name || 'Task name', 12.5, 500) + 2
    const datesW = textWidth(datesText, compact ? 10.5 : 11.5)
    const lenW = textWidth(`${len}d`, 11)
    const edge = w - (compact ? 4 : 12)
    const showLen = !compact && len >= 5 && barW >= nameW + BAR_PAD * 2 + lenW + GAP_OUT
    const inside = barW >= nameW + BAR_PAD * 2 + (showLen ? lenW + GAP_OUT : 0)
    // Everything is placed from the left, so the row can keep a gutter past the track without shifting text.
    let nameLeft: number
    let datesLeft: number
    let stacked = false
    if (inside) {
      nameLeft = barL + BAR_PAD
      const afterBar = barR + GAP_IN
      datesLeft = afterBar + datesW <= edge ? afterBar : barL - GAP_IN - datesW
    } else if (compact) {
      // Phone: the name over the dates, both flush to the same side of the bar.
      stacked = true
      const afterBar = barR + GAP_OUT
      const fitsAfter = afterBar + Math.max(nameW, datesW) <= edge
      nameLeft = fitsAfter ? afterBar : barL - GAP_OUT - nameW
      datesLeft = fitsAfter ? afterBar : barL - GAP_OUT - datesW
    } else {
      // Desktop: the name flanks the bar and the dates follow it, flipping to the other side when out of room.
      const afterBar = barR + GAP_OUT
      if (afterBar + nameW + GAP_OUT + datesW <= edge) {
        nameLeft = afterBar
        datesLeft = afterBar + nameW + GAP_OUT
      } else {
        nameLeft = barL - GAP_OUT - nameW
        datesLeft = nameLeft - GAP_OUT - datesW
      }
    }
    return {
      len,
      datesText,
      showLen,
      inside,
      stacked,
      nameLeft,
      nameWidth: inside ? barW - BAR_PAD * 2 - (showLen ? lenW + GAP_OUT : 0) : nameW,
      datesLeft,
      // The popover opens towards whichever side of the dates has room for it.
      popAlign: (datesLeft + 200 <= w ? 'left' : 'right') as 'left' | 'right',
    }
  }, `gantt#${id}.layout`)

  const dragProps = {
    'on:pointerdown': beginDrag('move'),
    'on:pointermove': onPointerMove,
    'on:pointerup': endDrag,
    'on:pointercancel': endDrag,
  }
  const hues = () => TASK_HUES[(task().hue ?? index()) % TASK_HUES.length]

  return (
    <div
      class="gantt-row"
      data-task={id}
      css:row-a={() => hues()[0]}
      css:row-b={() => hues()[1]}
      style={{ 'animation-delay': `${peek(index) * 45}ms` }}
    >
      <div class="gantt-track" aria-hidden="true">
        <span class="gantt-band" style={() => ({ left: `${pct(chart().thisWeek)}%`, width: `${100 / chart().weeks}%` })} />
        <span
          class={() => 'gantt-bar' + (drag() ? ' dragging' : '')}
          style={() => {
            const [s, e] = range()
            return { left: `${pct(s)}%`, width: `${pct(e + DAY) - pct(s)}%`, 'animation-delay': `${120 + peek(index) * 70}ms` }
          }}
          {...dragProps}
        >
          <i class="gantt-handle left" on:pointerdown={beginDrag('start')} />
          <i class="gantt-handle right" on:pointerdown={beginDrag('end')} />
          {() => (layout().showLen ? <span class="gantt-len">{layout().len}d</span> : null)}
        </span>
        <span class="gantt-today" style={() => ({ left: `${pct(chart().todayTime)}%` })} />
      </div>
      <input
        ref={(el: HTMLInputElement) => {
          nameInput = el
        }}
        class={() => 'gantt-name' + (layout().inside ? ' in' : '') + (layout().stacked ? ' stacked' : '')}
        style={() => ({ left: `${layout().nameLeft}px`, width: `${layout().nameWidth}px` })}
        prop:value={() => task().name}
        placeholder="Task name"
        aria-label="Task name"
        on:input={(ev) => store.updateTask(listId, id, { name: ev.currentTarget.value })}
        on:keydown={(ev) => isEnter(ev) && ev.currentTarget.blur()}
        {...dragProps}
      />
      <span
        class={() => 'gantt-dates-wrap' + (layout().stacked ? ' stacked' : '') + (editing() ? ' open' : '')}
        style={() => ({ left: `${layout().datesLeft}px` })}
      >
        <button
          ref={(el: HTMLButtonElement) => {
            datesButton = el
          }}
          class={() => 'gantt-dates' + (drag() ? ' live' : '')}
          title="Change dates"
          aria-expanded={editing}
          on:click={() => editing.set(!editing())}
        >
          {() => layout().datesText}
        </button>
        {when(editing, () => <DatePopover listId={listId} task={task} align={peek(layout).popAlign} waitsFor={waitsFor} onClose={closeDates} />)}
      </span>
      <button class="remove gantt-remove" aria-label={() => `Delete ${task().name || 'task'}`} on:click={() => store.deleteTask(listId, id)}>
        ×
      </button>
    </div>
  )
}

/** A curve from the end of each task a task waits for to its own start, in that bar's colour; dashed red when the order is broken. */
function DependencyLines({ tasks, rowYs, left, chart, trackW }: { tasks: () => GanttTask[]; rowYs: () => Record<string, number>; left: () => number; chart: () => Chart; trackW: () => number }) {
  return (
    <>
      {() => {
        const all = tasks()
        const ys = rowYs()
        const c = chart()
        const byId = new Map(all.map((task, index) => [task.id, { task, index }]))
        const x = (t: number) => left() + ((t - c.start) / (c.end - c.start)) * trackW()
        const links: { d: string; head: string; color: string; late: boolean }[] = []
        for (const t of all) {
          for (const depId of t.dependsOn ?? []) {
            const dep = byId.get(depId)
            const y1 = ys[depId]
            const y2 = ys[t.id]
            if (!dep || y1 == null || y2 == null) continue
            const x1 = x(parseISODate(dep.task.end).getTime() + DAY)
            const x2 = x(parseISODate(t.start).getTime())
            const late = x2 < x1 - 0.5
            const k = Math.min(40, Math.max(14, Math.abs(x2 - x1) / 2))
            links.push({
              d: `M${x1} ${y1} C${x1 + k} ${y1}, ${x2 - k} ${y2}, ${x2} ${y2}`,
              head: `M${x2 - 5} ${y2 - 3.5} L${x2} ${y2} L${x2 - 5} ${y2 + 3.5}`,
              color: late ? '#e5484d' : TASK_HUES[(dep.task.hue ?? dep.index) % TASK_HUES.length][1],
              late,
            })
          }
        }
        if (!links.length) return null
        return (
          <svg:svg class="gantt-links" aria-hidden="true">
            {links.map((l, i) => (
              <svg:g class={'gantt-link' + (l.late ? ' late' : '')} style={{ color: l.color, 'animation-delay': `${400 + i * 60}ms` }}>
                <svg:path d={l.d} />
                <svg:path class="gantt-link-head" d={l.head} />
              </svg:g>
            ))}
          </svg:svg>
        )
      }}
    </>
  )
}

const fmtDay = (iso: string) => parseISODate(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })

/** Task bars on a weekly grid, each carrying its name, with a today line and a calendar head. */
export function GanttBody({ list }: { list: Computed<List> }) {
  const listId = peek(list).id
  const tasks = computed(() => list().tasks ?? NO_TASKS, 'gantt.tasks')
  const chart = computed(() => chartOf(tasks()), 'gantt.chart')
  const board = computed(() => {
    const boardId = list().workback?.boardId
    return boardId ? dataAtom().lists.find((l) => l.id === boardId) : undefined
  }, 'gantt.board')
  const trackW = atom(0, 'gantt.trackW')
  const rowYs = atom<Record<string, number>>({}, 'gantt.rowYs')
  const linkLeft = atom(0, 'gantt.linkLeft')
  let body: HTMLElement | undefined
  let head: HTMLElement | undefined
  let focusNew = false

  // Tasks saved before colors were stored get one each, so bars stop changing color when a row is deleted.
  if (peek(tasks).some((t) => t.hue == null)) queueMicrotask(() => store.ensureTaskHues(listId))

  // Connectors are drawn in pixels over the rows, so they follow wherever the rows really are.
  const measure = () => {
    if (!body) return
    const ys: Record<string, number> = {}
    body.querySelectorAll<HTMLElement>('.gantt-row[data-task]').forEach((el) => {
      ys[el.dataset.task!] = el.offsetTop + el.offsetHeight / 2
    })
    rowYs.set(ys)
    linkLeft.set(head?.offsetLeft ?? 0)
  }

  const pct = (t: number) => ((t - chart().start) / (chart().end - chart().start)) * 100
  const nameOf = computed(() => new Map(tasks().map((t) => [t.id, t.name])), 'gantt.names')

  return (
    <>
      {() => {
        const wb = list().workback
        if (!wb) return null
        const b = board()
        // What the plan was anchored to: the start it runs forward from, or the due date it works back from.
        const anchor = wb.start ? `from ${fmtDay(wb.start)}` : wb.due ? `due ${fmtDay(wb.due)}` : null
        return (
          <p class="gantt-caption">
            {wb.start ? 'Plan for' : 'Workback of'}{' '}
            {b ? (
              <button class="gantt-caption-link" on:click={() => goView({ name: 'list', listId: b.id })}>
                {b.name}
              </button>
            ) : (
              'a board since deleted'
            )}
            {anchor ? ` · ${anchor}` : ''}
            {' · '}working days
          </p>
        )
      }}
      <div
        class="gantt"
        css:weekw={() => `${100 / chart().weeks}%`}
        ref={(el: HTMLElement) => {
          body = el
          return follow(
            () => [tasks(), trackW(), compactAtom()] as const,
            () =>
              requestAnimationFrame(() => {
                measure()
                // After adding, drop the caret into the new row's name so it can be typed over straight away.
                if (focusNew) {
                  focusNew = false
                  const inputs = body?.querySelectorAll<HTMLInputElement>('.gantt-name')
                  const last = inputs?.[inputs.length - 1]
                  last?.focus()
                  last?.select()
                }
              }),
          )
        }}
      >
        <DependencyLines tasks={tasks} rowYs={rowYs} left={linkLeft} chart={chart} trackW={trackW} />
        <div
          class="gantt-row gantt-head"
          ref={(el: HTMLElement) => {
            head = el
            // Text is placed by pixel, so rows follow the track's real width.
            trackW.set(el.getBoundingClientRect().width)
            const ro = new ResizeObserver(([entry]) => trackW.set(entry.contentRect.width))
            ro.observe(el)
            return () => ro.disconnect()
          }}
        >
          <span class="gantt-band" style={() => ({ left: `${pct(chart().thisWeek)}%`, width: `${100 / chart().weeks}%` })} aria-hidden="true" />
          {keyed(
            () => `${chart().start}:${chart().end}`,
            () => {
              const c = peek(chart)
              const weekStarts = Array.from({ length: c.weeks }, (_, i) => c.start + i * 7 * DAY)
              const at = (t: number) => ((t - c.start) / (c.end - c.start)) * 100
              return weekStarts.map((t, i) => {
                const d = new Date(t)
                const newMonth = i === 0 || d.getMonth() !== new Date(weekStarts[i - 1]).getMonth()
                return (
                  <>
                    {newMonth ? (
                      <span class="gantt-month" style={{ left: `${at(t)}%` }}>
                        <span class="long">{d.toLocaleDateString(undefined, { month: 'long' })}</span>
                        <span class="short">{d.toLocaleDateString(undefined, { month: 'short' })}</span>
                      </span>
                    ) : null}
                    <span class={'gantt-week' + (t === c.thisWeek ? ' current' : '')} style={{ left: `${at(t)}%` }} title={fmt(t)}>
                      {d.getDate()}
                    </span>
                  </>
                )
              })
            },
            'gantt.weeks',
          )}
          <span class="gantt-today head" style={() => ({ left: `${pct(chart().todayTime)}%` })} title="Today" aria-hidden="true" />
        </div>
        {() => (tasks().length === 0 ? <p class="gantt-empty">No tasks yet. Add one, then drag its bar to schedule it.</p> : null)}
        {each(
          tasks,
          (task, id) => (
            <GanttRow
              listId={listId}
              task={task}
              index={() => tasks().findIndex((t) => t.id === id)}
              chart={chart}
              trackW={trackW}
              waitsFor={() => (task().dependsOn ?? []).map((dep) => nameOf().get(dep)).filter((n): n is string => !!n)}
            />
          ),
          'gantt.rows',
        )}
        <button
          class="ghost-btn subtle gantt-add"
          on:click={() => {
            focusNew = true
            store.addTask(listId)
          }}
        >
          + Add task
        </button>
      </div>
    </>
  )
}

/** Freeform notes under the chart, bottom left. */
export function GanttNotes({ list }: { list: Computed<List> }) {
  const loc: Loc = { kind: 'list', listId: peek(list).id }
  return (
    <section class="gantt-notes">
      <h3 class="gantt-notes-title">Notes &amp; takeaways</h3>
      <ul class="todos">{blockRows(() => list().items, { loc }, 'gantt.notes')}</ul>
      <AddBlock loc={loc} defaultType="bullet" placeholder="+ Add a takeaway" />
    </section>
  )
}
