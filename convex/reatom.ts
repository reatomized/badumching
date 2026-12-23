/**
 * Reatom's shared actions with Convex as the server: `receive` runs inside a mutation, so Convex
 * gives the transaction, the storage and the live news. The state is still one text, and a Convex
 * document holds at most 1 MiB of it.
 */
import { receive, type ServerRecord } from '@reatom/sync'
import { v } from 'convex/values'

import { stock } from '../reatom/model'
import { mutation, query } from './_generated/server'

export const sync = mutation({
	args: { request: v.string() },
	handler: async (ctx, { request }) => {
		const row = await ctx.db.query('records').unique()
		const before = row ? (JSON.parse(row.json) as ServerRecord) : null
		const { record, answer } = receive(stock, before, JSON.parse(request))
		const next = { json: JSON.stringify(record), revision: record.revision }
		if (row) await ctx.db.patch(row._id, next)
		else await ctx.db.insert('records', next)
		return JSON.stringify(answer)
	},
})

/** What a client subscribes to: it asks for the rest when this number is not its own. */
export const revision = query({
	args: {},
	handler: async (ctx) => (await ctx.db.query('records').unique())?.revision ?? 0,
})
