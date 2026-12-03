import './WeekCelebration.css'

import { atom, reatomMediaQuery } from '@reatom/core'

import {
	CELEBRATION_EVENT,
	THEMES,
	playCelebration,
	type celebrationFor,
	formatWeekRange,
} from '#entities/planner'
import { m } from '#paraglide/messages.js'
import { all, listen, keyed } from '#shared/ui'

type Celebration = NonNullable<ReturnType<typeof celebrationFor>>
function preference(key: string) {
	try {
		return localStorage.getItem(`badumching:celebration:${key}`) !== 'off'
	} catch {
		return true
	}
}
function savePreference(key: string, value: boolean) {
	try {
		localStorage.setItem(`badumching:celebration:${key}`, value ? 'on' : 'off')
	} catch {
		/* Session preference still works. */
	}
}

const reducedMotion = reatomMediaQuery(
	'(prefers-reduced-motion: reduce)',
	'celebration.reducedMotion',
)

export function WeekCelebration() {
	const moment = atom<Celebration | null>(null, 'celebration.moment')
	/** Bumped for "another hooray": the scene is built again. */
	const replay = atom(0, 'celebration.replay')
	const sound = atom(preference('sound'), 'celebration.sound')
	const haptics = atom(preference('haptics'), 'celebration.haptics')
	let stopFeedback: () => void = () => {}
	const play = (celebration: Celebration) => {
		stopFeedback()
		stopFeedback = playCelebration(celebration.theme, sound(), haptics() && !reducedMotion())
	}
	const dismiss = () => {
		stopFeedback()
		moment.set(null)
	}

	return (
		<div
			style={{ display: 'contents' }}
			ref={() =>
				listen(window, CELEBRATION_EVENT as keyof WindowEventMap, (event) => {
					const detail = (event as CustomEvent<Celebration>).detail
					play(detail)
					moment.set(detail)
					replay.set((n) => n + 1)
				})
			}
		>
			{keyed(
				() => (moment() ? `${replay()}:${reducedMotion()}` : null),
				(key) => {
					const shown = moment()
					if (!key || !shown) return null
					const theme = THEMES[shown.theme]!
					return (
						<div
							class="week-celebration"
							css:celebration-color={theme.colors[0]}
							ref={() =>
								all(
									listen(window, 'keydown', (e) => e.key === 'Escape' && dismiss()),
									listen(document, 'visibilitychange', () => document.hidden && dismiss()),
								)
							}
						>
							<canvas
								aria-hidden="true"
								ref={(canvas: HTMLCanvasElement) => {
									let disposed = false
									let destroy: (() => void) | undefined
									if (!reducedMotion()) {
										void import('../model/celebrationScene')
											.then(({ createCelebration }) => {
												if (disposed) return
												try {
													destroy = createCelebration(canvas, shown.theme, shown.seed)
												} catch {
													/* Keep the card on devices without WebGL. */
												}
											})
											.catch(() => {})
									}
									return () => {
										disposed = true
										destroy?.()
									}
								}}
							/>
							<section class="celebration-card" aria-label={m.celebration_week_completed()}>
								<button
									class="celebration-close"
									aria-label={m.celebration_dismiss_celebration()}
									on:click={dismiss}
								>
									×
								</button>
								<div class="celebration-star" aria-hidden="true">
									✧
								</div>
								<div role="status" aria-live="polite">
									<p class="celebration-kicker">{m.celebration_look_at_what_you_made()}</p>
									<h2>
										<span>{shown.done}</span> {m.celebration_things_done()}
									</h2>
									<p class="celebration-message">{m.celebration_a_week_of_little_steps()}</p>
									<p class="celebration-date">
										{formatWeekRange(shown.start)} · {theme.name}
									</p>
								</div>
								<div class="celebration-actions">
									<button
										on:click={() => {
											play(shown)
											replay.set((n) => n + 1)
										}}
									>
										{m.celebration_another_little_hooray()}
									</button>
									<button
										aria-pressed={sound}
										on:click={() => {
											stopFeedback()
											sound.set(!sound())
											savePreference('sound', sound())
										}}
									>
										{() => (sound() ? m.celebration_sound_on() : m.celebration_sound_off())}
									</button>
									{'vibrate' in navigator ? (
										<button
											aria-pressed={haptics}
											on:click={() => {
												stopFeedback()
												haptics.set(!haptics())
												savePreference('haptics', haptics())
											}}
										>
											{() => (haptics() ? m.celebration_haptics_on() : m.celebration_haptics_off())}
										</button>
									) : null}
								</div>
							</section>
						</div>
					)
				},
				'celebration',
			)}
		</div>
	)
}
