import { convexClient, crossDomainClient } from '@convex-dev/better-auth/client/plugins'
import { computed } from '@reatom/core'
import { reatomAuthState, reatomConvexClient } from '@reatomized/convex'
import { reatomBetterAuthProvider } from '@reatomized/convex/better-auth'
import { createAuthClient } from 'better-auth/client'
import { emailOTPClient, oneTimeTokenClient } from 'better-auth/client/plugins'

const createBackend = (url: string, siteUrl: string) => {
	const convex = reatomConvexClient(url)
	const authClient = createAuthClient({
		baseURL: siteUrl,
		plugins: [
			convexClient(),
			crossDomainClient({ storagePrefix: 'badumching.auth' }),
			emailOTPClient(),
			oneTimeTokenClient(),
		],
	})
	const provider = reatomBetterAuthProvider(authClient)
	const auth = reatomAuthState(convex, provider)
	/** The account Convex accepted, or null while signed out or still checking. */
	const account = computed(() => {
		if (auth.status() !== 'authenticated') return null
		const user = provider.data()?.user
		return user ? { id: user.id, email: user.email } : null
	}, 'backend.account')
	return { convex, authClient, provider, auth, account }
}

export type Backend = ReturnType<typeof createBackend>

const url = import.meta.env['VITE_CONVEX_URL'] as string | undefined
const siteUrl = import.meta.env['VITE_CONVEX_SITE_URL'] as string | undefined

/**
 * The Convex deployment and its sign-in, or null when the build has no Convex settings. Without
 * one the planner lives on this device only, exactly as it does while signed out.
 */
export const backend: Backend | null = url && siteUrl ? createBackend(url, siteUrl) : null
