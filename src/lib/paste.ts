import type { Block, BlockType } from './types'
import { normalizeUrl } from './text'

/**
 * What the clipboard turns into: headings, paragraphs, bullets, numbered items and to-dos, nested as
 * they were, with bold/italic/strike/underline/code/links/colour kept and everything else (fonts,
 * sizes, backgrounds, images, scripts) left behind. Works for Google Docs, Word, Notion, Apple Notes,
 * web pages, this app's own blocks, and plain text with Markdown-ish prefixes.
 */
export interface Pasted {
  type: BlockType
  /** Inline HTML in the same dialect the editor stores. */
  text: string
  done?: boolean
  children?: Pasted[]
  /** Images: where the picture is. */
  src?: string
  /** Tables: cell HTML by row, every row the same length. */
  rows?: string[][]
  header?: boolean
}

const BLOCK_TYPES: BlockType[] = ['todo', 'bullet', 'number', 'toggle', 'h1', 'h2', 'text', 'image', 'table', 'rule', 'calendar']

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escAttr = (s: string) => esc(s).replace(/"/g, '&quot;')

/** Elements that start a new line of their own. */
const BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'center', 'dd', 'details', 'dialog', 'div', 'dl', 'dt',
  'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header',
  'hgroup', 'hr', 'img', 'li', 'main', 'nav', 'ol', 'p', 'picture', 'pre', 'section', 'summary', 'table',
  'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul',
])
const BLOCK_SELECTOR = [...BLOCK_TAGS].join(',')

/** Elements whose contents never make it into a block. */
const DROP_TAGS = new Set([
  'area', 'audio', 'base', 'button', 'canvas', 'embed', 'head', 'iframe', 'input', 'link', 'map',
  'meta', 'noscript', 'object', 'script', 'select', 'source', 'style', 'svg', 'template',
  'textarea', 'title', 'video',
])

/** A picture the page can show: a web address or embedded data. Tracking pixels and icons are not. */
function imageSrc(img: Element): string | null {
  const raw = img.getAttribute('src') ?? ''
  const w = Number(img.getAttribute('width') || 0)
  const h = Number(img.getAttribute('height') || 0)
  if ((w && w < 24) || (h && h < 24)) return null
  if (/^data:image\//i.test(raw)) return raw
  if (/^\/\//.test(raw)) return 'https:' + raw
  return /^https?:\/\//i.test(raw) ? raw : null
}

interface Fmt {
  b?: boolean
  i?: boolean
  s?: boolean
  u?: boolean
  code?: boolean
  link?: boolean
}

const probe = () => document.createElement('span')

/**
 * A text colour worth keeping: none of the near-black or near-white defaults every app writes on
 * every span (the page's own colour serves for those), and nothing see-through.
 */
function usableColor(raw: string): string | null {
  if (!raw) return null
  const p = probe()
  p.style.color = raw
  const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(p.style.color)
  if (!m) return null
  const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const alpha = m[4] === undefined ? 1 : Number(m[4])
  if (alpha < 0.5) return null
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
  const chroma = Math.max(r, g, b) - Math.min(r, g, b)
  if (chroma < 40 && (lum < 0.3 || lum > 0.85)) return null
  const hex = (n: number) => n.toString(16).padStart(2, '0')
  return `#${hex(r)}${hex(g)}${hex(b)}`
}

const collapse = (s: string) => s.replace(/[\t\n\r ]+/g, ' ').replace(/\u00a0/g, ' ')

/** Inline HTML for a node and everything inside it, in the editor's own dialect. */
function inlineHtml(node: Node, fmt: Fmt, pre = false): string {
  if (node.nodeType === Node.TEXT_NODE) {
    const data = (node as Text).data
    return pre ? esc(data).replace(/\n/g, '<br>') : esc(collapse(data))
  }
  if (!(node instanceof Element)) return ''
  const tag = node.tagName.toLowerCase()
  if (DROP_TAGS.has(tag) || tag === 'img') return ''
  if (tag === 'br') return '<br>'
  const styleAttr = node.getAttribute('style') ?? ''
  // Word writes its list markers in a span it asks everyone to ignore.
  if (/mso-list:\s*ignore/i.test(styleAttr)) return ''
  const style = (node as HTMLElement).style
  const weight = style.fontWeight
  const bold =
    tag === 'b' || tag === 'strong'
      ? !/^(normal|lighter|[1-5]\d\d)$/.test(weight)
      : /^(bold|bolder|[6-9]\d\d)$/.test(weight)
  const italic = tag === 'i' || tag === 'em' || /italic|oblique/.test(style.fontStyle)
  const deco = style.textDecorationLine || style.textDecoration
  const strike = tag === 's' || tag === 'strike' || tag === 'del' || /line-through/.test(deco)
  const href = tag === 'a' ? normalizeUrl(node.getAttribute('href') ?? '') : null
  const inLink = fmt.link || !!href
  const underline = tag === 'u' || tag === 'ins' || (/underline/.test(deco) && !inLink)
  const code =
    tag === 'code' || tag === 'kbd' || tag === 'samp' || tag === 'tt' ||
    /mono|courier|consolas|menlo|monaco/i.test(style.fontFamily)
  const color = inLink ? null : usableColor(style.color)
  const next: Fmt = {
    b: fmt.b || bold,
    i: fmt.i || italic,
    s: fmt.s || strike,
    u: fmt.u || underline,
    code: fmt.code || code,
    link: inLink,
  }
  let inner = [...node.childNodes].map((c) => inlineHtml(c, next, pre || tag === 'pre')).join('')
  if (!inner) return ''
  if (code && !fmt.code) inner = `<code>${inner}</code>`
  if (underline && !fmt.u) inner = `<u>${inner}</u>`
  if (strike && !fmt.s) inner = `<s>${inner}</s>`
  if (italic && !fmt.i) inner = `<i>${inner}</i>`
  if (bold && !fmt.b) inner = `<b>${inner}</b>`
  if (color) inner = `<span style="color:${color}">${inner}</span>`
  if (href) inner = `<a href="${escAttr(href)}">${inner}</a>`
  return inner
}

/** Trim whitespace and stray line breaks off both ends of a run of inline HTML. */
function trimHtml(html: string): string {
  const box = document.createElement('div')
  box.innerHTML = html
  const edge = (last: boolean) => {
    for (;;) {
      const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
      let node: Node | null = null
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (n.nodeType === Node.TEXT_NODE || (n as Element).tagName === 'BR') {
          node = n
          if (!last) break
        }
      }
      if (!node) return
      if (node.nodeType !== Node.TEXT_NODE) {
        // A line break on the edge.
        const parent = node.parentNode
        node.parentNode?.removeChild(node)
        dropEmpty(parent)
        continue
      }
      const text = node as Text
      const trimmed = last ? text.data.replace(/[\s ]+$/, '') : text.data.replace(/^[\s ]+/, '')
      if (trimmed) {
        text.data = trimmed
        return
      }
      const parent = text.parentNode
      text.parentNode?.removeChild(text)
      dropEmpty(parent)
    }
  }
  const dropEmpty = (node: Node | null) => {
    while (node && node !== box && !node.hasChildNodes()) {
      const up = node.parentNode
      up?.removeChild(node)
      node = up
    }
  }
  edge(false)
  edge(true)
  return box.innerHTML
}

const blank = (html: string) => {
  const box = document.createElement('div')
  box.innerHTML = html
  return !(box.textContent ?? '').replace(/\u00a0/g, ' ').trim()
}

const inlineOf = (el: Node, pre = false) =>
  trimHtml([...el.childNodes].map((c) => inlineHtml(c, {}, pre)).join(''))

const hasBlockChildren = (el: Element) => el.querySelector(BLOCK_SELECTOR) !== null

/** Take a to-do marker off the front of a line: "[ ] ", "[x] ", ☐, ☑. */
function takeCheckbox(html: string): { html: string; done?: boolean } {
  const box = document.createElement('div')
  box.innerHTML = html
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT)
  const first = walker.nextNode() as Text | null
  if (!first) return { html }
  const m = /^\s*(?:\[( |x|X)\]|(☐)|([☑☒✓✔]))\s*/.exec(first.data)
  if (!m) return { html }
  first.data = first.data.slice(m[0].length)
  return { html: trimHtml(box.innerHTML), done: m[1] !== undefined ? m[1] !== ' ' : m[3] !== undefined }
}

/** One list item: its own text, a checkbox if it has one, and any list nested inside it. */
function listItem(li: Element, type: BlockType): Pasted {
  let done: boolean | undefined
  if (li.getAttribute('role') === 'checkbox') done = li.getAttribute('aria-checked') === 'true'
  const box = li.querySelector('input[type="checkbox"]')
  if (box && box.closest('li') === li) done = box.hasAttribute('checked')
  const parts: string[] = []
  let run = ''
  const children: Pasted[] = []
  const flush = () => {
    if (!blank(run)) parts.push(trimHtml(run))
    run = ''
  }
  for (const child of [...li.childNodes]) {
    if (child instanceof Element) {
      const tag = child.tagName.toLowerCase()
      if (tag === 'ul' || tag === 'ol') {
        flush()
        walkList(child, children, tag === 'ol' ? 'number' : 'bullet')
        continue
      }
      if (BLOCK_TAGS.has(tag)) {
        flush()
        if (hasBlockChildren(child)) {
          const inner: Pasted[] = []
          walk(child, inner)
          for (const p of inner) {
            if (!parts.length && !p.children) parts.push(p.text)
            else children.push(p)
          }
        } else {
          const html = inlineOf(child)
          if (html) parts.push(html)
        }
        continue
      }
    }
    run += inlineHtml(child, {})
  }
  flush()
  const taken = takeCheckbox(parts.join('<br>'))
  if (taken.done !== undefined) done = taken.done
  const item: Pasted = { type: done !== undefined ? 'todo' : type, text: taken.html }
  if (done !== undefined) item.done = done
  if (children.length) item.children = children
  return item
}

/**
 * A list: items in order, nested lists under the item before them. Google Docs puts a nested list
 * beside its parent item rather than inside it, and labels every item with `aria-level`, so both
 * shapes are read.
 */
function walkList(list: Element, out: Pasted[], type: BlockType) {
  const stack: { items: Pasted[]; last?: Pasted }[] = [{ items: out }]
  const top = () => stack[stack.length - 1]
  for (const child of [...list.children]) {
    const tag = child.tagName.toLowerCase()
    if (tag === 'li') {
      const level = Number.parseInt(child.getAttribute('aria-level') ?? '', 10)
      if (!Number.isNaN(level)) {
        const depth = Math.max(0, level - 1)
        while (depth < stack.length - 1) stack.pop()
        if (depth > stack.length - 1 && top().last) {
          const parent = top().last!
          parent.children ??= []
          stack.push({ items: parent.children })
        }
      }
      const item = listItem(child, type)
      top().items.push(item)
      top().last = item
    } else if (tag === 'ul' || tag === 'ol') {
      const parent = top().last
      const into = parent ? (parent.children ??= []) : top().items
      walkList(child, into, tag === 'ol' ? 'number' : 'bullet')
    } else {
      walk(child, top().items)
    }
  }
}

/** A Word list paragraph: the marker says whether it is numbered, its style says how deep it sits. */
function wordListItem(p: Element): Pasted & { level: number } {
  const marker = p.querySelector('[style*="mso-list"]')?.textContent?.trim() ?? ''
  const numbered = /^(\d+|[a-z]|[ivx]+)[.)]/i.test(marker)
  const level = Number.parseInt(/level(\d)/.exec(p.getAttribute('style') ?? '')?.[1] ?? '1', 10)
  const taken = takeCheckbox(inlineOf(p))
  const item: Pasted & { level: number } = {
    type: taken.done !== undefined ? 'todo' : numbered ? 'number' : 'bullet',
    text: taken.html,
    level,
  }
  if (taken.done !== undefined) item.done = taken.done
  return item
}

/** A block copied out of this app: its kind is in the class list, its check state on the row. */
function ownBlock(textEl: Element): Pasted {
  const type = BLOCK_TYPES.find((t) => textEl.classList.contains(t)) ?? 'text'
  const item: Pasted = { type, text: inlineOf(textEl) }
  if (type === 'todo') item.done = textEl.closest('li.block')?.classList.contains('done') ?? false
  if (type === 'image') {
    const img = textEl.closest('li.block')?.querySelector('img')
    const src = img && imageSrc(img)
    if (src) item.src = src
    else item.type = 'text'
  }
  return item
}

/** A table block: its rows padded to the same width, the first one a header when it was made of <th>s. */
function tableBlock(table: Element): Pasted | null {
  const rows: string[][] = []
  let header = false
  const trs = [...table.querySelectorAll('tr')].filter((tr) => tr.closest('table') === table)
  for (const tr of trs) {
    const cells = [...tr.querySelectorAll('td, th')].filter((c) => c.closest('tr') === tr)
    if (!cells.length) continue
    if (!rows.length && cells.every((c) => c.tagName === 'TH')) header = true
    rows.push(cells.map((c) => cellHtml(c)))
  }
  if (!rows.length) return null
  const width = Math.max(...rows.map((r) => r.length))
  for (const r of rows) while (r.length < width) r.push('')
  const item: Pasted = { type: 'table', text: '', rows }
  if (header) item.header = true
  return item
}

/** What a cell holds, as one run of inline HTML (its paragraphs on separate lines). */
function cellHtml(cell: Element): string {
  if (!hasBlockChildren(cell)) return inlineOf(cell)
  const inner: Pasted[] = []
  walk(cell, inner)
  return inner.map((p) => p.text).filter((t) => !blank(t)).join('<br>')
}

/** A figure: its picture with the caption underneath, or just whatever text it held. */
function figureBlock(figure: Element, out: Pasted[]) {
  const img = figure.querySelector('img')
  const src = img && imageSrc(img)
  if (!src) {
    walk(figure, out)
    return
  }
  const cap = figure.querySelector('figcaption')
  out.push({ type: 'image', text: cap ? inlineOf(cap) : '', src })
}

/** Walk an element's children, cutting them into blocks. */
function walk(el: Node, out: Pasted[]) {
  let run = ''
  const wordLast: Pasted[] = []
  const flush = () => {
    if (!blank(run)) out.push({ type: 'text', text: trimHtml(run) })
    run = ''
  }
  for (const child of [...el.childNodes]) {
    if (!(child instanceof Element)) {
      if (child.nodeType === Node.TEXT_NODE) run += inlineHtml(child, {})
      continue
    }
    const tag = child.tagName.toLowerCase()
    if (DROP_TAGS.has(tag)) continue
    if (child.classList.contains('block-text')) {
      flush()
      out.push(ownBlock(child))
      continue
    }
    if (/^h[1-6]$/.test(tag)) {
      flush()
      const html = inlineOf(child)
      if (html) out.push({ type: tag === 'h1' ? 'h1' : 'h2', text: html })
      continue
    }
    if (tag === 'ul' || tag === 'ol') {
      flush()
      walkList(child, out, tag === 'ol' ? 'number' : 'bullet')
      continue
    }
    if (tag === 'li') {
      flush()
      out.push(listItem(child, 'bullet'))
      continue
    }
    if (tag === 'pre') {
      flush()
      const html = inlineOf(child, true)
      if (html) out.push({ type: 'text', text: /^<code>/.test(html) ? html : `<code>${html}</code>` })
      continue
    }
    if (tag === 'table') {
      flush()
      const table = tableBlock(child)
      if (table) out.push(table)
      continue
    }
    if (tag === 'img') {
      flush()
      const src = imageSrc(child)
      if (src) out.push({ type: 'image', text: '', src })
      continue
    }
    if (tag === 'picture') {
      flush()
      const img = child.querySelector('img')
      const src = img && imageSrc(img)
      if (src) out.push({ type: 'image', text: '', src })
      continue
    }
    if (tag === 'figure') {
      flush()
      figureBlock(child, out)
      continue
    }
    if (tag === 'hr') {
      flush()
      out.push({ type: 'rule', text: '' })
      continue
    }
    if (tag === 'br') {
      run += '<br>'
      continue
    }
    // An inline wrapper around whole lines (Google Docs wraps its every copy in a <b>): look inside.
    if (!BLOCK_TAGS.has(tag) && hasBlockChildren(child)) {
      flush()
      walk(child, out)
      continue
    }
    if (BLOCK_TAGS.has(tag)) {
      flush()
      if (tag === 'p' && /MsoListParagraph/.test(child.className)) {
        const { level, ...item } = wordListItem(child)
        const parent = level > 1 ? wordLast[level - 2] : undefined
        if (parent) (parent.children ??= []).push(item)
        else out.push(item)
        wordLast.length = level - 1
        wordLast[level - 1] = item
        continue
      }
      if (hasBlockChildren(child)) {
        walk(child, out)
      } else {
        const html = inlineOf(child)
        if (html) out.push({ type: 'text', text: html })
      }
      continue
    }
    run += inlineHtml(child, {})
  }
  flush()
}

/** Blocks copied out of this app keep their kinds and nesting. */
function ownBlocks(root: Element): Pasted[] | null {
  const rows = [...root.querySelectorAll('li.block')].filter((li) => !li.parentElement?.closest('li.block'))
  if (!rows.length) return null
  const item = (li: Element): Pasted => {
    if (li.classList.contains('type-rule')) return { type: 'rule', text: '' }
    if (li.classList.contains('type-calendar')) return { type: 'calendar', text: '' }
    const table = li.querySelector(':scope > .block-row table')
    if (table && li.classList.contains('type-table')) return tableBlock(table) ?? { type: 'text', text: '' }
    const textEl = li.querySelector(':scope > .block-row .block-text')
    const block: Pasted = textEl ? ownBlock(textEl) : { type: 'text', text: '' }
    const nested = li.querySelector(':scope > .nest-children > .todos, :scope > .toggle-children > .todos')
    if (nested) {
      const children = [...nested.children].filter((c) => c.matches('li.block')).map(item)
      if (children.length) block.children = children
    }
    return block
  }
  return rows.map(item)
}

/**
 * Blocks as clipboard content: HTML in this app's own markup (so a paste back in keeps kinds and
 * nesting, and other apps get real lists and tables), and plain text with Markdown-ish prefixes.
 */
export function serializeBlocks(blocks: Block[]): { html: string; text: string } {
  const li = (b: Block): string => {
    const body =
      b.type === 'rule'
        ? '<hr>'
        : b.type === 'calendar'
        ? '<div class="cal">Calendar</div>'
        : b.type === 'table'
        ? `<table>${(b.rows ?? [])
            .map((row, r) => `<tr>${row.map((c) => (b.header && r === 0 ? `<th>${c}</th>` : `<td>${c}</td>`)).join('')}</tr>`)
            .join('')}</table>`
        : `${b.type === 'image' && b.src ? `<img src="${escAttr(b.src)}">` : ''}<div class="block-text ${b.type}">${b.text}</div>`
    const kids = b.children?.length ? `<div class="nest-children"><ul class="todos">${b.children.map(li).join('')}</ul></div>` : ''
    return `<li class="block type-${b.type}${b.done ? ' done' : ''}"><div class="block-row">${body}</div>${kids}</li>`
  }
  const plain = (b: Block, depth: number): string[] => {
    const pad = '  '.repeat(depth)
    const t = (html: string) => {
      const box = document.createElement('div')
      box.innerHTML = html.replace(/<br\s*\/?>/gi, '\n')
      return box.textContent ?? ''
    }
    const line =
      b.type === 'todo' ? `[${b.done ? 'x' : ' '}] ${t(b.text)}`
      : b.type === 'bullet' ? `- ${t(b.text)}`
      : b.type === 'number' ? `1. ${t(b.text)}`
      : b.type === 'h1' ? `# ${t(b.text)}`
      : b.type === 'h2' ? `## ${t(b.text)}`
      : b.type === 'table' ? (b.rows ?? []).map((row) => row.map(t).join('\t')).join('\n' + pad)
      : b.type === 'image' ? t(b.text) || '[image]'
      : b.type === 'rule' ? '---'
      : b.type === 'calendar' ? '[calendar]'
      : t(b.text)
    return [pad + line, ...(b.children ?? []).flatMap((c) => plain(c, depth + 1))]
  }
  return {
    html: `<ul class="todos">${blocks.map(li).join('')}</ul>`,
    text: blocks.flatMap((b) => plain(b, 0)).join('\n'),
  }
}

/** Blocks from the clipboard's HTML flavour. */
export function parseHtml(html: string): Pasted[] {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const own = ownBlocks(doc.body)
  if (own) return own
  const out: Pasted[] = []
  walk(doc.body, out)
  return out
}

/** Links in plain text become links. */
const linkify = (escaped: string) =>
  escaped.replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g, '<a href="$1">$1</a>')

const MD_BLOCK = /^\s{0,3}(#{1,6}\s|[-*+]\s+\S|\d+[.)]\s+\S|[-*+]?\s*\[[ xX]\]\s|>\s?\S|```|~~~|\|.*\||(-{3,}|\*{3,}|_{3,})\s*$)/
const MD_INLINE = /\*\*[^*\n]+\*\*|(^|[^\w*])\*[^*\s][^*\n]*\*(?![\w*])|(^|[^\w])_[^_\s][^_\n]*_(?![\w])|~~[^~\n]+~~|`[^`\n]+`|!?\[[^\]\n]+\]\([^)\n]+\)/

/** True when text reads as Markdown: some structure or inline marks, not just lines of prose. */
export function looksLikeMarkdown(text: string): boolean {
  const lines = text.split(/\r?\n/)
  const structure = lines.filter((l) => MD_BLOCK.test(l)).length
  if (structure >= 2) return true
  const inline = lines.some((l) => MD_INLINE.test(l))
  return inline || (structure >= 1 && /^\s{0,3}(#{1,6}\s|```|~~~|\|)/m.test(text))
}

/** A stand-in for a piece of finished HTML while the marks around it are still being read. */
// The control character is the point: nothing a person pastes contains it.
// oxlint-disable-next-line no-control-regex
const HELD = /\u0001(\d+)\u0001/g

/**
 * Inline Markdown on already-escaped text: code spans, links and images, bold, italic, strike.
 * Code and links are set aside first so nothing inside them is read as a mark.
 */
function inlineMarkdown(escaped: string): string {
  const held: string[] = []
  const hold = (html: string) => `\u0001${held.push(html) - 1}\u0001`
  let s = escaped
    // Backslash-escaped marks stand for themselves.
    .replace(/\\([\\`*_{}[\]()#+\-.!~|>])/g, (_, ch: string) => hold(ch))
    .replace(/`([^`\n]+)`/g, (_, code: string) => hold(`<code>${code}</code>`))
    .replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, alt: string, href: string) => {
      const url = normalizeUrl(href)
      return url ? hold(`<a href="${escAttr(url)}">${alt || url}</a>`) : alt
    })
    .replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, label: string, href: string) => {
      const url = normalizeUrl(href)
      return url ? hold(`<a href="${escAttr(url)}">${label}</a>`) : label
    })
    .replace(/&lt;(https?:\/\/[^\s&]+)&gt;/g, (_, href: string) => hold(`<a href="${escAttr(href)}">${href}</a>`))
  s = linkify(s)
  s = s
    .replace(/\*\*\*(?=\S)([\s\S]*?\S)\*\*\*/g, '<b><i>$1</i></b>')
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^\w])__(?=\S)([\s\S]*?\S)__(?![\w])/g, '$1<b>$2</b>')
    .replace(/\*(?=\S)([^*]*?\S)\*/g, '<i>$1</i>')
    .replace(/(^|[^\w])_(?=\S)([^_]*?\S)_(?![\w])/g, '$1<i>$2</i>')
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<s>$1</s>')
  return s.replace(HELD, (_, i: string) => held[Number(i)])
}

const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/
const TABLE_ROW = /^\s*\|.*\|\s*$/

/**
 * Cells of a Markdown table row, outer pipes dropped, escaped pipes kept. Scanned by hand rather
 * than split on a lookbehind: iOS Safari before 16.4 can't parse that, and a syntax error anywhere
 * in the bundle is a blank screen.
 */
const cells = (line: string): string[] => {
  const inner = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  const out: string[] = []
  let cell = ''
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]
    if (ch === '\\' && inner[i + 1] === '|') {
      cell += '\\|'
      i++
    } else if (ch === '|') {
      out.push(cell)
      cell = ''
    } else {
      cell += ch
    }
  }
  out.push(cell)
  return out.map((c) => c.trim())
}

/**
 * Blocks from plain text. Markdown is read in full when the text reads as Markdown (headings,
 * lists, task lists, quotes, fenced code, tables, images, links and inline marks; paragraphs
 * separated by blank lines are joined across their wrapped lines). Text that is just lines gets
 * one block per line, with the same list and heading prefixes understood and links made live.
 */
export function parseText(text: string): Pasted[] {
  const md = looksLikeMarkdown(text)
  const wraps = md && /\n[ \t]*\n/.test(text)
  const inline = (raw: string) => (md ? inlineMarkdown(esc(raw)) : linkify(esc(raw)))
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const out: Pasted[] = []
  const stack: { indent: number; item: Pasted }[] = []
  /** Wrapped lines of the paragraph being gathered. */
  let para: string[] = []
  const place = (item: Pasted, indent: number) => {
    while (stack.length && indent <= stack[stack.length - 1].indent) stack.pop()
    const parent = stack[stack.length - 1]?.item
    if (parent) (parent.children ??= []).push(item)
    else out.push(item)
  }
  const flushPara = () => {
    if (!para.length) return
    place({ type: 'text', text: inline(para.join(' ')) }, 0)
    para = []
  }

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    if (!raw.trim()) {
      // A blank line ends the paragraph and the list it may have followed.
      flushPara()
      stack.length = 0
      continue
    }
    const indent = /^[ \t]*/.exec(raw)![0].replace(/\t/g, '  ').length
    const line = raw.trim()

    if (md && /^(```|~~~)/.test(line)) {
      flushPara()
      const fence = line.slice(0, 3)
      const code: string[] = []
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence); i++) code.push(lines[i])
      if (code.length) place({ type: 'text', text: `<code>${code.map(esc).join('<br>')}</code>` }, indent)
      continue
    }
    if (md && TABLE_ROW.test(line)) {
      flushPara()
      const rows: string[][] = [cells(line)]
      let header = false
      let j = i + 1
      if (j < lines.length && TABLE_RULE.test(lines[j]) && lines[j].includes('-')) {
        header = true
        j++
      }
      for (; j < lines.length && lines[j].includes('|') && lines[j].trim(); j++) rows.push(cells(lines[j]))
      i = j - 1
      const width = Math.max(...rows.map((r) => r.length))
      const item: Pasted = { type: 'table', text: '', rows: rows.map((r) => [...r, ...Array(width - r.length).fill('')].map(inline)) }
      if (header) item.header = true
      place(item, indent)
      continue
    }
    // A line of dashes is a divider anywhere; stars and underscores only where the text reads as Markdown.
    if (/^-{3,}$/.test(line) || (md && /^(\*{3,}|_{3,})$/.test(line))) {
      flushPara()
      place({ type: 'rule', text: '' }, indent)
      continue
    }
    let m: RegExpExecArray | null
    if (md && (m = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/.exec(line))) {
      flushPara()
      const src = /^data:image\//i.test(m[2]) ? m[2] : normalizeUrl(m[2])
      if (src && /^(https?:|data:)/i.test(src)) place({ type: 'image', text: inline(m[1]), src }, indent)
      else place({ type: 'text', text: inline(m[1]) }, indent)
      continue
    }

    let type: BlockType = 'text'
    let body = line
    let done: boolean | undefined
    if ((m = /^(?:[-*+•▪◦‣–—]\s+)?\[( |x|X)\]\s+(.*)$/.exec(line))) {
      type = 'todo'
      done = m[1] !== ' '
      body = m[2]
    } else if ((m = /^(?:[-*+•▪◦‣–—]\s+)?([☐☑☒✓✔])\s+(.*)$/.exec(line))) {
      type = 'todo'
      done = m[1] !== '☐'
      body = m[2]
    } else if ((m = /^[-*+•▪◦‣]\s+(.*)$/.exec(line))) {
      type = 'bullet'
      body = m[1]
    } else if ((m = /^\d+[.)]\s+(.*)$/.exec(line))) {
      type = 'number'
      body = m[1]
    } else if ((m = /^#\s+(.*?)\s*#*$/.exec(line))) {
      type = 'h1'
      body = m[1]
    } else if ((m = /^#{2,6}\s+(.*?)\s*#*$/.exec(line))) {
      type = 'h2'
      body = m[1]
    } else if ((m = /^>\s?(.*)$/.exec(line))) {
      body = m[1].replace(/^(>\s?)+/, '')
      if (wraps && !stack.length) {
        // A quote wraps like any paragraph.
        para.push(body)
        continue
      }
    } else if (wraps && !stack.length) {
      // Prose: wrapped lines of one paragraph, until a blank line or something structured.
      para.push(line)
      continue
    }
    flushPara()
    const item: Pasted = { type, text: inline(body) }
    if (done !== undefined) item.done = done
    place(item, indent)
    if (type === 'todo' || type === 'bullet' || type === 'number') stack.push({ indent, item })
  }
  flushPara()
  return out
}

/** True when HTML brought nothing the plain text lacks: lines of text, coloured at most. */
function plainish(blocks: Pasted[]): boolean {
  return blocks.every((b) => b.type === 'text' && !b.children && !/<(b|i|u|s|a|code)\b/i.test(b.text))
}

/**
 * A paste kept together as one block's inline HTML, line breaks and all: a post is one piece of
 * writing, not a list. Formatting (bold, links) is kept when the clipboard has it; plain text keeps
 * its own lines, blank lines included, with runs of blank lines settled to one. Null when the paste
 * holds something a single block cannot (a picture, a table, nested lines).
 */
export function asOneBlock(data: DataTransfer): string | null {
  const html = data.getData('text/html')
  const text = data.getData('text/plain')
  const tidy = (s: string) =>
    s
      .replace(/(?:<br>\s*){3,}/g, '<br><br>')
      .replace(/^(?:<br>)+|(?:<br>)+$/g, '')
      .trim()
  if (html) {
    const blocks = parseHtml(html)
    if (blocks.some((b) => b.type === 'image' || b.type === 'table' || b.type === 'calendar' || b.children?.length)) return null
    if (blocks.length && !plainish(blocks)) return tidy(blocks.map((b) => b.text).join('<br><br>'))
  }
  if (!text) return null
  return tidy(
    text
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) => linkify(esc(line.trim())))
      .join('<br>'),
  )
}

/** Blocks from a paste: the HTML flavour when there is one worth reading, plain text otherwise. */
export function parseClipboard(data: DataTransfer): Pasted[] {
  const html = data.getData('text/html')
  const text = data.getData('text/plain')
  if (html) {
    const blocks = parseHtml(html)
    // A code editor copies Markdown as coloured lines of source; the text itself reads better.
    if (blocks.length && !(text && plainish(blocks) && looksLikeMarkdown(text))) return blocks
  }
  return text ? parseText(text) : []
}
