import { atom, computed } from '@reatom/core'
import { dismissHandoff, handoffCode, releaseSession, syncAtom } from '../lib/sync'
import { keyed, when } from './each'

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
          void handoffCode().then((c) => code.set(c))
          const copy = async () => {
            const c = code()
            if (!c) return
            try {
              await navigator.clipboard.writeText(c)
            } catch {
              stage.set('manual')
              return
            }
            stage.set('copied')
            await releaseSession()
          }
          return (
            <div class="handoff" role="dialog" aria-label="Hand the sign-in to the app">
              <h2 class="handoff-title">Signed in here, in the browser</h2>
              {keyed(stage, (s) => {
                if (s === 'ready') {
                  return (
                    <>
                      <p class="handoff-text">
                        If you use badumching from your Home Screen, hand this sign-in to it: copy the code, open the app, tap{' '}
                        <strong>Sign in</strong> and paste it there.
                      </p>
                      <div class="handoff-actions">
                        <button class="ghost-btn" on:click={dismissHandoff}>
                          Stay in the browser
                        </button>
                        <button class="primary-btn" disabled={() => !code()} on:click={() => void copy()}>
                          Copy sign-in code
                        </button>
                      </div>
                    </>
                  )
                }
                if (s === 'copied') {
                  return (
                    <>
                      <p class="handoff-text">
                        Copied. Open the app from your Home Screen, tap <strong>Sign in</strong>, and paste. This tab has let go of the
                        sign-in so the app can keep it.
                      </p>
                      <div class="handoff-actions">
                        <button class="ghost-btn" on:click={dismissHandoff}>
                          Done
                        </button>
                      </div>
                    </>
                  )
                }
                return (
                  <>
                    <p class="handoff-text">
                      Copying was blocked here. Select the code, copy it yourself, then paste it under <strong>Sign in</strong> in the app.
                    </p>
                    <input class="text-field handoff-code" readonly prop:value={() => code() ?? ''} on:focus={(e) => e.currentTarget.select()} />
                    <div class="handoff-actions">
                      <button class="ghost-btn" on:click={dismissHandoff}>
                        Stay in the browser
                      </button>
                      <button
                        class="primary-btn"
                        on:click={() => {
                          void releaseSession()
                          dismissHandoff()
                        }}
                      >
                        I’ve copied it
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
