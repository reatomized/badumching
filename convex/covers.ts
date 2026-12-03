import { ConvexError, v } from 'convex/values'

import { mutation } from './_generated/server'
import { viewerId } from './auth'

/** Where to POST one picture. Only signed-in accounts upload. */
export const uploadUrl = mutation({
	args: {},
	handler: async (ctx) => {
		if (!(await viewerId(ctx))) throw new ConvexError('Not signed in')
		return await ctx.storage.generateUploadUrl()
	},
})

/**
 * The largest picture kept. The app slims covers and photos to well under this before uploading,
 * so only something other than the app sends more.
 */
const MAX_PICTURE_BYTES = 5 * 1024 * 1024

/**
 * The public link of an uploaded picture, which goes into the document in place of its data. An
 * upload that is not a picture, or is larger than any the app makes, is deleted instead and the
 * answer is null: the upload URL takes whatever is sent, and every link this hands out is public.
 */
export const publicUrl = mutation({
	args: { storageId: v.id('_storage') },
	handler: async (ctx, { storageId }) => {
		if (!(await viewerId(ctx))) throw new ConvexError('Not signed in')
		const file = await ctx.db.system.get('_storage', storageId)
		if (!file) throw new ConvexError('The upload is missing')
		if (!file.contentType?.startsWith('image/') || file.size > MAX_PICTURE_BYTES) {
			// Returned, not thrown: a mutation that throws is rolled back, the delete with it.
			await ctx.storage.delete(storageId)
			return null
		}
		const url = await ctx.storage.getUrl(storageId)
		if (!url) throw new ConvexError('The upload is missing')
		return url
	},
})
