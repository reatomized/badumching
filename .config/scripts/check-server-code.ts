#!/usr/bin/env nub
// Fails when code from server/ reaches the web app's bundle. Shared actions import it inside
// `if (import.meta.env.SSR)`, which the client build drops; an import anywhere else would not be.
// Run via `mise run lint:server-code`, which builds first.
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

const assets = join(process.env['WEBAPP_OUT_DIR'] ?? '.var/dist/webapp', 'assets')
/** Strings that survive minification and only the server has. */
const SENTINELS = ['node:sqlite', 'BEGIN IMMEDIATE', 'DEV_MAILBOX', 'INSERT INTO planners']

const files = (await readdir(assets)).filter((file) => file.endsWith('.js'))
if (!files.length) throw new Error(`No JS files in ${assets}`)
let leaked = false
for (const file of files) {
	const code = await readFile(join(assets, file), 'utf8')
	for (const sentinel of SENTINELS.filter((text) => code.includes(text))) {
		console.error(`✗ server code ("${sentinel}") is in ${file}`)
		leaked = true
	}
}
if (leaked) process.exit(1)
console.log(`✓ no server code in ${files.length} files`)
