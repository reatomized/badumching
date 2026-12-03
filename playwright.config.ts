import { defineConfig, devices } from '@playwright/test'

/**
 * End-to-end tests run the real app against the Convex deployment in .env.local (`mise run
 * convex:setup` makes a local one). Servers already running, such as `mise run dev`, are reused.
 */
export default defineConfig({
	testDir: 'e2e',
	fullyParallel: false,
	workers: 1,
	timeout: 60_000,
	expect: { timeout: 10_000 },
	use: { baseURL: 'http://localhost:5173', trace: 'retain-on-failure' },
	projects: [
		{ name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1400, height: 900 } }, grepInvert: /@phone/ },
		{ name: 'phone', use: { ...devices['Pixel 7'] }, grep: /@phone/ },
	],
	webServer: [
		{ command: 'nub exec convex dev --typecheck disable --tail-logs disable', url: 'http://127.0.0.1:3210/version', reuseExistingServer: true, timeout: 120_000 },
		{ command: 'nub exec vite --strictPort', url: 'http://localhost:5173', reuseExistingServer: true, timeout: 60_000 },
	],
})
