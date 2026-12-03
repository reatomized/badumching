import { atom, wrap } from '@reatom/core'

import { dataAtom, store } from '#entities/planner'
import { m } from '#paraglide/messages.js'
import { isEnter } from '#shared/lib'
import { Modal, keyed } from '#shared/ui'

import { searchUnsplash, type UnsplashPhoto } from '../model/unsplash'

interface Props {
	initialQuery?: string | undefined
	onPick: (photo: UnsplashPhoto) => void
	onClose: () => void
}

/** Search Unsplash and pick a cover. Asks for an access key on first use. */
export function UnsplashPicker({ initialQuery = '', onPick, onClose }: Props) {
	const keyDraft = atom('', 'unsplash.keyDraft')
	const query = atom(initialQuery, 'unsplash.query')
	const photos = atom<UnsplashPhoto[]>([], 'unsplash.photos')
	const state = atom<'idle' | 'loading' | 'error'>('idle', 'unsplash.state')
	const error = atom('', 'unsplash.error')

	const run = async (q: string) => {
		const key = dataAtom().settings.unsplashKey
		if (!key || !q.trim()) return
		state.set('loading')
		try {
			photos.set(await wrap(searchUnsplash(key, q.trim())))
			state.set('idle')
		} catch (e) {
			error.set((e as Error).message)
			state.set('error')
		}
	}

	return (
		<Modal label={m.cover_cover_from_unsplash()} onClose={onClose}>
			<div class="modal unsplash-modal">
				<h2>{m.cover_cover_from_unsplash()}</h2>
				{keyed(
					() => !!dataAtom().settings.unsplashKey,
					(hasKey) => {
						if (!hasKey) {
							return (
								<>
									<p class="modal-sub">{m.cover_search_unsplashs_photo_library_for()}</p>
									<div class="field">
										<label>{m.cover_unsplash_access_key()}</label>
										<input
											class="text-field"
											type="password"
											autofocus
											placeholder={m.cover_access_key()}
											model:value={keyDraft}
										/>
									</div>
									<div class="modal-actions">
										<button class="ghost-btn" on:click={onClose}>
											{m.cover_cancel()}
										</button>
										<button
											class="primary-btn"
											disabled={() => !keyDraft().trim()}
											on:click={() => {
												store.setUnsplashKey(keyDraft().trim())
												keyDraft.set('')
											}}
										>
											{m.cover_save_key()}
										</button>
									</div>
								</>
							)
						}
						// Auto-search the initial query once a key exists.
						if (initialQuery) void run(initialQuery)
						return (
							<>
								<input
									class="text-field"
									autofocus
									placeholder={m.cover_search_photos_e_g_mountains()}
									model:value={query}
									on:keydown={(e) => isEnter(e) && void run(query())}
								/>
								{() => (state() === 'error' ? <p class="field-help us-error">{error()}</p> : null)}
								{() =>
									state() === 'loading' ? <p class="field-help">{m.cover_searching()}</p> : null
								}
								{() => {
									if (state() !== 'idle') return null
									const all = photos()
									if (!all.length)
										return <p class="field-help">{m.cover_type_a_search_and_hit()}</p>
									return (
										<div class="us-grid">
											{all.map((p) => (
												<button
													class="us-thumb"
													title={m.cover_photo_by({ name: p.credit.name })}
													on:click={() => onPick(p)}
												>
													<img
														src={p.thumb}
														alt={m.cover_photo_by({ name: p.credit.name })}
														loading="lazy"
													/>
												</button>
											))}
										</div>
									)
								}}
								<div class="modal-actions">
									<button
										class="ghost-btn danger"
										on:click={() => {
											store.setUnsplashKey(undefined)
											photos.set([])
										}}
									>
										{m.cover_forget_key()}
									</button>
									<button class="ghost-btn" on:click={onClose}>
										{m.cover_close()}
									</button>
								</div>
							</>
						)
					},
					'unsplash.body',
				)}
			</div>
		</Modal>
	)
}
