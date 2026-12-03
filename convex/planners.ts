import { ConvexError, v } from 'convex/values'

import { mutation, query } from './_generated/server'
import { viewerId } from './auth'

/** The signed-in account's planner as stored, or null before its first save. */
export const get = query({
	args: {},
	handler: async (ctx) => {
		const userId = await viewerId(ctx)
		if (!userId) return null
		const row = await ctx.db
			.query('planners')
			.withIndex('by_userId', (q) => q.eq('userId', userId))
			.unique()
		return row && { data: row.data, updatedAt: row.updatedAt }
	},
})

/**
 * Store the planner only if the cloud still holds the copy this device last saw (`base`: its
 * `updatedAt`, null for none). Another device's save in between makes it return `false`, and the
 * caller merges and tries again.
 */
export const save = mutation({
	args: {
		data: v.string(),
		updatedAt: v.union(v.number(), v.null()),
		base: v.union(v.number(), v.null()),
		first: v.boolean(),
	},
	handler: async (ctx, { data, updatedAt, base, first }) => {
		const userId = await viewerId(ctx)
		if (!userId) throw new ConvexError('Not signed in')
		const row = await ctx.db
			.query('planners')
			.withIndex('by_userId', (q) => q.eq('userId', userId))
			.unique()
		if (!row) {
			if (!first) return false
			await ctx.db.insert('planners', { userId, data, updatedAt })
			return true
		}
		if (first || row.updatedAt !== base) return false
		await ctx.db.patch(row._id, { data, updatedAt })
		return true
	},
})
