/** The whole server: `node:http` and one SQLite row, with the web app from the same address. */
import { receive, Refusal, type ServerRecord } from '@reatom/sync'
import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { gzipSync } from 'node:zlib'

import { ran, runs } from '../../shared/rules'
import { items, stock } from '../model'

const MAX_BODY = 16_000_000
const { DB = ':memory:', PORT = '4100', WEB = 'dist/reatom', CAP = '6' } = process.env
let cap = Number(CAP)

const db = new DatabaseSync(DB)
db.exec(
	'PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS record (id INTEGER PRIMARY KEY, json TEXT)',
)
const read = db.prepare('SELECT json FROM record WHERE id = 1')
const write = db.prepare('INSERT OR REPLACE INTO record VALUES (1, ?)')
const load = () => {
	const row = read.get()
	return row ? (JSON.parse(row['json'] as string) as ServerRecord) : null
}

/** Reads the record, changes it and stores it, with nothing in between: all of it is synchronous. */
const exchange = (message: Parameters<typeof receive>[2]) => {
	db.exec('BEGIN IMMEDIATE')
	try {
		const before = load()
		const { record, answer } = receive(stock, before, message, {
			allow(name) {
				// A rule the browser does not know.
				if (name === 'add' && items().length >= cap)
					throw new Refusal(`The shelf holds ${cap} items`)
			},
			onError: console.error,
		})
		if (record !== before) write.run(JSON.stringify(record))
		db.exec('COMMIT')
		return { answer, moved: record.revision !== (before?.revision ?? 0) && record.revision }
	} catch (e) {
		db.exec('ROLLBACK')
		throw e
	}
}

const listeners = new Set<ServerResponse>()
const json = (response: ServerResponse, status: number, body: unknown) => {
	response.writeHead(status, { 'content-type': 'application/json' })
	response.end(JSON.stringify(body))
}
async function readBody(request: IncomingMessage) {
	let body = ''
	request.setEncoding('utf8')
	for await (const chunk of request) {
		body += chunk
		if (body.length > MAX_BODY) throw new Error('The request is too big')
	}
	return JSON.parse(body)
}
const TYPES: Record<string, string> = { js: 'text/javascript', html: 'text/html', css: 'text/css' }

createServer(async (request, response) => {
	const url = new URL(request.url!, 'http://localhost')
	try {
		if (url.pathname === '/sync/live') {
			response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
			response.write(`data: ${load()?.revision ?? 0}\n\n`)
			listeners.add(response)
			request.on('close', () => listeners.delete(response))
		} else if (url.pathname === '/sync') {
			ran('request')
			const { answer, moved } = exchange(await readBody(request))
			// Browsers all take gzip; a proxy in front would do the same.
			response.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' })
			response.end(gzipSync(JSON.stringify(answer)))
			if (moved) for (const listener of listeners) listener.write(`data: ${moved}\n\n`)
		} else if (url.pathname === '/harness/runs') {
			json(response, 200, runs)
		} else if (url.pathname === '/harness/reset') {
			// For the harness: an empty log and `size` items.
			const size = Number(url.searchParams.get('size'))
			cap = Number(url.searchParams.get('cap'))
			const list = Array.from({ length: size }, (_, i) => ({
				id: `${crypto.randomUUID()}-item-1`,
				name: `Item ${i}`,
				count: 100,
				added: '2026-12-01',
			}))
			const record: ServerRecord = {
				revision: Date.now(),
				state: JSON.stringify({ items: list, moves: [] }),
				clients: {},
			}
			write.run(JSON.stringify(record))
			json(response, 200, list[0]?.id)
		} else {
			const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1)
			const body = await readFile(join(WEB, file))
			response.writeHead(200, {
				'content-type': TYPES[file.split('.').pop()!] ?? 'application/octet-stream',
				'cache-control': 'max-age=3600',
			})
			response.end(body)
		}
	} catch (error) {
		console.error(String(error))
		json(response, 400, { error: 'The request failed' })
	}
}).listen(Number(PORT), '127.0.0.1')
