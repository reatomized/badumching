import type { Meeting } from '#entities/planner'

import { action, atom, wrap } from '@reatom/core'

import { store, parseISODate } from '#entities/planner'
import { m } from '#paraglide/messages.js'

/** Session-only import state: 'importing', 'reading' (a screenshot), 'needs-auth', a result message, or null. */
export const calendarStatusAtom = atom<string | null>(null, 'calendarStatus')

/** Thrown when we need the user to click through a sign-in popup. */
/**
 * Blocks of time that are not meetings and make poor to-dos: held time (DNS, "do not schedule"),
 * focus time, lunch, and being out of the office. Matched as whole words in the title. Applies to
 * calendar sync and screenshot imports alike.
 */
const HELD_TIME =
	/(^|[^a-z])(dns|ooo|out of (the )?office|focus time|focus block|lunch|do not schedule)([^a-z]|$)/i

export const isHeldTime = (title: string): boolean => HELD_TIME.test(title)

class AuthError extends Error {
	constructor() {
		super('needs-auth')
	}
}

// ————— Google (Google Identity Services token flow) —————

const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly'
const GOOGLE_TOKEN_KEY = 'badumching:gcal-token'

let gisLoading: Promise<void> | null = null
function loadGis(): Promise<void> {
	gisLoading ??= new Promise((resolve, reject) => {
		const s = document.createElement('script')
		s.src = 'https://accounts.google.com/gsi/client'
		s.onload = () => resolve()
		s.onerror = () => reject(new Error('could not load Google sign-in'))
		document.head.appendChild(s)
	})
	return gisLoading
}

async function googleToken(clientId: string, interactive: boolean): Promise<string> {
	try {
		const cached = JSON.parse(localStorage.getItem(GOOGLE_TOKEN_KEY) ?? 'null') as {
			token: string
			expiresAt: number
		} | null
		if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token
	} catch {
		/* fall through to a fresh token */
	}
	await loadGis()
	return new Promise((resolve, reject) => {
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const gis = (window as any).google?.accounts?.oauth2
		if (!gis) return reject(new Error('Google sign-in unavailable'))
		const client = gis.initTokenClient({
			client_id: clientId,
			scope: GOOGLE_SCOPE,
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			callback: (resp: any) => {
				if (resp.error) return reject(interactive ? new Error(resp.error) : new AuthError())
				localStorage.setItem(
					GOOGLE_TOKEN_KEY,
					JSON.stringify({
						token: resp.access_token,
						expiresAt: Date.now() + Number(resp.expires_in) * 1000,
					}),
				)
				resolve(resp.access_token)
			},
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			error_callback: (err: any) =>
				reject(
					interactive
						? new Error(err?.type === 'popup_closed' ? 'sign-in was cancelled' : 'sign-in failed')
						: new AuthError(),
				),
		})
		// '' reuses an existing Google session without asking again when possible.
		client.requestAccessToken({ prompt: interactive ? 'consent' : '' })
	})
}

async function fetchGoogleWeek(token: string, weekStartISO: string): Promise<Meeting[]> {
	const start = parseISODate(weekStartISO)
	const end = new Date(start)
	end.setDate(end.getDate() + 7)
	const params = new URLSearchParams({
		timeMin: start.toISOString(),
		timeMax: end.toISOString(),
		singleEvents: 'true',
		orderBy: 'startTime',
		maxResults: '250',
	})
	const res = await fetch(
		`https://www.googleapis.com/calendar/v3/calendars/primary/events?${params}`,
		{
			headers: { Authorization: `Bearer ${token}` },
		},
	)
	if (res.status === 401 || res.status === 403) {
		localStorage.removeItem(GOOGLE_TOKEN_KEY)
		throw new AuthError()
	}
	if (!res.ok) throw new Error(`Google Calendar returned ${res.status}`)
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const json = (await res.json()) as { items?: any[] }
	return (json.items ?? [])
		.filter((e) => e.status !== 'cancelled')
		.filter(
			(e) => e.attendees?.find((a: { self?: boolean }) => a.self)?.responseStatus !== 'declined',
		)
		.filter((e) => !isHeldTime(String(e.summary ?? '')))
		.map((e) => {
			const allDay = !e.start?.dateTime
			return {
				id: String(e.id),
				title: e.summary ?? m.meetings_no_title(),
				start: allDay ? parseISODate(e.start.date) : new Date(e.start.dateTime),
				end: allDay || !e.end?.dateTime ? undefined : new Date(e.end.dateTime),
				allDay,
			}
		})
}

// ————— Outlook (Microsoft Graph via MSAL) —————

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let msalApp: any = null

async function outlookToken(clientId: string, interactive: boolean): Promise<string> {
	const { PublicClientApplication, InteractionRequiredAuthError } =
		await import('@azure/msal-browser')
	if (!msalApp) {
		msalApp = new PublicClientApplication({
			auth: { clientId, redirectUri: window.location.origin },
			cache: { cacheLocation: 'localStorage' },
		})
		await msalApp.initialize()
	}
	const scopes = ['Calendars.Read']
	const account = msalApp.getAllAccounts()[0]
	if (account) {
		try {
			const r = await msalApp.acquireTokenSilent({ scopes, account })
			return r.accessToken
		} catch (e) {
			if (!(e instanceof InteractionRequiredAuthError)) throw e
			if (!interactive) throw new AuthError()
		}
	} else if (!interactive) {
		throw new AuthError()
	}
	const r = await msalApp.loginPopup({ scopes })
	return r.accessToken
}

async function fetchOutlookWeek(token: string, weekStartISO: string): Promise<Meeting[]> {
	const start = parseISODate(weekStartISO)
	const end = new Date(start)
	end.setDate(end.getDate() + 7)
	const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
	const res = await fetch(
		`https://graph.microsoft.com/v1.0/me/calendarView?startDateTime=${start.toISOString()}&endDateTime=${end.toISOString()}&$top=200&$orderby=start/dateTime`,
		{ headers: { Authorization: `Bearer ${token}`, Prefer: `outlook.timezone="${tz}"` } },
	)
	if (res.status === 401 || res.status === 403) throw new AuthError()
	if (!res.ok) throw new Error(`Outlook returned ${res.status}`)
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const json = (await res.json()) as { value?: any[] }
	return (json.value ?? [])
		.filter((e) => !e.isCancelled && e.responseStatus?.response !== 'declined')
		.filter((e) => !isHeldTime(String(e.subject ?? '')))
		.map((e) => ({
			id: String(e.id),
			title: e.subject ?? m.meetings_no_title(),
			allDay: Boolean(e.isAllDay),
			// With the Prefer header, dateTime arrives in the local timezone.
			start: new Date(e.start.dateTime + (e.start.timeZone === 'UTC' ? 'Z' : '')),
			end:
				e.isAllDay || !e.end?.dateTime
					? undefined
					: new Date(e.end.dateTime + (e.end.timeZone === 'UTC' ? 'Z' : '')),
		}))
}

// ————— orchestration —————

/**
 * Fetch this week's meetings and add them as to-dos on their weekday.
 * `interactive: false` only uses existing sessions; on failure it flags
 * `needs-auth` so the UI can offer a sign-in button instead of popping up
 * a blocked window.
 */
export const importWeekMeetings = action(async (interactive: boolean): Promise<void> => {
	const cfg = store.data.settings.calendar
	if (!cfg?.clientId) return
	calendarStatusAtom.set('importing')
	try {
		const token =
			cfg.provider === 'google'
				? await wrap(googleToken(cfg.clientId, interactive))
				: await wrap(outlookToken(cfg.clientId, interactive))
		const week = store.data.week.start
		const meetings =
			cfg.provider === 'google'
				? await wrap(fetchGoogleWeek(token, week))
				: await wrap(fetchOutlookWeek(token, week))
		const added = store.addMeetings(meetings)
		calendarStatusAtom.set(
			added === 0 ? m.meetings_up_to_date() : m.meetings_imported({ count: added }),
		)
	} catch (e) {
		calendarStatusAtom.set(
			e instanceof AuthError ? 'needs-auth' : m.meetings_failed({ message: (e as Error).message }),
		)
	}
}, 'importWeekMeetings')

/** Forget cached sign-in state (used on disconnect). */
export function clearCalendarTokens() {
	localStorage.removeItem(GOOGLE_TOKEN_KEY)
	msalApp = null
}
