import type { Backend } from './backend'

import { convexClient, crossDomainClient } from '@convex-dev/better-auth/client/plugins'
import { computed } from '@reatom/core'
import { reatomAuthState, reatomConvexClient } from '@reatomized/convex'
import { reatomBetterAuthProvider } from '@reatomized/convex/better-auth'
import { createAuthClient } from 'better-auth/client'
import { emailOTPClient, oneTimeTokenClient } from 'better-auth/client/plugins'

import { m } from '#paraglide/messages.js'

const STORAGE_PREFIX = 'badumching.auth'

type Result = { error: { message?: string | undefined } | null }

const check = (fallback: string) => (result: Result) => {
	if (result.error) throw new Error(result.error.message ?? fallback)
}

/** The deployment at `url`, with Better Auth sign-in served from `siteUrl`. */
export function createBackend(url: string, siteUrl: string): Backend {
	const convex = reatomConvexClient(url)
	const authClient = createAuthClient({
		baseURL: siteUrl,
		plugins: [
			convexClient(),
			crossDomainClient({ storagePrefix: STORAGE_PREFIX }),
			emailOTPClient(),
			oneTimeTokenClient(),
		],
	})
	const provider = reatomBetterAuthProvider(authClient)
	const auth = reatomAuthState(convex, provider)
	const account = computed(() => {
		if (auth.status() !== 'authenticated') return null
		const user = provider.data()?.user
		return user ? { id: user.id, email: user.email } : null
	}, 'backend.account')

	return {
		convex,
		auth,
		account,
		accounts: {
			sendCode: (email) =>
				authClient.emailOtp
					.sendVerificationOtp({ email, type: 'sign-in' })
					.then(check(m.account_error_send())),
			verifyCode: (email, otp) =>
				authClient.signIn.emailOtp({ email, otp }).then(check(m.account_error_code())),
			verifyHandoff: async (token) => {
				check(m.account_error_handoff())(await authClient.oneTimeToken.verify({ token }))
				void authClient.updateSession()
			},
			createHandoff: async () => (await authClient.oneTimeToken.generate()).data?.token ?? null,
			signOut: () => authClient.signOut().then(check(m.account_error_sign_out())),
			forget: () => {
				for (const key of Object.keys(localStorage))
					if (key.startsWith(STORAGE_PREFIX)) localStorage.removeItem(key)
				void authClient.updateSession()
			},
		},
	}
}
