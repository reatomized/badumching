import type { Block } from '#entities/planner'

import { atom, computed } from '@reatom/core'

import {
	WEEKDAYS,
	dataAtom,
	findBlock,
	selectedAtom,
	siblingsOf,
	store,
	type Loc,
	serializeBlocks,
} from '#entities/planner'
import { m } from '#paraglide/messages.js'
import { notify } from '#shared/model'
import { all, listen, when } from '#shared/ui'

import { TYPE_OPTIONS } from './BlockItem'

/** True while something is being typed into: keys and the clipboard belong to it, not the selection. */
function typingSomewhere(): boolean {
	const el = document.activeElement as HTMLElement | null
	return !!el && (el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')
}

interface Target {
	label: string
	loc: Loc
	group: string
}

/** Floating actions for the blocks currently selected: check off, move, turn into, delete. */
function Bar() {
	const menu = atom<'move' | 'type' | null>(null, 'selectBar.menu')
	const selected = selectedAtom
	const todos = computed(
		() =>
			selected()
				.map((r) => findBlock(dataAtom(), r))
				.filter((b): b is Block => !!b && b.type === 'todo'),
		'selectBar.todos',
	)
	const allDone = () => todos().length > 0 && todos().every((b) => b.done)
	const targets = computed(
		(): Target[] => [
			// Notes first: the week's parking spot is where things go unless a day is picked.
			{
				label: m.blocks_notes(),
				loc: { kind: 'day', day: 'notes' },
				group: m.blocks_this_week_2(),
			},
			...WEEKDAYS.map((w) => ({
				label: w.label,
				loc: { kind: 'day', day: w.key } as Loc,
				group: m.blocks_this_week_2(),
			})),
			{
				label: m.blocks_weekend(),
				loc: { kind: 'day', day: 'weekend' },
				group: m.blocks_this_week_2(),
			},
			...dataAtom().lists.flatMap((l): Target[] => {
				if (l.kind === 'journal' || l.kind === 'gantt') return []
				if (l.kind === 'board') {
					const col = l.columns?.[0]
					return col
						? [
								{
									label: l.name,
									loc: { kind: 'column', listId: l.id, columnId: col.id },
									group: m.blocks_pages(),
								},
							]
						: []
				}
				return [{ label: l.name, loc: { kind: 'list', listId: l.id }, group: m.blocks_pages() }]
			}),
		],
		'selectBar.targets',
	)

	// The rows leave this view, so the toast says where they went and offers the way back.
	const move = (to: Loc, label: string) => {
		const n = selected().length
		store.moveMany(selected(), to)
		store.clearSelection()
		notify(n === 1 ? m.blocks_moved_to({ label }) : m.blocks_moved_items_to_2({ n, label }))
	}

	return (
		<div
			class="select-bar"
			role="toolbar"
			aria-label={m.blocks_selected_items()}
			ref={() =>
				all(
					// Delete or Backspace removes the selection, Tab and ⇧Tab nest it and lift it out, and ⇧↓ / ⇧↑
					// grow or shrink it a line at a time, as long as nothing is being typed into.
					listen(document, 'keydown', (e) => {
						const sel = selected()
						if (!sel.length || typingSomewhere()) return
						if (e.key === 'Backspace' || e.key === 'Delete') {
							e.preventDefault()
							store.deleteMany(sel)
							store.clearSelection()
							return
						}
						if (e.key === 'Tab') {
							e.preventDefault()
							if (e.shiftKey) store.outdentMany(sel)
							else store.indentMany(sel)
							return
						}
						if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && e.shiftKey) {
							e.preventDefault()
							const last = sel[sel.length - 1]!
							const sibs = siblingsOf(dataAtom(), last)
							const i = sibs.findIndex((b) => b.id === last.id)
							const next = sibs[i + (e.key === 'ArrowDown' ? 1 : -1)]
							if (!next) return
							// Stepping back over a selected line lets it go; stepping onto a new one takes it.
							if (sel.some((r) => r.id === next.id))
								store.setSelection(sel.filter((r) => r.id !== last.id))
							else store.selectRange({ id: next.id, loc: last.loc, parentId: last.parentId })
						}
					}),
					// ⌘C / ⌘X take the selected lines with them, unless text is selected inside one.
					...(['copy', 'cut'] as const).map((type) =>
						listen(document, type, (e: ClipboardEvent) => {
							const sel = selected()
							if (typingSomewhere() && !window.getSelection()?.isCollapsed) return
							const blocks = sel.map((r) => findBlock(dataAtom(), r)).filter((b): b is Block => !!b)
							if (!blocks.length || !e.clipboardData) return
							const { html, text } = serializeBlocks(blocks)
							e.clipboardData.setData('text/html', html)
							e.clipboardData.setData('text/plain', text)
							e.preventDefault()
							if (e.type === 'cut') {
								store.deleteMany(sel)
								store.clearSelection()
							}
						}),
					),
				)
			}
		>
			<span class="select-count">{() => m.blocks_selected({ count: selected().length })}</span>
			{() =>
				todos().length > 0 ? (
					<button on:click={() => store.setDoneMany(selected(), !allDone())}>
						{allDone() ? m.blocks_uncheck() : m.blocks_check_off()}
					</button>
				) : null
			}
			<div class="select-menu-wrap">
				<button
					class={() => (menu() === 'move' ? 'open' : '')}
					on:click={() => menu.set(menu() === 'move' ? null : 'move')}
				>
					{m.blocks_move_to()}
				</button>
				{when(
					() => menu() === 'move',
					() => (
						<div class="select-menu">
							{() => {
								const all = targets()
								return [...new Set(all.map((t) => t.group))].map((g) => (
									<div>
										<div class="menu-label">{g}</div>
										{all
											.filter((t) => t.group === g)
											.map((t) => (
												<button on:click={() => move(t.loc, t.label)}>{t.label}</button>
											))}
									</div>
								))
							}}
						</div>
					),
				)}
			</div>
			<div class="select-menu-wrap">
				<button
					class={() => (menu() === 'type' ? 'open' : '')}
					on:click={() => menu.set(menu() === 'type' ? null : 'type')}
				>
					{m.blocks_turn_into()}
				</button>
				{when(
					() => menu() === 'type',
					() => (
						<div class="select-menu">
							{TYPE_OPTIONS.map((o) => (
								<button
									on:click={() => {
										store.convertMany(selected(), o.type)
										menu.set(null)
									}}
								>
									{o.label}
								</button>
							))}
						</div>
					),
				)}
			</div>
			<button
				class="danger"
				on:click={() => {
					store.deleteMany(selected())
					store.clearSelection()
				}}
			>
				{m.blocks_delete()}
			</button>
			<button
				class="dismiss"
				title={m.blocks_clear_selection_esc()}
				aria-label={m.blocks_clear_selection()}
				on:click={() => store.clearSelection()}
			>
				×
			</button>
		</div>
	)
}

/** With nothing selected there is no bar, and its menu does not wait open for the next selection. */
export const SelectionBar = () => (
	<>
		{when(
			() => selectedAtom().length > 0,
			() => (
				<Bar />
			),
			'selectBar',
		)}
	</>
)
