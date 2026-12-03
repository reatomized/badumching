import { atom, computed } from '@reatom/core'
import type { Block } from '../lib/types'
import { WEEKDAYS } from '../lib/types'
import { dataAtom, findBlock, notify, selectedAtom, siblingsOf, store, type Loc } from '../lib/store'
import { serializeBlocks } from '../lib/paste'
import { TYPE_OPTIONS } from './BlockItem'
import { all, listen } from './dom'
import { when } from './each'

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
  const targets = computed((): Target[] => [
    // Notes first: the week's parking spot is where things go unless a day is picked.
    { label: 'Notes', loc: { kind: 'day', day: 'notes' }, group: 'This week' },
    ...WEEKDAYS.map((w) => ({ label: w.label, loc: { kind: 'day', day: w.key } as Loc, group: 'This week' })),
    { label: 'Weekend', loc: { kind: 'day', day: 'weekend' }, group: 'This week' },
    ...dataAtom().lists.flatMap((l): Target[] => {
      if (l.kind === 'journal' || l.kind === 'gantt') return []
      if (l.kind === 'board') {
        const col = l.columns?.[0]
        return col ? [{ label: l.name, loc: { kind: 'column', listId: l.id, columnId: col.id }, group: 'Pages' }] : []
      }
      return [{ label: l.name, loc: { kind: 'list', listId: l.id }, group: 'Pages' }]
    }),
  ], 'selectBar.targets')

  // The rows leave this view, so the toast says where they went and offers the way back.
  const move = (to: Loc, label: string) => {
    const n = selected().length
    store.moveMany(selected(), to)
    store.clearSelection()
    notify(n === 1 ? `Moved to ${label}` : `Moved ${n} items to ${label}`)
  }

  return (
    <div
      class="select-bar"
      role="toolbar"
      aria-label="Selected items"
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
              const last = sel[sel.length - 1]
              const sibs = siblingsOf(dataAtom(), last)
              const i = sibs.findIndex((b) => b.id === last.id)
              const next = sibs[i + (e.key === 'ArrowDown' ? 1 : -1)]
              if (!next) return
              // Stepping back over a selected line lets it go; stepping onto a new one takes it.
              if (sel.some((r) => r.id === next.id)) store.setSelection(sel.filter((r) => r.id !== last.id))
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
      <span class="select-count">{() => `${selected().length} selected`}</span>
      {() => (todos().length > 0 ? <button on:click={() => store.setDoneMany(selected(), !allDone())}>{allDone() ? 'Uncheck' : 'Check off'}</button> : null)}
      <div class="select-menu-wrap">
        <button class={() => (menu() === 'move' ? 'open' : '')} on:click={() => menu.set(menu() === 'move' ? null : 'move')}>
          Move to…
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
        <button class={() => (menu() === 'type' ? 'open' : '')} on:click={() => menu.set(menu() === 'type' ? null : 'type')}>
          Turn into…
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
        Delete
      </button>
      <button class="dismiss" title="Clear selection (Esc)" aria-label="Clear selection" on:click={() => store.clearSelection()}>
        ×
      </button>
    </div>
  )
}

/** With nothing selected there is no bar, and its menu does not wait open for the next selection. */
export const SelectionBar = () => <>{when(() => selectedAtom().length > 0, () => <Bar />, 'selectBar')}</>

