/**
 * Pure rules of the stockroom. Both versions use them, on both sides: Convex lets a mutation and
 * its optimistic update import the same file, so the comparison does too.
 */
export class RuleError extends Error {}

const fail = (reason: string): never => {
	throw new RuleError(reason)
}
export const checkName = (name: string): string => {
	const text = name.trim()
	return text && text.length <= 40 ? text : fail('A name has 1 to 40 characters')
}
export const checkAmount = (n: number): number =>
	Number.isSafeInteger(n) && n > 0 ? n : fail('Use a whole number above zero')
export const checkDay = (day: string): string =>
	/^\d{4}-\d\d-\d\d$/.test(day) ? day : fail('That is not a date')
export const takeFrom = (count: number, n: number): number =>
	count >= checkAmount(n) ? count - n : fail(`Only ${count} left`)

/** The date on this device, not on the server. */
export const localDay = (): string => new Date().toLocaleDateString('sv')

/** Counts how often a piece of logic ran, for the measurements. */
export const runs: Record<string, number> = {}
export const ran = (what: string): void => {
	runs[what] = (runs[what] ?? 0) + 1
}
