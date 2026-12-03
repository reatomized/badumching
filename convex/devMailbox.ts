import { v } from 'convex/values'

import { internalMutation, internalQuery } from './_generated/server'

export const deliver = internalMutation({
	args: { email: v.string(), code: v.string(), link: v.string() },
	handler: async (ctx, args) => {
		await ctx.db.insert('devMailbox', args)
		console.log(`Sign-in for ${args.email}: code ${args.code}, link ${args.link}`)
	},
})

/** The newest sign-in email for an address: `convex run devMailbox:latest '{"email":"…"}'`. */
export const latest = internalQuery({
	args: { email: v.string() },
	handler: async (ctx, { email }) =>
		await ctx.db
			.query('devMailbox')
			.withIndex('by_email', (q) => q.eq('email', email))
			.order('desc')
			.first(),
})
