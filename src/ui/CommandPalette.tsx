import { atom, computed } from '@reatom/core'
import type { JSX } from '@reatom/jsx'
import { dataAtom, paletteAtom, reviewOpenAtom, store } from '../lib/store'
import { goView } from '../lib/routes'
import { buildIndex, search, type Entry, type EntryIcon } from '../lib/search'
import { isEnter } from '../lib/keys'
import { Modal } from './Modal'
import { follow } from './dom'
import { when } from './each'

/** Scroll a block into view and flash it; if it isn't rendered, fall back to the nearest block above it. */
function revealBlock(ids: string[], attempt = 0) {
  for (const id of ids) {
    const el = document.querySelector<HTMLElement>(`[data-block-id="${id}"]`)
    if (!el) continue
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.classList.add('flash')
    window.setTimeout(() => el.classList.remove('flash'), 1700)
    return
  }
  // The destination view may still be rendering.
  if (attempt < 8) window.setTimeout(() => revealBlock(ids, attempt + 1), 60)
}

/** The typed text, lit up inside a result's title. */
function highlight(text: string, query: string) {
  const q = query.trim().toLowerCase()
  if (!q) return text
  const lower = text.toLowerCase()
  const at = lower.indexOf(q)
  const ranges: [number, number][] = []
  if (at >= 0) ranges.push([at, at + q.length])
  else {
    for (const t of q.split(/\s+/)) {
      const i = lower.indexOf(t)
      if (i >= 0) ranges.push([i, i + t.length])
    }
    ranges.sort((a, b) => a[0] - b[0])
  }
  if (!ranges.length) return text
  const parts: (string | JSX.Element)[] = []
  let cursor = 0
  ranges.forEach(([s, e]) => {
    if (s < cursor) return
    if (s > cursor) parts.push(text.slice(cursor, s))
    parts.push(<mark>{text.slice(s, e)}</mark>)
    cursor = e
  })
  if (cursor < text.length) parts.push(text.slice(cursor))
  return parts
}

const PATHS: Record<EntryIcon, { d: string[]; rects?: number[][]; circle?: boolean; width?: number }> = {
  todo: { d: ['M5.5 8.2 7.3 10l3.4-4'], rects: [[2.5, 2.5, 11, 11, 3]] },
  text: { d: ['M3 4.5h10M3 8h10M3 11.5h6'] },
  page: { d: ['M4 1.5h5.5L13 5v9.5H4z', 'M9.5 1.5V5H13'] },
  journal: { d: ['M3 2.5h8a2 2 0 0 1 2 2v9h-8a2 2 0 0 1-2-2z', 'M5.5 2.5v11'] },
  board: { d: [], rects: [[1.5, 2.5, 3.6, 11, 1], [6.2, 2.5, 3.6, 7.5, 1], [10.9, 2.5, 3.6, 9.5, 1]] },
  gantt: { d: ['M2 4h6.5M5.5 8h8M2.5 12h5'], width: 2.2 },
  task: { d: ['M2 4h6.5M5.5 8h8M2.5 12h5'], width: 2.2 },
  social: { d: ['M5.3 10.7a3.8 3.8 0 0 1 0-5.4M10.7 5.3a3.8 3.8 0 0 1 0 5.4'], circle: true },
  week: { d: ['M2 6.5h12M5.5 1.5v3M10.5 1.5v3'], rects: [[2, 3, 12, 11, 2]] },
  cmd: { d: ['M6 3 3 8l3 5M10 3l3 5-3 5'] },
}

function Icon({ name }: { name: EntryIcon }) {
  const p = PATHS[name]
  return (
    <svg:svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width={p.width ?? 1.5} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      {(p.rects ?? []).map(([x, y, w, h, rx]) => (
        <svg:rect x={x} y={y} width={w} height={h} rx={rx} />
      ))}
      {p.circle ? <svg:circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="none" /> : null}
      {p.d.map((d) => (
        <svg:path d={d} />
      ))}
    </svg:svg>
  )
}

/**
 * ⌘K: one box that finds anything in the planner (this week, pages, journal
 * entries, past weeks) and runs a few commands. Type, arrow, Enter.
 */
function Palette() {
  const query = atom('', 'palette.query')
  const index = atom(0, 'palette.index')
  const entries = computed(() => buildIndex(dataAtom()), 'palette.entries')
  const groups = computed(() => search(entries(), query(), dataAtom().lists.map((l) => l.name)), 'palette.groups')
  const flat = computed(() => groups().flatMap((g) => g.entries), 'palette.flat')
  let listEl: HTMLElement | undefined

  const close = () => paletteAtom.set(false)

  const run = (e: Entry) => {
    close()
    // Going somewhere means out from under the review sheet, if it is up.
    if (e.command !== 'review') reviewOpenAtom.set(false)
    if (e.kind === 'command') {
      if (e.command === 'week') goView({ name: 'week' })
      else if (e.command === 'review') reviewOpenAtom.set(true)
      else if (e.command?.startsWith('theme:')) store.setTheme(e.command.slice(6) as 'light' | 'dark' | 'system')
      else if (e.command === 'create-page') goView({ name: 'list', listId: store.addList(query().trim(), 'doc') })
      return
    }
    if (e.view) goView(e.view)
    if (e.blockId) {
      // Open any collapsed toggle on the way down, where the block is editable.
      if (e.loc) {
        for (const a of e.ancestors ?? []) {
          if (a.collapsed) store.updateBlock(e.loc, a.id, { collapsed: false }, a.parentId)
        }
      }
      revealBlock([e.blockId, ...(e.ancestors ?? []).map((a) => a.id)])
    }
  }

  const onKeyDown = (ev: KeyboardEvent) => {
    const all = flat()
    if (ev.key === 'ArrowDown') {
      ev.preventDefault()
      if (all.length) index.set((i) => (i + 1) % all.length)
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault()
      if (all.length) index.set((i) => (i - 1 + all.length) % all.length)
    } else if (isEnter(ev)) {
      ev.preventDefault()
      const hit = all[index()]
      if (hit) run(hit)
    } else if (ev.key === 'Escape') {
      ev.preventDefault()
      close()
    }
  }

  return (
    <Modal className="palette-overlay" label="Search" onClose={close} press="mousedown">
      <div class="palette">
        <div class="palette-input-row">
          <svg:svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
            <svg:circle cx="7" cy="7" r="4.3" />
            <svg:path d="M10.3 10.3 13.5 13.5" />
          </svg:svg>
          <input
            class="palette-input"
            autofocus
            ref={(el: HTMLInputElement) => queueMicrotask(() => el.focus())}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={() => {
              const hit = flat()[index()]
              return hit ? `pal-${hit.id}` : undefined
            }}
            aria-autocomplete="list"
            placeholder="Search this week, pages, journals, past weeks…"
            prop:value={query}
            on:input={(ev) => {
              query.set(ev.currentTarget.value)
              // Each keystroke resets the cursor to the best match.
              index.set(0)
            }}
            on:keydown={onKeyDown}
          />
          <kbd class="key">esc</kbd>
        </div>
        <div
          class="palette-list"
          id="palette-list"
          role="listbox"
          ref={(el: HTMLElement) => {
            listEl = el
            // Keep the active row in view while arrowing.
            return follow(index, () => queueMicrotask(() => listEl?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })))
          }}
        >
          {() => {
            const all = groups()
            const q = query()
            if (!all.length) return <div class="palette-empty">Nothing matches “{q.trim()}”.</div>
            let row = -1
            return all.map((g) => (
              <div class="palette-group">
                <div class="menu-label">{g.section}</div>
                {g.entries.map((e) => {
                  row++
                  const i = row
                  const sel = () => index() === i
                  return (
                    <div
                      id={`pal-${e.id}`}
                      role="option"
                      aria-selected={sel}
                      class={() => 'palette-row' + (sel() ? ' sel' : '') + (e.done ? ' done' : '')}
                      on:mousemove={() => i !== index() && index.set(i)}
                      on:click={() => run(e)}
                    >
                      <span class="palette-icon">
                        <Icon name={e.icon} />
                      </span>
                      <span class="palette-title">{highlight(e.title, q)}</span>
                      {e.where ? <span class="palette-where">{e.where}</span> : null}
                    </div>
                  )
                })}
              </div>
            ))
          }}
        </div>
        <div class="palette-foot">
          <span>
            <kbd class="key">↑</kbd>
            <kbd class="key">↓</kbd> move
          </span>
          <span>
            <kbd class="key">↵</kbd> open
          </span>
          <span>
            <kbd class="key">esc</kbd> close
          </span>
        </div>
      </div>
    </Modal>
  )
}

/** Each opening starts clean. */
export const CommandPalette = () => <>{when(paletteAtom, () => <Palette />, 'palette')}</>
