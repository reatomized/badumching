import type { Block } from '#entities/planner'
import type { JSX } from '@reatom/jsx'

import { atom, computed, peek, type Computed, wrap } from '@reatom/core'

import { focusAtom, store, type Loc, parseClipboard } from '#entities/planner'
import { m } from '#paraglide/messages.js'
import { placeCaret } from '#shared/lib'
import { follow, keyed } from '#shared/ui'

export const emptyRows = (r: number, c: number): string[][] =>
	Array.from({ length: r }, () => Array.from({ length: c }, () => ''))

/**
 * A light table: cells you type in, Tab to move along (a new row past the last cell), and a small
 * strip of row/column tools while a cell has the caret.
 */
export function TableBlock({
	block,
	loc,
	parentId,
}: {
	block: Computed<Block>
	loc?: Loc | undefined
	parentId?: string | undefined
}) {
	const id = peek(block).id
	const rowsOf = (b: Block) => (b.rows?.length ? b.rows : emptyRows(2, 2))
	const rows = computed(() => rowsOf(block()), `table#${id}.rows`)
	const readOnly = !loc
	const at = atom<{ r: number; c: number } | null>(null, `table#${id}.at`)
	let host: HTMLElement | undefined
	// Cell to put the caret in once the rows have been redrawn.
	let pending: { r: number; c: number } | null = null

	const cell = (r: number, c: number) =>
		host?.querySelector<HTMLElement>(`.cell[data-r="${r}"][data-c="${c}"]`)
	const focusCell = (r: number, c: number, end = false) => {
		const el = cell(r, c)
		if (el) placeCaret(el, end ? 'end' : 0)
	}

	const setRows = (next: string[][]) => loc && store.updateBlock(loc, id, { rows: next }, parentId)
	const width = () => peek(rows)[0]?.length ?? 0

	const insertRow = (after: number) => {
		const next = [...peek(rows)]
		next.splice(
			after + 1,
			0,
			Array.from({ length: width() }, () => ''),
		)
		pending = { r: after + 1, c: at()?.c ?? 0 }
		setRows(next)
	}
	const insertCol = (after: number) => {
		pending = { r: at()?.r ?? 0, c: after + 1 }
		setRows(peek(rows).map((row) => [...row.slice(0, after + 1), '', ...row.slice(after + 1)]))
	}
	const removeTable = () => loc && store.deleteBlock(loc, id, parentId)
	const deleteRow = (r: number) => {
		const all = peek(rows)
		if (all.length <= 1) return removeTable()
		pending = { r: Math.min(r, all.length - 2), c: at()?.c ?? 0 }
		setRows(all.filter((_, i) => i !== r))
	}
	const deleteCol = (c: number) => {
		if (width() <= 1) return removeTable()
		pending = { r: at()?.r ?? 0, c: Math.min(c, width() - 2) }
		setRows(peek(rows).map((row) => row.filter((_, i) => i !== c)))
	}

	const onInput = (r: number, c: number, el: HTMLElement) =>
		setRows(
			peek(rows).map((row, i) => (i === r ? row.map((v, j) => (j === c ? el.innerHTML : v)) : row)),
		)

	const onKeyDown = (e: KeyboardEvent, r: number, c: number) => {
		if (e.key !== 'Tab') return
		e.preventDefault()
		const w = width()
		const height = peek(rows).length
		if (e.shiftKey) {
			if (c > 0) focusCell(r, c - 1, true)
			else if (r > 0) focusCell(r - 1, w - 1, true)
		} else if (c < w - 1) focusCell(r, c + 1, true)
		else if (r < height - 1) focusCell(r + 1, 0, true)
		else insertRow(r)
	}

	// A cell takes one run of text: pasted lines stack inside it.
	const onPaste = (e: ClipboardEvent) => {
		e.preventDefault()
		if (!e.clipboardData) return
		const html = parseClipboard(e.clipboardData)
			.map((p) =>
				p.type === 'table' ? (p.rows ?? []).map((row) => row.join(' · ')).join('<br>') : p.text,
			)
			.filter(Boolean)
			.join('<br>')
		if (html) document.execCommand('insertHTML', false, html)
	}

	// The grid is rebuilt when its shape or header changes; cell text follows the document in place.
	const shape = () => {
		const b = block()
		const all = rowsOf(b)
		return `${all.length}x${all[0]?.length ?? 0}${b.header ? 'h' : ''}`
	}

	return (
		<div
			ref={(el: HTMLElement) => {
				host = el
				return follow(focusAtom, (focus) => {
					if (focus?.id !== id) return
					queueMicrotask(
						wrap(() => {
							focusCell(0, 0)
							focusAtom.set(null)
						}),
					)
				})
			}}
			class={() => 'table-wrap' + (at() ? ' active' : '')}
			on:focusout={(e) => {
				const to = e.relatedTarget
				if (!(to instanceof Node) || !host?.contains(to)) at.set(null)
			}}
		>
			{() => {
				const a = at()
				if (!a || readOnly) return null
				return (
					<div class="table-tools" on:mousedown={(e) => e.preventDefault()}>
						<button on:click={() => insertRow(a.r)}>{m.blocks_row()}</button>
						<button on:click={() => insertCol(a.c)}>{m.blocks_column()}</button>
						<button on:click={() => deleteRow(a.r)}>{m.blocks_delete_row()}</button>
						<button on:click={() => deleteCol(a.c)}>{m.blocks_delete_column()}</button>
						<button
							class={() => (block().header ? 'on' : '')}
							on:click={() => store.updateBlock(loc, id, { header: !peek(block).header }, parentId)}
						>
							{m.blocks_header_row()}
						</button>
						<button class="danger" on:click={removeTable}>
							{m.blocks_delete_table()}
						</button>
					</div>
				)
			}}
			<div class="table-scroll">
				{keyed(shape, () => {
					const b = peek(block)
					const grid = rowsOf(b)
					queueMicrotask(() => {
						if (!pending) return
						focusCell(pending.r, pending.c)
						pending = null
					})
					return (
						<table class={'doc-table' + (b.header ? ' has-header' : '')}>
							<tbody>
								{grid.map((row, r) => (
									<tr>
										{row.map((_, c) => {
											const props = {
												class: 'cell',
												'data-r': r,
												'data-c': c,
												contenteditable: readOnly ? 'false' : 'true',
												ref: (el: HTMLElement) =>
													follow(
														() => rows()[r]?.[c] ?? '',
														(html) => {
															if (document.activeElement !== el && el.innerHTML !== html)
																el.innerHTML = html
														},
													),
												'on:focus': () => at.set({ r, c }),
												'on:input': (e: Event) => onInput(r, c, e.currentTarget as HTMLElement),
												'on:keydown': (e: KeyboardEvent) => onKeyDown(e, r, c),
												'on:paste': onPaste,
											} as unknown as JSX.IntrinsicElements['td']
											return b.header && r === 0 ? <th {...props} /> : <td {...props} />
										})}
									</tr>
								))}
							</tbody>
						</table>
					)
				})}
			</div>
		</div>
	)
}
