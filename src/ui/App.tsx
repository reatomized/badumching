import { peek } from '@reatom/core'
import { assistantOpenAtom, dataAtom, paletteAtom, reviewOpenAtom, store } from '../lib/store'
import { viewAtom } from '../lib/routes'
import { importWeekMeetings } from '../lib/calendar'
import { hasHeavyImages, slimEmbedded } from '../lib/covers'
import { pendingReview } from '../lib/week'
import { isReviewSnoozed } from '../lib/review'
import { ACCENTS, isHexColor } from '../lib/accents'
import { all, follow, listen } from './dom'
import { keyed } from './each'
import { Sidebar } from './Sidebar'
import { WeekView } from './WeekView'
import { ListViewByKind } from './ListView'
import { ArchiveView } from './ArchiveView'
import { GuideView } from './GuideView'
import { WeekCelebration } from './WeekCelebration'
import { ReviewView } from './ReviewView'
import { CommandPalette } from './CommandPalette'
import { FormatToolbar } from './FormatToolbar'
import { SelectionBar } from './SelectionBar'
import { Marquee } from './Marquee'
import { WebMcpTools } from './WebMcpTools'
import { Toast } from './Toast'
import { HandoffSheet } from './Handoff'
import { Assistant } from './Assistant'

/** The orange of the app icon; the tab icon uses it too. The in-app mark keeps following the accent. */
const BRAND = '#f97316'

/** The app icon as an SVG data URL for the tab: the orange mark on its dark tile, whatever the theme. */
function favicon(): string {
  const dia = (cx: number, cy: number, s: number, extra = '') =>
    `<rect x="${cx - s / 2}" y="${cy - s / 2}" width="${s}" height="${s}" rx="${s * 0.12}" transform="rotate(45 ${cx} ${cy})"${extra}/>`
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">` +
    `<mask id="c"><rect width="40" height="40" fill="#fff"/><path d="M27.5 8.5Q28.6 12.9 33 14Q28.6 15.1 27.5 19.5Q26.4 15.1 22 14Q26.4 12.9 27.5 8.5Z" fill="#000"/></mask>` +
    `<rect width="40" height="40" rx="9" fill="#141311"/>` +
    `<g transform="translate(4.4 4.4) scale(0.78)" fill="${BRAND}">${dia(6, 34, 5.5)}${dia(15.5, 28, 8)}${dia(27.5, 14, 15, ' mask="url(#c)"')}</g></svg>`
  return 'data:image/svg+xml,' + encodeURIComponent(svg)
}

/** A focused element whose own undo stack should handle ⌘Z: text fields and editable blocks. */
function isTypingTarget(el: Element | null): boolean {
  if (!el) return false
  const h = el as HTMLElement
  if (h.isContentEditable || h.tagName === 'TEXTAREA') return true
  if (h.tagName !== 'INPUT') return false
  return !/^(checkbox|radio|button|submit|range|color)$/.test((h as HTMLInputElement).type)
}

/** Global keys: Escape clears a selection, ⌘J voice and chat, ⌘K search, ⌘Z / ⇧⌘Z undo and redo. */
const onKey = (e: KeyboardEvent) => {
  if (e.key === 'Escape') store.clearSelection()
  const mod = (e.metaKey || e.ctrlKey) && !e.altKey
  const key = e.key.toLowerCase()
  if (mod && !e.shiftKey && key === 'j') {
    e.preventDefault()
    assistantOpenAtom.set(!assistantOpenAtom())
    return
  }
  // ⌘K opens search, unless text is selected in an editor: then the format toolbar (or a page's
  // toolbar) makes a link, and the palette must not swallow the URL as a search.
  if (mod && !e.shiftKey && key === 'k') {
    if (document.querySelector('.fmt-bar')) return
    const sel = window.getSelection()
    if (sel && !sel.isCollapsed && isTypingTarget(document.activeElement)) return
    e.preventDefault()
    paletteAtom.set(!paletteAtom())
    return
  }
  if (mod && key === 'z') {
    if (paletteAtom()) return
    if (isTypingTarget(document.activeElement) && store.lastChangeWasTyping()) return
    e.preventDefault()
    if (e.shiftKey) store.redo()
    else store.undo()
  }
}

/** Multi-block selection clears on any press away from the handles and menus. */
const onDown = (e: MouseEvent) => {
  if (e.shiftKey || e.metaKey || e.ctrlKey) return
  // A press on an already-selected row is the start of dragging the group; keep the selection.
  if (!(e.target as HTMLElement).closest('.grip, .slash-menu, .select-bar, .block-row.selected')) store.clearSelection()
}

/**
 * A tab left open into a new week rolls over on its own: checked every minute and whenever the tab
 * comes back into view, so the review is up by the time anyone looks. A rollover also fetches the
 * new week's meetings.
 */
function watchRollover() {
  const check = () => {
    if (!store.rolloverNow()) return
    if (dataAtom().settings.calendar) void importWeekMeetings(false)
  }
  const timer = window.setInterval(check, 60_000)
  return all(listen(document, 'visibilitychange', check), listen(window, 'focus', check), () => window.clearInterval(timer))
}

/**
 * Pictures heavier than the screen needs (pasted in whole, or from before there was a budget) are
 * re-encoded a moment after they land, outside the undo history.
 */
function slimPictures() {
  let timer = 0
  let busy = false
  const slim = async () => {
    if (busy) return
    const data = peek(dataAtom)
    if (!hasHeavyImages(data)) return
    busy = true
    try {
      const next = await slimEmbedded(data)
      if (next && peek(dataAtom) === data) store.houseKeep(next)
    } finally {
      busy = false
    }
  }
  return all(
    follow(dataAtom, () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => void slim(), 1500)
    }),
    () => window.clearTimeout(timer),
  )
}

/** The look, accent, theme and tab icon follow Settings. */
function applyAppearance() {
  return follow(
    () => dataAtom().settings,
    (settings) => {
      const root = document.documentElement
      // `accent` is a preset id, or a custom #rrggbb picked from the color input.
      const preset = ACCENTS.find((a) => a.id === settings.accent)
      const color = preset?.color ?? (isHexColor(settings.accent) ? settings.accent : '#5b5bd6')
      root.dataset.accent = preset ? preset.id : 'custom'
      if (preset) root.style.removeProperty('--accent')
      else root.style.setProperty('--accent', color)
      if (settings.theme === 'system') delete root.dataset.theme
      else root.dataset.theme = settings.theme
      root.dataset.look = settings.look ?? 'clean'
      root.dataset.meetingTimes = settings.hideMeetingTimes ? 'hidden' : 'shown'
      document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.setAttribute('href', favicon())
      // Installed as an app, the window chrome takes the page's own paper color, whichever theme is on.
      const bg = getComputedStyle(root).getPropertyValue('--bg').trim()
      if (bg) document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', bg))
    },
    'appearance',
  )
}

/** A week was archived and not yet reviewed, however that happened: the review floats up, unless "Later" was pressed today. */
const offerReview = () =>
  follow(
    () => pendingReview(dataAtom())?.id ?? null,
    (pendingId) => {
      if (pendingId && !isReviewSnoozed(pendingId)) queueMicrotask(() => reviewOpenAtom.set(true))
    },
    'offerReview',
  )

/** The shell: the sidebar, the view the address names, and everything that floats over it. */
export function App() {
  // New week (or first run after connecting): try a silent meeting import. If it needs a sign-in
  // click, the week's menu offers it instead.
  const cfg = peek(dataAtom).settings.calendar
  if (cfg && cfg.lastImport !== peek(dataAtom).week.start) void importWeekMeetings(false)

  return (
    <div
      class={() => 'app' + (assistantOpenAtom() ? ' assistant-open' : '')}
      ref={() =>
        all(listen(document, 'keydown', onKey), listen(document, 'mousedown', onDown), watchRollover(), slimPictures(), applyAppearance(), offerReview())
      }
    >
      <Sidebar />
      <main class="content">
        {keyed(
          () => {
            const v = viewAtom()
            return v.name === 'list' ? `list:${v.listId}` : v.name === 'archive' ? `archive:${v.weekId}` : v.name
          },
          (key) => {
            if (key.startsWith('list:')) return <ListViewByKind listId={key.slice(5)} />
            if (key.startsWith('archive:')) return <ArchiveView weekId={key.slice(8)} />
            if (key === 'guide') return <GuideView />
            return <WeekView />
          },
          'app.view',
        )}
      </main>
      <FormatToolbar />
      <SelectionBar />
      <Marquee />
      <ReviewView />
      <Toast />
      <HandoffSheet />
      <WeekCelebration />
      <CommandPalette />
      <WebMcpTools />
      <Assistant />
    </div>
  )
}
