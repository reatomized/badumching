import { defineConfig } from 'vite'

export default defineConfig({
	root: import.meta.dirname,
	oxc: {
		jsx: { runtime: 'classic', pragma: 'h', pragmaFrag: 'hf' },
		jsxInject: `import { h, hf } from '@reatom/jsx'`,
	},
	define: { __V2__: JSON.stringify(process.env['V2'] === '1') },
	build: {
		outDir: process.env['V2'] === '1' ? '../dist/reatom-v2' : '../dist/reatom',
		emptyOutDir: true,
	},
})
