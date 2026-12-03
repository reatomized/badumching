import { store } from '../lib/store'
import { isEnter } from '../lib/keys'
import { editableText, type Source } from './dom'

const PLACEHOLDER = 'Set an intention for the week…'

/** One editable line under the week title: what this week is for. Plain text, saved as you type. */
export function Intention({ text, readOnly = false }: { text: Source<string | undefined>; readOnly?: boolean }) {
  if (readOnly) return <>{() => (text() ? <p class="week-intention">{text()}</p> : null)}</>

  return (
    <p
      // The line owns its text while focused; store changes (sync, undo) land once it is not.
      ref={(el: HTMLElement) => editableText(el, () => text() ?? '', 'text')}
      class="week-intention"
      contenteditable="true"
      role="textbox"
      aria-label="Intention for the week"
      data-placeholder={PLACEHOLDER}
      spellcheck={true}
      on:input={(e) => store.setIntention(e.currentTarget.textContent ?? '')}
      on:keydown={(e) => {
        if (isEnter(e) || e.key === 'Escape') {
          e.preventDefault()
          e.currentTarget.blur()
        }
      }}
      on:blur={(e) => {
        const el = e.currentTarget
        const clean = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
        if (el.textContent !== clean) el.textContent = clean
        store.setIntention(clean)
      }}
      on:paste={(e) => {
        // One line of plain text, whatever was copied.
        e.preventDefault()
        document.execCommand('insertText', false, (e.clipboardData?.getData('text/plain') ?? '').replace(/\s+/g, ' '))
      }}
    />
  )
}
