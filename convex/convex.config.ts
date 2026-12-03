import betterAuth from '@convex-dev/better-auth/convex.config'
import staticHosting from '@convex-dev/static-hosting/convex.config'
import { defineApp } from 'convex/server'

const app = defineApp()
app.use(betterAuth)
// The built web app, served from the deployment's .convex.site address (`mise run deploy:demo`).
app.use(staticHosting)
export default app
