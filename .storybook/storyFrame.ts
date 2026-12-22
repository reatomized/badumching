import type { AppData } from '#entities/planner'
import type { RootFrame } from '@reatom/core'
import type { PreviewAddon } from 'storybook/internal/csf'

import { assert, context, noop, urlAtom, withChangeHook } from '@reatom/core'

import { fakeBackend } from '#app/integration/server'
import { dataAtom, defaultData } from '#entities/planner'
import { backendAtom } from '#shared/api'

export interface StoryFrameParameters {
	/** Path the router starts at, relative to the Storybook base URL. */
	initialPath?: string
	/** The planner the story starts with, made from a fresh default one. */
	planner?: (data: AppData) => AppData
}

type StoryContext = {
	parameters: StoryFrameParameters & Record<string, unknown>
	abortSignal: AbortSignal
}

const LOADED_KEY = 'reatomFrame'
const frames = new WeakSet<object>()
// Storybook keeps a render's abort signal across rerenders after a control or global change,
// and replaces it on remount, on another story and on every test run.
const renderFrames = new WeakMap<AbortSignal, RootFrame>()
const originalHref = window.location.href

// Routing state changes inside each story's frame; the iframe URL stays fixed for Storybook.
urlAtom.extend(withChangeHook(() => window.history.replaceState({}, '', originalHref)))

const startStoryFrame = (story: StoryContext) => {
	// The planner, its sync state and the auth session persist in browser storage, which every
	// story on this origin shares.
	window.localStorage.clear()
	indexedDB.deleteDatabase('badumching-sync')
	const frame = context.start()
	frame.run(() => {
		urlAtom.sync.set(() => noop)
		dataAtom.set((story.parameters.planner ?? ((d) => d))(defaultData()))
		// Stories start signed out, with a server of their own to sign in to. It goes in before `urlAtom.go`,
		// so routes match once, with the final state.
		backendAtom.set(fakeBackend())
		urlAtom.go((import.meta.env.BASE_URL ?? '/') + (story.parameters.initialPath ?? ''))
	})
	frames.add(frame)
	return frame
}

/** Starts the story's frame before it mounts; a rerender of the same render keeps it. */
export const storyFrameAddon: PreviewAddon<{ parameters: StoryFrameParameters }> = {
	loaders: [
		(story) => {
			let frame = renderFrames.get(story.abortSignal)
			if (!frame) {
				frame = startStoryFrame(story)
				renderFrames.set(story.abortSignal, frame)
			}
			return { [LOADED_KEY]: frame }
		},
	],
}

const isStoryFrame = (value: unknown): value is RootFrame =>
	typeof value === 'object' && value !== null && frames.has(value)

/** The frame a story renders in. */
export const storyFrame = ({ loaded }: { loaded: Record<string, unknown> }): RootFrame => {
	const frame = loaded[LOADED_KEY]
	assert(
		isStoryFrame(frame),
		'The story has no Reatom frame; storyFrameAddon is missing from the preview',
	)
	return frame
}

/**
 * Runs `fn` in the story's frame, for what no control in the UI can do or show, such as another
 * device saving or what the server holds. Journeys go through the UI.
 */
export const inStoryFrame =
	<T>(fn: () => T) =>
	(story: { loaded: Record<string, unknown> }): T =>
		storyFrame(story).run(fn)
