import type { Computed } from '@reatom/core'
import type { ReatomAuthState, ReatomConvexClient } from '@reatomized/convex'

import { atom } from '@reatom/core'

/** The account Convex accepted. */
export interface Account {
	id: string
	email: string
}

/** Email sign-in and the handoff between a browser tab and the installed app. */
export interface Accounts {
	/** Emails a sign-in code and link; resolves once the email is on its way. */
	sendCode(email: string): Promise<void>
	verifyCode(email: string, code: string): Promise<void>
	/** Signs in with a one-time token a signed-in tab handed over. */
	verifyHandoff(token: string): Promise<void>
	/** A one-time token for the installed app, or null without a session. */
	createHandoff(): Promise<string | null>
	signOut(): Promise<void>
	/** Lets this tab go of its session without ending it on the device that holds it now. */
	forget(): void
}

export interface Backend {
	convex: ReatomConvexClient
	auth: ReatomAuthState
	/** The account Convex accepted, or null while signed out or still checking. */
	account: Computed<Account | null>
	accounts: Accounts
}

/**
 * The Convex deployment and its sign-in: `main.tsx` sets the real one, a story sets its fakes.
 * Null when the build has no Convex settings; the planner then lives on this device only, as it
 * does while signed out.
 */
export const backendAtom = atom<Backend | null>(null, 'backend')
