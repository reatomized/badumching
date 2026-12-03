import { keyed } from './each'
import { viewAtom } from '../lib/routes'
import { WeekView } from './WeekView'
import { ArchiveView } from './ArchiveView'
import { Toast } from './Toast'

export const App = () => (
  <div class="app">
    <main class="content">
      {keyed(
        () => {
          const v = viewAtom()
          return v.name === 'list' ? `list:${v.listId}` : v.name === 'archive' ? `archive:${v.weekId}` : v.name
        },
        (key) => {
          if (key === 'week') return <WeekView />
          if (key.startsWith('archive:')) return <ArchiveView weekId={key.slice(8)} />
          return <p>{key}</p>
        },
        'app.view',
      )}
    </main>
    <Toast />
  </div>
)
