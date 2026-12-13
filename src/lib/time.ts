import { useEffect, useState } from 'react'

/** Current time, re-rendering every `everyMs` (aligned to the wall-clock boundary). */
export function useNow(everyMs = 30_000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    let timer: number
    const tick = () => {
      setNow(Date.now())
      timer = window.setTimeout(tick, everyMs - (Date.now() % everyMs))
    }
    timer = window.setTimeout(tick, everyMs - (Date.now() % everyMs))
    return () => window.clearTimeout(timer)
  }, [everyMs])
  return now
}

// One formatter per format: building one per call (toLocaleTimeString) made each Live TV render take
// hundreds of milliseconds, since a page of the guide formats thousands of times.
// shortcut: a formatter keeps the time zone it was created in; a changed system zone applies after a restart.
const clockFormats = new Map<'24h' | '12h', Intl.DateTimeFormat>()

export function clock(t: number, format: '24h' | '12h' = '24h') {
  let f = clockFormats.get(format)
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { hour: format === '24h' ? '2-digit' : 'numeric', minute: '2-digit', hour12: format === '12h' })
    clockFormats.set(format, f)
  }
  return f.format(t)
}

/** The two elapsed intervals with the same local wall time on a fall-back day. */
export type LocalClockFold = {
  first: number
  transition: number
  end: number
  earlierLabel: string
  laterLabel: string
}

function utcOffsetLabel(zoneOffset: number): string {
  const utcMinutes = -zoneOffset
  const abs = Math.abs(utcMinutes)
  const mins = abs % 60
  const hours = Math.floor(abs / 60)
  return `UTC${utcMinutes < 0 ? '-' : '+'}${hours}${mins ? ':' + String(mins).padStart(2, '0') : ''}`
}

export function findLocalClockFold(dayStart: number, dayEnd: number): LocalClockFold | null {
  if (!Number.isFinite(dayStart) || !Number.isFinite(dayEnd) || dayEnd <= dayStart) return null
  const earlier = new Date(dayStart).getTimezoneOffset()
  const later = new Date(dayEnd - 1).getTimezoneOffset()
  const overlapMs = (later - earlier) * 60_000
  if (!(overlapMs > 0)) return null
  // Locate the backward transition once; cells and ticks only compare their actual timestamps.
  let low = dayStart
  let high = dayEnd - 1
  while (high - low > 1) {
    const mid = low + Math.floor((high - low) / 2)
    if (new Date(mid).getTimezoneOffset() === earlier) low = mid
    else high = mid
  }
  if (new Date(high).getTimezoneOffset() !== later) return null
  return {
    first: high - overlapMs,
    transition: high,
    end: high + overlapMs,
    earlierLabel: utcOffsetLabel(earlier),
    laterLabel: utcOffsetLabel(later),
  }
}

export function guideClockInFold(t: number, format: '24h' | '12h', fold: LocalClockFold | null): string {
  const plain = clock(t, format)
  if (!fold || t < fold.first || t >= fold.end) return plain
  return `${plain} ${t < fold.transition ? fold.earlierLabel : fold.laterLabel}`
}

/** Details may cross a calendar-day boundary, so resolve each endpoint's own local day. */
export function guideDetailClock(t: number, format: '24h' | '12h'): string {
  const day = new Date(t)
  day.setHours(0, 0, 0, 0)
  const start = day.getTime()
  day.setDate(day.getDate() + 1)
  return guideClockInFold(t, format, findLocalClockFold(start, day.getTime()))
}

export function relative(t: number, now = Date.now()) {
  const mins = Math.round((now - t) / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours} h ago`
  // Calendar days, so this agrees with the day headings from dayLabel().
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 86_400_000)
  return days === 1 ? 'yesterday' : `${days} days ago`
}

export function dayLabel(t: number, now = Date.now()) {
  const d = new Date(t)
  const today = new Date(now)
  today.setHours(0, 0, 0, 0)
  const diff = Math.round((new Date(d).setHours(0, 0, 0, 0) - today.getTime()) / 86_400_000)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Tomorrow'
  if (diff === -1) return 'Yesterday'
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
}

/** Return a local wall-clock time on a calendar day, respecting 23/25-hour DST days. */
export function localTimeOnDay(dayStart: number, hour: number, minute = 0) {
  const date = new Date(dayStart)
  date.setHours(hour, minute, 0, 0)
  return date.getTime()
}

export const minutesLeft = (pos: number, dur: number) => Math.max(1, Math.round((dur - pos) / 60))

export function timecode(seconds: number) {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}
