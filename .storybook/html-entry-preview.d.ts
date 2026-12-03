// @storybook/html ships its preview entry without types; CSF Next composes it as an addon.
declare module '@storybook/html/entry-preview' {
	import type { HtmlRenderer } from '@storybook/html'
	import type { ProjectAnnotations } from 'storybook/internal/types'

	type Annotations = ProjectAnnotations<HtmlRenderer>
	export const parameters: NonNullable<Annotations['parameters']>
	export const render: NonNullable<Annotations['render']>
	export const renderToCanvas: NonNullable<Annotations['renderToCanvas']>
}
