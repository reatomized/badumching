import { ConvexError, v } from 'convex/values'

import { action, mutation } from './_generated/server'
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

/** The raster formats a cover or photo comes in, by the bytes each file starts with. */
const SIGNATURES: { type: string; matches: (head: Uint8Array) => boolean }[] = [
	{ type: 'image/jpeg', matches: (b) => starts(b, [0xff, 0xd8, 0xff]) },
	{
		type: 'image/png',
		matches: (b) => starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
	},
	{ type: 'image/gif', matches: (b) => ascii(b, 0, 'GIF87a') || ascii(b, 0, 'GIF89a') },
	{ type: 'image/webp', matches: (b) => ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP') },
	{ type: 'image/avif', matches: (b) => ascii(b, 4, 'ftypavif') || ascii(b, 4, 'ftypavis') },
]

const starts = (bytes: Uint8Array, prefix: number[]) => prefix.every((byte, i) => bytes[i] === byte)
const ascii = (bytes: Uint8Array, at: number, text: string) =>
	Array.from({ length: text.length }, (_, i) => text.charCodeAt(i)).every(
		(code, i) => bytes[at + i] === code,
	)

/**
 * The public link of an uploaded picture, which goes into the document in place of its data. The
 * upload URL takes whatever is sent and every link this hands out is public, so the file must be
 * a picture by its bytes, carry that picture's content type (the one it is served with), and be no
 * larger than the app makes; otherwise it is deleted and the answer is null.
 */
export const publicUrl = action({
	args: { storageId: v.id('_storage') },
	handler: async (ctx, { storageId }): Promise<string | null> => {
		if (!(await viewerId(ctx))) throw new ConvexError('Not signed in')
		const file = await ctx.storage.get(storageId)
		if (!file) throw new ConvexError('The upload is missing')
		const head = new Uint8Array(await file.slice(0, 16).arrayBuffer())
		const format = SIGNATURES.find((signature) => signature.matches(head))
		if (!format || format.type !== file.type || file.size > MAX_PICTURE_BYTES) {
			await ctx.storage.delete(storageId)
			return null
		}
		const url = await ctx.storage.getUrl(storageId)
		if (!url) throw new ConvexError('The upload is missing')
		return url
	},
})
