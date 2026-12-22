import type { RunRequest, RunResult, SaveResult, CloudCopy } from '#shared/api'

import { context } from '@reatom/core'
import { parse, stringify } from 'devalue'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vite-plus/test'

import { defaultData } from '#entities/planner/model/store'

import { createApp } from './app'
import { readEnv } from './env'

const ORIGIN = 'http://localhost:5173'
let app: Awaited<ReturnType<typeof createApp>>

beforeAll(async () => {
	vi.spyOn(console, 'log').mockImplementation(() => {})
	const env = readEnv({
		BETTER_AUTH_SECRET: 'x'.repeat(40),
		SITE_URL: ORIGIN,
		DEV_MAILBOX: 'true',
		TRUST_PROXY: 'true',
	})
	app = await createApp(env, ':memory:')
})
afterAll(() => app.close())

const request = (path: string, init: RequestInit = {}) =>
	app.fetch(new Request(ORIGIN + path, init))

/** Signs in with the emailed code; resolves to the session cookie. */
async function signIn(email: string, forwarded = '198.51.100.1'): Promise<string> {
	const post = (path: string, body: object) =>
		request(`/api/auth${path}`, {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				origin: ORIGIN,
				'x-forwarded-for': forwarded,
			},
			body: JSON.stringify(body),
		})
	expect((await post('/email-otp/send-verification-otp', { email, type: 'sign-in' })).status).toBe(
		200,
	)
	const mail = app.db
		.prepare('SELECT code FROM mailbox WHERE email = ? ORDER BY id DESC')
		.get(email)
	const response = await post('/sign-in/email-otp', { email, otp: mail!['code'] })
	expect(response.status).toBe(200)
	return response.headers
		.getSetCookie()
		.map((cookie) => cookie.split(';')[0])
		.join('; ')
}

const post = (
	name: string,
	cookie: string,
	params: unknown,
	headers: Record<string, string> = {},
) =>
	request(`/api/rpc/${name}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', origin: ORIGIN, cookie, ...headers },
		body: typeof params === 'string' ? params : stringify(params),
	})
async function call<T>(name: string, cookie: string, ...params: unknown[]): Promise<T> {
	const response = await post(name, cookie, params)
	const text = await response.text()
	if (!response.ok) throw new Error(`${response.status} ${text}`)
	return parse(text) as T
}

const first = (cookie: string) => {
	const doc = context.start(() => ({ ...defaultData(), updatedAt: 1 }))
	return call<SaveResult>('planner.save', cookie, {
		text: JSON.stringify(doc),
		updatedAt: 1,
		base: null,
		first: true,
		stream: null,
	})
}
const add = (text: string) =>
	stringify({
		name: 'addBlock',
		args: [{ kind: 'day', day: 'mon' }, text],
		call: { id: `id-${text}`, at: 0, offset: 0, locale: 'en' },
		added: [`id-${text}`],
		removed: [],
	})
const run = (cookie: string, over: Partial<RunRequest>) =>
	call<RunResult>('planner.run', cookie, {
		stream: 's',
		from: 1,
		commands: [],
		base: null,
		...over,
	})
const monday = async (cookie: string) => {
	const copy = await call<CloudCopy>('planner.load', cookie, null)
	return (JSON.parse(copy.text) as ReturnType<typeof defaultData>).week.days.mon.map((b) => b.text)
}

describe('planner actions', () => {
	it('keeps one planner per account, also when their requests overlap', async () => {
		const [alice, bob] = [await signIn('alice@example.com'), await signIn('bob@example.com')]
		await Promise.all([first(alice), first(bob)])
		await Promise.all(
			[1, 2, 3].flatMap((n) => [
				run(alice, { stream: `a${n}`, commands: [add(`alice ${n}`)] }),
				run(bob, { stream: `b${n}`, commands: [add(`bob ${n}`)] }),
			]),
		)
		expect((await monday(alice)).sort()).toEqual(['alice 1', 'alice 2', 'alice 3'])
		expect((await monday(bob)).sort()).toEqual(['bob 1', 'bob 2', 'bob 3'])
	})

	it('answers with the copy only to a device that has not seen it', async () => {
		const me = await signIn('copy@example.com')
		await first(me)
		const one = await run(me, { commands: [add('one')], base: 1 })
		expect(one).toMatchObject({ status: 'done', taken: 1, copy: null })
		const other = await run(me, { stream: 'other', commands: [add('two')], base: 1 })
		expect(other.status).toBe('done')
		expect(other.copy?.text).toContain('one')
	})

	it('takes each command once, in order, and says when it lost count', async () => {
		const me = await signIn('order@example.com')
		await first(me)
		await run(me, { commands: [add('one'), add('two')] })
		await run(me, { commands: [add('one'), add('two'), add('three')] })
		expect(await monday(me)).toEqual(['one', 'two', 'three'])
		expect((await run(me, { from: 5, commands: [add('five')] })).status).toBe('lost')
		expect((await run(me, { stream: 'new', from: 2, commands: [add('x')] })).status).toBe('lost')
		expect(await monday(me)).toEqual(['one', 'two', 'three'])
	})

	it('keeps what fits of a batch and stops at the command that does not', async () => {
		const me = await signIn('stop@example.com')
		await first(me)
		const result = await run(me, { commands: [add('one'), add('one'), add('two')] })
		expect(result).toMatchObject({ status: 'stopped', taken: 1 })
		expect(await monday(me)).toEqual(['one'])
	})

	it('refuses a whole document over a copy the device has not seen', async () => {
		const me = await signIn('save@example.com')
		expect(await first(me)).toEqual({ saved: true })
		expect(await first(me)).toMatchObject({ saved: false, copy: { updatedAt: 1 } })
	})
})

describe('requests', () => {
	it('turns away strangers, other sites and what is not a call', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {})
		const me = await signIn('gate@example.com')
		const status = async (response: Response | Promise<Response>) => (await response).status
		expect(await status(post('planner.load', '', [null]))).toBe(401)
		expect(await status(post('planner.load', me, [null], { origin: 'https://evil.example' }))).toBe(
			403,
		)
		expect(await status(post('planner.load', me, [null], { 'content-type': 'text/plain' }))).toBe(
			415,
		)
		expect(await status(post('store.replaceData', me, []))).toBe(404)
		expect(await status(post('planner.load', me, 'nonsense'))).toBe(400)
		expect(await status(post('planner.load', me, { not: 'a list' }))).toBe(400)
		expect(await status(post('planner.load', me, ['x'.repeat(70_000)]))).toBe(413)
		expect(await status(post('planner.run', me, [null]))).toBe(500)
	})

	it('counts sign-ins by the address the proxy saw, not one the caller made up', async () => {
		await signIn('proxy@example.com', '203.0.113.7, 198.51.100.9')
		const session = app.db
			.prepare('SELECT ipAddress FROM session ORDER BY createdAt DESC, rowid DESC')
			.get()
		expect(session!['ipAddress']).toBe('198.51.100.9')
	})

	it('publishes pictures by their bytes only', async () => {
		const me = await signIn('picture@example.com')
		const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0])
		const publish = (bytes: Uint8Array, type: string) =>
			call<string | null>('planner.publishPicture', me, bytes, type)
		const url = await publish(png, 'image/png')
		const response = await request(url!)
		expect(response.headers.get('content-type')).toBe('image/png')
		expect(new Uint8Array(await response.arrayBuffer())).toEqual(png)
		expect(await publish(new TextEncoder().encode('<script>'), 'image/png')).toBeNull()
		expect(await publish(png, 'image/svg+xml')).toBeNull()
		const big = new Uint8Array(5 * 1024 * 1024 + 1)
		big.set(png)
		expect(await publish(big, 'image/png')).toBeNull()
	})

	it('tells an open page of saves to its own account', async () => {
		const [me, other] = [await signIn('live@example.com'), await signIn('else@example.com')]
		await Promise.all([first(me), first(other)])
		const response = await request('/api/events', { headers: { cookie: me } })
		const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
		expect((await reader.read()).value).toContain('data: 1\n')
		await run(other, { commands: [add('not mine')] })
		const { updatedAt } = await run(me, { commands: [add('mine')] })
		expect((await reader.read()).value).toContain(`data: ${updatedAt}\n`)
		await reader.cancel()
		expect((await request('/api/events')).status).toBe(401)
	})

	it('lets a browser drop its session while the session goes on elsewhere', async () => {
		const me = await signIn('handoff@example.com')
		const response = await request('/api/forget', {
			method: 'POST',
			headers: { cookie: me, origin: ORIGIN },
		})
		const name = me.split('=')[0]!
		expect(
			response.headers
				.getSetCookie()
				.some((c) => c.startsWith(`${name}=;`) && c.includes('Max-Age=0')),
		).toBe(true)
		expect(await call('planner.load', me, null)).toBeNull()
	})
})
