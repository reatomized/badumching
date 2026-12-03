import { atom, computed, peek, type Computed } from '@reatom/core'
import type { JSX } from '@reatom/jsx'
import { WEEKDAYS, goalMarkerOf, type Align, type Block, type BlockType, type RoutineDay } from '../lib/types'
import { dataAtom, focusAtom, newBlock, notify, sameLoc, selectedAtom, store, TAG_COLORS, type Loc } from '../lib/store'
import { goalHue, goals as goalsOf, goalStats, isGoalsList, readout, type Goal } from '../lib/goals'
import { asOneBlock, parseClipboard, type Pasted } from '../lib/paste'
import { fileToDataUrl, imageFiles } from '../lib/images'
import { canHoldCalendar, holdsCalendar } from '../lib/months'
import { carryCount, repeatLabel, routineDays, WEEKDAY_KEYS } from '../lib/week'
import { formatMinutes, stripDuration } from '../lib/capacity'
import { isBlankHtml, looksLikeUrl, normalizeUrl, plainText, textLength } from '../lib/text'
import { caretAtEnd, caretAtStart, caretOnEdgeLine, moveCaretVertically, placeCaret, splitAtCaret } from '../lib/caret'
import { isEnter } from '../lib/keys'
import { all, follow, listen, type Source } from './dom'
import { each, keyed, when } from './each'
import { DRAG_TYPE, dragGrab } from './drop'
import { GoalAdd, GoalBody } from './GoalBody'
import { TableBlock } from './TableBlock'
import { CalendarBlock } from './CalendarBlock'

const read = <T,>(source: Source<T>): T => (source as () => T)()

/**
 * On a social page a post is one piece of writing, in a lane or on a day, so a paste of several
 * paragraphs stays one block with line breaks; everywhere else the lines become items, the way a
 * brain dump wants. A day on a page's calendar is not a social page.
 */
const onSocialPage = (loc?: Loc): boolean => {
  if (loc?.kind !== 'list' && loc?.kind !== 'schedule') return false
  return peek(dataAtom).lists.find((l) => l.id === loc.listId)?.kind === 'social'
}

/** A calendar block is offered on a page that reads as a document, until the page has one. */
const calendarOffered = (loc?: Loc): boolean => {
  if (loc?.kind !== 'list') return false
  const list = dataAtom().lists.find((l) => l.id === loc.listId)
  return !!list && canHoldCalendar(list) && !holdsCalendar(list.items)
}

const LIST_TYPES: BlockType[] = ['todo', 'bullet', 'number']
const isListType = (t: BlockType) => LIST_TYPES.includes(t)

/** A block ready for the store, from a parsed paste. */
export function toBlock(p: Pasted): Block {
  const b = newBlock(p.type, p.text)
  if (p.type === 'todo') b.done = !!p.done
  if (p.src) b.src = p.src
  if (p.rows) b.rows = p.rows
  if (p.header) b.header = true
  if (p.children?.length) b.children = p.children.map(toBlock)
  return b
}

/** Pictures still being prepared, by block id: the block is on the page already, with a shimmer where the picture will land. */
export const pendingImagesAtom = atom<ReadonlySet<string>>(new Set<string>(), 'pendingImages')

/** Prepare a picture for the block `id`; it lands in the block when ready, wherever the block is by then. */
export function startImage(file: File, id: string) {
  pendingImagesAtom.set((s) => new Set(s).add(id))
  void fileToDataUrl(file)
    .then((src) => store.setImage(id, src))
    .catch(() => undefined)
    .finally(() =>
      pendingImagesAtom.set((s) => {
        const next = new Set(s)
        next.delete(id)
        return next
      }),
    )
}

/** Image blocks for pictures pasted as files: they go in at once, and fill in as each is prepared. */
export function imageBlocks(files: File[]): Block[] {
  return files.map((f) => {
    const b = newBlock('image')
    startImage(f, b.id)
    return b
  })
}

/** What a new line after this one should be: lists continue, everything else goes back to text. */
const nextTypeAfter = (type: BlockType): BlockType =>
  type === 'h1' || type === 'h2' || type === 'image' || type === 'table' || type === 'rule' || type === 'calendar' ? 'text' : type

/** "---" on a line of its own (any number of dashes, nothing else) turns the line into a divider. */
const RULE_TYPED = /^-{3,}$/
/** Kinds that hold something other than a line of text; typing "---" into one is left alone. */
const KEEPS_SHAPE = (type: BlockType) => type === 'image' || type === 'table' || type === 'goal' || type === 'rule' || type === 'calendar'
/** Kinds with no line of text to join to or from: a line above or below them stays its own. */
const NO_TEXT = (type: BlockType) => type === 'table' || type === 'calendar' || type === 'rule'
/** Kinds a line becomes from the slash menu by replacing it outright, since they carry no text. */
type Shape = 'rule' | 'calendar'

/** ⌘⌥0/1/2 for text and headings, ⌘⇧7/8/9 for numbered, bulleted and to-do lists (as in Docs). */
function shortcutType(e: KeyboardEvent): BlockType | null {
  if (!(e.metaKey || e.ctrlKey)) return null
  if (e.altKey && !e.shiftKey) {
    if (e.code === 'Digit0') return 'text'
    if (e.code === 'Digit1') return 'h1'
    if (e.code === 'Digit2') return 'h2'
  }
  if (e.shiftKey && !e.altKey) {
    if (e.code === 'Digit7') return 'number'
    if (e.code === 'Digit8') return 'bullet'
    if (e.code === 'Digit9') return 'todo'
  }
  return null
}

/** ⌘⇧L / ⌘⇧E / ⌘⇧R set the alignment (as in Docs); null when the key is something else. */
function shortcutAlign(e: KeyboardEvent): { align: Align | undefined } | null {
  if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || e.altKey) return null
  if (e.code === 'KeyL') return { align: undefined }
  if (e.code === 'KeyE') return { align: 'center' }
  if (e.code === 'KeyR') return { align: 'right' }
  return null
}

/** Plain paragraphs pasted into a list item take the list's kind, as they would in a document. */
export function adoptType(pasted: Pasted[], host: BlockType): Pasted[] {
  if (!isListType(host)) return pasted
  return pasted.map((p) => (p.type === 'text' ? { ...p, type: host } : p))
}

export const TYPE_OPTIONS: { type: BlockType; label: string; keywords: string }[] = [
  { type: 'todo', label: 'To-do', keywords: 'todo task check' },
  { type: 'bullet', label: 'Bulleted list', keywords: 'bullet list ul' },
  { type: 'number', label: 'Numbered list', keywords: 'number numbered ordered list ol 1.' },
  { type: 'toggle', label: 'Toggle list', keywords: 'toggle collapse dropdown' },
  { type: 'h1', label: 'Heading 1', keywords: 'h1 heading title big' },
  { type: 'h2', label: 'Heading 2', keywords: 'h2 heading subtitle' },
  { type: 'text', label: 'Text', keywords: 'text plain paragraph' },
  { type: 'rule', label: 'Divider', keywords: 'divider rule hr line separator ---' },
]

/** Offered only on the goals page. */
const GOAL_OPTION = { type: 'goal' as BlockType, label: 'Goal', keywords: 'goal objective aim' }
/** Offered on a page that reads as a document, until it has one. */
const CALENDAR_OPTION = { type: 'calendar' as BlockType, label: 'Calendar', keywords: 'calendar month dates days schedule' }

/** "#query" just before the caret: the goal picker's filter, or null when there is none. */
function goalQueryIn(plain: string): string | null {
  const m = /(^|\s)#([^\s#]*)$/.exec(plain)
  // A lone "#" at the start is the heading shortcut, not a goal.
  if (!m || (m.index === 0 && m[2] === '')) return null
  return m[2].toLowerCase()
}

// Typed at the start of a block, followed by a space.
const MD_SHORTCUTS: [RegExp, BlockType][] = [
  [/^##$/, 'h2'],
  [/^#$/, 'h1'],
  [/^[-*]$/, 'bullet'],
  [/^1[.)]$/, 'number'],
  [/^\[ ?\]$/, 'todo'],
  [/^>$/, 'toggle'],
]

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const escAttr = (s: string) => esc(s).replace(/"/g, '&quot;')

/** Follow a link inside a block: any plain click opens it in a new tab; ⌥-click just places the caret. */
function openLinkOnClick(e: MouseEvent) {
  const host = e.currentTarget as HTMLElement
  const anchor = (e.target as HTMLElement).closest('a')
  if (!anchor || !host.contains(anchor) || e.altKey) return
  // A drag that ended on the link was a selection, not a click to follow.
  const sel = window.getSelection()
  if (sel && !sel.isCollapsed) return
  const href = anchor.getAttribute('href') ?? ''
  if (!/^(https?:|mailto:)/i.test(href)) return
  e.preventDefault()
  window.open(href, '_blank', 'noopener')
}

function parseQuickAdd(raw: string, fallback: BlockType): { type: BlockType; text: string } {
  if (RULE_TYPED.test(raw)) return { type: 'rule', text: '' }
  if (raw.startsWith('## ')) return { type: 'h2', text: raw.slice(3) }
  if (raw.startsWith('# ')) return { type: 'h1', text: raw.slice(2) }
  if (raw.startsWith('- ') || raw.startsWith('* ')) return { type: 'bullet', text: raw.slice(2) }
  if (/^1[.)] /.test(raw)) return { type: 'number', text: raw.slice(3) }
  if (raw.startsWith('> ')) return { type: 'toggle', text: raw.slice(2) }
  if (raw.startsWith('[] ') || raw.startsWith('[ ] ')) {
    return { type: 'todo', text: raw.slice(raw.indexOf(']') + 2) }
  }
  return { type: fallback, text: raw }
}

interface AddBlockProps {
  loc: Loc
  parentId?: string
  /** Block type created for plain text (markdown prefixes still win). */
  defaultType?: BlockType
  placeholder?: string
  /** Extra properties every block added here starts with (a social post's stage, say). */
  extra?: Partial<Block>
}

export function AddBlock({ loc, parentId, defaultType = 'todo', placeholder = '+ Add', extra }: AddBlockProps) {
  const text = atom('', 'addBlock.text')
  return (
    <input
      class="add-input"
      placeholder={placeholder}
      prop:value={text}
      on:input={(e) => {
        const v = e.currentTarget.value
        // Three dashes on their own: a divider goes in at once, and the field waits for the next item.
        if (RULE_TYPED.test(v.trim())) {
          store.addBlock(loc, '', 'rule', parentId)
          text.set('')
          e.currentTarget.value = ''
          return
        }
        text.set(v)
      }}
      on:keydown={(e) => {
        const value = text()
        if (isEnter(e) && value.trim()) {
          const parsed = parseQuickAdd(value.trim(), defaultType)
          // "Write the docs 2h" → a to-do that will take two hours.
          const timed = parsed.type === 'todo' ? stripDuration(parsed.text) : { text: parsed.text }
          store.addBlock(
            loc,
            esc(timed.text),
            parsed.type,
            parentId,
            timed.minutes || extra ? { ...extra, ...(timed.minutes ? { minutes: timed.minutes } : {}) } : undefined,
          )
          text.set('')
          e.currentTarget.value = ''
        }
        if (e.key === 'ArrowUp' && e.currentTarget.selectionStart === 0) {
          if (moveCaretVertically(e.currentTarget, 'up')) e.preventDefault()
        }
      }}
      on:paste={(e) => {
        const input = e.currentTarget
        const data = e.clipboardData
        if (!data) return
        const files = imageFiles(data)
        if (files.length) {
          e.preventDefault()
          store.insertBlocks(loc, undefined, imageBlocks(files), parentId, false)
          return
        }
        const value = text()
        // On a social page several paragraphs are one post, kept together with line breaks.
        if (onSocialPage(loc)) {
          const one = asOneBlock(data)
          if (one && one.includes('<br>')) {
            e.preventDefault()
            store.addBlock(loc, (value.trim() ? esc(value.trim()) + '<br>' : '') + one, defaultType, parentId, extra)
            text.set('')
            input.value = ''
            return
          }
        }
        // Several lines, a formatted line, a picture or a table become items straight away; one plain
        // line is typed into the field as usual.
        const pasted = parseClipboard(data)
        const [first] = pasted
        if (!first) return
        const plainLine =
          pasted.length === 1 && !first.children?.length && first.type !== 'image' && first.type !== 'table' && !/<[a-z]/i.test(first.text)
        if (plainLine) return
        e.preventDefault()
        const blocks = adoptType(pasted, defaultType).map(toBlock)
        if (value.trim()) blocks.unshift(newBlock(defaultType, esc(value.trim())))
        store.insertBlocks(loc, undefined, blocks, parentId, false)
        text.set('')
        input.value = ''
      }}
    />
  )
}

/** The time a calendar import writes ahead of a meeting's title, with the space after it. */
const TIME_PREFIX = /^<b>[^<]*<\/b>\s*/

/**
 * The line under a page's last block, where a document keeps going: whatever is typed or pasted
 * into it becomes real blocks, and the caret carries on in them.
 */
export function AddLine({ loc, parentId, placeholder = '' }: { loc: Loc; parentId?: string; placeholder?: Source<string> | string }) {
  let el: HTMLElement
  const handOff = (blocks: Block[]) => {
    el.innerHTML = ''
    store.insertBlocks(loc, undefined, blocks, parentId)
  }
  const ph = typeof placeholder === 'string' ? () => placeholder : placeholder
  return (
    <div
      ref={(node: HTMLElement) => {
        el = node
      }}
      class={() => 'add-line' + (read(ph) ? ' first' : '')}
      contenteditable="true"
      data-placeholder={ph}
      on:input={(e) => {
        if ((e as InputEvent).isComposing) return
        const html = el.innerHTML
        if (isBlankHtml(html)) {
          if (html) el.innerHTML = ''
          return
        }
        handOff([newBlock('text', html)])
      }}
      on:compositionend={() => {
        const html = el.innerHTML
        if (!isBlankHtml(html)) handOff([newBlock('text', html)])
      }}
      on:keydown={(e) => {
        if (isEnter(e) && !e.shiftKey) {
          e.preventDefault()
          handOff([newBlock('text')])
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
          if (moveCaretVertically(el, 'up')) e.preventDefault()
        }
      }}
      on:paste={(e) => {
        e.preventDefault()
        const data = e.clipboardData
        if (!data) return
        const files = imageFiles(data)
        if (files.length) return handOff(imageBlocks(files))
        const text = data.getData('text/plain')
        const url = looksLikeUrl(text) ? normalizeUrl(text) : null
        if (url) return handOff([newBlock('text', `<a href="${escAttr(url)}">${esc(text.trim())}</a>`)])
        const pasted = parseClipboard(data)
        if (pasted.length) handOff(pasted.map(toBlock))
      }}
    />
  )
}

/** Lengths the handle menu offers for a to-do; picking the current one clears it. */
const TAKES = [15, 30, 60, 120, 240]

/** The week's days as short chips for the handle menu; the weekend is one. */
const DAY_CHIPS: { day: RoutineDay; label: string }[] = [
  ...WEEKDAYS.map((w) => ({ day: w.key as RoutineDay, label: w.label.slice(0, 3) })),
  { day: 'weekend', label: 'Wknd' },
]

type FoldName = 'goal' | 'move' | 'duration' | 'repeat'

/** A row of the handle menu that unfolds its options in place, so the menu stays short until one is wanted. */
function Fold({
  label,
  current,
  name,
  fold,
  children,
}: {
  label: string
  /** What is set now, shown while folded. */
  current?: Source<string | undefined>
  name: FoldName
  fold: ReturnType<typeof atom<FoldName | null>>
  children: () => JSX.ElementChildren
}) {
  const open = () => fold() === name
  return (
    <>
      <button
        class={() => 'menu-fold' + (open() ? ' open' : '')}
        aria-expanded={open}
        on:click={() => fold.set(open() ? null : name)}
      >
        <span>{label}</span>
        {() => {
          const c = current && read(current)
          return c && !open() ? <span class="menu-current">{c}</span> : null
        }}
        <svg:svg class="menu-chevron" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <svg:path d="M3.5 2l3 3-3 3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
        </svg:svg>
      </button>
      {when(open, () => <div class="menu-fold-body">{children()}</div>, `fold.${name}`)}
    </>
  )
}

/**
 * Where a block can be sent from the handle menu: the week (its Notes section, the parking spot
 * for anything not yet on a day) and every page that holds items, except where the block already is.
 */
function destinations(from: Loc): { label: string; loc: Loc }[] {
  const out: { label: string; loc: Loc }[] = []
  const notes: Loc = { kind: 'day', day: 'notes' }
  if (!sameLoc(from, notes)) out.push({ label: 'This Week', loc: notes })
  for (const l of dataAtom().lists) {
    if (l.kind === 'journal' || l.kind === 'gantt' || l.kind === 'social') continue
    if ('listId' in from && from.listId === l.id) continue
    const loc: Loc | null =
      l.kind === 'board'
        ? l.columns?.[0]
          ? { kind: 'column', listId: l.id, columnId: l.columns[0].id }
          : null
        : { kind: 'list', listId: l.id }
    if (loc) out.push({ label: l.name, loc })
  }
  return out
}

const CheckIcon = () => (
  <svg:svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
    <svg:path d="M1.5 5.5L4 8l4.5-6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
  </svg:svg>
)

const CaretIcon = () => (
  <svg:svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
    <svg:path d="M4.2 2.2 9.3 6l-5.1 3.8z" />
  </svg:svg>
)

export interface BlockItemProps {
  block: Computed<Block>
  siblings: Source<Block[]>
  loc?: Loc // absent → read-only (archive)
  parentId?: string
  /** A document, not a checklist: new lines are paragraphs, and the page ends in a line to keep writing on. */
  doc?: boolean
  /** Extra content rendered inside the block, under the text row (e.g. board card fields). */
  footer?: () => JSX.ElementChildren
  /** Leave nested blocks out of this rendering; something else (an idea's modal) shows them. */
  hideChildren?: boolean
  /** Pick the block up from anywhere on its row except the text, not only the handle. */
  grabAnywhere?: boolean
  /** Extra classes on the row, for a host that styles blocks by their state (a social post's stage). */
  className?: Source<string | undefined> | string
}

/** Rows for a list of blocks, keyed by id. */
export const blockRows = (blocks: Source<Block[]>, props: Omit<BlockItemProps, 'block' | 'siblings'>, name = 'blocks') =>
  each(blocks, (block) => <BlockItem {...props} block={block} siblings={blocks} />, name)

export function BlockItem(props: BlockItemProps) {
  const { block, siblings, loc, parentId, footer, hideChildren, grabAnywhere, className, doc = false } = props
  const id = peek(block).id
  const name = `block#${id}`
  const draggable = atom(false, `${name}.draggable`)
  const menuQuery = atom<string | null>(null, `${name}.menuQuery`)
  const menuIndex = atom(0, `${name}.menuIndex`)
  const typeMenu = atom(false, `${name}.typeMenu`)
  const fold = atom<FoldName | null>(null, `${name}.fold`)
  const goalQuery = atom<string | null>(null, `${name}.goalQuery`)
  const goalIndex = atom(0, `${name}.goalIndex`)
  let editorEl: HTMLElement | undefined

  const readOnly = !loc
  const goalMarker = computed(() => goalMarkerOf(dataAtom().settings.goalMarker), `${name}.goalMarker`)
  const onGoalsPage = computed(() => loc?.kind === 'list' && isGoalsList(dataAtom(), loc.listId), `${name}.onGoalsPage`)
  const allGoals = computed(() => goalsOf(dataAtom()), `${name}.goals`)
  // An imported meeting keeps its time in the text as a leading <b>. With times hidden the editor shows the
  // title alone, because a hidden element inside contentEditable throws the browser's editing commands off
  // (a link applied beside one came out empty), and the time goes back on ahead of whatever is saved.
  const hiddenTime = computed(() => {
    const b = block()
    return dataAtom().settings.hideMeetingTimes && b.eventId ? (TIME_PREFIX.exec(b.text)?.[0] ?? '') : ''
  }, `${name}.hiddenTime`)
  const shownText = computed(() => {
    const hidden = hiddenTime()
    return hidden ? block().text.slice(hidden.length) : block().text
  }, `${name}.shownText`)
  const withTime = (html: string) => peek(hiddenTime) + html
  const routine = computed(() => {
    const rid = block().routineId
    return rid ? dataAtom().routines.find((r) => r.id === rid) : undefined
  }, `${name}.routine`)
  const goal = computed(() => {
    const gid = block().goalId
    // A goal's own items sit right under it, so they don't repeat its name.
    return gid && parentId !== gid ? allGoals().find((g) => g.id === gid) : undefined
  }, `${name}.goal`)
  const typeOptions = computed(
    () => [...TYPE_OPTIONS, ...(onGoalsPage() ? [GOAL_OPTION] : []), ...(calendarOffered(loc) ? [CALENDAR_OPTION] : [])],
    `${name}.typeOptions`,
  )
  /** Anything but a goal can point at one, once there are goals to point at. */
  const canLink = computed(() => !readOnly && allGoals().length > 0 && block().type !== 'goal', `${name}.canLink`)
  const isSelected = computed(() => selectedAtom().some((r) => r.id === id), `${name}.isSelected`)
  const many = computed(() => isSelected() && selectedAtom().length > 1, `${name}.many`)
  // Only a day's own top-level to-dos can repeat; events and Notes items can't.
  const canRepeat = computed(() => {
    const b = block()
    return !readOnly && loc.kind === 'day' && loc.day !== 'notes' && b.type === 'todo' && !parentId && !b.eventId
  }, `${name}.canRepeat`)
  const menuOptions = computed(() => {
    const q = menuQuery()
    return q === null ? [] : typeOptions().filter((o) => o.label.toLowerCase().includes(q) || o.keywords.includes(q))
  }, `${name}.menuOptions`)
  const goalOptions = computed(() => {
    const q = goalQuery()
    return q === null ? [] : allGoals().filter((g) => g.name.toLowerCase().includes(q))
  }, `${name}.goalOptions`)

  const closeMenu = () => {
    typeMenu.set(false)
    // The menu opens folded each time.
    fold.set(null)
  }

  /** Point this item at a goal (or at none). From the picker under the text, the "#query" typed for it goes. */
  const linkGoal = (g: Goal | null, typed = false) => {
    if (!loc || !editorEl) return
    const el = editorEl
    const patch: Partial<Block> = { goalId: g?.id }
    let caret: number | null = null
    if (typed) {
      // The "#query" sits just before the caret; it goes, and the caret stays where it was.
      const { before, after } = splitAtCaret(el)
      // The space before it goes too, unless it is the only thing keeping two words apart.
      const bare = before.replace(/#[^\s#<&]*$/, '')
      const head = isBlankHtml(after) || /^(?:\s|&nbsp;|<)/.test(after) ? bare.replace(/(?:&nbsp;|\s)+$/, '') : bare
      el.innerHTML = head + after
      patch.text = withTime(el.innerHTML)
      caret = textLength(head)
    }
    store.updateBlock(loc, id, patch, parentId)
    goalQuery.set(null)
    closeMenu()
    if (caret !== null) placeCaret(el, caret)
  }

  /**
   * This line becomes a divider or a calendar (its text, "---" or "/divider", goes), and the caret
   * moves on to a fresh line under it. Anything nested under the line follows the new block rather
   * than vanishing inside it.
   */
  const becomeShape = (type: Shape) => {
    if (!loc || !editorEl) return
    editorEl.innerHTML = ''
    menuQuery.set(null)
    goalQuery.set(null)
    const next = newBlock('text')
    const patch: Partial<Block> = { type, text: '', done: undefined, minutes: undefined, children: undefined }
    store.spliceAfter(loc, id, patch, [...(peek(block).children ?? []), next], parentId, { id: next.id, at: 0 })
  }

  // From the slash menu: the block is new, so drop the "/query" text.
  const applyType = (type: BlockType) => {
    if (!loc || !editorEl) return
    if (type === 'rule' || type === 'calendar') {
      becomeShape(type)
      return
    }
    editorEl.innerHTML = ''
    store.updateBlock(loc, id, { text: '' }, parentId)
    store.convertBlock(loc, id, type, parentId)
    menuQuery.set(null)
    // The row is rebuilt for its new kind: the caret goes to its fresh editor.
    focusAtom.set({ id, at: null })
  }

  // From the handle's Move to menu: this block, or the whole selection it is part of.
  const moveTo = (to: Loc, label: string) => {
    if (!loc) return
    const refs = many() ? selectedAtom() : [{ id, loc, parentId }]
    store.moveMany(refs, to)
    store.clearSelection()
    closeMenu()
    notify(refs.length === 1 ? `Moved to ${label}` : `Moved ${refs.length} items to ${label}`)
  }

  // From the handle's Turn into menu: keep text; apply to the whole selection.
  const turnInto = (type: BlockType) => {
    if (!loc) return
    if (many()) {
      store.convertMany(selectedAtom(), type)
      store.clearSelection()
    } else {
      store.convertBlock(loc, id, type, parentId)
    }
    closeMenu()
  }

  const onInput = () => {
    if (!loc || !editorEl) return
    const el = editorEl
    const plain = el.textContent ?? ''
    if (RULE_TYPED.test(plain.trim()) && !KEEPS_SHAPE(peek(block).type)) {
      becomeShape('rule')
      return
    }
    if (plain.startsWith('/')) {
      menuQuery.set(plain.slice(1).trim().toLowerCase())
      menuIndex.set(0)
    } else if (menuQuery() !== null) {
      menuQuery.set(null)
    }
    // A "#query" is typed, so it sits before a caret; a format command's input event arrives with the
    // text still selected, and there is nothing to look for.
    const collapsed = window.getSelection()?.isCollapsed ?? true
    const q = canLink() && collapsed ? goalQueryIn(plainText(splitAtCaret(el).before)) : null
    if (q !== null) {
      if (q !== goalQuery()) goalIndex.set(0)
      goalQuery.set(q)
    } else if (goalQuery() !== null) {
      goalQuery.set(null)
    }
    store.updateBlock(loc, id, { text: withTime(el.innerHTML) }, parentId)
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (!loc || !editorEl) return
    const el = editorEl
    const b = peek(block)
    const sibs = peek(() => read(siblings))
    const plain = el.textContent ?? ''

    const goals = goalOptions()
    if (goalQuery() !== null && goals.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        goalIndex.set((i) => (i + 1) % goals.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        goalIndex.set((i) => (i - 1 + goals.length) % goals.length)
        return
      }
      if (isEnter(e) || e.key === 'Tab') {
        e.preventDefault()
        linkGoal(goals[goalIndex()] ?? goals[0], true)
        return
      }
      if (e.key === 'Escape') {
        goalQuery.set(null)
        return
      }
    }

    const options = menuOptions()
    if (menuQuery() !== null && options.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        menuIndex.set((i) => (i + 1) % options.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        menuIndex.set((i) => (i - 1 + options.length) % options.length)
        return
      }
      if (isEnter(e) || e.key === 'Tab') {
        e.preventDefault()
        applyType(options[menuIndex()].type)
        return
      }
      if (e.key === 'Escape') {
        menuQuery.set(null)
        return
      }
    }

    if (e.key === ' ') {
      const hit = MD_SHORTCUTS.find(([re]) => re.test(plain))
      if (hit) {
        e.preventDefault()
        applyType(hit[1])
        return
      }
    }

    // ⌥↑ / ⌥↓ (Alt on Windows) moves the block a place up or down among its siblings.
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      store.shiftBlock(loc, id, e.key === 'ArrowUp' ? -1 : 1, parentId)
      focusAtom.set({ id, at: null })
      return
    }

    // Plain ↑ / ↓ on the first or last line step into the line above or below.
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
      if (moveCaretVertically(el, e.key === 'ArrowUp' ? 'up' : 'down')) e.preventDefault()
      return
    }

    // ⇧↓ / ⇧↑ past the edge of the line: text can't be selected across lines, so the lines are.
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const down = e.key === 'ArrowDown'
      if (!caretOnEdgeLine(el, down ? 'bottom' : 'top')) return
      e.preventDefault()
      // The selection bar listens for the same keys once nothing is focused; this press is spent.
      e.stopPropagation()
      const i = sibs.findIndex((s) => s.id === id)
      const neighbour = sibs[i + (down ? 1 : -1)]
      const me = { id, loc, parentId }
      store.setSelection(neighbour ? [me, { id: neighbour.id, loc, parentId }] : [me])
      el.blur()
      window.getSelection()?.removeAllRanges()
      return
    }

    const shortcut = shortcutType(e)
    if (shortcut) {
      e.preventDefault()
      store.convertBlock(loc, id, shortcut === b.type ? 'text' : shortcut, parentId)
      focusAtom.set({ id, at: null })
      return
    }
    const aligned = shortcutAlign(e)
    if (aligned) {
      e.preventDefault()
      store.updateBlock(loc, id, { align: aligned.align }, parentId)
      return
    }

    if (e.key === 'Tab') {
      e.preventDefault()
      if (e.shiftKey) {
        if (parentId) {
          store.outdentBlock(loc, id, parentId)
          focusAtom.set({ id, at: null })
        }
      } else if (sibs.findIndex((s) => s.id === id) > 0) {
        store.indentBlock(loc, id, parentId)
        focusAtom.set({ id, at: null })
      }
      return
    }

    const index = sibs.findIndex((s) => s.id === id)

    // ⌘↩ / Ctrl+Enter is left for the page (a social page opens the idea with it).
    if (isEnter(e) && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
      e.preventDefault()
      // In a document, Enter on an empty list item steps out of the list: up a level, then to text.
      if (doc && plain === '' && isListType(b.type)) {
        if (parentId) {
          store.outdentBlock(loc, id, parentId)
        } else {
          store.convertBlock(loc, id, 'text', parentId)
        }
        focusAtom.set({ id, at: null })
        return
      }
      const nextType = nextTypeAfter(b.type)
      if (plain !== '' && caretAtStart(el)) {
        // At the very start: a new empty line opens above, and this one stays put with the caret.
        store.insertBlocks(loc, index, [newBlock(nextType)], parentId, false)
        return
      }
      const { before, after } = splitAtCaret(el, true)
      if (isBlankHtml(after)) {
        store.insertAfter(loc, id, nextType, parentId)
        return
      }
      // Mid-line: the text after the caret goes down to a new line of the same kind (a caption's to text).
      const tail = newBlock(b.type === 'image' ? 'text' : b.type, after)
      el.innerHTML = before
      store.spliceAfter(loc, id, { text: withTime(before) }, [tail], parentId, { id: tail.id, at: 0 })
      return
    }

    if (e.key === 'Backspace' && !e.metaKey && !e.altKey && !e.ctrlKey) {
      if (plain === '') {
        // Empty: the line goes, and the caret lands at the end of the one above.
        const prev = sibs[index - 1]
        if (!prev && !parentId) {
          // The first line of a page is not deleted, only turned back into text.
          if (b.type !== 'text' && b.type !== 'h1' && b.type !== 'h2') {
            e.preventDefault()
            store.convertBlock(loc, id, 'text', parentId)
            focusAtom.set({ id, at: null })
          }
          return
        }
        e.preventDefault()
        if (!prev && parentId) {
          store.outdentBlock(loc, id, parentId)
          focusAtom.set({ id, at: null })
          return
        }
        // Under a divider: the divider goes and this line stays, so the caret has somewhere to be.
        if (prev.type === 'rule') {
          store.deleteBlock(loc, prev.id, parentId)
          return
        }
        store.deleteBlock(loc, id, parentId)
        focusAtom.set({ id: prev.id, at: null })
        return
      }
      // At the start of a line under a divider, anywhere: the divider goes.
      if (sibs[index - 1]?.type === 'rule' && caretAtStart(el)) {
        e.preventDefault()
        store.deleteBlock(loc, sibs[index - 1].id, parentId)
        return
      }
      if (!doc || !caretAtStart(el)) return
      // At the start of a line in a document: a list item becomes text first, then text joins the line
      // above. Under a table or a calendar there is no line to join, so the caret stays where it is.
      e.preventDefault()
      if (b.type !== 'text') {
        store.convertBlock(loc, id, 'text', parentId)
        focusAtom.set({ id, at: 0 })
      } else if (index > 0) {
        if (!NO_TEXT(sibs[index - 1].type)) store.mergeBlocks(loc, id, parentId)
      } else if (parentId) {
        store.outdentBlock(loc, id, parentId)
        focusAtom.set({ id, at: 0 })
      }
      return
    }

    // Forward delete at the end of a line pulls the next line up onto it.
    if (e.key === 'Delete' && doc && !e.metaKey && !e.altKey && !e.ctrlKey && caretAtEnd(el)) {
      const next = sibs[index + 1]
      if (!next || next.children?.length) return
      e.preventDefault()
      if (next.type === 'rule') store.deleteBlock(loc, next.id, parentId)
      else if (!NO_TEXT(next.type) && next.type !== 'image') store.mergeBlocks(loc, next.id, parentId)
    }
  }

  /**
   * Paste: one flat block goes in at the caret, keeping the line as it is (an empty line takes the
   * pasted block's kind). Several blocks: the first joins this line at the caret, the rest follow as
   * lines of their own, and whatever sat after the caret ends up at the end of the last one.
   */
  const onPaste = (e: ClipboardEvent) => {
    if (!loc || !editorEl || !e.clipboardData) return
    e.preventDefault()
    const el = editorEl
    const b = peek(block)
    const data = e.clipboardData
    const files = imageFiles(data)
    if (files.length) {
      // Pictures land under this line; an empty line becomes the first of them.
      const empty = (el.textContent ?? '').trim() === '' && b.type === 'text'
      if (empty) {
        const [first, ...rest] = files
        startImage(first, id)
        store.spliceAfter(loc, id, { type: 'image', src: '' }, imageBlocks(rest), parentId)
      } else {
        store.spliceAfter(loc, id, {}, imageBlocks(files), parentId)
      }
      return
    }
    const text = data.getData('text/plain')
    const url = looksLikeUrl(text) ? normalizeUrl(text) : null
    if (url) {
      // A pasted URL links the selected text, or drops in as a link of its own.
      const sel = window.getSelection()
      if (sel && !sel.isCollapsed) document.execCommand('createLink', false, url)
      else document.execCommand('insertHTML', false, `<a href="${escAttr(url)}">${esc(text.trim())}</a>`)
      return
    }
    // On a social page several paragraphs are one post: they go in here, with line breaks, as one.
    if (onSocialPage(loc)) {
      const one = asOneBlock(data)
      if (one && one.includes('<br>')) {
        document.execCommand('insertHTML', false, one)
        return
      }
    }
    const pasted = adoptType(parseClipboard(data), b.type)
    if (!pasted.length) return
    const [first, ...rest] = pasted
    const empty = (el.textContent ?? '').trim() === ''

    if (pasted.length === 1 && !first.children?.length) {
      if (empty && first.type !== b.type) {
        el.innerHTML = first.text
        const { id: _id, ...patch } = toBlock(first)
        void _id
        store.spliceAfter(loc, id, patch, [], parentId)
      } else {
        document.execCommand('insertHTML', false, first.text)
      }
      return
    }

    const { before, after } = splitAtCaret(el, true)
    const tail = rest.map(toBlock)
    let focus: { id: string; at: number | null } | undefined
    if (!isBlankHtml(after)) {
      const last = tail[tail.length - 1]
      if (last) {
        focus = { id: last.id, at: textLength(last.text) }
        last.text += after
      } else {
        tail.push(newBlock(b.type, after))
        focus = { id: tail[0].id, at: 0 }
      }
    }
    const head = (isBlankHtml(before) ? '' : before) + first.text
    const patch: Partial<Block> = { text: withTime(head) }
    if (empty && first.type !== b.type) {
      patch.type = first.type
      patch.done = first.type === 'todo' ? !!first.done : undefined
      if (first.src) patch.src = first.src
      if (first.rows) patch.rows = first.rows
      if (first.header) patch.header = true
    }
    if (first.children?.length) patch.children = [...(b.children ?? []), ...first.children.map(toBlock)]
    el.innerHTML = head
    store.spliceAfter(loc, id, patch, tail, parentId, focus ?? (tail.length ? undefined : { id, at: null }))
  }

  const alignClass = () => (block().align ? ' align-' + block().align : '')

  /** The editable text. Uncontrolled: seeded, and re-synced from the document only while not being typed in. */
  const Editor = () => (
    <div
      ref={(el: HTMLElement) => {
        editorEl = el
        return all(
          follow(shownText, (html) => {
            if (document.activeElement !== el && el.innerHTML !== html) el.innerHTML = html
          }),
          follow(focusAtom, (focus) => {
            if (focus?.id !== id) return
            // A caret request follows a change made on the block's behalf (a merge, a paste), so the text
            // is brought up to date first even while the block is the one being typed in.
            queueMicrotask(() => {
              const html = peek(shownText)
              if (el.innerHTML !== html) el.innerHTML = html
              placeCaret(el, focus.at ?? 'end')
              if (peek(focusAtom) === focus) focusAtom.set(null)
              // A "/" typed on the page's trailing line arrives here as this block's text: open the menu for it.
              const plain = el.textContent ?? ''
              if (plain.startsWith('/')) {
                menuQuery.set(plain.slice(1).trim().toLowerCase())
                menuIndex.set(0)
              }
            })
          }),
        )
      }}
      class={() => {
        const b = block()
        return 'block-text ' + b.type + (b.type === 'image' ? ' caption' : '') + alignClass()
      }}
      css:goal={() => (block().type === 'goal' ? goalHue(block()) : undefined)}
      contenteditable={readOnly ? 'false' : 'true'}
      on:input={onInput}
      on:keydown={onKeyDown}
      on:blur={() => {
        menuQuery.set(null)
        goalQuery.set(null)
      }}
      on:click={openLinkOnClick}
      on:paste={onPaste}
    />
  )

  const selectFromRow = (e: MouseEvent) => {
    const ref = { id, loc: loc!, parentId }
    if (e.shiftKey) store.selectRange(ref)
    else store.toggleSelect(ref)
  }

  const typeMenuView = () => (
    <div class="slash-menu type-menu" on:mousedown={(e) => e.stopPropagation()}>
      {/* The days first: sending something to one is what the menu is opened for most. */}
      <div class="menu-row menu-days">
        {DAY_CHIPS.filter((c) => !(loc!.kind === 'day' && loc!.day === c.day)).map((c) => (
          <button on:click={() => moveTo({ kind: 'day', day: c.day }, c.label === 'Wknd' ? 'the weekend' : c.label)}>{c.label}</button>
        ))}
      </div>
      <div class="menu-label">{() => (many() ? `Turn ${selectedAtom().length} into` : 'Turn into')}</div>
      {() =>
        typeOptions()
          .filter((o) => o.type !== 'rule' && o.type !== 'calendar')
          .map((o) => (
            <button class={() => (o.type === block().type && !many() ? 'sel' : '')} on:click={() => turnInto(o.type)}>
              {o.label}
            </button>
          ))
      }
      {when(
        () => canLink() && !many(),
        () => (
          <Fold label="Goal…" current={() => goal()?.name} name="goal" fold={fold}>
            {() => (
              <>
                {() =>
                  allGoals().map((g) => (
                    <button
                      class={() => 'goal-row' + (block().goalId === g.id ? ' sel' : '')}
                      on:click={() => linkGoal(peek(block).goalId === g.id ? null : g)}
                    >
                      <span class="goal-swatch" style={{ background: g.hue }} aria-hidden="true" />
                      {g.name}
                    </button>
                  ))
                }
                {() => (block().goalId ? <button on:click={() => linkGoal(null)}>No goal</button> : null)}
              </>
            )}
          </Fold>
        ),
        `${name}.goalFold`,
      )}
      <Fold label="Move to…" name="move" fold={fold}>
        {() => <>{destinations(loc!).map((d) => <button on:click={() => moveTo(d.loc, d.label)}>{d.label}</button>)}</>}
      </Fold>
      {when(
        () => block().type === 'todo' && !many(),
        () => (
          <Fold
            label="Duration…"
            current={() => (block().minutes ? formatMinutes(block().minutes!) : undefined)}
            name="duration"
            fold={fold}
          >
            {() => (
              <div class="menu-row">
                {TAKES.map((m) => (
                  <button
                    class={() => (block().minutes === m ? 'sel' : '')}
                    on:click={() => {
                      store.updateBlock(loc!, id, { minutes: peek(block).minutes === m ? undefined : m }, parentId)
                      closeMenu()
                    }}
                  >
                    {formatMinutes(m)}
                  </button>
                ))}
              </div>
            )}
          </Fold>
        ),
        `${name}.durationFold`,
      )}
      {when(
        canRepeat,
        () => (
          <Fold label="Repeat…" current={() => (routine() ? repeatLabel(routine()!) : undefined)} name="repeat" fold={fold}>
            {() => (
              <>
                <button
                  class={() => (routine()?.repeat === 'weekdays' ? 'sel' : '')}
                  on:click={() => {
                    store.setRepeat(loc!, id, 'weekdays')
                    closeMenu()
                  }}
                >
                  Every weekday
                </button>
                <button
                  class={() => (routine()?.repeat === 'custom' ? 'sel' : '')}
                  on:click={() => {
                    const r = routine()
                    // Custom starts from what repeats already: the weekdays, or just this day.
                    if (r?.repeat !== 'custom') store.setRepeat(loc!, id, r ? [...WEEKDAY_KEYS] : [])
                  }}
                >
                  Custom
                </button>
                {() => {
                  const r = routine()
                  if (r?.repeat !== 'custom') return null
                  const customDays = routineDays(r)
                  return (
                    <div class="menu-row menu-days">
                      {DAY_CHIPS.map((c) => {
                        const on = customDays.includes(c.day)
                        const own = loc!.kind === 'day' && loc!.day === c.day
                        return (
                          <button
                            class={on ? 'sel' : ''}
                            disabled={own}
                            title={own ? 'This one' : undefined}
                            aria-pressed={on}
                            on:click={() => store.setRepeat(loc!, id, on ? customDays.filter((d) => d !== c.day) : [...customDays, c.day])}
                          >
                            {c.label}
                          </button>
                        )
                      })}
                    </div>
                  )
                }}
                {() =>
                  routine() ? (
                    <button
                      on:click={() => {
                        store.setRepeat(loc!, id, false)
                        closeMenu()
                      }}
                    >
                      Stop repeating
                    </button>
                  ) : null
                }
              </>
            )}
          </Fold>
        ),
        `${name}.repeatFold`,
      )}
      {when(
        () => block().type === 'goal',
        () => (
          <>
            <div class="menu-label">Colour</div>
            <div class="menu-row goal-colours">
              {TAG_COLORS.map((c, i) => (
                <button
                  class={() => (goalHue(block()) === c ? 'sel' : '')}
                  style={{ background: c }}
                  aria-label={`Colour ${i + 1}`}
                  on:click={() => {
                    store.updateBlock(loc!, id, { hue: i }, parentId)
                    closeMenu()
                  }}
                />
              ))}
            </div>
          </>
        ),
        `${name}.colours`,
      )}
    </div>
  )

  /** The row's body for its kind; rebuilt when the kind changes. */
  const body = (type: BlockType) => {
    const b = peek(block)
    if (type === 'table') return <TableBlock block={block} loc={loc} parentId={parentId} />
    if (type === 'calendar') return <CalendarBlock loc={loc} />
    if (type === 'rule') {
      return (
        <div
          class="rule-body"
          on:click={() => {
            // A click picks the divider up as a selection, so Backspace or Delete removes it.
            if (readOnly || !loc) return
            store.setSelection([{ id, loc, parentId }])
          }}
        >
          <hr class="rule" />
        </div>
      )
    }
    if (type === 'image') {
      return (
        <div class={() => 'image-body' + alignClass()}>
          {() => (!block().src && pendingImagesAtom().has(id) ? <div class="doc-image doc-image-pending" aria-hidden="true" /> : null)}
          {() =>
            block().src ? (
              <img
                class="doc-image"
                src={block().src}
                alt=""
                draggable={false}
                on:mousedown={(e) => {
                  // A click on the picture puts the caret in its caption.
                  if (e.shiftKey || e.metaKey || e.ctrlKey) return
                  e.preventDefault()
                  if (editorEl) placeCaret(editorEl, 'end')
                }}
              />
            ) : null
          }
          <Editor />
        </div>
      )
    }
    return (
      <div class={'block-body' + (b.type === 'goal' ? ' goal-head' : '')}>
        <Editor />
        {() => {
          const g = goal()
          const marker = goalMarker()
          if (!g || (marker !== 'tag' && marker !== 'plain')) return null
          return (
            <button
              class={'goal-tag' + (marker === 'plain' ? ' plain' : '')}
              css:goal={marker === 'tag' ? g.hue : undefined}
              title={`Goal: ${g.label}`}
              on:click={() => typeMenu.set(true)}
            >
              {g.name}
            </button>
          )
        }}
        {type === 'goal' ? <span class="goal-readout">{() => readout(goalStats(dataAtom().week, dataAtom().archive, id))}</span> : null}
      </div>
    )
  }

  /** The marker ahead of the text for the row's kind. */
  const marker = (type: BlockType) => {
    if (type === 'goal') {
      return (
        <>
          <button
            class={() => 'toggle-caret goal-caret' + (block().collapsed ? '' : ' open')}
            aria-label={() => (block().collapsed ? 'Expand' : 'Collapse')}
            on:click={() => loc && store.updateBlock(loc, id, { collapsed: !peek(block).collapsed }, parentId)}
          >
            <CaretIcon />
          </button>
          <span class="goal-dot" css:goal={() => goalHue(block())} aria-hidden="true" />
        </>
      )
    }
    if (type === 'todo') {
      return (
        <button
          class="check"
          disabled={readOnly}
          aria-label={() => (block().done ? 'Mark not done' : 'Mark done')}
          on:click={(e) => {
            if (e.shiftKey || e.metaKey || e.ctrlKey || !loc) return
            const done = !peek(block).done
            // Part of a selection: one checkbox speaks for all of them.
            if (many()) store.setDoneMany(selectedAtom(), done)
            else store.updateBlock(loc, id, { done }, parentId)
          }}
        >
          {() => (block().done ? <CheckIcon /> : null)}
        </button>
      )
    }
    if (type === 'bullet') return <span class="marker">•</span>
    if (type === 'number') return <span class="marker num" aria-hidden="true" />
    if (type === 'toggle') {
      return (
        <button
          class={() => 'toggle-caret' + (block().collapsed ? '' : ' open')}
          aria-label={() => (block().collapsed ? 'Expand' : 'Collapse')}
          on:click={() => loc && store.updateBlock(loc, id, { collapsed: !peek(block).collapsed }, parentId)}
        >
          <CaretIcon />
        </button>
      )
    }
    return null
  }

  const children = computed(() => block().children ?? [], `${name}.children`)
  const showChildren = computed(() => {
    if (hideChildren) return false
    const b = block()
    if (b.type === 'toggle' || b.type === 'goal') return !b.collapsed && (loc !== undefined || children().length > 0)
    return children().length > 0
  }, `${name}.showChildren`)

  return (
    <li
      class={() => {
        const b = block()
        const extra = typeof className === 'string' ? className : className ? read(className) : undefined
        return 'block type-' + b.type + (b.done ? ' done' : '') + (b.eventId ? ' event' : '') + (extra ? ' ' + extra : '')
      }}
      data-block-id={id}
      data-ref={loc ? JSON.stringify({ id, loc, parentId }) : undefined}
      // A selected row can be picked up anywhere, not only by its handle.
      draggable={() => draggable() || isSelected()}
      ref={() => {
        let stop: (() => void) | undefined
        const unfollow = follow(typeMenu, (open) => {
          stop?.()
          stop = open
            ? listen(document, 'mousedown', (e) => {
                if (!(e.target as HTMLElement).closest('.type-menu, .grip')) closeMenu()
              })
            : undefined
        })
        return () => {
          unfollow()
          stop?.()
        }
      }}
      on:dragstart={(e) => {
        if (!loc || !e.dataTransfer) return
        e.stopPropagation()
        // Dragging one of several selected blocks brings the whole selection along.
        const refs = many() ? selectedAtom() : undefined
        e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ loc, id, parentId, refs }))
        e.dataTransfer.effectAllowed = 'move'
        dragGrab.dx = e.clientX - e.currentTarget.getBoundingClientRect().left
        if (refs) {
          const badge = document.createElement('div')
          badge.className = 'drag-badge'
          badge.textContent = `${refs.length} items`
          document.body.appendChild(badge)
          e.dataTransfer.setDragImage(badge, 14, 14)
          setTimeout(() => badge.remove())
        }
      }}
      on:dragend={() => draggable.set(false)}
      on:mousedown={(e) => {
        if (!grabAnywhere || readOnly) return
        // The text keeps its caret and selection drags; everything else on the row lifts the block.
        if ((e.target as HTMLElement).closest('.block-text, button, input, [contenteditable="true"], .tag-pop')) return
        draggable.set(true)
      }}
      on:mouseup={() => grabAnywhere && draggable.set(false)}
    >
      <div
        class={() => 'block-row' + (isSelected() ? ' selected' : '')}
        on:mousedown={(e) => {
          if (readOnly || !(e.shiftKey || e.metaKey || e.ctrlKey)) return
          const target = e.target as HTMLElement
          // The handle has its own selection handling; a caret in this text keeps native ⇧-click.
          if (target.closest('.grip')) return
          if (target.closest('.block-text') && document.activeElement === editorEl) return
          e.preventDefault()
          selectFromRow(e)
        }}
      >
        {readOnly ? null : (
          <span
            class="grip"
            title="Click to turn into · drag to move or reorder · ⌥↑↓ to nudge · ⇧click to select"
            on:mousedown={() => draggable.set(true)}
            on:mouseup={() => draggable.set(false)}
            on:click={(e) => {
              e.stopPropagation()
              if (e.shiftKey || e.metaKey || e.ctrlKey) {
                selectFromRow(e)
                return
              }
              if (!isSelected() && selectedAtom().length) store.clearSelection()
              if (typeMenu()) closeMenu()
              else typeMenu.set(true)
            }}
          >
            ⋮⋮
          </span>
        )}
        {() => {
          const g = goal()
          if (!g || goalMarker() !== 'dot') return null
          return (
            <button
              class="goal-dot-mark"
              style={{ background: g.hue }}
              title={`Goal: ${g.name}`}
              aria-label={`Goal: ${g.name}`}
              on:click={() => typeMenu.set(true)}
            />
          )
        }}
        {keyed(() => block().type, (type) => (
          <>
            {marker(type)}
            {body(type)}
          </>
        ), `${name}.shape`)}
        {() => {
          const b = block()
          if (!b.carried) return null
          const weeks = carryCount(b)
          const title = weeks > 1 ? `Carried over ${weeks} weeks running` : 'Carried over from last week'
          return (
            <span class="carried" title={title} aria-label={title}>
              <span aria-hidden="true">↺</span>
              {weeks > 1 ? <span class="carried-n">{weeks}</span> : null}
            </span>
          )
        }}
        {() => {
          if (!block().routineId) return null
          const r = routine()
          const repeats = r ? `Repeats ${repeatLabel(r)}` : 'Repeats every weekday'
          return (
            <span class="repeat" title={repeats} aria-label={repeats}>
              <svg:svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <svg:path d="M13 8a5 5 0 0 1-8.6 3.5M3 8a5 5 0 0 1 8.6-3.5" />
                <svg:path d="M11.5 1.8v2.9h-2.9M4.5 14.2v-2.9h2.9" />
              </svg:svg>
            </span>
          )
        }}
        {readOnly ? null : (
          <button class="remove" aria-label="Delete" on:click={() => loc && store.deleteBlock(loc, id, parentId)}>
            ×
          </button>
        )}
        {readOnly ? null : when(typeMenu, typeMenuView, `${name}.typeMenu`)}
        {() => {
          const options = goalOptions()
          if (goalQuery() === null || !options.length) return null
          return (
            <div class="slash-menu goal-pick">
              {options.map((g, i) => (
                <button
                  class={() => 'goal-row' + (i === goalIndex() ? ' sel' : '')}
                  on:mousedown={(e) => {
                    e.preventDefault()
                    linkGoal(g, true)
                  }}
                >
                  <span class="goal-swatch" style={{ background: g.hue }} aria-hidden="true" />
                  {g.label}
                </button>
              ))}
              <div class="menu-hint-row">Enter links it · Esc keeps typing</div>
            </div>
          )
        }}
        {() => {
          const options = menuOptions()
          if (menuQuery() === null || !options.length) return null
          return (
            <div class="slash-menu">
              {options.map((o, i) => (
                <button
                  class={() => (i === menuIndex() ? 'sel' : '')}
                  on:mousedown={(e) => {
                    e.preventDefault()
                    applyType(o.type)
                  }}
                >
                  {o.label}
                </button>
              ))}
            </div>
          )
        }}
      </div>
      {footer ? footer() : null}
      {when(() => block().type === 'goal' && !!loc && !block().collapsed, () => <GoalBody block={block} />, `${name}.goalBody`)}
      {when(
        showChildren,
        () => {
          const type = peek(block).type
          return (
            <div class={type === 'toggle' ? 'toggle-children' : type === 'goal' ? 'nest-children goal-children' : 'nest-children'}>
              <ul class="todos">{blockRows(children, { loc, parentId: id, doc }, `${name}.children`)}</ul>
              {loc && type === 'goal' ? <GoalAdd block={block} loc={loc} /> : null}
              {loc && type === 'toggle' ? (
                doc ? (
                  <AddLine loc={loc} parentId={id} placeholder={() => (children().length ? '' : 'Empty toggle')} />
                ) : (
                  <AddBlock loc={loc} parentId={id} />
                )
              ) : null}
            </div>
          )
        },
        `${name}.nested`,
      )}
    </li>
  )
}
