import { context } from '@reatom/core'
import { parse, stringify } from 'devalue'

import { RpcError, requestVar, type rpcActions } from '#shared/rpc'

const json = (status: number, body: string) =>
	new Response(body, {
		status,
		headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
	})
const refuse = (status: number, error: string) => json(status, JSON.stringify({ error }))

/** The body as text, or null once it passes `max` bytes. */
async function readBody(request: Request, max: number): Promise<string | null> {
	if (Number(request.headers.get('content-length')) > max) return null
	const chunks: Uint8Array[] = []
	let size = 0
	for await (const chunk of request.body ?? []) {
		size += chunk.length
		if (size > max) return null
		chunks.push(chunk)
	}
	return Buffer.concat(chunks).toString('utf8')
}

/** Answers `POST /api/rpc/<name>`: a signed-in account runs one of `actions`, in a context of its own. */
export function createRpcHandler(
	actions: ReturnType<typeof rpcActions>,
	viewer: (headers: Headers) => Promise<string | null>,
	origins: readonly string[],
) {
	return async (request: Request, name: string): Promise<Response> => {
		// Cookies sign the request in, so it has to come from the app's own page.
		if (!origins.includes(request.headers.get('origin') ?? '')) return refuse(403, 'Wrong origin')
		if (!request.headers.get('content-type')?.startsWith('application/json'))
			return refuse(415, 'Send application/json')
		const userId = await viewer(request.headers)
		if (!userId) return refuse(401, 'Not signed in')
		const found = actions.get(name)
		if (!found) return refuse(404, 'Unknown action')
		const body = await readBody(request, found.options.maxBytes)
		if (body === null) return refuse(413, 'The request is too big')
		let params: unknown
		try {
			params = parse(body)
		} catch {
			return refuse(400, 'Malformed request')
		}
		if (!Array.isArray(params)) return refuse(400, 'Malformed request')
		try {
			const result: unknown = await context.start(() =>
				requestVar.run({ userId, signal: request.signal }, found.run, ...(params as unknown[])),
			)
			return json(200, stringify(result))
		} catch (e) {
			if (e instanceof RpcError) return refuse(e.status, e.message)
			const id = crypto.randomUUID()
			console.error(`[rpc ${name} ${id}]`, e)
			return refuse(500, `The server failed (${id})`)
		}
	}
}
