import type { Atom } from '@reatom/core'

import { all, follow, listen } from './dom'

/**
 * Closes a popover on a press outside `wrapper` or on Escape, while `open` holds. `wrapper` holds
 * both the button that opens the popover and the popover itself. For a `ref` callback.
 *
 * When the popover is a menu (`role="menu"` with `role="menuitem"` items inside `wrapper`), it also
 * behaves like one from the keyboard: opened with Enter or Space it puts focus on the first item,
 * the arrow keys and Home/End move between items, Tab leaves and closes it, and closing hands focus
 * back to the button.
 */
export function dismissable(
	wrapper: HTMLElement,
	open: Atom<boolean>,
	onClose: () => void = () => open.set(false),
): () => void {
	let stop: (() => void) | undefined
	const unfollow = follow(
		open,
		(isOpen) => {
			stop?.()
			stop = isOpen ? watch(wrapper, onClose) : undefined
		},
		'dismissable',
	)
	return () => {
		unfollow()
		stop?.()
	}
}

function watch(wrapper: HTMLElement, onClose: () => void): () => void {
	const opener = document.activeElement
	const trigger = opener instanceof HTMLElement && wrapper.contains(opener) ? opener : null
	const items = () => [
		...wrapper.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]:not(:disabled)'),
	]
	const onDown = (e: PointerEvent) => {
		if (!wrapper.contains(e.target as Node)) onClose()
	}
	const onKey = (e: KeyboardEvent) => {
		const active = document.activeElement
		const within = !!active && wrapper.contains(active)
		if (e.key === 'Escape') {
			if (within && active !== trigger) trigger?.focus()
			onClose()
			return
		}
		const list = items()
		if (!within || !list.length) return
		const at = list.indexOf(active as HTMLElement)
		const go = (i: number) => {
			e.preventDefault()
			list[(i + list.length) % list.length]!.focus()
		}
		if (e.key === 'ArrowDown') go(at + 1)
		else if (e.key === 'ArrowUp') go(at < 0 ? -1 : at - 1)
		else if (e.key === 'Home') go(0)
		else if (e.key === 'End') go(-1)
		else if (e.key === 'Tab') onClose()
	}
	document.addEventListener('pointerdown', onDown)
	document.addEventListener('keydown', onKey)
	// Opened from the keyboard: step into the menu once it has rendered. A pointer open leaves focus on the button.
	if (trigger?.matches(':focus-visible')) queueMicrotask(() => items()[0]?.focus())
	return () => {
		document.removeEventListener('pointerdown', onDown)
		document.removeEventListener('keydown', onKey)
		// The item that had focus went away with the menu, and nothing else took focus: back to the button.
		queueMicrotask(() => {
			const lost = !document.activeElement || document.activeElement === document.body
			if (lost && trigger?.isConnected) trigger.focus()
		})
	}
}

/** A ref that calls `onClose` on a press outside `inside` (a selector) or on Escape. */
export const closesOutside = (inside: string, onClose: () => void) => () =>
	all(
		listen(document, 'mousedown', (e) => {
			if (!(e.target as HTMLElement).closest(inside)) onClose()
		}),
		listen(document, 'keydown', (e) => {
			if (e.key === 'Escape') onClose()
		}),
	)
