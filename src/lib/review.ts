import { toISODate } from './week'

const KEY = 'badumching:review-snooze'

const stamp = (weekId: string) => `${weekId}|${toISODate(new Date())}`

/** "Later" on the Monday review: keep it out of the way for the rest of today on this device. */
export function snoozeReview(weekId: string) {
  try {
    localStorage.setItem(KEY, stamp(weekId))
  } catch {
    /* storage blocked: it will simply come back next load */
  }
}

export function isReviewSnoozed(weekId: string): boolean {
  try {
    return localStorage.getItem(KEY) === stamp(weekId)
  } catch {
    return false
  }
}
