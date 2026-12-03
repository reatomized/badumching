/** Caret helpers for the block editors: where the caret is, and moving it between lines and blocks. */

const selection = () => {
  const sel = window.getSelection()
  return sel && sel.rangeCount > 0 ? sel : null
}

/** Focus an editable block and put the caret at a character offset, or at the end. */
export function placeCaret(el: HTMLElement, at: number | 'end' = 'end') {
  el.focus()
  const range = document.createRange()
  if (at === 'end') {
    range.selectNodeContents(el)
    range.collapse(false)
  } else {
    let remaining = at
    let found = false
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const len = (node as Text).data.length
      if (remaining <= len) {
        range.setStart(node, remaining)
        found = true
        break
      }
      remaining -= len
    }
    if (found) {
      range.collapse(true)
    } else {
      range.selectNodeContents(el)
      range.collapse(at === 0)
    }
  }
  const sel = window.getSelection()
  sel?.removeAllRanges()
  sel?.addRange(range)
}

/** True when the selection is a caret sitting before any text in the element. */
export function caretAtStart(el: HTMLElement): boolean {
  const sel = selection()
  if (!sel || !sel.isCollapsed) return false
  const r = sel.getRangeAt(0)
  if (!el.contains(r.startContainer)) return false
  const before = document.createRange()
  before.selectNodeContents(el)
  before.setEnd(r.startContainer, r.startOffset)
  return before.toString().length === 0
}

/** True when the selection is a caret with no text after it in the element. */
export function caretAtEnd(el: HTMLElement): boolean {
  const sel = selection()
  if (!sel || !sel.isCollapsed) return false
  const r = sel.getRangeAt(0)
  if (!el.contains(r.endContainer)) return false
  const after = document.createRange()
  after.selectNodeContents(el)
  after.setStart(r.endContainer, r.endOffset)
  return after.toString().length === 0
}

/**
 * The element's HTML on either side of the caret. Partial formatting is kept on both halves. A
 * non-empty selection sits in neither half: it stays as it is, unless `replaceSelection` asks for it
 * to go first, the way what is typed or pasted replaces it. Reading must never change the text: a
 * format command (bold, a colour, a link) fires an input event with the text still selected, and
 * a read that deleted it would take the text with it.
 */
export function splitAtCaret(el: HTMLElement, replaceSelection = false): { before: string; after: string } {
  const sel = selection()
  if (!sel || !el.contains(sel.getRangeAt(0).startContainer)) return { before: el.innerHTML, after: '' }
  const r = sel.getRangeAt(0)
  if (replaceSelection && !r.collapsed) r.deleteContents()
  const serialize = (range: Range) => {
    const box = document.createElement('div')
    box.append(range.cloneContents())
    return box.innerHTML
  }
  const before = document.createRange()
  before.selectNodeContents(el)
  before.setEnd(r.startContainer, r.startOffset)
  const after = document.createRange()
  after.selectNodeContents(el)
  after.setStart(r.endContainer, r.endOffset)
  return { before: serialize(before), after: serialize(after) }
}

/** The caret's own rectangle, or null when it can't be measured (an empty element). */
function caretRect(): DOMRect | null {
  const sel = selection()
  if (!sel) return null
  const r = sel.getRangeAt(0).cloneRange()
  r.collapse(false)
  const rect = r.getBoundingClientRect()
  return rect.height > 0 ? rect : null
}

/** True when the caret sits on the first (`top`) or last (`bottom`) visual line of the element. */
export function caretOnEdgeLine(el: HTMLElement, edge: 'top' | 'bottom'): boolean {
  const rect = caretRect()
  if (!rect) return true
  const all = document.createRange()
  all.selectNodeContents(el)
  const rects = all.getClientRects()
  if (!rects.length) return true
  const line = edge === 'top' ? rects[0] : rects[rects.length - 1]
  const mid = rect.top + rect.height / 2
  return mid >= line.top - 2 && mid <= line.bottom + 2
}

/** Every editable line of the editing surface the element sits in, in reading order. */
function surfaceLines(el: HTMLElement): HTMLElement[] {
  const surface = el.closest<HTMLElement>('.day-card, .board-col, .idea-notes, .social-day') ?? document.body
  return [...surface.querySelectorAll<HTMLElement>('.block-text[contenteditable="true"], .add-line, .add-input')]
}

/**
 * Move the caret to the line above or below this one, into the neighbouring block if it is already
 * on the edge line. Keeps the caret's horizontal position when the browser can tell us where that
 * lands. Returns false when there was nowhere to go, so the key can keep its default meaning.
 */
export function moveCaretVertically(el: HTMLElement, dir: 'up' | 'down'): boolean {
  if (!caretOnEdgeLine(el, dir === 'up' ? 'top' : 'bottom')) return false
  const lines = surfaceLines(el)
  const target = lines[lines.indexOf(el) + (dir === 'up' ? -1 : 1)]
  if (!target) return false
  const x = caretRect()?.left ?? el.getBoundingClientRect().left
  focusLine(target, dir === 'up' ? 'bottom' : 'top', x)
  return true
}

/** Focus a line and land the caret on its top or bottom edge, as near to `x` as possible. */
export function focusLine(target: HTMLElement, edge: 'top' | 'bottom', x?: number) {
  if (target instanceof HTMLInputElement) {
    target.focus()
    const at = edge === 'top' ? 0 : target.value.length
    target.setSelectionRange(at, at)
    return
  }
  target.focus()
  const all = document.createRange()
  all.selectNodeContents(target)
  const rects = all.getClientRects()
  const line = rects.length ? (edge === 'top' ? rects[0] : rects[rects.length - 1]) : null
  const doc = document as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
  }
  if (line && x !== undefined) {
    const y = line.top + line.height / 2
    const px = Math.min(Math.max(x, line.left), line.right - 1)
    let node: Node | undefined
    let offset = 0
    const range = doc.caretRangeFromPoint?.(px, y)
    if (range) {
      node = range.startContainer
      offset = range.startOffset
    } else {
      const pos = doc.caretPositionFromPoint?.(px, y)
      if (pos) {
        node = pos.offsetNode
        offset = pos.offset
      }
    }
    if (node && target.contains(node)) {
      const r = document.createRange()
      r.setStart(node, offset)
      r.collapse(true)
      const sel = window.getSelection()
      sel?.removeAllRanges()
      sel?.addRange(r)
      return
    }
  }
  placeCaret(target, edge === 'top' ? 0 : 'end')
}
