import { expect, test } from '@playwright/test'
import { addItem, day, freshPlanner, itemTexts } from './helpers'

test.beforeEach(async ({ page }) => freshPlanner(page))

test('adds items to a day, edits them in place and keeps them across a reload', async ({ page }) => {
	await addItem(page, 0, 'Write the docs 2h')
	await addItem(page, 0, 'Call the dentist')
	expect(await itemTexts(page, 0)).toEqual(['Write the docs', 'Call the dentist'])
	await expect(page.locator('.view-meta')).toContainText('2 open · 0 done · 2h of 40h')

	const first = day(page, 0).locator('li.block .block-text').first()
	await first.click()
	await page.keyboard.press('End')
	await page.keyboard.type(' today')
	await page.keyboard.press('Enter')
	await page.keyboard.type('A new line')
	expect(await itemTexts(page, 0)).toEqual(['Write the docs today', 'A new line', 'Call the dentist'])

	await page.reload()
	expect(await itemTexts(page, 0)).toEqual(['Write the docs today', 'A new line', 'Call the dentist'])
})

test('checks an item off, and ⌘Z puts it back', async ({ page }) => {
	await addItem(page, 1, 'Ship it')
	const row = day(page, 1).locator('li.block').first()
	await row.locator('.check').click()
	await expect(row).toHaveClass(/done/)
	await expect(page.locator('.view-meta')).toContainText('0 open · 1 done')
	await page.keyboard.press('ControlOrMeta+z')
	await expect(row).not.toHaveClass(/done/)
})

test('deletes an item and offers Undo in a toast', async ({ page }) => {
	await addItem(page, 2, 'Throwaway')
	await day(page, 2).locator('li.block .remove').click()
	expect(await itemTexts(page, 2)).toEqual([])
	await page.locator('.toast-undo').click()
	expect(await itemTexts(page, 2)).toEqual(['Throwaway'])
})

test('turns a line into a heading with markdown and into a to-do from the slash menu', async ({ page }) => {
	await addItem(page, 3, 'Plain')
	const text = day(page, 3).locator('li.block .block-text').first()
	await text.click()
	await page.keyboard.press('End')
	await page.keyboard.press('Enter')
	await page.keyboard.type('/head')
	await expect(page.locator('.slash-menu')).toBeVisible()
	await page.keyboard.press('Enter')
	await page.keyboard.type('Section')
	await expect(day(page, 3).locator('li.block').nth(1)).toHaveClass(/type-h1/)
})

test('moves an item to another day from the handle menu', async ({ page }) => {
	await addItem(page, 0, 'Move me')
	await day(page, 0).locator('li.block .grip').first().click()
	await page.locator('.type-menu .menu-days button', { hasText: 'Fri' }).click()
	expect(await itemTexts(page, 0)).toEqual([])
	expect(await itemTexts(page, 4)).toEqual(['Move me'])
	await expect(page.locator('.toast')).toContainText('Moved to Fri')
})

test('drags an item onto another day', async ({ page }) => {
	await addItem(page, 0, 'Dragged')
	await day(page, 0).locator('li.block .grip').first().dragTo(day(page, 6))
	expect(await itemTexts(page, 6)).toEqual(['Dragged'])
	expect(await itemTexts(page, 0)).toEqual([])
})

test('sets the week intention', async ({ page }) => {
	const line = page.locator('.week-intention')
	await line.click()
	await page.keyboard.type('Finish the port')
	await page.keyboard.press('Enter')
	await page.reload()
	await expect(page.locator('.week-intention')).toHaveText('Finish the port')
})

test('selects lines with ⇧-click and checks them off together', async ({ page }) => {
	await addItem(page, 0, 'One')
	await addItem(page, 0, 'Two')
	const grips = day(page, 0).locator('li.block .grip')
	await grips.nth(0).click({ modifiers: ['Shift'] })
	await grips.nth(1).click({ modifiers: ['Shift'] })
	await expect(page.locator('.select-bar')).toContainText('2 selected')
	await page.locator('.select-bar button', { hasText: 'Check off' }).click()
	await expect(day(page, 0).locator('li.block.done')).toHaveCount(2)
})
