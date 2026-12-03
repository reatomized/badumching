import type { Meeting } from './types'
import { calendarStatusAtom, store } from './store'
import { parseISODate, toISODate } from './week'
import { isHeldTime } from './calendar'

const MAX_WIDTH = 2200

/** Downscale + encode the screenshot so token cost stays sane. */
function toImagePart(file: File): Promise<{ data: string; mediaType: 'image/jpeg' }> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      const scale = Math.min(1, MAX_WIDTH / img.width)
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(img.width * scale)
      canvas.height = Math.round(img.height * scale)
      canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
      URL.revokeObjectURL(url)
      const dataUrl = canvas.toDataURL('image/jpeg', 0.92)
      resolve({ data: dataUrl.slice(dataUrl.indexOf(',') + 1), mediaType: 'image/jpeg' })
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('could not read that image file'))
    }
    img.src = url
  })
}

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const

function prompt(weekStartISO: string): string {
  const dates = WEEKDAYS.map((name, i) => {
    const d = parseISODate(weekStartISO)
    d.setDate(d.getDate() + i)
    return `${name} = ${toISODate(d)}`
  }).join(', ')

  return `This is a screenshot of someone's calendar for the week of Monday ${weekStartISO}.

FIRST, orient yourself before extracting anything:
- Read the day-of-week column headers in the screenshot. Calendar apps differ: some weeks start on SUNDAY (7 columns, Sunday leftmost), some start on MONDAY, and some views show ONLY weekdays (5 columns, Monday–Friday). Never assume the first column is Monday — determine each column's weekday from its header label and any visible date numbers.
- An event's weekday is the weekday of the column header directly above it.

The dates for this week are: ${dates}.

Extract every meeting or event visible for this week. Skip events that are visibly cancelled or declined. Also skip blocks of held time rather than meetings: anything titled DNS or "do not schedule", focus time, lunch, out of office or OOO.

Respond with ONLY a JSON array, no other text. Each item:
{"title": string, "weekday": "monday"|"tuesday"|"wednesday"|"thursday"|"friday"|"saturday"|"sunday", "date": "yyyy-mm-dd", "time": "HH:MM" | null, "end": "HH:MM" | null}
where "weekday" is the column the event appears under, "date" is that weekday's date from the list above, "time" is the 24-hour start time, or null for all-day events, and "end" is the 24-hour end time: read it from the event's text when shown, otherwise work it out from the height of the event's block against the hour lines (most blocks are 30 or 60 minutes tall); null only when it truly cannot be told or the event is all-day.
If no events are visible, respond with [].`
}

interface ExtractedRow {
  title: string
  weekday?: string
  date?: string
  time?: string | null
  end?: string | null
}

const HHMM = /^\d{1,2}:\d{2}$/

/**
 * Read a calendar screenshot with Claude and add its meetings as to-dos on
 * their weekday, through the same dedupe pipeline as live calendar sync.
 */
export async function importScreenshotMeetings(file: File): Promise<void> {
  const key = store.data.settings.anthropicKey
  if (!key) return
  calendarStatusAtom.set('reading screenshot…')
  try {
    const { default: Anthropic } = await import('@anthropic-ai/sdk')
    // The user's own key, kept locally; calls go straight from their browser.
    const client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true })
    const { data, mediaType } = await toImagePart(file)
    const weekStartISO = store.data.week.start

    const response = await client.beta.messages.create({
      model: 'claude-opus-5',
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      // Server-side refusal fallback: if a safety classifier declines, the
      // request is retried on an appropriate fallback model automatically.
      fallbacks: 'default',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: mediaType, data } },
            { type: 'text', text: prompt(weekStartISO) },
          ],
        },
      ],
    })

    if (response.stop_reason === 'refusal') {
      calendarStatusAtom.set('couldn’t read that screenshot')
      return
    }
    const text = response.content
      .filter((b) => b.type === 'text')
      .map((b) => (b as { text: string }).text)
      .join('')
    const start = text.indexOf('[')
    const end = text.lastIndexOf(']')
    if (start === -1 || end === -1) throw new Error('no events found in the response')
    const rows = JSON.parse(text.slice(start, end + 1)) as ExtractedRow[]

    const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)

    // The stated weekday is the source of truth: it comes straight from the
    // column header, so it survives Sunday-start vs Monday-start confusion.
    // Snap each event onto that weekday of the current week; fall back to the
    // extracted date only when no usable weekday came back.
    const resolveDate = (r: ExtractedRow): string | null => {
      const idx = WEEKDAYS.indexOf((r.weekday ?? '').trim().toLowerCase() as (typeof WEEKDAYS)[number])
      if (idx >= 0) {
        const d = parseISODate(weekStartISO)
        d.setDate(d.getDate() + idx)
        return toISODate(d)
      }
      return r.date && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : null
    }

    const meetings: Meeting[] = rows
      .filter((r) => r.title && !isHeldTime(r.title))
      .flatMap((r) => {
        const date = resolveDate(r)
        if (!date) return []
        const timed = !!r.time && HHMM.test(r.time)
        const start = timed ? new Date(`${date}T${r.time!.padStart(5, '0')}:00`) : parseISODate(date)
        // The end gives the meeting its length; one that reads before the start is a misread and is dropped.
        const end = timed && r.end && HHMM.test(r.end) ? new Date(`${date}T${r.end.padStart(5, '0')}:00`) : undefined
        return [
          {
            // Stable id so re-importing the same screenshot never duplicates.
            id: `shot-${date}-${slug(r.title)}`,
            title: r.title,
            allDay: !timed,
            start,
            end: end && end > start ? end : undefined,
          },
        ]
      })

    const added = store.addMeetings(meetings)
    calendarStatusAtom.set(
        meetings.length === 0
          ? 'no meetings found in that screenshot'
          : added === 0
            ? 'up to date'
            : `${added} meeting${added === 1 ? '' : 's'} imported`,
      )
  } catch (e) {
    const msg = (e as Error).message ?? 'something went wrong'
    calendarStatusAtom.set(
        /401|invalid.*key|authentication/i.test(msg)
          ? 'that API key was rejected — check it in Import screenshot'
          : `couldn’t import: ${msg}`,
      )
  }
}
