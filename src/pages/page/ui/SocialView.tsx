import type { Block, BoardTag, List } from '#entities/planner'

import { atom, computed, peek, type Computed, wrap } from '@reatom/core'

import {
	store,
	type BlockRef,
	type Loc,
	dayDate,
	parseISODate,
	patchEach,
	toISODate,
	weekStart,
	PLATFORMS_FIELD,
	STAGE_LABEL,
	STATUS_FIELD,
	laneBlocks,
	nextDayWithRoom,
	nextStage,
	platformIds,
	scheduled,
	stageOf,
	stateOf,
	asking,
	awaiting,
	stageBehind,
	weekTally,
	withStage,
	type Placed,
} from '#entities/planner'
import {
	AddBlock,
	BlockItem,
	blockRows,
	TitleEditor,
	DropLine,
	todoDrop,
} from '#features/edit-blocks'
import { m } from '#paraglide/messages.js'
import { getLocale } from '#paraglide/runtime.js'
import { multilineText, plainText } from '#shared/lib'
import { dismissable, Modal, each, keyed, when } from '#shared/ui'

import { TagPicker, tagChipStyle } from './BoardView'

type ScheduleLoc = Extract<Loc, { kind: 'schedule' }>

const NONE: Block[] = []
/** The month ahead: this week and the four after it. */
const WEEKS_AHEAD = 5

const fmt = (d: Date) => d.toLocaleDateString(getLocale(), { month: 'short', day: 'numeric' })
/** "Wed, Sep 23": a day named well enough to pick from a list. */
const fmtDay = (iso: string) =>
	parseISODate(iso).toLocaleDateString(getLocale(), {
		weekday: 'short',
		month: 'short',
		day: 'numeric',
	})
const fmtLong = (iso: string) =>
	parseISODate(iso).toLocaleDateString(getLocale(), {
		weekday: 'long',
		month: 'short',
		day: 'numeric',
	})
const todayISO = () => toISODate(new Date())

/** "Sep 21 – 27" inside one month, "Sep 28 – Oct 4" across two. */
function rangeLabel(start: string, days: number): string {
	const a = parseISODate(start)
	const b = dayDate(start, days - 1)
	return a.getMonth() === b.getMonth() ? `${fmt(a)} – ${b.getDate()}` : `${fmt(a)} – ${fmt(b)}`
}

/** An idea or post by id, wherever it sits on the page. */
function findPost(list: List, id: string): Placed | undefined {
	const idea = list.items.find((b) => b.id === id)
	if (idea) return { block: idea, loc: { kind: 'list', listId: list.id } }
	return scheduled(list).find((p) => p.block.id === id)
}

/** A key for where a block sits: a row is rebuilt when its block moves between a lane and a day. */
const locKey = (loc: Loc) => (loc.kind === 'schedule' ? loc.date : 'lane')

/**
 * Keeps a block at the stage it already reads as when it moves between a lane and a day: older
 * data carries no stage, and a bare idea dropped on a day would otherwise read as a draft there.
 */
const keepStage = (b: Block, ref: BlockRef): Partial<Block> =>
	withStage(b, stageOf(b, ref.loc.kind === 'schedule'))

/** Moves posts to the end of `to`, changing each as `patch` says. */
const move = (refs: BlockRef[], to: Loc, patch: (b: Block, ref: BlockRef) => Partial<Block>) =>
	store.moveMany(refs, to, undefined, undefined, patchEach(store.data, refs, patch))

const svg = {
	viewBox: '0 0 16 16',
	fill: 'none',
	stroke: 'currentColor',
	'stroke-width': 1.5,
	'stroke-linecap': 'round',
	'stroke-linejoin': 'round',
} as const

const IconOpen = () => (
	<svg:svg {...svg} width="12" height="12" aria-hidden="true">
		<svg:path d="M9.5 2.5h4v4M13.5 2.5 8.5 7.5M6.5 13.5h-4v-4M2.5 13.5l5-5" />
	</svg:svg>
)
const IconCheck = () => (
	<svg:svg {...svg} stroke-width={1.8} width="12" height="12" aria-hidden="true">
		<svg:path d="M3 8.5l3 3 7-7" />
	</svg:svg>
)
const IconAgain = () => (
	<svg:svg {...svg} width="12" height="12" aria-hidden="true">
		<svg:path d="M13 8a5 5 0 1 1-1.6-3.7M13 3v3.3h-3.3" />
	</svg:svg>
)
const IconDay = () => (
	<svg:svg {...svg} width="10" height="10" aria-hidden="true">
		<svg:rect x="2.5" y="3.5" width="11" height="10" rx="1.5" />
		<svg:path d="M2.5 7h11" />
	</svg:svg>
)
const IconChevron = ({ dir }: { dir: 'left' | 'right' }) => (
	<svg:svg {...svg} width="12" height="12" aria-hidden="true">
		<svg:path d={dir === 'left' ? 'M10 3.5 5.5 8l4.5 4.5' : 'M6 3.5 10.5 8 6 12.5'} />
	</svg:svg>
)

/** The choices for a post that did not go out: the near days, the next day with room, any date, or a lane. */
function ReschedulePop({
	list,
	loc,
	block,
	onClose,
}: {
	list: Computed<List>
	loc: ScheduleLoc
	block: Computed<Block>
	onClose: () => void
}) {
	const listId = peek(list).id
	const today = todayISO()
	const tomorrow = toISODate(dayDate(today, 1))
	const room = nextDayWithRoom(peek(list), peek(block), today, today)
	const me: BlockRef = { id: peek(block).id, loc }
	const moveTo = (date: string) => {
		move([me], { kind: 'schedule', listId, date }, keepStage)
		onClose()
	}
	const toLane = (stage: 'idea' | 'draft') => {
		move([me], { kind: 'list', listId }, (b) => withStage(b, stage))
		onClose()
	}
	const options = [
		{ label: m.page_today(), date: today },
		{ label: m.page_tomorrow(), date: tomorrow },
		...(room !== today && room !== tomorrow
			? [{ label: m.page_next_day_with_room(), date: room }]
			: []),
	]
	return (
		<div class="resched-pop" role="menu" aria-label={m.page_move_to()}>
			<div class="pop-head">{m.page_move_to()}</div>
			{options.map((o) => (
				<button class="pop-item" role="menuitem" on:click={() => moveTo(o.date)}>
					<span>{o.label}</span>
					<span class="when">{fmtDay(o.date)}</span>
				</button>
			))}
			<label class="pop-item pop-date">
				<span>{m.page_pick_a_date()}</span>
				<input
					type="date"
					class="idea-date"
					aria-label={m.page_another_date()}
					min={today}
					on:change={(e) => e.currentTarget.value && moveTo(e.currentTarget.value)}
				/>
			</label>
			<hr class="pop-rule" />
			<button class="pop-item" role="menuitem" on:click={() => toLane('draft')}>
				{m.page_back_to_drafts()}
			</button>
			<button class="pop-item" role="menuitem" on:click={() => toLane('idea')}>
				{m.page_back_to_ideas()}
			</button>
		</div>
	)
}

/**
 * The platforms an idea or post is headed for, where it stands, and (in a lane) the day it is pencilled
 * onto. A scheduled post whose day has passed asks whether it went out instead of showing a status.
 */
function PostMeta({
	list,
	loc,
	block,
	withStage: showStage = false,
	showDay = false,
	onOpen,
}: {
	list: Computed<List>
	loc: Loc
	block: Computed<Block>
	/** Show the stage as a button that steps it along; the lanes leave it out, the lane says it. */
	withStage?: boolean | undefined
	/** In a lane: the day this block sits on, if any. */
	showDay?: boolean | undefined
	/** Opens the idea in its own window for deeper work; shown with the count of notes it holds. */
	onOpen?: () => void
}) {
	const listId = peek(list).id
	const open = atom(false, 'postMeta.open')
	const resched = atom(false, 'postMeta.resched')
	const onCalendar = loc.kind === 'schedule'
	const ids = computed(() => platformIds(block()), 'postMeta.ids')
	const state = computed(
		() =>
			loc.kind === 'schedule' ? stateOf(block(), loc.date, todayISO()) : stageOf(block(), false),
		'postMeta.state',
	)
	const setFields = (patch: Record<string, string>) =>
		store.updateBlock(loc, block().id, { fields: { ...block().fields, ...patch } })
	const toggle = (tagId: string) => {
		const current = ids()
		const next = current.includes(tagId) ? current.filter((i) => i !== tagId) : [...current, tagId]
		setFields({ [PLATFORMS_FIELD]: next.join(',') })
	}

	return (
		<>
			<div class="post-meta tags-field">
				<button
					class="tags-value post-tags"
					title={m.page_platforms()}
					on:click={() => open.set(!open())}
				>
					{() => {
						const tags = list().tags ?? []
						const chosen = ids()
							.map((id) => tags.find((t) => t.id === id))
							.filter((t): t is BoardTag => !!t)
						return chosen.length > 0 ? (
							chosen.map((t) => (
								<span class="tag-chip" style={tagChipStyle(t.color)}>
									{t.name}
								</span>
							))
						) : (
							<span class="cf-placeholder">{m.page_platform()}</span>
						)
					}}
				</button>
				{() => {
					const s = state()
					if (!showStage || asking(s)) return null
					const stage = stageBehind(s)
					return (
						<button
							class={'post-status ' + s}
							title={onCalendar ? m.page_change_status() : m.page_idea_or_draft()}
							on:click={() => setFields({ [STATUS_FIELD]: nextStage(stage, onCalendar) })}
						>
							<span class="post-status-dot" aria-hidden="true" />
							{STAGE_LABEL[stage]}
						</button>
					)
				}}
				{showDay && loc.kind === 'schedule' ? (
					<span
						class={() => 'post-day' + (state() === 'lapsed' ? ' past' : '')}
						title={() =>
							state() === 'lapsed'
								? m.page_pencilled_onto_which_has_passed({ fmtLong: fmtLong(loc.date) })
								: m.page_pencilled_onto({ fmtLong: fmtLong(loc.date) })
						}
					>
						<IconDay />
						{fmt(parseISODate(loc.date))}
					</span>
				) : null}
				{onOpen ? (
					<button
						class={() => 'post-open' + (block().children?.length ? ' has-notes' : '')}
						title={m.page_open_to_think_it_through()}
						aria-label={() =>
							m.page_open_named({ name: plainText(block().text) || m.page_untitled_idea() })
						}
						on:click={onOpen}
					>
						{() => {
							const n = block().children?.length ?? 0
							return n ? <span class="post-notes">{m.page_notes_count({ count: n })}</span> : null
						}}
						<IconOpen />
					</button>
				) : null}
				{when(open, () => (
					<TagPicker
						listId={listId}
						selected={ids}
						onToggle={toggle}
						onClose={() => open.set(false)}
						withTargets
					/>
				))}
			</div>
			{loc.kind === 'schedule'
				? when(
						() => asking(state()),
						() => (
							<div class="post-ask" ref={(el: HTMLElement) => dismissable(el, resched)}>
								<span
									class={() => 'post-status ' + state()}
									title={() =>
										state() === 'lapsed'
											? m.page_still_a_draft_and_its()
											: m.page_scheduled_and_its_day_has()
									}
								>
									<span class="post-status-dot" aria-hidden="true" />
									{() =>
										state() === 'lapsed' ? m.page_draft_did_it_go_out() : m.page_did_it_go_out()
									}
								</span>
								<span class="post-acts">
									<button
										class="post-act ok"
										aria-label={m.page_yes_mark_as_posted()}
										title={m.page_yes_it_went_out()}
										on:click={() => setFields({ [STATUS_FIELD]: 'posted' })}
									>
										<IconCheck />
									</button>
									<button
										class="post-act"
										aria-label={m.page_no_move_it()}
										title={m.page_no_move_it_to_another()}
										aria-expanded={resched}
										on:click={() => resched.set(!resched())}
									>
										<IconAgain />
									</button>
								</span>
								{when(resched, () => (
									<ReschedulePop
										list={list}
										loc={loc}
										block={block}
										onClose={() => resched.set(false)}
									/>
								))}
							</div>
						),
					)
				: null}
		</>
	)
}

/** The count of posts whose day passed without a yes, scheduled ones and lapsed drafts, opening onto a list to answer for each. */
function ConfirmPill({ list }: { list: Computed<List> }) {
	const open = atom(false, 'confirm.open')
	const late = computed(() => awaiting(list(), todayISO()), 'confirm.late')
	const confirm = (refs: BlockRef[]) => store.setFieldsMany(refs, { [STATUS_FIELD]: 'posted' })
	return (
		<>
			{when(
				() => late().length > 0,
				() => (
					<div class="confirm-wrap" ref={(el: HTMLElement) => dismissable(el, open)}>
						<button class="confirm-pill" aria-expanded={open} on:click={() => open.set(!open())}>
							<span class="status-ring" aria-hidden="true" />
							{() => m.page_to_confirm({ count: late().length })}
						</button>
						{when(open, () => (
							<div class="confirm-pop" role="dialog" aria-label={m.page_posts_still_unconfirmed()}>
								<div class="pop-head">{m.page_did_these_go_out()}</div>
								{() => {
									const today = todayISO()
									return late().map((p) => (
										<div class="confirm-row">
											<span class="when">{fmtDay(p.date ?? '')}</span>
											<span class="what">{plainText(p.block.text) || m.page_untitled_post()}</span>
											<span class="confirm-end">
												{stateOf(p.block, p.date ?? today, today) === 'lapsed' ? (
													<span class="confirm-note" title={m.page_still_a_draft_when_its()}>
														{m.page_draft_2()}
													</span>
												) : null}
												<button
													class="post-act ok"
													aria-label={m.page_yes_mark_as_posted()}
													on:click={() => confirm([{ id: p.block.id, loc: p.loc }])}
												>
													<IconCheck />
												</button>
											</span>
										</div>
									))
								}}
								<hr class="pop-rule" />
								<button
									class="confirm-all"
									on:click={() => {
										confirm(late().map((p) => ({ id: p.block.id, loc: p.loc })))
										open.set(false)
									}}
								>
									{() => {
										const n = late().length
										return n === 1
											? m.page_yes_mark_it_as_posted()
											: n === 2
												? m.page_yes_mark_both_as_posted()
												: m.page_yes_mark_all_as_posted()
									}}
								</button>
							</div>
						))}
					</div>
				),
				'confirm.pill',
			)}
		</>
	)
}

/** The post as plain text to take elsewhere: its words, then each note on its own line. */
const postText = (block: Block): string =>
	[multilineText(block.text), ...(block.children ?? []).map((c) => multilineText(c.text))]
		.filter(Boolean)
		.join('\n\n')

/** Puts the post and its notes on the clipboard, for pasting into the platform it is going out on. */
function CopyPost({ block }: { block: Computed<Block> }) {
	const copied = atom(false, 'copyPost.copied')
	return (
		<button
			class="ghost-btn subtle idea-copy"
			title={m.page_copy_the_post_and_its()}
			on:click={() => {
				void navigator.clipboard.writeText(postText(block())).then(
					wrap(() => {
						copied.set(true)
						setTimeout(
							wrap(() => copied.set(false)),
							1500,
						)
					}),
				)
			}}
		>
			{() => (copied() ? m.page_copied() : m.page_copy())}
		</button>
	)
}

/**
 * Idea mode: one idea (or post) opened into a window of its own — its text as a title, platforms and
 * stage, room underneath to think it through in blocks, and the week's days to put it on.
 * The notes are the block's own nested blocks, so they travel with it when it moves to a day.
 */
function IdeaModal({
	list,
	id,
	week,
	onClose,
}: {
	list: Computed<List>
	id: string
	week: string
	onClose: () => void
}) {
	const listId = peek(list).id
	const found = computed(() => findPost(list(), id), `idea#${id}.found`)
	let body: HTMLElement | undefined
	// Escape closes the window, unless a picker inside it is what should close.
	const noPickerOpen = () =>
		!document.querySelector('.idea-modal .tag-pop, .idea-modal .resched-pop')
	// Open straight into writing: the caret lands on the notes' new line.
	const focusNotes = () => body?.querySelector<HTMLInputElement>('.add-input')?.focus()
	if (!found()) return null
	let last = peek(found)!
	const placed = computed(() => (last = found() ?? last), `idea#${id}.placed`)
	const block = computed(() => placed().block, `idea#${id}.block`)

	return (
		<Modal
			className="modal-overlay idea-overlay"
			label={peek(placed).date ? m.page_post_2() : m.page_idea()}
			onClose={onClose}
			canDismiss={noPickerOpen}
			press="mousedown"
		>
			{keyed(
				() => locKey(placed().loc),
				() => {
					const { loc, date: scheduledDate } = peek(placed)
					const today = todayISO()
					const days = Array.from({ length: 7 }, (_, i) => dayDate(week, i))
					const me: BlockRef = { id, loc }
					const schedule = (date: string) => {
						if (date !== scheduledDate) move([me], { kind: 'schedule', listId, date }, keepStage)
					}
					const unschedule = () =>
						move([me], { kind: 'list', listId }, (b) => withStage(b, stageOf(b, false)))
					const children = () => block().children ?? []
					return (
						<div class="modal idea-modal">
							<header class="idea-head">
								<span class="eyebrow">
									{() =>
										STAGE_LABEL[stageOf(block(), loc.kind === 'schedule')] +
										(scheduledDate ? ` · ${fmtLong(scheduledDate)}` : '')
									}
								</span>
								<CopyPost block={block} />
								<button class="remove idea-close" aria-label={m.page_close()} on:click={onClose}>
									×
								</button>
							</header>
							<div
								class="idea-body"
								ref={(el: HTMLElement) => {
									body = el
									queueMicrotask(focusNotes)
								}}
							>
								<TitleEditor
									html={() => block().text}
									onChange={(html) => store.updateBlock(loc, id, { text: html })}
									onEnter={focusNotes}
								/>
								<PostMeta list={list} loc={loc} block={block} withStage />
								<section class="idea-notes">
									<h3 class="social-title">{m.page_notes()}</h3>
									<ul class="todos">
										{blockRows(children, { loc, parentId: id }, `idea#${id}.notes`)}
									</ul>
									<AddBlock
										loc={loc}
										parentId={id}
										defaultType="text"
										placeholder={
											peek(children).length
												? m.page_add_a_line()
												: m.page_think_it_through_the_angle()
										}
									/>
								</section>
							</div>
							<footer class="idea-foot">
								<span class="idea-foot-label">
									{scheduledDate ? m.page_move_to() : m.page_put_on()}
								</span>
								<div class="idea-days" role="group" aria-label={m.page_days_this_week()}>
									{days.map((d) => {
										const iso = toISODate(d)
										return (
											<button
												class={
													'idea-day' +
													(iso === scheduledDate ? ' sel' : '') +
													(iso === today ? ' today' : '')
												}
												aria-pressed={iso === scheduledDate}
												on:click={() => schedule(iso)}
											>
												{d.toLocaleDateString(getLocale(), { weekday: 'short' })}
												<b>{d.getDate()}</b>
											</button>
										)
									})}
								</div>
								<input
									type="date"
									class="idea-date"
									aria-label={m.page_another_date()}
									prop:value={scheduledDate ?? ''}
									on:change={(e) => e.currentTarget.value && schedule(e.currentTarget.value)}
								/>
								{scheduledDate ? (
									<button
										class="ghost-btn subtle idea-unschedule"
										title={m.page_back_to_the_lanes_as()}
										on:click={unschedule}
									>
										{m.page_take_off_the_calendar()}
									</button>
								) : null}
							</footer>
						</div>
					)
				},
				`idea#${id}.where`,
			)}
		</Modal>
	)
}

/**
 * One lane: every idea (or draft) on the page, whether it sits here or on a day. Dropping a block here
 * makes it that stage and, if it came from a day, takes it off the calendar; its notes come along.
 */
function Lane({
	list,
	stage,
	onOpen,
	off,
}: {
	list: Computed<List>
	stage: 'idea' | 'draft'
	onOpen: (id: string) => void
	off: () => boolean
}) {
	const listId = peek(list).id
	const loc: Loc = { kind: 'list', listId }
	const rows = computed(() => laneBlocks(list(), stage), `lane.${stage}.rows`)
	const { over, slot, dropProps } = todoDrop(
		loc,
		false,
		{
			patch: (b) => withStage(b, stage),
			// The rows shown are this stage's alone, so a slot between them maps back to the shared list.
			mapIndex: (i) => {
				const row = rows()[i]
				return row && row.loc.kind === 'list' ? list().items.indexOf(row.block) : undefined
			},
		},
		`lane.${stage}.drop`,
	)
	const title = stage === 'idea' ? m.page_ideas() : m.page_drafts()
	const keyedRows = computed(
		() => rows().map((r) => ({ ...r, id: `${r.block.id}|${locKey(r.loc)}` })),
		`lane.${stage}.keyed`,
	)

	return (
		<section
			class={() => 'social-lane' + (over() ? ' drag-over' : '') + (off() ? ' off' : '')}
			aria-label={title}
			{...dropProps}
		>
			<header class="social-lane-head">
				<h3 class="social-title">{title}</h3>
				<span class="lane-count">{() => rows().length}</span>
				{() => {
					const placed = rows().filter((r) => r.date).length
					return placed > 0 ? (
						<span class="lane-hint">{m.page_pencilled({ count: placed })}</span>
					) : null
				}}
			</header>
			<ul class="todos">
				{each(
					keyedRows,
					(row) => {
						const { loc: at, date } = peek(row)
						const block = computed(() => row().block, `lane.${stage}#${peek(row).id}.block`)
						return (
							<BlockItem
								block={block}
								siblings={() => (date ? (list().schedule?.[date] ?? NONE) : list().items)}
								loc={at}
								hideChildren
								grabAnywhere
								className="lane-row"
								footer={() => (
									<PostMeta
										list={list}
										loc={at}
										block={block}
										showDay
										onOpen={() => onOpen(peek(block).id)}
									/>
								)}
							/>
						)
					},
					`lane.${stage}.list`,
				)}
			</ul>
			<AddBlock
				loc={loc}
				defaultType="bullet"
				placeholder={stage === 'idea' ? m.page_add_an_idea() : m.page_add_a_draft()}
				extra={{ fields: { [STATUS_FIELD]: stage } }}
			/>
			<DropLine slot={slot} />
		</section>
	)
}

/** One day: its posts as cards, a drop target for lane rows and other days' posts. */
function DayCell({
	list,
	date,
	today,
	first,
	onOpen,
}: {
	list: Computed<List>
	date: string
	today: string
	first: boolean
	onOpen: (id: string) => void
}) {
	const listId = peek(list).id
	const loc: ScheduleLoc = { kind: 'schedule', listId, date }
	const posts = computed(() => list().schedule?.[date] ?? NONE, `social.${date}.posts`)
	const { over, slot, dropProps } = todoDrop(
		loc,
		false,
		{ patch: keepStage },
		`social.${date}.drop`,
	)
	const d = parseISODate(date)
	const past = date < today
	const weekend = d.getDay() === 0 || d.getDay() === 6
	const cls = () =>
		[
			'social-day',
			date === today && 'today',
			past && 'past',
			weekend && 'weekend',
			first && 'first',
			!posts().length && 'empty',
			over() && 'drag-over',
		]
			.filter(Boolean)
			.join(' ')

	return (
		<div class={cls} data-date={date} {...dropProps}>
			<div class="social-day-head">
				<span class="social-day-name">
					{d.toLocaleDateString(getLocale(), { weekday: 'short' })}
				</span>
				<span class="social-day-num">{d.getDate()}</span>
				{d.getDate() === 1 ? (
					<span class="social-day-month">
						{d.toLocaleDateString(getLocale(), { month: 'long' })}
					</span>
				) : null}
			</div>
			<div
				class="social-day-body"
				on:click={(e) => {
					// Click anywhere empty in the day → start a post.
					const target = e.target as HTMLElement
					if (target.closest('.block, button, input, label, [contenteditable="true"]')) return
					e.currentTarget.querySelector<HTMLInputElement>('.add-input')?.focus()
				}}
			>
				<ul class="todos social-posts">
					{each(
						posts,
						(block, id) => (
							<BlockItem
								block={block}
								siblings={posts}
								loc={loc}
								hideChildren
								grabAnywhere
								className={() => 'post ' + stateOf(block(), date, today)}
								footer={() => (
									<PostMeta
										list={list}
										loc={loc}
										block={block}
										withStage
										onOpen={() => onOpen(id)}
									/>
								)}
							/>
						),
						`social.${date}.list`,
					)}
				</ul>
				{/* Typed straight onto a day, a post is meant to go out; onto a past day, it already did. */}
				<AddBlock
					loc={loc}
					defaultType="bullet"
					placeholder={m.page_post()}
					extra={{ fields: { [STATUS_FIELD]: past ? 'posted' : 'scheduled' } }}
				/>
			</div>
			<DropLine slot={slot} />
		</div>
	)
}

/** Seven days and, beside them, how the week stands against each platform's target. */
function WeekRow({
	list,
	start,
	today,
	label,
	onOpen,
}: {
	list: Computed<List>
	start: string
	today: string
	label: string
	onOpen: (id: string) => void
}) {
	const range = rangeLabel(start, 7)
	return (
		<div class="social-week">
			<div class="social-week-label">
				<h3 class="social-title">{label}</h3>
				{label !== range ? <span class="social-week-range">{range}</span> : null}
			</div>
			{Array.from({ length: 7 }, (_, i) => {
				const date = toISODate(dayDate(start, i))
				return <DayCell list={list} date={date} today={today} first={i === 0} onOpen={onOpen} />
			})}
			<div class="social-gutter">
				{() =>
					weekTally(list(), start, today).map(({ tag, count, met }) => (
						<span
							class="social-tally"
							title={
								tag.target
									? m.page_tally_target({ platform: tag.name, count, target: tag.target })
									: m.page_tally({ platform: tag.name, count })
							}
						>
							<i class={met ? 'met' : undefined} style={{ color: tag.color }} aria-hidden="true" />
							{tag.name} {count}
							{tag.target ? m.page_tally_of({ target: tag.target }) : ''}
						</span>
					))
				}
			</div>
		</div>
	)
}

/**
 * Ideas and Drafts up top, the weeks ahead below. A block's stage and its day are independent: an
 * idea can be pencilled onto a day and still show in its lane, and a card dragged off the calendar
 * back into a lane keeps its notes.
 */
export function SocialBody({ list }: { list: Computed<List> }) {
	const listId = peek(list).id
	const week = atom(weekStart(), 'social.week')
	const openId = atom<string | null>(null, 'social.openId')
	// Phones show one lane at a time.
	const laneTab = atom<'idea' | 'draft'>('idea', 'social.laneTab')
	const view = () => list().calendar ?? 'month'
	const thisWeek = weekStart()
	const nextWeek = toISODate(dayDate(thisWeek, 7))
	const count = () => (view() === 'month' ? WEEKS_AHEAD : 1)

	// ⌘↩ / Ctrl+Enter on an idea or post opens it, the same as its expand button.
	const onKeyDown = (e: KeyboardEvent) => {
		if (!(e.metaKey || e.ctrlKey) || e.key !== 'Enter') return
		const li = (e.target as HTMLElement).closest<HTMLElement>('.block[data-ref]')
		if (!li?.dataset['ref']) return
		const ref = JSON.parse(li.dataset['ref']) as { id: string; parentId?: string }
		if (ref.parentId) return
		e.preventDefault()
		openId.set(ref.id)
	}

	const shift = (n: number) => week.set(toISODate(dayDate(week(), n)))
	const weekLabel = (start: string) =>
		start === thisWeek
			? m.page_this_week()
			: start === nextWeek
				? m.page_next_week()
				: rangeLabel(start, 7)

	return (
		<div class="social" on:keydown={onKeyDown}>
			<div class="social-lane-tabs" role="tablist" aria-label={m.page_ideas_or_drafts()}>
				<button
					role="tab"
					aria-selected={() => laneTab() === 'idea'}
					on:click={() => laneTab.set('idea')}
				>
					{m.page_lane_ideas()}{' '}
					<span class="lane-count">{() => laneBlocks(list(), 'idea').length}</span>
				</button>
				<button
					role="tab"
					aria-selected={() => laneTab() === 'draft'}
					on:click={() => laneTab.set('draft')}
				>
					{m.page_lane_drafts()}{' '}
					<span class="lane-count">{() => laneBlocks(list(), 'draft').length}</span>
				</button>
			</div>
			<div class="social-lanes">
				<Lane
					list={list}
					stage="idea"
					onOpen={(id) => openId.set(id)}
					off={() => laneTab() !== 'idea'}
				/>
				<Lane
					list={list}
					stage="draft"
					onOpen={(id) => openId.set(id)}
					off={() => laneTab() !== 'draft'}
				/>
			</div>

			<section class="social-cal" aria-label={m.page_calendar()}>
				<div class="social-cal-bar">
					<button class="week-nav" aria-label={m.page_previous_week()} on:click={() => shift(-7)}>
						<IconChevron dir="left" />
					</button>
					<span class="social-range">{() => rangeLabel(week(), count() * 7)}</span>
					<button class="week-nav" aria-label={m.page_next_week()} on:click={() => shift(7)}>
						<IconChevron dir="right" />
					</button>
					{() =>
						week() !== thisWeek ? (
							<button class="ghost-btn subtle social-today" on:click={() => week.set(thisWeek)}>
								{m.page_this_week()}
							</button>
						) : null
					}
					<ConfirmPill list={list} />
					<span class="social-legend" aria-hidden="true">
						<span>
							<i class="idea" />
							{m.page_idea()}
						</span>
						<span>
							<i class="draft" />
							{m.page_draft()}
						</span>
						<span>
							<i class="scheduled" />
							{m.page_scheduled()}
						</span>
					</span>
					<div class="social-seg" role="group" aria-label={m.page_how_much_of_the_calendar()}>
						<button
							aria-pressed={() => view() === 'week'}
							on:click={() => store.setCalendarView(listId, 'week')}
						>
							{m.page_week()}
						</button>
						<button
							aria-pressed={() => view() === 'month'}
							on:click={() => store.setCalendarView(listId, 'month')}
						>
							{m.page_month()}
						</button>
					</div>
				</div>
				<div class="social-dow" aria-hidden="true">
					{() =>
						Array.from({ length: 7 }, (_, i) => (
							<span>
								{dayDate(week(), i).toLocaleDateString(getLocale(), { weekday: 'short' })}
							</span>
						))
					}
					<span class="gutter-label">
						{() => ((list().tags ?? []).length > 0 ? m.page_per_week() : '')}
					</span>
				</div>
				{keyed(
					() => `${week()}:${count()}`,
					() => {
						const today = todayISO()
						const starts = Array.from({ length: peek(count) }, (_, i) =>
							toISODate(dayDate(peek(week), i * 7)),
						)
						return starts.map((start) => (
							<WeekRow
								list={list}
								start={start}
								today={today}
								label={weekLabel(start)}
								onOpen={(id) => openId.set(id)}
							/>
						))
					},
					'social.weeks',
				)}
			</section>
			{keyed(
				openId,
				(id) =>
					id ? (
						<IdeaModal list={list} id={id} week={peek(week)} onClose={() => openId.set(null)} />
					) : null,
				'social.idea',
			)}
		</div>
	)
}
