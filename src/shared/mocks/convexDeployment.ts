// The Convex deployment stories run against: tables in atoms, and the app's functions as handlers
// of @reatomized/convex/testing's fake client. Atom state is per Reatom frame, so every story
// starts from an empty deployment. The handlers mirror convex/planners.ts, whose server logic
// convex-test covers.
import type { Backend } from '#shared/api'
import type { ConvexStoryFake, ConvexStoryParameters } from '@reatomized/convex-storybook'

import { action, atom, computed, peek } from '@reatom/core'
import { fakeIdentity } from '@reatomized/convex/testing'
import { ConvexError } from 'convex/values'

import { api } from '#convex/_generated/api'

/** The code every sign-in email of the fake deployment carries. */
export const SIGN_IN_CODE = '246810'

interface PlannerRow {
	parts: string[]
	updatedAt: number | null
}

/** Planner rows by account id. */
const planners = atom<ReadonlyMap<string, PlannerRow>>(
	new Map<string, PlannerRow>(),
	'deployment.planners',
)

/** The account id the fake gives the person signing in as `email`. */
const accountId = (email: string) => `user|${email}`

/** A `parameters.convex.setup` that answers the planner functions. */
export const deployment: NonNullable<ConvexStoryParameters['setup']> = ({ convex }) => {
	planners.set(new Map<string, PlannerRow>())
	convex.handleQuery(api.planners.get, (_args, ctx) => {
		const id = ctx.identity?.subject
		return id ? (planners().get(id) ?? null) : null
	})
	convex.handleMutation(api.planners.save, ({ parts, updatedAt, base, first }, ctx) => {
		const id = ctx.identity?.subject
		if (!id) throw new ConvexError('Not signed in')
		const row = peek(planners).get(id)
		if (row ? first || row.updatedAt !== base : !first) return false
		planners.set((all) => new Map(all).set(id, { parts, updatedAt }))
		return true
	})
}

/** A save from another device signed in to the same account, as `planners.save` stores it. */
export const saveFromAnotherDevice = action((email: string, data: string, updatedAt: number) => {
	planners.set((all) => new Map(all).set(accountId(email), { parts: [data], updatedAt }))
}, 'deployment.saveFromAnotherDevice')

/** The planner the deployment holds for `email`, parsed, or null before its first save. */
export const storedPlanner = (email: string): unknown => {
	const row = peek(planners).get(accountId(email))
	return row ? (JSON.parse(row.parts.join('')) as unknown) : null
}

/**
 * The app's backend over the story's fakes. Signing in with an emailed code sets the auth
 * library's identity; the fake email always carries `SIGN_IN_CODE`.
 */
export const fakeBackend = ({ convex, auth, provider }: ConvexStoryFake): Backend => {
	const emailed = atom<ReadonlySet<string>>(new Set<string>(), 'fakeBackend.emailed')
	const signInAs = (email: string) =>
		provider.identity.set(fakeIdentity(accountId(email), { email }))
	return {
		convex,
		auth,
		account: computed(() => {
			if (auth.status() !== 'authenticated') return null
			const identity = provider.identity()
			const email = identity?.email
			return identity && typeof email === 'string' ? { id: identity.subject, email } : null
		}, 'fakeBackend.account'),
		accounts: {
			sendCode: async (email) => {
				emailed.set((all) => new Set(all).add(email))
			},
			verifyCode: async (email, code) => {
				if (!peek(emailed).has(email) || code !== SIGN_IN_CODE) throw new Error('Invalid code')
				signInAs(email)
			},
			verifyHandoff: async () => {
				throw new Error('Handoffs are not part of the fake deployment')
			},
			createHandoff: async () => null,
			signOut: async () => {
				provider.identity.set(null)
			},
			forget: () => provider.identity.set(null),
		},
	}
}
