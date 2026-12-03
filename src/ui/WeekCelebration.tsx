import { atom, reatomMediaQuery } from '@reatom/core'
import { CELEBRATION_EVENT, THEMES, playCelebration, type celebrationFor } from '../lib/celebration'
import { formatWeekRange } from '../lib/week'
import { all, listen } from './dom'
import { keyed } from './each'
import './WeekCelebration.css'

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

const reducedMotion = reatomMediaQuery('(prefers-reduced-motion: reduce)', 'celebration.reducedMotion')

export function WeekCelebration() {
  const moment = atom<Celebration | null>(null, 'celebration.moment')
  /** Bumped for "another hooray": the scene is built again. */
  const replay = atom(0, 'celebration.replay')
  const sound = atom(preference('sound'), 'celebration.sound')
  const haptics = atom(preference('haptics'), 'celebration.haptics')
  let stopFeedback: () => void = () => {}
  const play = (m: Celebration) => {
    stopFeedback()
    stopFeedback = playCelebration(m.theme, sound(), haptics() && !reducedMotion())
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
          const m = moment()
          if (!key || !m) return null
          const theme = THEMES[m.theme]
          return (
            <div
              class="week-celebration"
              css:celebration-color={theme.colors[0]}
              ref={() => all(listen(window, 'keydown', (e) => e.key === 'Escape' && dismiss()), listen(document, 'visibilitychange', () => document.hidden && dismiss()))}
            >
              <canvas
                aria-hidden="true"
                ref={(canvas: HTMLCanvasElement) => {
                  let disposed = false
                  let destroy: (() => void) | undefined
                  if (!reducedMotion()) {
                    void import('../lib/celebrationScene')
                      .then(({ createCelebration }) => {
                        if (disposed) return
                        try {
                          destroy = createCelebration(canvas, m.theme, m.seed)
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
              <section class="celebration-card" aria-label="Week completed">
                <button class="celebration-close" aria-label="Dismiss celebration" on:click={dismiss}>
                  ×
                </button>
                <div class="celebration-star" aria-hidden="true">
                  ✧
                </div>
                <div role="status" aria-live="polite">
                  <p class="celebration-kicker">Look at what you made happen</p>
                  <h2>
                    <span>{m.done}</span> things done.
                  </h2>
                  <p class="celebration-message">A week of little steps. A lot to be proud of.</p>
                  <p class="celebration-date">
                    {formatWeekRange(m.start)} · {theme.name}
                  </p>
                </div>
                <div class="celebration-actions">
                  <button
                    on:click={() => {
                      play(m)
                      replay.set((n) => n + 1)
                    }}
                  >
                    Another little hooray ↗
                  </button>
                  <button
                    aria-pressed={sound}
                    on:click={() => {
                      stopFeedback()
                      sound.set(!sound())
                      savePreference('sound', sound())
                    }}
                  >
                    {() => `Sound ${sound() ? 'on' : 'off'}`}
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
                      {() => `Haptics ${haptics() ? 'on' : 'off'}`}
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
