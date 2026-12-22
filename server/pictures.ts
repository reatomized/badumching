import type { Db } from './db'

import { RpcError } from '#shared/rpc'

/**
 * The largest picture kept. The app slims covers and photos to well under this before uploading,
 * so only something other than the app sends more.
 */
const MAX_PICTURE_BYTES = 5 * 1024 * 1024

const starts = (bytes: Uint8Array, prefix: number[]) => prefix.every((byte, i) => bytes[i] === byte)
const ascii = (bytes: Uint8Array, at: number, text: string) =>
	Array.from({ length: text.length }, (_, i) => text.charCodeAt(i)).every(
		(code, i) => bytes[at + i] === code,
	)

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

export interface Pictures {
	publish(userId: string, bytes: Uint8Array, type: string): string | null
	read(id: string): { bytes: Uint8Array<ArrayBuffer>; type: string } | null
}

/**
 * Pictures by unguessable public address, which goes into the document in place of the data. What
 * is published must be a picture by its bytes and carry that picture's content type, the one it is
 * served with.
 */
export function createPictures(db: Db): Pictures {
	const insert = db.prepare('INSERT INTO pictures (id, user_id, type, bytes) VALUES (?, ?, ?, ?)')
	const select = db.prepare('SELECT type, bytes FROM pictures WHERE id = ?')
	return {
		publish: (userId, bytes, type) => {
			if (!(bytes instanceof Uint8Array)) throw new RpcError('Malformed request')
			const format = SIGNATURES.find((signature) => signature.matches(bytes))
			if (!format || format.type !== type || bytes.length > MAX_PICTURE_BYTES) return null
			const id = crypto.randomUUID()
			insert.run(id, userId, type, bytes)
			return `/pictures/${id}`
		},
		read: (id) => {
			const row = select.get(id)
			return row
				? { bytes: row['bytes'] as Uint8Array<ArrayBuffer>, type: row['type'] as string }
				: null
		},
	}
}
