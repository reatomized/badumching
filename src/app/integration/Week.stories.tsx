import preview from '#.storybook/preview'
import { App } from '#app/App'
import { dayCard, withWeekPage } from '#pages/week/testing'
import { button, createActor, role, text } from '#shared/test'

const I = createActor().extend(withWeekPage)

const meta = preview.meta({
	title: 'Integration/Week',
	render: () => <App />,
	loaders: [(context) => I.init(context)],
})

export default meta

export const EmptyWeek = meta.story({ name: 'Empty week' })

EmptyWeek.test('adds items to a day and edits one in place', async () => {
	await I.addItem('Monday', 'Write the docs 2h')
	await I.addItem('Monday', 'Call the dentist')
	await I.see(text(/^2 open · 0 done/))
	await I.see(text('2h of 40h'))

	await I.click(text('Write the docs').within(dayCard('Monday')))
	await I.press('{End} today{Enter}A new line')
	const lines = await I.grabTextFromAll(role('textbox', 'To-do').within(dayCard('Monday')).all())
	if (lines.join('|') !== 'Write the docs today|A new line|Call the dentist')
		throw new Error(`Monday reads ${lines.join(' | ')}`)
})

EmptyWeek.test('checks an item off, and ⌘Z puts it back', async () => {
	await I.addItem('Tuesday', 'Ship it')
	await I.click(button('Mark done').within(dayCard('Tuesday')))
	await I.see(button('Mark not done').within(dayCard('Tuesday')))
	await I.see(text(/^0 open · 1 done/))
	await I.press('{Control>}z{/Control}')
	await I.see(button('Mark done').within(dayCard('Tuesday')))
})

EmptyWeek.test('deletes an item and offers Undo', async () => {
	await I.addItem('Wednesday', 'Throwaway')
	await I.click(button('Delete').within(dayCard('Wednesday')))
	await I.dontSee(text('Throwaway'))
	await I.see(text('Deleted 1 item').within(role('status')))
	await I.click(button('Undo'))
	await I.see(text('Throwaway').within(dayCard('Wednesday')))
})

EmptyWeek.test('turns a new line into a heading from the slash menu', async () => {
	await I.addItem('Thursday', 'Plain')
	await I.click(text('Plain').within(dayCard('Thursday')))
	await I.press('{End}{Enter}/head')
	await I.see(button(/Heading 1/))
	await I.press('{Enter}Section')
	await I.see(role('textbox', 'Heading 1').within(dayCard('Thursday')))
})

EmptyWeek.test('moves an item to Friday from its handle menu', async () => {
	await I.addItem('Monday', 'Move me')
	await I.click(button('Move or turn into').within(dayCard('Monday')))
	await I.click(button('Fri'))
	await I.see(text('Move me').within(dayCard('Friday')))
	await I.dontSee(text('Move me').within(dayCard('Monday')))
	await I.see(text('Moved to Fri').within(role('status')))
})

EmptyWeek.test('sets the week intention', async () => {
	await I.click(role('textbox', 'Intention for the week'))
	await I.press('Finish the port{Enter}')
	await I.see(text('Finish the port').within(role('textbox', 'Intention for the week')))
})

EmptyWeek.test('selects lines with ⇧-click and checks them off together', async () => {
	await I.addItem('Monday', 'One')
	await I.addItem('Monday', 'Two')
	const handles = (await I.resolveLocator(
		button('Move or turn into').within(dayCard('Monday')).all(),
	)) as HTMLElement[]
	await I.press('{Shift>}')
	for (const handle of handles) await I.click(() => handle)
	await I.press('{/Shift}')
	await I.see(text('2 selected'))
	await I.click(button('Check off'))
	await I.seeNumberOfElements(button('Mark not done').within(dayCard('Monday')).all(), 2)
})

export const Phone = meta.story({
	name: 'Phone',
	globals: { viewport: { value: 'phone', isRotated: false } },
})

Phone.test('[phone] adds an item and opens a page from the menu', async () => {
	await I.addItem('Monday', 'On the go')
	await I.see(text('On the go').within(dayCard('Monday')))
	await I.click(button('Open menu'))
	await I.click(button('Board'))
	await I.see(role('textbox', 'Page name'))
})
