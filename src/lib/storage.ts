import type { AppData } from './types'

/** This device's copy of the planner. Sync (sync.ts) works on top of it, never in its place. */
export interface StorageAdapter {
  load(): Promise<AppData | null>
  save(data: AppData): Promise<void>
}

const KEY = 'badumching:data'

export const localStorageAdapter: StorageAdapter = {
  async load() {
    try {
      const raw = localStorage.getItem(KEY)
      return raw ? (JSON.parse(raw) as AppData) : null
    } catch {
      return null
    }
  },
  async save(data) {
    localStorage.setItem(KEY, JSON.stringify(data))
  },
}

export const storage: StorageAdapter = localStorageAdapter
