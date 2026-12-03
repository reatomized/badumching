import { noticeAtom, store } from '../lib/store'
import { follow } from './dom'

/** Bottom-center notice: a deletion with a way back for anyone who does not reach for ⌘Z, or a notice with its own action. */
export function Toast() {
  const dismiss = () => noticeAtom.set(null)
  return (
    <div
      ref={() => {
        let timer = 0
        const stop = follow(noticeAtom, (notice) => {
          window.clearTimeout(timer)
          // An offered action stays up longer than an undo.
          if (notice) timer = window.setTimeout(dismiss, notice.action ? 15000 : 6000)
        })
        return () => {
          stop()
          window.clearTimeout(timer)
        }
      }}
      style={{ display: 'contents' }}
    >
      {() => {
        const notice = noticeAtom()
        if (!notice) return null
        return (
          <div class="toast" role="status">
            <span class="toast-text">{notice.text}</span>
            {notice.action ? (
              <button class="toast-undo" on:click={notice.action.run}>
                {notice.action.label}
              </button>
            ) : (
              <button class="toast-undo" on:click={() => store.undo()}>
                Undo
              </button>
            )}
            <button class="toast-close" aria-label="Dismiss" on:click={dismiss}>
              ×
            </button>
          </div>
        )
      }}
    </div>
  )
}
