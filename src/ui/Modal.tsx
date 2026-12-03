import type { JSX } from '@reatom/jsx'

/**
 * A window that takes over the page: a native `<dialog>` opened modally, so the browser makes the
 * rest of the page inert, keeps Tab inside, closes on Escape (and the back gesture on phones) and
 * announces it as a dialog. The dialog element is the dimmed overlay itself; the window is its child,
 * so a press on the dimmed part is a press outside. Closing is the caller's: it removes the modal.
 */
export function Modal({
  className = 'modal-overlay',
  label,
  onClose,
  canDismiss,
  press = 'click',
  children,
}: {
  /** The overlay's class: it carries the dimming and the placement of the window inside it. */
  className?: string
  /** What a screen reader calls the window. */
  label: string
  onClose(): void
  /** Escape closes the window unless this says no (a picker inside is open and takes the key itself). */
  canDismiss?(): boolean
  /** Which half of a press outside closes it. Windows with text to select close on the press, not the release. */
  press?: 'click' | 'mousedown'
  children?: JSX.ElementChildren
}) {
  const own = (e: Event) => e.target === e.currentTarget
  const outside = (e: Event) => {
    if (own(e)) onClose()
  }
  return (
    <dialog
      class={className}
      aria-label={label}
      ref={(dialog: HTMLDialogElement) => {
        let opener: Element | null = null
        if (!dialog.open) {
          // A field that asked for focus as it mounted keeps it: opening would hand focus to the first control instead.
          const wanted = dialog.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null
          if (!wanted) opener = document.activeElement
          dialog.showModal()
          wanted?.focus()
        }
        return () => {
          // The window goes away by unmounting, so the browser's own return of focus never runs: do it here,
          // once the dialog has left the page (until then everything outside it is still inert).
          queueMicrotask(() => {
            if (opener instanceof HTMLElement && opener.isConnected && !dialog.isConnected) opener.focus()
          })
        }
      }}
      // Escape or the back gesture. A file picker dismissed inside the window fires `cancel` too, and is not a request to close.
      on:cancel={(e) => {
        if (!own(e)) return
        e.preventDefault()
        if (!canDismiss || canDismiss()) onClose()
      }}
      // The browser closed it regardless (a second Escape is not ours to refuse): follow suit.
      on:close={(e) => own(e) && onClose()}
      on:click={press === 'click' ? outside : undefined}
      on:mousedown={press === 'mousedown' ? outside : undefined}
    >
      {children}
    </dialog>
  )
}
