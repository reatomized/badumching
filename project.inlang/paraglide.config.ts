import { defineConfig } from '@inlang/paraglide-js'

// Read by both the `paraglide-js compile` CLI (prepare:paraglide) and the Vite plugin, so both
// write the same files. Vitest imports the output without the plugin.
export default defineConfig({
	outdir: './src/paraglide',
	outputStructure: 'message-modules',
	emitTsDeclarations: false,
	// The choice in Settings, then the browser's language. Changing it reloads the page, so
	// components, which render once, read messages in the new language.
	strategy: ['localStorage', 'preferredLanguage', 'baseLocale'],
})
