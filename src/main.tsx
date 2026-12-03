import { connectLogger } from '@reatom/core'
import { mount } from '@reatom/jsx'
import './index.css'
import { App } from './ui/App'
import { storage } from './lib/storage'
import { migrate, rolloverIfNeeded } from './lib/week'
import { dataAtom, defaultData, notify, panelRequestAtom } from './lib/store'
import { completeSignInLink, signInLinkError, startSync } from './lib/sync'

declare global {
  interface Window {
    /** Set once the app has mounted, so the fallback in index.html stands down. */
    __appStarted?: boolean
    /** The fallback in index.html: paints a message into the page instead of leaving it blank. */
    __fail?: (message: string) => void
  }
}

if (import.meta.env.DEV && import.meta.env['VITE_CONNECT_LOGGER'] === 'true') connectLogger()

const describe = (e: unknown) => (e instanceof Error ? (e.stack ?? e.message) : String(e))

/** Removes the service worker and caches an earlier build (the PWA) left on this device, so nothing stale is served from here on. */
async function retirePWA() {
  try {
    if ('serviceWorker' in navigator) {
      for (const registration of await navigator.serviceWorker.getRegistrations()) await registration.unregister()
    }
    if ('caches' in window) {
      for (const key of await caches.keys()) await caches.delete(key)
    }
  } catch {
    // A browser without these, or storage that refuses: the app runs regardless.
  }
}

// Load saved data, upgrade its shape if needed, and run the weekly rollover (archive last week,
// carry unfinished items into Notes) before the first render.
async function boot() {
  const stored = await storage.load()
  dataAtom.set(rolloverIfNeeded(migrate(stored ?? defaultData())))
  // With a Convex deployment and a signed-in account, keep this document in sync from here on.
  startSync()
  // A sign-in link that opened this page signs in; one that no longer works says so.
  void completeSignInLink().then(() => {
    const error = signInLinkError()
    if (error) notify(`That sign-in link did not work: ${error}. Send a new one.`, { label: 'Sign in', run: () => panelRequestAtom.set('sync') })
  })
  void retirePWA()

  const root = document.getElementById('root')!
  root.replaceChildren()
  window.__appStarted = true
  mount(root, <App />)
}

boot().catch((e: unknown) => {
  console.error(e)
  window.__fail?.(describe(e))
})
