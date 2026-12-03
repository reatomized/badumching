import { atom, computed, peek, type Atom } from '@reatom/core'
import type { JSX } from '@reatom/jsx'
import type { Folder, List, Look, PageKind, Theme } from '../lib/types'
import { GOAL_MARKERS, goalMarkerOf } from '../lib/types'
import { dataAtom, paletteAtom, panelRequestAtom, sidebarOrder, store, type Loc, type View } from '../lib/store'
import { goView, viewAtom } from '../lib/routes'
import { formatWeekShort } from '../lib/week'
import { syncAtom, type SyncStatus } from '../lib/sync'
import { applyDefaultPageCover } from '../lib/unsplash'
import { DEFAULT_DAY_HOURS } from '../lib/capacity'
import { isEnter } from '../lib/keys'
import { ACCENTS, isHexColor } from '../lib/accents'
import { todoDrop } from './drop'
import { CalendarSettings } from './CalendarSettings'
import { AccountSettings, SignInForm, buildLabel } from './AccountSettings'
import { AssistantSettings } from './AssistantSettings'
import { Icon, type IconName } from './Icon'
import { each, keyed, when } from './each'
import { follow, listen } from './dom'

const THEMES: { id: Theme; label: string }[] = [
  { id: 'light', label: 'Light' },
  { id: 'system', label: 'Auto' },
  { id: 'dark', label: 'Dark' },
]

const LOOKS: { id: Look; label: string }[] = [
  { id: 'clean', label: 'Clean' },
  { id: 'modern', label: 'Modern' },
]

/** The dot beside "Logged in": green while the account syncs, red when the last sync failed. */
const SYNC_DOT: Record<SyncStatus, string> = {
  unconfigured: '',
  'signed-out': '',
  syncing: '',
  synced: ' on',
  error: ' err',
}

/** Pages dragged between sidebar folders. */
const PAGE_DRAG = 'application/x-badumching-page'
const FOLDER_DRAG = 'application/x-badumching-folder'

/** Where a dragged page or folder would land among a list of sidebar rows, and the line to draw. */
interface RowSlot {
  index: number
  top: number
}

/**
 * The slot under the pointer among a container's rows: how many rows have their middle above it.
 * A folder counts by its header line, so its open contents don't stretch it.
 */
function rowSlot(container: HTMLElement, rows: HTMLElement[], y: number): RowSlot | undefined {
  if (!rows.length) return undefined
  const line = (row: HTMLElement) => (row.querySelector<HTMLElement>(':scope > .folder-row') ?? row).getBoundingClientRect()
  let index = 0
  while (index < rows.length && y > line(rows[index]).top + line(rows[index]).height / 2) index++
  const edge = index < rows.length ? line(rows[index]).top : rows[rows.length - 1].getBoundingClientRect().bottom
  return { index, top: edge - container.getBoundingClientRect().top - container.clientTop }
}

/** Drop handling for a list of sidebar rows: pages (and, at the top level, folders) land at the slot. */
function rowDrop(folderId: string | undefined, rowSelector: string) {
  const slot = atom<RowSlot | undefined>(undefined, `rowDrop.${folderId ?? 'top'}`)
  const accepts = (types: readonly string[]) => types.includes(PAGE_DRAG) || (!folderId && types.includes(FOLDER_DRAG))
  const dropProps = {
    'on:dragover': (e: DragEvent) => {
      if (!e.dataTransfer || !accepts(e.dataTransfer.types)) return
      // Rows nested in a folder have a drop zone of their own.
      const zone = (e.target as HTMLElement).closest<HTMLElement>('.row-drop')
      if (zone !== e.currentTarget) {
        slot.set(undefined)
        return
      }
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'move'
      const el = e.currentTarget as HTMLElement
      const next = rowSlot(el, [...el.querySelectorAll<HTMLElement>(rowSelector)], e.clientY)
      const prev = slot()
      if (prev?.index !== next?.index || prev?.top !== next?.top) slot.set(next)
    },
    'on:dragleave': (e: DragEvent) => {
      if (e.relatedTarget instanceof Node && (e.currentTarget as Node).contains(e.relatedTarget)) return
      slot.set(undefined)
    },
    'on:drop': (e: DragEvent) => {
      const id = e.dataTransfer?.getData(PAGE_DRAG) || (!folderId ? e.dataTransfer?.getData(FOLDER_DRAG) : '')
      slot.set(undefined)
      if (!id) return
      e.preventDefault()
      e.stopPropagation()
      const el = e.currentTarget as HTMLElement
      const at = rowSlot(el, [...el.querySelectorAll<HTMLElement>(rowSelector)], e.clientY)
      store.moveSidebarItem(id, folderId, at?.index ?? Number.MAX_SAFE_INTEGER)
    },
  }
  return { slot, dropProps }
}

const RowLine = ({ slot, left }: { slot: Atom<RowSlot | undefined>; left: number }) => (
  <span
    class="drop-line"
    aria-hidden="true"
    style={() => {
      const s = slot()
      return s ? { display: '', top: `${s.top}px`, left: `${left}px`, right: '0' } : { display: 'none', top: undefined, left: undefined, right: undefined }
    }}
  />
)

const STAR = 'M36.5 6.3Q37.74 11.26 42.7 12.5Q37.74 13.74 36.5 18.7Q35.26 13.74 30.3 12.5Q35.26 11.26 36.5 6.3Z'

const Diamond = ({ cx, cy, s }: { cx: number; cy: number; s: number }) => (
  <svg:rect x={cx - s / 2} y={cy - s / 2} width={s} height={s} rx={s * 0.12} transform={`rotate(45 ${cx} ${cy})`} />
)

let markCount = 0

/**
 * The rimshot as a mark: a beat, a bigger beat, and the crash, three diamonds
 * rising on a shallow diagonal. The crash has a four-point burst cut out of it.
 */
export function BrandMark({ height = 40 }: { height?: number }) {
  const uid = `m${++markCount}`
  const id = (name: string) => `${name}-${uid}`
  return (
    <svg:svg class="brand-mark" viewBox="0 0 50 27" width={Math.round((height * 50) / 27)} height={height} role="img" aria-label="badumching">
      <svg:defs>
        {/* One soft wash, the way the today card is lit: darkest at the left where the first beat sits, easing to the plain accent by the crash and a touch lighter at its far tip. */}
        <svg:radialGradient id={id('wash')} cx="0" cy="27" r="54" gradientUnits="userSpaceOnUse">
          <svg:stop offset="0" style={{ 'stop-color': 'color-mix(in srgb, var(--accent) 76%, #000)' }} />
          <svg:stop offset="0.7" style={{ 'stop-color': 'var(--accent)' }} />
          <svg:stop offset="1" style={{ 'stop-color': 'color-mix(in srgb, var(--accent) 92%, #fff)' }} />
        </svg:radialGradient>
        {/* The three diamonds, with the burst cut from the crash, clip the wash. */}
        <svg:mask id={id('mark')}>
          <svg:g fill="#fff">
            <Diamond cx={5} cy={22} s={6} />
            <Diamond cx={17} cy={18.5} s={9} />
            <Diamond cx={36.5} cy={12.5} s={17} />
          </svg:g>
          <svg:path d={STAR} fill="#000" />
        </svg:mask>
      </svg:defs>
      <svg:rect width="50" height="27" fill={`url(#${id('wash')})`} mask={`url(#${id('mark')})`} />
    </svg:svg>
  )
}

const sameView = (a: View, b: View) =>
  a.name === b.name &&
  (a.name !== 'list' || a.listId === (b as { listId: string }).listId) &&
  (a.name !== 'archive' || a.weekId === (b as { weekId: string }).weekId)

/** A nav row; `dropLoc` accepts todo drops, `pageId` makes the row draggable into folders. */
function NavItem({ view, dropLoc, pageId, children }: { view: View; dropLoc?: Loc; pageId?: string; children?: JSX.ElementChildren }) {
  const { over, dropProps } = todoDrop(dropLoc, false, {}, `nav.${pageId ?? view.name}`)
  return (
    <button
      class={() => 'nav-item' + (sameView(viewAtom(), view) ? ' active' : '') + (over() ? ' drag-over' : '')}
      on:click={() => goView(view)}
      draggable={!!pageId}
      on:dragstart={(e) => {
        if (!pageId || !e.dataTransfer) return
        e.dataTransfer.setData(PAGE_DRAG, pageId)
        e.dataTransfer.effectAllowed = 'move'
      }}
      {...dropProps}
    >
      {children}
    </button>
  )
}

const pageIcon = (kind: PageKind | undefined): IconName =>
  kind === 'journal' ? 'journal' : kind === 'board' ? 'board' : kind === 'gantt' ? 'gantt' : kind === 'social' ? 'social' : 'doc'

/** Where a page row takes dropped items: a document's items, a board's first column; journals and Gantt pages take none. */
const dropLocOf = (page: List): Loc | undefined => {
  const kind = page.kind ?? 'doc'
  if (kind === 'journal' || kind === 'gantt') return undefined
  if (kind === 'board') return page.columns?.length ? { kind: 'column', listId: page.id, columnId: page.columns[0].id } : undefined
  return { kind: 'list', listId: page.id }
}

function PageRow({ page }: { page: () => List }) {
  const p = peek(page)
  return (
    <NavItem view={{ name: 'list', listId: p.id }} dropLoc={dropLocOf(p)} pageId={p.id}>
      <Icon name={pageIcon(p.kind)} />
      <span class="nav-text">{() => page().name}</span>
    </NavItem>
  )
}

/** A page row that follows the page by id; it is rebuilt only when the page's kind changes. */
const PageRowById = ({ id }: { id: string }) => {
  const page = computed(() => dataAtom().lists.find((l) => l.id === id), `pageRow#${id}`)
  return <>{keyed(() => page()?.kind ?? '', () => (page() ? <PageRow page={() => page()!} /> : null), `pageRow#${id}.kind`)}</>
}

function FolderRow({ folder }: { folder: () => Folder }) {
  const id = peek(folder).id
  const pages = computed(() => dataAtom().lists.filter((l) => l.folderId === id), `folder#${id}.pages`)
  const open = atom(true, `folder#${id}.open`)
  const renaming = atom(false, `folder#${id}.renaming`)
  const over = atom(false, `folder#${id}.over`)
  const { slot, dropProps } = rowDrop(id, ':scope > .nav-item')

  return (
    <div class="side-folder">
      <div
        class={() => 'nav-item folder-row' + (over() ? ' drag-over' : '')}
        role="button"
        draggable={() => !renaming()}
        on:dragstart={(e) => {
          if (!e.dataTransfer) return
          e.dataTransfer.setData(FOLDER_DRAG, id)
          e.dataTransfer.effectAllowed = 'move'
        }}
        on:click={() => !renaming() && open.set(!open())}
        on:dblclick={() => renaming.set(true)}
        on:dragover={(e) => {
          if (!e.dataTransfer?.types.includes(PAGE_DRAG)) return
          e.preventDefault()
          e.stopPropagation()
          over.set(true)
        }}
        on:dragleave={() => over.set(false)}
        on:drop={(e) => {
          over.set(false)
          const pageId = e.dataTransfer?.getData(PAGE_DRAG)
          if (!pageId) return
          e.preventDefault()
          e.stopPropagation()
          store.movePageToFolder(pageId, id)
          open.set(true)
        }}
      >
        <span class={() => 'caret' + (open() ? ' open' : '')}>
          <Icon name="chevron" className="" />
        </span>
        <Icon name="folder" />
        {keyed(renaming, (on) =>
          on ? (
            <input
              class="nav-input inline"
              autofocus
              ref={(el: HTMLInputElement) => queueMicrotask(() => el.focus())}
              prop:value={peek(folder).name}
              on:click={(e) => e.stopPropagation()}
              on:input={(e) => store.renameFolder(id, e.currentTarget.value)}
              on:blur={() => renaming.set(false)}
              on:keydown={(e) => (isEnter(e) || e.key === 'Escape') && renaming.set(false)}
            />
          ) : (
            <span class="nav-text" title="Double-click to rename">
              {() => folder().name}
            </span>
          ),
        )}
        <button
          class="remove folder-remove"
          aria-label="Delete folder"
          on:click={(e) => {
            e.stopPropagation()
            const n = pages().length
            if (n === 0 || confirm(`Delete folder “${folder().name}”? Its ${n} pages move back out.`)) store.deleteFolder(id)
          }}
        >
          ×
        </button>
      </div>
      {when(
        open,
        () => (
          <div class="folder-items row-drop" {...dropProps}>
            {() => (pages().length === 0 ? <div class="folder-empty">Drag pages here</div> : null)}
            {each(pages, (_, pageId) => <PageRowById id={pageId} />, `folder#${id}.rows`)}
            <RowLine slot={slot} left={6} />
          </div>
        ),
        `folder#${id}.items`,
      )}
    </div>
  )
}

type PanelKind = PageKind | 'folder'

const PANEL_KINDS: { id: PanelKind; icon: IconName; label: string; desc: string }[] = [
  { id: 'doc', icon: 'doc', label: 'Page', desc: 'Write freely: text, lists & to-dos' },
  { id: 'journal', icon: 'journal', label: 'Journal', desc: 'Dated entries from a template' },
  { id: 'board', icon: 'board', label: 'Board', desc: 'Kanban columns & cards' },
  { id: 'gantt', icon: 'gantt', label: 'Gantt', desc: 'Tasks on a timeline' },
  { id: 'social', icon: 'social', label: 'Social', desc: 'Ideas and drafts over the month ahead' },
  { id: 'folder', icon: 'folder', label: 'Folder', desc: 'Group pages in the sidebar' },
]

function NewPage() {
  const open = atom(false, 'newPage.open')
  const closing = atom(false, 'newPage.closing')
  const kind = atom<PanelKind>('doc', 'newPage.kind')
  const name = atom('', 'newPage.name')
  const top = atom(200, 'newPage.top')
  let button: HTMLButtonElement | undefined

  const openPanel = () => {
    const r = button!.getBoundingClientRect()
    // Keeps the whole panel on screen; it is about 462px tall with the name field at the bottom.
    top.set(Math.max(12, Math.min(r.top - 8, window.innerHeight - 480)))
    kind.set('doc')
    name.set('')
    closing.set(false)
    open.set(true)
  }

  // Fold away, then remove once the exit animation has played.
  const close = () => {
    closing.set(true)
    setTimeout(() => {
      open.set(false)
      closing.set(false)
    }, 140)
  }

  const create = () => {
    const n = name().trim()
    if (!n) return
    if (kind() === 'folder') {
      store.addFolder(n)
    } else {
      const id = store.addList(n, kind() as PageKind)
      goView({ name: 'list', listId: id })
      // Fire-and-forget: new pages get a themed Unsplash cover when a key is set.
      void applyDefaultPageCover(id, n)
    }
    close()
  }

  return (
    <>
      <button
        ref={(el: HTMLButtonElement) => {
          button = el
        }}
        class="nav-item quiet new-page-btn"
        on:click={() => (open() ? close() : openPanel())}
      >
        <Icon name="plus" />
        New page
      </button>
      {when(
        open,
        () => (
          <div
            class={() => 'new-page-panel' + (closing() ? ' closing' : '')}
            style={() => ({ top: `${top()}px` })}
            ref={() => {
              const stopDown = listen(document, 'mousedown', (e) => {
                if (!(e.target as HTMLElement).closest('.new-page-panel, .new-page-btn')) close()
              })
              const stopKey = listen(document, 'keydown', (e) => {
                if (e.key === 'Escape') close()
              })
              return () => {
                stopDown()
                stopKey()
              }
            }}
          >
            <div class="panel-title">New page</div>
            <div class="panel-kinds">
              {PANEL_KINDS.map((k) => (
                <button class={() => 'panel-kind' + (kind() === k.id ? ' sel' : '')} on:click={() => kind.set(k.id)}>
                  <Icon name={k.icon} />
                  <span class="pk-label">{k.label}</span>
                  <span class="pk-desc">{k.desc}</span>
                </button>
              ))}
            </div>
            {/* The template is picked first; the name closes it out, and typing works straight away. */}
            <label class="panel-name">
              <span class="panel-name-hint">…let's give it a name</span>
              <input
                class="text-field panel-name-input"
                ref={(el: HTMLInputElement) => queueMicrotask(() => el.focus())}
                placeholder={() => (kind() === 'folder' ? 'Folder name' : 'Page name')}
                model:value={name}
                on:keydown={(e) => isEnter(e) && create()}
              />
            </label>
            <div class="panel-foot">
              <button class="ghost-btn" on:click={close}>
                Cancel
              </button>
              <button class="primary-btn small" disabled={() => !name().trim()} on:click={create}>
                Create
              </button>
            </div>
          </div>
        ),
        'newPage.panel',
      )}
    </>
  )
}

/** A two- or three-way switch in Settings. */
function Seg<T extends string>({ label, options, value, onPick }: { label: string; options: { id: T; label: string; class?: string }[]; value: () => T; onPick: (v: T) => void }) {
  return (
    <div class="theme-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button class={() => (o.class ? o.class + ' ' : '') + (value() === o.id ? 'active' : '')} on:click={() => onPick(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Sidebar() {
  const settings = computed(() => dataAtom().settings, 'sidebar.settings')
  const archive = computed(() => dataAtom().archive, 'sidebar.archive')
  const tree = computed(() => sidebarOrder(dataAtom()).map((id) => ({ id })), 'sidebar.tree')
  const { slot: treeSlot, dropProps: treeDrop } = rowDrop(undefined, ':scope > .nav-item, :scope > .side-folder')
  const archiveOpen = atom(false, 'sidebar.archiveOpen')
  const calOpen = atom(false, 'sidebar.calOpen')
  const geminiOpen = atom(false, 'sidebar.geminiOpen')
  // Small viewports collapse everything but the logo behind this toggle.
  const menuOpen = atom(false, 'sidebar.menuOpen')
  const syncOpen = atom(false, 'sidebar.syncOpen')
  const settingsOpen = atom(false, 'sidebar.settingsOpen')
  const settingsClosing = atom(false, 'sidebar.settingsClosing')
  // Signing in happens right here in the drawer: the form unfolds under the Sign in button.
  const signInOpen = atom(false, 'sidebar.signInOpen')
  const customAccent = () => isHexColor(settings().accent)

  // The drawer rises from the gear; closing plays the exit animation, then removes it.
  const closeSettings = () => {
    if (!settingsOpen() || settingsClosing()) return
    settingsClosing.set(true)
    setTimeout(() => {
      settingsOpen.set(false)
      settingsClosing.set(false)
      signInOpen.set(false)
    }, 240)
  }
  const toggleSettings = () => {
    if (settingsOpen()) closeSettings()
    else {
      settingsClosing.set(false)
      settingsOpen.set(true)
    }
  }

  // A tool asked for Settings or one of its panels: open it the way the gear would, then clear the request.
  const answerPanelRequest = () =>
    follow(panelRequestAtom, (request) => {
      if (!request) return
      queueMicrotask(() => {
        menuOpen.set(true)
        settingsClosing.set(false)
        settingsOpen.set(true)
        if (request === 'calendar') calOpen.set(true)
        // Signed out, "sync" means signing in, which the drawer does itself; signed in, it is the account panel.
        if (request === 'sync') {
          if (peek(syncAtom).status === 'signed-out') signInOpen.set(true)
          else syncOpen.set(true)
        }
        if (request === 'voice') geminiOpen.set(true)
        panelRequestAtom.set(undefined)
      })
    })

  const drawer = () => (
    <div
      class={() => 'settings-drawer' + (settingsClosing() ? ' closing' : '')}
      role="dialog"
      aria-label="Settings"
      ref={() => {
        const stopDown = listen(document, 'mousedown', (e) => {
          if (!(e.target as HTMLElement).closest('.settings-drawer, .settings-btn, .modal-overlay')) closeSettings()
        })
        const stopKey = listen(document, 'keydown', (e) => {
          if (e.key === 'Escape') closeSettings()
        })
        return () => {
          stopDown()
          stopKey()
        }
      }}
    >
      {/* The account comes first: one big sign-in, or a quiet "logged in" that opens the account panel. */}
      {keyed(
        () => {
          const s = syncAtom().status
          return s === 'unconfigured' ? 'none' : s === 'signed-out' ? (signInOpen() ? 'form' : 'out') : 'in'
        },
        (state) => {
          if (state === 'none') return null
          if (state === 'form') {
            return (
              <div class="settings-group">
                <div class="settings-signin">
                  <div class="panel-title">Sign in</div>
                  <SignInForm compact onDone={() => signInOpen.set(false)} onCancel={() => signInOpen.set(false)} />
                </div>
              </div>
            )
          }
          if (state === 'out') {
            return (
              <div class="settings-group">
                <button class="primary-btn sign-in-btn" on:click={() => signInOpen.set(true)}>
                  Sign in
                </button>
                <span class="account-note">Sync across your devices</span>
              </div>
            )
          }
          return (
            <div class="settings-group">
              <button
                class="ghost-btn account-btn"
                title={() => (syncAtom().email ? `Signed in as ${syncAtom().email}` : 'Signed in')}
                on:click={() => syncOpen.set(true)}
              >
                <span class={() => 'cal-dot' + SYNC_DOT[syncAtom().status]} />
                Logged in
              </button>
            </div>
          )
        },
        'sidebar.account',
      )}
      <div class="settings-group">
        <div class="panel-title">Help</div>
        <button
          class="nav-item quiet cal-link"
          on:click={() => {
            const current = viewAtom()
            // Closing the guide goes back to whatever was open; a guide opened from the guide keeps the first origin.
            goView({ name: 'guide', from: current.name === 'guide' ? current.from : current })
            closeSettings()
          }}
        >
          <Icon name="book" />
          <span class="nav-text">How this works</span>
        </button>
      </div>
      <div class="settings-group">
        <div class="panel-title">Appearance</div>
        <div class="swatches" role="group" aria-label="Accent color">
          {ACCENTS.map((a) => (
            <button
              class={() => 'swatch' + (settings().accent === a.id ? ' active' : '')}
              style={{ background: a.color }}
              aria-label={a.id}
              on:click={() => store.setAccent(a.id)}
            />
          ))}
          {/* Any color: the native picker sits invisibly over a rainbow swatch, which takes the chosen color once set. */}
          <span
            class={() => 'swatch custom' + (customAccent() ? ' active' : '')}
            style={() => ({ background: customAccent() ? settings().accent : undefined })}
            title="Custom color"
          >
            <input
              type="color"
              aria-label="Custom accent color"
              prop:value={() => (customAccent() ? settings().accent : (ACCENTS.find((a) => a.id === settings().accent)?.color ?? '#5b5bd6'))}
              on:input={(e) => store.setAccent(e.currentTarget.value)}
            />
          </span>
        </div>
        <Seg label="Look" options={LOOKS.map((l) => ({ ...l, class: 'look-' + l.id }))} value={() => settings().look ?? 'clean'} onPick={store.setLook} />
        <Seg label="Theme" options={THEMES} value={() => settings().theme} onPick={store.setTheme} />
      </div>
      <div class="settings-group">
        <div class="panel-title">Goal labels</div>
        <Seg label="How items show their goal" options={GOAL_MARKERS} value={() => goalMarkerOf(settings().goalMarker)} onPick={store.setGoalMarker} />
      </div>
      <div class="settings-group">
        <div class="panel-title">Capacity</div>
        <label class="cap-row">
          <span>Hours of work in a weekday</span>
          <input
            class="cap-input"
            type="number"
            min={1}
            max={16}
            step={0.5}
            prop:value={() => String(settings().dayHours ?? DEFAULT_DAY_HOURS)}
            on:change={(e) => {
              const n = Number(e.currentTarget.value)
              if (n >= 1 && n <= 16) store.setDayHours(n === DEFAULT_DAY_HOURS ? undefined : n)
            }}
          />
        </label>
      </div>
      <div class="settings-group">
        <div class="panel-title">Checked off</div>
        <Seg
          label="Where a to-do goes when it is checked off"
          options={[
            { id: 'stay', label: 'Stays put' },
            { id: 'top', label: 'Rises to the top' },
          ]}
          value={() => (settings().doneToTop ? 'top' : 'stay')}
          onPick={(v) => store.setDoneToTop(v === 'top')}
        />
      </div>
      <div class="settings-group">
        <div class="panel-title">Meeting times</div>
        <Seg
          label="Whether imported meetings show their time"
          options={[
            { id: 'shown', label: 'Shown' },
            { id: 'hidden', label: 'Hidden' },
          ]}
          value={() => (settings().hideMeetingTimes ? 'hidden' : 'shown')}
          onPick={(v) => store.setHideMeetingTimes(v === 'hidden')}
        />
      </div>
      <div class="settings-group">
        <div class="panel-title">Connections</div>
        <button class="nav-item quiet cal-link" on:click={() => calOpen.set(true)}>
          <Icon name="sync" />
          <span class="nav-text">Calendar sync</span>
          <span class="cal-provider">
            <span class={() => 'cal-dot' + (settings().calendar ? ' on' : '')} />
            {() => {
              const c = settings().calendar
              return c ? (c.provider === 'google' ? 'Google' : 'Outlook') : 'Off'
            }}
          </span>
        </button>
        <button class="nav-item quiet cal-link" on:click={() => geminiOpen.set(true)}>
          <Icon name="sparkles" />
          <span class="nav-text">Voice &amp; chat</span>
          <span class="cal-provider">
            <span class={() => 'cal-dot' + (settings().geminiKey ? ' on' : '')} />
            {() => (settings().geminiKey ? 'Gemini' : 'Off')}
          </span>
        </button>
      </div>
      <div class="settings-group">
        <button class="ghost-btn drawer-close" on:click={closeSettings}>
          Close settings
        </button>
        <span class="settings-build" title="When the build running here was made">
          Build {buildLabel()}
        </span>
      </div>
    </div>
  )

  return (
    <aside class={() => 'sidebar' + (menuOpen() ? ' open' : '')} ref={answerPanelRequest}>
      <div class="brand">
        <BrandMark />
        <button
          class="menu-toggle"
          aria-label={() => (menuOpen() ? 'Close menu' : 'Open menu')}
          aria-expanded={menuOpen}
          on:click={() => menuOpen.set(!menuOpen())}
        >
          <svg:svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
            <svg:path class="bar-1" d="M3 6h14" />
            <svg:path class="bar-2" d="M3 10h14" />
            <svg:path class="bar-3" d="M3 14h14" />
          </svg:svg>
        </button>
      </div>
      <div
        class="sidebar-menu"
        on:click={(e) => {
          // Choosing a page closes the menu; folders, "New page" and settings keep it open.
          const item = (e.target as HTMLElement).closest('.nav-item')
          if (item && !item.classList.contains('folder') && !item.classList.contains('quiet')) menuOpen.set(false)
        }}
      >
        <div class="sidebar-menu-inner">
          <nav class="nav">
            <NavItem view={{ name: 'week' }} dropLoc={{ kind: 'day', day: 'notes' }}>
              <Icon name="week" />
              <span class="nav-text">This Week</span>
            </NavItem>
            <button
              class="nav-item quiet search-btn"
              on:click={() => {
                // On a phone the menu would otherwise stay open behind the palette and over the result.
                menuOpen.set(false)
                paletteAtom.set(true)
              }}
            >
              <Icon name="search" />
              <span class="nav-text">Search</span>
              <kbd class="nav-kbd" aria-hidden="true">
                ⌘K
              </kbd>
            </button>

            <div
              class="nav-label"
              on:dragover={(e) => {
                if (e.dataTransfer?.types.includes(PAGE_DRAG)) e.preventDefault()
              }}
              on:drop={(e) => {
                // Dropped on the heading: a page goes to the top of the list, out of any folder.
                const id = e.dataTransfer?.getData(PAGE_DRAG)
                if (id) store.moveSidebarItem(id, undefined, 0)
              }}
            >
              Pages
            </div>
            <div class="page-tree row-drop" {...treeDrop}>
              {each(
                tree,
                (_, id) =>
                  peek(dataAtom).folders.some((f) => f.id === id) ? (
                    <FolderRow folder={() => dataAtom().folders.find((f) => f.id === id) ?? { id, name: '' }} />
                  ) : (
                    <PageRowById id={id} />
                  ),
                'sidebar.tree',
              )}
              <RowLine slot={treeSlot} left={0} />
            </div>
            <NewPage />

            <button class="nav-item folder" aria-expanded={archiveOpen} on:click={() => archiveOpen.set(!archiveOpen())}>
              <span class={() => 'caret' + (archiveOpen() ? ' open' : '')}>
                <Icon name="chevron" className="" />
              </span>
              <span class="nav-text">Weekly Archive</span>
              {() => (archive().length > 0 ? <span class="nav-count">{archive().length}</span> : null)}
            </button>
            {when(
              archiveOpen,
              () => (
                <div class="folder-items">
                  {() => (archive().length === 0 ? <div class="folder-empty">Nothing archived yet</div> : null)}
                  {each(
                    archive,
                    (week, id) => (
                      <NavItem view={{ name: 'archive', weekId: id }}>
                        <span class="nav-text">{() => `Week of ${formatWeekShort(week().start)}`}</span>
                      </NavItem>
                    ),
                    'sidebar.archive',
                  )}
                </div>
              ),
              'sidebar.archiveItems',
            )}
          </nav>

          <footer class="sidebar-foot">
            <button
              class={() => 'nav-item quiet settings-btn' + (settingsOpen() && !settingsClosing() ? ' open' : '')}
              aria-expanded={settingsOpen}
              on:click={toggleSettings}
            >
              <Icon name="gear" />
              <span class="nav-text">Settings</span>
            </button>
          </footer>
          {when(settingsOpen, drawer, 'sidebar.drawer')}
        </div>
      </div>
      {when(calOpen, () => <CalendarSettings onClose={() => calOpen.set(false)} />, 'sidebar.cal')}
      {when(syncOpen, () => <AccountSettings onClose={() => syncOpen.set(false)} />, 'sidebar.sync')}
      {when(geminiOpen, () => <AssistantSettings onClose={() => geminiOpen.set(false)} />, 'sidebar.gemini')}
    </aside>
  )
}
