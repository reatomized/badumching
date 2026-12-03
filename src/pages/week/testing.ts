import type { BaseActor } from '#shared/test'

import { role } from '#shared/test'

/** A day card on the week, by its title: "Monday" … "Friday", "Weekend", "Notes". */
export const dayCard = (day: string) => role('region', day)

/** Week vocabulary for story actors. */
export const withWeekPage = (I: Pick<BaseActor, 'click' | 'press'>) => ({
	/** Types an item into a day's "+ Add" field and presses Enter. */
	addItem: async (day: string, text: string) => {
		await I.click(role('textbox', 'Add an item').within(dayCard(day)))
		await I.press(`${text}{Enter}`)
	},
})
