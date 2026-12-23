// What the review of the first report asked for. Writes results/more.json.
import { writeFile } from 'node:fs/promises'

import { client, finish, median, settled, sleep, startReatom, systems, until } from './lib.mjs'

const server = await startReatom()
const out = { bytes: [], back: [], delay: [], tabs: {}, requests: {} }
const per = (now, was, n) => ({
	up: Math.round((now.up - was.up) / n),
	down: Math.round((now.down - was.down) / n),
})
const requests = async () =>
	(await fetch('http://127.0.0.1:4100/harness/runs').then((r) => r.json())).request ?? 0

// Bytes again: 1,000 items in pages of 50, and edits that differ from each other.
for (const [label, system, size, pages, more] of [
	['Convex, 1 page of 50', systems.convex, 1000, 1, ''],
	['Convex, 20 pages of 50', systems.convex, 1000, 20, ''],
	['Convex, 1 page of 1,000', systems.convex, 1000, 1, '&page=1000'],
	['Reatom', systems.reatom, 1000, 1, ''],
	['Convex, 1 page of 50', systems.convex, 6, 1, ''],
	['Reatom', systems.reatom, 6, 1, ''],
]) {
	await system.reset(size, 5000)
	const [a, b] = [await client(system, 0, more), await client(system, 1, more)]
	await Promise.all([a.open(), b.open()])
	for (let page = 2; page <= pages; page++)
		for (const c of [a, b]) {
			await until('the page can grow', async () => (await c.items()).length === (page - 1) * 50)
			await sleep(60)
			await c.call('more')
		}
	const shown =
		pages > 1 ? pages * 50 : more ? 1000 : Math.min(size, system === systems.convex ? 50 : size)
	await until(
		'all items',
		async () => (await a.items()).length === shown && (await b.items()).length === shown,
	)
	const ids = (await a.items()).map((i) => i.id)
	const edit = async (n) => {
		// Another item, another text and another kind of edit each time.
		const id = ids[(n * 37) % ids.length]
		if (n % 2) await a.call('rename', id, crypto.randomUUID().slice(0, 20))
		else await a.call('put', id, 1 + ((n * 7919) % 97))
		const want = (await a.items()).find((i) => i.id === id)
		await until('Bob sees it', async () => {
			const i = (await b.items()).find((i) => i.id === id)
			return i.name === want.name && i.count === want.count
		})
		await settled(a)
	}
	for (let n = 0; n < 24; n++) await edit(n)
	await sleep(300)
	const was = [await a.bytes(), await b.bytes(), await requests()]
	for (let n = 24; n < 44; n++) await edit(n)
	await sleep(300)
	const row = {
		label,
		size,
		shown,
		editor: per(await a.bytes(), was[0], 20),
		watcher: per(await b.bytes(), was[1], 20),
	}
	if (system === systems.reatom) row.requestsPerEdit = ((await requests()) - was[2]) / 20
	out.bytes.push(row)
	console.log(JSON.stringify(row))
	await a.close()
	await b.close()
}

// A broken link that the browser does not notice, five times.
for (const system of Object.values(systems)) {
	const took = []
	for (let run = 0; run < 5; run++) {
		await system.reset(6, 100)
		const [a, b] = [await client(system, 0), await client(system, 1)]
		await Promise.all([a.open(), b.open()])
		const [{ id }] = await a.items()
		await a.cut()
		await a.call('put', id, 1)
		await b.call('put', id, 1)
		await sleep(8000)
		await a.link({ mode: 'open' })
		took.push(
			Math.round(
				await until(
					'both show 102',
					async () => (await a.items())[0].count === '102' && (await b.items())[0].count === '102',
					40_000,
				),
			),
		)
		await a.close()
		await b.close()
	}
	out.back.push({ system: system.name, ms: took })
	console.log(JSON.stringify(out.back.at(-1)))
}

// Two tabs of one person: the same browser profile, both offline, both with an edit.
for (const system of Object.values(systems)) {
	await system.reset(6, 100)
	const a = await client(system, 0)
	await a.open()
	const [{ id }, { id: other }] = await a.items()
	const second = await a.context.newPage()
	const errors = []
	second.on('pageerror', (e) => errors.push(e.message))
	await second.goto(system.url(0, 'Ann'))
	await second.waitForSelector('#status[data-ready="true"]')
	await sleep(500)
	const inSecond = (id) =>
		second.evaluate((id) => void window.app.put(id, 5)?.catch?.(() => {}), id)
	await a.call('put', id, 5)
	await sleep(1000)
	await inSecond(other)
	await sleep(1000)
	await a.call('put', id, 5)
	await sleep(1500)
	const seen = async (page) =>
		page.$$eval('#items li', (l) => l.slice(0, 2).map((li) => li.dataset.count))
	const b = await client(system, 1)
	await b.open()
	await sleep(500)
	const waits = (page) => page.$eval('#status', (p) => Number(p.dataset.waiting))
	out.tabs[system.name] = {
		expected: ['110', '105'],
		first: await seen(a.page),
		second: await seen(second),
		onServer: await seen(b.page),
		waiting: [await a.waiting(), await waits(second)],
		errors: [...a.errors, ...errors].slice(0, 2),
	}
	console.log('two tabs', system.name, JSON.stringify(out.tabs[system.name]))
	await b.close()
	await a.close()
}
server.kill()
await writeFile('results/more.json', JSON.stringify(out, null, '\t') + '\n')
await finish()
process.exit(0)
