import { action, atom, computed, reatomRoute } from '@reatom/core'

/** What the main column shows. */
export type View =
	| { name: 'week' }
	| { name: 'list'; listId: string }
	| { name: 'archive'; weekId: string }
	/** The guide: how goals work, and what an agent can be asked for. Reached from Settings; closing returns to `from`. */
	| { name: 'guide'; from?: View | undefined }

/** The week: the app's home. */
export const weekRoute = reatomRoute('', 'weekRoute')
/** A page from the sidebar: a document, journal, board, Gantt or social page. */
export const pageRoute = reatomRoute('page/:listId', 'pageRoute')
/** An archived week, read-only. */
export const archiveRoute = reatomRoute('archive/:weekId', 'archiveRoute')
/** The guide: how goals work, and what an agent can be asked for. */
export const guideRoute = reatomRoute('guide', 'guideRoute')

/** Where closing the guide returns to; the guide is reached from wherever the person was. */
const guideFromAtom = atom<View | undefined>(undefined, 'guideFrom')

/** What the main column shows, read from the address. */
export const viewAtom = computed((): View => {
	const page = pageRoute()
	if (page) return { name: 'list', listId: page.listId }
	const archived = archiveRoute()
	if (archived) return { name: 'archive', weekId: archived.weekId }
	if (guideRoute()) return { name: 'guide', from: guideFromAtom() }
	return { name: 'week' }
}, 'view')

/** Show a view: the one way the interface and the assistant's tools move between views. */
export const goView = action((view: View) => {
	switch (view.name) {
		case 'week':
			weekRoute.go()
			return
		case 'list':
			pageRoute.go({ listId: view.listId })
			return
		case 'archive':
			archiveRoute.go({ weekId: view.weekId })
			return
		case 'guide':
			guideFromAtom.set(view.from)
			guideRoute.go()
			return
	}
}, 'goView')
