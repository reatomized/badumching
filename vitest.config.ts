import { defineConfig } from 'vitest/config'

export default defineConfig({
	define: { __BUILD__: JSON.stringify('test') },
	resolve: { tsconfigPaths: true },
	test: {
		projects: [
			{ extends: true, test: { name: 'lib', include: ['src/**/*.test.ts'], environment: 'node' } },
			{ extends: true, test: { name: 'convex', include: ['convex/**/*.test.ts'], environment: 'edge-runtime' } },
		],
	},
})
