import fsd from '@feature-sliced/steiger-plugin'
import { defineConfig } from 'steiger'

// tsconfig.node.json emits declarations for config files. The annotation lets them name this
// type, since steiger does not export ConfigObject, Plugin or Rule.
const config: ReturnType<typeof defineConfig> = defineConfig([
	...fsd.configs.recommended,
	{
		// Recursive test suffixes include story tests.
		files: ['./src/**/*.test.ts', './src/**/*.stories.tsx'],
		rules: {
			'fsd/forbidden-imports': 'off',
			'fsd/no-public-api-sidestep': 'off',
		},
	},
])

export default config
