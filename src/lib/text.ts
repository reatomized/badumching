/** Block text is stored as inline HTML (bold, italic, colour spans); this is what a person reads. */
export function plainText(html: string): string {
  const el = document.createElement('div')
  el.innerHTML = html
  return (el.textContent ?? '').replace(/\s+/g, ' ').trim()
}

/** A block's HTML as text that keeps its line breaks: what a post looks like pasted somewhere else. */
export function multilineText(html: string): string {
  const el = document.createElement('div')
  el.innerHTML = html.replace(/<br\s*\/?>/gi, '\n')
  return (el.textContent ?? '')
    .split('\n')
    .map((line) => line.replace(/[ \t ]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Characters of text in a block's HTML, the way a caret counts them. */
export function textLength(html: string): number {
  const el = document.createElement('div')
  el.innerHTML = html
  return (el.textContent ?? '').length
}

/** True when the HTML holds nothing to read: empty, whitespace, or a stray line break. */
export function isBlankHtml(html: string): boolean {
  if (!html) return true
  const el = document.createElement('div')
  el.innerHTML = html
  return !(el.textContent ?? '').replace(/\u00a0/g, ' ').trim()
}

/** True for a bare URL pasted on its own ("https://…" or "www.…", no spaces). */
export const looksLikeUrl = (s: string): boolean => /^(https?:\/\/|www\.)\S+$/i.test(s.trim())

/** Adds https:// when the scheme is missing; refuses anything that isn't web or mail. */
export function normalizeUrl(raw: string): string | null {
  const v = raw.trim()
  if (!v) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : 'https://' + v
  return /^(https?:|mailto:)/i.test(withScheme) ? withScheme : null
}
