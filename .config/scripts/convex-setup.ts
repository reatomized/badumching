#!/usr/bin/env nub
// Prepares the Convex backend this checkout runs against: a local deployment with no account
// unless .env.local already names one, and the environment that sign-in needs, the dev mailbox
// included. Safe to run again; it sets what is missing, and SITE_URL as described below.
import { execFileSync, type ExecFileSyncOptions } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'

const env = { ...process.env, CONVEX_AGENT_MODE: process.env['CONVEX_AGENT_MODE'] ?? 'anonymous' }

const convex = (args: string[], extra: ExecFileSyncOptions = {}): string =>
	execFileSync('nub', ['exec', 'convex', ...args], {
		encoding: 'utf8',
		stdio: ['ignore', 'pipe', 'inherit'],
		env,
		...extra,
	}).toString()

const configured =
	existsSync('.env.local') && /CONVEX_DEPLOYMENT=/.test(readFileSync('.env.local', 'utf8'))

const names = (): string[] => {
	try {
		return convex(['env', 'list'])
			.split('\n')
			.map((line) => line.split('=')[0]?.trim() ?? '')
	} catch {
		return []
	}
}

// A first push creates the deployment and .env.local; it fails while SITE_URL is unset, which
// the step below sets.
if (!configured) {
	try {
		convex(['dev', '--once', '--typecheck', 'disable'])
	} catch {
		// auth.ts asks for SITE_URL.
	}
}

const have = new Set(names())
// `mise run dev --port` passes the address it serves the app at. A deployment that points sign-in
// at another localhost port follows it; any other address was set by hand and stays.
const wanted = process.env['SITE_URL']
if (!have.has('SITE_URL')) convex(['env', 'set', 'SITE_URL', wanted ?? 'http://localhost:5173'])
else if (wanted) {
	const current = convex(['env', 'get', 'SITE_URL']).trim()
	const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/
	if (current !== wanted && local.test(current)) {
		convex(['env', 'set', 'SITE_URL', wanted])
		console.log(`Sign-in now points at ${wanted}.`)
	}
}
if (!have.has('DEV_MAILBOX')) convex(['env', 'set', 'DEV_MAILBOX', 'true'])
if (!have.has('BETTER_AUTH_SECRET')) {
	convex(['env', 'set', 'BETTER_AUTH_SECRET', randomBytes(32).toString('base64')])
}

console.log('Convex is ready. Sign-in codes land in the dev mailbox: mise run mailbox <email>')
