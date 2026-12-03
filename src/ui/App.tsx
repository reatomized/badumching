import { dataAtom } from '../lib/store'
import { viewAtom } from '../lib/routes'
import { backend } from '../lib/backend'

export const App = () => (
  <div class="app">
    <h1>{() => `week ${dataAtom().week.start} · ${viewAtom().name}`}</h1>
    <p>{() => `auth: ${backend?.auth.status() ?? 'none'}`}</p>
  </div>
)
