import type { Doc } from './_generated/dataModel'
import type { QueryCtx } from './_generated/server'

import { ConvexError, v } from 'convex/values'

import { mutation, query } from './_generated/server'
import { viewerId } from './auth'

/**
 * The most parts one planner takes. The client cuts the text into parts of at most 300,000
 * characters (under 1 MiB each), so this allows a planner of a few megabytes and keeps a save
 * inside one transaction's limits.
 */
const MAX_PARTS = 32

const rowOf = (ctx: QueryCtx, userId: string) =>
	ctx.db
		.query('planners')
		.withIndex('by_userId', (q) => q.eq('userId', userId))
		.unique()

const restOf = (ctx: QueryCtx, userId: string) =>
	ctx.db
		.query('plannerParts')
		.withIndex('by_userId_index', (q) => q.eq('userId', userId))
		.collect()

/**
 * The signed-in account's planner as stored: its JSON text in parts, to be joined in order. Null
 * before its first save.
 */
export const get = query({
	args: {},
	handler: async (ctx) => {
		const userId = await viewerId(ctx)
		if (!userId) return null
		const row = await rowOf(ctx, userId)
		if (!row) return null
		const rest = (row.parts ?? 1) > 1 ? await restOf(ctx, userId) : []
		return { parts: [row.data, ...rest.map((part) => part.data)], updatedAt: row.updatedAt }
	},
})

/**
 * Store the planner only if the cloud still holds the copy this device last saw (`base`: its
 * `updatedAt`, null for none). Another device's save in between makes it return `false`, and the
 * caller merges and tries again.
 */
export const save = mutation({
	args: {
		parts: v.array(v.string()),
		updatedAt: v.union(v.number(), v.null()),
		base: v.union(v.number(), v.null()),
		first: v.boolean(),
	},
	handler: async (ctx, { parts, updatedAt, base, first }) => {
		const userId = await viewerId(ctx)
		if (!userId) throw new ConvexError('Not signed in')
		const [head, ...rest] = parts
		if (head === undefined || parts.length > MAX_PARTS)
			throw new ConvexError(`A planner takes 1 to ${MAX_PARTS} parts`)
		const row = await rowOf(ctx, userId)
		const fields: Pick<Doc<'planners'>, 'data' | 'parts' | 'updatedAt'> = {
			data: head,
			parts: parts.length,
			updatedAt,
		}
		if (!row) {
			if (!first) return false
			await ctx.db.insert('planners', { userId, ...fields })
		} else {
			if (first || row.updatedAt !== base) return false
			await ctx.db.patch(row._id, fields)
		}
		for (const old of await restOf(ctx, userId)) await ctx.db.delete(old._id)
		for (const [i, data] of rest.entries())
			await ctx.db.insert('plannerParts', { userId, index: i + 1, data })
		return true
	},
})
