import { atom } from '@reatom/core'
import { dataAtom, store } from '../lib/store'
import { searchUnsplash, type UnsplashPhoto } from '../lib/unsplash'
import { isEnter } from '../lib/keys'
import { Modal } from './Modal'
import { keyed } from './each'

interface Props {
  initialQuery?: string
  onPick(photo: UnsplashPhoto): void
  onClose(): void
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
      photos.set(await searchUnsplash(key, q.trim()))
      state.set('idle')
    } catch (e) {
      error.set((e as Error).message)
      state.set('error')
    }
  }

  return (
    <Modal label="Cover from Unsplash" onClose={onClose}>
      <div class="modal unsplash-modal">
        <h2>Cover from Unsplash</h2>
        {keyed(
          () => !!dataAtom().settings.unsplashKey,
          (hasKey) => {
            if (!hasKey) {
              return (
                <>
                  <p class="modal-sub">
                    Search Unsplash’s photo library for covers. It needs a free access key — create an app at
                    unsplash.com/developers and paste its Access Key here (stored only on this device).
                  </p>
                  <div class="field">
                    <label>Unsplash access key</label>
                    <input class="text-field" type="password" autofocus placeholder="Access Key" model:value={keyDraft} />
                  </div>
                  <div class="modal-actions">
                    <button class="ghost-btn" on:click={onClose}>
                      Cancel
                    </button>
                    <button
                      class="primary-btn"
                      disabled={() => !keyDraft().trim()}
                      on:click={() => {
                        store.setUnsplashKey(keyDraft().trim())
                        keyDraft.set('')
                      }}
                    >
                      Save key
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
                  placeholder="Search photos… (e.g. mountains, gradient, ocean)"
                  model:value={query}
                  on:keydown={(e) => isEnter(e) && void run(query())}
                />
                {() => (state() === 'error' ? <p class="field-help us-error">{error()}</p> : null)}
                {() => (state() === 'loading' ? <p class="field-help">Searching…</p> : null)}
                {() => {
                  if (state() !== 'idle') return null
                  const all = photos()
                  if (!all.length) return <p class="field-help">Type a search and hit Enter.</p>
                  return (
                    <div class="us-grid">
                      {all.map((p) => (
                        <button class="us-thumb" title={`Photo by ${p.credit.name}`} on:click={() => onPick(p)}>
                          <img src={p.thumb} alt={`Photo by ${p.credit.name}`} loading="lazy" />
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
                    Forget key
                  </button>
                  <button class="ghost-btn" on:click={onClose}>
                    Close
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
