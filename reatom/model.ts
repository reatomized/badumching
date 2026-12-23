/** The stockroom. The browser and the server both run this file. */
import { action, atom } from '@reatom/core'
import { recorded, Refusal, share, uid } from '@reatom/sync'

import {
	checkAmount,
	checkDay,
	checkName,
	localDay,
	ran,
	RuleError,
	takeFrom,
} from '../shared/rules'

export interface Item {
	id: string
	name: string
	count: number
	/** The date on the device of the person who added it. */
	added: string
	/** Only in the second version of the app (harness/evolve.mjs). */
	place?: string
}
export interface Move {
	id: string
	who: string
	what: string
}

export const items = atom<Item[]>([], 'items')
/** The newest changes. The whole state travels, so an endless log cannot live here. */
export const moves = atom<Move[]>([], 'moves')
const MOVES = 20

/** Who uses this device; an action records it. */
export const me = atom('Ann', 'me')

/** The reason of a broken rule reaches the person only as a `Refusal`. */
const ruled = <T>(rule: () => T): T => {
	try {
		return rule()
	} catch (e) {
		throw e instanceof RuleError ? new Refusal(e.message) : e
	}
}
const log = (who: string, what: string) => {
	const id = uid('move')
	moves.set((list) => [{ id, who, what }, ...list].slice(0, MOVES))
}
const find = (id: string) => {
	const item = items().find((item) => item.id === id)
	if (!item) throw new Refusal('Somebody removed this item')
	return item
}
const change = (id: string, patch: Partial<Item>) =>
	items.set((list) => list.map((item) => (item.id === id ? { ...item, ...patch } : item)))

/** Set by the build; the Convex bundle has no such constant. */
declare const __V2__: boolean
const second = typeof __V2__ !== 'undefined' && __V2__

export const add = action((name: string, count: number, place?: string) => {
	ran('add')
	if (second && typeof place !== 'string') throw new Refusal('Say where it stands')
	const who = recorded('who', me)
	const item = {
		id: uid('item'),
		added: recorded('today', localDay),
		name: ruled(() => checkName(name)),
		count: ruled(() => checkAmount(count)),
		...(second && { place }),
	}
	ruled(() => checkDay(item.added))
	items.set((list) => [...list, item])
	log(who, `added ${item.name}`)
	return item.id
}, 'add')

export const put = action((id: string, n: number) => {
	ran('put')
	const who = recorded('who', me)
	const { name, count } = find(id)
	change(id, { count: count + ruled(() => checkAmount(n)) })
	log(who, `put ${n} ${name}`)
}, 'put')

export const take = action((id: string, n: number) => {
	ran('take')
	const who = recorded('who', me)
	const { name, count } = find(id)
	change(id, { count: ruled(() => takeFrom(count, n)) })
	log(who, `took ${n} ${name}`)
}, 'take')

export const rename = action((id: string, name: string) => {
	ran('rename')
	const who = recorded('who', me)
	const old = find(id).name
	change(id, { name: ruled(() => checkName(name)) })
	log(who, `renamed ${old}`)
}, 'rename')

/** Removes an item only while its count is the one the person saw. */
export const remove = action((id: string, seen: number) => {
	ran('remove')
	const who = recorded('who', me)
	const { name, count } = find(id)
	if (count !== seen) throw new Refusal(`${name} changed, so it stays`)
	items.set((list) => list.filter((item) => item.id !== id))
	log(who, `removed ${name}`)
}, 'remove')

export const stock = share(
	{
		atoms: { items, moves },
		actions: second
			? { add, put, takeOut: take, rename, remove }
			: { add, put, take, rename, remove },
	},
	'stock',
)
