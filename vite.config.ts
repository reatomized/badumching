import { paraglideVitePlugin } from '@inlang/paraglide-js'
import { reatom } from '@reatom/vite'
import assert from 'node:assert'
import { defineConfig } from 'vite-plus'

import { apiServer } from './server/dev'

const outDir = process.env['WEBAPP_OUT_DIR']
const base = process.env['WEBAPP_BASE_URL']
assert(outDir, 'WEBAPP_OUT_DIR env var is not set')
assert(base, 'WEBAPP_BASE_URL env var is not set')

// The plugins type against upstream Vite; vite-plus core serves the same plugin API.
const plugins: unknown[] = [
	reatom() as unknown,
	apiServer() as unknown,
	paraglideVitePlugin({ project: './project.inlang' }) as unknown,
]

export default defineConfig({
	fmt: {
		useTabs: true,
		tabWidth: 2,
		semi: false,
		singleQuote: true,
		trailingComma: 'all',
		sortImports: {
			internalPattern: ['#'],
			partitionByComment: true,
			groups: [
				'side_effect',
				'side_effect_style',
				'type',
				['builtin', 'external'],
				['internal', 'subpath'],
				['parent', 'sibling', 'index'],
				'style',
				'unknown',
			],
		},
		sortPackageJson: { sortScripts: true },
		ignorePatterns: ['src/paraglide/**', 'apm_modules/**', 'apm.lock.yaml', 'nub.lock'],
	},
	lint: {
		plugins: ['import', 'typescript', 'oxc'],
		categories: {
			correctness: 'error',
			suspicious: 'warn',
			pedantic: 'off',
			perf: 'warn',
			style: 'off',
			restriction: 'off',
			nursery: 'off',
		},
		ignorePatterns: ['src/paraglide/**', 'apm_modules/**', '.agents/**', '.claude/**'],
		rules: {
			'import/no-cycle': 'error',
			'eslint/no-restricted-imports': [
				'error',
				{
					paths: [
						{ name: 'react', message: 'The UI is @reatom/jsx: state in atoms, DOM through JSX.' },
					],
				},
			],
			'import/no-unassigned-import': 'off',
			'eslint/no-await-in-loop': 'off',
			'eslint/no-underscore-dangle': 'off',
			'vite-plus/prefer-vite-plus-imports': 'error',
			// Its autofix drops assertions that TypeScript 7 still needs to narrow literals.
			'typescript/no-unnecessary-type-assertion': 'off',
		},
		overrides: [
			{
				// JSX compiles to calls of the injected `h` and `hf`; a local of either name breaks the
				// JSX in its scope.
				files: ['**/*.tsx'],
				rules: { 'eslint/id-denylist': ['error', 'h', 'hf'] },
			},
		],
		options: {
			typeAware: true,
			typeCheck: true,
		},
		jsPlugins: [{ name: 'vite-plus', specifier: 'vite-plus/oxlint-plugin' }],
	},
	// Stamped into the bundle so a device can say which build it runs (Settings shows it).
	define: { __BUILD__: JSON.stringify(new Date().toISOString()) },
	plugins: plugins as never,
	oxc: {
		jsx: { runtime: 'classic', pragma: 'h', pragmaFrag: 'hf', throwIfNamespace: false },
		jsxInject: `import { h, hf } from '@reatom/jsx'`,
	},
	build: {
		outDir,
		emptyOutDir: true,
		copyPublicDir: !process.env['SERVER_BUILD'],
		rolldownOptions: {
			output: {
				codeSplitting: {
					groups: [
						{ name: 'vendor-three', test: /node_modules[\\/]three([\\/]|$)/, priority: 30 },
						{
							name: 'vendor-auth',
							test: /node_modules[\\/](better-auth|@better-auth)/,
							priority: 25,
						},
						// Other packages stay with the code that imports them, so the libraries only some features
						// load (the Anthropic SDK, Microsoft sign-in) are not in a chunk the page preloads at start.
					],
				},
			},
		},
	},
	// The server ships as one folder that needs Node and nothing installed.
	ssr: process.env['SERVER_BUILD'] ? { noExternal: true } : {},
	// Only the app's entry: apm_modules holds example apps from the skill sources.
	optimizeDeps: { entries: ['index.html'] },
	// Tailscale serve proxies the dev server under the machine's tailnet name.
	server: { allowedHosts: ['.ts.net'] },
	base,
})
