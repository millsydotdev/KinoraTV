import type { MediaResource, PersonalResourceItem } from '../data/personalLibrary'
import { fetchFeedXml } from './native'

export const RADIO_SCHEDULE_FRESH_MS = 2 * 60 * 1000
const MAX_DOCUMENT = 64 * 1024
const SCHEDULE_PATH = /\/api\/station\/[A-Za-z0-9][A-Za-z0-9_-]{0,79}\/schedule\/?$/

export function radioScheduleEndpoint(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 512) return null
  const raw = value.trim()
  const authority = /^https:\/\/([^/]+)/i.exec(raw)?.[1]
  if (!authority || authority.includes('@') || /[?#\\\u0000-\u0020\u007f]/u.test(raw)) return null
  try {
    const endpoint = new URL(raw)
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password ||
        !endpoint.hostname || !SCHEDULE_PATH.test(endpoint.pathname)) return null
    // Normalize a trailing slash for exact duplicate detection, never derive an endpoint from a stream URL.
    endpoint.pathname = endpoint.pathname.replace(/\/$/, '')
    return endpoint.href
  } catch {
    return null
  }
}

export function canBindRadioSchedule(resource: MediaResource | undefined): boolean {
  return Boolean(resource?.category === 'radio' && resource.resourceType === 'stream' &&
    resource.playbackType === 'audio' && resource.playbackUrl)
}

/** An imported link belongs only to the matching, unchanged station stream. */
export function importedRadioScheduleEndpoint(
  item: PersonalResourceItem,
  canonical: MediaResource | undefined,
  previous: MediaResource | undefined,
): string | undefined {
  const recorded = item.customResource
  const sameStream = (source: MediaResource | undefined) => source?.id === item.resourceId &&
    canBindRadioSchedule(source) && source.playbackUrl === canonical?.playbackUrl && source.url === canonical?.url
  if (!sameStream(canonical) || !sameStream(recorded) || (previous && !sameStream(previous))) return undefined
  return radioScheduleEndpoint(item.radioScheduleUrl) ?? undefined
}

export type RadioScheduleBinding =
  | { kind: 'unconfigured' | 'disabled' | 'unavailable' }
  | { kind: 'configured'; endpoint: string; streamAddress: string }

type SavedSource = PersonalResourceItem & { resource: MediaResource }

export function resolveRadioSchedule(resourceId: string, sources: readonly SavedSource[]): RadioScheduleBinding | null {
  const source = sources.find(item => item.resourceId === resourceId && item.resource.id === resourceId)
  if (!source?.customResource || !canBindRadioSchedule(source.resource)) return null
  if (source.enabled === false) return { kind: 'disabled' }
  if (source.radioScheduleUrl === undefined) return { kind: 'unconfigured' }
  const endpoint = radioScheduleEndpoint(source.radioScheduleUrl)
  if (!endpoint || sources.some(other => other.resourceId !== resourceId &&
    radioScheduleEndpoint(other.radioScheduleUrl) === endpoint)) return { kind: 'unavailable' }
  return { kind: 'configured', endpoint, streamAddress: source.resource.playbackUrl! }
}

export interface RadioScheduledShow {
  key: string
  title: string
  startMs: number
  endMs: number
}

function titleText(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.slice(0, 512).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 140)
}

function timeMs(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value < 253402300800 ? value * 1000 : null
}

export function parseRadioSchedule(raw: string): RadioScheduledShow[] {
  if (!raw || raw.length > MAX_DOCUMENT) throw new Error('Unsupported schedule response')
  const value: unknown = JSON.parse(raw)
  if (!Array.isArray(value) || value.length > 50) throw new Error('Unsupported schedule response')
  const shows = new Map<string, RadioScheduledShow>()
  for (const row of value) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue
    const { id, type, title, name, start_timestamp, end_timestamp } = row as Record<string, unknown>
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1 || (type !== 'playlist' && type !== 'streamer')) continue
    const startMs = timeMs(start_timestamp)
    const endMs = timeMs(end_timestamp)
    const label = titleText(title) || titleText(name)
    if (startMs === null || endMs === null || endMs <= startMs || !label) continue
    const key = `${type}:${id}:${startMs}:${endMs}`
    if (!shows.has(key)) shows.set(key, { key, title: label, startMs, endMs })
  }
  if (!shows.size && value.length) throw new Error('Unsupported schedule response')
  return [...shows.values()].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs).slice(0, 12)
}

export function radioShowScheduledAt(show: RadioScheduledShow, now: number): boolean {
  return show.startMs <= now && now < show.endMs
}

export function formatRadioScheduleTime(instant: number, timeZone?: string, locale?: string): string {
  const options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone }
  try {
    return new Intl.DateTimeFormat(locale, { ...options, timeZoneName: 'shortOffset' }).format(instant)
  } catch {
    return new Intl.DateTimeFormat(locale, { ...options, timeZoneName: 'short' }).format(instant)
  }
}

export async function loadRadioSchedule(endpoint: string): Promise<RadioScheduledShow[]> {
  const address = radioScheduleEndpoint(endpoint)
  if (!address) throw new Error('Invalid schedule address')
  // Already-supported guarded JSON document GET; never an authenticated request or browser fetch.
  const raw = await fetchFeedXml(address, 'application/json')
  if (raw === null) throw new Error('Schedule unavailable')
  return parseRadioSchedule(raw)
}
