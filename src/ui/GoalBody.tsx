import { atom, computed, type Computed } from '@reatom/core'
import type { Block, DayKey } from '../lib/types'
import { dataAtom, focusAtom, store, type Loc } from '../lib/store'
import { goalHue, weekLinks } from '../lib/goals'
import { isEnter } from '../lib/keys'
import { goView } from '../lib/routes'

const DAY_SHORT: Record<DayKey, string> = {
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  weekend: 'Wknd',
  notes: 'Notes',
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
        if (!all.length) return <p class="goal-empty">Nothing on the week yet.</p>
        return (
          <ul class="goal-links" aria-label="On the week">
            {all.map((l) => (
              <li class={'goal-link' + (l.block.done ? ' done' : '')}>
                <span class="goal-link-day">{DAY_SHORT[l.day]}</span>
                {l.block.type === 'todo' ? (
                  <button
                    class="check"
                    aria-label={l.block.done ? 'Mark not done' : 'Mark done'}
                    on:click={() => store.updateBlock({ kind: 'day', day: l.day }, l.block.id, { done: !l.block.done }, l.parentId)}
                  >
                    {l.block.done ? (
                      <svg:svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                        <svg:path d="M1.5 5.5L4 8l4.5-6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
                      </svg:svg>
                    ) : null}
                  </button>
                ) : null}
                <span
                  class="goal-link-text"
                  title="Open on the week"
                  prop:innerHTML={l.block.text}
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
      placeholder="+ Add under this goal"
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
