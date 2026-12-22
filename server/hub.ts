type Listener = (updatedAt: number | null) => void

interface Hub {
	publish: (userId: string, updatedAt: number | null) => void
	/** Returns the unsubscribe. */
	subscribe: (userId: string, listener: Listener) => () => void
}

/** Tells an account's open tabs that its planner has a new copy. In memory: it serves one process. */
export function createHub(): Hub {
	const listeners = new Map<string, Set<Listener>>()
	return {
		publish: (userId, updatedAt) => {
			for (const listener of listeners.get(userId) ?? []) listener(updatedAt)
		},
		subscribe: (userId, listener) => {
			const mine = listeners.get(userId) ?? new Set<Listener>()
			listeners.set(userId, mine.add(listener))
			return () => {
				mine.delete(listener)
				if (!mine.size && listeners.get(userId) === mine) listeners.delete(userId)
			}
		},
	}
}
