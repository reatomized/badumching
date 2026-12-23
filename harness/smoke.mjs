import { client, finish, settled, startReatom, systems } from './lib.mjs'
const server = await startReatom({ CAP: '100' })
for (const system of Object.values(systems)) {
	await system.reset(6, 100)
	const a = await client(system, 0),
		b = await client(system, 1)
	await Promise.all([a.open(), b.open()])
	const [first] = await a.items()
	console.log(system.name, first)
	console.log(
		await a.call('put', first.id, 5),
		await b.call('take', first.id, 1),
		await a.call('add', 'Kettle', 2),
	)
	await settled(a, b)
	console.log(
		(await b.items()).at(-1),
		(await b.items())[0].count,
		await b.moves(),
		a.errors,
		b.errors,
		await a.bytes(),
		await a.runs(),
	)
	await a.close()
	await b.close()
}
server.kill()
await finish()
process.exit(0)
