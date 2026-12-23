import type { MutationCtx } from './_generated/server'

import { paginationOptsValidator } from 'convex/server'
import { ConvexError, v } from 'convex/values'

import { checkAmount, checkDay, checkName, RuleError, takeFrom } from '../shared/rules'
import { internalMutation, mutation, query } from './_generated/server'

/** The reason of a broken rule reaches the client only as a `ConvexError`. */
const ruled = <T>(rule: () => T): T => {
	try {
		return rule()
	} catch (e) {
		throw e instanceof RuleError ? new ConvexError(e.message) : e
	}
}
const log = (ctx: MutationCtx, who: string, what: string) => ctx.db.insert('moves', { who, what })

export const items = query({
	args: { paginationOpts: paginationOptsValidator },
	handler: (ctx, args) => ctx.db.query('items').paginate(args.paginationOpts),
})

export const moves = query({
	args: { paginationOpts: paginationOptsValidator },
	handler: (ctx, args) => ctx.db.query('moves').order('desc').paginate(args.paginationOpts),
})

export const add = mutation({
	args: { who: v.string(), name: v.string(), count: v.number(), added: v.string() },
	handler: async (ctx, { who, ...args }) => {
		const item = ruled(() => ({
			name: checkName(args.name),
			count: checkAmount(args.count),
			added: checkDay(args.added),
		}))
		const shelf = await ctx.db.query('shelf').unique()
		if (!shelf) throw new Error('Run stock:reset first')
		if (shelf.size >= shelf.cap) throw new ConvexError(`The shelf holds ${shelf.cap} items`)
		await ctx.db.patch(shelf._id, { size: shelf.size + 1 })
		await log(ctx, who, `added ${item.name}`)
		return await ctx.db.insert('items', item)
	},
})

const found = async (ctx: MutationCtx, id: Parameters<MutationCtx['db']['get']>[0]) => {
	const item = await ctx.db.get(id as never)
	if (!item) throw new ConvexError('Somebody removed this item')
	return item as { name: string; count: number }
}

export const put = mutation({
	args: { who: v.string(), id: v.id('items'), n: v.number() },
	handler: async (ctx, { who, id, n }) => {
		const item = await found(ctx, id)
		await ctx.db.patch(id, { count: item.count + ruled(() => checkAmount(n)) })
		await log(ctx, who, `put ${n} ${item.name}`)
	},
})

export const take = mutation({
	args: { who: v.string(), id: v.id('items'), n: v.number() },
	handler: async (ctx, { who, id, n }) => {
		const item = await found(ctx, id)
		await ctx.db.patch(id, { count: ruled(() => takeFrom(item.count, n)) })
		await log(ctx, who, `took ${n} ${item.name}`)
	},
})

export const rename = mutation({
	args: { who: v.string(), id: v.id('items'), name: v.string() },
	handler: async (ctx, { who, id, name }) => {
		const item = await found(ctx, id)
		await ctx.db.patch(id, { name: ruled(() => checkName(name)) })
		await log(ctx, who, `renamed ${item.name}`)
	},
})

/** Removes an item only while its count is the one the person saw. */
export const remove = mutation({
	args: { who: v.string(), id: v.id('items'), seen: v.number() },
	handler: async (ctx, { who, id, seen }) => {
		const item = await found(ctx, id)
		if (item.count !== seen) throw new ConvexError(`${item.name} changed, so it stays`)
		const shelf = (await ctx.db.query('shelf').unique())!
		await ctx.db.patch(shelf._id, { size: shelf.size - 1 })
		await ctx.db.delete(id)
		await log(ctx, who, `removed ${item.name}`)
	},
})

/** For the harness: an empty log and `size` items. Called again until it returns true. */
export const reset = internalMutation({
	args: { size: v.number(), cap: v.number() },
	handler: async (ctx, { size, cap }) => {
		for (const table of ['items', 'moves', 'shelf'] as const) {
			const rows = await ctx.db.query(table).take(4000)
			for (const row of rows) await ctx.db.delete(row._id)
			if (rows.length === 4000) return false
		}
		await ctx.db.insert('shelf', { size, cap })
		for (let i = 0; i < size; i++)
			await ctx.db.insert('items', { name: `Item ${i}`, count: 100, added: '2026-12-01' })
		return true
	},
})
