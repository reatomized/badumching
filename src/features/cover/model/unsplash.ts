import type { CoverCredit } from '#entities/planner'

import { store } from '#entities/planner'
import { m } from '#paraglide/messages.js'

export interface UnsplashPhoto {
	id: string
	thumb: string
	regular: string
	credit: CoverCredit
	downloadLocation: string
}

const UTM = 'utm_source=badumching&utm_medium=referral'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapPhoto(p: any): UnsplashPhoto {
	return {
		id: p.id,
		thumb: p.urls.small,
		regular: p.urls.regular,
		credit: {
			name: p.user?.name ?? 'Unsplash',
			url: `${p.user?.links?.html ?? 'https://unsplash.com'}?${UTM}`,
		},
		downloadLocation: p.links?.download_location ?? '',
	}
}

const headers = (key: string) => ({ Authorization: `Client-ID ${key}` })

export async function searchUnsplash(key: string, query: string): Promise<UnsplashPhoto[]> {
	const res = await fetch(
		`https://api.unsplash.com/search/photos?query=${encodeURIComponent(query)}&per_page=12&orientation=landscape`,
		{ headers: headers(key) },
	)
	if (!res.ok) {
		throw new Error(
			res.status === 401 ? m.cover_key_rejected() : m.cover_unsplash_error({ status: res.status }),
		)
	}
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const json = (await res.json()) as { results: any[] }
	return json.results.map(mapPhoto)
}

async function randomUnsplash(key: string, query: string): Promise<UnsplashPhoto | null> {
	const res = await fetch(
		`https://api.unsplash.com/photos/random?query=${encodeURIComponent(query)}&orientation=landscape`,
		{ headers: headers(key) },
	)
	if (!res.ok) return null
	return mapPhoto(await res.json())
}

/** Unsplash guidelines: report a "download" when a photo is actually used. */
export function trackUnsplashUse(key: string, photo: UnsplashPhoto) {
	if (photo.downloadLocation)
		void fetch(photo.downloadLocation, { headers: headers(key) }).catch(() => {})
}

/**
 * Give a newly created page a themed cover: try the page's name as the search,
 * fall back to something abstract. Silently does nothing without a key.
 */
export async function applyDefaultPageCover(listId: string, name: string): Promise<void> {
	const key = store.data.settings.unsplashKey
	if (!key) return
	try {
		const photo =
			(await randomUnsplash(key, name)) ?? (await randomUnsplash(key, m.cover_default_search()))
		if (!photo) return
		// The page may have been deleted while we fetched.
		if (!store.data.lists.some((l) => l.id === listId)) return
		trackUnsplashUse(key, photo)
		store.setPageCover(listId, photo.regular, photo.credit)
	} catch {
		/* covers are decoration — never surface an error for this */
	}
}
