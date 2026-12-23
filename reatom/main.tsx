import { computed, context, clearStack, wrap } from '@reatom/core'
import { mount } from '@reatom/jsx'

import { runs } from '../shared/rules'
import { drifts, refusal, start, waiting } from './client'
import { add, items, me, moves, put, remove, rename, stock, take } from './model'

clearStack()
const root = context.start()
const who = new URLSearchParams(location.search).get('who') ?? 'Ann'

root.run(() => {
	me.set(who)
	const sync = start(`stockroom:${who}`)

	/** A rule broken here throws at once; one broken on the server arrives as `refused`. */
	const told = <Args extends unknown[], T>(call: (...args: Args) => T) =>
		wrap((...args: Args) => {
			try {
				return call(...args)
			} catch (e) {
				refusal.set(e instanceof Error && e.name === 'Refusal' ? e.message : `Error: ${e}`)
				throw e
			}
		})
	const app = {
		runs,
		add: told((name: string, count: number) => add(name, count)),
		put: told((id: string, n: number) => put(id, n)),
		take: told((id: string, n: number) => take(id, n)),
		rename: told((id: string, name: string) => rename(id, name)),
		remove: told((id: string, seen: number) => remove(id, seen)),
		drifts: wrap(() => drifts()),
		journal: wrap(() => stock.journal()),
	}
	Object.assign(window, { app })
	const click = (fn: () => unknown) => () => {
		try {
			fn()
		} catch {
			// Shown as the refusal.
		}
	}
	const ready = computed(() => stock.journal().revision > 0 || sync.pending() === 0, 'ready')

	mount(
		document.getElementById('root')!,
		<main>
			<p
				id="status"
				attr:data-ready={() => String(ready())}
				attr:data-waiting={() => String(waiting())}
			>
				{() => `${who}, waiting: ${waiting()}`}
			</p>
			<p id="refusal">{refusal}</p>
			<button on:click={click(() => app.add('New item', 1))}>Add</button>
			{() => (
				<ul id="items">
					{items().map((item) => (
						<li
							attr:data-id={item.id}
							attr:data-count={String(item.count)}
							attr:data-name={item.name}
						>
							{`${item.name}: ${item.count}, since ${item.added} `}
							<button on:click={click(() => app.take(item.id, 1))}>Take</button>
							<button on:click={click(() => app.put(item.id, 1))}>Put</button>
							<button on:click={click(() => app.remove(item.id, item.count))}>Remove</button>
						</li>
					))}
				</ul>
			)}
			{() => (
				<ol id="moves">
					{moves().map((move) => (
						<li>{`${move.who} ${move.what}`}</li>
					))}
				</ol>
			)}
		</main>,
	)
})
