// Size of the client and amount of application code. Writes results/size.json.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'vite'

const gz = (text) => gzipSync(text, { level: 9 }).length
const lib = async (code, external) => {
	const id = join(import.meta.dirname, '.entry.mjs')
	writeFileSync(id, code)
	const out = await build({
		logLevel: 'silent',
		configFile: false,
		define: { 'process.env.NODE_ENV': '"production"' },
		build: {
			write: false,
			minify: true,
			lib: { entry: id, formats: ['es'], fileName: 'x' },
			rolldownOptions: { external },
		},
	})
	rmSync(id)
	const text = [out]
		.flat()
		.flatMap((o) => o.output)
		.map((o) => o.code ?? '')
		.join('')
	return { bytes: Buffer.byteLength(text), gzip: gz(text) }
}
const app = (dir) => {
	const text = readdirSync(`${dir}/assets`)
		.filter((f) => f.endsWith('.js'))
		.map((f) => readFileSync(`${dir}/assets/${f}`, 'utf8'))
		.join('')
	return { bytes: Buffer.byteLength(text), gzip: gz(text) }
}
const react = ['react', 'react-dom', 'react/jsx-runtime', 'react-dom/client']
const sizes = {
	'whole app, Convex with React': app('dist/convex'),
	'whole app, Reatom with @reatom/jsx': app('dist/reatom'),
	'Convex client for React, without React': await lib(
		`export { ConvexProvider, ConvexReactClient, useConvexConnectionState, usePaginatedQuery, useMutation, insertAtTop, insertAtBottomIfLoaded, optimisticallyUpdateValueInPaginatedQuery } from 'convex/react'`,
		react,
	),
	'@reatom/sync with @reatom/core': await lib(
		`export { share, connect, recorded, uid, Refusal } from '@reatom/sync'; export { action, atom, computed, context, withCallHook, withLocalStorage, wrap } from '@reatom/core'`,
		[],
	),
	'@reatom/sync alone': await lib(
		`export { share, connect, recorded, uid, Refusal } from '@reatom/sync'`,
		['@reatom/core'],
	),
	'react and react-dom alone': await lib(
		`export { createRoot } from 'react-dom/client'; export { useState } from 'react'`,
		[],
	),
}
/** Lines with code: no blank lines, no comments, no harness-only lines. */
const loc = (file, from, to) => {
	let text = readFileSync(file, 'utf8')
	if (from) text = text.slice(text.indexOf(from), to ? text.indexOf(to) : undefined)
	return text
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.split('\n')
		.map((l) => l.trim())
		.filter((l) => l && !l.startsWith('//') && !/\bran\(/.test(l) && !/^import .*rules'$/.test(l))
		.length
}
const code = {
	shared: { 'rules.ts': loc('shared/rules.ts', 'export class RuleError', '/** Counts how often') },
	convex: {
		'schema.ts': loc('convex/schema.ts') - 4,
		'stock.ts (server)': loc('convex/stock.ts', 'import type', '/** For the harness'),
		'api.ts (optimistic updates)': loc('convex-app/api.ts'),
	},
	reatom: {
		'model.ts (both sides)': loc('reatom/model.ts'),
		'client.ts (transport, journal, live)': loc('reatom/client.ts'),
		'http.ts (server, storage, live)': loc(
			'reatom/server/http.ts',
			'/** The whole',
			"} else if (url.pathname === '/harness/runs')",
		),
	},
}
const total = (o) => Object.values(o).reduce((a, b) => a + b, 0)
const out = { sizes, code, totals: { convex: total(code.convex), reatom: total(code.reatom) } }
mkdirSync('results', { recursive: true })
writeFileSync('results/size.json', JSON.stringify(out, null, '\t') + '\n')
console.log(JSON.stringify(out, null, 1))
