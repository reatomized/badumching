/** The browser's side: transport, live news, and the journal kept on the device. */
import { action, atom, computed, withCallHook, withLocalStorage, wrap } from '@reatom/core'
import { connect, type Transport } from '@reatom/sync'

import { stock } from './model'

export const refusal = atom('', 'refusal')
stock.refused.extend(withCallHook(({ reason }) => void refusal.set(reason)))
export const drifts = atom(0, 'drifts')
stock.drifted.extend(withCallHook(() => void drifts.set((n) => n + 1)))

export const waiting = computed(() => stock.journal().pending.length, 'waiting')
const revision = computed(() => stock.journal().revision, 'revision')

const post: Transport = async (request) => {
	const response = await fetch('/sync', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(request),
	})
	if (!response.ok) throw new Error(`The server answered ${response.status}`)
	return response.json()
}

export const start = action((key: string) => {
	stock.journal.extend(withLocalStorage({ key, subscribe: false }))
	const sync = connect(stock, post)
	const ask = wrap(() => void sync().catch(() => {}))
	const live = new EventSource('/sync/live')
	let first = true
	live.onopen = () => (first = true)
	live.onmessage = wrap(({ data }: MessageEvent<string>) => {
		if (first || Number(data) !== revision()) ask()
		first = false
	})
	window.addEventListener('online', ask)
	return sync
}, 'start')
