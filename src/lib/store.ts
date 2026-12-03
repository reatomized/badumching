import { action, atom, withChangeHook, type Action } from '@reatom/core'
import type {
  AppData,
  Block,
  BlockType,
  CalendarConfig,
  CoverCredit,
  DayKey,
  CardFieldType,
  GanttTask,
  JournalEntry,
  Folder,
  GoalMarker,
  List,
  Look,
  Meeting,
  PageKind,
  Routine,
  RoutineDay,
  Theme,
  Week,
} from './types'
import { DAY_KEYS } from './types'
import { storage } from './storage'
import { earlyRollover, emptyWeek, orderDays, parseISODate, rolloverIfNeeded, stampRoutines, toISODate, trimRoutine, weekStart } from './week'
import { meetingMinutes } from './capacity'
import { textLength } from './text'
import { settleDone } from './order'
import { PLATFORMS_FIELD, STATUS_FIELD } from './social'

/** A button on a notice, e.g. reloading into a new version. */
export interface NoticeAction {
  label: string
  run: () => void
}

export type Loc =
  | { kind: 'day'; day: DayKey }
  | { kind: 'list'; listId: string }
  | { kind: 'entry'; listId: string; entryId: string }
  | { kind: 'template'; listId: string }
  | { kind: 'column'; listId: string; columnId: string }
  | { kind: 'schedule'; listId: string; date: string }

/** Where the caret should land: in which block, and after how many characters (null → the end). */
export interface Focus {
  id: string
  at: number | null
}

export type View =
  | { name: 'week' }
  | { name: 'list'; listId: string }
  | { name: 'archive'; weekId: string }
  /** The guide: how goals work, and what an agent can be asked for. Reached from Settings; closing returns to `from`. */
  | { name: 'guide'; from?: View }

/** A request, from a tool, to open the Settings drawer or one of its connection panels; the sidebar clears it once opened. */
export type PanelRequest = 'settings' | 'calendar' | 'sync' | 'voice'

/** Address of a block anywhere in the app, for multi-block operations. */
export interface BlockRef {
  id: string
  loc: Loc
  parentId?: string
}

const uid = () => crypto.randomUUID()

/** Default tag colors, assigned in order as tags are created. */
export const TAG_COLORS = [
  '#5b5bd6',
  '#12a594',
  '#30a46c',
  '#d97706',
  '#e5484d',
  '#e93d82',
  '#8b5cf6',
  '#3b82f6',
]

/** Task bar gradients (start → end); a task stores its index so its colors never change under it. */
export const TASK_HUES: [string, string][] = [
  ['#5b5bd6', '#8b5cf6'],
  ['#12a594', '#30a46c'],
  ['#d97706', '#e5484d'],
  ['#e93d82', '#8b5cf6'],
  ['#3b82f6', '#12a594'],
  ['#8b5cf6', '#e93d82'],
]

/** The least-used bar color among `tasks`, so a new row never matches its neighbour. */
export function nextHue(tasks: GanttTask[]): number {
  const counts = TASK_HUES.map(() => 0)
  for (const t of tasks) if (t.hue != null) counts[t.hue % TASK_HUES.length]++
  return counts.indexOf(Math.min(...counts))
}

export function newBlock(type: BlockType = 'todo', text = ''): Block {
  return { id: uid(), type, text, ...(type === 'todo' ? { done: false } : {}) }
}

/** A board's starter content: a few cards with estimates and one dependency, so a workback has something to plan. */
function seedBoard(): Partial<List> {
  const estimate = { id: uid(), name: 'Estimate', type: 'estimate' as CardFieldType }
  const depends = { id: uid(), name: 'Depends on', type: 'depends' as CardFieldType }
  const sketch = { ...newBlock('text', 'Sketch the idea'), fields: { [estimate.id]: '2' } }
  const refs = { ...newBlock('text', 'Collect references'), fields: { [estimate.id]: '1' } }
  const build = {
    ...newBlock('text', 'Build the prototype'),
    fields: { [estimate.id]: '5', [depends.id]: sketch.id },
  }
  return {
    columns: [
      { id: uid(), name: 'To do', blocks: [sketch, refs] },
      { id: uid(), name: 'In progress', blocks: [build] },
      { id: uid(), name: 'Done', blocks: [newBlock('text', 'Kick-off notes')] },
    ],
    cardFields: [
      { id: uid(), name: 'Assignee', type: 'person' as CardFieldType },
      { id: uid(), name: 'Due', type: 'date' as CardFieldType },
      estimate,
      depends,
      { id: uid(), name: 'Tags', type: 'tags' as CardFieldType },
      { id: uid(), name: 'Description', type: 'text' as CardFieldType },
    ],
    // A couple of reference tags to work from.
    tags: [
      { id: uid(), name: 'Home', color: '#30a46c' },
      { id: uid(), name: 'Work', color: '#5b5bd6' },
    ],
  }
}

/** Post properties on a social page, stored on the block like board card fields. */
export { PLATFORMS_FIELD, STATUS_FIELD }

/** A social page's starter content: three platforms with weekly targets, two ideas and one post today. */
function seedSocial(today: string): Partial<List> {
  const x = { id: uid(), name: 'X', color: '#3b82f6', target: 3 }
  const linkedin = { id: uid(), name: 'LinkedIn', color: '#12a594', target: 1 }
  const substack = { id: uid(), name: 'Substack', color: '#d97706', target: 1 }
  return {
    tags: [x, linkedin, substack],
    items: [
      { ...newBlock('bullet', 'Something you figured out this week'), fields: { [PLATFORMS_FIELD]: x.id } },
      { ...newBlock('bullet', 'A question people keep asking you'), fields: { [PLATFORMS_FIELD]: linkedin.id } },
    ],
    schedule: {
      [today]: [
        {
          ...newBlock('bullet', 'First post planned from here'),
          fields: { [PLATFORMS_FIELD]: x.id, [STATUS_FIELD]: 'scheduled' },
        },
      ],
    },
  }
}

/** A fresh page of the given kind, seeded with draft content to work off of, not a blank stare. */
export function newList(name: string, kind: PageKind = 'doc'): List {
  const today = new Date()
  const inDays = (n: number) => {
    const d = new Date(today)
    d.setDate(d.getDate() + n)
    return toISODate(d)
  }
  const extras: Partial<List> =
    kind === 'journal'
      ? {
          template: [newBlock('bullet'), newBlock('bullet'), newBlock('bullet')],
          entries: [
            {
              id: uid(),
              date: toISODate(today),
              blocks: [newBlock('bullet'), newBlock('bullet'), newBlock('bullet')],
            },
          ],
        }
      : kind === 'board'
        ? seedBoard()
        : kind === 'social'
          ? seedSocial(toISODate(today))
        : kind === 'gantt'
          ? {
              tasks: [
                { id: uid(), name: 'Research', start: inDays(0), end: inDays(6), hue: 0 },
                { id: uid(), name: 'Design', start: inDays(4), end: inDays(11), hue: 1 },
                { id: uid(), name: 'Build', start: inDays(10), end: inDays(24), hue: 2 },
                { id: uid(), name: 'Launch', start: inDays(24), end: inDays(27), hue: 3 },
              ],
            }
          : {}
  return { id: uid(), name, kind, items: [], ...extras }
}

export function defaultData(): AppData {
  return {
    version: 1,
    week: emptyWeek(weekStart()),
    archive: [],
    lists: [
      newList('Icebox', 'doc'),
      newList('Board', 'board'),
      newList('Gratitude Journal', 'journal'),
      newList('Gantt', 'gantt'),
    ],
    folders: [],
    routines: [],
    // The week opens under a night-sky badlands photo, cropped near its lower third.
    settings: { accent: '#5b979f', theme: 'system', cover: '/covers/week.jpg', coverPos: 73 },
  }
}

function getBlocks(data: AppData, loc: Loc): Block[] {
  if (loc.kind === 'day') return data.week.days[loc.day]
  const list = data.lists.find((l) => l.id === loc.listId)
  if (!list) return []
  if (loc.kind === 'entry') return list.entries?.find((e) => e.id === loc.entryId)?.blocks ?? []
  if (loc.kind === 'template') return list.template ?? []
  if (loc.kind === 'column') return list.columns?.find((c) => c.id === loc.columnId)?.blocks ?? []
  if (loc.kind === 'schedule') return list.schedule?.[loc.date] ?? []
  return list.items
}

function withBlocks(data: AppData, loc: Loc, blocks: Block[]): AppData {
  if (loc.kind === 'day') {
    return { ...data, week: { ...data.week, days: { ...data.week.days, [loc.day]: blocks } } }
  }
  return {
    ...data,
    lists: data.lists.map((l) => {
      if (l.id !== loc.listId) return l
      if (loc.kind === 'entry') {
        return {
          ...l,
          entries: (l.entries ?? []).map((e) => (e.id === loc.entryId ? { ...e, blocks } : e)),
        }
      }
      if (loc.kind === 'template') return { ...l, template: blocks }
      if (loc.kind === 'column') {
        return {
          ...l,
          columns: (l.columns ?? []).map((c) => (c.id === loc.columnId ? { ...c, blocks } : c)),
        }
      }
      if (loc.kind === 'schedule') {
        // Days keep no empty entries, so the schedule only lists days with posts.
        const schedule = { ...(l.schedule ?? {}) }
        if (blocks.length) schedule[loc.date] = blocks
        else delete schedule[loc.date]
        return { ...l, schedule }
      }
      return { ...l, items: blocks }
    }),
  }
}

/** Apply `fn` to a top-level container, or to a block's children at any depth. */
function inContainer(
  blocks: Block[],
  parentId: string | undefined,
  fn: (blocks: Block[]) => Block[],
): Block[] {
  if (!parentId) return fn(blocks)
  return blocks.map((b) => {
    if (b.id === parentId) return { ...b, children: fn(b.children ?? []) }
    if (b.children?.length) return { ...b, children: inContainer(b.children, parentId, fn) }
    return b
  })
}

/** The sibling list a block lives in: the container's top level, or a parent's children. */
function containerBlocks(data: AppData, loc: Loc, parentId?: string): Block[] {
  const top = getBlocks(data, loc)
  if (!parentId) return top
  const find = (blocks: Block[]): Block[] | null => {
    for (const b of blocks) {
      if (b.id === parentId) return b.children ?? []
      if (b.children?.length) {
        const hit = find(b.children)
        if (hit) return hit
      }
    }
    return null
  }
  return find(top) ?? []
}

/** Pages sitting in a folder that exists. */
const inFolder = (l: List, folders: Folder[]) => !!l.folderId && folders.some((f) => f.id === l.folderId)

/**
 * The sidebar's top-level rows, in order: page and folder ids from `order` that still exist, then
 * anything newer (pages first, then folders).
 */
export function sidebarOrder(data: Pick<AppData, 'lists' | 'folders' | 'order'>): string[] {
  const pages = data.lists.filter((l) => !inFolder(l, data.folders)).map((l) => l.id)
  const folders = data.folders.map((f) => f.id)
  const known = new Set([...pages, ...folders])
  const seen = new Set<string>()
  const out: string[] = []
  for (const id of data.order ?? []) {
    if (known.has(id) && !seen.has(id)) {
      seen.add(id)
      out.push(id)
    }
  }
  for (const id of [...pages, ...folders]) if (!seen.has(id)) out.push(id)
  return out
}

/** Ids from a container's top level down to the block, or null when it isn't there. */
function pathTo(blocks: Block[], id: string): string[] | null {
  for (const b of blocks) {
    if (b.id === id) return [b.id]
    const below = b.children?.length ? pathTo(b.children, id) : null
    if (below) return [b.id, ...below]
  }
  return null
}

/** The block with this id, at any depth of these blocks. */
function blockIn(blocks: Block[], id: string): Block | undefined {
  for (const b of blocks) {
    if (b.id === id) return b
    const below = b.children?.length ? blockIn(b.children, id) : undefined
    if (below) return below
  }
  return undefined
}

/**
 * A goal's own list is whatever sits nested under it, so a block that lands there serves the goal:
 * it gets the link unless it already points at one. The link is what keeps it under the goal on
 * the goals page once it is moved onto a day.
 */
function linkUnder(data: AppData, loc: Loc, parentId: string | undefined): (b: Block) => Block {
  const parent = parentId ? blockIn(getBlocks(data, loc), parentId) : undefined
  if (parent?.type !== 'goal') return (b) => b
  return (b) => (b.goalId ? b : { ...b, goalId: parent.id })
}

/** The blocks that sit beside a referenced one (itself included), in order. */
export const siblingsOf = (data: AppData, ref: BlockRef): Block[] => containerBlocks(data, ref.loc, ref.parentId)

/** Look a selected block up by reference. */
export function findBlock(data: AppData, ref: BlockRef): Block | undefined {
  return containerBlocks(data, ref.loc, ref.parentId).find((b) => b.id === ref.id)
}

/** Apply a per-container edit for every reference, one container at a time. */
function editRefs(
  data: AppData,
  refs: BlockRef[],
  fn: (blocks: Block[], ids: Set<string>) => Block[],
): AppData {
  const seen = new Set<string>()
  return refs.reduce((acc, ref) => {
    const key = JSON.stringify([ref.loc, ref.parentId ?? ''])
    if (seen.has(key)) return acc
    seen.add(key)
    const ids = new Set(
      refs.filter((r) => JSON.stringify([r.loc, r.parentId ?? '']) === key).map((r) => r.id),
    )
    return withBlocks(
      acc,
      ref.loc,
      inContainer(getBlocks(acc, ref.loc), ref.parentId, (blocks) => fn(blocks, ids)),
    )
  }, data)
}

/** Change one block's type in place, keeping text; a toggle's children move up a level. */
function convertIn(blocks: Block[], id: string, type: BlockType): Block[] {
  return blocks.flatMap((b) => {
    if (b.id !== id) return [b]
    const converted: Block = {
      ...b,
      type,
      done: type === 'todo' ? b.done ?? false : undefined,
      collapsed: undefined,
    }
    if (type !== 'toggle' && b.children?.length) {
      return [{ ...converted, children: undefined }, ...b.children]
    }
    return [converted]
  })
}

export function sameLoc(a: Loc, b: Loc): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'day') return a.day === (b as { day: DayKey }).day
  if (a.kind === 'entry') {
    const other = b as { listId: string; entryId: string }
    return a.listId === other.listId && a.entryId === other.entryId
  }
  if (a.kind === 'column') {
    const other = b as { listId: string; columnId: string }
    return a.listId === other.listId && a.columnId === other.columnId
  }
  if (a.kind === 'schedule') {
    const other = b as { listId: string; date: string }
    return a.listId === other.listId && a.date === other.date
  }
  return a.listId === (b as { listId: string }).listId
}

interface StoreMethods {
  /** `extra` seeds other fields on the new block, such as a time estimate. */
  addBlock(loc: Loc, text: string, type?: BlockType, parentId?: string, extra?: Partial<Block>): void
  insertAfter(loc: Loc, id: string, type: BlockType, parentId?: string): void
  /**
   * Put ready-made blocks into a container at `index` (or the end). Focus lands at the end of the
   * last one unless `focus` says otherwise; `false` leaves the caret where it is.
   */
  insertBlocks(loc: Loc, index: number | undefined, blocks: Block[], parentId?: string, focus?: Focus | false): void
  /** Change a block and put blocks right after it, as one undo step: a paste, or a line split in two. */
  spliceAfter(loc: Loc, id: string, patch: Partial<Block>, blocks: Block[], parentId?: string, focus?: Focus | false): void
  /** Join a block onto the end of the one above it; the caret lands where they meet. */
  mergeBlocks(loc: Loc, id: string, parentId?: string): void
  /** Change a block. Flipping `done` with "checked off rises" on also moves it (see src/order.ts). */
  updateBlock(loc: Loc, id: string, patch: Partial<Block>, parentId?: string): void
  /** Change a block's type, keeping its text. A toggle's children move up a level. */
  convertBlock(loc: Loc, id: string, type: BlockType, parentId?: string): void
  /** Convert several blocks (possibly across containers) at once. */
  convertMany(refs: BlockRef[], type: BlockType): void
  toggleSelect(ref: BlockRef): void
  /** ⇧-click: select everything between the last selected sibling and this one. */
  selectRange(ref: BlockRef): void
  /** Replace the selection outright (drag-to-select). */
  setSelection(refs: BlockRef[]): void
  clearSelection(): void
  /** Bulk actions on a selection. */
  setDoneMany(refs: BlockRef[], done: boolean): void
  deleteMany(refs: BlockRef[]): void
  /**
   * Move blocks (in their current order) into another container, at `index` or the end; with
   * `parentId`, inside that block's children instead. A block never lands inside itself.
   */
  /** `patch` changes each block as it lands (a social post's stage, say), in the same undo step as the move. */
  moveMany(refs: BlockRef[], to: Loc, index?: number, parentId?: string, patch?: (block: Block, ref: BlockRef) => Partial<Block>): void
  /** Sets the same field values on several blocks at once, wherever they sit. */
  setFieldsMany(refs: BlockRef[], fields: Record<string, string>): void
  /** Social pages: show one week or the month ahead. */
  setCalendarView(listId: string, view: 'week' | 'month'): void
  /** Nudge a block among its siblings by `delta` places (−1 up, +1 down). */
  shiftBlock(loc: Loc, id: string, delta: number, parentId?: string): void
  /** Delete a block; any children move up to its place. */
  deleteBlock(loc: Loc, id: string, parentId?: string): void
  /** Make a day's to-do repeat, every weekday or on the given days (its own day is always among them), or stop it (`false`). */
  setRepeat(loc: Loc, id: string, repeat: 'weekdays' | RoutineDay[] | false): void
  /** A new routine, with an instance on each of its days this week (every weekday unless `days` says otherwise); returns its id. */
  addRoutine(text: string, extra?: Partial<Pick<Routine, 'minutes' | 'goalId' | 'days'>>): string
  /**
   * Change a routine and every instance of it this week. `minutes`/`goalId` set to undefined clear them;
   * `days` reschedules it (empty or undefined → every weekday).
   */
  updateRoutine(id: string, patch: Partial<Pick<Routine, 'text' | 'minutes' | 'goalId' | 'days'>>): void
  /** Stop a routine: its open instances this week go; done ones stay as plain to-dos. */
  removeRoutine(id: string): void
  /** Move a top-level block into a container, at `index` or the end; within its own list, a reorder. */
  moveBlock(from: Loc, id: string, to: Loc, index?: number): void
  /** Tab: nest the block under its previous sibling. */
  indentBlock(loc: Loc, id: string, parentId?: string): void
  /** Tab on a selection: nest the selected blocks under the block above the first of them; the selection follows. */
  indentMany(refs: BlockRef[]): void
  /** Shift+Tab on a selection: lift the selected blocks out to sit after their parent; the selection follows. */
  outdentMany(refs: BlockRef[]): void
  /** Shift+Tab: move the block out to sit after its parent. */
  outdentBlock(loc: Loc, id: string, parentId: string): void
  /** Create a page and switch to it; returns the new page's id. `init` replaces the starter content. */
  addList(name: string, kind?: PageKind, init?: Partial<List>): string
  renameList(id: string, name: string): void
  deleteList(id: string): void
  addFolder(name: string): void
  renameFolder(id: string, name: string): void
  /** Delete a folder; its pages move back to the top level. */
  deleteFolder(id: string): void
  /** Put a page in a folder (or back at the top level), at the end. */
  movePageToFolder(listId: string, folderId?: string): void
  /**
   * Put a page or folder at `index` among the sidebar's top-level rows, or a page at `index` among
   * a folder's pages. Folders never go inside folders.
   */
  moveSidebarItem(id: string, folderId: string | undefined, index: number): void
  setPageCover(listId: string, cover?: string, coverCredit?: CoverCredit): void
  setPageCoverPos(listId: string, coverPos: number): void
  /** Journal: create an entry dated today, seeded from the page's template. */
  addJournalEntry(listId: string): void
  updateEntryDate(listId: string, entryId: string, date: string): void
  deleteEntry(listId: string, entryId: string): void
  addColumn(listId: string, name: string): void
  renameColumn(listId: string, columnId: string, name: string): void
  deleteColumn(listId: string, columnId: string): void
  addCardField(listId: string, type: CardFieldType): void
  renameCardField(listId: string, fieldId: string, name: string): void
  deleteCardField(listId: string, fieldId: string): void
  /** Create a tag with the next default color; returns its id. */
  addBoardTag(listId: string, name: string): string
  renameBoardTag(listId: string, tagId: string, name: string): void
  setTagColor(listId: string, tagId: string, color: string): void
  /** Social pages: how many posts a week the platform is aiming for; undefined clears it. */
  setTagTarget(listId: string, tagId: string, target: number | undefined): void
  deleteBoardTag(listId: string, tagId: string): void
  addTask(listId: string): void
  updateTask(listId: string, taskId: string, patch: Partial<GanttTask>): void
  deleteTask(listId: string, taskId: string): void
  /** Give tasks saved before colors were stored a color each, once. */
  ensureTaskHues(listId: string): void
  /** Replace a Gantt page's tasks wholesale (a workback or a forward plan), noting the board and the date they were planned from. */
  setTasks(listId: string, tasks: GanttTask[], workback?: List['workback']): void
  setAccent(accent: string): void
  setTheme(theme: Theme): void
  setLook(look: Look): void
  /** How linked items show their goal. */
  setGoalMarker(marker: GoalMarker): void
  /** Whether a page's Goal blocks are goals. Pages are marked one by one, so any number can be. */
  setGoalsPage(listId: string, on: boolean): void
  /** Hours of work a weekday holds, for the capacity readout; undefined goes back to the default. */
  setDayHours(hours?: number): void
  /** Settings › Checked off: whether a to-do rises to the top of its list when checked. */
  setDoneToTop(on: boolean): void
  /** Settings › Meeting times: whether imported meetings show their time ahead of the title. */
  setHideMeetingTimes(hide: boolean): void
  /** The week's intention, the line under the title; blank clears it. */
  setIntention(text: string): void
  setCover(cover?: string, coverCredit?: CoverCredit): void
  setUnsplashKey(unsplashKey?: string): void
  setCoverPos(coverPos: number): void
  setCoverHidden(coverHidden: boolean): void
  setPageCoverHidden(listId: string, coverHidden: boolean): void
  setCalendarConfig(config?: CalendarConfig): void
  setAnthropicKey(anthropicKey?: string): void
  setGeminiKey(geminiKey?: string): void
  /** Add this week's meetings as to-dos on their weekday; returns how many were new. */
  addMeetings(meetings: Meeting[]): number
  /** Swap in a whole document from the sync backend; keeps its own updatedAt. */
  replaceData(data: AppData): void
  /** Housekeeping (slimmed pictures): the document changes underneath without a step in the history. */
  houseKeep(data: AppData): void
  /** A picture that finished preparing lands in its block, wherever that block is now; no history step. */
  setImage(id: string, src: string): void
  /** Close the Monday review of an archived week. */
  markReviewed(weekId: string): void
  /** Step the document back to before the last change, or forward again. False when there is nothing to do. */
  undo(): boolean
  redo(): boolean
  /** True while the latest change was typing or dragging, so a focused field's own undo should win. */
  lastChangeWasTyping(): boolean
  /** How many steps undo could take right now; drops to zero when a synced or rolled-over document arrives. */
  historyLength(): number
  /**
   * Undo steps carry a serial number that only ever goes up, so a step can be recognised later:
   * the stack's length alone repeats once it is full, or after it is cleared and grows again.
   */
  /** The serial of the newest step ever taken (0 before the first). */
  historySerial(): number
  /** Whether the step with this serial can still be undone. */
  historyHas(serial: number): boolean
  /** How many steps newer than this serial can still be undone. */
  historySince(serial: number): number
  /** Archive the week if a new one has begun since it was loaded; true when it did. */
  rolloverNow(): boolean
  /**
   * Weekend head start: archive this week now and put next week on the board, with what is
   * left waiting in Notes. False when it is not the weekend or next week is already up. Undoable.
   */
  startNextWeek(): boolean
}

/** A bottom-centre message, usually offering Undo after a deletion. */
export interface Notice {
  id: number
  text: string
  action?: NoticeAction
}

const FULL = 'This browser’s storage is full, so that change was not saved. Remove a photo or two.'

/** The planner document. Every change is saved on this device; sync takes it from there. */
export const dataAtom = atom<AppData>(defaultData, 'data').extend(
  withChangeHook((data) => {
    storage.save(data).catch(() => {
      if (noticeAtom()?.text !== FULL) notify(FULL)
    })
  }),
)
/** Settings › Connections panel a tool asked to open; the sidebar clears it once opened. */
export const panelRequestAtom = atom<PanelRequest | undefined>(undefined, 'panelRequest')
/** Block that should grab keyboard focus after the next render, and where its caret goes (null → the end). */
export const focusAtom = atom<Focus | null>(null, 'focus')
/** Blocks selected via ⇧/⌘-click on their handles (session-only). */
export const selectedAtom = atom<BlockRef[]>([], 'selected')
/** Session-only import state: 'importing', 'needs-auth', a result message, or null. */
export const calendarStatusAtom = atom<string | null>(null, 'calendarStatus')
/** The ⌘K search palette. */
export const paletteAtom = atom(false, 'palette')
/** The voice & chat side panel. */
export const assistantOpenAtom = atom(false, 'assistantOpen')
/** The Monday review sheet, floating over whatever is open. */
export const reviewOpenAtom = atom(false, 'reviewOpen')
export const noticeAtom = atom<Notice | null>(null, 'notice')
/** Bumped with every history change, so undo/redo availability can be read reactively. */
export const historyAtom = atom(0, 'history')

/** Bottom-centre notice; with an action it offers that instead of Undo. */
export const notify = action((text: string, noticeAction?: NoticeAction) => {
  noticeAtom.set({ id: Date.now(), text, action: noticeAction })
}, 'notify')

// Undo history keeps whole-document snapshots. Updates share every unchanged subtree, so each is cheap.
const HISTORY = 50
/** Keyed changes (typing, dragging a cover) within this window fold into one undo step. */
const COALESCE_MS = 3000
const past: AppData[] = []
/** One serial per entry of `past`, in step: see historySerial. */
const serials: number[] = []
let serial = 0
const future: AppData[] = []
let lastKey: string | null = null
let lastAt = 0

const update = (fn: (d: AppData) => AppData, key?: string) => {
  const before = dataAtom()
  const data = { ...fn(before), updatedAt: Date.now() }
  const folds = key != null && key === lastKey && data.updatedAt - lastAt < COALESCE_MS
  if (!folds) {
    past.push(before)
    serials.push(++serial)
    if (past.length > HISTORY) {
      past.shift()
      serials.shift()
    }
  }
  lastKey = key ?? null
  lastAt = data.updatedAt
  future.length = 0
  dataAtom.set(data)
  historyAtom.set((n) => n + 1)
}

/** Land on a snapshot as a fresh change, so sync sees it as the newest document. */
const restore = (snapshot: AppData) => {
  const data = { ...snapshot, updatedAt: Date.now() }
  lastKey = null
  dataAtom.set(data)
  noticeAtom.set(null)
  historyAtom.set((n) => n + 1)
}

const editBlocks = (loc: Loc, parentId: string | undefined, fn: (blocks: Block[]) => Block[]) =>
  update((d) => withBlocks(d, loc, inContainer(getBlocks(d, loc), parentId, fn)))

const methods: StoreMethods = {
  replaceData: (data) => {
    // A document from elsewhere is not something to step back across.
    past.length = 0
    serials.length = 0
    future.length = 0
    lastKey = null
    dataAtom.set(data)
    historyAtom.set((n) => n + 1)
  },
  houseKeep: (data) => {
    dataAtom.set(data)
  },
  setImage: (id, src) => {
    let found = false
    const swap = (bs: Block[]): Block[] =>
      bs.map((b) => {
        if (b.id === id) {
          found = true
          return { ...b, src }
        }
        return b.children?.length ? { ...b, children: swap(b.children) } : b
      })
    const week = (w: Week): Week => ({ ...w, days: Object.fromEntries(Object.entries(w.days).map(([k, bs]) => [k, swap(bs)])) as Week['days'] })
    const d = dataAtom()
    const data: AppData = {
      ...d,
      week: week(d.week),
      archive: d.archive.map(week),
      lists: d.lists.map((l) => ({
        ...l,
        items: swap(l.items),
        ...(l.entries ? { entries: l.entries.map((e) => ({ ...e, blocks: swap(e.blocks) })) } : {}),
        ...(l.template ? { template: swap(l.template) } : {}),
        ...(l.columns ? { columns: l.columns.map((c) => ({ ...c, blocks: swap(c.blocks) })) } : {}),
        ...(l.schedule ? { schedule: Object.fromEntries(Object.entries(l.schedule).map(([k, bs]) => [k, swap(bs)])) } : {}),
      })),
      updatedAt: Date.now(),
    }
    // Undone before the picture was ready: nothing to put it in.
    if (!found) return
    dataAtom.set(data)
  },

  undo: () => {
    const snapshot = past.pop()
    if (!snapshot) return false
    serials.pop()
    future.push(dataAtom())
    restore(snapshot)
    return true
  },
  redo: () => {
    const snapshot = future.pop()
    if (!snapshot) return false
    past.push(dataAtom())
    serials.push(++serial)
    restore(snapshot)
    return true
  },
  lastChangeWasTyping: () => lastKey != null,
  historyLength: () => past.length,
  historySerial: () => serial,
  historyHas: (n) => serials.includes(n),
  historySince: (n) => serials.filter((x) => x > n).length,

  rolloverNow: () => {
    const before = dataAtom()
    const rolled = rolloverIfNeeded(before)
    if (rolled === before) return false
    // A new week is not an edit to step back across.
    past.length = 0
    serials.length = 0
    future.length = 0
    lastKey = null
    const data = { ...rolled, updatedAt: Date.now() }
    dataAtom.set(data)
    historyAtom.set((n) => n + 1)
    return true
  },

  startNextWeek: () => {
    const before = dataAtom()
    const rolled = earlyRollover(before)
    if (rolled === before) return false
    // A deliberate press, so unlike Monday's rollover it is a step ⌘Z can take back.
    update(() => rolled)
    return true
  },

  addBlock: (loc, text, type = 'todo', parentId, extra) => {
    const link = linkUnder(dataAtom(), loc, parentId)
    editBlocks(loc, parentId, (blocks) => [...blocks, link({ ...newBlock(type, text), ...extra })])
  },

  insertAfter: (loc, id, type, parentId) => {
    const block = linkUnder(dataAtom(), loc, parentId)(newBlock(type))
    editBlocks(loc, parentId, (blocks) => {
      const i = blocks.findIndex((b) => b.id === id)
      return [...blocks.slice(0, i + 1), block, ...blocks.slice(i + 1)]
    })
    focusAtom.set({ id: block.id, at: null })
  },

  insertBlocks: (loc, index, blocks, parentId, focus) => {
    if (!blocks.length) return
    const linked = blocks.map(linkUnder(dataAtom(), loc, parentId))
    editBlocks(loc, parentId, (all) => {
      const i = index === undefined || index < 0 || index > all.length ? all.length : index
      return [...all.slice(0, i), ...linked, ...all.slice(i)]
    })
    if (focus === false) return
    const f = focus ?? { id: blocks[blocks.length - 1].id, at: null }
    focusAtom.set({ id: f.id, at: f.at })
  },

  spliceAfter: (loc, id, patch, blocks, parentId, focus) => {
    const linked = blocks.map(linkUnder(dataAtom(), loc, parentId))
    editBlocks(loc, parentId, (all) => {
      const i = all.findIndex((b) => b.id === id)
      if (i < 0) return all
      return [...all.slice(0, i), { ...all[i], ...patch }, ...linked, ...all.slice(i + 1)]
    })
    if (focus === false) return
    const f = focus ?? (blocks.length ? { id: blocks[blocks.length - 1].id, at: null } : { id, at: null })
    focusAtom.set({ id: f.id, at: f.at })
  },

  mergeBlocks: (loc, id, parentId) => {
    const blocks = containerBlocks(dataAtom(), loc, parentId)
    const i = blocks.findIndex((b) => b.id === id)
    if (i <= 0) return
    const prev = blocks[i - 1]
    const cur = blocks[i]
    const at = textLength(prev.text)
    editBlocks(loc, parentId, (all) =>
      all.flatMap((b) => {
        if (b.id === id) return []
        if (b.id !== prev.id) return [b]
        const children = [...(prev.children ?? []), ...(cur.children ?? [])]
        return [{ ...prev, text: prev.text + cur.text, ...(children.length ? { children } : {}) }]
      }),
    )
    focusAtom.set({ id: prev.id, at: at })
  },

  updateBlock: (loc, id, patch, parentId) => {
    // Keystrokes into the same block fold into one undo step; checking off or collapsing stays discrete.
    const key =
      patch.text !== undefined ? `text:${id}` : patch.fields !== undefined ? `fields:${id}` : patch.rows !== undefined ? `rows:${id}` : undefined
    update(
      (d) =>
        withBlocks(
          d,
          loc,
          inContainer(getBlocks(d, loc), parentId, (blocks) => {
            const next = blocks.map((b) => (b.id === id ? { ...b, ...patch } : b))
            // Checking off (or reopening) moves the item when the setting is on; the same state again does not.
            const flipped = patch.done !== undefined && blocks.find((b) => b.id === id)?.done !== patch.done
            return flipped && d.settings.doneToTop ? settleDone(next, new Set([id])) : next
          }),
        ),
      key,
    )
    // A recurring to-do's text is shared by every instance this week.
    if (patch.text === undefined || loc.kind !== 'day' || parentId) return
    const routineId = dataAtom().week.days[loc.day].find((b) => b.id === id)?.routineId
    if (!routineId) return
    const text = patch.text
    update(
      (d) => ({
        ...d,
        routines: d.routines.map((r) => (r.id === routineId ? { ...r, text } : r)),
        week: {
          ...d.week,
          days: Object.fromEntries(
            DAY_KEYS.map((k) => [
              k,
              d.week.days[k].map((b) => (b.routineId === routineId ? { ...b, text } : b)),
            ]),
          ) as Week['days'],
        },
      }),
      `text:${id}`,
    )
  },

  setRepeat: (loc, id, repeat) => {
    if (loc.kind !== 'day' || loc.day === 'notes') return
    const own = loc.day
    update((d) => {
      const block = d.week.days[own].find((b) => b.id === id)
      if (!block) return d
      if (repeat === false) {
        const routineId = block.routineId
        if (!routineId) return d
        // Stop repeating: this instance becomes a plain to-do; the other days' copies go.
        const days = Object.fromEntries(
          DAY_KEYS.map((k) => [
            k,
            d.week.days[k].flatMap((b) => {
              if (b.routineId !== routineId) return [b]
              return b.id === id ? [{ ...b, routineId: undefined }] : []
            }),
          ]),
        ) as Week['days']
        return { ...d, routines: d.routines.filter((r) => r.id !== routineId), week: { ...d.week, days } }
      }
      // This block is the instance being edited, so its own day is always on the schedule.
      const schedule: Pick<Routine, 'repeat' | 'days'> =
        repeat === 'weekdays' ? { repeat: 'weekdays' } : { repeat: 'custom', days: orderDays([...repeat, own]) }
      const existing = block.routineId ? d.routines.find((r) => r.id === block.routineId) : undefined
      if (existing) {
        // Reschedule: the days it left are cleared, the days it gained are stamped.
        const routine: Routine = { ...existing, ...schedule }
        if (schedule.repeat === 'weekdays') delete routine.days
        return {
          ...d,
          routines: d.routines.map((r) => (r.id === routine.id ? routine : r)),
          week: stampRoutines(trimRoutine(d.week, routine), [routine]),
        }
      }
      const routine: Routine = {
        id: uid(),
        text: block.text,
        ...schedule,
        ...(block.minutes ? { minutes: block.minutes } : {}),
        ...(block.goalId ? { goalId: block.goalId } : {}),
      }
      const days = {
        ...d.week.days,
        [own]: d.week.days[own].map((b) => (b.id === id ? { ...b, routineId: routine.id } : b)),
      }
      return { ...d, routines: [...d.routines, routine], week: stampRoutines({ ...d.week, days }, [routine]) }
    })
  },

  addRoutine: (text, extra) => {
    const { days, ...rest } = extra ?? {}
    const routine: Routine = days?.length
      ? { id: uid(), text, repeat: 'custom', days: orderDays(days), ...rest }
      : { id: uid(), text, repeat: 'weekdays', ...rest }
    update((d) => ({ ...d, routines: [...d.routines, routine], week: stampRoutines(d.week, [routine]) }))
    return routine.id
  },

  updateRoutine: (id, patch) => {
    update((d) => {
      const routine = d.routines.find((r) => r.id === id)
      if (!routine) return d
      const next: Routine = { ...routine, ...patch }
      const rescheduled = 'days' in patch
      if (rescheduled) {
        if (patch.days?.length) {
          next.repeat = 'custom'
          next.days = orderDays(patch.days)
        } else {
          next.repeat = 'weekdays'
          delete next.days
        }
      }
      const onInstance = (b: Block): Block => {
        if (b.routineId !== id) return b
        const out: Block = { ...b }
        if (patch.text !== undefined) out.text = patch.text
        if ('minutes' in patch) out.minutes = patch.minutes
        if ('goalId' in patch) out.goalId = patch.goalId
        return out
      }
      const days = Object.fromEntries(DAY_KEYS.map((k) => [k, d.week.days[k].map(onInstance)])) as Week['days']
      const week = rescheduled ? stampRoutines(trimRoutine({ ...d.week, days }, next), [next]) : { ...d.week, days }
      return { ...d, routines: d.routines.map((r) => (r.id === id ? next : r)), week }
    })
  },

  removeRoutine: (id) => {
    update((d) => {
      if (!d.routines.some((r) => r.id === id)) return d
      const days = Object.fromEntries(
        DAY_KEYS.map((k) => [
          k,
          d.week.days[k].flatMap((b) => {
            if (b.routineId !== id) return [b]
            return b.done ? [{ ...b, routineId: undefined }] : []
          }),
        ]),
      ) as Week['days']
      return { ...d, routines: d.routines.filter((r) => r.id !== id), week: { ...d.week, days } }
    })
  },

  convertBlock: (loc, id, type, parentId) =>
    editBlocks(loc, parentId, (blocks) => convertIn(blocks, id, type)),

  convertMany: (refs, type) => {
    update((d) =>
      refs.reduce(
        (acc, ref) =>
          withBlocks(
            acc,
            ref.loc,
            inContainer(getBlocks(acc, ref.loc), ref.parentId, (blocks) =>
              convertIn(blocks, ref.id, type),
            ),
          ),
        d,
      ),
    )
  },

  toggleSelect: (ref) =>
    selectedAtom.set((selected) =>
      selected.some((r) => r.id === ref.id) ? selected.filter((r) => r.id !== ref.id) : [...selected, ref],
    ),

  clearSelection: () => {
    if (selectedAtom().length) selectedAtom.set([])
  },

  setSelection: (refs) =>
    {
      const selected = selectedAtom()
      const same = refs.length === selected.length && refs.every((r, i) => r.id === selected[i].id)
      if (!same) selectedAtom.set(refs)
    },

  selectRange: (ref) => {
    const selected = selectedAtom()
    const anchor = [...selected].reverse().find((r) => sameLoc(r.loc, ref.loc) && r.parentId === ref.parentId)
    const siblings = containerBlocks(dataAtom(), ref.loc, ref.parentId)
    const a = anchor ? siblings.findIndex((b) => b.id === anchor.id) : -1
    const b = siblings.findIndex((b) => b.id === ref.id)
    if (a < 0 || b < 0) {
      if (!selected.some((r) => r.id === ref.id)) selectedAtom.set([...selected, ref])
      return
    }
    const [lo, hi] = a < b ? [a, b] : [b, a]
    const have = new Set(selected.map((r) => r.id))
    const range = siblings
      .slice(lo, hi + 1)
      .filter((blk) => !have.has(blk.id))
      .map((blk) => ({ id: blk.id, loc: ref.loc, parentId: ref.parentId }))
    selectedAtom.set([...selected, ...range])
  },

  setDoneMany: (refs, done) =>
    update((d) =>
      editRefs(d, refs, (blocks, ids) => {
        const flipped = new Set(blocks.filter((b) => ids.has(b.id) && b.type === 'todo' && b.done !== done).map((b) => b.id))
        const next = blocks.map((b) => (flipped.has(b.id) ? { ...b, done } : b))
        return d.settings.doneToTop && flipped.size ? settleDone(next, flipped) : next
      }),
    ),

  deleteMany: (refs) => {
    update((d) =>
      editRefs(d, refs, (blocks, ids) =>
        blocks.flatMap((b) => (ids.has(b.id) ? b.children ?? [] : [b])),
      ),
    )
    notify(refs.length === 1 ? 'Deleted 1 item' : `Deleted ${refs.length} items`)
  },

  setFieldsMany: (refs, fields) =>
    update((d) =>
      editRefs(d, refs, (blocks, ids) => blocks.map((b) => (ids.has(b.id) ? { ...b, fields: { ...b.fields, ...fields } } : b))),
    ),

  moveMany: (refs, to, index, parentId, patch) =>
    update((d) => {
      if (parentId) {
        const path = pathTo(getBlocks(d, to), parentId)
        if (!path || refs.some((r) => path.includes(r.id))) return d
      }
      const moved: Block[] = []
      const before = containerBlocks(d, to, parentId)
      const removed = editRefs(d, refs, (blocks, ids) => {
        moved.push(...blocks.filter((b) => ids.has(b.id)))
        return blocks.filter((b) => !ids.has(b.id))
      })
      // Leaving a goal's list, or landing in one, keeps the item on the goal: the link goes with it.
      const from = new Map(refs.map((r) => [r.id, linkUnder(d, r.loc, r.parentId)]))
      const byId = new Map(refs.map((r) => [r.id, r]))
      const into = linkUnder(d, to, parentId)
      const carried = moved.map((b) => {
        const placed = into((from.get(b.id) ?? ((x: Block) => x))(b))
        const ref = byId.get(b.id)
        return patch && ref ? { ...placed, ...patch(placed, ref) } : placed
      })
      const dest = containerBlocks(removed, to, parentId)
      let at = dest.length
      if (index !== undefined) {
        // Slots above the drop point that the move itself emptied no longer count.
        const gone = new Set(moved.map((b) => b.id))
        at = Math.max(0, Math.min(index - before.slice(0, index).filter((b) => gone.has(b.id)).length, dest.length))
      }
      const placed = [...dest.slice(0, at), ...carried, ...dest.slice(at)]
      return withBlocks(removed, to, inContainer(getBlocks(removed, to), parentId, () => placed))
    }),

  shiftBlock: (loc, id, delta, parentId) =>
    editBlocks(loc, parentId, (blocks) => {
      const i = blocks.findIndex((b) => b.id === id)
      const j = i + delta
      if (i < 0 || j < 0 || j >= blocks.length) return blocks
      const out = [...blocks]
      const [block] = out.splice(i, 1)
      out.splice(j, 0, block)
      return out
    }),

  deleteBlock: (loc, id, parentId) => {
    const gone = inContainer(getBlocks(dataAtom(), loc), parentId, (blocks) => blocks).find((b) => b.id === id)
    editBlocks(loc, parentId, (blocks) =>
      blocks.flatMap((b) => (b.id === id ? b.children ?? [] : [b])),
    )
    // Backspacing away an empty line is editing, not losing anything; only offer Undo for real content.
    if (gone && (gone.text.trim() || gone.children?.length)) notify('Deleted 1 item')
  },

  indentBlock: (loc, id, parentId) =>
    editBlocks(loc, parentId, (blocks) => {
      const i = blocks.findIndex((b) => b.id === id)
      if (i <= 0) return blocks
      const prev = blocks[i - 1]
      // Nested under a goal, the block serves it.
      const child = prev.type === 'goal' && !blocks[i].goalId ? { ...blocks[i], goalId: prev.id } : blocks[i]
      return [
        ...blocks.slice(0, i - 1),
        // Expand the new parent so the indented block stays visible.
        { ...prev, collapsed: undefined, children: [...(prev.children ?? []), child] },
        ...blocks.slice(i + 1),
      ]
    }),

  indentMany: (refs) => {
    const nowUnder = new Map<string, string>()
    update((d) =>
      editRefs(d, refs, (blocks, ids) => {
        const first = blocks.findIndex((b) => ids.has(b.id))
        if (first <= 0) return blocks
        const parent = blocks[first - 1]
        const picked = blocks.filter((b) => ids.has(b.id))
        for (const b of picked) nowUnder.set(b.id, parent.id)
        // Nested under a goal, the blocks serve it.
        const linked = parent.type === 'goal' ? picked.map((b) => (b.goalId ? b : { ...b, goalId: parent.id })) : picked
        return [
          ...blocks.slice(0, first - 1),
          // Expand the new parent so the nested blocks stay visible.
          { ...parent, collapsed: undefined, children: [...(parent.children ?? []), ...linked] },
          ...blocks.slice(first).filter((b) => !ids.has(b.id)),
        ]
      }),
    )
    if (nowUnder.size) {
      selectedAtom.set((selected) => selected.map((r) => (nowUnder.has(r.id) ? { ...r, parentId: nowUnder.get(r.id) } : r)))
    }
  },

  outdentMany: (refs) => {
    const nowUnder = new Map<string, string | undefined>()
    update((d) => {
      const lift = (blocks: Block[], parentId: string, ids: Set<string>, above: string | undefined): Block[] =>
        blocks.flatMap((b) => {
          if (b.id === parentId) {
            const kids = b.children ?? []
            const picked = kids.filter((c) => ids.has(c.id))
            for (const c of picked) nowUnder.set(c.id, above)
            return [{ ...b, children: kids.filter((c) => !ids.has(c.id)) }, ...picked]
          }
          if (b.children?.length) return [{ ...b, children: lift(b.children, parentId, ids, b.id) }]
          return [b]
        })
      const done = new Set<string>()
      return refs.reduce((acc, ref) => {
        if (!ref.parentId) return acc
        const key = JSON.stringify([ref.loc, ref.parentId])
        if (done.has(key)) return acc
        done.add(key)
        const ids = new Set(refs.filter((r) => JSON.stringify([r.loc, r.parentId]) === key).map((r) => r.id))
        return withBlocks(acc, ref.loc, lift(getBlocks(acc, ref.loc), ref.parentId, ids, undefined))
      }, d)
    })
    if (nowUnder.size) {
      selectedAtom.set((selected) => selected.map((r) => (nowUnder.has(r.id) ? { ...r, parentId: nowUnder.get(r.id) } : r)))
    }
  },

  outdentBlock: (loc, id, parentId) =>
    update((d) => {
      const lift = (blocks: Block[]): Block[] =>
        blocks.flatMap((b) => {
          if (b.id === parentId) {
            const child = (b.children ?? []).find((c) => c.id === id)
            if (!child) return [b]
            return [{ ...b, children: (b.children ?? []).filter((c) => c.id !== id) }, child]
          }
          if (b.children?.length) return [{ ...b, children: lift(b.children) }]
          return [b]
        })
      return withBlocks(d, loc, lift(getBlocks(d, loc)))
    }),

  moveBlock: (from, id, to, index) =>
    update((d) => {
      const source = getBlocks(d, from)
      const block = source.find((b) => b.id === id)
      if (!block) return d
      const rest = source.filter((b) => b.id !== id)
      if (sameLoc(from, to)) {
        const i = source.indexOf(block)
        // Taking the block out shifts every later slot up one; landing on its own slot is no move.
        const at = Math.min(index ?? rest.length, rest.length) - (index !== undefined && index > i ? 1 : 0)
        if (at === i) return d
        return withBlocks(d, from, [...rest.slice(0, at), block, ...rest.slice(at)])
      }
      const removed = withBlocks(d, from, rest)
      const dest = getBlocks(removed, to)
      const at = Math.min(index ?? dest.length, dest.length)
      return withBlocks(removed, to, [...dest.slice(0, at), block, ...dest.slice(at)])
    }),

  addFolder: (name) =>
    update((d) => ({ ...d, folders: [...d.folders, { id: uid(), name }] })),

  renameFolder: (id, name) =>
    update((d) => ({
      ...d,
      folders: d.folders.map((f) => (f.id === id ? { ...f, name } : f)),
    }), `rename:${id}`),

  deleteFolder: (id) => {
    const name = dataAtom().folders.find((f) => f.id === id)?.name
    update((d) => ({
      ...d,
      folders: d.folders.filter((f) => f.id !== id),
      lists: d.lists.map((l) => (l.folderId === id ? { ...l, folderId: undefined } : l)),
    }))
    notify(name ? `Deleted folder “${name}”` : 'Deleted folder')
  },

  movePageToFolder: (listId, folderId) => methods.moveSidebarItem(listId, folderId, Number.MAX_SAFE_INTEGER),

  moveSidebarItem: (id, folderId, index) =>
    update((d) => {
      const isFolder = d.folders.some((f) => f.id === id)
      const page = d.lists.find((l) => l.id === id)
      if ((!isFolder && !page) || (isFolder && folderId)) return d
      if (folderId && !d.folders.some((f) => f.id === folderId)) return d
      const top = sidebarOrder(d)
      // The slot was counted with the row still in place; taking it out shifts later slots up one.
      const wasTop = top.indexOf(id)
      const seq = top.filter((x) => x !== id)
      let lists = d.lists
      if (page) {
        lists = lists.map((l) => (l.id === id ? { ...l, folderId } : l))
        const me = lists.find((l) => l.id === id)!
        const without = lists.filter((l) => l.id !== id)
        let follower: string | undefined
        if (folderId) {
          const sibs = d.lists.filter((l) => l.folderId === folderId)
          const was = sibs.findIndex((l) => l.id === id)
          const at = was >= 0 && was < index ? index - 1 : index
          follower = sibs.filter((l) => l.id !== id)[at]?.id
        } else {
          const at = wasTop >= 0 && wasTop < index ? index - 1 : index
          follower = seq.slice(at).find((x) => without.some((l) => l.id === x))
        }
        const at = follower ? without.findIndex((l) => l.id === follower) : without.length
        lists = [...without.slice(0, at), me, ...without.slice(at)]
      }
      if (folderId) return { ...d, lists, order: seq }
      const at = Math.max(0, Math.min(wasTop >= 0 && wasTop < index ? index - 1 : index, seq.length))
      return { ...d, lists, order: [...seq.slice(0, at), id, ...seq.slice(at)] }
    }),

  addList: (name, kind = 'doc', init) => {
    const list = { ...newList(name, kind), ...init }
    update((d) => ({ ...d, lists: [...d.lists, list] }))
    return list.id
  },

  addColumn: (listId, name) =>
    update((d) => ({
      ...d,
      lists: d.lists.map((l) =>
        l.id === listId
          ? { ...l, columns: [...(l.columns ?? []), { id: uid(), name, blocks: [] }] }
          : l,
      ),
    })),

  renameColumn: (listId, columnId, name) =>
    update((d) => ({
      ...d,
      lists: d.lists.map((l) =>
        l.id === listId
          ? { ...l, columns: (l.columns ?? []).map((c) => (c.id === columnId ? { ...c, name } : c)) }
          : l,
      ),
    }), `rename:${columnId}`),

  addBoardTag: (listId, name) => {
    const id = uid()
    update((d) => ({
      ...d,
      lists: d.lists.map((l) =>
        l.id === listId
          ? {
              ...l,
              tags: [
                ...(l.tags ?? []),
                { id, name, color: TAG_COLORS[(l.tags?.length ?? 0) % TAG_COLORS.length] },
              ],
            }
          : l,
      ),
    }))
    return id
  },

  renameBoardTag: (listId, tagId, name) =>
    update((d) => ({
      ...d,
      lists: d.lists.map((l) =>
        l.id === listId
          ? { ...l, tags: (l.tags ?? []).map((t) => (t.id === tagId ? { ...t, name } : t)) }
          : l,
      ),
    }), `rename:${tagId}`),

  setTagColor: (listId, tagId, color) =>
    update((d) => ({
      ...d,
      lists: d.lists.map((l) =>
        l.id === listId
          ? { ...l, tags: (l.tags ?? []).map((t) => (t.id === tagId ? { ...t, color } : t)) }
          : l,
      ),
    })),

  setTagTarget: (listId, tagId, target) =>
    update((d) => ({
      ...d,
      lists: d.lists.map((l) =>
        l.id === listId
          ? { ...l, tags: (l.tags ?? []).map((t) => (t.id === tagId ? { ...t, target } : t)) }
          : l,
      ),
    }), `target:${tagId}`),

  deleteBoardTag: (listId, tagId) =>
    update((d) => ({
      ...d,
      lists: d.lists.map((l) =>
        l.id === listId ? { ...l, tags: (l.tags ?? []).filter((t) => t.id !== tagId) } : l,
      ),
    })),

  addCardField: (listId, type) => {
    const defaults: Record<CardFieldType, string> = {
      text: 'Text',
      date: 'Date',
      person: 'Person',
      tags: 'Tags',
      estimate: 'Estimate',
      depends: 'Depends on',
    }
    update((d) => ({
      ...d,
      lists: d.lists.map((l) =>
        l.id === listId
          ? { ...l, cardFields: [...(l.cardFields ?? []), { id: uid(), name: defaults[type], type }] }
          : l,
      ),
    }))
  },

  renameCardField: (listId, fieldId, name) =>
    update((d) => ({
      ...d,
      lists: d.lists.map((l) =>
        l.id === listId
          ? { ...l, cardFields: (l.cardFields ?? []).map((f) => (f.id === fieldId ? { ...f, name } : f)) }
          : l,
      ),
    }), `rename:${fieldId}`),

  deleteCardField: (listId, fieldId) =>
    update((d) => ({
      ...d,
      lists: d.lists.map((l) =>
        l.id === listId
          ? { ...l, cardFields: (l.cardFields ?? []).filter((f) => f.id !== fieldId) }
          : l,
      ),
    })),

  deleteColumn: (listId, columnId) => {
    const name = dataAtom().lists.find((l) => l.id === listId)
      ?.columns?.find((c) => c.id === columnId)?.name
    update((d) => ({
      ...d,
      lists: d.lists.map((l) =>
        l.id === listId ? { ...l, columns: (l.columns ?? []).filter((c) => c.id !== columnId) } : l,
      ),
    }))
    notify(name ? `Deleted column “${name}”` : 'Deleted column')
  },

  addTask: (listId) => {
    const start = new Date()
    const end = new Date()
    end.setDate(end.getDate() + 7)
    update((d) => ({
      ...d,
      lists: d.lists.map((l) =>
        l.id === listId
          ? {
              ...l,
              tasks: [
                ...(l.tasks ?? []),
                {
                  id: uid(),
                  name: 'New task',
                  start: toISODate(start),
                  end: toISODate(end),
                  hue: nextHue(l.tasks ?? []),
                },
              ],
            }
          : l,
      ),
    }))
  },

  updateTask: (listId, taskId, patch) =>
    update((d) => ({
      ...d,
      lists: d.lists.map((l) => {
        if (l.id !== listId) return l
        return {
          ...l,
          tasks: (l.tasks ?? []).map((t) => {
            if (t.id !== taskId) return t
            const merged = { ...t, ...patch }
            // Keep the range valid whichever end was edited.
            if (merged.end < merged.start) {
              if (patch.start) merged.end = merged.start
              else merged.start = merged.end
            }
            return merged
          }),
        }
      }),
    }), patch.name !== undefined ? `task-name:${taskId}` : undefined),

  deleteTask: (listId, taskId) => {
    const name = dataAtom().lists.find((l) => l.id === listId)
      ?.tasks?.find((t) => t.id === taskId)?.name
    update((d) => ({
      ...d,
      lists: d.lists.map((l) =>
        l.id === listId ? { ...l, tasks: (l.tasks ?? []).filter((t) => t.id !== taskId) } : l,
      ),
    }))
    notify(name ? `Deleted “${name}”` : 'Deleted task')
  },

  setTasks: (listId, tasks, workback) =>
    update((d) => ({
      ...d,
      lists: d.lists.map((l) => (l.id === listId ? { ...l, tasks, ...(workback ? { workback } : {}) } : l)),
    })),

  ensureTaskHues: (listId) =>
    update((d) => ({
      ...d,
      lists: d.lists.map((l) => {
        if (l.id !== listId || !(l.tasks ?? []).some((t) => t.hue == null)) return l
        const colored: GanttTask[] = []
        for (const t of l.tasks ?? []) colored.push(t.hue == null ? { ...t, hue: nextHue(colored) } : t)
        return { ...l, tasks: colored }
      }),
    })),

  setPageCover: (listId, cover, coverCredit) => {
    update((d) => ({
      ...d,
      lists: d.lists.map((l) =>
        l.id === listId
          ? { ...l, cover, coverCredit: cover ? coverCredit : undefined, coverPos: cover ? 50 : undefined }
          : l,
      ),
    }))
    if (!cover) notify('Removed cover')
  },

  setPageCoverPos: (listId, coverPos) =>
    update(
      (d) => ({
        ...d,
        lists: d.lists.map((l) => (l.id === listId ? { ...l, coverPos } : l)),
      }),
      `cover-pos:${listId}`,
    ),

  addJournalEntry: (listId) => {
    const cloneBlocks = (blocks: Block[]): Block[] =>
      blocks.map((b) => ({ ...b, id: uid(), children: b.children && cloneBlocks(b.children) }))
    const entry: JournalEntry = { id: uid(), date: toISODate(new Date()), blocks: [] }
    update((d) => ({
      ...d,
      lists: d.lists.map((l) =>
        l.id === listId
          ? { ...l, entries: [{ ...entry, blocks: cloneBlocks(l.template ?? []) }, ...(l.entries ?? [])] }
          : l,
      ),
    }))
  },

  updateEntryDate: (listId, entryId, date) =>
    update((d) => ({
      ...d,
      lists: d.lists.map((l) =>
        l.id === listId
          ? { ...l, entries: (l.entries ?? []).map((e) => (e.id === entryId ? { ...e, date } : e)) }
          : l,
      ),
    })),

  deleteEntry: (listId, entryId) => {
    update((d) => ({
      ...d,
      lists: d.lists.map((l) =>
        l.id === listId ? { ...l, entries: (l.entries ?? []).filter((e) => e.id !== entryId) } : l,
      ),
    }))
    notify('Deleted entry')
  },

  renameList: (id, name) =>
    update((d) => ({ ...d, lists: d.lists.map((l) => (l.id === id ? { ...l, name } : l)) }), `rename:${id}`),

  deleteList: (id) => {
    const name = dataAtom().lists.find((l) => l.id === id)?.name
    update((d) => ({ ...d, lists: d.lists.filter((l) => l.id !== id) }))
    notify(name ? `Deleted “${name}”` : 'Deleted page')
  },

  setAccent: (accent) => update((d) => ({ ...d, settings: { ...d.settings, accent } }), 'accent'),

  setTheme: (theme) => update((d) => ({ ...d, settings: { ...d.settings, theme } })),
  setLook: (look) => update((d) => ({ ...d, settings: { ...d.settings, look } })),
  setGoalMarker: (goalMarker) => update((d) => ({ ...d, settings: { ...d.settings, goalMarker } })),
  setCalendarView: (listId, view) =>
    update((d) => ({ ...d, lists: d.lists.map((l) => (l.id === listId ? { ...l, calendar: view } : l)) })),

  setGoalsPage: (listId, on) =>
    update((d) => ({
      ...d,
      lists: d.lists.map((l) => (l.id === listId ? { ...l, goals: on || undefined } : l)),
      // The older single-page setting still marks its page, so turning that page off clears it too.
      settings: !on && d.settings.goalsPageId === listId ? { ...d.settings, goalsPageId: undefined } : d.settings,
    })),
  setDayHours: (dayHours) => update((d) => ({ ...d, settings: { ...d.settings, dayHours } }), 'day-hours'),
  setDoneToTop: (on) => update((d) => ({ ...d, settings: { ...d.settings, doneToTop: on || undefined } })),
  setHideMeetingTimes: (hide) =>
    update((d) => ({ ...d, settings: { ...d.settings, hideMeetingTimes: hide || undefined } })),
  setIntention: (text) =>
    update((d) => ({ ...d, week: { ...d.week, intention: text.trim() || undefined } }), 'intention'),

  setCover: (cover, coverCredit) =>
    update((d) => ({
      ...d,
      settings: {
        ...d.settings,
        cover,
        coverCredit: cover ? coverCredit : undefined,
        coverPos: cover ? 50 : undefined,
      },
    })),

  setUnsplashKey: (unsplashKey) =>
    update((d) => ({ ...d, settings: { ...d.settings, unsplashKey } })),

  setCoverPos: (coverPos) =>
    update((d) => ({ ...d, settings: { ...d.settings, coverPos } }), 'cover-pos'),

  setCoverHidden: (coverHidden) =>
    update((d) => ({ ...d, settings: { ...d.settings, coverHidden } })),

  setPageCoverHidden: (listId, coverHidden) =>
    update((d) => ({
      ...d,
      lists: d.lists.map((l) => (l.id === listId ? { ...l, coverHidden } : l)),
    })),

  setCalendarConfig: (calendar) =>
    update((d) => ({ ...d, settings: { ...d.settings, calendar } })),

  markReviewed: (weekId) =>
    update((d) => ({
      ...d,
      archive: d.archive.map((w) => (w.id === weekId ? { ...w, reviewed: true } : w)),
    })),

  setAnthropicKey: (anthropicKey) =>
    update((d) => ({ ...d, settings: { ...d.settings, anthropicKey } })),

  setGeminiKey: (geminiKey) =>
    update((d) => ({ ...d, settings: { ...d.settings, geminiKey } })),

  addMeetings: (meetings) => {
    const WEEKDAY_KEYS: DayKey[] = ['mon', 'tue', 'wed', 'thu', 'fri']
    const ALL_DAYS: DayKey[] = [...WEEKDAY_KEYS, 'weekend', 'notes']
    const esc = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    let added = 0
    update((d) => {
      const monday = parseISODate(d.week.start).getTime()
      let days = d.week.days
      for (const m of meetings) {
        const local = new Date(m.start.getFullYear(), m.start.getMonth(), m.start.getDate())
        const offset = Math.round((local.getTime() - monday) / 86_400_000)
        if (offset < 0 || offset > 6) continue
        const key: DayKey = offset <= 4 ? WEEKDAY_KEYS[offset] : 'weekend'
        const minutes = meetingMinutes(m)
        const time = m.allDay
          ? ''
          : m.start.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
        // Events sit at the top of the day, above the to-dos, in import order.
        const place = (event: Block) => {
          const list = days[key]
          let cut = 0
          while (cut < list.length && list[cut].eventId) cut++
          days = { ...days, [key]: [...list.slice(0, cut), event, ...list.slice(cut)] }
        }
        // The event may already be on the week, on its day or on any other: it is never added twice.
        const at = ALL_DAYS.find((k) => days[k].some((b) => b.eventId === m.id))
        if (at) {
          const existing = days[at].find((b) => b.eventId === m.id)!
          const was = existing.eventDay
          let next = existing
          // An event imported before lengths were kept picks its length up on the next import.
          if (minutes && existing.minutes == null) next = { ...next, minutes }
          if (was !== key) next = { ...next, eventDay: key }
          if (was && was !== key) {
            // Rescheduled on the calendar: the new time and length replace the old ones, the title stays as it reads now.
            const rest = next.text.replace(/^<b>[^<]*<\/b>\s*/, '')
            next = { ...next, text: time ? `<b>${esc(time)}</b> ${rest}` : rest, ...(minutes ? { minutes } : {}) }
          }
          if (was && was !== key && at === was) {
            // Still where the calendar put it, so it follows the meeting to its new day.
            days = { ...days, [at]: days[at].filter((b) => b !== existing) }
            place(next)
          } else if (next !== existing) {
            // Moved by hand, or seen for the first time since days were kept: it stays where it is.
            days = { ...days, [at]: days[at].map((b) => (b === existing ? next : b)) }
          }
          continue
        }
        const text = time ? `<b>${esc(time)}</b> ${esc(m.title)}` : esc(m.title)
        place({ id: uid(), type: 'todo', done: false, text, eventId: m.id, eventDay: key, ...(minutes ? { minutes } : {}) })
        added++
      }
      return {
        ...d,
        week: { ...d.week, days },
        settings: {
          ...d.settings,
          calendar: d.settings.calendar && { ...d.settings.calendar, lastImport: d.week.start },
        },
      }
    })
    return added
  },
}

type Actions<M> = { [K in keyof M]: M[K] extends (...args: infer P) => infer R ? Action<P, R> : never }

/** Every change to the planner, as named actions. */
export const store = Object.fromEntries(
  Object.entries(methods).map(([name, fn]) => [name, action(fn as (...args: unknown[]) => unknown, `store.${name}`)]),
) as unknown as Actions<StoreMethods> & { readonly data: AppData }
Object.defineProperty(store, 'data', { get: () => dataAtom() })
