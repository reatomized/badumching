// The server stories sign in to: tables in atoms, answering with the functions the real server
// runs (inbox.ts), so a story's commands are really replayed. Atom state is per Reatom frame, so
// every story starts from an empty server.
import type { Backend } from '#shared/api'

import { action, atom, computed, peek, wrap } from '@reatom/core'

import { takeCommands, takeSave, type Stored } from '#entities/planner'

/** The code every sign-in email of the fake server carries. */
export const SIGN_IN_CODE = '246810'

/** Planners by account id. */
const planners = atom<ReadonlyMap<string, Stored>>(new Map<string, Stored>(), 'server.planners')
/** How many commands of each stream they hold. */
const streams = atom<ReadonlyMap<string, number>>(new Map<string, number>(), 'server.streams')

const accountId = (email: string) => `user|${email}`

const store = (id: string, planner: Stored) => planners.set((all) => new Map(all).set(id, planner))

/** A save from another device signed in to the same account. */
export const saveFromAnotherDevice = action((email: string, text: string, updatedAt: number) => {
	store(accountId(email), { text, updatedAt })
}, 'server.saveFromAnotherDevice')

/** The planner the server holds for `email`, parsed, or null before its first save. */
export const storedPlanner = (email: string): unknown => {
	const planner = peek(planners).get(accountId(email))
	return planner ? (JSON.parse(planner.text) as unknown) : null
}

/** The app's backend over that server; the fake email always carries `SIGN_IN_CODE`. */
export const fakeBackend = (): Backend => {
	const emailed = atom<ReadonlySet<string>>(new Set<string>(), 'fakeBackend.emailed')
	const session = atom<{ id: string; email: string } | null>(null, 'fakeBackend.session')
	const mine = () => {
		const account = peek(session)
		if (!account) throw new Error('Not signed in')
		return account.id
	}
	/** Answers a moment later, as a request does. */
	const answer = <T>(fn: () => T) => wrap(Promise.resolve()).then(wrap(fn))
	return {
		checking: computed(() => false, 'fakeBackend.checking'),
		account: session,
		live: computed(() => session() !== null, 'fakeBackend.live'),
		newest: computed(() => {
			const id = session()?.id
			return (id && planners().get(id)?.updatedAt) || null
		}, 'fakeBackend.newest'),
		load: (stream) =>
			answer(() => {
				const planner = peek(planners).get(mine())
				return planner ? { ...planner, taken: peek(streams).get(stream ?? '') ?? 0 } : null
			}),
		save: (request) =>
			answer(() => {
				const id = mine()
				const { stored, result } = takeSave(
					peek(planners).get(id) ?? null,
					peek(streams).get(request.stream ?? '') ?? null,
					request,
				)
				if (stored) store(id, stored)
				return result
			}),
		run: (request) =>
			answer(() => {
				const id = mine()
				const { stored, taken, result } = takeCommands(
					peek(planners).get(id) ?? null,
					peek(streams).get(request.stream) ?? null,
					request,
				)
				if (taken !== null) streams.set((all) => new Map(all).set(request.stream, taken))
				if (stored) store(id, stored)
				return result
			}),
		publish: async () => null,
		accounts: {
			sendCode: async (email) => {
				emailed.set((all) => new Set(all).add(email))
			},
			verifyCode: async (email, code) => {
				if (!peek(emailed).has(email) || code !== SIGN_IN_CODE) throw new Error('Invalid code')
				session.set({ id: accountId(email), email })
			},
			verifyHandoff: async () => {
				throw new Error('Handoffs are not part of the fake server')
			},
			createHandoff: async () => null,
			signOut: async () => {
				session.set(null)
			},
			forget: async () => {
				session.set(null)
			},
		},
	}
}
