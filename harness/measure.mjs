// Bytes, delay and work of the same edit in both systems. Writes results/measure.json.
import { ConvexHttpClient } from 'convex/browser'
import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { cpus } from 'node:os'

import { api } from '../convex/_generated/api.js'
import {
	client,
	finish,
	median,
	root,
	settled,
	sleep,
	startReatom,
	systems,
	until,
	version,
} from './lib.mjs'

const EDITS = 20
const server = await startReatom()
const out = {
	machine: {
		cpu: cpus()[0].model,
		node: process.version,
		os: version('sw_vers', ['-productVersion']),
	},
	edits: EDITS,
	bytes: [],
	delay: [],
	work: [],
	serverMs: [],
}
const percentile = (list, p) =>
	[...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))]
const less = (a, b) => ({ up: a.up - b.up, down: a.down - b.down })

const setups = [
	{ system: systems.convex, label: 'Convex, first 50 items', more: '' },
	{ system: systems.convex, label: 'Convex, all items', more: (size) => `&page=${size}` },
	{ system: systems.reatom, label: 'Reatom, all items', more: '' },
]
for (const size of [6, 100, 1000]) {
	for (const { system, label, more } of setups) {
		if (label.includes('all items') && system === systems.convex && size <= 50) continue
		await system.reset(size, 5000)
		const extra = typeof more === 'function' ? more(size) : more
		const [a, b] = [await client(system, 0, extra), await client(system, 1, extra)]
		await Promise.all([a.open(), b.open()])
		// Once more, with the page itself in the cache and nothing kept: only data travels.
		await a.page.evaluate(() => localStorage.clear())
		await a.page.goto('about:blank')
		await a.link({ up: 0, down: 0 })
		await a.open()
		await until(
			'all items',
			async () => (await a.items()).length >= Math.min(size, label.includes('50') ? 50 : size),
		)
		await sleep(400)
		const first = await a.bytes()
		await a.page.goto('about:blank')
		await a.link({ up: 0, down: 0 })
		await a.open()
		await sleep(400)
		const again = await a.bytes()

		const [{ id }] = await a.items()
		const put = async (n) => {
			await a.call('put', id, 1)
			await until('Bob sees it', async () => (await b.items())[0].count === String(100 + n))
			await settled(a)
		}
		// The log of 20 lines fills up first, so that every counted edit is alike.
		for (let n = 1; n <= 25; n++) await put(n)
		await sleep(300)
		const before = [await a.bytes(), await b.bytes()]
		for (let n = 26; n <= 25 + EDITS; n++) await put(n)
		await sleep(300)
		const per = (now, was) => ({
			up: Math.round((now.up - was.up) / EDITS),
			down: Math.round((now.down - was.down) / EDITS),
		})
		const row = {
			label,
			size,
			firstLoad: first,
			secondLoad: again,
			editor: per(await a.bytes(), before[0]),
			watcher: per(await b.bytes(), before[1]),
		}
		out.bytes.push(row)
		console.log(JSON.stringify(row))
		await a.close()
		await b.close()
	}
}

for (const delay of [0, 50]) {
	for (const system of Object.values(systems)) {
		await system.reset(6, 5000)
		const [a, b] = [await client(system, 0), await client(system, 1)]
		await Promise.all([a.open(), b.open()])
		await a.link({ delay })
		await b.link({ delay })
		const [{ id }] = await a.items()
		const took = []
		for (let n = 1; n <= 50; n++) {
			const seen = b.page.evaluate(
				(s) => window.probe.seen(s),
				`[data-id="${id}"][data-count="${100 + n}"]`,
			)
			await sleep(20)
			const start = await a.page.evaluate((id) => {
				const now = window.probe.now()
				window.app.put(id, 1)?.catch?.(() => {})
				return now
			}, id)
			took.push((await seen) - start)
		}
		const row = {
			system: system.name,
			eachWayMs: delay,
			median: +median(took).toFixed(1),
			p95: +percentile(took, 0.95).toFixed(1),
			raw: took.map((t) => +t.toFixed(1)),
		}
		out.delay.push(row)
		console.log(JSON.stringify({ ...row, raw: undefined }))
		await a.close()
		await b.close()
	}
}

// How often each piece of logic runs for 10 edits with two clients watching.
for (const system of Object.values(systems)) {
	await system.reset(6, 5000)
	const [a, b] = [await client(system, 0), await client(system, 1)]
	await Promise.all([a.open(), b.open()])
	const [{ id }] = await a.items()
	await sleep(500)
	const calls = {}
	let logs
	const serverRuns = () => fetch('http://127.0.0.1:4100/harness/runs').then((r) => r.json())
	const was = system === systems.reatom && (await serverRuns())
	if (system === systems.convex) {
		logs = spawn('npx', ['convex', 'logs', '--success', '--jsonl'], {
			cwd: root,
			env: { ...process.env, CONVEX_AGENT_MODE: 'anonymous' },
		})
		let rest = ''
		logs.stdout.on('data', (chunk) => {
			const lines = (rest + chunk).split('\n')
			rest = lines.pop()
			for (const line of lines) {
				let e
				try {
					e = JSON.parse(line)
				} catch {
					continue
				}
				if (e.kind && e.kind !== 'Completion') continue
				const name = `${e.udfType} ${e.identifier}${e.cachedResult ? ' (cached)' : ''}`
				calls[name] = (calls[name] ?? 0) + 1
			}
		})
		await sleep(3000)
		for (const key in calls) delete calls[key]
	}
	for (let n = 1; n <= 10; n++) {
		await a.call('put', id, 1)
		await until('Bob sees it', async () => (await b.items())[0].count === String(100 + n))
		await settled(a)
	}
	await sleep(2500)
	logs?.kill()
	if (was) calls['server put'] = (await serverRuns()).put - (was.put ?? 0)
	const row = {
		system: system.name,
		edits: 10,
		server: calls,
		editor: await a.runs(),
		watcher: await b.runs(),
	}
	out.work.push(row)
	console.log(JSON.stringify(row))
	await a.close()
	await b.close()
}

// One edit after another from Node, with no browser and no proxy.
const http = new ConvexHttpClient('http://127.0.0.1:3210')
for (const size of [6, 1000]) {
	await systems.convex.reset(size, 5000)
	const { page } = await http.query(api.stock.items, {
		paginationOpts: { numItems: 1, cursor: null },
	})
	const convex = []
	for (let i = 0; i < 60; i++) {
		const start = performance.now()
		await http.mutation(api.stock.put, { who: 'Ann', id: page[0]._id, n: 1 })
		convex.push(performance.now() - start)
	}
	const seed = await (await systems.reatom.reset(size, 5000)).json()
	const reatom = []
	let last = null
	for (let i = 0; i < 60; i++) {
		const id = `c${i}`
		const body = JSON.stringify({
			client: 'node',
			after: last,
			revision: 0,
			digest: '',
			commands: [{ id, name: 'put', params: JSON.stringify([seed, 1]), inputs: { who: '"Ann"' } }],
		})
		const start = performance.now()
		const answer = await fetch('http://127.0.0.1:4100/sync', { method: 'POST', body })
		await answer.arrayBuffer()
		reatom.push(performance.now() - start)
		if (!answer.ok) throw new Error('refused')
		last = id
	}
	const row = {
		size,
		convexMs: +median(convex.slice(10)).toFixed(2),
		reatomMs: +median(reatom.slice(10)).toFixed(2),
	}
	out.serverMs.push(row)
	console.log(JSON.stringify(row))
}
server.kill()
await mkdir('results', { recursive: true })
await writeFile('results/measure.json', JSON.stringify(out, null, '\t') + '\n')
await finish()
process.exit(0)
