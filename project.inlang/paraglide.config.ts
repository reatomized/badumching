import { defineConfig } from '@inlang/paraglide-js'

// Read by both the `paraglide-js compile` CLI (prepare:paraglide) and the Vite plugin, so both
// write the same files. Vitest imports the output without the plugin.
export default defineConfig({
	outdir: './src/paraglide',
	outputStructure: 'message-modules',
	emitTsDeclarations: false,
	strategy: ['globalVariable', 'baseLocale'],
})
