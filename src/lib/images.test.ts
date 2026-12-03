import { describe, expect, it } from 'vitest'
import { PHOTO, dataUrlBytes, isHeavy } from './images'

const dataUrl = (bytes: number, mime = 'image/jpeg') => {
  const raw = new Uint8Array(bytes)
  let bin = ''
  for (let i = 0; i < raw.length; i++) bin += String.fromCharCode(raw[i])
  return `data:${mime};base64,${btoa(bin)}`
}

describe('dataUrlBytes', () => {
  it('reads the picture size off the base64 without decoding it', () => {
    expect(dataUrlBytes(dataUrl(0))).toBe(0)
    expect(dataUrlBytes(dataUrl(1))).toBe(1)
    expect(dataUrlBytes(dataUrl(2))).toBe(2)
    expect(dataUrlBytes(dataUrl(3))).toBe(3)
    expect(dataUrlBytes(dataUrl(1000))).toBe(1000)
    expect(dataUrlBytes('https://example.com/a.jpg')).toBe(0)
  })
})

describe('isHeavy', () => {
  it('flags only embedded pictures over the budget', () => {
    expect(isHeavy(dataUrl(PHOTO.budget + 1), PHOTO)).toBe(true)
    expect(isHeavy(dataUrl(PHOTO.budget), PHOTO)).toBe(false)
    expect(isHeavy('https://example.com/big.jpg', PHOTO)).toBe(false)
    expect(isHeavy(undefined, PHOTO)).toBe(false)
  })
  it('leaves vectors and animations alone whatever their size', () => {
    expect(isHeavy(dataUrl(PHOTO.budget * 4, 'image/gif'), PHOTO)).toBe(false)
    expect(isHeavy(dataUrl(PHOTO.budget * 4, 'image/svg+xml'), PHOTO)).toBe(false)
  })
})
