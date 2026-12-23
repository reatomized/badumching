import { execFile, execFileSync, fork, spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { chromium } from 'playwright'

export const root = join(import.meta.dirname, '..')
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]
export const until = async (what, fn, ms = 15_000) => {
	const start = performance.now()
	for (;;) {
		const value = await fn()
		if (value) return performance.now() - start
		if (performance.now() - start > ms) throw new Error(`Timed out: ${what}`)
		await sleep(10)
	}
}

/* ---------- the links ---------- */
const child = fork(join(import.meta.dirname, 'proxy.mjs'))
let calls = 0
const link = (message) =>
	new Promise((resolve) => {
		const id = ++calls
		const on = (m) => m.id === id && (child.off('message', on), resolve(m.value))
		child.on('message', on)
		child.send({ ...message, id })
	})
await link({
	make: [
		{ port: 4211, target: 3210 },
		{ port: 4212, target: 3210 },
		{ port: 4111, target: 4100 },
		{ port: 4112, target: 4100 },
	],
})

/* ---------- the two systems ---------- */
const run = promisify(execFile)
const env = { ...process.env, CONVEX_AGENT_MODE: 'anonymous' }
export const convexRun = async (name, args) =>
	JSON.parse(
		(await run('npx', ['convex', 'run', name, JSON.stringify(args)], { cwd: root, env })).stdout,
	)

const files = createServer(async (request, response) => {
	const path = new URL(request.url, 'http://x').pathname
	const file = path === '/' ? 'index.html' : path.slice(1)
	try {
		const body = await readFile(join(root, 'dist/convex', file))
		response.writeHead(200, {
			'content-type': file.endsWith('js') ? 'text/javascript' : 'text/html',
			'cache-control': 'max-age=3600',
		})
		response.end(body)
	} catch {
		response.writeHead(404).end()
	}
}).listen(4300, '127.0.0.1')

export const startReatom = async (extra = {}) => {
	const server = spawn(
		'node',
		[join(root, 'dist/reatom-server', extra.V2 ? 'v2' : 'v1', 'http.js')],
		{
			cwd: root,
			env: { ...process.env, ...extra, WEB: extra.V2 ? 'dist/reatom-v2' : 'dist/reatom' },
			stdio: ['ignore', 'inherit', process.env.VERBOSE ? 'inherit' : 'ignore'],
		},
	)
	await until('the Reatom server', () =>
		fetch('http://127.0.0.1:4100/harness/runs').then(
			() => true,
			() => false,
		),
	)
	return server
}

export const systems = {
	convex: {
		name: 'Convex',
		ports: [4211, 4212],
		url: (i, who, more = '') =>
			`http://127.0.0.1:4300/?who=${who}&server=http://127.0.0.1:${4211 + i}${more}`,
		reset: async (size, cap) => {
			while (!(await convexRun('stock:reset', { size, cap })));
		},
	},
	reatom: {
		name: 'Reatom',
		ports: [4111, 4112],
		url: (i, who, more = '') => `http://127.0.0.1:${4111 + i}/?who=${who}${more}`,
		reset: (size, cap) => fetch(`http://127.0.0.1:4100/harness/reset?size=${size}&cap=${cap}`),
	},
}

/* ---------- clients ---------- */
export const browser = await chromium.launch()
const PEOPLE = [
	['Ann', 'Pacific/Auckland'],
	['Bob', 'America/Los_Angeles'],
]
export async function client(system, i, more) {
	const [who, timezoneId] = PEOPLE[i]
	const port = system.ports[i]
	await link({ port, set: { up: 0, down: 0, delay: 0, mode: 'open' } })
	const context = await browser.newContext({ timezoneId })
	const page = await context.newPage()
	const errors = []
	page.on('pageerror', (e) => errors.push(e.message))
	await page.addInitScript(() => {
		const now = () => performance.timeOrigin + performance.now()
		window.probe = {
			now,
			items: () =>
				[...document.querySelectorAll('#items li')].map((li) => ({
					...li.dataset,
					text: li.textContent,
				})),
			/** When `selector` first matches. */
			seen: (selector) =>
				new Promise((resolve) => {
					const look = () =>
						document.querySelector(selector) && (watch.disconnect(), resolve(now()))
					const watch = new MutationObserver(look)
					watch.observe(document, {
						subtree: true,
						childList: true,
						attributes: true,
						characterData: true,
					})
					look()
				}),
		}
	})
	const me = {
		who,
		page,
		context,
		errors,
		port,
		open: async () => {
			await page.goto(system.url(i, who, more))
			await page.waitForSelector('#status[data-ready="true"]')
		},
		call: (name, ...args) =>
			page.evaluate(
				([name, args]) => {
					// Not awaited: Convex answers with a promise, Reatom with the result itself.
					try {
						const result = window.app[name](...args)
						result?.catch?.(() => {})
						return typeof result === 'object' ? undefined : result
					} catch (e) {
						return { threw: e.message }
					}
				},
				[name, args],
			),
		items: () => page.evaluate(() => window.probe.items()),
		waiting: () => page.$eval('#status', (p) => Number(p.dataset.waiting)),
		refusal: () => page.$eval('#refusal', (p) => p.textContent),
		moves: () => page.$$eval('#moves li', (list) => list.map((li) => li.textContent)),
		runs: () => page.evaluate(() => ({ ...window.app.runs })),
		link: (set) => link({ port, set }),
		cut: () => link({ port, set: { mode: 'closed' }, cut: true }),
		drop: () => link({ port, cut: true }),
		bytes: () => link({ port, read: true }),
		offline: async () => {
			await context.setOffline(true)
			await link({ port, set: { mode: 'closed' }, cut: true })
		},
		online: async () => {
			await link({ port, set: { mode: 'open' } })
			await context.setOffline(false)
		},
		close: () => context.close(),
	}
	return me
}
export const settled = async (...clients) => {
	for (const c of clients)
		await until(`${c.who} has nothing waiting`, async () => (await c.waiting()) === 0)
	const view = async (c) =>
		JSON.stringify((await c.items()).map(({ id, name, count }) => [id, name, count]))
	if (clients.length > 1)
		await until(
			'both show the same',
			async () => (await view(clients[0])) === (await view(clients[1])),
		)
}
export const finish = async () => {
	await browser.close()
	files.close()
	child.kill()
}
export const version = (command, args) => execFileSync(command, args, { encoding: 'utf8' }).trim()
