import { atom } from '@reatom/core'
import {
  contentCount,
  isStandalone,
  listBackups,
  offerHandoff,
  onTouchScreen,
  restoreBackup,
  signIn,
  signInWithEmailToken,
  signOut,
  syncAtom,
  syncNow,
} from '../lib/sync'
import { notify } from '../lib/store'
import { isEnter } from '../lib/keys'
import { Modal } from './Modal'
import { keyed, when } from './each'

/** "Oct 17, 09:42": when the build running here was made. */
export const buildLabel = (): string => {
  try {
    return new Date(__BUILD__).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  } catch {
    return 'unknown'
  }
}

function since(ms: number | null): string {
  if (!ms) return ''
  const s = Math.round((Date.now() - ms) / 1000)
  if (s < 10) return 'just now'
  if (s < 60) return `${s}s ago`
  const m = Math.round(s / 60)
  return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`
}

/** The address a code went to, kept a quarter of an hour so coming back from Mail lands on the code step, not the start. */
const PENDING_KEY = 'badumching:signin'
const PENDING_FOR = 15 * 60_000

function pendingEmail(): string {
  try {
    const raw = localStorage.getItem(PENDING_KEY)
    if (!raw) return ''
    const { email, at } = JSON.parse(raw) as { email?: unknown; at?: unknown }
    return typeof email === 'string' && typeof at === 'number' && Date.now() - at < PENDING_FOR ? email : ''
  } catch {
    return ''
  }
}

function rememberPending(email: string) {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify({ email, at: Date.now() }))
  } catch {
    // Storage full or blocked: the step is simply not remembered.
  }
}

function forgetPending() {
  try {
    localStorage.removeItem(PENDING_KEY)
  } catch {
    // Nothing to forget.
  }
}

const isCode = (s: string) => /^\d{6}$/.test(s.replace(/[\s-]/g, ''))
const isLinkOrHandoff = (s: string) => /^bdc1:|https?:\/\//.test(s.trim())
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * Signing in, in two steps: an email, then the six-digit code it brings. Lives inline in the
 * settings drawer (compact) and in the Sync panel. The code checks itself as soon as it is in; a
 * pasted link, or the code a browser tab hands to the installed app, goes straight in too.
 */
export function SignInForm({ onDone, onCancel, compact = false }: { onDone: () => void; onCancel: () => void; compact?: boolean }) {
  const address = atom(pendingEmail(), 'signIn.address')
  const step = atom<'email' | 'code'>(pendingEmail() ? 'code' : 'email', 'signIn.step')
  const sending = atom(false, 'signIn.sending')
  const sendError = atom<string | null>(null, 'signIn.sendError')
  const resent = atom(false, 'signIn.resent')
  const code = atom('', 'signIn.code')
  const verifying = atom(false, 'signIn.verifying')
  const verifyError = atom<string | null>(null, 'signIn.verifyError')
  let codeInput: HTMLInputElement | undefined
  let busy = false
  // Inside the installed app the email's link cannot land here, so the code is the way in.
  const standalone = isStandalone()
  const touch = onTouchScreen()

  const send = async (again = false) => {
    const to = address().trim()
    if (!to) return
    sending.set(true)
    sendError.set(null)
    try {
      await signIn(to)
      rememberPending(to)
      code.set('')
      verifyError.set(null)
      resent.set(again)
      step.set('code')
    } catch (e) {
      sendError.set(message(e))
    } finally {
      sending.set(false)
    }
  }

  const verify = async (input: string) => {
    const v = input.trim()
    if (!v || busy) return
    busy = true
    verifying.set(true)
    verifyError.set(null)
    try {
      await signInWithEmailToken(address().trim(), v)
      forgetPending()
      notify(`Signed in as ${address().trim()}`)
      onDone()
    } catch (e) {
      verifyError.set(message(e))
    } finally {
      busy = false
      verifying.set(false)
    }
  }

  // Six digits, or a pasted link or handoff, go straight in: no second tap.
  const onCode = (v: string) => {
    code.set(v)
    verifyError.set(null)
    if (isCode(v) || isLinkOrHandoff(v)) void verify(v)
  }

  const pasteCode = async () => {
    try {
      const t = (await navigator.clipboard.readText()).trim()
      if (t) onCode(t)
      else codeInput?.focus()
    } catch {
      // Reading was declined: the field is right there for a long-press paste.
      codeInput?.focus()
    }
  }

  const actions = compact ? 'signin-actions' : 'modal-actions'

  return (
    <>
      {keyed(step, (s) =>
        s === 'email' ? (
          <div class="signin-form">
            <div class="field">
              <label>Email</label>
              <input
                class="text-field"
                type="email"
                autofocus
                autocomplete="email"
                placeholder="you@example.com"
                model:value={address}
                on:keydown={(e) => {
                  if (isEnter(e) && address().trim()) void send()
                }}
              />
              <p class="field-help">
                {compact
                  ? 'A six-digit code by email, no password.'
                  : `You’ll get a six-digit code by email, no password.${standalone ? ' In the app the code is the way in; a link would open the browser instead.' : ''} Whatever is on this device now becomes the synced copy if the account is new.`}
              </p>
              {() => (sendError() ? <p class="field-help error">{sendError()}</p> : null)}
            </div>
            <div class={actions}>
              <button class="ghost-btn" on:click={onCancel}>
                Cancel
              </button>
              <button class="primary-btn" disabled={() => !address().trim() || sending()} on:click={() => void send()}>
                {() => (sending() ? 'Sending…' : 'Send code')}
              </button>
            </div>
          </div>
        ) : (
          <div class="signin-form">
            <div class="field">
              <label>Enter the code</label>
              <p class="field-help">
                Sent to <strong>{() => address().trim()}</strong>.{' '}
                <button
                  class="text-btn"
                  on:click={() => {
                    forgetPending()
                    step.set('email')
                  }}
                >
                  Not you?
                </button>
              </p>
              <div class="code-row">
                <input
                  ref={(el: HTMLInputElement) => {
                    codeInput = el
                    queueMicrotask(() => el.focus())
                  }}
                  class="text-field code-field"
                  type="text"
                  inputmode="numeric"
                  autocomplete="one-time-code"
                  autocapitalize="off"
                  attr:autocorrect="off"
                  spellcheck={false}
                  prop:value={code}
                  placeholder="000000"
                  aria-label="Six-digit code, or the pasted link"
                  disabled={verifying}
                  on:input={(e) => onCode(e.currentTarget.value)}
                  on:keydown={(e) => {
                    if (isEnter(e) && code().trim()) void verify(code())
                  }}
                />
                {touch ? (
                  <button class="ghost-btn" on:click={() => void pasteCode()} disabled={verifying}>
                    Paste
                  </button>
                ) : null}
              </div>
              {() => (verifyError() ? <p class="field-help error">{verifyError()}</p> : null)}
              <p class="field-help">
                {() => (verifying() ? 'Checking…' : compact ? 'It checks itself once it is in.' : 'Checking the code happens as soon as it is in.')}{' '}
                {() =>
                  resent() ? (
                    'A fresh one is on its way.'
                  ) : (
                    <>
                      Nothing arrived?{' '}
                      <button class="text-btn" disabled={sending} on:click={() => void send(true)}>
                        {() => (sending() ? 'Sending…' : 'Send another')}
                      </button>
                    </>
                  )
                }
              </p>
              {compact ? null : (
                <p class="field-help">
                  Email with a link instead of a code? Long-press it, choose <strong>Copy Link</strong>, and paste it here.
                  {standalone ? ' Tapping it opens the browser, which then offers a code to paste here instead.' : ' Opening it signs you in here as well.'}
                </p>
              )}
            </div>
            <div class={actions}>
              <button class="ghost-btn" on:click={onCancel}>
                {compact ? 'Cancel' : 'Close'}
              </button>
              <button class="primary-btn" disabled={() => !code().trim() || verifying()} on:click={() => void verify(code())}>
                {() => (verifying() ? 'Signing in…' : 'Sign in')}
              </button>
            </div>
          </div>
        ),
      'signIn.step')}
    </>
  )
}

/** The Sync panel: signing in when signed out; otherwise the account, its backups, and the way out. */
export function AccountSettings({ onClose }: { onClose: () => void }) {
  const backups = atom(listBackups(), 'account.backups')
  const restored = atom<number | null>(null, 'account.restored')
  const syncing = atom(false, 'account.syncing')
  const phoneBrowser = !isStandalone() && onTouchScreen()
  const where = isStandalone() ? 'the installed app' : 'the browser'
  const status = () => syncAtom().status

  const forceSync = async () => {
    syncing.set(true)
    try {
      await syncNow()
    } finally {
      syncing.set(false)
    }
  }

  return (
    <Modal label="Sync" onClose={onClose}>
      <div class="modal">
        <h2>Sync</h2>
        <p class="modal-sub">Sign in to keep this planner the same on every device. It lives in your own Convex deployment.</p>

        {when(
          () => status() === 'unconfigured',
          () => (
            <div class="field">
              <label>Not set up yet</label>
              <p class="field-help">
                Run <code>mise run dev</code>: it starts a Convex backend on this machine and writes its address to{' '}
                <code>.env.local</code>. Restart the dev server afterwards.
              </p>
            </div>
          ),
          'account.unconfigured',
        )}

        {when(() => status() === 'signed-out', () => <SignInForm onDone={onClose} onCancel={onClose} />, 'account.signIn')}

        {when(
          () => status() !== 'unconfigured' && status() !== 'signed-out',
          () => (
            <div class="field">
              <label>Signed in</label>
              <p class="field-help">
                <strong>{() => syncAtom().email}</strong>
                <br />
                {() => {
                  const { status: s, syncedAt, error, pending } = syncAtom()
                  return (
                    <>
                      {s === 'syncing' ? 'Syncing…' : s === 'synced' ? `Synced ${since(syncedAt)}` : s === 'error' ? `Sync failed: ${error}` : ''}
                      {pending && s !== 'syncing' ? (
                        <>
                          <br />
                          Changes made here are waiting to go up; they are kept on this device until they do.
                        </>
                      ) : null}
                    </>
                  )
                }}
              </p>
              {/* What this device knows about itself, for when two devices disagree. */}
              <dl class="sync-details">
                <dt>Live updates</dt>
                <dd>{() => (syncAtom().live ? 'connected' : 'off, reconnecting')}</dd>
                <dt>Waiting to go up</dt>
                <dd>{() => (syncAtom().pending ? 'yes' : 'no')}</dd>
                <dt>Running in</dt>
                <dd>{where}</dd>
                <dt>Build</dt>
                <dd>{buildLabel()}</dd>
              </dl>
              <button class="ghost-btn" disabled={() => syncing() || status() === 'syncing'} on:click={() => void forceSync()}>
                {() => (syncing() || status() === 'syncing' ? 'Syncing…' : 'Sync now')}
              </button>
              {phoneBrowser ? (
                <>
                  <p class="field-help">Using badumching from your Home Screen? The app keeps its own sign-in, so hand this one over to it.</p>
                  <button
                    class="ghost-btn"
                    on:click={() => {
                      offerHandoff()
                      onClose()
                    }}
                  >
                    Hand this sign-in to the app
                  </button>
                </>
              ) : null}
            </div>
          ),
          'account.signedIn',
        )}

        {() => {
          const all = backups()
          if (!all.length) return null
          return (
            <div class="field">
              <label>Backups on this device</label>
              <p class="field-help">
                Kept automatically before another device’s changes are merged into what was here. Restoring makes that copy the live one
                everywhere.
              </p>
              <div class="backup-list">
                {all.map((b) => (
                  <div class="backup-row">
                    <span>
                      {new Date(b.at).toLocaleString()} · {contentCount(b.data)} items
                    </span>
                    <button
                      class="ghost-btn"
                      on:click={() => {
                        restoreBackup(b)
                        restored.set(b.at)
                        backups.set(listBackups())
                      }}
                    >
                      {() => (restored() === b.at ? 'Restored' : 'Restore')}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )
        }}

        {when(
          () => status() !== 'signed-out',
          () => (
            <div class="modal-actions">
              {() =>
                status() !== 'unconfigured' ? (
                  <button
                    class="ghost-btn danger"
                    on:click={() => {
                      void signOut()
                      onClose()
                    }}
                  >
                    Sign out
                  </button>
                ) : null
              }
              <button class="ghost-btn" on:click={onClose}>
                Close
              </button>
            </div>
          ),
          'account.actions',
        )}
      </div>
    </Modal>
  )
}
