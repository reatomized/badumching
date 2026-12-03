import { describe, expect, it } from 'vitest'
import { STARTER_TASKS, parseKickoffTasks, planKickoff } from './kickoff'

const counter = () => {
  let n = 0
  return () => `t${++n}`
}

const parse = (raw: unknown) => parseKickoffTasks(raw, counter())

describe('parseKickoffTasks', () => {
  it('links the starter set by text and reads its estimates as working days', () => {
    const tasks = parse(STARTER_TASKS)
    const byText = Object.fromEntries(tasks.map((t) => [t.text, t]))
    expect(tasks.map((t) => t.id)).toEqual(['t1', 't2', 't3', 't4', 't5'])
    expect(byText['Define what ships']).toMatchObject({ estimate: 1, after: [] })
    expect(byText['Build it']).toMatchObject({ estimate: 5, after: ['t1'] })
    expect(byText['Ship it']).toMatchObject({ estimate: 1, after: ['t3', 't4'] })
  })

  it('takes estimates in any of the written forms, part of a name, a list for after, and a JSON string', () => {
    const tasks = parse([{ text: 'Outline', estimate: '1w' }, { text: 'Draft', estimate: 4, after: 'outl' }, { text: 'Publish', after: ['Draft', 'Outline'] }])
    expect(tasks.map((t) => [t.estimate, t.after])).toEqual([
      [5, []],
      [4, ['t1']],
      [undefined, ['t2', 't1']],
    ])
    expect(parse(JSON.stringify([{ text: 'Only' }]))).toMatchObject([{ text: 'Only', after: [] }])
  })

  it('names what is wrong: no text, a bad estimate, an unknown or ambiguous after, itself, a repeat', () => {
    expect(() => parse([{ text: ' ' }])).toThrow('Task 1 has no text')
    expect(() => parse([{ text: 'A', estimate: 'soon' }])).toThrow('"soon" on "A"')
    expect(() => parse([{ text: 'A', after: 'B' }])).toThrow('"A" waits for "B", which is not one of the tasks')
    expect(() => parse([{ text: 'Write the post' }, { text: 'Write the thread' }, { text: 'Ship', after: 'write' }])).toThrow('matches 2 tasks')
    expect(() => parse([{ text: 'A', after: 'A' }])).toThrow('cannot wait for itself')
    expect(() => parse([{ text: 'A' }, { text: 'a' }])).toThrow('listed twice (tasks 1 and 2)')
    expect(() => parse([])).toThrow('tasks must be a list')
  })
})

describe('planKickoff', () => {
  const today = '2026-10-10'

  it('works the starter set back from the day and lays the campaign around it', () => {
    const kick = planKickoff({ name: 'WebMCP talk', date: '2026-11-12', today, tasks: parse(STARTER_TASKS), platforms: ['X', 'Substack'] })
    const span = Object.fromEntries(kick.plan.tasks.map((t) => [t.name, [t.start, t.end]]))
    expect(span).toEqual({
      'Define what ships': ['2026-11-02', '2026-11-02'],
      'Build it': ['2026-11-03', '2026-11-09'],
      'Test and fix': ['2026-11-10', '2026-11-11'],
      'Write the announcement': ['2026-11-11', '2026-11-11'],
      'Ship it': ['2026-11-12', '2026-11-12'],
    })
    expect(kick.plan.due).toBe('2026-11-12')
    expect(kick.plan.late).toEqual([])
    expect(kick.campaign?.posts.map((p) => [p.label, p.date, p.platforms])).toEqual([
      ['Announce', '2026-10-29', ['X']],
      ['Teaser', '2026-11-05', ['X']],
      ['Day of', '2026-11-12', ['X']],
      ['Recap', '2026-11-16', ['X']],
      ['Write-up', '2026-11-19', ['Substack']],
    ])
  })

  it('plans no campaign without platforms and flags a start already passed', () => {
    const kick = planKickoff({ name: 'Rush job', date: '2026-10-13', today, tasks: parse(STARTER_TASKS) })
    expect(kick.campaign).toBeUndefined()
    expect(kick.plan.late[0]).toEqual({ name: 'Define what ships', start: '2026-10-01' })
  })

  it('passes a loop on with the chain named', () => {
    const tasks = parse([{ text: 'A', after: 'B' }, { text: 'B', after: 'A' }])
    expect(() => planKickoff({ name: 'Loop', date: '2026-11-12', today, tasks })).toThrow(/loop: "A" → "B" → "A"/)
  })
})
