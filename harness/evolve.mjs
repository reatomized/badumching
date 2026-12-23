// A tab opened before an upgrade meets the new server. The second version makes `place` required on
// an item and in `add`, and renames `take` to `takeOut`. Usage: evolve.mjs convex|reatom
import { rmSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'

import { client, convexRun, finish, settled, sleep, startReatom, systems, until } from './lib.mjs'

const which = process.argv[2]
const report = (what, value) => console.log(`  ${what}:`, JSON.stringify(value))
const tryAll = async (a, id) => {
	await a.call('put', id, 1)
	await sleep(700)
	report('put, unchanged', {
		count: (await a.items())[0].count,
		waiting: await a.waiting(),
		told: await a.refusal(),
	})
	await a.call('add', 'From the old tab', 1)
	await sleep(700)
	report('add without the new argument', {
		last: (await a.items()).at(-1).name,
		waiting: await a.waiting(),
		told: await a.refusal(),
	})
	await a.call('take', id, 1)
	await sleep(700)
	report('take, renamed on the server', {
		count: (await a.items())[0].count,
		waiting: await a.waiting(),
		told: await a.refusal(),
	})
	await a.call('put', id, 10)
	await sleep(700)
	report('put again', { count: (await a.items())[0].count, waiting: await a.waiting() })
}

if (which === 'convex') {
	const system = systems.convex
	await system.reset(2, 100)
	const a = await client(system, 0)
	await a.open()
	const [{ id }] = await a.items()
	const files = { schema: 'convex/schema.ts', stock: 'convex/stock.ts' }
	const was = {
		schema: await readFile(files.schema, 'utf8'),
		stock: await readFile(files.stock, 'utf8'),
	}
	const log = process.env.CONVEX_LOG
	const pushed = async (change) => {
		const from = (await readFile(log, 'utf8')).length
		await change()
		await until(
			'a push',
			async () =>
				/functions ready|✖|Schema validation failed/.test(
					(await readFile(log, 'utf8')).slice(from),
				),
			60_000,
		)
		await sleep(1000)
		return (await readFile(log, 'utf8')).slice(from)
	}
	const stock2 = was.stock
		.replace(
			'added: v.string() },\n	handler: async (ctx, { who, ...args })',
			'added: v.string(), place: v.string() },\n	handler: async (ctx, { who, ...args })',
		)
		.replace('added: checkDay(args.added),', 'added: checkDay(args.added),\n			place: args.place,')
		.replace('export const take =', 'export const takeOut =')
	if (stock2 === was.stock || !stock2.includes('place: v.string()'))
		throw new Error('The second version was not made')
	try {
		const required = was.schema.replace(
			'added: v.string(),',
			'added: v.string(),\n		place: v.string(),',
		)
		const refused = await pushed(() => writeFile(files.schema, required))
		report(
			'push with a required field over old rows',
			refused
				.split('\n')
				.filter((l) => /fail|missing|required|not match/i.test(l))
				.slice(0, 3),
		)
		const done = await pushed(async () => {
			await writeFile(
				files.schema,
				required.replace('place: v.string()', 'place: v.optional(v.string())'),
			)
			await writeFile(files.stock, stock2)
		})
		report('push with an optional field', /functions ready/.test(done))
		await tryAll(a, id)
		report('uncaught errors in the page', a.errors.slice(0, 2))
	} finally {
		await pushed(async () => {
			await writeFile(files.schema, was.schema)
			await writeFile(files.stock, was.stock)
		}).catch(() => {})
	}
} else {
	const system = systems.reatom
	for (const file of ['', '-wal', '-shm']) rmSync(`.data-evolve.sqlite${file}`, { force: true })
	const DB = '.data-evolve.sqlite'
	let server = await startReatom({ DB })
	await system.reset(2, 100)
	const a = await client(system, 0)
	await a.open()
	const [{ id }] = await a.items()
	server.kill()
	await sleep(300)
	server = await startReatom({ DB, V2: '1', CAP: '100' })
	await fetch('http://127.0.0.1:4100/harness/runs')
	report('old rows without the new field', 'accepted, nothing checks the stored state')
	await tryAll(a, id)
	const pending = await a.page.evaluate(() => window.app.journal().pending.map((c) => c.name))
	report('still waiting', pending)
	// The person reloads and gets the new app, with the old journal on the device.
	await a.page.context().clearCookies()
	await a.page.goto('about:blank')
	const cdp = await a.context.newCDPSession(a.page)
	await cdp.send('Network.clearBrowserCache')
	await a.open()
	await sleep(1500)
	report('after a reload with the new app', {
		count: (await a.items())[0].count,
		waiting: await a.waiting(),
		told: await a.refusal(),
		pending: await a.page.evaluate(() => window.app.journal().pending.map((c) => c.name)),
	})
	server.kill()
	for (const file of ['', '-wal', '-shm']) rmSync(`.data-evolve.sqlite${file}`, { force: true })
}
await finish()
process.exit(0)
