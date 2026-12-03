import { m } from '#paraglide/messages.js'
/**
 * `rule` is a divider: a line across the page with no text of its own. `calendar` is a month
 * calendar dropped into a page: it holds no text either, and shows the page's dated items (its
 * `schedule`), so a page keeps one.
 */
export type BlockType =
	| 'todo'
	| 'bullet'
	| 'number'
	| 'toggle'
	| 'h1'
	| 'h2'
	| 'text'
	| 'image'
	| 'table'
	| 'goal'
	| 'rule'
	| 'calendar'

/** Where a line's text sits; absent → left. */
export type Align = 'center' | 'right'

export interface Block {
	id: string
	type: BlockType
	/** Inline HTML from the editor (bold/italic/strike/underline/code/link/color). */
	text: string
	/** To-dos only. */
	done?: boolean | undefined
	/** Toggles only. */
	collapsed?: boolean | undefined
	/** Toggles only: nested blocks. */
	children?: Block[] | undefined
	/** True when this item was copied forward from an unfinished item last week. */
	carried?: boolean | undefined
	/** Rollovers this to-do has sat through without getting done. */
	carries?: number | undefined
	/** Calendar event this to-do was imported from (dedupe key). */
	eventId?: string | undefined
	/**
	 * The day the calendar had that event on at the last import. A later import that finds it on
	 * another day knows the meeting was rescheduled; a block sitting somewhere else than this was
	 * moved by hand, and is left where it was put.
	 */
	eventDay?: DayKey | undefined
	/** Board card property values, keyed by the board's CardFieldDef id. */
	fields?: Record<string, string> | undefined
	/** Routine this to-do is an instance of; instances come back every week. */
	routineId?: string | undefined
	/** How long this will take, in minutes: an estimate on a to-do, or a meeting's length from the calendar. */
	minutes?: number | undefined
	/** Images: the picture, a data URL until sync hosts it or a web URL; `text` is the caption. */
	src?: string | undefined
	/** Tables: cell HTML, row by row. */
	rows?: string[][] | undefined
	/** Tables: the first row is a header. */
	header?: boolean | undefined
	align?: Align | undefined
	/** Goals only: index into the tag palette; absent → a colour derived from the id. */
	hue?: number | undefined
	/** The goal this item serves, by the goal block's id. Optional; most items have none. */
	goalId?: string | undefined
	/** Prep to-dos: the meeting (its eventId) this one prepares for, so it is never added twice. */
	prepFor?: string | undefined
}

/**
 * Card field kinds. `estimate` holds a number of working days; `depends` holds ids of other cards
 * on the same board (CSV) that must finish first. Both feed the Gantt planners, workback and forward.
 */
export type CardFieldType = 'text' | 'date' | 'person' | 'tags' | 'estimate' | 'depends'

/** A board-level tag; cards reference tags by id (CSV in the field value). */
export interface BoardTag {
	id: string
	name: string
	color: string
	/** Social pages: posts a week aimed at on this platform. */
	target?: number | undefined
}

/** One property in a board's card template. */
export interface CardFieldDef {
	id: string
	name: string
	type: CardFieldType
}

export interface Meeting {
	id: string
	title: string
	start: Date
	/** Absent for all-day events and providers that gave none. */
	end?: Date | undefined
	allDay: boolean
}

export type CalendarProvider = 'google' | 'outlook'

export interface CalendarConfig {
	provider: CalendarProvider
	clientId: string
	/** Week start (ISO) of the last successful import. */
	lastImport?: string | undefined
}

export const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'weekend', 'notes'] as const
export type DayKey = (typeof DAY_KEYS)[number]

export const WEEKDAYS: { key: DayKey; label: string; short: string; offset: number }[] = [
	{ key: 'mon', label: m.week_day_monday(), short: m.week_short_monday(), offset: 0 },
	{ key: 'tue', label: m.week_day_tuesday(), short: m.week_short_tuesday(), offset: 1 },
	{ key: 'wed', label: m.week_day_wednesday(), short: m.week_short_wednesday(), offset: 2 },
	{ key: 'thu', label: m.week_day_thursday(), short: m.week_short_thursday(), offset: 3 },
	{ key: 'fri', label: m.week_day_friday(), short: m.week_short_friday(), offset: 4 },
]

export interface Week {
	id: string
	/** ISO date (yyyy-mm-dd) of the week's Monday. */
	start: string
	days: Record<DayKey, Block[]>
	/** Archived weeks: true once the Monday review of this week has been finished. */
	reviewed?: boolean | undefined
	/** One line under the title: what this week is for. */
	intention?: string | undefined
}

export type PageKind = 'list' | 'doc' | 'journal' | 'board' | 'gantt' | 'social'

export interface JournalEntry {
	id: string
	/** ISO date (yyyy-mm-dd). */
	date: string
	blocks: Block[]
}

export interface BoardColumn {
	id: string
	name: string
	blocks: Block[]
}

export interface GanttTask {
	id: string
	name: string
	/** ISO dates (yyyy-mm-dd), inclusive. */
	start: string
	end: string
	/** Index into TASK_HUES; stays with the task so bars keep their color when rows come and go. */
	hue?: number | undefined
	/** Board card this task was built from by a workback, so a re-run updates it in place. */
	cardId?: string | undefined
	/** Tasks on the same page that must finish before this one starts; drawn as connectors. */
	dependsOn?: string[] | undefined
}

export interface List {
	id: string
	name: string
	/** Page template; absent → 'list'. */
	kind?: PageKind | undefined
	items: Block[]
	/** Journal pages: entries, newest first. */
	entries?: JournalEntry[] | undefined
	/** Journal pages: blocks that seed each new entry. */
	template?: Block[] | undefined
	/** Board pages: kanban columns. */
	columns?: BoardColumn[] | undefined
	/** Board pages: the editable card template — fields every card shows. */
	cardFields?: CardFieldDef[] | undefined
	/** Board pages: the tag palette cards pick from. */
	tags?: BoardTag[] | undefined
	/** Gantt pages: scheduled tasks. */
	tasks?: GanttTask[] | undefined
	/**
	 * Blocks by ISO date. Social pages: posts by the day they go out (`items` holds the ideas and
	 * drafts not yet on a day). Document pages: the items on the page's calendar block.
	 */
	schedule?: Record<string, Block[]> | undefined
	/** Social pages: how much of the calendar shows; absent → the month ahead. */
	calendar?: 'week' | 'month' | undefined
	/**
	 * Gantt pages built from a board: the board, and the date the plan was anchored to: `due` for a
	 * workback, `start` for a forward plan. The key predates forward plans.
	 */
	workback?: { boardId: string; due?: string; start?: string } | undefined
	/** Per-page cover image (data URL or Unsplash URL) and vertical crop. */
	cover?: string | undefined
	coverPos?: number | undefined
	coverCredit?: CoverCredit | undefined
	/** True → no cover banner on this page (the image, if any, is kept). */
	coverHidden?: boolean | undefined
	/** Sidebar folder this page lives in; absent → top level. */
	folderId?: string | undefined
	/** True → this page's Goal blocks are goals items can link to. Any number of pages can carry it. */
	goals?: boolean | undefined
}

export type Theme = 'light' | 'system' | 'dark'

/** Attribution for an Unsplash cover, per their API guidelines. */
export interface CoverCredit {
	name: string
	url: string
}
/** The look the planner wears: 'clean' is the paper design, 'modern' the dark-first tonal one. */
export type Look = 'clean' | 'modern'

/** How an item shows the goal it is linked to; 'none' keeps the link but shows nothing. */
export type GoalMarker = 'tag' | 'plain' | 'dot' | 'none'

export const GOAL_MARKERS: { id: GoalMarker; label: string }[] = [
	{ id: 'tag', label: m.goals_marker_tag() },
	{ id: 'plain', label: m.goals_marker_plain() },
	{ id: 'dot', label: m.goals_marker_dot() },
	{ id: 'none', label: m.goals_marker_none() },
]

/** The saved marker, or the default for anything unset or retired (the old "eyebrow" style). */
export const goalMarkerOf = (value: string | undefined): GoalMarker =>
	GOAL_MARKERS.some((m) => m.id === value) ? (value as GoalMarker) : 'tag'

interface Settings {
	/** A preset id from ACCENTS, or a custom #rrggbb from the color picker. */
	accent: string
	theme: Theme
	/** Which look the planner wears; absent → clean. */
	look?: Look | undefined
	/** Data URL of an uploaded cover image; absent → placeholder art. */
	cover?: string | undefined
	/** Vertical crop of the cover image, 0 (top) – 100 (bottom). */
	coverPos?: number | undefined
	/** True → no cover banner at all (the image, if any, is kept for later). */
	coverHidden?: boolean | undefined
	calendar?: CalendarConfig | undefined
	/** Anthropic API key for screenshot imports; stored locally only. */
	anthropicKey?: string | undefined
	/** Unsplash access key for cover search; stored locally only. */
	unsplashKey?: string | undefined
	/** Gemini API key for live voice and cobrowsing help; stored locally only. */
	geminiKey?: string | undefined
	coverCredit?: CoverCredit | undefined
	/** Hours of work a weekday holds, for the capacity readout; absent → 8. */
	dayHours?: number | undefined
	/** The one goals page from before pages carried `goals` themselves; still counts as a goals page. */
	goalsPageId?: string | undefined
	/** How a linked item shows its goal; absent → tag. */
	goalMarker?: GoalMarker | undefined
	/** True → a to-do rises to the top of its list when checked off (order.ts); absent → it stays put. */
	doneToTop?: boolean | undefined
	/** True → imported meetings show their title only; absent → the time is shown ahead of it. The time stays in the item. */
	hideMeetingTimes?: boolean | undefined
}

export interface Folder {
	id: string
	name: string
}

/** The days a routine can land on: the five weekdays, and the weekend as one. */
export type RoutineDay = Exclude<DayKey, 'notes'>

/** A to-do that comes back on a schedule. Each day gets its own instance. */
export interface Routine {
	id: string
	text: string
	/** Monday to Friday, or the days listed in `days`. */
	repeat: 'weekdays' | 'custom'
	/** Which days, when `repeat` is 'custom'; in week order. */
	days?: RoutineDay[] | undefined
	/** Every instance takes this long; absent → no estimate. */
	minutes?: number | undefined
	/** Every instance serves this goal. */
	goalId?: string | undefined
}

export interface AppData {
	version: 1
	/** When this document last changed on any device (ms since epoch); newer wins when syncing. */
	updatedAt?: number | undefined
	week: Week
	archive: Week[]
	lists: List[]
	folders: Folder[]
	/** Sidebar order of the top-level pages and folders, by id; anything missing comes after, pages first. */
	order?: string[] | undefined
	routines: Routine[]
	settings: Settings
}
