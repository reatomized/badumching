import type { Plugin } from 'vite-plus'

import { getRequestListener } from '@hono/node-server'

// Spelled out, not imported: this file belongs to the build config, the rest to the app.
interface App {
	createApp(env: unknown): Promise<{
		fetch(request: Request): Response | Promise<Response>
		close(): void
	}>
}
interface EnvModule {
	readEnv: (vars: NodeJS.ProcessEnv, options: { dev: boolean }) => unknown
}

/** Serves the API from the Vite dev server, so one process and one address run the whole app. */
export function apiServer(): Plugin {
	return {
		name: 'badumching:api',
		apply: 'serve',
		configureServer(vite) {
			// Started on the first request: Storybook and tests share this config and need no server.
			// An edit to a shared action must reach both sides, so new code starts a new app.
			let code: App | undefined
			let app: ReturnType<App['createApp']> | undefined
			const current = async () => {
				const latest = (await vite.ssrLoadModule('/server/app.ts')) as App
				if (latest !== code) {
					void app?.then((old) => old.close())
					code = latest
					const { readEnv } = (await vite.ssrLoadModule('/server/env.ts')) as EnvModule
					app = latest.createApp(readEnv(process.env, { dev: true }))
				}
				return app!
			}
			const listen = getRequestListener(async (request) => (await current()).fetch(request))
			vite.middlewares.use((req, res, next) => {
				if (/^\/(api|pictures)\//.test(req.url ?? '')) void listen(req, res)
				else next()
			})
		},
	}
}
