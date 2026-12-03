import { atom } from '@reatom/core'

import { dataAtom, store } from '#entities/planner'
import { m } from '#paraglide/messages.js'
import { Modal, when } from '#shared/ui'

import { calendarStatusAtom } from '../model/calendar'
import { importScreenshotMeetings } from '../model/screenshot'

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
		if (calendarStatusAtom() === 'reading') return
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
					<Modal label={m.meetings_import_from_a_screenshot()} onClose={() => askKey.set(false)}>
						<div class="modal">
							<h2>{m.meetings_import_from_a_screenshot()}</h2>
							<p class="modal-sub">{m.meetings_drop_in_a_screenshot_of()}</p>
							<div class="field">
								<label>{m.meetings_anthropic_api_key()}</label>
								<input
									class="text-field"
									type="password"
									placeholder={m.meetings_sk_ant()}
									autofocus
									model:value={draft}
								/>
								<p class="field-help">{m.meetings_create_one_at_console_anthropic()}</p>
							</div>
							<div class="modal-actions">
								<button class="ghost-btn" on:click={() => askKey.set(false)}>
									{m.meetings_cancel()}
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
									{m.meetings_save_choose_screenshot()}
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
