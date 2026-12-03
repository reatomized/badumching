import type { AppData } from './types'

/**
 * All persistence goes through this interface so a sync backend
 * (Supabase, a small API, etc.) can replace localStorage later
 * without touching the store or UI.
 */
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
