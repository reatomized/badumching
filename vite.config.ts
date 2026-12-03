import { reatom } from '@reatom/vite'
import { defineConfig } from 'vite'

export default defineConfig({
	// Stamped into the bundle so a device can say which build it runs (Settings shows it).
	define: { __BUILD__: JSON.stringify(new Date().toISOString()) },
	plugins: [reatom()],
	oxc: {
		jsx: { runtime: 'classic', pragma: 'h', pragmaFrag: 'hf', throwIfNamespace: false },
		jsxInject: `import { h, hf } from '@reatom/jsx'`,
	},
	resolve: { tsconfigPaths: true },
	// Tailscale serve proxies the dev server under the machine's tailnet name.
	server: { port: 5173, strictPort: true, allowedHosts: ['.ts.net'] },
})
