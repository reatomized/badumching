/**
 * The way around ids that only the server makes: the device names a new item, and later calls find
 * it by that name. Two mutations are enough to compare it.
 */
import { ConvexError, v } from 'convex/values'

import { checkAmount, checkDay, checkName, takeFrom } from '../shared/rules'
import { mutation } from './_generated/server'

export const add = mutation({
	args: { key: v.string(), name: v.string(), count: v.number(), added: v.string() },
	handler: async (ctx, { key, name, count, added }) => {
		const taken = await ctx.db
			.query('items')
			.withIndex('by_key', (q) => q.eq('key', key))
			.unique()
		if (taken) throw new ConvexError('This key is taken')
		await ctx.db.insert('items', {
			key,
			name: checkName(name),
			count: checkAmount(count),
			added: checkDay(added),
		})
	},
})

export const take = mutation({
	args: { key: v.string(), n: v.number() },
	handler: async (ctx, { key, n }) => {
		const item = await ctx.db
			.query('items')
			.withIndex('by_key', (q) => q.eq('key', key))
			.unique()
		if (!item) throw new ConvexError('Somebody removed this item')
		await ctx.db.patch(item._id, { count: takeFrom(item.count, n) })
	},
})
