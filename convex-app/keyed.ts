import type { Id } from '../convex/_generated/dataModel'

import {
	insertAtBottomIfLoaded,
	optimisticallyUpdateValueInPaginatedQuery,
	useMutation,
} from 'convex/react'

import { api } from '../convex/_generated/api'

/** See convex/keyed.ts. */
export function useKeyed() {
	const add = useMutation(api.keyed.add).withOptimisticUpdate((store, item) =>
		insertAtBottomIfLoaded({
			paginatedQuery: api.stock.items,
			localQueryStore: store,
			item: { ...item, _id: crypto.randomUUID() as Id<'items'>, _creationTime: Date.now() },
		}),
	)
	const take = useMutation(api.keyed.take).withOptimisticUpdate((store, { key, n }) =>
		optimisticallyUpdateValueInPaginatedQuery(store, api.stock.items, {}, (item) =>
			item.key === key ? { ...item, count: Math.max(0, item.count - n) } : item,
		),
	)
	return { add, take }
}
