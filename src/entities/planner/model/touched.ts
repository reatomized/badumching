import type { AppData } from './types'

/** What a change did to the things in the planner that carry an id: blocks, pages, columns, tags. */
interface Touched {
	added: string[]
	removed: string[]
	/** False when both documents say the same thing. */
	changed: boolean
}

type Rec = Record<string, unknown>
const isRecord = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v)
const idOf = (v: unknown) => (isRecord(v) && typeof v['id'] === 'string' ? v['id'] : undefined)

/** Every id in `value`, at any depth. */
export function collect(value: unknown, into: Set<string>): Set<string> {
	if (Array.isArray(value)) for (const item of value) collect(item, into)
	else if (isRecord(value)) {
		const id = idOf(value)
		if (id !== undefined) into.add(id)
		for (const key in value) collect(value[key], into)
	}
	return into
}

/**
 * The ids `after` has and `before` lacks, and the other way round. Something that only moved is in
 * neither. Store actions share every subtree they leave alone, so only what changed is walked.
 */
export function touched(before: AppData, after: AppData): Touched {
	const left = new Set<string>()
	const came = new Set<string>()
	let changed = false
	const walk = (a: unknown, b: unknown) => {
		if (a === b) return
		if (Array.isArray(a) && Array.isArray(b)) {
			if (a.length !== b.length) changed = true
			const old = new Map(a.map((item, i) => [idOf(item) ?? i, item]))
			b.forEach((item, i) => {
				const key = idOf(item) ?? i
				if (idOf(item) !== idOf(a[i])) changed = true
				if (old.has(key)) {
					walk(old.get(key), item)
					old.delete(key)
				} else {
					changed = true
					collect(item, came)
				}
			})
			for (const item of old.values()) collect(item, left)
			return
		}
		if (isRecord(a) && isRecord(b) && idOf(a) === idOf(b)) {
			for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) walk(a[key], b[key])
			return
		}
		changed = true
		collect(a, left)
		collect(b, came)
	}
	const { updatedAt: _a, ...was } = before
	const { updatedAt: _b, ...is } = after
	void [_a, _b]
	walk(was, is)
	return {
		added: [...came].filter((id) => !left.has(id)),
		removed: [...left].filter((id) => !came.has(id)),
		changed,
	}
}
