import { describe, expect, it, vi } from 'vitest'

vi.mock('./supabase', () => ({ supabase: null, openedFromSignInLink: false, signInLinkError: null }))
vi.mock('./store', () => ({ useStore: { subscribe: () => {}, getState: () => ({}) } }))
vi.mock('./covers', () => ({ isDataUrl: () => false, migrateCovers: async () => null, withoutEmbeddedImages: (d: unknown) => d }))

import { parseEmailToken } from './sync'

describe('parseEmailToken', () => {
  it('reads the token hash out of a pasted magic link', () => {
    const link =
      'https://abc.supabase.co/auth/v1/verify?token=8f3c2a1bdeadbeef&type=magiclink&redirect_to=https://planner.example'
    expect(parseEmailToken(link)).toEqual({ tokenHash: '8f3c2a1bdeadbeef', type: 'magiclink' })
  })

  it('finds the link inside surrounding text and keeps an email type', () => {
    const text = 'Log in: https://abc.supabase.co/auth/v1/verify?token=abc123&type=email&redirect_to=x (works once)'
    expect(parseEmailToken(text)).toEqual({ tokenHash: 'abc123', type: 'email' })
  })

  it('accepts a code with spaces or dashes', () => {
    expect(parseEmailToken(' 123 456 ')).toEqual({ code: '123456' })
    expect(parseEmailToken('123-456')).toEqual({ code: '123456' })
  })

  it('reads the handoff a signed-in browser tab copied for the app', () => {
    expect(parseEmailToken(' bdc1:v1.abc-DEF_123 ')).toEqual({ refreshToken: 'v1.abc-DEF_123' })
    expect(parseEmailToken('bdc1:')).toBeNull()
  })

  it('rejects links without a token and text that is neither', () => {
    expect(parseEmailToken('https://planner.example/')).toBeNull()
    expect(parseEmailToken('hello')).toBeNull()
    expect(parseEmailToken('')).toBeNull()
  })
})
