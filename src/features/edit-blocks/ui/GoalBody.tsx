import type { Block, DayKey } from '#entities/planner'

import { atom, computed, type Computed } from '@reatom/core'

import { dataAtom, focusAtom, store, type Loc, goalHue, weekLinks } from '#entities/planner'
import { m } from '#paraglide/messages.js'
import { cleanHtml, isEnter } from '#shared/lib'
import { goView } from '#shared/router'

const DAY_SHORT: Record<DayKey, string> = {
	mon: m.blocks_mon(),
	tue: m.blocks_tue(),
	wed: m.blocks_wed(),
	thu: m.blocks_thu(),
	fri: m.blocks_fri(),
	weekend: m.blocks_wknd(),
	notes: m.blocks_notes(),
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * What sits under a goal's name on the goals page: this week's planned items that serve it
 * (checkable, and a click on one opens the week there). The goal's own list, the items not yet on
 * a day, are its nested blocks, rendered after this.
 */
export function GoalBody({ block }: { block: Computed<Block> }) {
	const links = computed(() => weekLinks(dataAtom().week, block().id), 'goalBody.links')
	return (
		<div class="goal-body" css:goal={() => goalHue(block())}>
			{() => {
				const all = links()
				if (!all.length) return <p class="goal-empty">{m.blocks_nothing_on_the_week_yet()}</p>
				return (
					<ul class="goal-links" aria-label={m.blocks_on_the_week()}>
						{all.map((l) => (
							<li class={'goal-link' + (l.block.done ? ' done' : '')}>
								<span class="goal-link-day">{DAY_SHORT[l.day]}</span>
								{l.block.type === 'todo' ? (
									<button
										class="check"
										aria-label={l.block.done ? m.blocks_mark_not_done() : m.blocks_mark_done()}
										on:click={() =>
											store.updateBlock(
												{ kind: 'day', day: l.day },
												l.block.id,
												{ done: !l.block.done },
												l.parentId,
											)
										}
									>
										{l.block.done ? (
											<svg:svg
												width="10"
												height="10"
												viewBox="0 0 10 10"
												fill="none"
												aria-hidden="true"
											>
												<svg:path
													d="M1.5 5.5L4 8l4.5-6"
													stroke="currentColor"
													stroke-width="1.8"
													stroke-linecap="round"
													stroke-linejoin="round"
												/>
											</svg:svg>
										) : null}
									</button>
								) : null}
								<span
									class="goal-link-text"
									title={m.blocks_open_on_the_week()}
									prop:innerHTML={cleanHtml(l.block.text)}
									on:click={() => {
										goView({ name: 'week' })
										focusAtom.set({ id: l.block.id, at: null })
									}}
								/>
							</li>
						))}
					</ul>
				)
			}}
		</div>
	)
}

/**
 * The line under a goal's own items. What is typed here stays with the goal, linked to it, until
 * it is moved onto a day by hand: nothing reaches the week on its own.
 */
export function GoalAdd({ block, loc }: { block: Computed<Block>; loc: Loc }) {
	const draft = atom('', 'goalAdd.draft')
	return (
		<input
			class="add-input goal-add"
			placeholder={m.blocks_add_under_this_goal()}
			model:value={draft}
			on:keydown={(e) => {
				if (!isEnter(e) || !draft().trim()) return
				const id = block().id
				store.addBlock(loc, esc(draft().trim()), 'todo', id, { goalId: id })
				draft.set('')
			}}
		/>
	)
}
