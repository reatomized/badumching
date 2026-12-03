import type { JournalEntry, List } from '#entities/planner'

import { atom, computed, type Computed } from '@reatom/core'

import { store, type Loc, parseISODate } from '#entities/planner'
import { AddBlock, blockRows } from '#features/edit-blocks'
import { m } from '#paraglide/messages.js'
import { getLocale } from '#paraglide/runtime.js'
import { each, keyed, when } from '#shared/ui'

function formatEntryDate(iso: string): { weekday: string; date: string } {
	const d = parseISODate(iso)
	return {
		weekday: d.toLocaleDateString(getLocale(), { weekday: 'long' }),
		date: d.toLocaleDateString(getLocale(), { month: 'long', day: 'numeric' }),
	}
}

function EntryDate({ entry, listId }: { entry: Computed<JournalEntry>; listId: string }) {
	const editing = atom(false, 'entryDate.editing')
	return (
		<>
			{keyed(editing, (on) =>
				on ? (
					<input
						type="date"
						class="entry-date-input"
						ref={(el: HTMLInputElement) => queueMicrotask(() => el.focus())}
						prop:value={entry().date}
						on:blur={() => editing.set(false)}
						on:change={(e) => {
							if (e.currentTarget.value)
								store.updateEntryDate(listId, entry().id, e.currentTarget.value)
						}}
					/>
				) : (
					<button
						class="entry-date"
						title={m.page_change_date()}
						on:click={() => editing.set(true)}
					>
						<span class="entry-weekday">{() => formatEntryDate(entry().date).weekday}</span>
						<span class="entry-day">{() => formatEntryDate(entry().date).date}</span>
					</button>
				),
			)}
		</>
	)
}

function EntryCard({ entry, listId }: { entry: Computed<JournalEntry>; listId: string }) {
	const id = entry().id
	const loc: Loc = { kind: 'entry', listId, entryId: id }
	return (
		<article class="entry-card">
			<header class="entry-head">
				<EntryDate entry={entry} listId={listId} />
				<button
					class="remove entry-remove"
					aria-label={m.page_delete_entry()}
					on:click={() => confirm(m.page_delete_this_entry()) && store.deleteEntry(listId, id)}
				>
					×
				</button>
			</header>
			<ul class="todos">{blockRows(() => entry().blocks, { loc }, `entry#${id}`)}</ul>
			<AddBlock loc={loc} />
		</article>
	)
}

/** Entries in a masonry grid, plus the editable template new entries start from. */
export function JournalBody({ list }: { list: Computed<List> }) {
	const showTemplate = atom(false, 'journal.showTemplate')
	const listId = list().id
	const entries = computed(() => list().entries ?? [], 'journal.entries')
	const templateLoc: Loc = { kind: 'template', listId }

	return (
		<div class="journal">
			<div class="journal-bar">
				<button class="ghost-btn subtle" on:click={() => showTemplate.set(!showTemplate())}>
					{() => (showTemplate() ? m.page_hide_entry_template() : m.page_edit_entry_template())}
				</button>
			</div>
			{when(
				showTemplate,
				() => (
					<article class="entry-card template">
						<header class="entry-head">
							<span class="entry-weekday">{m.page_entry_template()}</span>
						</header>
						<p class="day-hint">{m.page_every_new_entry_starts_as()}</p>
						<ul class="todos">
							{blockRows(() => list().template ?? [], { loc: templateLoc }, 'journal.template')}
						</ul>
						<AddBlock loc={templateLoc} />
					</article>
				),
				'journal.templateCard',
			)}
			{() =>
				entries().length === 0 ? (
					<p class="journal-empty">{m.page_no_entries_yet_hit_new()}</p>
				) : null
			}
			<div class="masonry">
				{each(
					entries,
					(entry) => (
						<EntryCard entry={entry} listId={listId} />
					),
					'journal.entryCards',
				)}
			</div>
		</div>
	)
}
