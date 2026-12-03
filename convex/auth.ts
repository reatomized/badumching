import type { DataModel } from './_generated/dataModel'
import type { HttpRouter } from 'convex/server'

import { createClient, type GenericCtx } from '@convex-dev/better-auth'
import { convex, crossDomain } from '@convex-dev/better-auth/plugins'
import { betterAuth } from 'better-auth'
import { emailOTP, oneTimeToken } from 'better-auth/plugins'

import { components, internal } from './_generated/api'
import authConfig from './auth.config'

export const authComponent = createClient<DataModel>(components.betterAuth)

const required = (name: string) => {
	const value = process.env[name]
	if (!value) throw new Error(`Set ${name} in the Convex deployment environment`)
	return value
}

/** The sign-in email: the code, and a link that opens the app and enters the code for you. */
async function sendSignInEmail(ctx: GenericCtx<DataModel>, email: string, otp: string) {
	const link = new URL('/', required('SITE_URL'))
	link.searchParams.set('email', email)
	link.searchParams.set('code', otp)
	const key = process.env['RESEND_API_KEY']
	if (!key) {
		// Only a deployment that opted in keeps codes in a table anyone with deploy access can read.
		if (process.env['DEV_MAILBOX'] !== 'true')
			throw new Error('Set RESEND_API_KEY, or DEV_MAILBOX=true on a development deployment')
		if (!('runMutation' in ctx)) throw new Error('Sign-in email sent outside an action')
		await ctx.runMutation(internal.devMailbox.deliver, { email, code: otp, link: link.href })
		return
	}
	const response = await fetch('https://api.resend.com/emails', {
		method: 'POST',
		headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
		body: JSON.stringify({
			from: required('EMAIL_FROM'),
			to: email,
			subject: `Your badumching code: ${otp}`,
			text: `Open badumching: ${link.href}\n\nOr type this code: ${otp}\n\nIt works for five minutes.`,
		}),
	})
	if (!response.ok)
		throw new Error(`The sign-in email failed: ${response.status} ${await response.text()}`)
}

const createAuth = (ctx: GenericCtx<DataModel>) => {
	const siteUrl = required('SITE_URL')
	return betterAuth({
		baseURL: required('CONVEX_SITE_URL'),
		secret: required('BETTER_AUTH_SECRET'),
		// SITE_URL is where sign-in links point; other origins serving the same app (a tailnet
		// address, a preview) are listed comma-separated in ADDITIONAL_TRUSTED_ORIGINS.
		trustedOrigins: [
			new URL(siteUrl).origin,
			...(process.env['ADDITIONAL_TRUSTED_ORIGINS'] ?? '')
				.split(',')
				.map((origin) => origin.trim())
				.filter(Boolean)
				.map((origin) => new URL(origin).origin),
		],
		database: authComponent.adapter(ctx),
		plugins: [
			emailOTP({
				expiresIn: 300,
				sendVerificationOTP: ({ email, otp }) => sendSignInEmail(ctx, email, otp),
			}),
			// A signed-in browser tab hands its sign-in to the installed app (the handoff sheet).
			oneTimeToken({ expiresIn: 10 }),
			crossDomain({ siteUrl }),
			convex({ authConfig }),
		],
	})
}

/** Serves Better Auth's endpoints from the deployment's HTTP router. */
export function registerAuthRoutes(http: HttpRouter): void {
	authComponent.registerRoutes(http, createAuth, { cors: true })
}

/** The signed-in account's id, or null. */
export async function viewerId(ctx: GenericCtx<DataModel>) {
	const identity = await ctx.auth.getUserIdentity()
	return identity?.subject ?? null
}
