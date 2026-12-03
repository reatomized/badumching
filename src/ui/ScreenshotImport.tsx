import { atom } from '@reatom/core'
import { calendarStatusAtom, dataAtom, store } from '../lib/store'
import { importScreenshotMeetings } from '../lib/screenshot'
import { Modal } from './Modal'
import { when } from './each'

export interface ScreenshotHandle {
  /** Pick a calendar image; the first time asks for the API key instead. */
  start(): void
}

/** Pick a calendar screenshot → meetings become to-dos. Renders only the file input and the
 *  key dialog; the week menu's "Import a screenshot" calls `start()`. First use asks for an
 *  Anthropic API key (stored locally). */
export function ScreenshotImport({ handle }: { handle: Partial<ScreenshotHandle> }) {
  const askKey = atom(false, 'screenshot.askKey')
  const draft = atom('', 'screenshot.draft')
  let fileInput: HTMLInputElement | undefined

  handle.start = () => {
    if (calendarStatusAtom() === 'reading screenshot…') return
    if (dataAtom().settings.anthropicKey) fileInput?.click()
    else askKey.set(true)
  }

  return (
    <>
      <input
        ref={(el: HTMLInputElement) => {
          fileInput = el
        }}
        type="file"
        accept="image/*"
        hidden
        on:change={(e) => {
          const input = e.currentTarget
          const file = input.files?.[0]
          if (file) void importScreenshotMeetings(file)
          input.value = ''
        }}
      />
      {when(
        askKey,
        () => (
          <Modal label="Import from a screenshot" onClose={() => askKey.set(false)}>
            <div class="modal">
              <h2>Import from a screenshot</h2>
              <p class="modal-sub">
                Drop in a screenshot of your calendar and Claude reads the meetings into their weekdays. It needs your own
                Anthropic API key — stored only on this device, and the screenshot goes only to the Anthropic API. Each import
                costs a few cents.
              </p>
              <div class="field">
                <label>Anthropic API key</label>
                <input class="text-field" type="password" placeholder="sk-ant-…" autofocus model:value={draft} />
                <p class="field-help">Create one at console.anthropic.com → API keys. You can clear it any time by saving an empty key here.</p>
              </div>
              <div class="modal-actions">
                <button class="ghost-btn" on:click={() => askKey.set(false)}>
                  Cancel
                </button>
                <button
                  class="primary-btn"
                  disabled={() => !draft().trim() && !dataAtom().settings.anthropicKey}
                  on:click={() => {
                    const key = draft().trim()
                    store.setAnthropicKey(key || undefined)
                    askKey.set(false)
                    draft.set('')
                    if (key) fileInput?.click()
                  }}
                >
                  Save &amp; choose screenshot
                </button>
              </div>
            </div>
          </Modal>
        ),
        'screenshot.ask',
      )}
    </>
  )
}
