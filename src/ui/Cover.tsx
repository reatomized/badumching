import { atom } from '@reatom/core'
import type { CoverCredit } from '../lib/types'
import { dataAtom } from '../lib/store'
import { trackUnsplashUse } from '../lib/unsplash'
import { COVER, optimizeImage } from '../lib/images'
import { UnsplashPicker } from './UnsplashPicker'
import { MoreMenu } from './Menu'
import { when } from './each'
import type { Source } from './dom'

const read = <T,>(source: Source<T>): T => (source as () => T)()

/** What a view can do to its cover from its own menu. */
export interface CoverHandle {
  upload(): void
  unsplash(): void
  reposition(): void
  remove(): void
}

interface Props {
  cover: Source<string | undefined>
  /** Vertical crop, 0–100; only meaningful with a cover image. */
  pos: Source<number>
  credit: Source<CoverCredit | undefined>
  /** Seed for the Unsplash search, e.g. the page name. */
  searchHint?: Source<string>
  onCover(cover?: string, credit?: CoverCredit): void
  onPos(pos: number): void
  /** Hide the banner entirely; the view offers an "Add cover" button to undo. */
  onHide(): void
  /** Filled in with the cover's actions, for the view's own menu. */
  handle?: Partial<CoverHandle>
}

/** Page cover: accent gradient placeholder, upload, Unsplash, reposition-by-drag, remove. The
 *  actions live in a ⋯ menu that appears on hover, and a view can drive them through `handle`. */
export function Cover({ cover, pos: savedPos, credit, searchHint, onCover, onPos, onHide, handle }: Props) {
  let fileInput: HTMLInputElement | undefined
  const unsplashOpen = atom(false, 'cover.unsplashOpen')
  // Non-null while in reposition mode; committed on Save, discarded on Cancel.
  const draftPos = atom<number | null>(null, 'cover.draftPos')
  let drag: { startY: number; startPos: number; height: number } | null = null
  /** A new cover is being prepared: a sheen sweeps the banner until it lands. */
  const busy = atom(false, 'cover.busy')
  const repositioning = () => draftPos() !== null
  const pos = () => draftPos() ?? read(savedPos)

  if (handle) {
    handle.upload = () => fileInput?.click()
    handle.unsplash = () => unsplashOpen.set(true)
    handle.reposition = () => draftPos.set(read(savedPos))
    handle.remove = () => onCover(undefined)
  }

  return (
    <div
      class={() => 'cover' + (read(cover) ? '' : ' placeholder') + (repositioning() ? ' repositioning' : '') + (busy() ? ' busy' : '')}
      style={() => {
        const c = read(cover)
        return c ? { 'background-image': `url(${c})`, 'background-position-y': `${pos()}%` } : { 'background-image': undefined, 'background-position-y': undefined }
      }}
      on:pointerdown={(e) => {
        if (!repositioning()) return
        drag = { startY: e.clientY, startPos: pos(), height: e.currentTarget.clientHeight }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      on:pointermove={(e) => {
        if (!repositioning() || !drag) return
        const dy = e.clientY - drag.startY
        const next = drag.startPos - (dy / drag.height) * 100
        draftPos.set(Math.max(0, Math.min(100, next)))
      }}
      on:pointerup={() => {
        drag = null
      }}
    >
      {() => (repositioning() ? <span class="cover-hint">Drag to reposition</span> : null)}
      {() => {
        const cr = read(credit)
        if (!read(cover) || !cr || repositioning()) return null
        return (
          <a class="cover-credit" href={cr.url} target="_blank" rel="noreferrer" on:pointerdown={(e) => e.stopPropagation()}>
            Photo: {cr.name} / Unsplash
          </a>
        )
      }}
      {/* Keep button presses out of the drag handler — capturing the pointer on the cover would swallow the buttons' click events. */}
      <div class="cover-actions" on:pointerdown={(e) => e.stopPropagation()}>
        {when(
          repositioning,
          () => (
            <>
              <button
                on:click={() => {
                  onPos(pos())
                  draftPos.set(null)
                }}
              >
                Save position
              </button>
              <button on:click={() => draftPos.set(null)}>Cancel</button>
            </>
          ),
          'cover.reposition',
        )}
        {when(
          () => !repositioning(),
          () => (
            <MoreMenu
              label="Cover options"
              buttonClass={() => 'cover-more'}
              menuClass="head-menu cover-menu"
              items={(pick) => (
                <>
                  <button role="menuitem" on:click={pick(() => fileInput?.click())}>
                    {() => (read(cover) ? 'Change cover' : 'Upload a cover')}
                  </button>
                  <button role="menuitem" on:click={pick(() => unsplashOpen.set(true))}>
                    Pick from Unsplash
                  </button>
                  {() =>
                    read(cover) ? (
                      <>
                        <button role="menuitem" on:click={pick(() => draftPos.set(read(savedPos)))}>
                          Reposition
                        </button>
                        <button role="menuitem" on:click={pick(() => onCover(undefined))}>
                          Remove
                        </button>
                      </>
                    ) : null
                  }
                  <button role="menuitem" on:click={pick(onHide)}>
                    Hide cover
                  </button>
                </>
              )}
            />
          ),
          'cover.menu',
        )}
      </div>
      <input
        ref={(el: HTMLInputElement) => {
          fileInput = el
        }}
        type="file"
        accept="image/*"
        hidden
        on:change={(e) => {
          const input = e.currentTarget
          const file = input.files?.[0]
          if (file) {
            busy.set(true)
            void optimizeImage(file, COVER)
              .then((url) => onCover(url))
              .finally(() => busy.set(false))
          }
          input.value = ''
        }}
      />
      {when(
        unsplashOpen,
        () => (
          <UnsplashPicker
            initialQuery={searchHint ? read(searchHint) : undefined}
            onClose={() => unsplashOpen.set(false)}
            onPick={(photo) => {
              const key = dataAtom().settings.unsplashKey
              if (key) trackUnsplashUse(key, photo)
              onCover(photo.regular, photo.credit)
              unsplashOpen.set(false)
            }}
          />
        ),
        'cover.unsplash',
      )}
    </div>
  )
}
