import { wrap } from '@reatom/core'

import { store, goals, formatWeekRange, toISODate } from '#entities/planner'

import { TurnTracker, briefDescription } from './geminiText'
import { TOOL_SPECS, clipOutput } from './webmcp'

/**
 * A Live API session with Gemini, driving the planner through the same tool specs the page
 * registers for WebMCP. One WebSocket carries typed turns, microphone audio and the model's
 * spoken replies; transcripts of both sides come back as text so the chat log reads whole.
 *
 * Protocol: https://ai.google.dev/api/live (BidiGenerateContent over WebSockets).
 */

/** The flagship Live model: native audio in and out, function calling, transcription. */
const LIVE_MODEL = 'gemini-2.5-flash-native-audio-preview-12-2025'

const HOST = 'generativelanguage.googleapis.com'
const PATH = 'ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent'

const IN_RATE = 16000
const OUT_RATE = 24000

export type LiveStatus = 'idle' | 'connecting' | 'ready' | 'error'

export interface ChatMessage {
	id: string
	role: 'user' | 'model' | 'tool' | 'system'
	text: string
	/** Tool messages: the call that ran, whether it failed, and whether it changed the document (undo depth after it). */
	tool?: { name: string; error: boolean; changed: boolean; history: number } | undefined
}

interface LiveCallbacks {
	onStatus: (status: LiveStatus) => void
	onMessage: (message: ChatMessage) => void
	/** The model's reply so far, while it is still talking (empty once the turn is logged). */
	onModelDraft: (text: string) => void
	/** What the microphone has picked up so far, before the model answers. */
	onUserDraft: (text: string) => void
	onMicChange: (on: boolean) => void
}

const uid = () => Math.random().toString(36).slice(2, 10)

/* ————— schemas ————— */

/** The subset of JSON Schema the Gemini API accepts in function parameters. */
const SCHEMA_KEYS = new Set([
	'type',
	'description',
	'enum',
	'properties',
	'required',
	'items',
	'nullable',
	'format',
	'minItems',
	'maxItems',
	'minimum',
	'maximum',
	'minLength',
	'maxLength',
	'pattern',
	'anyOf',
	'default',
])

type Json = Record<string, unknown>

/** Keep the keys Gemini knows and spell types the way its Schema type does. */
function geminiSchema(schema: unknown): Json | undefined {
	if (!schema || typeof schema !== 'object') return undefined
	const out: Json = {}
	for (const [k, v] of Object.entries(schema as Json)) {
		if (!SCHEMA_KEYS.has(k)) continue
		if (k === 'type' && typeof v === 'string') out['type'] = v.toUpperCase()
		else if (k === 'properties' && v && typeof v === 'object') {
			out['properties'] = Object.fromEntries(
				Object.entries(v as Json).map(([p, s]) => [p, geminiSchema(s)]),
			)
		} else if (k === 'items') out['items'] = geminiSchema(v)
		else if (k === 'anyOf' && Array.isArray(v)) out['anyOf'] = v.map(geminiSchema)
		else out[k] = v
	}
	return out
}

/** Every planner tool as a Gemini function declaration; a tool without inputs declares no parameters. */
function functionDeclarations() {
	return TOOL_SPECS.map((spec) => {
		const params = geminiSchema(spec.inputSchema)
		const hasProps = params?.['properties'] && Object.keys(params['properties']).length > 0
		return {
			name: spec.name,
			description: briefDescription(spec.description),
			...(hasProps ? { parameters: params } : {}),
		}
	})
}

/** What the model needs to know that the tool descriptions do not say: the date, and how to behave. */
function systemInstruction(): string {
	const { data } = store
	const now = new Date()
	const today = now.toLocaleDateString(undefined, {
		weekday: 'long',
		month: 'long',
		day: 'numeric',
	})
	const goalNames = goals(data).map((g) => g.name)
	const pages = data.lists.map((l) => `${l.name} (${l.kind ?? 'doc'})`)
	return [
		'You are the voice of a personal weekly planner. You speak with the person who owns it and act through the tools.',
		`Today is ${today} (${toISODate(now)}). The week on the board runs ${formatWeekRange(data.week.start)}, Monday to Friday plus a Weekend card and a Notes column for unplanned items.`,
		goalNames.length ? `Their goals: ${goalNames.join('; ')}.` : 'They have no goals set up.',
		pages.length ? `Their pages: ${pages.join('; ')}.` : '',
		'Before answering about the plan, read it with a tool (get_items, get_goals, get_review, get_stale, search). To change it, call the tool and then say briefly what changed. Never invent items.',
		'Tools that take a `confirmed` flag (close_day, plan_goal, prep_meetings) return a plan first: read it back, ask, and only call again with confirmed: true once the person says yes. Ask before deleting anything.',
		'When a tool reports a problem, say what it said and offer the fix it suggests. undo_last takes back the last change if they change their mind.',
		'Replies are spoken aloud: one to three short sentences, plain words, no lists or markdown, no ids unless asked.',
	]
		.filter(Boolean)
		.join('\n')
}

/* ————— audio helpers ————— */

function pcm16(float32: Float32Array): ArrayBuffer {
	const buf = new ArrayBuffer(float32.length * 2)
	const view = new DataView(buf)
	for (let i = 0; i < float32.length; i++) {
		const s = Math.max(-1, Math.min(1, float32[i]!))
		view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
	}
	return buf
}

function toBase64(buf: ArrayBuffer): string {
	const bytes = new Uint8Array(buf)
	let bin = ''
	for (let i = 0; i < bytes.length; i += 0x8000)
		bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
	return btoa(bin)
}

/** An analyser sized for loudness readings a frame at a time: 1024 samples, 64 ms of microphone or 43 ms of speech. */
function tap(ctx: AudioContext): AnalyserNode {
	const node = ctx.createAnalyser()
	node.fftSize = 1024
	return node
}

function fromBase64(b64: string): Float32Array {
	const bin = atob(b64)
	const bytes = new Uint8Array(bin.length)
	for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
	const ints = new Int16Array(bytes.buffer, 0, bytes.length >> 1)
	const out = new Float32Array(ints.length)
	for (let i = 0; i < ints.length; i++) out[i] = ints[i]! / 32768
	return out
}

/* ————— the client ————— */

interface FunctionCall {
	id: string
	name: string
	args?: Record<string, unknown> | undefined
}

export class GeminiLiveClient {
	private ws: WebSocket | null = null
	private ready = false
	private closing = false
	private queue: string[] = []
	private resumeHandle: string | null = null
	private retries = 0

	private inputCtx: AudioContext | null = null
	private outputCtx: AudioContext | null = null
	private mic: MediaStream | null = null
	private processor: ScriptProcessorNode | null = null
	private micWanted = false
	/** Taps on the microphone and the speaker, for the orb to read loudness from. */
	private micTap: AnalyserNode | null = null
	private voiceTap: AnalyserNode | null = null

	private playing: AudioBufferSourceNode[] = []
	private nextStart = 0
	private muted = false

	private modelDraft = ''
	private userDraft = ''
	private turn = new TurnTracker()
	/** The last thing the person asked, typed or spoken, for asking again after a collapse. */
	private lastAsk: string | null = null

	private apiKey: string
	private cb: LiveCallbacks

	constructor(apiKey: string, cb: LiveCallbacks) {
		this.apiKey = apiKey
		this.cb = cb
	}

	/** The microphone, while it is on; read it for how loud the person is. */
	// fallow-ignore-next-line unused-class-member -- read through the assistant's session atom
	get micAnalyser(): AnalyserNode | null {
		return this.micTap
	}

	/** The speaker, while the session is up; read it for how loud the model is. */
	// fallow-ignore-next-line unused-class-member -- read through the assistant's session atom
	get voiceAnalyser(): AnalyserNode | null {
		return this.voiceTap
	}

	/** Open the socket and send the session setup. Safe to call again after a drop. */
	connect() {
		if (
			this.ws &&
			(this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
		)
			return
		this.closing = false
		this.cb.onStatus('connecting')
		// Made here, inside the click that started things, so the browser lets it play.
		this.outputContext()
		const ws = new WebSocket(`wss://${HOST}/${PATH}?key=${encodeURIComponent(this.apiKey)}`)
		this.ws = ws
		ws.onopen = () => ws.send(JSON.stringify({ setup: this.setup() }))
		// Socket events arrive outside any Reatom frame; each carries the frame `connect` ran in.
		ws.onmessage = wrap((e: MessageEvent) => void this.receive(e.data))
		ws.onerror = () => {
			/* the close event that follows carries the reason */
		}
		ws.onclose = wrap((e: CloseEvent) => {
			if (this.ws !== ws) return
			this.ws = null
			this.ready = false
			this.finishDrafts()
			if (this.closing) {
				this.cb.onStatus('idle')
				return
			}
			// Live connections end after about ten minutes; with a resumption handle the session carries on.
			if (this.resumeHandle && this.retries < 3 && e.code !== 1008) {
				this.retries++
				this.connect()
				return
			}
			const why = e.reason?.trim()
			this.system(why ? `The session ended: ${why}` : 'The session ended.')
			this.cb.onStatus(why ? 'error' : 'idle')
			if (!why) this.stopMic()
		})
	}

	/** Close everything: the socket, the microphone, the speakers. */
	// fallow-ignore-next-line unused-class-member -- read through the assistant's session atom
	disconnect() {
		this.closing = true
		this.resumeHandle = null
		this.queue = []
		this.stopMic()
		this.stopPlayback()
		this.ws?.close(1000)
		this.ws = null
		this.ready = false
		void this.outputCtx?.close()
		this.outputCtx = null
		this.voiceTap = null
		this.cb.onStatus('idle')
	}

	// fallow-ignore-next-line unused-class-member -- read through the assistant's session atom
	setMuted(muted: boolean) {
		this.muted = muted
		if (muted) this.stopPlayback()
	}

	/** A typed turn. Waits for the session if it is still coming up, so nothing typed is lost. */
	sendText(text: string) {
		const t = text.trim()
		if (!t) return
		this.cb.onMessage({ id: uid(), role: 'user', text: t })
		this.lastAsk = t
		if (!this.ready || !this.ws) {
			this.queue.push(t)
			this.connect()
			return
		}
		this.stopPlayback()
		this.send({
			clientContent: { turns: [{ role: 'user', parts: [{ text: t }] }], turnComplete: true },
		})
	}

	/** Start streaming the microphone; connects first if needed. */
	async startMic() {
		this.micWanted = true
		this.connect()
		if (this.mic) return
		try {
			this.mic = await wrap(
				navigator.mediaDevices.getUserMedia({
					audio: {
						echoCancellation: true,
						noiseSuppression: true,
						autoGainControl: true,
						channelCount: 1,
					},
				}),
			)
		} catch (err) {
			this.micWanted = false
			this.system(`The microphone could not start: ${(err as Error).message}`)
			return
		}
		if (!this.micWanted) {
			this.mic.getTracks().forEach((t) => t.stop())
			this.mic = null
			return
		}
		// A 16 kHz context makes the browser resample the mic to what the model wants.
		this.inputCtx = new AudioContext({ sampleRate: IN_RATE })
		const source = this.inputCtx.createMediaStreamSource(this.mic)
		this.micTap = tap(this.inputCtx)
		source.connect(this.micTap)
		this.processor = this.inputCtx.createScriptProcessor(2048, 1, 1)
		this.processor.onaudioprocess = (e) => {
			if (!this.ready) return
			const samples = e.inputBuffer.getChannelData(0)
			this.send({
				realtimeInput: {
					audio: { mimeType: `audio/pcm;rate=${IN_RATE}`, data: toBase64(pcm16(samples)) },
				},
			})
		}
		source.connect(this.processor)
		// A script processor only runs while it is wired to the output; it writes nothing, so nothing is heard.
		this.processor.connect(this.inputCtx.destination)
		this.cb.onMicChange(true)
	}

	stopMic() {
		this.micWanted = false
		if (!this.mic && !this.inputCtx) return
		if (this.ready) this.send({ realtimeInput: { audioStreamEnd: true } })
		this.processor?.disconnect()
		this.processor = null
		this.micTap = null
		this.mic?.getTracks().forEach((t) => t.stop())
		this.mic = null
		void this.inputCtx?.close()
		this.inputCtx = null
		this.cb.onMicChange(false)
	}

	/* ————— session setup ————— */

	private setup() {
		return {
			model: `models/${LIVE_MODEL}`,
			generationConfig: {
				responseModalities: ['AUDIO'],
				speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Puck' } } },
			},
			systemInstruction: { parts: [{ text: systemInstruction() }] },
			tools: [{ functionDeclarations: functionDeclarations() }],
			inputAudioTranscription: {},
			outputAudioTranscription: {},
			// A sliding window over the context lifts the fifteen-minute cap on audio sessions.
			contextWindowCompression: { slidingWindow: {} },
			sessionResumption: this.resumeHandle ? { handle: this.resumeHandle } : {},
		}
	}

	private send(payload: unknown) {
		if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(payload))
	}

	private system(text: string) {
		this.cb.onMessage({ id: uid(), role: 'system', text })
	}

	/* ————— incoming ————— */

	private async receive(raw: unknown) {
		const text = raw instanceof Blob ? await wrap(raw.text()) : String(raw)
		let msg: Json
		try {
			msg = JSON.parse(text) as Json
		} catch {
			return
		}

		if (msg['setupComplete']) {
			this.ready = true
			this.retries = 0
			this.cb.onStatus('ready')
			for (const t of this.queue.splice(0)) {
				this.send({
					clientContent: { turns: [{ role: 'user', parts: [{ text: t }] }], turnComplete: true },
				})
			}
			return
		}

		const resume = msg['sessionResumptionUpdate'] as
			| { newHandle?: string; resumable?: boolean }
			| undefined
		if (resume?.resumable && resume.newHandle) this.resumeHandle = resume.newHandle

		if (msg['goAway'])
			this.system(
				'Gemini is about to rotate the connection; the session will pick up where it left off.',
			)

		const content = msg['serverContent'] as Json | undefined
		if (content) this.serverContent(content)

		const call = msg['toolCall'] as { functionCalls?: FunctionCall[] } | undefined
		if (call?.functionCalls?.length) await wrap(this.runTools(call.functionCalls))
	}

	private serverContent(c: Json) {
		if (c['interrupted']) {
			// Talked over: what was said so far goes in the log, the rest is dropped.
			this.stopPlayback()
			this.turn.reset()
			this.finishDrafts()
			return
		}
		const heard = (c['inputTranscription'] as { text?: string } | undefined)?.text
		if (heard) {
			this.userDraft += heard
			this.cb.onUserDraft(this.userDraft)
		}
		const said = (c['outputTranscription'] as { text?: string } | undefined)?.text
		if (said) this.modelSaid(said)
		const parts = (
			c['modelTurn'] as
				| {
						parts?: {
							text?: string | undefined
							thought?: boolean | undefined
							inlineData?: { mimeType: string; data: string } | undefined
						}[]
				  }
				| undefined
		)?.parts
		for (const p of parts ?? []) {
			if (p.inlineData?.mimeType.startsWith('audio/pcm')) this.play(p.inlineData.data)
			// Thought summaries ride along as text parts; only what is actually said belongs in the log.
			if (p.text && !p.thought) this.modelSaid(p.text)
		}
		if (c['turnComplete']) this.endTurn()
	}

	/** A piece of the model's reply, shown without control tokens. */
	private modelSaid(raw: string) {
		const text = this.turn.note(raw)
		if (!text) return
		this.logUserDraft()
		this.modelDraft += text
		this.cb.onModelDraft(this.modelDraft)
	}

	/**
	 * The turn is over. A turn that was nothing but control tokens is a collapse on Gemini's side:
	 * the same question goes once more, then it is left to the person to put it another way.
	 */
	private endTurn() {
		const outcome = this.turn.complete()
		this.finishDrafts()
		if (outcome === 'retry' && this.lastAsk) {
			this.system('Lost the thread; asking again.')
			this.stopPlayback()
			this.send({
				clientContent: {
					turns: [{ role: 'user', parts: [{ text: this.lastAsk }] }],
					turnComplete: true,
				},
			})
		} else if (outcome === 'give-up' || (outcome === 'retry' && !this.lastAsk)) {
			this.system('Lost the thread again. Try putting it another way.')
		}
	}

	/** The mic transcript becomes a user bubble once the model starts on its answer. */
	private logUserDraft() {
		const t = this.userDraft.trim()
		this.userDraft = ''
		this.cb.onUserDraft('')
		if (!t) return
		this.lastAsk = t
		this.cb.onMessage({ id: uid(), role: 'user', text: t })
	}

	private finishDrafts() {
		this.logUserDraft()
		const t = this.modelDraft.trim()
		this.modelDraft = ''
		this.cb.onModelDraft('')
		if (t) this.cb.onMessage({ id: uid(), role: 'model', text: t })
	}

	/* ————— tools ————— */

	private async runTools(calls: FunctionCall[]) {
		this.turn.toolCalled()
		this.logUserDraft()
		const responses = []
		for (const { id, name, args } of calls) {
			const spec = TOOL_SPECS.find((s) => s.name === name)
			const before = store.historySerial()
			let result: string
			let error = false
			if (!spec) {
				result = `No tool called "${name}".`
				error = true
			} else {
				try {
					result = clipOutput(String(await wrap(Promise.resolve(spec.execute(args ?? {})))))
				} catch (err) {
					result = (err as Error).message || String(err)
					error = true
				}
			}
			const history = store.historySerial()
			this.cb.onMessage({
				id: uid(),
				role: 'tool',
				text: result,
				tool: { name, error, changed: store.historySince(before) > 0, history },
			})
			responses.push({ id, name, response: error ? { error: result } : { result } })
		}
		this.send({ toolResponse: { functionResponses: responses } })
	}

	/* ————— playback ————— */

	private outputContext(): AudioContext {
		if (!this.outputCtx) {
			this.outputCtx = new AudioContext({ sampleRate: OUT_RATE })
			// Everything played goes through the tap on its way out, so the orb can move to the voice.
			this.voiceTap = tap(this.outputCtx)
			this.voiceTap.connect(this.outputCtx.destination)
		}
		if (this.outputCtx.state === 'suspended') void this.outputCtx.resume()
		return this.outputCtx
	}

	private play(b64: string) {
		if (this.muted) return
		const ctx = this.outputContext()
		const samples = fromBase64(b64)
		if (!samples.length) return
		const buffer = ctx.createBuffer(1, samples.length, OUT_RATE)
		buffer.getChannelData(0).set(samples)
		const source = ctx.createBufferSource()
		source.buffer = buffer
		source.connect(this.voiceTap ?? ctx.destination)
		const at = Math.max(this.nextStart, ctx.currentTime + 0.02)
		source.start(at)
		this.nextStart = at + buffer.duration
		this.playing.push(source)
		source.onended = () => {
			this.playing = this.playing.filter((s) => s !== source)
		}
	}

	private stopPlayback() {
		for (const s of this.playing) {
			try {
				s.stop()
			} catch {
				/* not started or already done */
			}
		}
		this.playing = []
		this.nextStart = 0
	}
}
