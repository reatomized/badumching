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

describe('covers', () => {
	it('hands out the link of an uploaded picture', async () => {
		const { t, alice } = setup()
		const id = await t.run((ctx) => ctx.storage.store(new Blob(['png'], { type: 'image/png' })))
		expect(await alice.mutation(api.covers.publicUrl, { storageId: id })).toMatch(/^https?:/)
	})

	it('deletes an upload that is not a picture instead of publishing it', async () => {
		const { t, alice } = setup()
		const id = await t.run((ctx) =>
			ctx.storage.store(new Blob(['<script>'], { type: 'text/html' })),
		)
		expect(await alice.mutation(api.covers.publicUrl, { storageId: id })).toBeNull()
		expect(await t.run((ctx) => ctx.db.system.get('_storage', id))).toBeNull()
	})

	it('refuses a picture larger than any the app makes', async () => {
		const { t, alice } = setup()
		const big = new Uint8Array(5 * 1024 * 1024 + 1)
		const id = await t.run((ctx) => ctx.storage.store(new Blob([big], { type: 'image/jpeg' })))
		expect(await alice.mutation(api.covers.publicUrl, { storageId: id })).toBeNull()
		expect(await t.run((ctx) => ctx.db.system.get('_storage', id))).toBeNull()
	})
})
