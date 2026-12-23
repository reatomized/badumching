// The same events for both systems. Prints what each one did; writes results/events.json.
import { mkdir, writeFile } from 'node:fs/promises'

import { client, finish, median, settled, sleep, startReatom, systems, until } from './lib.mjs'

const only = process.argv[2]
const results = {}
const pair = async (system, more, size = 6, cap = 100) => {
	await system.reset(size, cap)
	const clients = [await client(system, 0, more), await client(system, 1, more)]
	await Promise.all(clients.map((c) => c.open()))
	return clients
}
const delay = (ms, ...clients) => Promise.all(clients.map((c) => c.link({ delay: ms })))
const counts = async (c) => (await c.items()).map(({ name, count }) => `${name}=${count}`)
/** Calls and returns how long the screen of the same client needed to show it. */
const shownAfter = (c, selector, name, ...args) =>
	c.page.evaluate(
		async ([selector, name, args]) => {
			const seen = window.probe.seen(selector)
			const start = window.probe.now()
			try {
				window.app[name](...args)?.catch?.(() => {})
			} catch {}
			return (await seen) - start
		},
		[selector, name, args],
	)

const events = {
	'instant response, 100 ms each way': async (a, b) => {
		await delay(100, a, b)
		const [{ id }] = await a.items()
		const local = []
		for (let i = 1; i <= 30; i++)
			local.push(await shownAfter(a, `[data-id="${id}"][data-count="${100 + i}"]`, 'put', id, 1))
		await settled(a, b)
		return {
			localMs: +median(local).toFixed(1),
			worstMs: +Math.max(...local).toFixed(1),
			final: (await b.items())[0].count,
		}
	},
	'both take the last one': async (a, b) => {
		const [{ id }] = await a.items()
		await a.call('take', id, 99)
		await settled(a, b)
		await delay(100, a, b)
		await Promise.all([a.call('take', id, 1), b.call('take', id, 1)])
		await sleep(30)
		const during = [(await a.items())[0].count, (await b.items())[0].count]
		await settled(a, b)
		await sleep(500)
		return {
			during,
			after: (await a.items())[0].count,
			told: [await a.refusal(), await b.refusal()],
		}
	},
	'both add to one count, 20 times each': async (a, b) => {
		const [{ id }] = await a.items()
		await delay(20, a, b)
		await Promise.all(
			[a, b].map((c) =>
				c.page.evaluate((id) => {
					for (let i = 0; i < 20; i++) window.app.put(id, 1)?.catch?.(() => {})
				}, id),
			),
		)
		await settled(a, b)
		return { expected: 140, got: (await a.items())[0].count }
	},
	'both rename one item': async (a, b) => {
		const [{ id }] = await a.items()
		await delay(100, a, b)
		await a.call('rename', id, 'From Ann')
		await b.call('rename', id, 'From Bob')
		await settled(a, b)
		return { name: (await a.items())[0].name, told: [await a.refusal(), await b.refusal()] }
	},
	'refused by a rule only the server knows': async (a) => {
		await delay(100, a)
		const selector = '[data-name="Seventh"]'
		const shown = await shownAfter(a, selector, 'add', 'Seventh', 1)
		const [{ id }] = await a.items()
		await a.call('put', id, 5)
		const goneAfter = await until('the refused item goes', async () => !(await a.page.$(selector)))
		await settled(a)
		return {
			shownMs: +shown.toFixed(1),
			goneMs: Math.round(goneAfter),
			told: await a.refusal(),
			laterEdit: (await a.items())[0].count,
		}
	},
	'take more than there is, known on the device': async (a) => {
		await delay(200, a)
		const [{ id }] = await a.items()
		const start = performance.now()
		await a.call('take', id, 500)
		await until('a reason', async () => await a.refusal())
		return { reasonMs: Math.round(performance.now() - start), told: await a.refusal() }
	},
	'use an item before the server knows it': async (a, b) => {
		await delay(200, a)
		const id = await a.page.evaluate(() => {
			window.app.add('Fresh', 5)?.catch?.(() => {})
			return new Promise((r) => {
				const look = () => {
					const li = document.querySelector('[data-name="Fresh"]')
					if (li) r(li.dataset.id)
					else setTimeout(look, 1)
				}
				look()
			})
		})
		await a.call('take', id, 2)
		await sleep(50)
		const during = (await a.items()).at(-1).count
		await settled(a, b)
		await sleep(300)
		const last = (await b.items()).at(-1)
		return { during, after: last.count, sameId: last.id === id, told: await a.refusal() }
	},
	'the date of the device': async (a, b) => {
		const day = (c) => c.page.evaluate(() => new Date().toLocaleDateString('sv'))
		await a.call('add', 'From Ann', 1)
		await b.call('add', 'From Bob', 1)
		await settled(a, b)
		const line = async (name) =>
			(await a.items()).find((i) => i.name === name).text.match(/since (\S+)/)[1]
		return {
			ann: [await day(a), await line('From Ann')],
			bob: [await day(b), await line('From Bob')],
		}
	},
	'offline, then back': async (a, b) => {
		const [{ id }, { id: other }] = await a.items()
		await a.offline()
		await sleep(300)
		await a.call('put', id, 1)
		await a.call('take', id, 11)
		await a.call('add', 'Written offline', 3)
		await sleep(100)
		const seenOffline = await counts(a)
		const waiting = await a.waiting()
		await b.call('put', id, 100)
		await b.call('rename', other, 'Renamed by Bob')
		await settled(b)
		await sleep(3000)
		const start = performance.now()
		await a.online()
		await settled(a, b)
		return {
			seenOffline: [seenOffline[0], seenOffline.at(-1)],
			waiting,
			backMs: Math.round(performance.now() - start),
			after: await counts(b),
			told: await a.refusal(),
		}
	},
	'reload with unsent edits': async (a, b, system) => {
		const [{ id }] = await a.items()
		// The page itself has to load while the server is away, as with a service worker.
		const base = system.url(0, 'Ann').split('?')[0]
		if (system === systems.reatom)
			await a.page.route(base + '**', async (route) => {
				const url = new URL(route.request().url())
				if (url.pathname.startsWith('/sync')) return route.fallback()
				const file = await fetch(url.href.replace(/:411\d/, ':4100'))
				await route.fulfill({
					contentType: file.headers.get('content-type'),
					body: Buffer.from(await file.arrayBuffer()),
				})
			})
		await a.page.click('#status') // The browser asks about leaving only after a gesture.
		await a.cut()
		await sleep(300)
		await a.call('put', id, 7)
		await a.call('add', 'Unsent', 1)
		await sleep(200)
		let asked = false
		a.page.on('dialog', (d) => ((asked = true), d.accept()))
		await a.page.reload({ waitUntil: 'commit' })
		await sleep(1500)
		const afterReload = await counts(a).catch(() => 'no page')
		await a.link({ mode: 'open' })
		await a.page.waitForSelector('#status[data-ready="true"]', { timeout: 60_000 })
		await settled(a, b)
		await sleep(500)
		const final = await counts(b)
		return {
			browserAsked: asked,
			afterReload: [afterReload[0], afterReload.at(-1)],
			onServer: [final[0], final.at(-1)],
		}
	},
	'leave the page while an answer is on its way': async (a) => {
		const [{ id }] = await a.items()
		await a.page.click('#status')
		await a.link({ mode: 'deaf' })
		await a.call('put', id, 7)
		await sleep(200)
		let asked = false
		a.page.on('dialog', (d) => ((asked = true), d.accept()))
		await a.page.reload({ waitUntil: 'commit' }).catch(() => {})
		await sleep(300)
		return { browserAsked: asked }
	},
	'the link breaks for 8 s and the browser does not notice': async (a, b) => {
		const [{ id }] = await a.items()
		await a.cut()
		await a.call('put', id, 1)
		await b.call('put', id, 1)
		await sleep(8000)
		await a.link({ mode: 'open' })
		const start = performance.now()
		await until(
			'both show 102',
			async () => (await a.items())[0].count === '102' && (await b.items())[0].count === '102',
			40_000,
		)
		return { backMs: Math.round(performance.now() - start) }
	},
	'the answer is lost': async (a, b) => {
		const [{ id }] = await a.items()
		await a.link({ mode: 'deaf' })
		await a.call('put', id, 5)
		await until('Bob sees it', async () => (await b.items())[0].count === '105')
		await a.link({ mode: 'open' })
		await a.drop()
		await settled(a, b)
		await sleep(1000)
		return { expected: 105, got: [(await a.items())[0].count, (await b.items())[0].count] }
	},
	'slow link: 10 quick edits, 300 ms each way': async (a, b) => {
		const [{ id }] = await a.items()
		await delay(300, a)
		const start = performance.now()
		await a.page.evaluate((id) => {
			for (let i = 0; i < 10; i++) window.app.put(id, 1)?.catch?.(() => {})
		}, id)
		await sleep(20)
		const during = (await a.items())[0].count
		await until('all confirmed', async () => (await a.waiting()) === 0)
		return {
			during,
			confirmedMs: Math.round(performance.now() - start),
			got: (await a.items())[0].count,
		}
	},
	'the last one goes while a take waits': async (a, b) => {
		// Ann's prediction is right when she makes it and wrong when Bob's change arrives.
		const [{ id }, { id: other }] = await a.items()
		await delay(400, a)
		await b.call('take', id, 60)
		await sleep(20)
		await a.call('take', id, 80)
		await settled(a, b)
		await sleep(600)
		await b.call('put', other, 1)
		await until('news still arrive', async () => (await a.items())[1].count === '101', 4000).catch(
			() => {},
		)
		return {
			got: (await a.items())[0].count,
			told: await a.refusal(),
			newsStillArrive: (await a.items())[1].count === '101',
			errors: a.errors.slice(0, 1),
		}
	},
}

const server = await startReatom()
for (const [name, event] of Object.entries(events)) {
	if (only && !name.includes(only)) continue
	results[name] = {}
	for (const system of Object.values(systems)) {
		const cap = name.includes('only the server knows') ? 6 : 100
		const clients = await pair(system, '', 6, cap)
		const errors = () => clients.flatMap((c) => c.errors)
		try {
			results[name][system.name] = await event(...clients, system)
		} catch (e) {
			results[name][system.name] = {
				failed: e.message.split('\n')[0],
				errors: errors().slice(0, 2),
			}
		}
		if (errors().length) results[name][system.name].pageErrors = errors().slice(0, 2)
		for (const c of clients) await c.close()
	}
	console.log(`\n${name}`)
	for (const [who, result] of Object.entries(results[name]))
		console.log(`  ${who.padEnd(7)}`, JSON.stringify(result))
}
// Two experiments on Convex alone. First the way around server ids.
if (!only || 'keyed'.includes(only)) {
	const clients = await pair(systems.convex)
	const [a, b] = clients
	await delay(200, a)
	await a.call('addKeyed', 'k1', 'Fresh', 5)
	await a.call('takeKeyed', 'k1', 2)
	await sleep(50)
	const during = (await a.items()).at(-1).count
	await settled(a, b)
	results['use an item before the server knows it, with a key from the device'] = {
		Convex: { during, after: (await b.items()).at(-1).count, told: await a.refusal() },
	}
	console.log('\nkeyed\n  Convex ', JSON.stringify(Object.values(results).at(-1).Convex))
	for (const c of clients) await c.close()
}
// Then an optimistic update that throws when it runs again.
if (!only || 'throws'.includes(only)) {
	const clients = await pair(systems.convex, '&unsafe=1')
	const [a, b] = clients
	results['an optimistic update that throws'] = {
		Convex: await (async () => {
			const [{ id }, { id: other }] = await a.items()
			await delay(400, a)
			await b.call('take', id, 60)
			await sleep(20)
			await a.call('take', id, 80)
			await sleep(5000)
			const stale = await counts(a).then((l) => l.slice(0, 2))
			await b.call('put', other, 1)
			await sleep(3000)
			return {
				annAfter5s: stale,
				ann: await counts(a).then((l) => l.slice(0, 2)),
				bob: await counts(b).then((l) => l.slice(0, 2)),
				annWaiting: await a.waiting(),
				errors: a.errors.slice(0, 1),
			}
		})(),
	}
	console.log(
		'\nan optimistic update that throws\n  Convex ',
		JSON.stringify(results['an optimistic update that throws'].Convex),
	)
}
server.kill()
if (!only) {
	await mkdir('results', { recursive: true })
	await writeFile('results/events.json', JSON.stringify(results, null, '\t') + '\n')
}
await finish()
process.exit(0)
