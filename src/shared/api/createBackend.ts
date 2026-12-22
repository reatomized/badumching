import type { Backend } from './backend'

import { atom, bind, computed, withConnectHook, wrap } from '@reatom/core'
import { createAuthClient } from 'better-auth/client'
import { emailOTPClient, oneTimeTokenClient } from 'better-auth/client/plugins'

import { m } from '#paraglide/messages.js'

import { loadPlanner, publishPicture, runPlanner, savePlanner } from './planner.rpc'

type Result = { error: { message?: string | undefined } | null }

const check = (fallback: string) => (result: Result) => {
	if (result.error) throw new Error(result.error.message ?? fallback)
}

/** The server this page came from. */
export function createBackend(): Backend {
	const authClient = createAuthClient({
		baseURL: window.location.origin,
		plugins: [emailOTPClient(), oneTimeTokenClient()],
	})
	const readSession = () => {
		const { data, isPending } = authClient.useSession.get()
		const user = data?.user
		return { checking: isPending, id: user?.id ?? null, email: user?.email ?? null }
	}
	const session = atom(readSession, 'backend.session').extend(
		withConnectHook(() => {
			const update = bind(() => session.set(readSession()))
			return authClient.useSession.subscribe(() => update())
		}),
	)
	const account = computed(() => {
		const { id, email } = session()
		return id && email ? { id, email } : null
	}, 'backend.account')
	const accountId = computed(() => session().id, 'backend.accountId')

	const live = atom(false, 'backend.live')
	const newest = atom<number | null>(null, 'backend.newest').extend(
		withConnectHook(() => {
			let events: EventSource | undefined
			const close = () => {
				events?.close()
				events = undefined
			}
			const onOpen = bind(() => live.set(true))
			const onError = bind(() => live.set(false))
			const onSaved = bind((stamp: number | null) => newest.set(stamp))
			const stop = accountId.subscribe((id) => {
				close()
				live.set(false)
				newest.set(null)
				if (!id) return
				events = new EventSource('/api/events')
				events.addEventListener('open', onOpen)
				events.addEventListener('error', onError)
				events.addEventListener('saved', (e) => onSaved(Number(e.data) || null))
			})
			return () => {
				stop()
				close()
			}
		}),
	)

	return {
		checking: computed(() => session().checking, 'backend.checking'),
		account,
		live,
		newest,
		load: loadPlanner,
		save: savePlanner,
		run: runPlanner,
		publish: async (picture) => {
			const bytes = new Uint8Array(await wrap(picture.arrayBuffer()))
			return publishPicture(bytes, picture.type)
		},
		accounts: {
			sendCode: (email) =>
				authClient.emailOtp
					.sendVerificationOtp({ email, type: 'sign-in' })
					.then(check(m.account_error_send())),
			verifyCode: (email, otp) =>
				authClient.signIn.emailOtp({ email, otp }).then(check(m.account_error_code())),
			verifyHandoff: async (token) => {
				check(m.account_error_handoff())(await authClient.oneTimeToken.verify({ token }))
				authClient.$store.notify('$sessionSignal')
			},
			createHandoff: async () => (await authClient.oneTimeToken.generate()).data?.token ?? null,
			signOut: () => authClient.signOut().then(check(m.account_error_sign_out())),
			forget: async () => {
				await fetch('/api/forget', { method: 'POST' })
				authClient.$store.notify('$sessionSignal')
			},
		},
	}
}
