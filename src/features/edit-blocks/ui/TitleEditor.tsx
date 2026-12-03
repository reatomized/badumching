import { asOneBlock } from '#entities/planner'
import { m } from '#paraglide/messages.js'
import { isEnter } from '#shared/lib'
import { editableText, type Source } from '#shared/ui'

/**
 * A block's text as a large title, editable in place: a post or a card opened into its own window.
 * Enter moves on to whatever comes next (the notes) rather than breaking the line, and a paste of
 * several lines stays one text with line breaks.
 */
export function TitleEditor({
	html,
	onChange,
	onEnter,
	label = m.blocks_idea(),
	placeholder = m.blocks_untitled_idea(),
}: {
	html: Source<string>
	onChange: (html: string) => void
	onEnter: () => void
	label?: string | undefined
	placeholder?: string | undefined
}) {
	return (
		<div
			ref={(el: HTMLElement) => editableText(el, html)}
			class="block-text idea-title"
			contenteditable="true"
			role="textbox"
			aria-label={label}
			data-placeholder={placeholder}
			on:input={(e) => onChange(e.currentTarget.innerHTML)}
			on:keydown={(e) => {
				if (isEnter(e)) {
					e.preventDefault()
					onEnter()
				}
			}}
			on:paste={(e) => {
				e.preventDefault()
				const one = e.clipboardData && asOneBlock(e.clipboardData)
				if (one) document.execCommand('insertHTML', false, one)
			}}
		/>
	)
}
