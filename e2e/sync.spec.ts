import { expect, test } from '@playwright/test'
import { addItem, device, itemTexts, signIn, uniqueEmail } from './helpers'

test('signs in with an emailed code and keeps two devices in step', async ({ browser }) => {
	const email = uniqueEmail()
	const a = await device(browser)
	await addItem(a, 0, 'Written on A')
	await signIn(a, email)

	const b = await device(browser)
	await signIn(b, email)
	await expect.poll(() => itemTexts(b, 0)).toEqual(['Written on A'])

	await addItem(b, 1, 'Written on B')
	await expect.poll(() => itemTexts(a, 1)).toEqual(['Written on B'])

	// Both edit while the other is live: neither loses anything.
	await addItem(a, 2, 'A again')
	await addItem(b, 3, 'B again')
	await expect.poll(() => itemTexts(a, 3)).toEqual(['B again'])
	await expect.poll(() => itemTexts(b, 2)).toEqual(['A again'])
})

test('opens the sign-in link from the email and signs in', async ({ browser }) => {
	const email = uniqueEmail()
	const a = await device(browser)
	await a.locator('.settings-btn').click()
	await a.locator('.sign-in-btn').click()
	await a.locator('.settings-signin input[type=email]').fill(email)
	await a.locator('.settings-signin .primary-btn').click()
	await expect(a.locator('.code-field')).toBeVisible()
	const { execFileSync } = await import('node:child_process')
	await expect
		.poll(() => execFileSync('nub', ['exec', 'convex', 'run', 'devMailbox:latest', JSON.stringify({ email })], { encoding: 'utf8' }).trim())
		.not.toBe('null')
	const message = JSON.parse(execFileSync('nub', ['exec', 'convex', 'run', 'devMailbox:latest', JSON.stringify({ email })], { encoding: 'utf8' })) as { link: string }
	const link = new URL(message.link)
	const b = await device(browser)
	await b.goto(link.pathname + link.search)
	await b.locator('.settings-btn').click()
	await expect(b.locator('.account-btn')).toBeVisible({ timeout: 20_000 })
	await expect(b).not.toHaveURL(/code=/)
})

test('signing out keeps the planner on the device', async ({ browser }) => {
	const email = uniqueEmail()
	const a = await device(browser)
	await addItem(a, 0, 'Stays here')
	await signIn(a, email)
	await a.locator('.account-btn').click()
	await a.locator('.modal button', { hasText: 'Sign out' }).click()
	await expect(a.locator('.sign-in-btn')).toBeVisible()
	expect(await itemTexts(a, 0)).toEqual(['Stays here'])
})
