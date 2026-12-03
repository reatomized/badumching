import type { Id } from '#convex/_generated/dataModel'
import type { AppData, Block, List, Week } from '../model/types'

import { peek, wrap } from '@reatom/core'

import { api } from '#convex/_generated/api'
import { m } from '#paraglide/messages.js'
import { backendAtom } from '#shared/api'
import { COVER, PHOTO, blobFromDataUrl, isHeavy, slimDataUrl } from '#shared/lib'

/**
 * Cover images and sync. An upload lands in the document as a data URL so it shows at once,
 * signed in or not. Before the document is pushed, every embedded cover is uploaded to the
 * account's Convex file storage and replaced by its URL, so other devices get a link
 * rather than a megabyte of base64. Unsplash covers and the bundled default are URLs already.
 */

export const isDataUrl = (s?: string): s is string => !!s && s.startsWith('data:')

/** Let the browser fetch the hosted image before the page swaps to it, so nothing flashes. */
function preload(url: string): Promise<void> {
	return new Promise((resolve) => {
		const img = new Image()
		img.onload = () => resolve()
		img.onerror = () => resolve()
		img.src = url
	})
}

/**
 * Upload an embedded cover to Convex file storage for the signed-in account; resolves to its
 * public URL. Resolves to null while signed out; throws when the upload itself fails.
 */
async function upload(dataUrl: string): Promise<string | null> {
	const backend = peek(backendAtom)
	if (!backend || !peek(backend.account)) return null
	const blob = blobFromDataUrl(dataUrl)
	const postUrl = await wrap(backend.convex.mutation(api.covers.uploadUrl, {}))
	const response = await wrap(
		fetch(postUrl, {
			method: 'POST',
			headers: { 'content-type': blob.type },
			body: blob,
		}),
	)
	if (!response.ok)
		throw new Error(
			m.cover_upload_failed({ status: `${response.status} ${response.statusText}`.trim() }),
		)
	const { storageId } = (await wrap(response.json())) as { storageId: Id<'_storage'> }
	const url = await wrap(backend.convex.mutation(api.covers.publicUrl, { storageId }))
	if (!url) throw new Error(m.cover_upload_refused())
	await wrap(preload(url))
	return url
}

/** Every block in the document, wherever it lives, passed through `fn` (children included). */
async function mapBlocks(
	data: AppData,
	fn: (b: Block) => Promise<Block>,
): Promise<{ data: AppData; changed: boolean }> {
	let changed = false
	const one = async (b: Block): Promise<Block> => {
		const next = await fn(b)
		const children = b.children?.length ? await Promise.all(b.children.map(one)) : b.children
		if (next !== b || (children && children.some((c, i) => c !== b.children![i]))) {
			changed = true
			return { ...next, ...(children ? { children } : {}) }
		}
		return b
	}
	const many = (blocks: Block[]) => Promise.all(blocks.map(one))
	const week = async (w: Week): Promise<Week> => {
		const days = { ...w.days }
		for (const k of Object.keys(days) as (keyof Week['days'])[]) days[k] = await many(days[k])
		return { ...w, days }
	}
	const list = async (l: List): Promise<List> => ({
		...l,
		items: await many(l.items),
		...(l.entries
			? {
					entries: await Promise.all(
						l.entries.map(async (e) => ({ ...e, blocks: await many(e.blocks) })),
					),
				}
			: {}),
		...(l.template ? { template: await many(l.template) } : {}),
		...(l.columns
			? {
					columns: await Promise.all(
						l.columns.map(async (c) => ({ ...c, blocks: await many(c.blocks) })),
					),
				}
			: {}),
		...(l.schedule
			? {
					schedule: Object.fromEntries(
						await Promise.all(
							Object.entries(l.schedule).map(async ([d, bs]) => [d, await many(bs)]),
						),
					),
				}
			: {}),
	})
	const out: AppData = {
		...data,
		week: await week(data.week),
		archive: await Promise.all(data.archive.map(week)),
		lists: await Promise.all(data.lists.map(list)),
	}
	return { data: changed ? out : data, changed }
}

/** A copy of the document with embedded photos taken out of its blocks (the caption stays). */
export function withoutEmbeddedImages(data: AppData): AppData {
	let out = data
	// Synchronous walk: the async mapper is for uploads; here nothing waits.
	const strip = (blocks: Block[]): Block[] =>
		blocks.map((b) => {
			const children = b.children?.length ? strip(b.children) : b.children
			if (!isDataUrl(b.src) && children === b.children) return b
			const { src, ...rest } = b
			return {
				...rest,
				...(isDataUrl(src) ? {} : src ? { src } : {}),
				...(children ? { children } : {}),
			}
		})
	const week = (w: Week): Week => ({
		...w,
		days: Object.fromEntries(
			Object.entries(w.days).map(([k, bs]) => [k, strip(bs)]),
		) as Week['days'],
	})
	out = {
		...out,
		week: week(out.week),
		archive: out.archive.map(week),
		lists: out.lists.map((l) => ({
			...l,
			items: strip(l.items),
			...(l.entries ? { entries: l.entries.map((e) => ({ ...e, blocks: strip(e.blocks) })) } : {}),
			...(l.template ? { template: strip(l.template) } : {}),
			...(l.columns ? { columns: l.columns.map((c) => ({ ...c, blocks: strip(c.blocks) })) } : {}),
			...(l.schedule
				? {
						schedule: Object.fromEntries(
							Object.entries(l.schedule).map(([d, bs]) => [d, strip(bs)]),
						),
					}
				: {}),
		})),
	}
	return out
}

/** True when any embedded cover or photo is heavier than its profile allows. */
export function hasHeavyImages(data: AppData): boolean {
	if (isHeavy(data.settings.cover, COVER) || data.lists.some((l) => isHeavy(l.cover, COVER)))
		return true
	const blocks = (bs: Block[]): boolean =>
		bs.some((b) => isHeavy(b.src, PHOTO) || (b.children?.length ? blocks(b.children) : false))
	const week = (w: Week) => Object.values(w.days).some(blocks)
	return (
		week(data.week) ||
		data.archive.some(week) ||
		data.lists.some(
			(l) =>
				blocks(l.items) ||
				(l.entries?.some((e) => blocks(e.blocks)) ?? false) ||
				(l.template ? blocks(l.template) : false) ||
				(l.columns?.some((c) => blocks(c.blocks)) ?? false) ||
				(l.schedule ? Object.values(l.schedule).some(blocks) : false),
		)
	)
}

/** Every block of a document, children included, in no particular order. */
function eachBlock(data: AppData, fn: (b: Block) => void) {
	const many = (bs: Block[]) => {
		for (const b of bs) {
			fn(b)
			if (b.children?.length) many(b.children)
		}
	}
	const week = (w: Week) => Object.values(w.days).forEach(many)
	week(data.week)
	data.archive.forEach(week)
	for (const l of data.lists) {
		many(l.items)
		l.entries?.forEach((e) => many(e.blocks))
		if (l.template) many(l.template)
		l.columns?.forEach((c) => many(c.blocks))
		if (l.schedule) Object.values(l.schedule).forEach(many)
	}
}

/**
 * The picture changes between `before` and `after` (covers and photos slimmed or hosted), made to
 * `onto`: a newer document that was edited while those pictures were being worked on. Only a
 * picture that is still the one the work started from is swapped, so nothing typed, added, removed
 * or replaced in the meantime is touched. Resolves to `onto` itself when nothing carries over.
 */
export function carryImages(before: AppData, after: AppData, onto: AppData): AppData {
	const swaps = new Map<string, string>()
	const note = (was: string | undefined, now: string | undefined) => {
		if (was && now && was !== now) swaps.set(was, now)
	}
	note(before.settings.cover, after.settings.cover)
	const afterLists = new Map(after.lists.map((l) => [l.id, l]))
	for (const l of before.lists) note(l.cover, afterLists.get(l.id)?.cover)
	const afterSrc = new Map<string, string>()
	eachBlock(after, (b) => {
		if (b.src) afterSrc.set(b.id, b.src)
	})
	eachBlock(before, (b) => note(b.src, afterSrc.get(b.id)))
	if (!swaps.size) return onto

	let changed = false
	const swap = (v: string | undefined) => {
		const to = v ? swaps.get(v) : undefined
		if (to) changed = true
		return to ?? v
	}
	const many = (bs: Block[]): Block[] => {
		let touched = false
		const out = bs.map((b) => {
			const src = swap(b.src)
			const children = b.children?.length ? many(b.children) : b.children
			if (src === b.src && children === b.children) return b
			touched = true
			return {
				...b,
				...(src !== b.src ? { src } : {}),
				...(children !== b.children ? { children } : {}),
			}
		})
		return touched ? out : bs
	}
	const week = (w: Week): Week => ({
		...w,
		days: Object.fromEntries(
			Object.entries(w.days).map(([k, bs]) => [k, many(bs)]),
		) as Week['days'],
	})
	const settingsCover = swap(onto.settings.cover)
	const out: AppData = {
		...onto,
		settings:
			settingsCover === onto.settings.cover
				? onto.settings
				: { ...onto.settings, cover: settingsCover },
		week: week(onto.week),
		archive: onto.archive.map(week),
		lists: onto.lists.map((l) => {
			const cover = swap(l.cover)
			return {
				...l,
				...(cover !== l.cover ? { cover } : {}),
				items: many(l.items),
				...(l.entries ? { entries: l.entries.map((e) => ({ ...e, blocks: many(e.blocks) })) } : {}),
				...(l.template ? { template: many(l.template) } : {}),
				...(l.columns ? { columns: l.columns.map((c) => ({ ...c, blocks: many(c.blocks) })) } : {}),
				...(l.schedule
					? {
							schedule: Object.fromEntries(
								Object.entries(l.schedule).map(([d, bs]) => [d, many(bs)]),
							),
						}
					: {}),
			}
		}),
	}
	return changed ? { ...out, updatedAt: Date.now() } : onto
}

/**
 * Every embedded cover and photo brought within its size budget: pictures that came in before
 * there was one, or were pasted in whole. Resolves to the changed document (freshly stamped), or
 * null when everything already fit.
 */
export async function slimEmbedded(data: AppData): Promise<AppData | null> {
	if (!hasHeavyImages(data)) return null
	let changed = false
	let settings = data.settings
	if (isHeavy(settings.cover, COVER)) {
		const cover = await slimDataUrl(settings.cover!, COVER)
		if (cover !== settings.cover) {
			settings = { ...settings, cover }
			changed = true
		}
	}
	const lists: List[] = []
	for (const list of data.lists) {
		if (isHeavy(list.cover, COVER)) {
			const cover = await slimDataUrl(list.cover!, COVER)
			if (cover !== list.cover) {
				lists.push({ ...list, cover })
				changed = true
				continue
			}
		}
		lists.push(list)
	}
	const photos = await mapBlocks({ ...data, settings, lists }, async (b) => {
		if (!isHeavy(b.src, PHOTO)) return b
		const src = await slimDataUrl(b.src!, PHOTO)
		return src === b.src ? b : { ...b, src }
	})
	changed = changed || photos.changed
	return changed ? { ...photos.data, updatedAt: Date.now() } : null
}

/**
 * Replace every embedded cover and page photo in a document with a hosted one. Resolves to the
 * changed document (freshly stamped), or null when there was nothing to move or no session to move it with.
 */
export async function migrateCovers(data: AppData): Promise<AppData | null> {
	// Uploads run between awaits, so they carry the caller's Reatom frame with them.
	const uploadCover = wrap(upload)
	let changed = false
	let settings = data.settings
	if (isDataUrl(settings.cover)) {
		const url = await uploadCover(settings.cover)
		if (!url) return null
		settings = { ...settings, cover: url }
		changed = true
	}
	const lists = []
	for (const list of data.lists) {
		if (isDataUrl(list.cover)) {
			const url = await uploadCover(list.cover)
			if (url) {
				lists.push({ ...list, cover: url })
				changed = true
				continue
			}
		}
		lists.push(list)
	}
	const photos = await mapBlocks({ ...data, settings, lists }, async (b) => {
		if (!isDataUrl(b.src)) return b
		const url = await uploadCover(b.src)
		return url ? { ...b, src: url } : b
	})
	changed = changed || photos.changed
	return changed ? { ...photos.data, updatedAt: Date.now() } : null
}
