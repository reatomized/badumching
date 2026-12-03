import { describe, expect, it } from 'vitest'
import { composing, isEnter } from './keys'

describe('isEnter', () => {
  it('is true for a plain Enter', () => {
    expect(isEnter({ key: 'Enter', keyCode: 13 })).toBe(true)
    expect(isEnter({ key: 'a', keyCode: 65 })).toBe(false)
  })

  it('is false while an input method is composing, however the browser reports it', () => {
    // The DOM event, and React's wrapper around it.
    expect(isEnter({ key: 'Enter', isComposing: true })).toBe(false)
    expect(isEnter({ key: 'Enter', nativeEvent: { isComposing: true } })).toBe(false)
    // Safari: the composition has already ended by the confirming Enter, which still carries keyCode 229.
    expect(isEnter({ key: 'Enter', isComposing: false, keyCode: 229 })).toBe(false)
    expect(composing({ key: 'Enter', keyCode: 13 })).toBe(false)
  })
})
