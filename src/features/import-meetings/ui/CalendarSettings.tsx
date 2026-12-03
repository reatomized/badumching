import type { CalendarProvider } from '#entities/planner'

import { atom } from '@reatom/core'

import { dataAtom, store } from '#entities/planner'
import { m } from '#paraglide/messages.js'
import { Modal } from '#shared/ui'

import { calendarStatusAtom, clearCalendarTokens, importWeekMeetings } from '../model/calendar'

const HELP: Record<CalendarProvider, string> = {
	google: m.meetings_help_google(),
	outlook: m.meetings_help_outlook(),
}

export function CalendarSettings({ onClose }: { onClose: () => void }) {
	const cfg = dataAtom().settings.calendar
	const provider = atom<CalendarProvider>(cfg?.provider ?? 'google', 'calendarSettings.provider')
	const clientId = atom(cfg?.clientId ?? '', 'calendarSettings.clientId')

	return (
		<Modal label={m.meetings_calendar_sync()} onClose={onClose}>
			<div class="modal">
				<h2>{m.meetings_calendar_sync()}</h2>
				<p class="modal-sub">{m.meetings_each_monday_this_weeks_meetings()}</p>

				<div class="field">
					<label>{m.meetings_provider()}</label>
					<div class="theme-seg">
						<button
							class={() => (provider() === 'google' ? 'active' : '')}
							on:click={() => provider.set('google')}
						>
							{m.meetings_google()}
						</button>
						<button
							class={() => (provider() === 'outlook' ? 'active' : '')}
							on:click={() => provider.set('outlook')}
						>
							{m.meetings_outlook()}
						</button>
					</div>
				</div>

				<div class="field">
					<label>{m.meetings_oauth_client_id()}</label>
					<input
						class="text-field"
						model:value={clientId}
						placeholder={() =>
							provider() === 'google' ? '….apps.googleusercontent.com' : 'xxxxxxxx-xxxx-…'
						}
					/>
					<p class="field-help">
						{() => HELP[provider()]} {m.meetings_the_current_url_is()}{' '}
						<code>{window.location.origin}</code>.
					</p>
				</div>

				<div class="modal-actions">
					{cfg ? (
						<button
							class="ghost-btn danger"
							on:click={() => {
								clearCalendarTokens()
								store.setCalendarConfig(undefined)
								calendarStatusAtom.set(null)
								onClose()
							}}
						>
							{m.meetings_disconnect()}
						</button>
					) : null}
					<button class="ghost-btn" on:click={onClose}>
						{m.meetings_cancel()}
					</button>
					<button
						class="primary-btn"
						disabled={() => !clientId().trim()}
						on:click={() => {
							store.setCalendarConfig({ provider: provider(), clientId: clientId().trim() })
							onClose()
							void importWeekMeetings(true)
						}}
					>
						{m.meetings_connect_import()}
					</button>
				</div>
			</div>
		</Modal>
	)
}
