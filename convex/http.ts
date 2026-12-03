import { registerStaticRoutes } from '@convex-dev/static-hosting'
import { httpRouter } from 'convex/server'

import { components } from './_generated/api'
import { registerAuthRoutes } from './auth'

const http = httpRouter()
registerAuthRoutes(http)
// Last: the auth routes are matched first, and every other path is the web app.
registerStaticRoutes(http, components.staticHosting)
export default http
