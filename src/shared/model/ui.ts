import { action, atom } from '@reatom/core'

/** A button on a notice, e.g. reloading into a new version. */
export interface NoticeAction {
	label: string
	run: () => void
}

/** A request, from a tool, to open the Settings drawer or one of its connection panels; the sidebar clears it once opened. */
export type PanelRequest = 'settings' | 'calendar' | 'sync' | 'voice'

/** A bottom-centre message, usually offering Undo after a deletion. */
export interface Notice {
	id: number
	text: string
	action?: NoticeAction | undefined
}

/** Settings › Connections panel a tool asked to open; the sidebar clears it once opened. */
export const panelRequestAtom = atom<PanelRequest | undefined>(undefined, 'panelRequest')
/** The ⌘K search palette. */
export const paletteAtom = atom(false, 'palette')
/** The voice & chat side panel. */
export const assistantOpenAtom = atom(false, 'assistantOpen')
/** The Monday review sheet, floating over whatever is open. */
export const reviewOpenAtom = atom(false, 'reviewOpen')
export const noticeAtom = atom<Notice | null>(null, 'notice')
/** Bottom-centre notice; with an action it offers that instead of Undo. */
export const notify = action((text: string, noticeAction?: NoticeAction) => {
	noticeAtom.set({ id: Date.now(), text, action: noticeAction })
}, 'notify')
