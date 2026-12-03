import { atom, computed, type Computed } from '@reatom/core'
import type { JSX } from '@reatom/jsx'
import type { Align, Block, BlockType, List } from '../lib/types'
import { dataAtom, findBlock, newBlock, selectedAtom, store, type BlockRef } from '../lib/store'
import { COLORS, EDITABLE, anchorAt, editableRange, exec, formatState, restoreRange, toggleCode, type FormatState } from '../lib/format'
import { normalizeUrl } from '../lib/text'
import { isGoalsList } from '../lib/goals'
import { holdsCalendar } from '../lib/months'
import { isEnter } from '../lib/keys'
import { imageBlocks } from './BlockItem'
import { emptyRows } from './TableBlock'
import { all, follow, listen } from './dom'
import { when } from './each'

const STYLES: { type: BlockType; label: string }[] = [
  { type: 'text', label: 'Text' },
  { type: 'h1', label: 'Heading 1' },
  { type: 'h2', label: 'Heading 2' },
  { type: 'bullet', label: 'Bulleted list' },
  { type: 'number', label: 'Numbered list' },
  { type: 'todo', label: 'To-do' },
  { type: 'toggle', label: 'Toggle list' },
]

const LABELS: Partial<Record<BlockType, string>> = { image: 'Image', table: 'Table', goal: 'Goal', rule: 'Divider', calendar: 'Calendar' }

/** Offered only on the goals page. */
const GOAL_STYLE = { type: 'goal' as BlockType, label: 'Goal' }

const NONE: FormatState = { bold: false, italic: false, underline: false, strike: false, code: false, link: false }

type Menu = 'style' | 'color' | 'table' | 'link' | null

const Icon = ({ d, size = 15 }: { d: string; size?: number }) => (
  <svg:svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <svg:path d={d} />
  </svg:svg>
)

const ALIGN: { value: Align | undefined; label: string; d: string }[] = [
  { value: undefined, label: 'Align left', d: 'M2.5 4h11M2.5 8h7M2.5 12h11' },
  { value: 'center', label: 'Align center', d: 'M2.5 4h11M4.5 8h7M2.5 12h11' },
  { value: 'right', label: 'Align right', d: 'M2.5 4h11M6.5 8h7M2.5 12h11' },
]

/** mousedown + preventDefault keeps the caret and selection where they are. */
const keep = (e: Event) => e.preventDefault()

/**
 * The page's own formatting bar, pinned above the text: what kind of line the caret is on, inline
 * styles, colour, alignment, and what can be put in (a photo, a table). Buttons keep the caret
 * where it is, so what they do lands on the selection.
 */
export function DocToolbar({ list }: { list: Computed<List> }) {
  const listId = list().id
  const ref = atom<BlockRef | null>(null, 'docToolbar.ref')
  const block = computed(() => {
    const r = ref()
    return r ? findBlock(dataAtom(), r) : undefined
  }, 'docToolbar.block')
  const styles = computed(() => (isGoalsList(dataAtom(), listId) ? [...STYLES, GOAL_STYLE] : STYLES), 'docToolbar.styles')
  const fmt = atom<FormatState>(NONE, 'docToolbar.fmt')
  const menu = atom<Menu>(null, 'docToolbar.menu')
  const link = atom({ url: '', existing: false }, 'docToolbar.link')
  const grid = atom({ r: 3, c: 3 }, 'docToolbar.grid')
  let savedRange: Range | null = null
  let fileInput: HTMLInputElement | undefined
  let bar: HTMLElement | undefined

  // Follow the caret: which block it is in, and what formatting is on there.
  const followCaret = (e?: Event) => {
    const at = editableRange()
    const active = document.activeElement
    const host = at?.host ?? (active instanceof HTMLElement && active.matches(EDITABLE) ? active : null)
    if (host?.closest('.doc-body')) {
      const raw = host.closest<HTMLElement>('li.block')?.dataset.ref
      const next = raw ? (JSON.parse(raw) as BlockRef) : null
      const prev = ref()
      if (prev?.id !== next?.id || prev?.parentId !== next?.parentId) ref.set(next)
      fmt.set(formatState())
      return
    }
    // Focus went somewhere else on the page (not the bar itself): no line to act on.
    const target = e?.target
    if (target instanceof Element && !target.closest('.doc-toolbar') && !target.closest('.doc-body')) {
      ref.set(null)
      fmt.set(NONE)
    }
  }

  const toggle = (m: Menu) => menu.set(menu() === m ? null : m)

  const setStyle = (type: BlockType) => {
    const selected = selectedAtom()
    const r = ref()
    if (selected.length > 1) store.convertMany(selected, type)
    else if (r) store.convertBlock(r.loc, r.id, type, r.parentId)
    menu.set(null)
  }

  const setAlign = (align: Align | undefined) => {
    const r = ref()
    if (r) store.updateBlock(r.loc, r.id, { align }, r.parentId)
  }

  const openLink = () => {
    const at = editableRange()
    if (!at) return
    const range = at.range.cloneRange()
    const anchor = anchorAt(range.startContainer)
    // Editing an existing link acts on the whole link, not just the part that was selected.
    if (anchor && at.host.contains(anchor)) range.selectNodeContents(anchor)
    savedRange = range
    link.set({ url: anchor?.getAttribute('href') ?? '', existing: !!anchor })
    menu.set('link')
  }

  const applyLink = () => {
    const url = normalizeUrl(link().url)
    restoreRange(savedRange)
    if (url) exec('createLink', url)
    else exec('unlink')
    menu.set(null)
  }
  const removeLink = () => {
    restoreRange(savedRange)
    exec('unlink')
    menu.set(null)
  }

  /** New blocks go under the caret's line; an empty line gives way to the first of them. */
  const insertAtCaret = (blocks: Block[]) => {
    const r = ref()
    const b = block()
    if (r && b) {
      if (b.type === 'text' && !b.text.trim() && !b.children?.length) {
        const [first, ...rest] = blocks
        const { id: _id, ...patch } = first
        void _id
        store.spliceAfter(r.loc, r.id, patch, rest, r.parentId)
        return
      }
      store.spliceAfter(r.loc, r.id, {}, blocks, r.parentId)
      return
    }
    store.insertBlocks({ kind: 'list', listId }, undefined, blocks)
  }

  const addPhotos = (files: FileList | null) => {
    if (!files?.length) return
    const blocks = imageBlocks([...files].filter((f) => f.type.startsWith('image/')))
    if (blocks.length) insertAtCaret(blocks)
  }

  const addTable = (r: number, c: number) => {
    insertAtCaret([{ ...newBlock('table'), rows: emptyRows(r, c) }])
    menu.set(null)
  }

  /** A divider, with a fresh line under it for the caret. */
  const addRule = () => insertAtCaret([newBlock('rule'), newBlock('text')])

  /** A month calendar, with a fresh line under it. The page's dated items all show on it, so a page keeps one. */
  const hasCalendar = () => holdsCalendar(list().items)
  const addCalendar = () => insertAtCaret([newBlock('calendar'), newBlock('text')])

  const styleLabel = () => {
    const b = block()
    return b ? (LABELS[b.type] ?? STYLES.find((s) => s.type === b.type)?.label ?? 'Text') : 'Text'
  }
  const styleFixed = () => !ref() || (block() !== undefined && LABELS[block()!.type] !== undefined)
  const inline = (name: string, on: () => boolean, title: string, child: () => JSX.Element) => (
    <button class={() => 'tb-btn' + (on() ? ' on' : '')} title={title} on:mousedown={keep} on:click={() => exec(name)}>
      {child()}
    </button>
  )

  return (
    <div
      class="doc-toolbar"
      role="toolbar"
      aria-label="Formatting"
      ref={(el: HTMLElement) => {
        bar = el
        let stopMenu: (() => void) | undefined
        return all(
          listen(document, 'selectionchange', followCaret),
          listen(document, 'focusin', followCaret),
          // ⌘K / Ctrl+K on a selection in the page opens the link field, as it does on the week's floating bar.
          listen(document, 'keydown', (e) => {
            if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k') return
            const at = editableRange()
            if (!at || at.range.collapsed || !at.host.closest('.doc-body')) return
            e.preventDefault()
            openLink()
          }),
          // Menus fold on a click elsewhere or Escape.
          follow(menu, (m) => {
            stopMenu?.()
            stopMenu = m
              ? all(
                  listen(document, 'mousedown', (e) => {
                    if (!bar?.contains(e.target as Node)) menu.set(null)
                  }),
                  listen(document, 'keydown', (e) => e.key === 'Escape' && menu.set(null)),
                )
              : undefined
          }),
          () => stopMenu?.(),
        )
      }}
    >
      <div class="tb-group">
        <button
          class="tb-btn tb-style"
          on:mousedown={keep}
          on:click={() => toggle('style')}
          disabled={styleFixed}
          aria-haspopup="menu"
          aria-expanded={() => menu() === 'style'}
          title="Paragraph style"
        >
          {styleLabel}
          <Icon d="M4 6.5l4 4 4-4" size={12} />
        </button>
        {when(
          () => menu() === 'style',
          () => (
            <div class="slash-menu tb-menu" role="group" aria-label="Paragraph style" on:mousedown={keep}>
              {styles().map((s) => (
                <button class={() => (s.type === block()?.type ? 'sel' : '')} on:click={() => setStyle(s.type)}>
                  {s.label}
                </button>
              ))}
            </div>
          ),
          'docToolbar.styleMenu',
        )}
      </div>
      <span class="tb-sep" />
      <div class="tb-group">
        {inline('bold', () => fmt().bold, 'Bold (⌘B)', () => <b>B</b>)}
        {inline('italic', () => fmt().italic, 'Italic (⌘I)', () => <i>I</i>)}
        {inline('underline', () => fmt().underline, 'Underline (⌘U)', () => <u>U</u>)}
        {inline('strikeThrough', () => fmt().strike, 'Strikethrough', () => <s>S</s>)}
        <button class={() => 'tb-btn' + (fmt().code ? ' on' : '')} title="Code" on:mousedown={keep} on:click={toggleCode}>
          <code>&lt;&gt;</code>
        </button>
        <button class={() => 'tb-btn' + (fmt().link ? ' on' : '')} title="Link (⌘K)" on:mousedown={keep} on:click={openLink}>
          <Icon d="M6.5 9.5a3 3 0 0 0 4.2.2l2-2a3 3 0 0 0-4.2-4.2l-1 1M9.5 6.5a3 3 0 0 0-4.2-.2l-2 2a3 3 0 0 0 4.2 4.2l1-1" />
        </button>
      </div>
      <span class="tb-sep" />
      <div class="tb-group">
        <button class="tb-btn" title="Text colour" on:mousedown={keep} on:click={() => toggle('color')} aria-expanded={() => menu() === 'color'}>
          <span class="tb-a">A</span>
          <Icon d="M4 6.5l4 4 4-4" size={12} />
        </button>
        {when(
          () => menu() === 'color',
          () => (
            <div class="slash-menu tb-menu tb-colors" role="group" aria-label="Text colour" on:mousedown={keep}>
              {COLORS.map((c) => (
                <button
                  title={c.name}
                  style={{ color: c.value === 'inherit' ? 'var(--text)' : c.value }}
                  on:click={() => {
                    exec('foreColor', c.value)
                    menu.set(null)
                  }}
                >
                  A
                </button>
              ))}
            </div>
          ),
          'docToolbar.colorMenu',
        )}
      </div>
      <span class="tb-sep" />
      <div class="tb-group">
        {ALIGN.map((a) => (
          <button
            class={() => {
              const b = block()
              return 'tb-btn' + (b && (b.align ?? undefined) === a.value ? ' on' : '')
            }}
            title={a.label}
            disabled={() => !ref()}
            on:mousedown={keep}
            on:click={() => setAlign(a.value)}
          >
            <Icon d={a.d} />
          </button>
        ))}
      </div>
      <span class="tb-sep" />
      <div class="tb-group">
        <button class="tb-btn tb-word" title="Insert a photo" on:mousedown={keep} on:click={() => fileInput?.click()}>
          <Icon d="M2.5 3.5h11v9h-11zM2.5 10.5l3.2-3 2.6 2.4 2-1.8 3.2 2.4M10.5 6.2h.01" />
          Photo
        </button>
        <input
          ref={(el: HTMLInputElement) => {
            fileInput = el
          }}
          type="file"
          accept="image/*"
          multiple
          hidden
          on:change={(e) => {
            addPhotos(e.currentTarget.files)
            e.currentTarget.value = ''
          }}
        />
        <button class="tb-btn tb-word" title="Insert a table" on:mousedown={keep} on:click={() => toggle('table')} aria-expanded={() => menu() === 'table'}>
          <Icon d="M2.5 3.5h11v9h-11zM2.5 7h11M2.5 10h11M7 3.5v9" />
          Table
        </button>
        <button class="tb-btn tb-word" title="Insert a divider (or type ---)" on:mousedown={keep} on:click={addRule}>
          <Icon d="M2.5 8h11" />
          Divider
        </button>
        <button
          class="tb-btn tb-word"
          title={() => (hasCalendar() ? 'This page has its calendar; dated items show on it' : 'Insert a calendar (or type /calendar)')}
          on:mousedown={keep}
          on:click={addCalendar}
          disabled={hasCalendar}
        >
          <Icon d="M2.5 3.5h11v10h-11zM2.5 7h11M5.5 2v3M10.5 2v3" />
          Calendar
        </button>
        {when(
          () => menu() === 'table',
          () => (
            <div class="slash-menu tb-menu tb-grid-menu" on:mousedown={keep}>
              <div class="tb-grid" on:mouseleave={() => grid.set({ r: 3, c: 3 })}>
                {Array.from({ length: 36 }, (_, i) => {
                  const r = Math.floor(i / 6) + 1
                  const c = (i % 6) + 1
                  return (
                    <button
                      class={() => 'tb-cell' + (r <= grid().r && c <= grid().c ? ' lit' : '')}
                      aria-label={`${c} columns by ${r} rows`}
                      on:mouseenter={() => grid.set({ r, c })}
                      on:click={() => addTable(r, c)}
                    />
                  )
                })}
              </div>
              <div class="menu-label">{() => `${grid().c} × ${grid().r}`}</div>
            </div>
          ),
          'docToolbar.tableMenu',
        )}
      </div>
      {when(
        () => menu() === 'link',
        () => (
          <div class="tb-link">
            <input
              ref={(el: HTMLInputElement) => queueMicrotask(() => el.select())}
              prop:value={link().url}
              placeholder="Paste or type a link"
              spellcheck={false}
              on:input={(e) => link.set({ ...link(), url: e.currentTarget.value })}
              on:keydown={(e) => {
                if (isEnter(e)) {
                  e.preventDefault()
                  applyLink()
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  restoreRange(savedRange)
                  menu.set(null)
                }
              }}
            />
            <button class="apply" on:mousedown={keep} on:click={applyLink}>
              {() => (link().existing ? 'Update' : 'Link')}
            </button>
            {() =>
              link().existing ? (
                <button on:mousedown={keep} on:click={removeLink}>
                  Remove
                </button>
              ) : null
            }
          </div>
        ),
        'docToolbar.linkField',
      )}
    </div>
  )
}
