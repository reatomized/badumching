import { store } from '#entities/planner'
import { m } from '#paraglide/messages.js'
import { isEnter } from '#shared/lib'
import { editableText, type Source } from '#shared/ui'

const PLACEHOLDER = m.week_set_an_intention_for_the()

/** One editable line under the week title: what this week is for. Plain text, saved as you type. */
export function Intention({
	text,
	readOnly = false,
}: {
	text: Source<string | undefined>
	readOnly?: boolean | undefined
}) {
	if (readOnly) return <>{() => (text() ? <p class="week-intention">{text()}</p> : null)}</>

	return (
		<p
			// The line owns its text while focused; store changes (sync, undo) land once it is not.
			ref={(el: HTMLElement) => editableText(el, () => text() ?? '', 'text')}
			class="week-intention"
			contenteditable="true"
			role="textbox"
			aria-label={m.week_intention_for_the_week()}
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
				document.execCommand(
					'insertText',
					false,
					(e.clipboardData?.getData('text/plain') ?? '').replace(/\s+/g, ' '),
				)
			}}
		/>
	)
}
