import { defineConfig } from 'vite'

const v2 = process.env['V2'] === '1'
export default defineConfig({
	define: { __V2__: JSON.stringify(v2) },
	build: {
		ssr: 'reatom/server/http.ts',
		outDir: `dist/reatom-server/${v2 ? 'v2' : 'v1'}`,
		emptyOutDir: true,
	},
})
