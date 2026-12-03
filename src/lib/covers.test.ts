import { describe, expect, it, vi } from 'vitest'
import type { AppData, Block, Week } from './types'

vi.mock('./supabase', () => ({ supabase: null }))

import { carryImages } from './covers'

const EMBEDDED = 'data:image/png;base64,AAAA'
const HOSTED = 'https://cdn.example/cover.webp'

const week = (mon: Block[] = []): Week => ({ id: 'w', start: '2026-11-09', days: { mon, tue: [], wed: [], thu: [], fri: [], weekend: [], notes: [] } }) as Week
const doc = (over: Partial<AppData> = {}): AppData =>
  ({ week: week(), archive: [], lists: [], settings: {}, updatedAt: 1, ...over }) as AppData
const photo = (id: string, src: string): Block => ({ id, type: 'image', text: '', src })
const todo = (id: string, text: string): Block => ({ id, type: 'todo', text, done: false })

describe('carryImages', () => {
  it('brings finished pictures onto a document edited meanwhile, keeping the edits', () => {
    const before = doc({ settings: { cover: EMBEDDED } as AppData['settings'], week: week([photo('p', EMBEDDED)]) })
    const after = doc({ settings: { cover: HOSTED } as AppData['settings'], week: week([photo('p', HOSTED)]), updatedAt: 2 })
    // While the upload ran: a to-do was typed in.
    const edited = doc({ settings: { cover: EMBEDDED } as AppData['settings'], week: week([photo('p', EMBEDDED), todo('t', 'typed meanwhile')]), updatedAt: 3 })
    const out = carryImages(before, after, edited)
    expect(out.settings.cover).toBe(HOSTED)
    expect(out.week.days.mon).toEqual([photo('p', HOSTED), todo('t', 'typed meanwhile')])
    expect(out.updatedAt).toBeGreaterThan(3)
  })

  it('leaves a picture that was replaced or removed meanwhile alone', () => {
    const before = doc({ week: week([photo('p', EMBEDDED)]) })
    const after = doc({ week: week([photo('p', HOSTED)]) })
    const replaced = doc({ week: week([photo('p', 'data:image/png;base64,BBBB')]) })
    expect(carryImages(before, after, replaced)).toBe(replaced)
    const removed = doc({ week: week([]) })
    expect(carryImages(before, after, removed)).toBe(removed)
  })
})
