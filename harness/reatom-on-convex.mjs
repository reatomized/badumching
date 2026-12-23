// Two Reatom clients in one Node process share a stockroom that lives in Convex.
import { context, withCallHook } from '@reatom/core'
import { ConvexClient } from 'convex/browser'
import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createServer } from 'vite'

import { api } from '../convex/_generated/api.js'

const root = join(import.meta.dirname, '..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (what, fn) => {
	const start = performance.now()
	while (!fn()) {
		if (performance.now() - start > 10_000) throw new Error(`Timed out: ${what}`)
		await sleep(5)
	}
	return performance.now() - start
}

const vite = await createServer({
	root,
	configFile: false,
	logLevel: 'error',
	server: { middlewareMode: true },
	ssr: { noExternal: ['@reatom/sync'] },
})
const { add, items, take, stock } = await vite.ssrLoadModule('/reatom/model.ts')
const { connect } = await vite.ssrLoadModule('@reatom/sync')

const told = []
stock.refused.extend(withCallHook(({ name, reason }) => void told.push(`${name}: ${reason}`)))

const people = ['Ann', 'Bob'].map((name) => {
	const convex = new ConvexClient('http://127.0.0.1:3210')
	const frame = context.start()
	const sync = frame.run(() =>
		connect(stock, async (request) =>
			JSON.parse(await convex.mutation(api.reatom.sync, { request: JSON.stringify(request) })),
		),
	)
	convex.onUpdate(api.reatom.revision, {}, () =>
		frame.run(() => void sync().catch((e) => console.error(name, e.message))),
	)
	return {
		name,
		convex,
		run: (fn) => frame.run(fn),
		items: () => frame.run(() => items()),
	}
})
const [ann, bob] = people
await sleep(500)
const id = ann.run(() => add('Kettle', 5))
console.log('  at once on the same device:', ann.items().at(-1).count)
const ms = await until('Bob sees the kettle', () => bob.items().some((i) => i.id === id))
console.log(`  on the other device after ${Math.round(ms)} ms, with the same id`)
ann.run(() => take(id, 4))
bob.run(() => take(id, 3))
await until('both agree', () => {
	const [a, b] = people.map((p) => JSON.stringify(p.items()))
	return a === b && people.every((p) => p.run(() => stock.journal().pending.length) === 0)
})
const left = ann.items().find((i) => i.id === id).count
if (told.length !== 1 || ![1, 2].includes(left))
	throw new Error(`Expected one refusal: ${told}, ${left} left`)
const line = `both took from 5: ${left} left, refused: ${told[0]}; the other device saw the item after ${Math.round(ms)} ms`
console.log(' ', line)
await appendFile('results/reatom-on-convex.txt', line + '\n')
for (const p of people) await p.convex.close()
await vite.close()
process.exit(0)
