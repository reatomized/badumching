import type { Db } from './db'
import type { Env } from './env'

import { betterAuth, type BetterAuthOptions } from 'better-auth'
import { getMigrations } from 'better-auth/db/migration'
import { emailOTP, oneTimeToken } from 'better-auth/plugins'

/** The sign-in email: the code, and a link that opens the app and enters the code for you. */
async function sendSignInEmail(env: Env, db: Db, email: string, otp: string) {
	const link = new URL('/', env.siteUrl)
	link.searchParams.set('email', email)
	link.searchParams.set('code', otp)
	const subject = `Your badumching code: ${otp}`
	const text = `Open badumching: ${link.href}\n\nOr type this code: ${otp}\n\nIt works for five minutes.`
	const post = (url: string, body: object, headers: Record<string, string> = {}) =>
		fetch(url, {
			method: 'POST',
			headers: { 'content-type': 'application/json', ...headers },
			body: JSON.stringify(body),
		})
	let response: Response
	if (env.mailGateway) {
		response = await post(env.mailGateway, { to: email, subject, body: text })
	} else if (env.resendKey) {
		if (!env.emailFrom) throw new Error('Set EMAIL_FROM to send sign-in emails')
		response = await post(
			'https://api.resend.com/emails',
			{ from: env.emailFrom, to: email, subject, text },
			{ authorization: `Bearer ${env.resendKey}` },
		)
	} else {
		// Only a server that opted in keeps codes in a table.
		if (!env.devMailbox)
			throw new Error('Set MAIL_GATEWAY_URL or RESEND_API_KEY, or DEV_MAILBOX=true in development')
		db.prepare('INSERT INTO mailbox (email, code, link) VALUES (?, ?, ?)').run(
			email,
			otp,
			link.href,
		)
		console.log(`Sign-in for ${email}: code ${otp}, link ${link.href}`)
		return
	}
	if (!response.ok)
		throw new Error(`The sign-in email failed: ${response.status} ${await response.text()}`)
}

/**
 * The request with only the last address of `X-Forwarded-For`, the one our proxy saw. The ones
 * before it are whatever the caller sent; sign-in attempts are counted per address.
 */
function asSeenByProxy(request: Request): Request {
	const caller = request.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim()
	if (!caller) return request
	const headers = new Headers(request.headers)
	headers.set('x-forwarded-for', caller)
	return new Request(request, { headers })
}

interface Auth {
	handler(request: Request): Promise<Response>
	/** The id of the account a request comes from, or null. */
	viewer: (headers: Headers) => Promise<string | null>
	/** `Set-Cookie` values that make a browser let go of its session, which stays valid elsewhere. */
	forget(): Promise<string[]>
}

export async function createAuth(env: Env, db: Db): Promise<Auth> {
	const options = {
		baseURL: env.siteUrl,
		secret: env.secret,
		// SITE_URL is where sign-in links point; other addresses serving the same app are listed.
		trustedOrigins: env.origins,
		database: db,
		plugins: [
			emailOTP({
				expiresIn: 300,
				sendVerificationOTP: ({ email, otp }) => sendSignInEmail(env, db, email, otp),
			}),
			// A signed-in browser tab hands its sign-in to the installed app (the handoff sheet).
			oneTimeToken({ expiresIn: 10 }),
		],
	} satisfies BetterAuthOptions
	const { runMigrations } = await getMigrations(options)
	await runMigrations()
	const auth = betterAuth(options)
	return {
		handler: (request) => auth.handler(env.trustProxy ? asSeenByProxy(request) : request),
		viewer: async (headers) => (await auth.api.getSession({ headers }))?.user.id ?? null,
		forget: async () => {
			const { authCookies } = await auth.$context
			return [authCookies.sessionToken, authCookies.sessionData].map(
				({ name, attributes }) =>
					`${name}=; Path=${attributes.path ?? '/'}; Max-Age=0; HttpOnly; SameSite=Lax${attributes.secure ? '; Secure' : ''}`,
			)
		},
	}
}
