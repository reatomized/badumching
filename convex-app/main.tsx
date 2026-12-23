import {
	ConvexProvider,
	ConvexReactClient,
	useConvexConnectionState,
	usePaginatedQuery,
} from 'convex/react'
import { ConvexError } from 'convex/values'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'

import { api } from '../convex/_generated/api'
import { localDay, RuleError, runs, takeFrom } from '../shared/rules'
import { useStock } from './api'
import { useKeyed } from './keyed'

const query = new URLSearchParams(location.search)
const who = query.get('who') ?? 'Ann'
const convex = new ConvexReactClient(query.get('server') ?? 'http://127.0.0.1:3210')

function Stockroom() {
	const items = usePaginatedQuery(
		api.stock.items,
		{},
		{ initialNumItems: Number(query.get('page') ?? 50) },
	)
	const moves = usePaginatedQuery(api.stock.moves, {}, { initialNumItems: 20 })
	const waiting = useConvexConnectionState().inflightMutations
	const stock = useStock()
	const keyed = useKeyed()
	const [refusal, setRefusal] = useState('')

	const told = async <T,>(call: Promise<T>) => {
		try {
			return await call
		} catch (e) {
			setRefusal(
				e instanceof ConvexError
					? String(e.data)
					: e instanceof RuleError
						? e.message
						: `Error: ${e instanceof Error ? e.message : e}`,
			)
			throw e
		}
	}
	const app = {
		runs,
		add: (name: string, count: number) => told(stock.add({ who, name, count, added: localDay() })),
		put: (id: string, n: number) => told(stock.put({ who, id: id as never, n })),
		take: async (id: string, n: number) => {
			// The shared rule gives the reason at once; the server checks it again.
			const known = items.results.find((item) => item._id === id)
			if (known) await told(Promise.resolve(known.count).then((count) => takeFrom(count, n)))
			return told(stock.take({ who, id: id as never, n }))
		},
		more: () => items.loadMore(50),
		rename: (id: string, name: string) => told(stock.rename({ who, id: id as never, name })),
		addKeyed: (key: string, name: string, count: number) =>
			told(keyed.add({ key, name, count, added: localDay() })),
		takeKeyed: (key: string, n: number) => told(keyed.take({ key, n })),
		remove: (id: string, seen: number) => told(stock.remove({ who, id: id as never, seen })),
	}
	Object.assign(window, { app })

	return (
		<main>
			<p
				id="status"
				data-ready={items.status !== 'LoadingFirstPage'}
				data-waiting={waiting}
			>{`${who}, waiting: ${waiting}`}</p>
			<p id="refusal">{refusal}</p>
			<button onClick={() => void app.add('New item', 1).catch(() => {})}>Add</button>
			<ul id="items">
				{items.results.map((item) => (
					<li key={item._id} data-id={item._id} data-count={item.count} data-name={item.name}>
						{`${item.name}: ${item.count}, since ${item.added} `}
						<button onClick={() => void app.take(item._id, 1).catch(() => {})}>Take</button>
						<button onClick={() => void app.put(item._id, 1).catch(() => {})}>Put</button>
						<button onClick={() => void app.remove(item._id, item.count).catch(() => {})}>
							Remove
						</button>
					</li>
				))}
			</ul>
			{items.status === 'CanLoadMore' && (
				<button onClick={() => items.loadMore(50)}>More items</button>
			)}
			<ol id="moves">
				{moves.results.map((move) => (
					<li key={move._id}>{`${move.who} ${move.what}`}</li>
				))}
			</ol>
			{moves.status === 'CanLoadMore' && <button onClick={() => moves.loadMore(20)}>Older</button>}
		</main>
	)
}

createRoot(document.getElementById('root')!).render(
	<ConvexProvider client={convex}>
		<Stockroom />
	</ConvexProvider>,
)
