import { atom } from '@reatom/core'
import type { CalendarProvider } from '../lib/types'
import { calendarStatusAtom, dataAtom, store } from '../lib/store'
import { clearCalendarTokens, importWeekMeetings } from '../lib/calendar'
import { Modal } from './Modal'

const HELP: Record<CalendarProvider, string> = {
  google:
    'In Google Cloud Console: create an OAuth Client ID (type “Web application”), add this app’s URL ' +
    'as an authorized JavaScript origin, and enable the Google Calendar API. Paste the client ID here.',
  outlook:
    'In the Azure Portal: register an app, add a Single-page application platform with this app’s URL ' +
    'as the redirect URI, and grant delegated Calendars.Read permission. Paste the Application (client) ID here.',
}

export function CalendarSettings({ onClose }: { onClose: () => void }) {
  const cfg = dataAtom().settings.calendar
  const provider = atom<CalendarProvider>(cfg?.provider ?? 'google', 'calendarSettings.provider')
  const clientId = atom(cfg?.clientId ?? '', 'calendarSettings.clientId')

  return (
    <Modal label="Calendar sync" onClose={onClose}>
      <div class="modal">
        <h2>Calendar sync</h2>
        <p class="modal-sub">Each Monday, this week’s meetings are imported as to-dos on their day.</p>

        <div class="field">
          <label>Provider</label>
          <div class="theme-seg">
            <button class={() => (provider() === 'google' ? 'active' : '')} on:click={() => provider.set('google')}>
              Google
            </button>
            <button class={() => (provider() === 'outlook' ? 'active' : '')} on:click={() => provider.set('outlook')}>
              Outlook
            </button>
          </div>
        </div>

        <div class="field">
          <label>OAuth client ID</label>
          <input
            class="text-field"
            model:value={clientId}
            placeholder={() => (provider() === 'google' ? '….apps.googleusercontent.com' : 'xxxxxxxx-xxxx-…')}
          />
          <p class="field-help">
            {() => HELP[provider()]} The current URL is <code>{window.location.origin}</code>.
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
              Disconnect
            </button>
          ) : null}
          <button class="ghost-btn" on:click={onClose}>
            Cancel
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
            Connect &amp; import
          </button>
        </div>
      </div>
    </Modal>
  )
}
