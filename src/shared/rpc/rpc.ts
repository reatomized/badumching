import { isAction, variable, withActionMiddleware, type Action, type Ext } from '@reatom/core'
import { parse, stringify } from 'devalue'

/** Who called and from where; set around every action the server runs for a request. */
interface RpcRequest {
	userId: string
	signal: AbortSignal
}
export const requestVar = variable<RpcRequest>('rpc.request')

/** A refusal the person may read. Anything else the server throws reaches the page as a plain "failed". */
export class RpcError extends Error {
	readonly status: number
	constructor(message: string, status = 400) {
		super(message)
		this.name = 'RpcError'
		this.status = status
	}
}

interface RpcOptions {
	/** The largest request body the server reads for this action. */
	maxBytes: number
}

// oxlint-disable-next-line typescript/no-explicit-any -- any action can be marked
type AsyncAction = Action<any[], Promise<any>>
const marked = new WeakMap<object, RpcOptions>()

const RPC_PATH = '/api/rpc/'

async function send(name: string, params: unknown[]): Promise<unknown> {
	const response = await fetch(RPC_PATH + encodeURIComponent(name), {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: stringify(params),
	})
	const text = await response.text()
	if (response.ok) return parse(text)
	let message = `${response.status} ${response.statusText}`.trim()
	try {
		const body = JSON.parse(text) as { error?: unknown }
		if (typeof body.error === 'string') message = body.error
	} catch {
		// A proxy's error page: the status says enough.
	}
	throw new RpcError(message, response.status)
}

/**
 * Makes a named async action one the browser calls and the server runs. Put the server's part in
 * `if (import.meta.env.SSR) { … }`: the client build drops the block with every import in it.
 */
export const withRpc =
	<Params extends unknown[], Payload>({ maxBytes = 64 * 1024 }: Partial<RpcOptions> = {}): Ext<
		Action<Params, Promise<Payload>>
	> =>
	(target) => {
		marked.set(target, { maxBytes })
		return withActionMiddleware<Params, Promise<Payload>>(
			() =>
				(next, ...params) =>
					requestVar.has()
						? (next(...params) as Promise<Payload>)
						: (send(target.name, params) as Promise<Payload>),
		)(target)
	}

/** The marked actions of the modules the server chose to expose, by name. */
export function rpcActions(
	...modules: Record<string, unknown>[]
): Map<string, { run: AsyncAction; options: RpcOptions }> {
	const actions = new Map<string, { run: AsyncAction; options: RpcOptions }>()
	for (const value of modules.flatMap((module) => Object.values(module))) {
		const options = isAction(value) ? marked.get(value) : undefined
		if (!options) continue
		const run = value as AsyncAction
		if (actions.has(run.name)) throw new Error(`Two actions are named ${run.name}`)
		actions.set(run.name, { run, options })
	}
	return actions
}

/** For the end of an action whose whole body is the server's: never reached in a real call. */
export function onServer(): never {
	throw new Error('This action runs on the server')
}
