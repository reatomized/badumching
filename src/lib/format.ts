/** Inline formatting shared by the floating selection bar and a page's toolbar. */

export const COLORS = [
  { name: 'Default', value: 'inherit' },
  { name: 'Gray', value: '#8a8577' },
  { name: 'Red', value: '#e5484d' },
  { name: 'Amber', value: '#d97706' },
  { name: 'Green', value: '#30a46c' },
  { name: 'Blue', value: '#3b82f6' },
  { name: 'Purple', value: '#8b5cf6' },
  { name: 'Pink', value: '#e93d82' },
]

/** Editable text the formatting commands act on: block text and table cells. */
export const EDITABLE = '.block-text[contenteditable="true"], .cell[contenteditable="true"]'

const elementOf = (node: Node | null | undefined): Element | null =>
  node instanceof Element ? node : (node?.parentElement ?? null)

/** The editable element a node sits in, if any. */
export const editableHost = (node: Node | null | undefined): HTMLElement | null =>
  elementOf(node)?.closest<HTMLElement>(EDITABLE) ?? null

/** The current selection's range when it sits in editable text. */
export function editableRange(): { range: Range; host: HTMLElement } | null {
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0) return null
  const range = sel.getRangeAt(0)
  const host = editableHost(range.commonAncestorContainer)
  return host ? { range, host } : null
}

/**
 * Run a browser editing command on the selection (or, collapsed, on what is typed next). A colour
 * has to be a style; everything else is a tag (<b>, <i>), and the setting goes back afterwards so
 * the browser's own ⌘B and ⌘I, which use whatever it was last, keep making tags too.
 */
export function exec(name: string, value?: string) {
  const styled = name === 'foreColor'
  if (styled) document.execCommand('styleWithCSS', false, 'true')
  document.execCommand(name, false, value)
  if (styled) document.execCommand('styleWithCSS', false, 'false')
}

/** The link the selection sits in. */
export const anchorAt = (node: Node | null | undefined): HTMLAnchorElement | null =>
  elementOf(node)?.closest('a') ?? null

export interface FormatState {
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  code: boolean
  link: boolean
}

/** What formatting is on at the selection, for lit-up toolbar buttons. */
export function formatState(): FormatState {
  const at = editableRange()
  const node = at?.range.startContainer
  const el = elementOf(node)
  const q = (cmd: string) => {
    try {
      return document.queryCommandState(cmd)
    } catch {
      return false
    }
  }
  return {
    bold: !!at && q('bold'),
    italic: !!at && q('italic'),
    underline: !!at && q('underline'),
    strike: !!at && q('strikeThrough'),
    code: !!at && !!el?.closest('code') && at.host.contains(el.closest('code')!),
    link: !!at && !!anchorAt(node) && at.host.contains(anchorAt(node)!),
  }
}

/** Inline code has no browser command: wrap the selection in <code>, or take the code it touches off. */
export function toggleCode() {
  const at = editableRange()
  if (!at) return
  const { range, host } = at
  const sel = window.getSelection()!
  const around = elementOf(range.startContainer)?.closest('code')
  const codes =
    around && host.contains(around) ? [around] : [...host.querySelectorAll('code')].filter((c) => range.intersectsNode(c))
  if (codes.length) {
    const first = codes[0].firstChild
    const last = codes[codes.length - 1].lastChild
    for (const c of codes) c.replaceWith(...c.childNodes)
    if (first && last) {
      range.setStartBefore(first)
      range.setEndAfter(last)
      sel.removeAllRanges()
      sel.addRange(range)
    }
    host.dispatchEvent(new Event('input', { bubbles: true }))
    return
  }
  if (range.collapsed) return
  const wrap = document.createElement('code')
  try {
    // Wrapping in place keeps whatever formatting already surrounds the selection.
    range.surroundContents(wrap)
    sel.removeAllRanges()
    sel.addRange(range)
    host.dispatchEvent(new Event('input', { bubbles: true }))
  } catch {
    // The selection cuts across other formatting: rebuild it as one code run instead.
    const box = document.createElement('div')
    box.append(range.cloneContents())
    box.querySelectorAll('code').forEach((c) => c.replaceWith(...c.childNodes))
    document.execCommand('insertHTML', false, `<code>${box.innerHTML}</code>`)
  }
}

/** Put a saved selection back into its editable element so a command can act on it. */
export function restoreRange(range: Range | null) {
  const sel = window.getSelection()
  if (!range || !sel) return
  editableHost(range.startContainer)?.focus()
  sel.removeAllRanges()
  sel.addRange(range)
}
