import { atom } from '@reatom/core'
import { dataAtom, store } from '../lib/store'
import { Modal } from './Modal'

/** Voice & chat setup: the model behind it is Gemini, so its key goes here and stays on this device. */
export function AssistantSettings({ onClose }: { onClose: () => void }) {
  const geminiKey = dataAtom().settings.geminiKey
  const keyInput = atom(geminiKey ?? '', 'assistantSettings.key')

  return (
    <Modal label="Voice and chat settings" onClose={onClose}>
      <div class="modal">
        <h2>Voice &amp; chat</h2>
        <p class="modal-sub">Talk or type to your planner. It hears, speaks and acts through the same tools the page offers agents.</p>

        <div class="field">
          <label>Gemini API key</label>
          <input class="text-field" type="password" model:value={keyInput} placeholder="AIzaSy..." autofocus />
          <p class="field-help">
            Get a key from{' '}
            <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent)', 'text-decoration': 'underline' }}>
              Google AI Studio
            </a>
            . It is stored in this browser only and never uploaded to the cloud database.
          </p>
        </div>

        <div class="modal-actions">
          {geminiKey ? (
            <button
              class="ghost-btn danger"
              on:click={() => {
                store.setGeminiKey(undefined)
                onClose()
              }}
            >
              Disconnect
            </button>
          ) : null}
          <button class="ghost-btn" on:click={onClose}>
            Cancel
          </button>
          <button
            class="primary-btn"
            disabled={() => !keyInput().trim()}
            on:click={() => {
              store.setGeminiKey(keyInput().trim() || undefined)
              onClose()
            }}
          >
            Save key
          </button>
        </div>
      </div>
    </Modal>
  )
}
