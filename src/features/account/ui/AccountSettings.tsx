import { atom, wrap } from '@reatom/core'

import { m } from '#paraglide/messages.js'
import { getLocale } from '#paraglide/runtime.js'
import { isEnter } from '#shared/lib'
import { notify } from '#shared/model'
import { Modal, keyed, when } from '#shared/ui'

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
} from '../model/sync'

/** "Oct 17, 09:42": when the build running here was made. */
export const buildLabel = (): string => {
	try {
		return new Date(__BUILD__).toLocaleString(getLocale(), {
			month: 'short',
			day: 'numeric',
			hour: '2-digit',
			minute: '2-digit',
		})
	} catch {
		return 'unknown'
	}
}

function since(ms: number | null): string {
	if (!ms) return ''
	const s = Math.round((Date.now() - ms) / 1000)
	if (s < 10) return m.account_just_now()
	if (s < 60) return m.account_seconds_ago({ count: s })
	const minutes = Math.round(s / 60)
	return minutes < 60
		? m.account_minutes_ago({ count: minutes })
		: m.account_hours_ago({ count: Math.round(minutes / 60) })
}

/** The address a code went to, kept a quarter of an hour so coming back from Mail lands on the code step, not the start. */
const PENDING_KEY = 'badumching:signin'
const PENDING_FOR = 15 * 60_000

function pendingEmail(): string {
	try {
		const raw = localStorage.getItem(PENDING_KEY)
		if (!raw) return ''
		const { email, at } = JSON.parse(raw) as { email?: unknown; at?: unknown }
		return typeof email === 'string' && typeof at === 'number' && Date.now() - at < PENDING_FOR
			? email
			: ''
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
export function SignInForm({
	onDone,
	onCancel,
	compact = false,
}: {
	onDone: () => void
	onCancel: () => void
	compact?: boolean | undefined
}) {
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
			await wrap(signIn(to))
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
			await wrap(signInWithEmailToken(address().trim(), v))
			forgetPending()
			notify(m.account_signed_in_as({ email: address().trim() }))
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
			const t = (await wrap(navigator.clipboard.readText())).trim()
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
			{keyed(
				step,
				(s) =>
					s === 'email' ? (
						<div class="signin-form">
							<div class="field">
								<label>{m.account_email()}</label>
								<input
									class="text-field"
									type="email"
									aria-label={m.account_email()}
									autofocus
									autocomplete="email"
									placeholder={m.account_you_example_com()}
									model:value={address}
									on:keydown={(e) => {
										if (isEnter(e) && address().trim()) void send()
									}}
								/>
								<p class="field-help">
									{compact
										? m.account_a_six_digit_code_by()
										: standalone
											? m.account_code_help_app()
											: m.account_code_help()}
								</p>
								{() => (sendError() ? <p class="field-help error">{sendError()}</p> : null)}
							</div>
							<div class={actions}>
								<button class="ghost-btn" on:click={onCancel}>
									{m.account_cancel()}
								</button>
								<button
									class="primary-btn"
									disabled={() => !address().trim() || sending()}
									on:click={() => void send()}
								>
									{() => (sending() ? m.account_sending() : m.account_send_code())}
								</button>
							</div>
						</div>
					) : (
						<div class="signin-form">
							<div class="field">
								<label>{m.account_enter_the_code()}</label>
								<p class="field-help">
									{m.account_sent_to()} <strong>{() => address().trim()}</strong>.{' '}
									<button
										class="text-btn"
										on:click={() => {
											forgetPending()
											step.set('email')
										}}
									>
										{m.account_not_you()}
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
										aria-label={m.account_six_digit_code_or_the()}
										disabled={verifying}
										on:input={(e) => onCode(e.currentTarget.value)}
										on:keydown={(e) => {
											if (isEnter(e) && code().trim()) void verify(code())
										}}
									/>
									{touch ? (
										<button
											class="ghost-btn"
											on:click={() => void pasteCode()}
											disabled={verifying}
										>
											{m.account_paste()}
										</button>
									) : null}
								</div>
								{() => (verifyError() ? <p class="field-help error">{verifyError()}</p> : null)}
								<p class="field-help">
									{() =>
										verifying()
											? m.account_checking()
											: compact
												? m.account_it_checks_itself_once_it()
												: m.account_checking_the_code_happens_as()
									}{' '}
									{() =>
										resent() ? (
											m.account_a_fresh_one_is_on()
										) : (
											<>
												{m.account_nothing_arrived()}{' '}
												<button
													class="text-btn"
													disabled={sending}
													on:click={() => void send(true)}
												>
													{() => (sending() ? m.account_sending() : m.account_send_another())}
												</button>
											</>
										)
									}
								</p>
								{compact ? null : (
									<p class="field-help">
										{m.account_link_instead_before()} <strong>{m.account_copy_link()}</strong>
										{m.account_link_instead_after()}
										{standalone
											? m.account_tapping_it_opens_the_browser()
											: m.account_opening_it_signs_you_in()}
									</p>
								)}
							</div>
							<div class={actions}>
								<button class="ghost-btn" on:click={onCancel}>
									{compact ? m.account_cancel() : m.account_close()}
								</button>
								<button
									class="primary-btn"
									disabled={() => !code().trim() || verifying()}
									on:click={() => void verify(code())}
								>
									{() => (verifying() ? m.account_signing_in() : m.account_sign_in())}
								</button>
							</div>
						</div>
					),
				'signIn.step',
			)}
		</>
	)
}

/** The Sync panel: signing in when signed out; otherwise the account, its backups, and the way out. */
export function AccountSettings({ onClose }: { onClose: () => void }) {
	const backups = atom(listBackups(), 'account.backups')
	const restored = atom<number | null>(null, 'account.restored')
	const syncing = atom(false, 'account.syncing')
	const phoneBrowser = !isStandalone() && onTouchScreen()
	const where = isStandalone() ? m.account_where_app() : m.account_where_browser()
	const status = () => syncAtom().status

	const forceSync = async () => {
		syncing.set(true)
		try {
			await wrap(syncNow())
		} finally {
			syncing.set(false)
		}
	}

	return (
		<Modal label={m.account_sync()} onClose={onClose}>
			<div class="modal">
				<h2>{m.account_sync()}</h2>
				<p class="modal-sub">{m.account_intro()}</p>

				{when(
					() => status() === 'unconfigured',
					() => (
						<div class="field">
							<label>{m.account_not_set_up_yet()}</label>
							<p class="field-help">
								{m.account_setup_run()} <code>{m.account_mise_run_dev()}</code>
								{m.account_setup_starts()} <code>{m.account_env_local()}</code>
								{m.account_setup_restart()}
							</p>
						</div>
					),
					'account.unconfigured',
				)}

				{when(
					() => status() === 'signed-out',
					() => (
						<SignInForm onDone={onClose} onCancel={onClose} />
					),
					'account.signIn',
				)}

				{when(
					() => status() !== 'unconfigured' && status() !== 'signed-out',
					() => (
						<div class="field">
							<label>{m.account_signed_in()}</label>
							<p class="field-help">
								<strong>{() => syncAtom().email}</strong>
								<br />
								{() => {
									const { status: s, syncedAt, error, pending } = syncAtom()
									return (
										<>
											{s === 'syncing'
												? m.account_syncing()
												: s === 'synced'
													? m.account_synced({ since: since(syncedAt) })
													: s === 'error'
														? m.account_sync_failed({ error: error ?? '' })
														: ''}
											{pending && s !== 'syncing' ? (
												<>
													<br />
													{m.account_pending()}
												</>
											) : null}
										</>
									)
								}}
							</p>
							{/* What this device knows about itself, for when two devices disagree. */}
							<dl class="sync-details">
								<dt>{m.account_live_updates()}</dt>
								<dd>{() => (syncAtom().live ? m.account_live_on() : m.account_live_off())}</dd>
								<dt>{m.account_waiting_to_go_up()}</dt>
								<dd>{() => (syncAtom().pending ? m.account_yes() : m.account_no())}</dd>
								<dt>{m.account_running_in()}</dt>
								<dd>{where}</dd>
								<dt>{m.account_build()}</dt>
								<dd>{buildLabel()}</dd>
							</dl>
							<button
								class="ghost-btn"
								disabled={() => syncing() || status() === 'syncing'}
								on:click={() => void forceSync()}
							>
								{() =>
									syncing() || status() === 'syncing' ? m.account_syncing() : m.account_sync_now()
								}
							</button>
							{phoneBrowser ? (
								<>
									<p class="field-help">{m.account_handoff_hint()}</p>
									<button
										class="ghost-btn"
										on:click={() => {
											offerHandoff()
											onClose()
										}}
									>
										{m.account_hand_this_sign_in_to()}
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
							<label>{m.account_backups_on_this_device()}</label>
							<p class="field-help">{m.account_backups_help()}</p>
							<div class="backup-list">
								{all.map((b) => (
									<div class="backup-row">
										<span>
											{new Date(b.at).toLocaleString(getLocale())} ·{' '}
											{m.account_backup_items({ count: contentCount(b.data) })}
										</span>
										<button
											class="ghost-btn"
											on:click={() => {
												restoreBackup(b)
												restored.set(b.at)
												backups.set(listBackups())
											}}
										>
											{() => (restored() === b.at ? m.account_restored() : m.account_restore())}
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
										{m.account_sign_out()}
									</button>
								) : null
							}
							<button class="ghost-btn" on:click={onClose}>
								{m.account_close()}
							</button>
						</div>
					),
					'account.actions',
				)}
			</div>
		</Modal>
	)
}
