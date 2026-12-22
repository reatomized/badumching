// The production server: the API and the built web app from one process.
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'

import { createApp } from './app'
import { readEnv } from './env'

const root = process.env['WEBAPP_OUT_DIR'] ?? '.var/dist/webapp'
const app = await createApp(readEnv(process.env))
app.use('/*', serveStatic({ root }))
// Views are routes in the page, so every other address opens it.
app.get('/*', serveStatic({ root, path: 'index.html' }))

const port = Number(process.env['PORT'] ?? 3000)
serve({ fetch: app.fetch, port }, () => console.log(`badumching is on port ${port}`))
