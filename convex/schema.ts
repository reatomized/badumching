import { defineSchema, defineTable } from 'convex/server'
import { v } from 'convex/values'

// Better Auth keeps its tables inside its component.
export default defineSchema({
	/** One planner document per account, as JSON text: block ids and dates are used as object keys. */
	planners: defineTable({
		userId: v.string(),
		data: v.string(),
		/** The document's own `updatedAt`, copied out so a save can check it without parsing. */
		updatedAt: v.union(v.number(), v.null()),
	}).index('by_userId', ['userId']),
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
