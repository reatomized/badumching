import { atom, computed, peek } from '@reatom/core'
import type { JSX } from '@reatom/jsx'
import { assistantOpenAtom, dataAtom, historyAtom, store } from '../lib/store'
import { goView, viewAtom } from '../lib/routes'
import { GeminiLiveClient, type ChatMessage, type LiveStatus } from '../lib/geminiLive'
import { isEnter } from '../lib/keys'
import { AssistantSettings } from './AssistantSettings'
import { Orb, type OrbMode } from './Orb'
import { MoreMenu } from './Menu'
import { follow } from './dom'
import { each, keyed, when } from './each'

/** Things to try, each one a tool the page offers. */
const TRY = [
  'What do we have on for today?',
  'Let’s add prep time for my meetings each day this week',
  'Which goals got nothing this week?',
  'Close out my day',
  'Create a workback from my board, two months from now',
]

function Icon({ d, size = 16, weight = 1.5 }: { d: () => JSX.ElementChildren; size?: number; weight?: number }) {
  return (
    <svg:svg viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" stroke-width={weight} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      {d()}
    </svg:svg>
  )
}
const MIC = () => (
  <>
    <svg:rect x="5.5" y="1.5" width="5" height="8.5" rx="2.5" />
    <svg:path d="M3 7.5a5 5 0 0 0 10 0M8 12.5v2M5.5 14.5h5" />
  </>
)
const CLOSE = () => <svg:path d="M4 4l8 8M12 4l-8 8" />
const RETURN = () => <svg:path d="M13 3v5a2 2 0 0 1-2 2H4M6.5 7.5 4 10l2.5 2.5" />

/** A small glyph for what a tool did, read off the first word of its report. */
function receiptGlyph(line: string) {
  if (/^(Added|Created|Planned|Set up|Scheduled)/.test(line)) return <svg:path d="M8 3v10M3 8h10" />
  if (/^Moved/.test(line)) return <svg:path d="M2.5 8h11M9.5 4l4 4-4 4" />
  if (/^(Checked|Completed|Closed|Reopened|Reviewed)/.test(line))
    return (
      <>
        <svg:circle cx="8" cy="8" r="6.5" />
        <svg:path d="M5.2 8.2 7.2 10.2 10.8 6.2" />
      </>
    )
  if (/^(Deleted|Removed|Cleared)/.test(line))
    return (
      <>
        <svg:circle cx="8" cy="8" r="6.5" />
        <svg:path d="M5 8h6" />
      </>
    )
  if (/^(Updated|Renamed|Changed|Set|Edited|Snoozed|Started)/.test(line)) return <svg:path d="M11.5 2.5l2 2-8 8H3.5v-2zM9.5 4.5l2 2" />
  if (/^(Undid|Redid|Restored)/.test(line)) return <svg:path d="M3 7h7a3 3 0 0 1 0 6H8M6 4 3 7l3 3" />
  return <svg:circle cx="8" cy="8" r="2.2" fill="currentColor" stroke="none" />
}

/** Quoted names in a tool's sentence stand out; the rest stays muted. */
const emphasize = (line: string) => line.split(/("[^"]+"|“[^”]+”)/).map((part, i) => (i % 2 ? <strong>{part.slice(1, -1)}</strong> : <span>{part}</span>))

function Message({ m }: { m: ChatMessage }) {
  if (m.role === 'system') return <p class="assistant-msg system">{m.text}</p>
  if (m.role === 'tool') {
    const [first, ...rest] = m.text.split('\n')
    // A receipt's Undo goes away once something else changed the document.
    const undoable = () => {
      historyAtom()
      dataAtom()
      return !!m.tool?.changed && store.historyHas(m.tool.history) && store.historySince(m.tool.history) === 0
    }
    return (
      <div class={'assistant-receipt' + (m.tool?.error ? ' error' : '')} title={rest.length ? m.text : undefined}>
        <Icon d={() => receiptGlyph(first)} size={14} weight={1.7} />
        <span class="assistant-receipt-text">{emphasize(first)}</span>
        {() =>
          undoable() ? (
            <button class="assistant-receipt-undo" on:click={() => store.undo()}>
              Undo
            </button>
          ) : null
        }
      </div>
    )
  }
  if (m.role === 'user') return <div class="assistant-msg user">{m.text}</div>
  return <p class="assistant-msg model">{m.text}</p>
}

/**
 * Voice and chat: the "Ask or say…" launcher in the corner, and the panel it opens beside the
 * week. A live session hears, speaks and types, and acts on the planner through the same tools
 * the page offers agents. Typing works on its own; the microphone is a switch on top of it.
 */
export function Assistant() {
  const geminiKey = computed(() => dataAtom().settings.geminiKey, 'assistant.key')
  const settingsOpen = atom(false, 'assistant.settingsOpen')
  const messages = atom<ChatMessage[]>([], 'assistant.messages')
  const draft = atom('', 'assistant.draft')
  const status = atom<LiveStatus>('idle', 'assistant.status')
  const micOn = atom(false, 'assistant.micOn')
  const muted = atom(false, 'assistant.muted')
  const modelDraft = atom('', 'assistant.modelDraft')
  const userDraft = atom('', 'assistant.userDraft')
  /** Asked, and nothing back yet. */
  const pending = atom(false, 'assistant.pending')
  const session = atom<GeminiLiveClient | null>(null, 'assistant.session')
  let endEl: HTMLElement | undefined
  let inputEl: HTMLInputElement | undefined

  /** The session, made on first use; without a key the setup opens instead. */
  const client = (): GeminiLiveClient | null => {
    const key = geminiKey()
    if (!key) {
      settingsOpen.set(true)
      return null
    }
    const current = session()
    if (current) return current
    const c = new GeminiLiveClient(key, {
      onStatus: (s) => {
        status.set(s)
        if (s === 'idle' || s === 'error') pending.set(false)
      },
      onMessage: (m) => {
        messages.set((prev) => [...prev, m])
        if (m.role === 'model' || m.role === 'system') pending.set(false)
      },
      onModelDraft: (t) => {
        modelDraft.set(t)
        if (t) pending.set(false)
      },
      onUserDraft: (t) => userDraft.set(t),
      onMicChange: (on) => micOn.set(on),
    })
    session.set(c)
    return c
  }

  const ask = (text: string) => {
    const c = client()
    if (!c) return
    c.sendText(text)
    pending.set(true)
  }
  const send = () => {
    const t = draft().trim()
    if (!t) return
    ask(t)
    draft.set('')
  }
  const toggleMic = () => {
    const c = client()
    if (!c) return
    if (micOn()) c.stopMic()
    else void c.startMic()
  }
  const toggleMute = () => {
    const next = !muted()
    muted.set(next)
    session()?.setMuted(next)
  }
  const endSession = () => {
    session()?.disconnect()
    session.set(null)
    modelDraft.set('')
    userDraft.set('')
    pending.set(false)
  }
  /** Forget the conversation: the log here and the model's memory of it. A running microphone carries on. */
  const clearHistory = () => {
    const wasListening = micOn()
    endSession()
    messages.set([])
    if (wasListening) void client()?.startMic()
  }

  const live = () => status() === 'connecting' || status() === 'ready'
  const mode = computed((): OrbMode => (status() === 'connecting' || pending() ? 'thinking' : modelDraft() ? 'speaking' : micOn() ? 'listening' : 'idle'), 'assistant.mode')
  const statusLabel = () => {
    const m = mode()
    const s = status()
    if (!geminiKey()) return 'Not set up'
    if (s === 'error') return 'Connection problem'
    if (s === 'connecting') return 'Connecting…'
    if (m === 'thinking') return 'Thinking'
    if (m === 'speaking') return muted() ? 'Replying' : 'Speaking'
    if (m === 'listening') return 'Listening'
    return s === 'ready' ? 'Connected' : 'Ready'
  }
  const empty = () => messages().length === 0 && !modelDraft() && !userDraft()
  // What the orb moves to: the person while listening, the model while it speaks aloud; otherwise its own motion.
  const voice = () => (mode() === 'listening' ? (session()?.micAnalyser ?? null) : mode() === 'speaking' && !muted() ? (session()?.voiceAnalyser ?? null) : null)

  const panel = () => (
    <aside
      class="assistant-panel"
      aria-label="Voice and chat"
      ref={() => {
        queueMicrotask(() => inputEl?.focus())
        // Closing the panel stops the microphone; the session itself stays up for when it opens again.
        return () => session()?.stopMic()
      }}
      on:keydown={(e) => {
        if (e.key !== 'Escape' || document.querySelector('.assistant-panel .head-menu')) return
        assistantOpenAtom.set(false)
      }}
    >
      <header class="assistant-head">
        <Orb size={22} mode={mode} voice={voice} />
        <span class={() => 'assistant-status' + (status() === 'error' ? ' error' : '')} role="status">
          {statusLabel}
        </span>
        <span class="assistant-spacer" />
        {when(live, () => (
          <>
            <button class="ghost-btn subtle" aria-pressed={muted} title={() => (muted() ? 'Let it speak' : 'Keep it quiet; replies still show as text')} on:click={toggleMute}>
              {() => (muted() ? 'Unmute' : 'Mute')}
            </button>
            <button class="ghost-btn subtle" title="Close the session" on:click={endSession}>
              End
            </button>
          </>
        ))}
        <MoreMenu
          label="Voice and chat options"
          buttonClass={() => 'more-btn'}
          items={(pick) => (
            <>
              <button role="menuitem" disabled={empty} on:click={pick(clearHistory)}>
                Clear conversation history
              </button>
              <div class="menu-sep" role="separator" />
              <button role="menuitem" on:click={pick(() => settingsOpen.set(true))}>
                {() => (geminiKey() ? 'API key…' : 'Set up an API key…')}
              </button>
            </>
          )}
        />
        <button class="more-btn" aria-label="Close" on:click={() => assistantOpenAtom.set(false)}>
          <Icon d={CLOSE} size={14} weight={1.6} />
        </button>
      </header>

      <div class={() => 'assistant-body' + (empty() ? ' empty' : '')}>
        {keyed(empty, (isEmpty) =>
          isEmpty ? (
            <>
              <div class="assistant-hero">
                <Orb size={168} mode={mode} voice={voice} halo />
                <h2>Say it or type it.</h2>
                <p>It works the page the way you would.</p>
              </div>
              <div class="assistant-try">
                <span class="assistant-try-label">Try</span>
                {TRY.map((t) => (
                  <button class="assistant-try-row" on:click={() => ask(t)}>
                    <span>{t}</span>
                    <Icon d={RETURN} size={14} />
                  </button>
                ))}
                <p class="assistant-try-hint">
                  See Settings ›{' '}
                  <button
                    class="assistant-try-link"
                    on:click={() => {
                      const view = viewAtom()
                      goView({ name: 'guide', from: view.name === 'guide' ? view.from : view })
                    }}
                  >
                    How this works
                  </button>{' '}
                  for more suggestions.
                </p>
              </div>
            </>
          ) : (
            <div
              class="assistant-log"
              ref={() => follow(() => [messages(), modelDraft(), userDraft()], () => queueMicrotask(() => endEl?.scrollIntoView({ block: 'end' })))}
            >
              {each(messages, (m) => <Message m={peek(m)} />, 'assistant.log')}
              {() =>
                userDraft() ? (
                  <div class="assistant-msg user live">
                    {userDraft()}
                    <span class="assistant-caret" />
                  </div>
                ) : null
              }
              {() => (modelDraft() ? <p class="assistant-msg model live">{modelDraft()}</p> : null)}
              <div
                ref={(el: HTMLElement) => {
                  endEl = el
                }}
              />
            </div>
          ),
        )}
      </div>

      <footer class="assistant-dock">
        {keyed(
          () => !!geminiKey(),
          (hasKey) =>
            hasKey ? (
              <div class="assistant-input-row">
                <input
                  ref={(el: HTMLInputElement) => {
                    inputEl = el
                  }}
                  class="assistant-input"
                  type="text"
                  model:value={draft}
                  placeholder="Ask or say…"
                  aria-label="Ask or say something"
                  on:keydown={(e) => {
                    if (isEnter(e)) send()
                  }}
                />
                <button
                  class={() => 'assistant-mic' + (micOn() ? ' on' : '')}
                  aria-pressed={micOn}
                  aria-label={() => (micOn() ? 'Stop listening' : 'Talk')}
                  title={() => (micOn() ? 'Stop listening' : 'Talk')}
                  on:click={toggleMic}
                >
                  {keyed(micOn, (on) => (on ? <Orb size={30} mode={mode} voice={voice} /> : <Icon d={MIC} size={18} weight={1.6} />))}
                </button>
              </div>
            ) : (
              <>
                <button class="primary-btn assistant-connect" on:click={() => settingsOpen.set(true)}>
                  Connect a voice model
                </button>
                <p class="assistant-connect-hint">
                  Needs a Gemini API key.{' '}
                  <a class="assistant-try-link" href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">
                    Get one at Google AI Studio
                  </a>
                </p>
              </>
            ),
        )}
      </footer>
    </aside>
  )

  return (
    <div
      style={{ display: 'contents' }}
      // A new key means a new session.
      ref={() => follow(geminiKey, () => peek(session) && endSession())}
    >
      {keyed(assistantOpenAtom, (open) =>
        open ? (
          panel()
        ) : (
          <button class="assistant-launcher" title="Ask or say something (⌘J)" on:click={() => assistantOpenAtom.set(true)}>
            <Orb size={26} still />
            <span>Ask or say…</span>
            <kbd class="key" aria-hidden="true">
              ⌘J
            </kbd>
          </button>
        ),
      )}
      {when(settingsOpen, () => <AssistantSettings onClose={() => settingsOpen.set(false)} />)}
    </div>
  )
}
