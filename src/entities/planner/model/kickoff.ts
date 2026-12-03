import { planCampaign, type CampaignPlan } from './social'
import { parseISODate } from './week'
import { parseEstimate, planWorkback, type WorkbackCard, type WorkbackPlan } from './workback'

/**
 * Kickoff: a launch, a talk or any dated project set up in one go. This is the pure part: the
 * pieces of work as the agent gives them (or a starter set), checked and linked, then planned back
 * from the day with the campaign posts around it. The WebMCP tool turns the result into pages.
 */

export interface KickoffTaskInput {
	text: string
	/** Working days, as people write them: "2d", "1w", "4h", or a bare number. 1 day when unset. */
	estimate?: string | number | undefined
	/** The texts of the tasks this one waits for, comma-separated (or a list). */
	after?: string | string[] | undefined
}

export interface KickoffTask {
	id: string
	text: string
	/** Working days; absent → 1. */
	estimate?: number | undefined
	/** Ids of the tasks this one waits for. */
	after: string[]
}

/** The work a launch usually breaks into, used when none is given. */
export const STARTER_TASKS: KickoffTaskInput[] = [
	{ text: 'Define what ships', estimate: '1d' },
	{ text: 'Build it', estimate: '5d', after: 'Define what ships' },
	{ text: 'Test and fix', estimate: '2d', after: 'Build it' },
	{ text: 'Write the announcement', estimate: '1d', after: 'Define what ships' },
	{ text: 'Ship it', estimate: '1d', after: 'Test and fix, Write the announcement' },
]

const tryJson = (raw: string): unknown => {
	try {
		return JSON.parse(raw)
	} catch {
		return raw
	}
}

/**
 * The tasks as given, checked and linked by id: every text present and unique, every estimate
 * readable, every `after` naming exactly one other task. Throws a plain Error that names the
 * task; the tool passes the message on.
 */
export function parseKickoffTasks(raw: unknown, uid: () => string): KickoffTask[] {
	const list = typeof raw === 'string' ? tryJson(raw) : raw
	if (!Array.isArray(list) || !list.length)
		throw new Error('tasks must be a list of { text, estimate?, after? }.')
	if (list.length > 30) throw new Error(`That is ${list.length} tasks; a kickoff takes up to 30.`)
	const texts = list.map((t, i) => {
		if (!t || typeof t !== 'object') throw new Error(`Task ${i + 1} is not an object with a text.`)
		const raw = (t as { text?: unknown }).text
		const text = (typeof raw === 'string' || typeof raw === 'number' ? String(raw) : '').trim()
		if (!text) throw new Error(`Task ${i + 1} has no text.`)
		return text
	})
	const seen = new Map<string, number>()
	texts.forEach((t, i) => {
		const k = t.toLowerCase()
		if (seen.has(k))
			throw new Error(`"${t}" is listed twice (tasks ${seen.get(k)! + 1} and ${i + 1}).`)
		seen.set(k, i)
	})
	const ids = texts.map(() => uid())
	return list.map((t, i) => {
		const o = t as KickoffTaskInput
		let estimate: number | undefined
		if (o.estimate != null && String(o.estimate).trim() !== '') {
			const days = parseEstimate(String(o.estimate))
			if (days == null)
				throw new Error(
					`The estimate "${o.estimate}" on "${texts[i]}" does not read as working days; write it like "2d", "1w" or "4h".`,
				)
			estimate = days
		}
		const names = Array.isArray(o.after) ? o.after.map(String) : String(o.after ?? '').split(',')
		const after = names
			.map((n) => n.trim())
			.filter(Boolean)
			.map((n) => {
				const k = n.toLowerCase()
				const exact = texts.findIndex((x) => x.toLowerCase() === k)
				const hits =
					exact >= 0
						? [exact]
						: texts.map((x, j) => (x.toLowerCase().includes(k) ? j : -1)).filter((j) => j >= 0)
				if (hits.length === 0)
					throw new Error(`"${texts[i]}" waits for "${n}", which is not one of the tasks.`)
				if (hits.length > 1)
					throw new Error(
						`"${n}" on "${texts[i]}" matches ${hits.length} tasks: ${hits.map((j) => `"${texts[j]}"`).join(', ')}. Use more of the name.`,
					)
				if (hits[0] === i) throw new Error(`"${texts[i]}" cannot wait for itself.`)
				return ids[hits[0]!]!
			})
		return { id: ids[i]!, text: texts[i]!, estimate, after: [...new Set(after)] }
	})
}

export interface Kickoff {
	cards: WorkbackCard[]
	/** The timeline: the work back from the day. */
	plan: WorkbackPlan
	/** The posts around the day, when platforms were given. */
	campaign?: CampaignPlan | undefined
}

/** Plan the work back from the day and the campaign around it. Throws, naming a loop among the tasks, with a message to pass on. */
export function planKickoff(o: {
	name: string
	date: string
	today: string
	tasks: KickoffTask[]
	platforms?: string[] | undefined
}): Kickoff {
	const cards: WorkbackCard[] = o.tasks.map((t) => ({
		id: t.id,
		name: t.text,
		estimate: t.estimate,
		dependsOn: t.after,
	}))
	const plan = planWorkback(cards, o.date, parseISODate(o.today))
	const campaign = o.platforms?.length
		? planCampaign({ event: o.name, date: o.date, today: o.today, platforms: o.platforms })
		: undefined
	return { cards, plan, campaign }
}
