import { describe, expect, it } from 'vitest'
import type { Block, List } from './types'
import {
  PLATFORMS_FIELD,
  STATUS_FIELD,
  laneBlocks,
  nextDayWithRoom,
  nextStage,
  pageCounts,
  planCampaign,
  stageOf,
  asking,
  awaiting,
  lapsed,
  stageBehind,
  stateOf,
  unconfirmed,
  weekTally,
} from './social'

const block = (id: string, fields: Record<string, string> = {}): Block => ({ id, type: 'bullet', text: id, fields })

const X = { id: 'x', name: 'X', color: '#3b82f6', target: 2 }
const LI = { id: 'li', name: 'LinkedIn', color: '#12a594' }

/** A page over the week of Mon 2026-09-21, with today Saturday the 26th. */
const TODAY = '2026-09-26'
const page = (): List => ({
  id: 'p',
  name: 'Social',
  kind: 'social',
  tags: [X, LI],
  items: [
    block('bare-idea'),
    block('draft', { [STATUS_FIELD]: 'draft' }),
    block('idea', { [STATUS_FIELD]: 'idea' }),
  ],
  schedule: {
    '2026-09-21': [block('posted', { [PLATFORMS_FIELD]: 'x', [STATUS_FIELD]: 'posted' })],
    '2026-09-23': [block('late', { [PLATFORMS_FIELD]: 'x', [STATUS_FIELD]: 'scheduled' })],
    '2026-09-24': [block('bare-post', { [PLATFORMS_FIELD]: 'li' })],
    '2026-09-28': [
      block('next', { [PLATFORMS_FIELD]: 'x', [STATUS_FIELD]: 'scheduled' }),
      block('pencilled', { [PLATFORMS_FIELD]: 'x', [STATUS_FIELD]: 'idea' }),
    ],
  },
})

describe('stage and state', () => {
  it('reads older data by where it sits: bare lane rows are ideas, bare day posts are drafts', () => {
    expect(stageOf(block('a'), false)).toBe('idea')
    expect(stageOf(block('a'), true)).toBe('draft')
  })

  it('keeps an explicit stage, except that scheduled and posted mean nothing off the calendar', () => {
    expect(stageOf(block('a', { status: 'idea' }), true)).toBe('idea')
    expect(stageOf(block('a', { status: 'scheduled' }), false)).toBe('draft')
  })

  it('asks about a scheduled post once its day has passed, and only then', () => {
    const b = block('a', { status: 'scheduled' })
    expect(stateOf(b, '2026-09-23', TODAY)).toBe('unconfirmed')
    expect(stateOf(b, TODAY, TODAY)).toBe('scheduled')
    expect(stateOf(block('a', { status: 'idea' }), '2026-09-23', TODAY)).toBe('idea')
  })

  it('calls a draft on a passed day lapsed, so it asks too, and leaves ideas and posted ones alone', () => {
    const d = block('a', { status: 'draft' })
    expect(stateOf(d, '2026-09-23', TODAY)).toBe('lapsed')
    expect(stateOf(d, TODAY, TODAY)).toBe('draft')
    expect(stateOf(d, '2026-09-28', TODAY)).toBe('draft')
    // A bare block on a day reads as a draft, so on a passed day it has lapsed as well.
    expect(stateOf(block('a'), '2026-09-23', TODAY)).toBe('lapsed')
    expect(stateOf(block('a', { status: 'posted' }), '2026-09-23', TODAY)).toBe('posted')
    expect(asking('lapsed')).toBe(true)
    expect(asking('draft')).toBe(false)
    expect(stageBehind('lapsed')).toBe('draft')
    expect(stageBehind('unconfirmed')).toBe('scheduled')
  })

  it('cycles the four stages on a day and toggles idea and draft in the lanes', () => {
    expect(nextStage('idea', true)).toBe('draft')
    expect(nextStage('posted', true)).toBe('idea')
    expect(nextStage('idea', false)).toBe('draft')
    expect(nextStage('draft', false)).toBe('idea')
  })
})

describe('lanes', () => {
  it('lists a lane’s own rows first, then the ones pencilled onto days', () => {
    const ideas = laneBlocks(page(), 'idea')
    expect(ideas.map((p) => p.block.id)).toEqual(['bare-idea', 'idea', 'pencilled'])
    expect(ideas[2].date).toBe('2026-09-28')
    expect(ideas[0].date).toBeUndefined()
  })

  it('shows a bare day post as a draft in the Drafts lane', () => {
    expect(laneBlocks(page(), 'draft').map((p) => p.block.id)).toEqual(['draft', 'bare-post'])
  })
})

describe('the past and the targets', () => {
  it('finds the scheduled posts whose day passed without a yes', () => {
    expect(unconfirmed(page(), TODAY).map((p) => p.block.id)).toEqual(['late'])
  })

  it('finds the drafts whose day passed, and lists everything waiting for a yes oldest first', () => {
    expect(lapsed(page(), TODAY).map((p) => p.block.id)).toEqual(['bare-post'])
    expect(awaiting(page(), TODAY).map((p) => [p.block.id, p.date])).toEqual([
      ['late', '2026-09-23'],
      ['bare-post', '2026-09-24'],
    ])
  })

  it('counts only scheduled and posted toward a target, ideas and drafts not at all', () => {
    const thisWeek = weekTally(page(), '2026-09-21', TODAY)
    expect(thisWeek.find((t) => t.tag.id === 'x')).toMatchObject({ count: 2, met: true })
    // The LinkedIn post is a bare draft: nothing committed, but no target to miss either.
    expect(thisWeek.find((t) => t.tag.id === 'li')).toMatchObject({ count: 0, met: true })
    const nextWeek = weekTally(page(), '2026-09-28', TODAY)
    expect(nextWeek.find((t) => t.tag.id === 'x')).toMatchObject({ count: 1, met: false })
  })

  it('offers the first day whose week still has room under the post’s targets', () => {
    const list = page()
    const late = list.schedule!['2026-09-23'][0]
    // This week already has two X posts (the moving one excluded, it has one): room on Saturday itself.
    expect(nextDayWithRoom(list, late, TODAY, TODAY)).toBe(TODAY)
    // Fill this week and next: the first Monday after that.
    list.schedule!['2026-09-25'] = [block('f1', { platforms: 'x', status: 'posted' })]
    list.schedule!['2026-09-29'] = [block('f2', { platforms: 'x', status: 'scheduled' })]
    expect(nextDayWithRoom(list, late, TODAY, TODAY)).toBe('2026-10-05')
  })

  it('with no targets, takes the first day nothing is committed on', () => {
    const list = page()
    const li = list.schedule!['2026-09-24'][0]
    list.schedule![TODAY] = [block('busy', { status: 'scheduled' })]
    expect(nextDayWithRoom(list, li, TODAY, TODAY)).toBe('2026-09-27')
  })

  it('sums the page up as ideas and drafts anywhere, plus posts meant to go out', () => {
    expect(pageCounts(page())).toEqual({ ideas: 3, drafts: 2, posts: 3 })
  })
})

describe('a campaign around an event', () => {
  const ALL = ['X', 'LinkedIn', 'Substack']
  const dates = (plan: ReturnType<typeof planCampaign>) => plan.posts.map((p) => `${p.key} ${p.date}`)

  it('lays five beats around a weekday event, the write-up on the newsletter platform', () => {
    const plan = planCampaign({ event: 'the talk', date: '2026-10-12', today: TODAY, platforms: ALL })
    expect(dates(plan)).toEqual(['announce 2026-09-28', 'teaser 2026-10-05', 'day-of 2026-10-12', 'recap 2026-10-14', 'newsletter 2026-10-19'])
    expect(plan.posts[0].platforms).toEqual(['X', 'LinkedIn'])
    expect(plan.posts[4].platforms).toEqual(['Substack'])
    expect(plan.posts[0].text).toBe('Announcing: the talk')
    expect(plan.skipped).toEqual([])
  })

  it('slides weekend beats to the working day on the event’s side, and keeps the event’s own day', () => {
    // A Saturday talk: the announcement two weeks out is a Saturday too, and Friday the 25th has passed → today.
    const plan = planCampaign({ event: 'the talk', date: '2026-10-10', today: TODAY, platforms: ALL })
    expect(dates(plan)).toEqual(['announce 2026-09-26', 'teaser 2026-10-02', 'day-of 2026-10-10', 'recap 2026-10-12', 'newsletter 2026-10-19'])
  })

  it('collapses beats that no longer fit before a near event', () => {
    const plan = planCampaign({ event: 'the talk', date: '2026-09-29', today: TODAY, platforms: ALL })
    expect(dates(plan)).toEqual(['announce 2026-09-26', 'day-of 2026-09-29', 'recap 2026-10-01', 'newsletter 2026-10-06'])
    expect(plan.skipped).toEqual(['Teaser: would land on the same day as an earlier beat'])
  })

  it('keeps only what is still ahead once the event has passed', () => {
    const plan = planCampaign({ event: 'the talk', date: '2026-09-20', today: TODAY, platforms: ALL })
    expect(dates(plan)).toEqual(['newsletter 2026-09-28'])
    expect(plan.skipped).toHaveLength(4)
  })

  it('drops the write-up without a newsletter platform, and posts everywhere with only one', () => {
    const social = planCampaign({ event: 'the talk', date: '2026-10-12', today: TODAY, platforms: ['X'] })
    expect(social.posts.map((p) => p.key)).toEqual(['announce', 'teaser', 'day-of', 'recap'])
    expect(social.skipped).toEqual(['Write-up: no newsletter platform among X'])
    const letter = planCampaign({ event: 'the talk', date: '2026-10-12', today: TODAY, platforms: ['Substack'] })
    expect(letter.posts.every((p) => p.platforms[0] === 'Substack')).toBe(true)
  })

  it('takes a subset of beats', () => {
    const plan = planCampaign({ event: 'the talk', date: '2026-10-12', today: TODAY, platforms: ALL, beats: ['day-of', 'recap'] })
    expect(dates(plan)).toEqual(['day-of 2026-10-12', 'recap 2026-10-14'])
  })
})
