import { atom, computed, type Computed } from '@reatom/core'
import type { JournalEntry, List } from '../lib/types'
import { store, type Loc } from '../lib/store'
import { parseISODate } from '../lib/week'
import { AddBlock, blockRows } from './BlockItem'
import { each, keyed, when } from './each'

function formatEntryDate(iso: string): { weekday: string; date: string } {
  const d = parseISODate(iso)
  return {
    weekday: d.toLocaleDateString(undefined, { weekday: 'long' }),
    date: d.toLocaleDateString(undefined, { month: 'long', day: 'numeric' }),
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
              if (e.currentTarget.value) store.updateEntryDate(listId, entry().id, e.currentTarget.value)
            }}
          />
        ) : (
          <button class="entry-date" title="Change date" on:click={() => editing.set(true)}>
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
        <button class="remove entry-remove" aria-label="Delete entry" on:click={() => confirm('Delete this entry?') && store.deleteEntry(listId, id)}>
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
          {() => (showTemplate() ? 'Hide entry template' : 'Edit entry template')}
        </button>
      </div>
      {when(
        showTemplate,
        () => (
          <article class="entry-card template">
            <header class="entry-head">
              <span class="entry-weekday">Entry template</span>
            </header>
            <p class="day-hint">Every new entry starts as a copy of these blocks.</p>
            <ul class="todos">{blockRows(() => list().template ?? [], { loc: templateLoc }, 'journal.template')}</ul>
            <AddBlock loc={templateLoc} />
          </article>
        ),
        'journal.templateCard',
      )}
      {() => (entries().length === 0 ? <p class="journal-empty">No entries yet — hit “New entry” to write today’s.</p> : null)}
      <div class="masonry">{each(entries, (entry) => <EntryCard entry={entry} listId={listId} />, 'journal.entryCards')}</div>
    </div>
  )
}
