import { execFileSync } from 'node:child_process'
import { expect, type Browser, type Page } from '@playwright/test'

/** A fresh, empty planner in this browser. */
export async function freshPlanner(page: Page) {
	await page.goto('/')
	await page.evaluate(() => localStorage.clear())
	await page.reload()
	await expect(page.locator('.week-grid')).toBeVisible()
}

/** A day card on the week: 0 is Monday, 5 the weekend, 6 Notes. */
export const day = (page: Page, index: number) => page.locator('.week-grid > section.day-card').nth(index)

/** Add an item through a card's "+ Add" field. */
export async function addItem(page: Page, index: number, text: string) {
	const input = day(page, index).locator(':scope > .add-input')
	await input.fill(text)
	await input.press('Enter')
}

export const itemTexts = (page: Page, index: number) => day(page, index).locator('li.block .block-text').allInnerTexts()

/** The newest sign-in code the dev mailbox holds for an address. */
export function mailboxCode(email: string): string {
	const out = execFileSync('nub', ['exec', 'convex', 'run', 'devMailbox:latest', JSON.stringify({ email })], { encoding: 'utf8' })
	const message = JSON.parse(out) as { code: string } | null
	if (!message) throw new Error(`No sign-in email for ${email}`)
	return message.code
}

/** Sign in from the settings drawer with an emailed code. */
export async function signIn(page: Page, email: string) {
	await page.locator('.settings-btn').click()
	await page.locator('.sign-in-btn').click()
	await page.locator('.settings-signin input[type=email]').fill(email)
	await page.locator('.settings-signin .primary-btn').click()
	await expect(page.locator('.code-field')).toBeVisible()
	await expect.poll(() => {
		try {
			return mailboxCode(email)
		} catch {
			return ''
		}
	}).toMatch(/^\d{6}$/)
	await page.locator('.code-field').fill(mailboxCode(email))
	await expect(page.locator('.account-btn')).toBeVisible({ timeout: 20_000 })
}

/** A second device: its own browser storage. */
export async function device(browser: Browser) {
	const context = await browser.newContext({ viewport: { width: 1400, height: 900 } })
	const page = await context.newPage()
	await freshPlanner(page)
	return page
}

export const uniqueEmail = () => `e2e-${Date.now()}-${Math.round(Math.random() * 1e6)}@example.com`
