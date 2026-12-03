import { atom, computed, peek, type Computed } from '@reatom/core'
import type { Block, BoardColumn, BoardTag, CardFieldDef, CardFieldType, List } from '../lib/types'
import { dataAtom, store, TAG_COLORS, type Loc } from '../lib/store'
import { parseISODate } from '../lib/week'
import { formatEstimate, parseEstimate } from '../lib/workback'
import { plainText } from '../lib/text'
import { isEnter } from '../lib/keys'
import { AddBlock, BlockItem, blockRows } from './BlockItem'
import { DropLine, todoDrop } from './drop'
import { TitleEditor } from './TitleEditor'
import { Modal } from './Modal'
import { all, follow, listen, type Source } from './dom'
import { each, keyed, when } from './each'

const read = <T,>(source: Source<T>): T => (source as () => T)()

/** Browsers with `field-sizing: content` grow the field in CSS (.cf-text asks for it); a height set here would override that. */
const sizesItself = typeof CSS !== 'undefined' && CSS.supports('field-sizing', 'content')

/** A text field grows with what is typed into it instead of scrolling it off sideways: the fallback for browsers without field-sizing. */
const autosize = (el: HTMLTextAreaElement | null) => {
  if (!el || sizesItself) return
  el.style.height = 'auto'
  el.style.height = `${el.scrollHeight}px`
}

// Notion-ish status colors, cycled by column position.
const COLUMN_COLORS = ['#8a8577', '#d97706', '#30a46c', '#3b82f6', '#8b5cf6', '#e93d82']

const DAY = 86_400_000

export function FieldIcon({ type }: { type: CardFieldType }) {
  const shared = {
    width: 12,
    height: 12,
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.6,
    'stroke-linecap': 'round' as const,
    'stroke-linejoin': 'round' as const,
    class: 'cf-icon',
    'aria-hidden': 'true' as const,
  }
  if (type === 'person') {
    return (
      <svg:svg {...shared}>
        <svg:circle cx="8" cy="5" r="3" />
        <svg:path d="M2.5 14a5.5 5.5 0 0 1 11 0" />
      </svg:svg>
    )
  }
  if (type === 'date') {
    return (
      <svg:svg {...shared}>
        <svg:rect x="2" y="3" width="12" height="11" rx="2" />
        <svg:path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3" />
      </svg:svg>
    )
  }
  if (type === 'tags') {
    return (
      <svg:svg {...shared}>
        <svg:path d="M2 2h5.2L14 8.8a1.4 1.4 0 0 1 0 2L10.8 14a1.4 1.4 0 0 1-2 0L2 7.2z" />
        <svg:circle cx="5.3" cy="5.3" r="1" fill="currentColor" stroke="none" />
      </svg:svg>
    )
  }
  if (type === 'estimate') {
    return (
      <svg:svg {...shared}>
        <svg:circle cx="8" cy="8" r="6" />
        <svg:path d="M8 4.5V8l2.5 1.5" />
      </svg:svg>
    )
  }
  if (type === 'depends') {
    return (
      <svg:svg {...shared}>
        <svg:circle cx="4" cy="8" r="2" />
        <svg:path d="M6 8h6M9.5 5.5 12 8l-2.5 2.5" />
      </svg:svg>
    )
  }
  return (
    <svg:svg {...shared}>
      <svg:path d="M2 4h12M2 8h12M2 12h7" />
    </svg:svg>
  )
}

const hueOf = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)

export const tagChipStyle = (color: string) => ({
  color,
  background: `color-mix(in srgb, ${color} 16%, transparent)`,
})

/** A popover that closes on a press outside the elements matching `inside`, or on Escape. For a `ref`. */
export const closesOutside = (inside: string, onClose: () => void) => () =>
  all(
    listen(document, 'mousedown', (e) => {
      if (!(e.target as HTMLElement).closest(inside)) onClose()
    }),
    listen(document, 'keydown', (e) => {
      if (e.key === 'Escape') onClose()
    }),
  )

const fieldOf = (block: Block, def: CardFieldDef) => block.fields?.[def.id] ?? ''

/**
 * Date value rendered as a chip that colors itself when due soon or overdue. The field stays a field
 * while it has focus, so a date typed in piece by piece is not swapped for the chip half way through.
 */
function DueField({ loc, block, def }: { loc: Loc; block: Computed<Block>; def: CardFieldDef }) {
  const editing = atom(false, 'due.editing')
  const value = () => fieldOf(block(), def)
  const set = (v: string) => store.updateBlock(loc, block().id, { fields: { ...block().fields, [def.id]: v } })
  return (
    <>
      {keyed(
        () => !value() || editing(),
        (field) => {
          if (field) {
            return (
              <input
                type="date"
                class="cf-input"
                ref={(el: HTMLInputElement) => {
                  if (peek(editing)) queueMicrotask(() => el.focus())
                }}
                prop:value={value}
                on:change={(e) => set(e.currentTarget.value)}
                on:focus={() => editing.set(true)}
                on:blur={() => editing.set(false)}
              />
            )
          }
          return (
            <button
              class={() => {
                const diff = daysUntil(value())
                return 'due-chip' + (diff < 0 ? ' overdue' : diff <= 1 ? ' soon' : '')
              }}
              title={() => `${def.name}: ${value()}`}
              on:click={() => editing.set(true)}
            >
              {() => {
                const diff = daysUntil(value())
                return (
                  parseISODate(value()).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) +
                  (diff < 0 ? ' · overdue' : diff === 0 ? ' · today' : '')
                )
              }}
            </button>
          )
        },
        'due.shape',
      )}
    </>
  )
}

function daysUntil(iso: string): number {
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  return Math.round((parseISODate(iso).getTime() - today) / DAY)
}

/** One array for every page without tags. */
const NO_TAGS: BoardTag[] = []

/** Find, create, toggle, recolor, rename and delete tags; social pages also set a weekly target per tag. */
export function TagPicker({
  listId,
  selected,
  onToggle,
  onClose,
  withTargets = false,
}: {
  listId: string
  selected: Source<string[]>
  onToggle(tagId: string): void
  onClose(): void
  withTargets?: boolean
}) {
  const tags = computed(() => dataAtom().lists.find((l) => l.id === listId)?.tags ?? NO_TAGS, 'tagPicker.tags')
  const query = atom('', 'tagPicker.query')
  const colorFor = atom<string | null>(null, 'tagPicker.colorFor')
  const renaming = atom<string | null>(null, 'tagPicker.renaming')
  const q = () => query().trim().toLowerCase()
  const filtered = computed(() => (q() ? tags().filter((t) => t.name.toLowerCase().includes(q())) : tags()), 'tagPicker.filtered')

  const create = () => {
    const name = query().trim()
    if (!name) return
    const existing = tags().find((t) => t.name.toLowerCase() === name.toLowerCase())
    onToggle(existing ? existing.id : store.addBoardTag(listId, name))
    query.set('')
  }

  return (
    <div class="tag-pop" ref={closesOutside('.tag-pop, .tags-value', onClose)}>
      <input
        class="tag-search"
        ref={(el: HTMLInputElement) => queueMicrotask(() => el.focus())}
        placeholder="Find or create a tag…"
        model:value={query}
        on:keydown={(e) => isEnter(e) && create()}
      />
      {each(
        filtered,
        (tag, tagId) => (
          <div>
            <div class="tag-row">
              <button
                class="tag-dot"
                title="Change color"
                style={() => ({ background: tag().color })}
                on:click={() => colorFor.set(colorFor() === tagId ? null : tagId)}
              />
              {keyed(
                () => renaming() === tagId,
                (on) =>
                  on ? (
                    <input
                      class="tag-rename"
                      ref={(el: HTMLInputElement) => queueMicrotask(() => el.focus())}
                      prop:value={peek(tag).name}
                      on:input={(e) => store.renameBoardTag(listId, tagId, e.currentTarget.value)}
                      on:blur={() => renaming.set(null)}
                      on:keydown={(e) => (isEnter(e) || e.key === 'Escape') && renaming.set(null)}
                    />
                  ) : (
                    <button class="tag-row-name" title="Click to toggle · double-click to rename" on:click={() => onToggle(tagId)} on:dblclick={() => renaming.set(tagId)}>
                      <span class="tag-chip" style={() => tagChipStyle(tag().color)}>
                        {() => tag().name}
                      </span>
                    </button>
                  ),
              )}
              {() => (read(selected).includes(tagId) ? <span class="tag-check">✓</span> : null)}
              {withTargets ? (
                <input
                  class="tag-target"
                  type="number"
                  min={0}
                  inputmode="numeric"
                  placeholder="/wk"
                  title="Posts a week"
                  aria-label={() => `${tag().name} posts a week`}
                  prop:value={() => String(tag().target ?? '')}
                  on:input={(e) => {
                    const v = e.currentTarget.value
                    store.setTagTarget(listId, tagId, v === '' ? undefined : Math.max(0, Number(v)))
                  }}
                />
              ) : null}
              <button
                class="remove"
                aria-label="Delete tag"
                on:click={() => confirm(`Delete the “${tag().name}” tag everywhere on this board?`) && store.deleteBoardTag(listId, tagId)}
              >
                ×
              </button>
            </div>
            {when(
              () => colorFor() === tagId,
              () => (
                <div class="tag-colors">
                  {TAG_COLORS.map((c) => (
                    <button
                      class={() => 'tag-color' + (tag().color === c ? ' sel' : '')}
                      style={{ background: c }}
                      aria-label={c}
                      on:click={() => {
                        store.setTagColor(listId, tagId, c)
                        colorFor.set(null)
                      }}
                    />
                  ))}
                </div>
              ),
            )}
          </div>
        ),
        'tagPicker.rows',
      )}
      {() =>
        q() && !tags().some((t) => t.name.toLowerCase() === q()) ? (
          <button class="tag-create" on:click={create}>
            Create “{query().trim()}”
          </button>
        ) : null
      }
    </div>
  )
}

function TagsField({ listId, loc, block, def }: { listId: string; loc: Loc; block: Computed<Block>; def: CardFieldDef }) {
  const open = atom(false, 'tagsField.open')
  const ids = computed(() => fieldOf(block(), def).split(',').filter(Boolean), 'tagsField.ids')
  const tags = computed(() => dataAtom().lists.find((l) => l.id === listId)?.tags ?? NO_TAGS, 'tagsField.tags')

  const toggle = (tagId: string) => {
    const current = ids()
    const next = current.includes(tagId) ? current.filter((i) => i !== tagId) : [...current, tagId]
    store.updateBlock(loc, block().id, { fields: { ...block().fields, [def.id]: next.join(',') } })
  }

  return (
    <div class="card-field tags-field">
      <FieldIcon type="tags" />
      <button class="tags-value" on:click={() => open.set(!open())}>
        {() => {
          const chosen = ids()
            .map((id) => tags().find((t) => t.id === id))
            .filter((t): t is BoardTag => !!t)
          return chosen.length > 0
            ? chosen.map((t) => (
                <span class="tag-chip" style={tagChipStyle(t.color)}>
                  {t.name}
                </span>
              ))
            : <span class="cf-placeholder">{def.name}</span>
        }}
      </button>
      {when(open, () => <TagPicker listId={listId} selected={ids} onToggle={toggle} onClose={() => open.set(false)} />)}
    </div>
  )
}

/**
 * Working-day estimate: a chip once it reads as a number of days, a field until then or while editing.
 * Editing starts on focus, not only from the chip: otherwise the first digit of "10" already reads
 * as a number, the field turns into the chip under the caret, and the second digit is lost.
 */
function EstimateField({ loc, block, def }: { loc: Loc; block: Computed<Block>; def: CardFieldDef }) {
  const editing = atom(false, 'estimate.editing')
  const value = () => fieldOf(block(), def)
  const days = () => parseEstimate(value())
  const set = (v: string) => store.updateBlock(loc, block().id, { fields: { ...block().fields, [def.id]: v } })
  return (
    <>
      {keyed(
        () => !value() || editing() || days() == null,
        (field) =>
          field ? (
            <input
              class="cf-input"
              inputmode="decimal"
              ref={(el: HTMLInputElement) => {
                if (peek(editing)) queueMicrotask(() => el.focus())
              }}
              placeholder={`${def.name} (days)`}
              prop:value={value}
              on:input={(e) => set(e.currentTarget.value)}
              on:focus={() => editing.set(true)}
              on:blur={() => {
                const d = days()
                // Keep the number of days, so "2w" reads back as 10d everywhere.
                if (d != null && String(d) !== value()) set(String(d))
                editing.set(false)
              }}
              on:keydown={(e) => isEnter(e) && e.currentTarget.blur()}
            />
          ) : (
            <button class="due-chip" title={() => `${def.name}: ${formatEstimate(days()!)}`} on:click={() => editing.set(true)}>
              {() => formatEstimate(days()!)}
            </button>
          ),
        'estimate.shape',
      )}
    </>
  )
}

/** Every card on the board but this one, by title with its column, to pick what this card waits for. */
function CardPicker({ listId, selfId, selected, onToggle, onClose }: { listId: string; selfId: string; selected: Source<string[]>; onToggle(id: string): void; onClose(): void }) {
  const query = atom('', 'cardPicker.query')
  const options = computed(
    () =>
      (dataAtom().lists.find((l) => l.id === listId)?.columns ?? []).flatMap((c) =>
        c.blocks.filter((b) => b.id !== selfId).map((b) => ({ id: b.id, name: plainText(b.text) || 'Untitled card', column: c.name })),
      ),
    'cardPicker.options',
  )
  return (
    <div class="tag-pop dep-pop" ref={closesOutside('.dep-pop, .deps-value', onClose)}>
      <input class="tag-search" ref={(el: HTMLInputElement) => queueMicrotask(() => el.focus())} placeholder="Find a card…" aria-label="Find a card" model:value={query} />
      {() => {
        const q = query().trim().toLowerCase()
        const all = options()
        const shown = q ? all.filter((o) => o.name.toLowerCase().includes(q)) : all
        if (!shown.length) return <p class="dep-none">{all.length ? 'No cards match.' : 'No other cards on this board yet.'}</p>
        return shown.map((o) => {
          const on = read(selected).includes(o.id)
          return (
            <button type="button" class={'tag-row dep-row' + (on ? ' sel' : '')} aria-pressed={on} on:click={() => onToggle(o.id)}>
              <span class="dep-row-name">{o.name}</span>
              <span class="dep-row-col">{o.column}</span>
              {on ? <span class="tag-check">✓</span> : null}
            </button>
          )
        })
      }}
    </div>
  )
}

/** The cards this one waits for, as chips; ids of cards since deleted are dropped on read. */
function DependsField({ listId, loc, block, def }: { listId: string; loc: Loc; block: Computed<Block>; def: CardFieldDef }) {
  const open = atom(false, 'depends.open')
  const names = computed(
    () => new Map((dataAtom().lists.find((l) => l.id === listId)?.columns ?? []).flatMap((c) => c.blocks.map((b) => [b.id, plainText(b.text) || 'Untitled card'] as const))),
    'depends.names',
  )
  const ids = computed(() => fieldOf(block(), def).split(',').filter((id) => id !== block().id && names().has(id)), 'depends.ids')

  const toggle = (id: string) => {
    const current = ids()
    const next = current.includes(id) ? current.filter((i) => i !== id) : [...current, id]
    store.updateBlock(loc, block().id, { fields: { ...block().fields, [def.id]: next.join(',') } })
  }

  return (
    <div class="card-field tags-field">
      <FieldIcon type="depends" />
      <button class="deps-value" title={def.name} aria-expanded={open} on:click={() => open.set(!open())}>
        {() =>
          ids().length > 0 ? ids().map((id) => <span class="dep-chip">{names().get(id)}</span>) : <span class="cf-placeholder">{def.name}</span>
        }
      </button>
      {when(open, () => <CardPicker listId={listId} selfId={peek(block).id} selected={ids} onToggle={toggle} onClose={() => open.set(false)} />)}
    </div>
  )
}

/** The property rows under a card's title, driven by the board's card template. */
function CardFields({ listId, loc, block, defs }: { listId: string; loc: Loc; block: Computed<Block>; defs: Source<CardFieldDef[]> }) {
  const setField = (id: string, value: string) => store.updateBlock(loc, block().id, { fields: { ...block().fields, [id]: value } })
  return (
    <div class="card-fields">
      {each(
        defs,
        (defAtom) => {
          // A field is rebuilt when its kind changes; its name follows in place.
          return (
            <>
              {keyed(
                () => defAtom().type,
                () => {
                  const def = peek(defAtom)
                  if (def.type === 'tags') return <TagsField listId={listId} loc={loc} block={block} def={def} />
                  if (def.type === 'date') {
                    return (
                      <label class="card-field" title={def.name}>
                        <FieldIcon type="date" />
                        <DueField loc={loc} block={block} def={def} />
                      </label>
                    )
                  }
                  if (def.type === 'estimate') {
                    return (
                      <label class="card-field" title={def.name}>
                        <FieldIcon type="estimate" />
                        <EstimateField loc={loc} block={block} def={def} />
                      </label>
                    )
                  }
                  if (def.type === 'depends') return <DependsField listId={listId} loc={loc} block={block} def={def} />
                  if (def.type === 'text') {
                    // Prose wraps and grows: a description is not a one-line box.
                    return (
                      <label class="card-field card-field-text" title={def.name}>
                        <FieldIcon type="text" />
                        <textarea
                          ref={(el: HTMLTextAreaElement) => follow(() => fieldOf(block(), def), () => queueMicrotask(() => autosize(el)))}
                          class="cf-input cf-text"
                          rows={1}
                          placeholder={() => defAtom().name}
                          prop:value={() => fieldOf(block(), def)}
                          on:input={(e) => {
                            setField(def.id, e.currentTarget.value)
                            autosize(e.currentTarget)
                          }}
                        />
                      </label>
                    )
                  }
                  return (
                    <label class="card-field" title={def.name}>
                      <FieldIcon type={def.type} />
                      {() => {
                        const value = fieldOf(block(), def)
                        return def.type === 'person' && value.trim() ? (
                          <span class="avatar" style={{ background: `hsl(${hueOf(value)} 45% 45%)` }}>
                            {value.trim()[0].toUpperCase()}
                          </span>
                        ) : null
                      }}
                      <input
                        class="cf-input"
                        placeholder={() => defAtom().name}
                        prop:value={() => fieldOf(block(), def)}
                        on:input={(e) => setField(def.id, e.currentTarget.value)}
                      />
                    </label>
                  )
                },
              )}
            </>
          )
        },
        'cardFields',
      )}
    </div>
  )
}

/** Editable card template: the fields every card on this board shows. */
function CardTemplate({ list }: { list: Computed<List> }) {
  const listId = peek(list).id
  const add = (type: CardFieldType, label: string) => (
    <button class="kind-chip" on:click={() => store.addCardField(listId, type)}>
      + {label}
    </button>
  )
  return (
    <article class="entry-card template card-template">
      <header class="entry-head">
        <span class="entry-weekday">Card template</span>
      </header>
      <p class="day-hint">Every card shows these fields.</p>
      {each(
        () => list().cardFields ?? [],
        (f, id) => (
          <div class="tmpl-field">
            <FieldIcon type={peek(f).type} />
            <input
              class="tmpl-name"
              prop:value={() => f().name}
              aria-label="Field name"
              on:input={(e) => store.renameCardField(listId, id, e.currentTarget.value)}
              on:keydown={(e) => isEnter(e) && e.currentTarget.blur()}
            />
            <span class="tmpl-type">{peek(f).type}</span>
            <button class="remove" aria-label="Delete field" on:click={() => store.deleteCardField(listId, id)}>
              ×
            </button>
          </div>
        ),
        'cardTemplate.fields',
      )}
      <div class="tmpl-add">
        {add('text', 'Text')}
        {add('date', 'Date')}
        {add('person', 'Person')}
        {add('tags', 'Tags')}
        {add('estimate', 'Estimate')}
        {add('depends', 'Depends on')}
      </div>
    </article>
  )
}

/** A card by id, with the column it sits in. */
function findCard(list: List, id: string): { block: Block; column: BoardColumn } | undefined {
  for (const column of list.columns ?? []) {
    const block = column.blocks.find((b) => b.id === id)
    if (block) return { block, column }
  }
  return undefined
}

/**
 * A card opened into a window of its own: its text as a title, its fields, and room underneath for
 * anything else as blocks (notes, links, a checklist), plus the columns to move it between. The
 * notes are the card's own nested blocks, so they travel with it.
 */
function CardModal({ list, id, onClose }: { list: Computed<List>; id: string; onClose(): void }) {
  const found = computed(() => findCard(list(), id), `card#${id}.found`)
  const listId = peek(list).id
  let body: HTMLElement | undefined
  // Escape closes the window, unless a picker inside it is what should close.
  const noPickerOpen = () => !document.querySelector('.card-modal .tag-pop, .card-modal .dep-pop, .card-modal .date-pop')
  // Open straight into writing: the caret lands on the notes' new line.
  const focusNotes = () => body?.querySelector<HTMLInputElement>('.idea-notes .add-input')?.focus()

  if (!found()) return null
  let last = peek(found)!
  const card = computed(() => (last = found() ?? last), `card#${id}.live`)
  const block = computed(() => card().block, `card#${id}.block`)
  // The card's column decides where its edits go, so the window is rebuilt when it moves.
  return (
    <Modal className="modal-overlay idea-overlay" label="Card" onClose={onClose} canDismiss={noPickerOpen} press="mousedown">
      {keyed(
        () => card().column.id,
        (columnId) => {
          const loc: Loc = { kind: 'column', listId, columnId }
          const children = () => block().children ?? []
          return (
            <div class="modal idea-modal card-modal">
              <header class="idea-head">
                <span class="eyebrow">{() => `${list().name} · ${card().column.name}`}</span>
                <button class="remove idea-close" aria-label="Close" on:click={onClose}>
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
                <TitleEditor html={() => block().text} label="Card" placeholder="Untitled card" onChange={(html) => store.updateBlock(loc, id, { text: html })} onEnter={focusNotes} />
                {when(
                  () => (list().cardFields ?? []).length > 0,
                  () => <CardFields listId={listId} loc={loc} block={block} defs={() => list().cardFields ?? []} />,
                )}
                <section class="idea-notes">
                  <h3 class="social-title">Notes</h3>
                  <ul class="todos">{blockRows(children, { loc, parentId: id }, `card#${id}.notes`)}</ul>
                  <AddBlock loc={loc} parentId={id} defaultType="text" placeholder={peek(children).length ? '+ Add a line' : 'Anything else: notes, links, a checklist…'} />
                </section>
              </div>
              {() => {
                const columns = list().columns ?? []
                if (columns.length <= 1) return null
                return (
                  <footer class="idea-foot">
                    <span class="idea-foot-label">Move to</span>
                    <div class="col-picks" role="group" aria-label="Columns">
                      {columns.map((c) => (
                        <button
                          class={'col-pick' + (c.id === columnId ? ' sel' : '')}
                          aria-pressed={c.id === columnId}
                          on:click={() => {
                            if (c.id !== columnId) store.moveMany([{ id, loc }], { kind: 'column', listId, columnId: c.id })
                          }}
                        >
                          {c.name}
                        </button>
                      ))}
                    </div>
                  </footer>
                )
              }}
            </div>
          )
        },
        `card#${id}.column`,
      )}
    </Modal>
  )
}

/** The way into a card's window, with the count of notes it holds. */
function CardOpen({ block, onOpen }: { block: Computed<Block>; onOpen(): void }) {
  const n = () => block().children?.length ?? 0
  return (
    <div class="card-foot">
      <button class={() => 'post-open card-open' + (n() ? ' has-notes' : '')} title="Open the card for notes and more (⌘↩)" aria-label="Open card" on:click={onOpen}>
        {() => (n() > 0 ? <span class="post-notes">{`${n()} ${n() === 1 ? 'note' : 'notes'}`}</span> : null)}
        <svg:svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <svg:path d="M9.5 2.5h4v4M13.5 2.5 8.5 7.5M6.5 13.5h-4v-4M2.5 13.5l5-5" />
        </svg:svg>
      </button>
    </div>
  )
}

function Column({ list, column, index, onOpen }: { list: Computed<List>; column: Computed<BoardColumn>; index: () => number; onOpen(id: string): void }) {
  const listId = peek(list).id
  const columnId = peek(column).id
  const loc: Loc = { kind: 'column', listId, columnId }
  const { over, slot, dropProps } = todoDrop(loc, false, {}, `column#${columnId}.drop`)
  const blocks = () => column().blocks
  const defs = () => list().cardFields ?? []

  return (
    <section class={() => 'board-col' + (over() ? ' drag-over' : '')} {...dropProps}>
      <header class="board-col-head">
        <span class="col-dot" style={() => ({ background: COLUMN_COLORS[index() % COLUMN_COLORS.length] })} />
        <input
          class="col-name"
          prop:value={() => column().name}
          aria-label="Column name"
          on:input={(e) => store.renameColumn(listId, columnId, e.currentTarget.value)}
          on:keydown={(e) => isEnter(e) && e.currentTarget.blur()}
        />
        <span class="col-count">{() => blocks().length}</span>
        <button
          class="remove col-remove"
          aria-label="Delete column"
          on:click={() => {
            const n = blocks().length
            if (n === 0 || confirm(`Delete “${column().name}” and its ${n} cards?`)) store.deleteColumn(listId, columnId)
          }}
        >
          ×
        </button>
      </header>
      <ul class="todos board-cards">
        {each(
          blocks,
          (block, id) => (
            <BlockItem
              block={block}
              siblings={blocks}
              loc={loc}
              hideChildren
              footer={() => (
                <>
                  {when(() => defs().length > 0, () => <CardFields listId={listId} loc={loc} block={block} defs={defs} />)}
                  <CardOpen block={block} onOpen={() => onOpen(id)} />
                </>
              )}
            />
          ),
          `column#${columnId}.cards`,
        )}
      </ul>
      <AddBlock loc={loc} defaultType="text" placeholder="+ New card" />
      <DropLine slot={slot} />
    </section>
  )
}

export function BoardBody({ list }: { list: Computed<List> }) {
  const listId = peek(list).id
  const showTemplate = atom(false, 'board.showTemplate')
  const openId = atom<string | null>(null, 'board.openId')
  const columns = computed(() => list().columns ?? [], 'board.columns')

  // ⌘↩ / Ctrl+Enter on a card opens it, the same as its expand button.
  const onKeyDown = (e: KeyboardEvent) => {
    if (!(e.metaKey || e.ctrlKey) || e.key !== 'Enter') return
    const li = (e.target as HTMLElement).closest<HTMLElement>('.block[data-ref]')
    if (!li?.dataset.ref) return
    const ref = JSON.parse(li.dataset.ref) as { id: string; parentId?: string }
    if (ref.parentId) return
    e.preventDefault()
    openId.set(ref.id)
  }

  return (
    <div class="board-wrap" on:keydown={onKeyDown}>
      <div class="journal-bar">
        <button class="ghost-btn subtle" on:click={() => showTemplate.set(!showTemplate())}>
          {() => (showTemplate() ? 'Hide card template' : 'Edit card template')}
        </button>
      </div>
      {when(showTemplate, () => <CardTemplate list={list} />, 'board.template')}
      <div class="board">
        {each(
          columns,
          (column, id) => <Column list={list} column={column} index={() => columns().findIndex((c) => c.id === id)} onOpen={(cardId) => openId.set(cardId)} />,
          'board.columns',
        )}
        <button class="board-add-col" on:click={() => store.addColumn(listId, 'New column')}>
          + Add column
        </button>
      </div>
      {keyed(openId, (id) => (id ? <CardModal list={list} id={id} onClose={() => openId.set(null)} /> : null), 'board.card')}
    </div>
  )
}
