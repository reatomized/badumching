// Prepares the Convex backend this checkout runs against: a local deployment with no account
// unless .env.local already names one, and the environment that sign-in needs. Safe to run again; it only sets what is missing.
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'

const convex = (args, extra = {}) =>
	execFileSync('nub', ['exec', 'convex', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...extra })

const env = { ...process.env, CONVEX_AGENT_MODE: process.env.CONVEX_AGENT_MODE ?? 'anonymous' }
const configured = existsSync('.env.local') && /CONVEX_DEPLOYMENT=/.test(readFileSync('.env.local', 'utf8'))

const names = () => {
	try {
		return convex(['env', 'list'], { env })
			.split('\n')
			.map((l) => l.split('=')[0].trim())
	} catch {
		return []
	}
}

// A first push creates the deployment and .env.local; it fails while SITE_URL is unset, which is fine.
if (!configured) {
	try {
		convex(['dev', '--once', '--typecheck', 'disable'], { env })
	} catch {
		/* auth.ts asks for SITE_URL, set below */
	}
}

const have = new Set(names())
const site = process.env.SITE_URL ?? 'http://localhost:5173'
if (!have.has('SITE_URL')) convex(['env', 'set', 'SITE_URL', site], { env })
if (!have.has('BETTER_AUTH_SECRET')) convex(['env', 'set', 'BETTER_AUTH_SECRET', randomBytes(32).toString('base64')], { env })

// `convex dev` (mise run dev, or the end-to-end tests' web server) pushes the functions from here.
console.log('Convex is ready. Sign-in codes land in the dev mailbox: mise run mailbox <email>')
