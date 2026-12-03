import type { Source } from './dom'
import type { JSX } from '@reatom/jsx'

import { computed, peek, type Computed } from '@reatom/core'

/** What a reactive child may hold once read. */
type Child = ChildNode | string | number | boolean | null | undefined | Child[]

const read = <T>(source: Source<T>): T => (source as () => T)()

/**
 * A list of rows keyed by id. `@reatom/jsx` rebuilds a reactive child whenever it changes, and the
 * planner is one immutable document, so mapping its arrays directly would rebuild every row (and
 * lose the caret) on each keystroke. Here the rows are rebuilt only when the ids or their order
 * change; each row reads its own item through `item`, so an edit to one item updates that row in
 * place. Rows are built untracked: whatever a row reads while being built does not rebuild the list.
 */
export function each<T extends { id: string }>(
	items: Source<readonly T[]>,
	render: (item: Computed<T>, id: string) => JSX.ElementChildren,
	name = 'each',
) {
	const ids = computed(
		() =>
			read(items)
				.map((i) => i.id)
				.join('\u0000'),
		`${name}.ids`,
	)
	return computed((): Child => {
		const key = ids()
		if (!key) return []
		return peek(() =>
			key.split('\u0000').map((id) => {
				let last: T | undefined
				const item = computed(
					() => (last = read(items).find((i) => i.id === id) ?? last) as T,
					`${name}#${id}`,
				)
				return render(item, id)
			}),
		) as Child
	}, name) as unknown as JSX.ElementChildren
}

/**
 * A part of the page rebuilt only when `key` changes: the shape of a row (its block type), the
 * open state of a menu. `key` should be a primitive; `build` runs untracked.
 */
export function keyed<K>(key: Source<K>, build: (key: K) => JSX.ElementChildren, name = 'keyed') {
	const current = computed(() => read(key), `${name}.key`)
	return computed(() => {
		const k = current()
		return peek(() => build(k)) as Child
	}, name) as unknown as JSX.ElementChildren
}

/** `keyed` on a condition: `build` while it holds, nothing otherwise. */
export const when = (condition: Source<unknown>, build: () => JSX.ElementChildren, name = 'when') =>
	keyed(
		() => !!read(condition),
		(on) => (on ? build() : null),
		name,
	)
