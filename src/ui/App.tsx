import { keyed } from './each'
import { viewAtom } from '../lib/routes'
import { WeekView } from './WeekView'
import { ArchiveView } from './ArchiveView'
import { ListViewByKind } from './ListView'
import { Sidebar } from './Sidebar'
import { Toast } from './Toast'
import { HandoffSheet } from './Handoff'

export const App = () => (
  <div class="app">
    <Sidebar />
    <main class="content">
      {keyed(
        () => {
          const v = viewAtom()
          return v.name === 'list' ? `list:${v.listId}` : v.name === 'archive' ? `archive:${v.weekId}` : v.name
        },
        (key) => {
          if (key === 'week') return <WeekView />
          if (key.startsWith('archive:')) return <ArchiveView weekId={key.slice(8)} />
          if (key.startsWith('list:')) return <ListViewByKind listId={key.slice(5)} />
          return <p>{key}</p>
        },
        'app.view',
      )}
    </main>
    <Toast />
    <HandoffSheet />
  </div>
)
