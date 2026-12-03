import { describe, expect, it } from 'vitest'
import { planForward, planWorkback, workingDaysBetween, type WorkbackCard } from './workback'

// 2026-10-12 is a Monday; 10-16 Friday, 10-19 Monday.
const card = (id: string, estimate?: number, dependsOn: string[] = []): WorkbackCard => ({ id, name: id.toUpperCase(), estimate, dependsOn })

const span = (plan: { tasks: { name: string; start: string; end: string }[] }) => Object.fromEntries(plan.tasks.map((t) => [t.name, [t.start, t.end]]))

describe('planForward', () => {
  it('starts whatever waits for nothing on the first day and the rest the working day after their dependencies end', () => {
    const plan = planForward([card('a', 2), card('b', 1), card('c', 5, ['a']), card('d', 3, ['a', 'b'])], '2026-10-12')
    expect(span(plan)).toEqual({
      A: ['2026-10-12', '2026-10-13'],
      B: ['2026-10-12', '2026-10-12'],
      C: ['2026-10-14', '2026-10-20'],
      D: ['2026-10-14', '2026-10-16'],
    })
    expect(plan.tasks.map((t) => t.name)).toEqual(['B', 'A', 'D', 'C'])
    expect(plan.start).toBe('2026-10-12')
    expect(plan.finish).toBe('2026-10-20')
    expect(plan.first).toEqual(['A', 'B'])
    expect(plan.unlinked).toEqual([])
    expect(plan.defaulted).toEqual([])
  })

  it('slides a weekend start to the Monday after and skips weekends inside a chain', () => {
    const plan = planForward([card('a', 4), card('b', 1, ['a'])], '2026-10-10')
    expect(plan.start).toBe('2026-10-12')
    expect(span(plan)).toEqual({ A: ['2026-10-12', '2026-10-15'], B: ['2026-10-16', '2026-10-16'] })
    const late = planForward([card('a', 4), card('b', 1, ['a'])], '2026-10-15')
    expect(span(late)).toEqual({ A: ['2026-10-15', '2026-10-20'], B: ['2026-10-21', '2026-10-21'] })
  })

  it('gives a card with no estimate one day and lists the loners beside the first wave', () => {
    const plan = planForward([card('a'), card('b', 2, ['a']), card('c', 1), card('d', 0.5)], '2026-10-12')
    expect(plan.defaulted).toEqual(['A'])
    expect(span(plan).A).toEqual(['2026-10-12', '2026-10-12'])
    expect(span(plan).B).toEqual(['2026-10-13', '2026-10-14'])
    expect(plan.first).toEqual(['A', 'C', 'D'])
    expect(plan.unlinked).toEqual(['C', 'D'])
    expect(plan.finish).toBe('2026-10-14')
  })

  it('ignores links to cards off the board and to itself, and names a loop', () => {
    const plan = planForward([card('a', 1, ['ghost', 'a']), card('b', 1, ['a'])], '2026-10-12')
    expect(plan.first).toEqual(['A'])
    expect(span(plan).B).toEqual(['2026-10-13', '2026-10-13'])
    expect(() => planForward([card('a', 1, ['b']), card('b', 1, ['a'])], '2026-10-12')).toThrow(/loop: "A" → "B" → "A"/)
  })

  it('treats one card as its own first wave with nothing unlinked', () => {
    const plan = planForward([card('a', 3)], '2026-10-14')
    expect(plan.first).toEqual(['A'])
    expect(plan.unlinked).toEqual([])
    expect(plan.finish).toBe('2026-10-16')
  })
})

describe('planWorkback', () => {
  it('still ends the last tasks on the due date and the rest the working day before what waits on them', () => {
    const plan = planWorkback([card('a', 2), card('b', 1), card('c', 5, ['a']), card('d', 3, ['a', 'b'])], '2026-10-20', new Date(2026, 9, 12))
    expect(span(plan)).toEqual({
      C: ['2026-10-14', '2026-10-20'],
      D: ['2026-10-16', '2026-10-20'],
      A: ['2026-10-12', '2026-10-13'],
      B: ['2026-10-15', '2026-10-15'],
    })
    expect(plan.due).toBe('2026-10-20')
    expect(plan.late).toEqual([])
    expect(plan.unlinked).toEqual([])
  })
})

describe('workingDaysBetween', () => {
  it('counts working days either way and none for the same day', () => {
    expect(workingDaysBetween('2026-10-16', '2026-10-19')).toBe(1)
    expect(workingDaysBetween('2026-10-12', '2026-10-20')).toBe(6)
    expect(workingDaysBetween('2026-10-19', '2026-10-16')).toBe(-1)
    expect(workingDaysBetween('2026-10-14', '2026-10-14')).toBe(0)
  })
})
