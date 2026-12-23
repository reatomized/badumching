// Two tabs of one person, each with an edit made while the link is down. Writes results/tabs.json.
import { writeFile } from 'node:fs/promises'

import { client, finish, sleep, startReatom, systems } from './lib.mjs'

const server = await startReatom()
const out = {}
for (const system of Object.values(systems)) {
	await system.reset(6, 100)
	const a = await client(system, 0)
	await a.open()
	const [{ id }, { id: other }] = await a.items()
	const second = await a.context.newPage()
	await second.goto(system.url(0, 'Ann'))
	await second.waitForSelector('#status[data-ready="true"]')
	await sleep(500)
	await a.cut()
	await a.call('put', id, 5)
	await second.evaluate((id) => void window.app.put(id, 5)?.catch?.(() => {}), other)
	await sleep(500)
	await a.link({ mode: 'open' })
	await sleep(20_000)
	const seen = (page) =>
		page.$$eval('#items li', (l) => l.slice(0, 2).map((li) => li.dataset.count))
	const waits = (page) => page.$eval('#status', (p) => Number(p.dataset.waiting))
	const b = await client(system, 1)
	await b.open()
	await sleep(500)
	out[system.name] = {
		expected: ['105', '105'],
		first: await seen(a.page),
		second: await seen(second),
		onServer: await seen(b.page),
		waiting: [await waits(a.page), await waits(second)],
	}
	console.log(system.name, JSON.stringify(out[system.name]))
	await b.close()
	await a.close()
}
server.kill()
await writeFile('results/tabs.json', JSON.stringify(out, null, '\t') + '\n')
await finish()
process.exit(0)
