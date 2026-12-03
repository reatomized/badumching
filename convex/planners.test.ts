import { convexTest } from 'convex-test'
import { describe, expect, it } from 'vite-plus/test'

import { api } from './_generated/api'
import schema from './schema'

// The functions only: a glob that took the tests too would import one test file from another.
const modules = import.meta.glob(['./**/*.ts', '!./**/*.test.ts'])

const setup = () => {
	const t = convexTest(schema, modules)
	return { t, alice: t.withIdentity({ subject: 'alice' }), bob: t.withIdentity({ subject: 'bob' }) }
}

const doc = (updatedAt: number) => ({ parts: [JSON.stringify({ updatedAt })], updatedAt })

describe('planners', () => {
	it('keeps one planner per account and shows each account only its own', async () => {
		const { alice, bob } = setup()
		expect(await alice.query(api.planners.get, {})).toBeNull()
		expect(await alice.mutation(api.planners.save, { ...doc(1), base: null, first: true })).toBe(
			true,
		)
		expect(await alice.query(api.planners.get, {})).toEqual(doc(1))
		expect(await bob.query(api.planners.get, {})).toBeNull()
	})

	it('stores a save only over the copy the device last saw', async () => {
		const { alice } = setup()
		await alice.mutation(api.planners.save, { ...doc(1), base: null, first: true })
		expect(await alice.mutation(api.planners.save, { ...doc(2), base: 1, first: false })).toBe(true)
		// Another device still thinks the cloud holds 1: refused, the cloud keeps 2.
		expect(await alice.mutation(api.planners.save, { ...doc(3), base: 1, first: false })).toBe(
			false,
		)
		expect(await alice.query(api.planners.get, {})).toEqual(doc(2))
	})

	it('refuses a first save once the account has a planner, and an update before it has one', async () => {
		const { alice } = setup()
		expect(await alice.mutation(api.planners.save, { ...doc(1), base: null, first: false })).toBe(
			false,
		)
		await alice.mutation(api.planners.save, { ...doc(1), base: null, first: true })
		expect(await alice.mutation(api.planners.save, { ...doc(5), base: null, first: true })).toBe(
			false,
		)
		expect(await alice.query(api.planners.get, {})).toEqual(doc(1))
	})

	it('keeps a planner larger than one document in parts, and drops parts it no longer needs', async () => {
		const { t, alice } = setup()
		const big = ['a', 'b', 'c'].map((c) => c.repeat(900_000))
		expect(
			await alice.mutation(api.planners.save, {
				parts: big,
				updatedAt: 1,
				base: null,
				first: true,
			}),
		).toBe(true)
		expect(await alice.query(api.planners.get, {})).toEqual({ parts: big, updatedAt: 1 })
		await alice.mutation(api.planners.save, { ...doc(2), base: 1, first: false })
		expect(await alice.query(api.planners.get, {})).toEqual(doc(2))
		expect(await t.run((ctx) => ctx.db.query('plannerParts').collect())).toEqual([])
	})

	it('reads a planner stored whole in one row', async () => {
		const { t, alice } = setup()
		await t.run((ctx) =>
			ctx.db.insert('planners', { userId: 'alice', data: '{"updatedAt":1}', updatedAt: 1 }),
		)
		expect(await alice.query(api.planners.get, {})).toEqual(doc(1))
	})

	it('reads nothing and writes nothing while signed out', async () => {
		const { t } = setup()
		expect(await t.query(api.planners.get, {})).toBeNull()
		await expect(
			t.mutation(api.planners.save, { ...doc(1), base: null, first: true }),
		).rejects.toThrow(/Not signed in/)
		await expect(t.mutation(api.covers.uploadUrl, {})).rejects.toThrow(/Not signed in/)
	})
})
