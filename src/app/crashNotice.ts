import { wrap } from '@reatom/core'

import { m } from '#paraglide/messages.js'
import { notify } from '#shared/model'

/** Browser noise that breaks nothing: a resize settling over two frames, an aborted request. */
const harmless = (reason: unknown, message: string) =>
	/ResizeObserver loop/.test(message) ||
	(reason instanceof DOMException && reason.name === 'AbortError')

/** At most one offer per this long, so an error in a loop does not keep pushing the notice back up. */
const QUIET_MS = 30_000

/**
 * After start-up (the fallback in index.html covers start-up), an uncaught error can leave part of
 * the page stale with no sign of it. This offers a reload instead: every edit is already in local
 * storage, so reloading loses nothing. Errors from other origins (extensions) are left alone.
 */
export function offerReloadOnCrash(): () => void {
	let last = -Infinity
	const offer = wrap((reason: unknown, message: string) => {
		if (harmless(reason, message)) return
		const now = Date.now()
		if (now - last < QUIET_MS) return
		last = now
		notify(m.app_crashed(), { label: m.app_reload(), run: () => location.reload() })
	})
	const onError = (e: ErrorEvent) => {
		if (e.filename && new URL(e.filename, location.href).origin !== location.origin) return
		offer(e.error, e.message)
	}
	const onRejection = (e: PromiseRejectionEvent) =>
		offer(e.reason, e.reason instanceof Error ? e.reason.message : String(e.reason))
	window.addEventListener('error', onError)
	window.addEventListener('unhandledrejection', onRejection)
	return () => {
		window.removeEventListener('error', onError)
		window.removeEventListener('unhandledrejection', onRejection)
	}
}
