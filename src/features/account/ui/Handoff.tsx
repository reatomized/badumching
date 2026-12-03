import { atom, computed, wrap } from '@reatom/core'

import { m } from '#paraglide/messages.js'
import { keyed, when } from '#shared/ui'

import { dismissHandoff, handoffCode, releaseSession, syncAtom } from '../model/sync'

/**
 * Shown in a phone's browser tab that a sign-in link just signed in. The Home Screen app keeps its
 * own storage, so the sign-in cannot reach it by itself: one tap copies a code, pasting it under
 * Sign in inside the app signs the app in, and this tab lets go of the session so the two never
 * fight over it.
 */
export function HandoffSheet() {
	const handoff = computed(() => syncAtom().handoff, 'handoff.open')
	return (
		<>
			{when(
				handoff,
				() => {
					const code = atom<string | null>(null, 'handoff.code')
					const stage = atom<'ready' | 'copied' | 'manual'>('ready', 'handoff.stage')
					// The code is fetched ahead of the tap: Safari only lets the clipboard be written during the tap itself.
					void handoffCode().then(wrap((c: string | null) => code.set(c)))
					const copy = async () => {
						const c = code()
						if (!c) return
						try {
							await wrap(navigator.clipboard.writeText(c))
						} catch {
							stage.set('manual')
							return
						}
						stage.set('copied')
						releaseSession()
					}
					return (
						<div class="handoff" role="dialog" aria-label={m.account_hand_the_sign_in_to()}>
							<h2 class="handoff-title">{m.account_signed_in_here_in_the()}</h2>
							{keyed(stage, (s) => {
								if (s === 'ready') {
									return (
										<>
											<p class="handoff-text">
												{m.account_if_you_use_badumching_from()}{' '}
												<strong>{m.account_sign_in()}</strong> {m.account_and_paste_it_there()}
											</p>
											<div class="handoff-actions">
												<button class="ghost-btn" on:click={dismissHandoff}>
													{m.account_stay_in_the_browser()}
												</button>
												<button
													class="primary-btn"
													disabled={() => !code()}
													on:click={() => void copy()}
												>
													{m.account_copy_sign_in_code()}
												</button>
											</div>
										</>
									)
								}
								if (s === 'copied') {
									return (
										<>
											<p class="handoff-text">
												{m.account_copied_open_the_app_from()}{' '}
												<strong>{m.account_sign_in()}</strong>
												{m.account_and_paste_this_tab_has()}
											</p>
											<div class="handoff-actions">
												<button class="ghost-btn" on:click={dismissHandoff}>
													{m.account_done()}
												</button>
											</div>
										</>
									)
								}
								return (
									<>
										<p class="handoff-text">
											{m.account_copying_was_blocked_here_select()}{' '}
											<strong>{m.account_sign_in()}</strong> {m.account_in_the_app()}
										</p>
										<input
											class="text-field handoff-code"
											readonly
											prop:value={() => code() ?? ''}
											on:focus={(e) => e.currentTarget.select()}
										/>
										<div class="handoff-actions">
											<button class="ghost-btn" on:click={dismissHandoff}>
												{m.account_stay_in_the_browser()}
											</button>
											<button
												class="primary-btn"
												on:click={() => {
													releaseSession()
													dismissHandoff()
												}}
											>
												{m.account_ive_copied_it()}
											</button>
										</div>
									</>
								)
							})}
						</div>
					)
				},
				'handoff',
			)}
		</>
	)
}
