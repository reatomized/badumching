#!/usr/bin/env nub
// Prepares the Convex backend this checkout runs against: a local deployment with no account
// unless .env.local already names one, and the environment that sign-in needs. Safe to run
// again; it only sets what is missing.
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
const site = process.env['SITE_URL'] ?? 'http://localhost:5173'
if (!have.has('SITE_URL')) convex(['env', 'set', 'SITE_URL', site])
if (!have.has('BETTER_AUTH_SECRET')) {
	convex(['env', 'set', 'BETTER_AUTH_SECRET', randomBytes(32).toString('base64')])
}

console.log('Convex is ready. Sign-in codes land in the dev mailbox: mise run mailbox <email>')
