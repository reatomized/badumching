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

/** The public link of an uploaded picture, which goes into the document in place of its data. */
export const publicUrl = mutation({
	args: { storageId: v.id('_storage') },
	handler: async (ctx, { storageId }) => {
		if (!(await viewerId(ctx))) throw new ConvexError('Not signed in')
		const url = await ctx.storage.getUrl(storageId)
		if (!url) throw new ConvexError('The upload is missing')
		return url
	},
})
