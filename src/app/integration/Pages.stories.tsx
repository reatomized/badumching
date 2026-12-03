import preview from '#.storybook/preview'
import { App } from '#app/App'
import { dayCard, withWeekPage } from '#pages/week/testing'
import { button, createActor, heading, role, text } from '#shared/test'

const I = createActor().extend(withWeekPage)

const meta = preview.meta({
	title: 'Integration/Pages',
	render: () => <App />,
	loaders: [(context) => I.init(context)],
})

export default meta

const pageName = role('textbox', 'Page name')

export const StarterPages = meta.story({ name: 'Starter pages' })

StarterPages.test('opens a page from the sidebar and returns to the week', async () => {
	await I.click(button('Board'))
	await I.seeInField(pageName, 'Board')
	await I.click(button('This Week'))
	await I.see(dayCard('Monday'))
})

StarterPages.test('creates a document page and writes in it', async () => {
	await I.click(button('New page'))
	await I.press('Trip{Enter}')
	await I.seeInField(pageName, 'Trip')
	await I.click(role('textbox', 'New line'))
	await I.press('Pack the tent{Enter}Book the ferry')
	await I.see(text('Pack the tent'))
	await I.see(text('Book the ferry'))
	await I.see(button('Trip'))
})

StarterPages.test('adds a card to a board column and moves it to Done', async () => {
	await I.click(button('Board'))
	const todo = role('region', 'To do')
	await I.click(role('textbox', 'Add an item').within(todo))
	await I.press('Hire a designer{Enter}')
	await I.see(text('Hire a designer').within(todo))
	await I.click(button('Open Hire a designer').within(todo))
	await I.click(button('Done').within(role('group', 'Columns')))
	await I.press('{Escape}')
	await I.see(text('Hire a designer').within(role('region', 'Done')))
})

StarterPages.test('adds a journal entry', async () => {
	await I.click(button('Gratitude Journal'))
	await I.click(button('New entry'))
	await I.dontSee(text(/No entries yet/))
})

StarterPages.test('adds a Gantt task and names it', async () => {
	await I.click(button('Gantt'))
	await I.click(button('+ Add task'))
	await I.press('Retro{Enter}')
	const names = (await I.resolveLocator(role('textbox', 'Task name').all())) as HTMLInputElement[]
	if (names.at(-1)?.value !== 'Retro') throw new Error('The new task is not named Retro')
})

StarterPages.test('creates a social page and puts an idea on a day', async () => {
	await I.click(button('New page'))
	await I.click(button(/^Social/))
	await I.click(role('textbox', /give it a name/))
	await I.press('Posts{Enter}')
	await I.seeInField(pageName, 'Posts')
	const ideas = role('region', 'Ideas')
	const [first] = (await I.resolveLocator(
		button(/^Open /)
			.within(ideas)
			.all(),
	)) as HTMLElement[]
	await I.click(() => first!)
	const week = role('group', 'Days this week')
	const days = (await I.resolveLocator(button().within(week).all())) as HTMLElement[]
	await I.click(() => days[1]!)
	await I.seeNumberOfElements(button().options({ pressed: true }).within(week).all(), 1)
})

StarterPages.test('searches with ⌘K and jumps to the item', async () => {
	await I.addItem('Monday', 'Find the needle')
	await I.click(button('Board'))
	await I.press('{Control>}k{/Control}')
	await I.press('needle')
	await I.see(role('option', /Find the needle/))
	await I.press('{Enter}')
	await I.see(text('Find the needle').within(dayCard('Monday')))
	await I.dontSee(role('combobox'))
})

StarterPages.test('switches theme and accent in Settings', async () => {
	await I.click(button('Settings'))
	await I.click(button('Dark').within(role('group', 'Theme')))
	await I.seeAttribute(() => document.documentElement, 'data-theme', 'dark')
	await I.click(button('rose').within(role('group', 'Accent color')))
	await I.seeAttribute(() => document.documentElement, 'data-accent', 'rose')
})

StarterPages.test('opens the guide from Settings, and Escape closes it', async () => {
	await I.click(button('Settings'))
	await I.click(button('How this works'))
	await I.waitExit(role('dialog', 'Settings'))
	await I.see(heading('How goals work').wait())
	await I.press('{Escape}')
	await I.see(dayCard('Monday'))
})
