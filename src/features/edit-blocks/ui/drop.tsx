import type { Block } from '#entities/planner'

import { atom, type Atom } from '@reatom/core'

import { dataAtom, findBlock, patchEach, store, type BlockRef, type Loc } from '#entities/planner'

export const DRAG_TYPE = 'application/x-badumching-todo'

/** Where the pointer took hold of the row being dragged, from its left edge; a drop reads depth from it. */
export const dragGrab = { dx: 0 }

/**
 * Where in a container a drop would land: the slot (and the block whose children it is in, when
 * nested), and the line to draw there, in the container's pixels.
 */
interface DropSlot {
	index: number
	parentId?: string | undefined
	top: number
	left: number
	width: number
}

/** How far each level of nesting sits in from the one above (`.nest-children` margin + padding). */
const INDENT = 23

interface Row {
	li: HTMLElement
	id: string
	depth: number
	/** The row's own line, without whatever is nested under it. */
	line: DOMRect
	/** Ancestor rows from the top level down to this one. */
	chain: HTMLElement[]
}

const rowRef = (li: HTMLElement) => JSON.parse(li.dataset['ref']!) as BlockRef

/** Every row of a list in reading order, nested ones included, with where each sits. */
function rowsOf(list: HTMLElement, nested: boolean): Row[] {
	const lis = nested
		? [...list.querySelectorAll<HTMLElement>('li.block[data-ref]')]
		: [...list.querySelectorAll<HTMLElement>(':scope > li.block[data-ref]')]
	return lis.map((li) => {
		const chain: HTMLElement[] = []
		for (
			let el: HTMLElement | null = li;
			el && list.contains(el);
			el = el.parentElement?.closest<HTMLElement>('li.block[data-ref]') ?? null
		) {
			chain.unshift(el)
		}
		const line = (
			li.querySelector<HTMLElement>(':scope > .block-row') ?? li
		).getBoundingClientRect()
		return { li, id: rowRef(li).id, depth: chain.length - 1, line, chain }
	})
}

/** The rows beside one, in order. */
const siblingRows = (li: HTMLElement) =>
	[...(li.parentElement?.children ?? [])].filter((el): el is HTMLElement =>
		el.matches('li.block[data-ref]'),
	)

/**
 * The slot under the pointer. Flat lists count the top-level rows whose middle is above it. With
 * `nested`, the pointer's height picks the row above, and how far right the dragged row now sits
 * picks how deep it goes: level with that row, further out, or in under it as its first child.
 */
function slotAt(
	container: HTMLElement,
	x: number,
	y: number,
	nested: boolean,
): DropSlot | undefined {
	const list = container.querySelector<HTMLElement>('.todos')
	if (!list) return undefined
	const rows = rowsOf(list, nested)
	if (!rows.length) return undefined
	const box = container.getBoundingClientRect()
	const listBox = list.getBoundingClientRect()
	let i = 0
	while (i < rows.length && y > rows[i]!.line.top + rows[i]!.line.height / 2) i++
	const above = rows[i - 1]
	const below = rows[i]
	const at = (edge: number, depth: number, index: number, parentId?: string): DropSlot => ({
		index,
		parentId,
		top: edge - box.top - container.clientTop,
		left: listBox.left + depth * INDENT - box.left - container.clientLeft,
		width: listBox.width - depth * INDENT,
	})
	if (!nested || !above)
		return at(below ? below.line.top : above!.li.getBoundingClientRect().bottom, 0, nested ? 0 : i)
	const min = below ? below.depth : 0
	const max = above.depth + 1
	const wanted = Math.round((x - dragGrab.dx - listBox.left) / INDENT)
	const depth = Math.max(min, Math.min(max, wanted))
	if (depth === max) return at(above.line.bottom, depth, 0, above.id)
	// Level with an ancestor of the row above (or that row itself): right after it, among its siblings.
	const level = above.chain[depth]!
	const parent = depth > 0 ? rowRef(above.chain[depth - 1]!).id : undefined
	return at(
		level.getBoundingClientRect().bottom,
		depth,
		siblingRows(level).indexOf(level) + 1,
		parent,
	)
}

interface DropOptions {
	/** Changes each dropped block as it lands, in the same undo step as the move. */
	patch?: (block: Block, ref: BlockRef) => Partial<Block>
	/**
	 * Turns the slot's row index into an index in the destination, when the rows shown are only some of
	 * the destination's blocks (a lane showing one stage). Undefined puts the block at the end.
	 */
	mapIndex?: (rowIndex: number) => number | undefined
	/** Turns a drop away when any of the blocks being dropped is not welcome here (a calendar onto one of its own days). */
	accept?: (block: Block) => boolean
}

/**
 * True when the pointer is over a drop zone nested inside this one (a calendar's day on a page):
 * that zone takes the drop, and this one shows nothing.
 */
const inNestedZone = (e: DragEvent): boolean => {
	const zone = (e.target as HTMLElement).closest('[data-drop]')
	return !!zone && zone !== e.currentTarget
}

interface TodoDrop {
	over: Atom<boolean>
	slot: Atom<DropSlot | undefined>
	/** Spread onto the container element. */
	dropProps: Record<string, unknown>
}

/**
 * Makes a container accept dragged blocks. Dropping between rows puts the block there; dropping on
 * empty space puts it at the end; with `nested`, dragging out to the right under a row puts the
 * block inside it. `slot` is where the next drop would land, for drawing a line.
 */
export function todoDrop(
	to: Loc | undefined,
	nested = false,
	options: DropOptions = {},
	name = 'drop',
): TodoDrop {
	const over = atom(false, `${name}.over`)
	const slot = atom<DropSlot | undefined>(undefined, `${name}.slot`)
	if (!to) return { over, slot, dropProps: {} }
	const leave = () => {
		over.set(false)
		slot.set(undefined)
	}
	const dropProps = {
		'data-drop': '',
		'on:dragover': (e: DragEvent) => {
			if (!e.dataTransfer?.types.includes(DRAG_TYPE)) return
			if (inNestedZone(e)) return leave()
			e.preventDefault()
			e.dataTransfer.dropEffect = 'move'
			over.set(true)
			const next = slotAt(e.currentTarget as HTMLElement, e.clientX, e.clientY, nested)
			const prev = slot()
			const same =
				prev?.index === next?.index &&
				prev?.parentId === next?.parentId &&
				prev?.top === next?.top &&
				prev?.left === next?.left
			if (!same) slot.set(next)
		},
		'on:dragleave': (e: DragEvent) => {
			// Leaving for one of the container's own children is not leaving.
			if (e.relatedTarget instanceof Node && (e.currentTarget as Node).contains(e.relatedTarget))
				return
			leave()
		},
		'on:drop': (e: DragEvent) => {
			leave()
			const raw = e.dataTransfer?.getData(DRAG_TYPE)
			if (!raw || inNestedZone(e)) return
			e.preventDefault()
			const target = slotAt(e.currentTarget as HTMLElement, e.clientX, e.clientY, nested)
			const { loc, id, parentId, refs } = JSON.parse(raw) as {
				loc: Loc
				id: string
				parentId?: string | undefined
				refs?: BlockRef[] | undefined
			}
			const moving = refs?.length ? refs : [{ loc, id, parentId }]
			if (options.accept) {
				const data = dataAtom()
				if (
					!moving.every((r) =>
						options.accept!(findBlock(data, r) ?? { id: r.id, type: 'text', text: '' }),
					)
				)
					return
			}
			const index = target && options.mapIndex ? options.mapIndex(target.index) : target?.index
			store.moveMany(
				moving,
				to,
				index,
				target?.parentId,
				options.patch && patchEach(dataAtom(), moving, options.patch),
			)
			if (refs?.length) store.clearSelection()
		},
	}
	return { over, slot, dropProps }
}

/** The line a drop would land on, drawn inside a `position: relative` container. */
export function DropLine({ slot }: { slot: Atom<DropSlot | undefined> }) {
	return (
		<span
			class="drop-line"
			aria-hidden="true"
			style={() => {
				const s = slot()
				return s
					? { display: '', top: `${s.top}px`, left: `${s.left}px`, width: `${s.width}px` }
					: { display: 'none', top: undefined, left: undefined, width: undefined }
			}}
		/>
	)
}
