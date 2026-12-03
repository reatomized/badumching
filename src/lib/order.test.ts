import { describe, expect, it } from 'vitest'
import type { Block } from './types'
import { settleDone } from './order'

const todo = (id: string, done = false): Block => ({ id, type: 'todo', text: id, done })
const note = (id: string): Block => ({ id, type: 'text', text: id })
const ids = (blocks: Block[]) => blocks.map((b) => b.id)

describe('settleDone', () => {
  it('lifts a newly checked item to the very top, above items already done', () => {
    const list = [todo('a', true), todo('b'), todo('c', true), todo('d')]
    expect(ids(settleDone(list, new Set(['c'])))).toEqual(['c', 'a', 'b', 'd'])
  })

  it('drops an unchecked item to just under the done ones', () => {
    const list = [todo('b'), todo('c', true), todo('a'), todo('d')]
    expect(ids(settleDone(list, new Set(['b'])))).toEqual(['c', 'b', 'a', 'd'])
  })

  it('keeps a heading or note above its checklist', () => {
    const list = [note('h'), todo('a'), todo('b', true), note('h2'), todo('x'), todo('y', true)]
    expect(ids(settleDone(list, new Set(['b', 'y'])))).toEqual(['h', 'b', 'a', 'h2', 'y', 'x'])
  })

  it('moves several checked at once, keeping their order', () => {
    const list = [todo('a'), todo('b', true), todo('c'), todo('d', true)]
    expect(ids(settleDone(list, new Set(['b', 'd'])))).toEqual(['b', 'd', 'a', 'c'])
  })

  it('returns the same list when none of the ids are in it', () => {
    const list = [todo('a'), todo('b', true)]
    expect(settleDone(list, new Set(['zz']))).toBe(list)
  })
})
