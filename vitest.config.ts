import { defineConfig } from 'vite-plus'

const testTimeout = Number(process.env['TEST_TIMEOUT'] ?? 15000)

export default defineConfig({
	define: { __BUILD__: JSON.stringify('test') },
	test: {
		globals: true,
		attachmentsDir: '.var/vitest/attachments',
		coverage: {
			provider: 'v8',
			reportsDirectory: process.env['COVERAGE_DIR'] ?? '.var/coverage',
			// json feeds Fallow.
			reporter: ['text-summary', 'json', 'html'],
			include: ['src/**/*.{ts,tsx}'],
			exclude: [
				'src/**/*.stories.tsx',
				'src/**/*.test.{ts,tsx}',
				'src/shared/test/**',
				'src/paraglide/**',
				'src/main.tsx',
			],
		},
		projects: [
			{
				extends: true,
				test: {
					name: 'unit',
					include: ['src/**/*.test.ts'],
					environment: 'node',
					testTimeout,
					hookTimeout: testTimeout,
				},
			},
			{
				extends: true,
				test: {
					name: 'convex',
					include: ['convex/**/*.test.ts'],
					environment: 'edge-runtime',
					testTimeout,
					hookTimeout: testTimeout,
				},
			},
		],
	},
})
