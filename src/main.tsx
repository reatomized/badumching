import { mount } from '@reatom/jsx'
import './index.css'
import { App } from './ui/App'
import { storage } from './lib/storage'
import { migrate, rolloverIfNeeded } from './lib/week'
import { dataAtom, defaultData } from './lib/store'
import { startSync } from './lib/sync'

const stored = await storage.load()
dataAtom.set(rolloverIfNeeded(migrate(stored ?? defaultData())))
startSync()
const root = document.getElementById('root')!
root.replaceChildren()
mount(root, <App />)
