import type { Week } from './types'
import { reviewStats } from './week'

export const CELEBRATION_EVENT = 'badumching:celebrate'
export const THEMES = [
  { name: 'Golden hour', colors: ['#ffd27d', '#fff1cb', '#ed916b', '#eab94f'], notes: [523.25, 659.25, 783.99, 1046.5] },
  { name: 'Northern lights', colors: ['#8fe3ce', '#b2b4ff', '#e3ddff', '#6cbccd'], notes: [587.33, 739.99, 880, 1174.66] },
  { name: 'Rose sky', colors: ['#ffb0c9', '#e7b5ff', '#ffdfb0', '#f083ad'], notes: [659.25, 830.61, 987.77, 1318.51] },
] as const

export function celebrationFor(week: Week) {
  const done = reviewStats(week).done
  if (week.reviewed || done <= 20) return null
  const seed = Math.floor(Date.parse(`${week.start}T12:00:00Z`) / 604800000)
  return { done, start: week.start, theme: ((seed % THEMES.length) + THEMES.length) % THEMES.length, seed }
}

export function celebrateWeek(week: Week) {
  const detail = celebrationFor(week)
  if (detail) window.dispatchEvent(new CustomEvent(CELEBRATION_EVENT, { detail }))
}

/** Called during the finish/replay gesture so browser audio can start immediately. */
export function playCelebration(theme: number, sound: boolean, haptics: boolean): () => void {
  let context: AudioContext | undefined
  let timer: number | undefined
  if (haptics) { try { navigator.vibrate?.([18, 65, 24, 90, 38]) } catch { /* Optional device support. */ } }
  if (sound) {
    try {
      context = new AudioContext()
      const ctx = context
      void ctx.resume().catch(() => {})
      THEMES[theme].notes.forEach((frequency, i) => {
        const at = ctx.currentTime + i * 0.105
        const oscillator = ctx.createOscillator()
        const gain = ctx.createGain()
        oscillator.type = 'sine'
        oscillator.frequency.value = frequency
        gain.gain.setValueAtTime(0, at)
        gain.gain.linearRampToValueAtTime(0.055, at + 0.012)
        gain.gain.exponentialRampToValueAtTime(0.001, at + 0.9)
        oscillator.connect(gain).connect(ctx.destination)
        oscillator.start(at)
        oscillator.stop(at + 1)
      })
      timer = window.setTimeout(() => void ctx.close().catch(() => {}), 1600)
    } catch { /* The visual celebration still works without audio. */ }
  }
  return () => {
    window.clearTimeout(timer)
    if (context && context.state !== 'closed') void context.close().catch(() => {})
    if (haptics) { try { navigator.vibrate?.(0) } catch { /* Optional. */ } }
  }
}
