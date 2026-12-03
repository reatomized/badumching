import { describe, expect, it } from 'vitest'
import { TurnTracker, briefDescription, stripControl } from './geminiText'

describe('stripControl', () => {
  it('removes tokenizer control tokens and leaves the words', () => {
    expect(stripControl('<ctrl46><ctrl46>Sure, <ctrl100>done.')).toBe('Sure, done.')
    expect(stripControl('nothing here')).toBe('nothing here')
  })
})

describe('TurnTracker', () => {
  const collapse = (t: TurnTracker) => {
    expect(t.note('<ctrl46><ctrl46><ctrl46>')).toBe('')
    return t.complete()
  }

  it('calls a turn of only control tokens a collapse and asks for one retry', () => {
    const t = new TurnTracker()
    expect(collapse(t)).toBe('retry')
    expect(collapse(t)).toBe('give-up')
  })

  it('does not retry a turn that said something or ran a tool', () => {
    const t = new TurnTracker()
    expect(t.note('<ctrl46>Moving it now.')).toBe('Moving it now.')
    expect(t.complete()).toBe('fine')
    t.note('<ctrl46><ctrl46>')
    t.toolCalled()
    expect(t.complete()).toBe('fine')
  })

  it('treats a silent turn as empty, not as a collapse', () => {
    const t = new TurnTracker()
    expect(t.complete()).toBe('empty')
  })

  it('allows another retry once a real answer has come through', () => {
    const t = new TurnTracker()
    expect(collapse(t)).toBe('retry')
    t.note('Here you go.')
    expect(t.complete()).toBe('fine')
    expect(collapse(t)).toBe('retry')
  })

  it('forgets an interrupted turn without counting it', () => {
    const t = new TurnTracker()
    t.note('<ctrl46>')
    t.reset()
    expect(t.complete()).toBe('empty')
  })
})

describe('briefDescription', () => {
  it('keeps short text and cuts long text at a sentence', () => {
    expect(briefDescription('Short.')).toBe('Short.')
    const long = 'A'.repeat(300) + '. ' + 'B'.repeat(150) + '. ' + 'C'.repeat(200)
    expect(briefDescription(long)).toBe('A'.repeat(300) + '. ' + 'B'.repeat(150) + '.')
  })

  it('falls back to a hard cut when no sentence ends in the budget', () => {
    const wall = 'y'.repeat(700)
    expect(briefDescription(wall)).toBe('y'.repeat(500) + '…')
  })
})
