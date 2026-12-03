import type { JSX } from '@reatom/jsx'

import { atom, computed, peek } from '@reatom/core'

import { dataAtom, historyAtom, store } from '#entities/planner'
import { AssistantSettings } from '#features/configure-assistant'
import { m } from '#paraglide/messages.js'
import { isEnter } from '#shared/lib'
import { assistantOpenAtom } from '#shared/model'
import { goView, viewAtom } from '#shared/router'
import { MoreMenu, follow, each, keyed, when } from '#shared/ui'

import { GeminiLiveClient, type ChatMessage, type LiveStatus } from '../model/geminiLive'
import { Orb, type OrbMode } from './Orb'

/** Things to try, each one a tool the page offers. */
const TRY = [
	m.assistant_what_do_we_have_on(),
	m.assistant_lets_add_prep_time_for(),
	m.assistant_which_goals_got_nothing_this(),
	m.assistant_close_out_my_day(),
	m.assistant_create_a_workback_from_my(),
]

function Icon({
	d,
	size = 16,
	weight = 1.5,
}: {
	d: () => JSX.ElementChildren
	size?: number | undefined
	weight?: number | undefined
}) {
	return (
		<svg:svg
			viewBox="0 0 16 16"
			width={size}
			height={size}
			fill="none"
			stroke="currentColor"
			stroke-width={weight}
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"
		>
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
	if (/^(Updated|Renamed|Changed|Set|Edited|Snoozed|Started)/.test(line))
		return <svg:path d="M11.5 2.5l2 2-8 8H3.5v-2zM9.5 4.5l2 2" />
	if (/^(Undid|Redid|Restored)/.test(line))
		return <svg:path d="M3 7h7a3 3 0 0 1 0 6H8M6 4 3 7l3 3" />
	return <svg:circle cx="8" cy="8" r="2.2" fill="currentColor" stroke="none" />
}

/** Quoted names in a tool's sentence stand out; the rest stays muted. */
const emphasize = (line: string) =>
	line
		.split(/("[^"]+"|“[^”]+”)/)
		.map((part, i) => (i % 2 ? <strong>{part.slice(1, -1)}</strong> : <span>{part}</span>))

function Message({ message }: { message: ChatMessage }) {
	if (message.role === 'system') return <p class="assistant-msg system">{message.text}</p>
	if (message.role === 'tool') {
		const [first = '', ...rest] = message.text.split('\n')
		// A receipt's Undo goes away once something else changed the document.
		const undoable = () => {
			historyAtom()
			dataAtom()
			return (
				!!message.tool?.changed &&
				store.historyHas(message.tool.history) &&
				store.historySince(message.tool.history) === 0
			)
		}
		return (
			<div
				class={'assistant-receipt' + (message.tool?.error ? ' error' : '')}
				title={rest.length ? message.text : undefined}
			>
				<Icon d={() => receiptGlyph(first)} size={14} weight={1.7} />
				<span class="assistant-receipt-text">{emphasize(first)}</span>
				{() =>
					undoable() ? (
						<button class="assistant-receipt-undo" on:click={() => store.undo()}>
							{m.assistant_undo()}
						</button>
					) : null
				}
			</div>
		)
	}
	if (message.role === 'user') return <div class="assistant-msg user">{message.text}</div>
	return <p class="assistant-msg model">{message.text}</p>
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
			onMessage: (message) => {
				messages.set((prev) => [...prev, message])
				if (message.role === 'model' || message.role === 'system') pending.set(false)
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
	const mode = computed(
		(): OrbMode =>
			status() === 'connecting' || pending()
				? 'thinking'
				: modelDraft()
					? 'speaking'
					: micOn()
						? 'listening'
						: 'idle',
		'assistant.mode',
	)
	const statusLabel = () => {
		const current = mode()
		const s = status()
		if (!geminiKey()) return m.assistant_not_set_up()
		if (s === 'error') return m.assistant_connection_problem()
		if (s === 'connecting') return m.assistant_connecting()
		if (current === 'thinking') return m.assistant_thinking()
		if (current === 'speaking') return muted() ? m.assistant_replying() : m.assistant_speaking()
		if (current === 'listening') return m.assistant_listening()
		return s === 'ready' ? m.assistant_connected() : m.assistant_ready()
	}
	const empty = () => messages().length === 0 && !modelDraft() && !userDraft()
	// What the orb moves to: the person while listening, the model while it speaks aloud; otherwise its own motion.
	const voice = () =>
		mode() === 'listening'
			? (session()?.micAnalyser ?? null)
			: mode() === 'speaking' && !muted()
				? (session()?.voiceAnalyser ?? null)
				: null

	const panel = () => (
		<aside
			class="assistant-panel"
			aria-label={m.assistant_voice_and_chat()}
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
				<span
					class={() => 'assistant-status' + (status() === 'error' ? ' error' : '')}
					role="status"
				>
					{statusLabel}
				</span>
				<span class="assistant-spacer" />
				{when(live, () => (
					<>
						<button
							class="ghost-btn subtle"
							aria-pressed={muted}
							title={() =>
								muted() ? m.assistant_let_it_speak() : m.assistant_keep_it_quiet_replies_still()
							}
							on:click={toggleMute}
						>
							{() => (muted() ? m.assistant_unmute() : m.assistant_mute())}
						</button>
						<button
							class="ghost-btn subtle"
							title={m.assistant_close_the_session()}
							on:click={endSession}
						>
							{m.assistant_end()}
						</button>
					</>
				))}
				<MoreMenu
					label={m.assistant_voice_and_chat_options()}
					buttonClass={() => 'more-btn'}
					items={(pick) => (
						<>
							<button role="menuitem" disabled={empty} on:click={pick(clearHistory)}>
								{m.assistant_clear_conversation_history()}
							</button>
							<div class="menu-sep" role="separator" />
							<button role="menuitem" on:click={pick(() => settingsOpen.set(true))}>
								{() => (geminiKey() ? m.assistant_api_key() : m.assistant_set_up_an_api_key())}
							</button>
						</>
					)}
				/>
				<button
					class="more-btn"
					aria-label={m.assistant_close()}
					on:click={() => assistantOpenAtom.set(false)}
				>
					<Icon d={CLOSE} size={14} weight={1.6} />
				</button>
			</header>

			<div class={() => 'assistant-body' + (empty() ? ' empty' : '')}>
				{keyed(empty, (isEmpty) =>
					isEmpty ? (
						<>
							<div class="assistant-hero">
								<Orb size={168} mode={mode} voice={voice} halo />
								<h2>{m.assistant_say_it_or_type_it()}</h2>
								<p>{m.assistant_it_works_the_page_the()}</p>
							</div>
							<div class="assistant-try">
								<span class="assistant-try-label">{m.assistant_try()}</span>
								{TRY.map((t) => (
									<button class="assistant-try-row" on:click={() => ask(t)}>
										<span>{t}</span>
										<Icon d={RETURN} size={14} />
									</button>
								))}
								<p class="assistant-try-hint">
									{m.assistant_see_settings()}{' '}
									<button
										class="assistant-try-link"
										on:click={() => {
											const view = viewAtom()
											goView({ name: 'guide', from: view.name === 'guide' ? view.from : view })
										}}
									>
										{m.assistant_how_this_works()}
									</button>{' '}
									{m.assistant_more_suggestions()}
								</p>
							</div>
						</>
					) : (
						<div
							class="assistant-log"
							ref={() =>
								follow(
									() => [messages(), modelDraft(), userDraft()],
									() => queueMicrotask(() => endEl?.scrollIntoView({ block: 'end' })),
								)
							}
						>
							{each(
								messages,
								(item) => (
									<Message message={peek(item)} />
								),
								'assistant.log',
							)}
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
									placeholder={m.assistant_ask_or_say()}
									aria-label={m.assistant_ask_or_say_something()}
									on:keydown={(e) => {
										if (isEnter(e)) send()
									}}
								/>
								<button
									class={() => 'assistant-mic' + (micOn() ? ' on' : '')}
									aria-pressed={micOn}
									aria-label={() => (micOn() ? m.assistant_stop_listening() : m.assistant_talk())}
									title={() => (micOn() ? m.assistant_stop_listening() : m.assistant_talk())}
									on:click={toggleMic}
								>
									{keyed(micOn, (on) =>
										on ? (
											<Orb size={30} mode={mode} voice={voice} />
										) : (
											<Icon d={MIC} size={18} weight={1.6} />
										),
									)}
								</button>
							</div>
						) : (
							<>
								<button
									class="primary-btn assistant-connect"
									on:click={() => settingsOpen.set(true)}
								>
									{m.assistant_connect_a_voice_model()}
								</button>
								<p class="assistant-connect-hint">
									{m.assistant_needs_key()}{' '}
									<a
										class="assistant-try-link"
										href="https://aistudio.google.com/apikey"
										target="_blank"
										rel="noopener noreferrer"
									>
										{m.assistant_get_one_at_google_ai()}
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
					<button
						class="assistant-launcher"
						title={m.assistant_ask_or_say_something_j()}
						on:click={() => assistantOpenAtom.set(true)}
					>
						<Orb size={26} still />
						<span>{m.assistant_ask_or_say()}</span>
						<kbd class="key" aria-hidden="true">
							⌘J
						</kbd>
					</button>
				),
			)}
			{when(settingsOpen, () => (
				<AssistantSettings onClose={() => settingsOpen.set(false)} />
			))}
		</div>
	)
}
