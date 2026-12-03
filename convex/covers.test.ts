import type { Id } from './_generated/dataModel'

import { convexTest } from 'convex-test'
import { describe, expect, it } from 'vite-plus/test'

import { api } from './_generated/api'
import schema from './schema'

// The functions only: a glob that took the tests too would import one test file from another.
const modules = import.meta.glob(['./**/*.ts', '!./**/*.test.ts'])

const setup = () => {
	const t = convexTest(schema, modules)
	return { t, alice: t.withIdentity({ subject: 'alice' }) }
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]
const store = (t: ReturnType<typeof setup>['t'], parts: BlobPart[], type: string) =>
	t.run((ctx) => ctx.storage.store(new Blob(parts, { type })))
const exists = (t: ReturnType<typeof setup>['t'], id: Id<'_storage'>) =>
	t.run(async (ctx) => (await ctx.db.system.get('_storage', id)) !== null)

describe('covers.publicUrl', () => {
	it('hands out the link of an uploaded picture', async () => {
		const { t, alice } = setup()
		const id = await store(t, [new Uint8Array(PNG)], 'image/png')
		expect(await alice.action(api.covers.publicUrl, { storageId: id })).toMatch(/^https?:/)
	})

	it('deletes an upload that is not a picture instead of publishing it', async () => {
		const { t, alice } = setup()
		const id = await store(t, ['<script>'], 'text/html')
		expect(await alice.action(api.covers.publicUrl, { storageId: id })).toBeNull()
		expect(await exists(t, id)).toBe(false)
	})

	it('deletes other bytes labelled as a picture', async () => {
		const { t, alice } = setup()
		const id = await store(t, ['<html><script>alert(1)</script>'], 'image/png')
		expect(await alice.action(api.covers.publicUrl, { storageId: id })).toBeNull()
		expect(await exists(t, id)).toBe(false)
	})

	it('deletes a picture served as another type', async () => {
		const { t, alice } = setup()
		const id = await store(t, [new Uint8Array(PNG)], 'image/svg+xml')
		expect(await alice.action(api.covers.publicUrl, { storageId: id })).toBeNull()
	})

	it('refuses a picture larger than any the app makes', async () => {
		const { t, alice } = setup()
		const big = new Uint8Array(5 * 1024 * 1024 + 1)
		big.set(PNG)
		const id = await store(t, [big], 'image/png')
		expect(await alice.action(api.covers.publicUrl, { storageId: id })).toBeNull()
		expect(await exists(t, id)).toBe(false)
	})
})
