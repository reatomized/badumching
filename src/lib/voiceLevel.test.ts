import { describe, expect, it } from 'vitest'
import { createVoiceMeter } from './voiceLevel'

const FRAME = 1 / 60
const db = (d: number) => Math.pow(10, d / 20)

/** Speech is bursts with gaps: `seconds` of it at `voiceDb`, syllables 150 ms long, 100 ms of near-silence between. */
function talking(voiceDb: number, seconds: number): number[] {
  const out: number[] = []
  for (let i = 0; i < seconds * 60; i++) out.push(i % 15 < 9 ? db(voiceDb) : db(-55))
  return out
}

/** Run the meter over a series of readings, one per frame, and return every level. */
function run(readings: number[]) {
  const meter = createVoiceMeter()
  return readings.map((r) => meter.sample(r, FRAME))
}

describe('voice meter', () => {
  it('stays still on room noise', () => {
    const levels = run(Array(120).fill(db(-55)))
    expect(Math.max(...levels)).toBe(0)
  })

  it('jumps on a word after silence', () => {
    const levels = run([...Array(60).fill(db(-55)), ...Array(6).fill(db(-25))])
    expect(levels[65]).toBeGreaterThan(0.8)
  })

  it('adapts so a soft voice still fills the range', () => {
    // Two seconds of loud talking, then the same person quieter: the ceiling eases down and the quiet
    // voice climbs back toward the top instead of reading as a whisper forever.
    const levels = run([...talking(-20, 2), ...talking(-32, 4)])
    const first = levels[121]
    const later = levels[351] // a syllable, not a gap
    expect(first).toBeLessThan(0.7)
    expect(later).toBeGreaterThan(first + 0.2)
    expect(later).toBeGreaterThan(0.75)
  })

  it('fills the range while talking loud', () => {
    const levels = run(talking(-20, 2))
    expect(Math.max(...levels.slice(60))).toBeGreaterThan(0.95)
  })

  it('returns to zero when the talking stops', () => {
    const levels = run([...Array(60).fill(db(-22)), ...Array(60).fill(db(-58))])
    expect(levels[119]).toBe(0)
  })

  it('never leaves 0–1, even on silence or clipping', () => {
    const levels = run([0, 0, 1, 1, 0.5, 0, 1e-9, 1])
    for (const l of levels) {
      expect(l).toBeGreaterThanOrEqual(0)
      expect(l).toBeLessThanOrEqual(1)
    }
  })
})
