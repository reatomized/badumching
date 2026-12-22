import '../src/setup'

import '../src/index.css'

import type { HtmlRenderer } from '@storybook/html-vite'
import type { KahramanParameters } from 'kahraman/preview'
import type { PreviewAddon } from 'storybook/internal/csf'

import { mount } from '@reatom/jsx'
import addonA11y from '@storybook/addon-a11y'
import addonVitest from '@storybook/addon-vitest'
import * as htmlAnnotations from '@storybook/html/entry-preview'
import kahraman from 'kahraman'
import {
	definePreview as defineCsfPreview,
	type InferTypes,
	type Preview,
	type ProjectAnnotations,
} from 'storybook/internal/csf'

import { storyFrame, storyFrameAddon } from './storyFrame'
import { FALLBACK_VIEWPORT, getViewportSize, storybookViewports } from './viewports'

// Name the addon's public parameter type for TypeScript composite-project inference.
const kahramanAddon: PreviewAddon<{ parameters: KahramanParameters }> = kahraman()

/** CSF Next for the html renderer: its annotations come first, as a framework's own `definePreview` adds them. */
function definePreview<Addons extends PreviewAddon<never>[]>(
	input: ProjectAnnotations<HtmlRenderer> & { addons: Addons },
): Preview<HtmlRenderer & InferTypes<Addons>> {
	const html: PreviewAddon<never> = { ...htmlAnnotations }
	return defineCsfPreview<HtmlRenderer, Addons>({
		...input,
		addons: [html, ...input.addons] as Addons,
	})
}

/** The mounted story; the next story's `beforeEach` cleanup unmounts it. */
let unmount: (() => void) | undefined

const preview = definePreview({
	addons: [addonVitest(), addonA11y(), kahramanAddon, storyFrameAddon],
	decorators: [
		(story, context) => {
			// `mount` watches the target's parent for removed nodes, so the story's element gets a
			// host inside a wrapper Storybook places in the canvas.
			const wrapper = document.createElement('div')
			const host = document.createElement('div')
			wrapper.append(host)
			unmount?.()
			storyFrame(context).run(() => {
				unmount = mount(host, story() as HTMLElement).unmount
			})
			return wrapper
		},
	],
	parameters: {
		layout: 'fullscreen',
		a11y: { test: 'todo' },
		viewport: { options: storybookViewports },
	},
	beforeEach: async ({ globals }) => {
		if ('__vitest_worker__' in globalThis) {
			const { page } = await import('vite-plus/test/browser')
			const global = globals['viewport'] as { value?: string } | string | undefined
			const name = typeof global === 'string' ? global : global?.value
			const viewport = (name ? getViewportSize(name) : null) ?? FALLBACK_VIEWPORT
			await page.viewport(viewport.width, viewport.height)
		}
		return () => {
			unmount?.()
			unmount = undefined
		}
	},
})

export default preview
