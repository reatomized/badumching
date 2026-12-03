/**
 * Block text is inline HTML that syncs between devices, and pastes and agent tools write it too, so
 * it is untrusted wherever it is rendered or parsed.
 */

/**
 * A `<div>` holding `html`, parsed in a document with no browsing context: its scripts never run
 * and its images never load (an `<img onerror>` in a div of the live page would run). Read it,
 * never attach it.
 */
export function inertElement(html: string): HTMLDivElement {
	const el = inertDocument().createElement('div')
	el.innerHTML = html
	return el
}

let inert: Document | undefined
const inertDocument = () => (inert ??= document.implementation.createHTMLDocument(''))

/** Formatting the editor, paste and import produce. Other elements give up their tag, keep their text. */
const KEEP = new Set([
	'A',
	'B',
	'BR',
	'CODE',
	'DEL',
	'DIV',
	'EM',
	'FONT',
	'I',
	'INS',
	'MARK',
	'P',
	'S',
	'SMALL',
	'SPAN',
	'STRIKE',
	'STRONG',
	'SUB',
	'SUP',
	'U',
])

/** Elements whose content is code, markup or a form control, not text: dropped with what they hold. */
const DROP = new Set([
	'BASE',
	'BUTTON',
	'EMBED',
	'FORM',
	'FRAME',
	'FRAMESET',
	'IFRAME',
	'IMG',
	'INPUT',
	'LINK',
	'MATH',
	'META',
	'NOSCRIPT',
	'OBJECT',
	'SCRIPT',
	'SELECT',
	'STYLE',
	'SVG',
	'TEMPLATE',
	'TEXTAREA',
	'VIDEO',
	'AUDIO',
])

/** The style properties text formatting uses: colour and highlight. */
const STYLES = ['color', 'background-color'] as const

const SAFE_HREF = /^(https?:|mailto:)/i
/** A CSS value with no function call, so no `url(…)` or `expression(…)`. */
const PLAIN_CSS_VALUE = /^[#\w\s.,%-]+$/

function cleanAttributes(el: Element) {
	const style = (el as HTMLElement).style
	const kept = STYLES.map((name) => [name, style?.getPropertyValue(name) ?? ''] as const).filter(
		([, value]) => value && PLAIN_CSS_VALUE.test(value),
	)
	for (const { name, value } of [...el.attributes]) {
		const keep =
			name === 'class' ||
			name === 'title' ||
			name.startsWith('data-') ||
			(name === 'href' && el.tagName === 'A' && SAFE_HREF.test(value.trim())) ||
			(name === 'color' && el.tagName === 'FONT' && PLAIN_CSS_VALUE.test(value))
		if (!keep) el.removeAttribute(name)
	}
	if (kept.length)
		el.setAttribute('style', kept.map(([name, value]) => `${name}: ${value}`).join('; '))
}

function cleanChildren(parent: Element) {
	for (const node of [...parent.childNodes]) {
		if (node.nodeType === Node.TEXT_NODE) continue
		if (node.nodeType !== Node.ELEMENT_NODE) {
			node.remove()
			continue
		}
		const el = node as Element
		const tag = el.tagName.toUpperCase()
		if (DROP.has(tag)) {
			el.remove()
			continue
		}
		cleanChildren(el)
		if (KEEP.has(tag)) cleanAttributes(el)
		else el.replaceWith(...el.childNodes)
	}
}

const cache = new Map<string, string>()
const CACHE_SIZE = 500

/**
 * `html` with only text formatting left: the tags in KEEP, links to web and mail addresses, colour
 * styles, and class, title and data attributes. Everything that runs code is gone.
 */
export function cleanHtml(html: string): string {
	if (!html.includes('<')) return html
	const hit = cache.get(html)
	if (hit !== undefined) return hit
	const el = inertElement(html)
	cleanChildren(el)
	const clean = el.innerHTML
	if (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value!)
	cache.set(html, clean)
	return clean
}
