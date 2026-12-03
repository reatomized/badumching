import { computed, peek } from '@reatom/core'
import type { List, PageKind } from '../lib/types'
import { dataAtom, store } from '../lib/store'
import { goView } from '../lib/routes'
import { holdsGoal, isGoalsList, weekAlignment } from '../lib/goals'
import { pageCounts } from '../lib/social'
import { isEnter } from '../lib/keys'
import { Cover } from './Cover'
import { TodoSection } from './TodoSection'
import { JournalBody } from './JournalView'
import { BoardBody } from './BoardView'
import { GanttBody, GanttNotes } from './GanttView'
import { SocialBody } from './SocialView'
import { DocToolbar } from './DocToolbar'
import { keyed, when } from './each'

const KIND_LABEL: Record<PageKind, string> = {
  list: 'Page',
  doc: 'Page',
  journal: 'Journal',
  board: 'Board',
  gantt: 'Gantt',
  social: 'Social',
}

/** "5 ideas · 3 drafts · 18 posts": ideas and drafts wherever they sit, posts meant to go out. */
function socialMeta(list: List): string {
  const { ideas, drafts, posts } = pageCounts(list)
  const n = (count: number, one: string) => `${count} ${count === 1 ? one : one + 's'}`
  return `${n(ideas, 'idea')} · ${n(drafts, 'draft')} · ${n(posts, 'post')}`
}

export function ListView({ listId }: { listId: string }) {
  const found = computed(() => dataAtom().lists.find((l) => l.id === listId), `page#${listId}.found`)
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
          <span class="eyebrow">{() => (isGoals() ? 'Goals' : KIND_LABEL[kind])}</span>
          <input
            class="view-title title-input"
            prop:value={() => list().name}
            aria-label="Page name"
            on:input={(e) => store.renameList(listId, e.currentTarget.value)}
            on:keydown={(e) => isEnter(e) && e.currentTarget.blur()}
          />
        </div>
        <div class="view-tools">
          {() => {
            const aligned = isGoals() ? weekAlignment(dataAtom().week) : null
            if (aligned && aligned.total > 0) {
              return (
                <span class="view-meta" title="To-dos on the week with a goal, over all of them">
                  This week · {aligned.linked} of {aligned.total} items on a goal
                </span>
              )
            }
            if (kind === 'social') return <span class="view-meta">{socialMeta(list())}</span>
            const open = [...list().items, ...dated()].filter((b) => b.type === 'todo' && !b.done).length
            return kind !== 'journal' && kind !== 'gantt' && open > 0 ? <span class="view-meta">{open} open</span> : null
          }}
          {() =>
            isDoc && !hasGoals() ? (
              <button
                class="ghost-btn subtle"
                title={isGoals() ? 'Items elsewhere link to the Goal blocks on this page' : 'Let items link to the Goal blocks on this page, alongside any other goals page'}
                on:click={() => store.setGoalsPage(listId, !isGoals())}
              >
                {isGoals() ? 'Stop using for goals' : 'Use for goals'}
              </button>
            ) : null
          }
          {() =>
            list().coverHidden ? (
              <button class="ghost-btn subtle" on:click={() => store.setPageCoverHidden(listId, false)}>
                Add cover
              </button>
            ) : null
          }
          {kind === 'journal' ? (
            <button class="primary-btn small" on:click={() => store.addJournalEntry(listId)}>
              New entry
            </button>
          ) : null}
          <button
            class="ghost-btn subtle"
            on:click={() => {
              const l = list()
              const [count, what] =
                kind === 'journal'
                  ? [(l.entries ?? []).length, 'entries']
                  : kind === 'board'
                    ? [(l.columns ?? []).reduce((n, c) => n + c.blocks.length, 0), 'cards']
                    : kind === 'gantt'
                      ? [(l.tasks ?? []).length, 'tasks']
                      : kind === 'social'
                        ? [Object.values(l.schedule ?? {}).reduce((n, b) => n + b.length, 0), 'posts']
                        : [l.items.length + dated().length, 'items']
              if (confirm(`Delete “${l.name}” and its ${count} ${what}?`)) {
                goView({ name: 'week' })
                store.deleteList(listId)
              }
            }}
          >
            Delete page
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
          <TodoSection name={`page#${listId}.body`} className={() => 'doc-body'} blocks={() => list().items} loc={{ kind: 'list', listId }} doc />
        </>
      )}
    </div>
  )
}

/** The page for a list id, rebuilt when the page changes kind. */
export const ListViewByKind = ({ listId }: { listId: string }) => (
  <>{keyed(() => dataAtom().lists.find((l) => l.id === listId)?.kind ?? '', () => <ListView listId={listId} />, `page#${listId}.kind`)}</>
)
