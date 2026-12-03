import { defineSchema, defineTable } from 'convex/server'
import { v } from 'convex/values'

// Better Auth keeps its tables inside its component.
export default defineSchema({
	/**
	 * One planner document per account, as JSON text: block ids and dates are used as object keys.
	 * A Convex document holds under 1 MiB, so the text is cut into parts: `data` is the first, and
	 * `plannerParts` holds the rest in order.
	 */
	planners: defineTable({
		userId: v.string(),
		data: v.string(),
		/** How many parts the text has, this row's included; absent means one. */
		parts: v.optional(v.number()),
		/** The document's own `updatedAt`, copied out so a save can check it without parsing. */
		updatedAt: v.union(v.number(), v.null()),
	}).index('by_userId', ['userId']),
	/** The parts of a planner's text after the first, numbered from 1. */
	plannerParts: defineTable({
		userId: v.string(),
		index: v.number(),
		data: v.string(),
	}).index('by_userId_index', ['userId', 'index']),
	/**
	 * Sign-in emails on a deployment with DEV_MAILBOX=true and no RESEND_API_KEY. Local development reads them with
	 * `mise run mailbox`; the end-to-end tests read them the same way.
	 */
	devMailbox: defineTable({
		email: v.string(),
		code: v.string(),
		link: v.string(),
	}).index('by_email', ['email']),
})
