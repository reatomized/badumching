import type { List, PageKind } from '#entities/planner'

import { computed, peek } from '@reatom/core'

import {
	dataAtom,
	store,
	holdsGoal,
	isGoalsList,
	weekAlignment,
	pageCounts,
} from '#entities/planner'
import { Cover } from '#features/cover'
import { m } from '#paraglide/messages.js'
import { isEnter } from '#shared/lib'
import { goView } from '#shared/router'
import { keyed, when } from '#shared/ui'
import { TodoSection } from '#widgets/week'

import { BoardBody } from './BoardView'
import { DocToolbar } from './DocToolbar'
import { GanttBody, GanttNotes } from './GanttView'
import { JournalBody } from './JournalView'
import { SocialBody } from './SocialView'

const KIND_LABEL: Record<PageKind, string> = {
	list: m.page_page(),
	doc: m.page_page(),
	journal: m.page_journal(),
	board: m.page_board(),
	gantt: m.page_gantt(),
	social: m.page_social(),
}

/** "5 ideas · 3 drafts · 18 posts": ideas and drafts wherever they sit, posts meant to go out. */
function socialMeta(list: List): string {
	const { ideas, drafts, posts } = pageCounts(list)
	return [
		m.page_social_ideas({ count: ideas }),
		m.page_social_drafts({ count: drafts }),
		m.page_social_posts({ count: posts }),
	].join(' · ')
}

function ListView({ listId }: { listId: string }) {
	const found = computed(
		() => dataAtom().lists.find((l) => l.id === listId),
		`page#${listId}.found`,
	)
	if (!found()) return <div class="view list-view" />
	let last = peek(found)!
	const list = computed(() => (last = found() ?? last), `page#${listId}`)
	const kind: PageKind = peek(list).kind ?? 'list'
	const isDoc = kind === 'list' || kind === 'doc'
	const isGoals = computed(() => isDoc && isGoalsList(dataAtom(), listId), `page#${listId}.isGoals`)
	// A page with Goal blocks on it is a goals page because of them; the toggle is for pages without any.
	const hasGoals = () => isDoc && holdsGoal(list().items)
	// A page's calendar holds dated items too; they count with the rest.
	const dated = () => Object.values(list().schedule ?? {}).flat()

	return (
		<div
			class={'view list-view kind-' + kind}
			on:click={(e) => {
				if (!isDoc) return
				// Click anywhere empty on the page → start adding an item. A drag that selected text is not
				// that click, and neither is one that started on one line and ended on another.
				const target = e.target as HTMLElement
				if (target.closest('.block, .todos, button, input, [contenteditable="true"]')) return
				if (!window.getSelection()?.isCollapsed) return
				e.currentTarget.querySelector<HTMLElement>('.add-input, .add-line')?.focus()
			}}
		>
			{when(
				() => !list().coverHidden,
				() => (
					<Cover
						cover={() => list().cover}
						pos={() => list().coverPos ?? 50}
						credit={() => list().coverCredit}
						searchHint={() => list().name}
						onCover={(c, credit) => store.setPageCover(listId, c, credit)}
						onPos={(p) => store.setPageCoverPos(listId, p)}
						onHide={() => store.setPageCoverHidden(listId, true)}
					/>
				),
				`page#${listId}.cover`,
			)}
			<header class="view-head">
				<div class="view-heading">
					<span class="eyebrow">{() => (isGoals() ? m.page_goals() : KIND_LABEL[kind])}</span>
					<input
						class="view-title title-input"
						prop:value={() => list().name}
						aria-label={m.page_page_name()}
						on:input={(e) => store.renameList(listId, e.currentTarget.value)}
						on:keydown={(e) => isEnter(e) && e.currentTarget.blur()}
					/>
				</div>
				<div class="view-tools">
					{() => {
						const aligned = isGoals() ? weekAlignment(dataAtom().week) : null
						if (aligned && aligned.total > 0) {
							return (
								<span class="view-meta" title={m.page_to_dos_on_the_week()}>
									{m.page_goal_alignment({ linked: aligned.linked, total: aligned.total })}
								</span>
							)
						}
						if (kind === 'social') return <span class="view-meta">{socialMeta(list())}</span>
						const open = [...list().items, ...dated()].filter(
							(b) => b.type === 'todo' && !b.done,
						).length
						return kind !== 'journal' && kind !== 'gantt' && open > 0 ? (
							<span class="view-meta">{m.page_open_count({ count: open })}</span>
						) : null
					}}
					{() =>
						isDoc && !hasGoals() ? (
							<button
								class="ghost-btn subtle"
								title={
									isGoals() ? m.page_items_elsewhere_link_to_the() : m.page_let_items_link_to_the()
								}
								on:click={() => store.setGoalsPage(listId, !isGoals())}
							>
								{isGoals() ? m.page_stop_using_for_goals() : m.page_use_for_goals()}
							</button>
						) : null
					}
					{() =>
						list().coverHidden ? (
							<button
								class="ghost-btn subtle"
								on:click={() => store.setPageCoverHidden(listId, false)}
							>
								{m.page_add_cover()}
							</button>
						) : null
					}
					{kind === 'journal' ? (
						<button class="primary-btn small" on:click={() => store.addJournalEntry(listId)}>
							{m.page_new_entry()}
						</button>
					) : null}
					<button
						class="ghost-btn subtle"
						on:click={() => {
							const l = list()
							const name = l.name
							const question =
								kind === 'journal'
									? m.page_delete_with_entries({ name, count: (l.entries ?? []).length })
									: kind === 'board'
										? m.page_delete_with_cards({
												name,
												count: (l.columns ?? []).reduce((n, c) => n + c.blocks.length, 0),
											})
										: kind === 'gantt'
											? m.page_delete_with_tasks({ name, count: (l.tasks ?? []).length })
											: kind === 'social'
												? m.page_delete_with_posts({
														name,
														count: Object.values(l.schedule ?? {}).reduce(
															(n, b) => n + b.length,
															0,
														),
													})
												: m.page_delete_with_items({ name, count: l.items.length + dated().length })
							if (confirm(question)) {
								goView({ name: 'week' })
								store.deleteList(listId)
							}
						}}
					>
						{m.page_delete_page()}
					</button>
				</div>
			</header>

			{kind === 'journal' ? (
				<JournalBody list={list} />
			) : kind === 'board' ? (
				<BoardBody list={list} />
			) : kind === 'gantt' ? (
				<>
					<GanttBody list={list} />
					<GanttNotes list={list} />
				</>
			) : kind === 'social' ? (
				<SocialBody list={list} />
			) : (
				<>
					<DocToolbar list={list} />
					<TodoSection
						name={`page#${listId}.body`}
						className={() => 'doc-body'}
						blocks={() => list().items}
						loc={{ kind: 'list', listId }}
						doc
					/>
				</>
			)}
		</div>
	)
}

/** The page for a list id, rebuilt when the page changes kind. */
export const ListViewByKind = ({ listId }: { listId: string }) => (
	<>
		{keyed(
			() => dataAtom().lists.find((l) => l.id === listId)?.kind ?? '',
			() => (
				<ListView listId={listId} />
			),
			`page#${listId}.kind`,
		)}
	</>
)
