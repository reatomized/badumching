// A TCP proxy between one client and one server: it counts bytes, adds delay and breaks the link.
import { createConnection, createServer } from 'node:net'

const state = new Map()
const make = ({ port, target }) => {
	const s = { up: 0, down: 0, delay: 0, mode: 'open', sockets: new Set() }
	state.set(port, s)
	createServer((client) => {
		if (s.mode === 'closed') return client.destroy()
		const server = createConnection(target, '127.0.0.1')
		client.setNoDelay(true)
		server.setNoDelay(true)
		const pair = { client, server }
		s.sockets.add(pair)
		const relay = (from, to, count) =>
			from.on('data', (chunk) => {
				s[count] += chunk.length
				// `deaf`: the server hears the client, and its answers are lost.
				if (count === 'down' && s.mode === 'deaf') return
				if (s.delay) setTimeout(() => to.writable && to.write(chunk), s.delay)
				else to.write(chunk)
			})
		relay(client, server, 'up')
		relay(server, client, 'down')
		const end = () => {
			client.destroy()
			server.destroy()
			s.sockets.delete(pair)
		}
		for (const socket of [client, server]) socket.on('close', end).on('error', end)
	}).listen(port, '127.0.0.1')
}
process.on('message', ({ id, make: made, port, set, cut, read }) => {
	if (made) made.forEach(make)
	const s = state.get(port)
	if (set) Object.assign(s, set)
	if (cut) for (const { client, server } of [...s.sockets]) (client.destroy(), server.destroy())
	process.send({ id, value: read && { up: s.up, down: s.down } })
})
