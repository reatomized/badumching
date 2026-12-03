import { atom } from '@reatom/core'

import { dataAtom, store } from '#entities/planner'
import { m } from '#paraglide/messages.js'
import { Modal } from '#shared/ui'

/** Voice & chat setup: the model behind it is Gemini, so its key goes here and stays on this device. */
export function AssistantSettings({ onClose }: { onClose: () => void }) {
	const geminiKey = dataAtom().settings.geminiKey
	const keyInput = atom(geminiKey ?? '', 'assistantSettings.key')

	return (
		<Modal label={m.assistant_settings_voice_and_chat_settings()} onClose={onClose}>
			<div class="modal">
				<h2>{m.assistant_settings_voice_chat()}</h2>
				<p class="modal-sub">{m.assistant_settings_talk_or_type_to_your()}</p>

				<div class="field">
					<label>{m.assistant_settings_gemini_api_key()}</label>
					<input
						class="text-field"
						type="password"
						model:value={keyInput}
						placeholder={m.assistant_settings_aizasy()}
						autofocus
					/>
					<p class="field-help">
						{m.assistant_settings_get_a_key_from()}{' '}
						<a
							href="https://aistudio.google.com/apikey"
							target="_blank"
							rel="noopener noreferrer"
							style={{ color: 'var(--accent)', 'text-decoration': 'underline' }}
						>
							{m.assistant_settings_google_ai_studio()}
						</a>
						{m.assistant_settings_it_is_stored_in_this()}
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
							{m.assistant_settings_disconnect()}
						</button>
					) : null}
					<button class="ghost-btn" on:click={onClose}>
						{m.assistant_settings_cancel()}
					</button>
					<button
						class="primary-btn"
						disabled={() => !keyInput().trim()}
						on:click={() => {
							store.setGeminiKey(keyInput().trim() || undefined)
							onClose()
						}}
					>
						{m.assistant_settings_save_key()}
					</button>
				</div>
			</div>
		</Modal>
	)
}
