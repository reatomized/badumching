import { atom, peek } from '@reatom/core'
import { selectedAtom, store, type BlockRef } from '../lib/store'
import { all, listen } from './dom'

/**
 * Things outside a to-do that a drag-select must not start on: they have their own mouse behaviour,
 * or they are prose (the guide, headings, captions) where a drag should select text as anywhere else.
 */
const OWN_MOUSE =
  'button, input, textarea, select, a, [contenteditable="true"], .cover, .select-bar, .fmt-bar, ' +
  '.slash-menu, .modal-overlay, .kind-gantt, .sidebar, .guide, p, h1, h2, h3, h4, label, code, kbd, pre, blockquote'

/** Parts of a to-do row that keep their own behaviour even when a drag starts there. */
const ROW_OWN_MOUSE = '.block-row.selected, .grip, .check, button, a, .slash-menu'

/** How far the mouse moves before a press on empty space becomes a drag-select (px). */
const THRESHOLD = 4

interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** The rows of a list, top to bottom. */
const rowsIn = (list: Element): HTMLElement[] =>
  [...list.children].filter((el): el is HTMLElement => el.matches('li.block[data-ref]'))

/** The list a row sits in. */
const listOf = (row: HTMLElement): HTMLElement | null => row.parentElement?.closest<HTMLElement>('ul.todos') ?? null

/** Every top-level row on the page in reading order: the lines a drag can run across when lists sit side by side. */
const topRows = (): HTMLElement[] =>
  [...document.querySelectorAll<HTMLElement>('.content li.block[data-ref]')].filter((li) => !listOf(li)?.closest('li.block'))

/**
 * Drag-to-select: press on empty space in the main area and drag a box; every to-do the
 * box touches joins the selection (⇧ or ⌘ held: added to the current selection). A press on a
 * line's text selects text as usual, but once the drag leaves that line it selects whole lines
 * instead, from the first to the one under the pointer: text cannot be selected across lines.
 */
export function Marquee() {
  const box = atom<Box | null>(null, 'marquee.box')
  const start = () => {
    let origin: { x: number; y: number } | null = null
    let active = false
    let base: BlockRef[] = []
    /** The row a text drag started on; null for a press on empty space. */
    let textRow: HTMLElement | null = null
    let ranging = false

    const onDown = (e: MouseEvent) => {
      if (e.button !== 0) return
      const target = e.target as HTMLElement
      if (!target.closest('.content')) return
      const block = target.closest('.block')
      textRow = null
      ranging = false
      if (block) {
        // On a to-do: a selected row is picked up as a group, the handle and buttons do their own
        // thing, and a table cell keeps native selection. A press on text starts selecting text,
        // and turns into selecting lines if it leaves the line. Any other press can start a box.
        if (target.closest(ROW_OWN_MOUSE)) return
        if (target.closest('.cell, .add-line')) return
        // A calendar's days are for clicking and dropping; only a press on an item's text selects.
        if (target.closest('.cal') && !target.closest('.block-text')) return
        if (target.closest('.block-text, .doc-image')) {
          textRow = target.closest<HTMLElement>('li.block[data-ref]')
          if (!textRow) return
        }
      } else if (target.closest(OWN_MOUSE)) {
        return
      }
      origin = { x: e.clientX, y: e.clientY }
      base = e.shiftKey || e.metaKey || e.ctrlKey ? peek(selectedAtom) : []
    }

    /**
     * Select the lines from the one the drag started on to the one under the pointer, at the level
     * of the deepest list holding both: nested lines among their siblings, and once the drag leaves
     * that list, the rows of the list above that contain them. Over a list that shares no parent
     * list (another day's cell, another lane), the run goes across the page's top-level rows in
     * reading order, so posts on several days can be taken together.
     */
    const rangeTo = (x: number, y: number) => {
      if (!textRow) return
      const own = listOf(textRow)
      if (!own) return
      const under = document.elementFromPoint(x, y)?.closest<HTMLElement>('li.block[data-ref]')
      let list: HTMLElement | null = own
      if (under) while (list && !list.contains(under)) list = list.parentElement?.closest<HTMLElement>('ul.todos') ?? null
      if (!list && under) {
        const all = topRows()
        const start = all.find((r) => r.contains(textRow!))
        const end = all.find((r) => r.contains(under))
        if (!start || !end) return
        const a = all.indexOf(start)
        const b = all.indexOf(end)
        const [lo, hi] = a < b ? [a, b] : [b, a]
        store.setSelection(all.slice(lo, hi + 1).map((r) => JSON.parse(r.dataset.ref!) as BlockRef))
        return
      }
      if (!list) list = own
      const rows = rowsIn(list)
      const start = rows.find((r) => r.contains(textRow!))
      let end = under ? rows.find((r) => r.contains(under)) : undefined
      if (!end) {
        // Off the list (or over another one): the nearest row in this list by height.
        end = rows.find((r) => y < r.getBoundingClientRect().bottom) ?? rows[rows.length - 1]
      }
      if (!start || !end) return
      const a = rows.indexOf(start)
      const b = rows.indexOf(end)
      const [lo, hi] = a < b ? [a, b] : [b, a]
      store.setSelection(rows.slice(lo, hi + 1).map((r) => JSON.parse(r.dataset.ref!) as BlockRef))
    }

    const onMove = (e: MouseEvent) => {
      if (!origin) return
      if (textRow) {
        if (!ranging) {
          const r = textRow.querySelector(':scope > .block-row')?.getBoundingClientRect()
          if (!r || (e.clientY >= r.top && e.clientY <= r.bottom)) return
          ranging = true
          document.body.classList.add('marquee-active')
          ;(document.activeElement as HTMLElement | null)?.blur()
          window.getSelection()?.removeAllRanges()
        }
        rangeTo(e.clientX, e.clientY)
        return
      }
      const dx = e.clientX - origin.x
      const dy = e.clientY - origin.y
      if (!active) {
        if (Math.hypot(dx, dy) < THRESHOLD) return
        active = true
        document.body.classList.add('marquee-active')
        // The press may have put a caret in a to-do; this is a box, not an edit.
        const focused = document.activeElement as HTMLElement | null
        if (focused?.isContentEditable) focused.blur()
        window.getSelection()?.removeAllRanges()
      }
      const next: Box = {
        x: Math.min(origin.x, e.clientX),
        y: Math.min(origin.y, e.clientY),
        w: Math.abs(dx),
        h: Math.abs(dy),
      }
      box.set(next)

      const hits: BlockRef[] = []
      document.querySelectorAll<HTMLElement>('li.block[data-ref]').forEach((li) => {
        const row = li.querySelector<HTMLElement>(':scope > .block-row')
        if (!row) return
        const r = row.getBoundingClientRect()
        const outside = r.right < next.x || r.left > next.x + next.w || r.bottom < next.y || r.top > next.y + next.h
        if (!outside) hits.push(JSON.parse(li.dataset.ref!) as BlockRef)
      })
      const have = new Set(base.map((r) => r.id))
      store.setSelection([...base, ...hits.filter((r) => !have.has(r.id))])
    }

    const onUp = () => {
      if (active || ranging) {
        // The click that follows a drag would tell a card "add an item"; swallow it once.
        const swallow = (ev: MouseEvent) => {
          ev.stopPropagation()
          ev.preventDefault()
        }
        document.addEventListener('click', swallow, { capture: true, once: true })
        setTimeout(() => document.removeEventListener('click', swallow, { capture: true }), 0)
      }
      origin = null
      active = false
      textRow = null
      ranging = false
      box.set(null)
      document.body.classList.remove('marquee-active')
    }

    return all(listen(document, 'mousedown', onDown), listen(document, 'mousemove', onMove), listen(document, 'mouseup', onUp))
  }
  return (
    <div
      class="marquee"
      ref={start}
      style={() => {
        const b = box()
        return b
          ? { display: '', left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` }
          : { display: 'none', left: undefined, top: undefined, width: undefined, height: undefined }
      }}
    />
  )
}
