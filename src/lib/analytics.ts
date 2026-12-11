/**
 * Viewing Habits and Analytics Engine for Kinora.
 * Summarizes saved viewing activity and resume positions. Library records are not
 * playback sessions and cannot establish elapsed watch time or network usage.
 * Strictly adheres to project typography standards: zero em-dashes across all code and comments.
 */

import type { Library, Ref } from '../data/types'
import { movieById, seriesById } from '../data/catalog'

export interface DailyWatchMetric {
  date: string // YYYY-MM-DD
  dayLabel: string // Mon, Tue, etc.
  records: number
}

export interface GenreDistribution {
  genre: string
  count: number
  percentage: number
}

export type MediaFormatCategory = 'Live TV' | 'Movies' | 'Series' | 'Local Media' | 'Audio & Radio' | 'Other'

export interface FormatDistribution {
  format: MediaFormatCategory
  count: number
  percentage: number
}

export interface TopWatchedItem {
  ref: Ref
  title: string
  format: MediaFormatCategory
  lastActiveAt: number
}

export interface ViewingAnalyticsReport {
  savedResumeSeconds: number
  savedResumeFormatted: string
  last7DaysDaily: DailyWatchMetric[]
  averageDailyRecordsLast7Days: number
  peakActivityHourFormatted: string | null
  activeStreakDays: number
  formatBreakdown: FormatDistribution[]
  topGenres: GenreDistribution[]
  topItems: TopWatchedItem[]
  completedCount: number
  inProgressCount: number
}

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export interface ResolvedRefMetadata {
  title: string
  genres?: string[]
  format?: MediaFormatCategory
}

export type RefMetadataResolver = (ref: Ref) => ResolvedRefMetadata | undefined

export function detectFormatCategory(ref: Ref): MediaFormatCategory {
  if (ref.startsWith('channel:')) return 'Live TV'
  if (ref.startsWith('local:') || ref.startsWith('local-movie:') || ref.startsWith('local-series:') || ref.startsWith('local-episode:')) return 'Local Media'
  if (ref.startsWith('movie:')) return 'Movies'
  if (ref.startsWith('series:') || ref.startsWith('episode:')) return 'Series'
  if (ref.startsWith('res-rad-') || ref.startsWith('audio:')) return 'Audio & Radio'
  return 'Other'
}

export function resolveRefTitle(ref: Ref, resolver?: RefMetadataResolver): string {
  const custom = resolver?.(ref)
  if (custom?.title) return custom.title

  const parts = ref.split(':')
  const kind = parts[0]
  const id = parts.slice(1).join(':')

  if (kind === 'movie') {
    const m = movieById(id)
    if (m) return m.title
  } else if (kind === 'series') {
    const s = seriesById(id)
    if (s) return s.title
  } else if (kind === 'episode') {
    const [seriesId, epId] = id.split('/')
    const s = seriesById(seriesId || '')
    if (s) {
      const ep = s.seasons.flat().find((e) => e.id === epId)
      if (ep) return `${s.title}: ${ep.title}`
      return s.title
    }
  } else if (kind === 'channel') {
    return 'Unavailable channel'
  }
  return 'Unavailable title'
}

export function resolveRefGenres(ref: Ref, resolver?: RefMetadataResolver): string[] {
  const custom = resolver?.(ref)
  if (custom?.genres && custom.genres.length > 0) return custom.genres

  const parts = ref.split(':')
  const kind = parts[0]
  const id = parts.slice(1).join(':')

  if (kind === 'movie') {
    const m = movieById(id)
    if (m && m.genres) return m.genres
  } else if (kind === 'series' || kind === 'episode') {
    const seriesId = kind === 'episode' ? id.split('/')[0] : id
    const s = seriesById(seriesId || '')
    if (s && s.genres) return s.genres
  } else if (kind === 'channel') {
    return ['Live TV']
  }
  return []
}

const localDayKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

const dayAtOffset = (now: Date, offset: number) =>
  new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset, 12)

function formatResumeTime(seconds: number): string {
  if (seconds === 0) return 'None'
  if (seconds < 60) return '<1m'
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`
}

/** A recorded activity is one title per local calendar day, not a playback session. */
export function calculateViewingAnalytics(
  library: Library,
  customNow = Date.now(),
  resolver?: RefMetadataResolver,
): ViewingAnalyticsReport {
  const watched = new Set(library.watched)
  const activityByDay = new Map<string, Map<Ref, number>>()
  const latestByRef = new Map<Ref, number>()
  const now = new Date(customNow)
  let savedResumeSeconds = 0
  let inProgressCount = 0

  const recordActivity = (ref: Ref, at: number) => {
    if (!ref || !Number.isFinite(at) || at <= 0 || at > customNow) return
    const day = localDayKey(new Date(at))
    const records = activityByDay.get(day) ?? new Map<Ref, number>()
    records.set(ref, Math.max(records.get(ref) ?? 0, at))
    activityByDay.set(day, records)
    latestByRef.set(ref, Math.max(latestByRef.get(ref) ?? 0, at))
  }

  for (const item of library.history) recordActivity(item.ref, item.at)
  for (const [ref, progress] of Object.entries(library.progress)) {
    if (!Number.isFinite(progress?.pos) || progress.pos <= 0) continue
    recordActivity(ref, progress.at)
    if (watched.has(ref)) continue
    const position = Number.isFinite(progress.dur) && progress.dur > 0 ? Math.min(progress.pos, progress.dur) : progress.pos
    inProgressCount++
    savedResumeSeconds += position
  }

  const latestItems = [...latestByRef].sort((left, right) => right[1] - left[1])
  const formats = new Map<MediaFormatCategory, number>()
  const genres = new Map<string, number>()
  for (const [ref] of latestItems) {
    const format = resolver?.(ref)?.format ?? detectFormatCategory(ref)
    formats.set(format, (formats.get(format) ?? 0) + 1)
    for (const genre of new Set(resolveRefGenres(ref, resolver))) {
      genres.set(genre, (genres.get(genre) ?? 0) + 1)
    }
  }

  const formatBreakdown = [...formats]
    .sort((a, b) => b[1] - a[1])
    .map(([format, count]) => ({ format, count, percentage: Math.round(count / latestItems.length * 100) }))
  const genreTotal = [...genres.values()].reduce((sum, count) => sum + count, 0)
  const topGenres = [...genres]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([genre, count]) => ({ genre, count, percentage: Math.round(count / genreTotal * 100) }))
  const topItems = latestItems.slice(0, 5).map(([ref, lastActiveAt]) => ({
    ref,
    title: resolveRefTitle(ref, resolver),
    format: resolver?.(ref)?.format ?? detectFormatCategory(ref),
    lastActiveAt,
  }))

  const last7DaysDaily = Array.from({ length: 7 }, (_, index) => {
    const day = dayAtOffset(now, 6 - index)
    const date = localDayKey(day)
    return { date, dayLabel: DAY_LABELS[day.getDay()] ?? 'Day', records: activityByDay.get(date)?.size ?? 0 }
  })
  const weekRecords = last7DaysDaily.reduce((sum, day) => sum + day.records, 0)
  const averageDailyRecordsLast7Days = Math.round(weekRecords / 7 * 10) / 10

  const hourCounts = new Array<number>(24).fill(0)
  for (const records of activityByDay.values()) {
    for (const at of records.values()) {
      const hour = new Date(at).getHours()
      hourCounts[hour] = (hourCounts[hour] ?? 0) + 1
    }
  }
  const maxCount = Math.max(...hourCounts)
  const peakHour = hourCounts.indexOf(maxCount)
  const hourLabel = (hour: number) => `${String(hour % 24).padStart(2, '0')}:00`
  const peakActivityHourFormatted = maxCount > 0 ? `${hourLabel(peakHour)} - ${hourLabel(peakHour + 1)}` : null

  let activeStreakDays = 0
  for (let offset = 0; offset < 30; offset++) {
    if (activityByDay.has(localDayKey(dayAtOffset(now, offset)))) activeStreakDays++
    else if (offset > 0) break // An existing streak may continue later today.
  }

  return {
    savedResumeSeconds,
    savedResumeFormatted: formatResumeTime(savedResumeSeconds),
    last7DaysDaily,
    averageDailyRecordsLast7Days,
    peakActivityHourFormatted,
    activeStreakDays,
    formatBreakdown,
    topGenres,
    topItems,
    completedCount: watched.size,
    inProgressCount,
  }
}
