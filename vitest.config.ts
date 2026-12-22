import { storybookTest } from '@storybook/addon-vitest/vitest-plugin'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, mergeConfig } from 'vite-plus'
import { playwright } from 'vite-plus/test/browser-playwright'

import viteConfig from './vite.config'

const testTimeout = Number(process.env['TEST_TIMEOUT'] ?? 15000)

export default mergeConfig(
	viteConfig,
	defineConfig({
		define: { __BUILD__: JSON.stringify('test') },
		test: {
			globals: true,
			attachmentsDir: '.var/vitest/attachments',
			coverage: {
				provider: 'v8',
				reportsDirectory: process.env['COVERAGE_DIR'] ?? '.var/coverage',
				// json feeds Fallow.
				reporter: ['text-summary', 'json', 'html'],
				include: ['src/**/*.{ts,tsx}', 'server/**/*.ts'],
				exclude: [
					'src/**/*.stories.tsx',
					'src/**/*.test.{ts,tsx}',
					'src/shared/test/**',
					'src/app/integration/**',
					'src/paraglide/**',
					'src/main.tsx',
					'server/**/*.test.ts',
					'server/{main,dev}.ts',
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
						name: 'server',
						include: ['server/**/*.test.ts'],
						environment: 'node',
						testTimeout,
						hookTimeout: testTimeout,
					},
				},
				{
					extends: true,
					plugins: [
						storybookTest({
							configDir: path.join(path.dirname(fileURLToPath(import.meta.url)), '.storybook'),
						}),
					],
					test: {
						name: 'storybook',
						testTimeout,
						hookTimeout: testTimeout,
						// Stories share the page's storage; one at a time keeps them apart.
						fileParallelism: false,
						browser: {
							enabled: true,
							headless: true,
							// Screenshots of failed stories land in .var/vitest/attachments.
							screenshotFailures: true,
							provider: playwright(),
							instances: [{ browser: 'chromium' }],
						},
					},
				},
			],
		},
	}),
)
