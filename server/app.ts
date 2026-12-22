import type { Env } from './env'

import { clearStack } from '@reatom/core'
import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'

import * as plannerActions from '#shared/api/planner.rpc'
import { rpcActions } from '#shared/rpc'

import { createAuth } from './auth'
import { openDb } from './db'
import { createHub } from './hub'
import { createPictures } from './pictures'
import { createPlanners } from './planners'
import { createRpcHandler } from './rpc'
import { provide } from './services'

// Requests never share a context: an atom touched outside a request's own throws.
clearStack()

/** Proxies drop a connection that stays silent for a minute. */
const HEARTBEAT_MS = 25_000

/** Everything the server answers besides the web app's own files. */
export async function createApp(env: Env, dataDir: string = env.dataDir) {
	const db = openDb(dataDir)
	const hub = createHub()
	const closing = new AbortController()
	const planners = createPlanners(db, hub.publish)
	const pictures = createPictures(db)
	const auth = await createAuth(env, db)
	provide({ planners, pictures })
	const rpc = createRpcHandler(rpcActions(plannerActions), auth.viewer, env.origins)

	const app = new Hono()
	app.on(['GET', 'POST'], '/api/auth/*', (c) => auth.handler(c.req.raw))
	app.post('/api/rpc/:name', (c) => rpc(c.req.raw, c.req.param('name')))
	app.post('/api/forget', async (c) => {
		if (!env.origins.includes(c.req.header('origin') ?? '')) return c.body(null, 403)
		for (const cookie of await auth.forget()) c.header('set-cookie', cookie, { append: true })
		return c.body(null, 204)
	})
	app.get('/api/events', async (c) => {
		const userId = await auth.viewer(c.req.raw.headers)
		if (!userId) return c.body(null, 401)
		return streamSSE(c, async (stream) => {
			const tell = (updatedAt: number | null) =>
				void stream.writeSSE({ event: 'saved', data: String(updatedAt) })
			const stop = hub.subscribe(userId, tell)
			stream.onAbort(stop)
			closing.signal.addEventListener('abort', () => stream.abort(), { once: true })
			// Subscribed first, so a save made in between is told twice rather than missed.
			const copy = planners.load(userId, null)
			if (copy) tell(copy.updatedAt)
			while (!stream.aborted) {
				await stream.sleep(HEARTBEAT_MS)
				await stream.write(': still here\n\n')
			}
		})
	})
	app.get('/pictures/:id', (c) => {
		const picture = pictures.read(c.req.param('id'))
		if (!picture) return c.notFound()
		return c.body(picture.bytes, 200, {
			'content-type': picture.type,
			'cache-control': 'public, max-age=31536000, immutable',
			'x-content-type-options': 'nosniff',
		})
	})
	app.all('/api/*', (c) => c.notFound())
	return Object.assign(app, {
		db,
		/** Ends the open event streams and lets go of the database. */
		close: () => {
			closing.abort()
			db.close()
		},
	})
}
