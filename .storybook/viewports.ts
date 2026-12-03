// Sizes on either side of the app's CSS breakpoints (src/index.css: 760px phone layout,
// 1100px narrow desktop). Keep them in step when those breakpoints move.
export const FALLBACK_VIEWPORT = { width: 1400, height: 900 } as const

const sizes = {
	phone: { width: 390, height: 844 },
	tablet: { width: 1000, height: 800 },
	desktop: FALLBACK_VIEWPORT,
} as const

export type ViewportName = keyof typeof sizes

export const getViewportSize = (name: string) =>
	name in sizes ? sizes[name as ViewportName] : null

export const storybookViewports = Object.fromEntries(
	Object.entries(sizes).map(([name, { width, height }]) => [
		name,
		{ name, styles: { width: `${width}px`, height: `${height}px` } },
	]),
)
