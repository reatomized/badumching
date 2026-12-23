import { defineSchema, defineTable } from 'convex/server'
import { v } from 'convex/values'

export default defineSchema({
	items: defineTable({
		name: v.string(),
		count: v.number(),
		added: v.string(),
		/** A name the device gives a new item, so that it can use it at once (see keyed.ts). */
		key: v.optional(v.string()),
	}).index('by_key', ['key']),
	/** One line per change, newest read first. */
	moves: defineTable({ who: v.string(), what: v.string() }),
	/** Reatom's shared state as one text (see reatom.ts). */
	records: defineTable({ json: v.string(), revision: v.number() }),
	/** One row: how full the shelf is, so that adding does not count every item. */
	shelf: defineTable({ size: v.number(), cap: v.number() }),
})
