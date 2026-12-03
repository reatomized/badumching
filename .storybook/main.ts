import type { StorybookConfig } from '@storybook/html-vite'

import assert from 'node:assert'

const base = process.env['STORYBOOK_BASE_URL']
assert(base, 'STORYBOOK_BASE_URL env var is not set')

const config: StorybookConfig = {
	framework: '@storybook/html-vite',
	features: { sidebarOnboardingChecklist: false },
	stories: ['../src/**/*.stories.@(ts|tsx)'],
	addons: ['@storybook/addon-vitest', '@storybook/addon-a11y'],
	staticDirs: ['../public'],
	viteFinal: (vite) => ({ ...vite, base, server: { ...vite.server, hmr: false } }),
}

export default config
