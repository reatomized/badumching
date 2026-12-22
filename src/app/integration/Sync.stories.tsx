import type { AppData } from '#entities/planner'

import preview from '#.storybook/preview'
import { inStoryFrame } from '#.storybook/storyFrame'
import { App } from '#app/App'
import { SIGN_IN_CODE, saveFromAnotherDevice, storedPlanner } from '#app/integration/server'
import { dayCard, withWeekPage } from '#pages/week/testing'
import { button, createActor, role, text, type BaseActor } from '#shared/test'

const EMAIL = 'ada@example.com'

/** Signing in from the Settings drawer with the code the email carries. */
const withSignIn = (I: Pick<BaseActor, 'click' | 'fill' | 'see'>) => ({
	requestCode: async (email: string) => {
		await I.click(button('Settings'))
		await I.click(button('Sign in'))
		await I.fill(role('textbox', 'Email'), email)
		await I.click(button('Send code'))
	},
	enterCode: (code: string) => I.fill(role('textbox', 'Six-digit code, or the pasted link'), code),
	seeSignedIn: () => I.see(button('Logged in').wait()),
})

const I = createActor().extend(withWeekPage).extend(withSignIn)

const meta = preview.meta({
	title: 'Integration/Sync',
	render: () => <App />,
	loaders: [(context) => I.init(context)],
})

export default meta

export const SignedOut = meta.story({ name: 'Signed out' })

SignedOut.test('signs in with the emailed code and uploads the planner', async (context) => {
	await I.addItem('Monday', 'Written on this laptop')
	await I.requestCode(EMAIL)
	await I.enterCode(SIGN_IN_CODE)
	await I.seeSignedIn()
	await I.see(text(`Signed in as ${EMAIL}`).within(role('status')))
	// The deployment holds the planner once the first save lands.
	await I.retryTo(() => {
		const doc = inStoryFrame(() => storedPlanner(EMAIL))(context) as AppData | null
		if (!doc?.week.days.mon.some((b) => b.text === 'Written on this laptop'))
			throw new Error('The planner is not in the deployment yet')
	}, 20)
})

SignedOut.test('takes in a save another device made', async (context) => {
	await I.requestCode(EMAIL)
	await I.enterCode(SIGN_IN_CODE)
	await I.seeSignedIn()
	let saved: AppData | null = null
	await I.retryTo(() => {
		saved = inStoryFrame(() => storedPlanner(EMAIL))(context) as AppData | null
		if (!saved) throw new Error('The first save has not landed')
	}, 20)
	// The phone writes; this tab has no control for that, so the deployment takes the save directly.
	inStoryFrame(() => {
		const doc = saved!
		const updatedAt = (doc.updatedAt ?? 0) + 1
		const tue = [
			...doc.week.days.tue,
			{ id: 'from-phone', type: 'todo' as const, text: 'Written on the phone' },
		]
		saveFromAnotherDevice(
			EMAIL,
			JSON.stringify({ ...doc, updatedAt, week: { ...doc.week, days: { ...doc.week.days, tue } } }),
			updatedAt,
		)
	})(context)
	await I.see(text('Written on the phone').within(dayCard('Tuesday')).wait())
})

SignedOut.test(
	'shows markup from another device as formatting and runs none of it',
	async (context) => {
		await I.requestCode(EMAIL)
		await I.enterCode(SIGN_IN_CODE)
		await I.seeSignedIn()
		let saved: AppData | null = null
		await I.retryTo(() => {
			saved = inStoryFrame(() => storedPlanner(EMAIL))(context) as AppData | null
			if (!saved) throw new Error('The first save has not landed')
		}, 20)
		const ran = window as { __ranSyncedScript?: boolean }
		inStoryFrame(() => {
			const doc = saved!
			const updatedAt = (doc.updatedAt ?? 0) + 1
			const text =
				'Plan <b>this</b><img src="x:" onerror="window.__ranSyncedScript = true"> ' +
				'<a href="javascript:window.__ranSyncedScript = true">now</a>'
			const tue = [{ id: 'hostile', type: 'todo' as const, text }]
			saveFromAnotherDevice(
				EMAIL,
				JSON.stringify({
					...doc,
					updatedAt,
					week: { ...doc.week, days: { ...doc.week.days, tue } },
				}),
				updatedAt,
			)
		})(context)
		await I.retryTo(async () => {
			const lines = (await I.resolveLocator(
				role('textbox', 'To-do').within(dayCard('Tuesday')).all(),
			)) as HTMLElement[]
			const shown = lines.map((line) => line.innerHTML).join(' | ')
			if (shown !== 'Plan <b>this</b> <a>now</a>') throw new Error(`Tuesday holds ${shown}`)
		}, 20)
		if (ran.__ranSyncedScript) throw new Error('The synced markup ran a script')
	},
)

SignedOut.test('signs in with the pasted link instead of the code', async () => {
	await I.requestCode(EMAIL)
	await I.enterCode(
		`https://badumching.example/?email=${encodeURIComponent(EMAIL)}&code=${SIGN_IN_CODE}`,
	)
	await I.seeSignedIn()
})

SignedOut.test('refuses a wrong code and says why', async () => {
	await I.requestCode(EMAIL)
	await I.enterCode('111111')
	await I.see(text(/That code did not work/).wait())
	await I.dontSee(button('Logged in'))
})

SignedOut.test('signing out keeps the planner on this device', async () => {
	await I.addItem('Monday', 'Stays here')
	await I.requestCode(EMAIL)
	await I.enterCode(SIGN_IN_CODE)
	await I.click(button('Logged in').wait())
	await I.click(button('Sign out'))
	await I.see(button('Sign in').wait())
	await I.see(text('Stays here').within(dayCard('Monday')))
})
