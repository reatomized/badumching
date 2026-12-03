import { expect, test } from '@playwright/test'
import { freshPlanner } from './helpers'

test.beforeEach(async ({ page }) => freshPlanner(page))

const open = (page: import('@playwright/test').Page, name: string) => page.locator('.sidebar .nav-item', { hasText: name }).first().click()

test('each page has its own address, and Back returns to the week', async ({ page }) => {
	await open(page, 'Board')
	await expect(page).toHaveURL(/\/page\//)
	await expect(page.locator('.view-title')).toHaveValue('Board')
	await page.goBack()
	await expect(page.locator('.week-grid')).toBeVisible()
	await page.goForward()
	await expect(page.locator('.board')).toBeVisible()
})

test('creates a document page and writes in it', async ({ page }) => {
	await page.locator('.new-page-btn').click()
	await page.locator('.panel-name-input').fill('Trip')
	await page.locator('.panel-name-input').press('Enter')
	await expect(page.locator('.view-title')).toHaveValue('Trip')
	await page.locator('.doc-body .add-line').click()
	await page.keyboard.type('Pack the tent')
	await page.keyboard.press('Enter')
	await page.keyboard.type('Book the ferry')
	await expect(page.locator('.doc-body li.block .block-text')).toHaveText(['Pack the tent', 'Book the ferry'])
	await expect(page.locator('.sidebar .nav-item', { hasText: 'Trip' })).toBeVisible()
})

test('adds a card to a board column and opens it', async ({ page }) => {
	await open(page, 'Board')
	const todo = page.locator('.board-col').first()
	await todo.locator('.add-input').fill('Hire a designer')
	await todo.locator('.add-input').press('Enter')
	await expect(todo.locator('li.block .block-text').last()).toHaveText('Hire a designer')
	await todo.locator('li.block').last().locator('.card-open').click()
	await expect(page.locator('.card-modal .idea-title')).toHaveText('Hire a designer')
	await page.locator('.card-modal .col-pick', { hasText: 'Done' }).click()
	await expect(page.locator('.board-col').nth(2).locator('li.block .block-text')).toContainText(['Hire a designer'])
})

test('adds a journal entry from the template', async ({ page }) => {
	await open(page, 'Gratitude Journal')
	const before = await page.locator('.entry-card:not(.template)').count()
	await page.locator('button', { hasText: 'New entry' }).click()
	await expect(page.locator('.entry-card:not(.template)')).toHaveCount(before + 1)
})

test('adds a Gantt task and renames it', async ({ page }) => {
	await open(page, 'Gantt')
	await expect(page.locator('.gantt-row[data-task]')).toHaveCount(4)
	await page.locator('.gantt-add').click()
	await expect(page.locator('.gantt-row[data-task]')).toHaveCount(5)
	await page.keyboard.type('Retro')
	await page.keyboard.press('Enter')
	await expect(page.locator('.gantt-name').last()).toHaveValue('Retro')
})

test('creates a social page and puts an idea on a day', async ({ page }) => {
	await page.locator('.new-page-btn').click()
	await page.locator('.panel-kind', { hasText: 'Social' }).click()
	await page.locator('.panel-name-input').fill('Posts')
	await page.locator('.panel-name-input').press('Enter')
	const ideas = page.locator('.social-lane').first()
	await expect(ideas.locator('li.block')).toHaveCount(2)
	await ideas.locator('li.block').first().locator('.post-open').click()
	await page.locator('.idea-modal .idea-day').nth(1).click()
	await expect(ideas.locator('.post-day')).toHaveCount(1)
})

test('searches with ⌘K and jumps to the item', async ({ page }) => {
	await page.locator('.week-grid > section.day-card').first().locator('.add-input').fill('Find the needle')
	await page.locator('.week-grid > section.day-card').first().locator('.add-input').press('Enter')
	await open(page, 'Board')
	await page.keyboard.press('ControlOrMeta+k')
	await page.locator('.palette-input').fill('needle')
	await page.keyboard.press('Enter')
	await expect(page.locator('.week-grid')).toBeVisible()
	await expect(page.locator('.palette')).toHaveCount(0)
})

test('switches theme and accent in Settings', async ({ page }) => {
	await page.locator('.settings-btn').click()
	await page.locator('.theme-seg[aria-label="Theme"] button', { hasText: 'Dark' }).click()
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
	await page.locator('.swatch[aria-label="rose"]').click()
	await expect(page.locator('html')).toHaveAttribute('data-accent', 'rose')
})

test('the guide opens from Settings and Escape closes it', async ({ page }) => {
	await page.locator('.settings-btn').click()
	await page.locator('button', { hasText: 'How this works' }).click()
	await expect(page).toHaveURL(/\/guide$/)
	await expect(page.locator('.settings-drawer')).toHaveCount(0)
	await page.keyboard.press('Escape')
	await expect(page.locator('.week-grid')).toBeVisible()
})

test('the week works on a phone @phone', async ({ page }) => {
	await page.locator('.week-grid > section.day-card').first().locator('.add-input').fill('On the go')
	await page.locator('.week-grid > section.day-card').first().locator('.add-input').press('Enter')
	await expect(page.locator('.week-grid > section.day-card').first().locator('li.block')).toHaveCount(1)
	await page.locator('.menu-toggle').click()
	await page.locator('.sidebar .nav-item', { hasText: 'Board' }).click()
	await expect(page.locator('.board')).toBeVisible()
})
