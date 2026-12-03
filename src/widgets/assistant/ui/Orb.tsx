import type { OrbHandle, OrbMode } from '../model/orb'

import { peek, wrap } from '@reatom/core'

import { dataAtom } from '#entities/planner'
import { ACCENTS, isHexColor } from '#shared/lib'
import { all, follow, type Source } from '#shared/ui'

export type { OrbMode } from '../model/orb'

/** The accent as a hex colour, the way App resolves it for the page. */
function accentHex(accent: string): string {
	return ACCENTS.find((a) => a.id === accent)?.color ?? (isHexColor(accent) ? accent : '#5b5bd6')
}

const read = <T,>(source: Source<T>): T => (source as () => T)()

/**
 * The orb, sized to fit its box. The renderer (three.js) loads on first use; until then, and
 * wherever WebGL is missing, a plain gradient circle stands in. Given a `voice` (an analyser on
 * the microphone or the speaker) it moves to what is heard; otherwise it moves on its own.
 */
export function Orb({
	size,
	mode = (): OrbMode => 'idle',
	voice = () => null,
	halo = false,
	still = false,
}: {
	size: number
	mode?: Source<OrbMode> | undefined
	voice?: Source<AnalyserNode | null> | undefined
	halo?: boolean | undefined
	still?: boolean | undefined
}) {
	let haloEl: HTMLElement | null = null
	return (
		<div class="orb" style={{ width: `${size}px`, height: `${size}px` }} aria-hidden="true">
			{halo ? (
				<div
					class="orb-halo"
					ref={(el: HTMLElement) => {
						haloEl = el
					}}
				/>
			) : null}
			{halo ? <div class="orb-floor" /> : null}
			<canvas
				class="orb-canvas loading"
				ref={(canvas: HTMLCanvasElement) => {
					let gone = false
					let handle: OrbHandle | null = null
					// Bound here, not inside the import expression: a production build runs that expression
					// later, from Vite's preload helper, outside this frame.
					const start = wrap((m: typeof import('../model/orb')) => {
						if (gone) return
						handle = m.createOrb(canvas, {
							accent: accentHex(peek(dataAtom).settings.accent),
							mode: peek(() => read(mode)),
							voice: peek(() => read(voice)),
							halo: haloEl,
							detail: size >= 100 ? 24 : 10,
							still,
						})
						canvas.classList.remove('loading')
					})
					void import('../model/orb').then(start)
					return all(
						follow(mode, (m) => handle?.setMode(m)),
						follow(
							() => dataAtom().settings.accent,
							(a) => handle?.setAccent(accentHex(a)),
						),
						follow(voice, (v) => handle?.setVoice(v)),
						() => {
							gone = true
							handle?.destroy()
							handle = null
						},
					)
				}}
			/>
		</div>
	)
}
