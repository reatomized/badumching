/** The five mutations with their optimistic updates, as the Convex docs write them for React. */
import type { Id } from '../convex/_generated/dataModel'
import type { OptimisticLocalStore } from 'convex/browser'
import type { FunctionArgs } from 'convex/server'

import {
	insertAtBottomIfLoaded,
	insertAtTop,
	optimisticallyUpdateValueInPaginatedQuery,
	useMutation,
} from 'convex/react'

import { api } from '../convex/_generated/api'
import { checkAmount, checkName, ran, RuleError, takeFrom } from '../shared/rules'

type Item = {
	_id: Id<'items'>
	_creationTime: number
	name: string
	count: number
	added: string
	key?: string
}

const logged = (store: OptimisticLocalStore, who: string, what: string) =>
	insertAtTop({
		paginatedQuery: api.stock.moves,
		localQueryStore: store,
		item: { _id: crypto.randomUUID() as Id<'moves'>, _creationTime: Date.now(), who, what },
	})

/**
 * An optimistic update runs again on every new result and must not throw then: the client would
 * stop taking results in. A broken rule shows no prediction, and the server gives the reason.
 */
const unsafe = new URLSearchParams(location.search).has('unsafe') // only for one experiment
const predicted =
	<Args>(update: (store: OptimisticLocalStore, args: Args) => void) =>
	(store: OptimisticLocalStore, args: Args) => {
		try {
			update(store, args)
		} catch (e) {
			if (!(e instanceof RuleError) || unsafe) throw e
		}
	}

/** Changes one item in every loaded page and logs it. */
const change = (
	store: OptimisticLocalStore,
	who: string,
	id: Id<'items'>,
	edit: (item: Item) => Item,
	what: (item: Item) => string,
) => {
	let line: string | undefined
	optimisticallyUpdateValueInPaginatedQuery(store, api.stock.items, {}, (item) => {
		if (item._id !== id) return item
		line = what(item)
		return edit(item)
	})
	if (line) logged(store, who, line)
}

export function useStock() {
	const add = useMutation(api.stock.add).withOptimisticUpdate(
		predicted<FunctionArgs<typeof api.stock.add>>((store, { who, ...item }) => {
			ran('optimistic add')
			const name = checkName(item.name)
			insertAtBottomIfLoaded({
				paginatedQuery: api.stock.items,
				localQueryStore: store,
				item: {
					...item,
					name,
					count: checkAmount(item.count),
					_id: crypto.randomUUID() as Id<'items'>,
					_creationTime: Date.now(),
				},
			})
			logged(store, who, `added ${name}`)
		}),
	)
	const put = useMutation(api.stock.put).withOptimisticUpdate(
		predicted<FunctionArgs<typeof api.stock.put>>((store, { who, id, n }) => {
			ran('optimistic put')
			change(
				store,
				who,
				id,
				(item) => ({ ...item, count: item.count + checkAmount(n) }),
				(item) => `put ${n} ${item.name}`,
			)
		}),
	)
	const take = useMutation(api.stock.take).withOptimisticUpdate(
		predicted<FunctionArgs<typeof api.stock.take>>((store, { who, id, n }) => {
			ran('optimistic take')
			change(
				store,
				who,
				id,
				(item) => ({ ...item, count: takeFrom(item.count, n) }),
				(item) => `took ${n} ${item.name}`,
			)
		}),
	)
	const rename = useMutation(api.stock.rename).withOptimisticUpdate(
		predicted<FunctionArgs<typeof api.stock.rename>>((store, { who, id, name }) => {
			ran('optimistic rename')
			change(
				store,
				who,
				id,
				(item) => ({ ...item, name: checkName(name) }),
				(item) => `renamed ${item.name}`,
			)
		}),
	)
	const remove = useMutation(api.stock.remove).withOptimisticUpdate(
		predicted<FunctionArgs<typeof api.stock.remove>>((store, { who, id }) => {
			ran('optimistic remove')
			for (const { args, value } of store.getAllQueries(api.stock.items)) {
				const gone = value?.page.find((item) => item._id === id)
				if (!value || !gone) continue
				store.setQuery(api.stock.items, args, {
					...value,
					page: value.page.filter((item) => item._id !== id),
				})
				logged(store, who, `removed ${gone.name}`)
			}
		}),
	)
	return { add, put, take, rename, remove }
}
