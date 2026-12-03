import { computed, peek, wrap, type AtomLike } from '@reatom/core'

import { cleanHtml } from '#shared/lib'

/** A value a component reads reactively: an atom, or a function of atoms. */
export type Source<T> = AtomLike<T> | (() => T)

const read = <T>(source: Source<T>): T => (source as () => T)()

/**
 * Keeps an element in step with a value while the element is mounted: `apply` runs now and on
 * every change. Returns the cleanup for a `ref` callback, so the subscription lives as long as the
 * element does.
 */
export function follow<T>(
	source: Source<T>,
	apply: (value: T) => void,
	name = 'follow',
): () => void {
	return computed(() => read(source), name).subscribe(apply)
}

/**
 * The text of an element the person types into, kept in step with the document: a change from
 * elsewhere (sync, undo) lands only while the element is not focused, so typing is never
 * overwritten, and one that arrived while it was focused lands when focus leaves. HTML goes in
 * cleaned (`cleanHtml`). For a `ref`
 * callback.
 */
export function editableText(
	el: HTMLElement,
	source: Source<string>,
	as: 'text' | 'html' = 'html',
): () => void {
	const show = (value: string) => {
		if (as === 'html') {
			const html = cleanHtml(value)
			if (el.innerHTML !== html) el.innerHTML = html
		} else if (el.textContent !== value) el.textContent = value
	}
	const value = computed(() => read(source), 'editableText')
	const unfollow = value.subscribe((v) => {
		if (document.activeElement !== el) show(v)
	})
	// Typing reaches the document on every input, so on blur the document holds at least what the
	// element shows, plus whatever came from elsewhere meanwhile.
	const onBlur = wrap(() => show(peek(value)))
	el.addEventListener('blur', onBlur)
	return () => {
		unfollow()
		el.removeEventListener('blur', onBlur)
	}
}

/**
 * Listen on a target for as long as the calling element is mounted; returns the cleanup. The
 * handler runs in the Reatom frame that called `listen`.
 */
export function listen<K extends keyof DocumentEventMap>(
	target: Document,
	type: K,
	fn: (e: DocumentEventMap[K]) => void,
	options?: AddEventListenerOptions | boolean,
): () => void
export function listen<K extends keyof WindowEventMap>(
	target: Window,
	type: K,
	fn: (e: WindowEventMap[K]) => void,
	options?: AddEventListenerOptions | boolean,
): () => void
export function listen<K extends keyof HTMLElementEventMap>(
	target: HTMLElement,
	type: K,
	fn: (e: HTMLElementEventMap[K]) => void,
	options?: AddEventListenerOptions | boolean,
): () => void
export function listen(
	target: EventTarget,
	type: string,
	fn: (e: Event) => void,
	options?: AddEventListenerOptions | boolean,
) {
	const handler = wrap(fn)
	target.addEventListener(type, handler, options)
	return () => target.removeEventListener(type, handler, options)
}

/** Run several cleanups as one. */
export const all =
	(...cleanups: Array<(() => void) | undefined>) =>
	() => {
		for (const c of cleanups) c?.()
	}
