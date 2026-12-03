#!/usr/bin/env nub
// Fails when a message the app never imports reaches the production bundle: the
// `reatomloc_tree_shake_canary` key exists in every catalog and nothing imports it.
// Run via `mise run lint:paraglide-tree-shaking`, which builds first.
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

const distDir = join(process.env['WEBAPP_OUT_DIR'] ?? '.var/dist/webapp', 'assets')

const sentinels = await Promise.all(
	['en', 'ru'].map(async (locale) => {
		const catalog = JSON.parse(await readFile(`messages/${locale}/core.json`, 'utf8')) as Record<
			string,
			string
		>
		return catalog['reatomloc_tree_shake_canary']!
	}),
)

if (!existsSync(distDir)) {
	console.error(`✗ No build output in ${distDir}. Run \`mise run build:webapp\` first.`)
	process.exit(1)
}

const files = (await readdir(distDir)).filter((file) => file.endsWith('.js'))
if (files.length === 0) {
	console.error(`✗ No JS files in ${distDir}.`)
	process.exit(1)
}

let leaked = false
for (const file of files) {
	const content = await readFile(join(distDir, file), 'utf8')
	for (const sentinel of sentinels) {
		if (content.includes(sentinel)) {
			console.error(`✗ "${sentinel}" leaked into ${file}`)
			leaked = true
		}
	}
}

if (leaked) {
	console.error(
		'Unused messages are in the bundle. Call messages as m.key() with a static key; m[`...`] keeps every message.',
	)
	process.exit(1)
}
console.log('✓ Unused messages are not in the bundle.')
