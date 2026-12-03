import './setup' // import before any other Reatom code

import './index.css'

import { wrap } from '@reatom/core'
import { mount } from '@reatom/jsx'

import { App } from '#app/App'
import { offerReloadOnCrash } from '#app/crashNotice'
import { dataAtom, defaultData, migrate, rolloverIfNeeded, storage } from '#entities/planner'
import { completeSignInLink, signInLinkError } from '#features/account'
import { m } from '#paraglide/messages.js'
import { getLocale } from '#paraglide/runtime.js'
import { backendAtom, createBackend } from '#shared/api'
import { notify, panelRequestAtom } from '#shared/model'

import { rootFrame } from './setup'

declare global {
	interface Window {
		/** Set once the app has mounted, so the fallback in index.html stands down. */
		__appStarted?: boolean | undefined
		/** The fallback in index.html: paints a message into the page instead of leaving it blank. */
		__fail?: (message: string) => void
	}
}

const describe = (e: unknown) => (e instanceof Error ? (e.stack ?? e.message) : String(e))

/** Removes the service worker and caches an earlier build (the PWA) left on this device. */
async function retirePWA() {
	try {
		if ('serviceWorker' in navigator) {
			for (const registration of await navigator.serviceWorker.getRegistrations())
				await registration.unregister()
		}
		if ('caches' in window) {
			for (const key of await caches.keys()) await caches.delete(key)
		}
	} catch {
		// A browser without these, or storage that refuses: the app runs regardless.
	}
}

// The page is in the chosen language, so screen readers and hyphenation read it as that language.
// Choosing another language reloads the page, so setting it once here is enough.
document.documentElement.lang = getLocale()

const url = import.meta.env.VITE_CONVEX_URL
const siteUrl = import.meta.env.VITE_CONVEX_SITE_URL

try {
	const stored = await storage.load()
	const root = document.getElementById('root')!
	rootFrame.run(() => {
		// Upgrade the saved document's shape and run the weekly rollover (archive last week, carry
		// unfinished items into Notes) before the first render.
		dataAtom.set(rolloverIfNeeded(migrate(stored ?? defaultData())))
		if (url && siteUrl) backendAtom.set(createBackend(url, siteUrl))
		// A sign-in link that opened this page signs in; one that no longer works says so.
		void completeSignInLink().then(
			wrap(() => {
				const error = signInLinkError()
				if (error)
					notify(m.account_link_failed({ error }), {
						label: m.account_sign_in_action(),
						run: () => panelRequestAtom.set('sync'),
					})
			}),
		)
		root.replaceChildren()
		window.__appStarted = true
		mount(root, <App />)
		offerReloadOnCrash()
	})
	void retirePWA()
} catch (e) {
	console.error(e)
	window.__fail?.(describe(e))
}
