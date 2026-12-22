import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface Env {
	dataDir: string
	siteUrl: string
	/** Every origin the app is served from, SITE_URL's first. */
	origins: string[]
	secret: string
	/** Takes `POST { to, subject, body }` and sends it as an email; used ahead of `resendKey`. */
	mailGateway: string | undefined
	resendKey: string | undefined
	emailFrom: string | undefined
	devMailbox: boolean
	/** The server is reached only through a proxy that appends the caller's address. */
	trustProxy: boolean
}

/** Development signs sessions with a secret made once and kept beside the database. */
function devSecret(dir: string): string {
	const file = join(dir, 'secret')
	if (!existsSync(file)) {
		mkdirSync(dir, { recursive: true })
		writeFileSync(file, randomBytes(32).toString('base64'), { mode: 0o600 })
	}
	return readFileSync(file, 'utf8')
}

/** The server's settings from the environment (README, "Deploy"). */
export function readEnv(vars: NodeJS.ProcessEnv, { dev = false } = {}): Env {
	const need = (name: string) => {
		const value = vars[name]
		if (!value) throw new Error(`Set ${name} in the server's environment`)
		return value
	}
	const dataDir = vars['DATA_DIR'] ?? '.var/data'
	const siteUrl = dev ? (vars['SITE_URL'] ?? 'http://localhost:5173') : need('SITE_URL')
	const others = (vars['ADDITIONAL_TRUSTED_ORIGINS'] ?? '')
		.split(',')
		.map((origin) => origin.trim())
		.filter(Boolean)
	const mailGateway = vars['MAIL_GATEWAY_URL'] || undefined
	const resendKey = vars['RESEND_API_KEY'] || undefined
	return {
		dataDir,
		siteUrl,
		origins: [siteUrl, ...others].map((url) => new URL(url).origin),
		secret: vars['BETTER_AUTH_SECRET'] ?? (dev ? devSecret(dataDir) : need('BETTER_AUTH_SECRET')),
		mailGateway,
		resendKey,
		emailFrom: vars['EMAIL_FROM'],
		devMailbox: vars['DEV_MAILBOX'] === 'true' || (dev && !mailGateway && !resendKey),
		trustProxy: vars['TRUST_PROXY'] === 'true',
	}
}
