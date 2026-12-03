import { atom, type Atom } from '@reatom/core'
import type { JSX } from '@reatom/jsx'
import { dismissable } from './dismiss'
import { when } from './each'

export const MoreIcon = () => (
  <svg:svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">
    <svg:circle cx="3" cy="8" r="1.4" />
    <svg:circle cx="8" cy="8" r="1.4" />
    <svg:circle cx="13" cy="8" r="1.4" />
  </svg:svg>
)

/**
 * A ⋯ button with a popup menu, closed by a press outside or Escape. `items` gets a `pick` that
 * closes the menu before it runs the chosen action.
 */
export function MoreMenu({
  label,
  buttonClass,
  menuClass = 'head-menu',
  title,
  open = atom(false, 'moreMenu.open'),
  items,
}: {
  label: string
  buttonClass: () => string
  menuClass?: string
  title?: () => string | undefined
  open?: Atom<boolean>
  items: (pick: (fn: () => void) => () => void) => JSX.ElementChildren
}) {
  const pick = (fn: () => void) => () => {
    open.set(false)
    fn()
  }
  return (
    <div class="more-wrap" ref={(el: HTMLElement) => dismissable(el, open)}>
      <button
        class={() => buttonClass() + (open() ? ' open' : '')}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        title={title}
        on:click={() => open.set(!open())}
      >
        <MoreIcon />
      </button>
      {when(
        open,
        () => (
          <div class={menuClass} role="menu">
            {items(pick)}
          </div>
        ),
        `${label}.menu`,
      )}
    </div>
  )
}
