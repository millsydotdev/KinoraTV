import { catchupRef, m3uCatchupRef } from '../data/refs'
import type { Channel, Programme } from '../data/types'

export interface CatchupProgrammeItem {
  ref: string
  channelId: string
  channelName: string
  channelLogo: string | null
  programmeId: string
  title: string
  description?: string
  category?: string
  start: number
  stop: number
  durationMins: number
  dayOffset: number // 0 for today, -1 for yesterday, -2 for 2 days ago, etc.
  availability: 'available' | 'unknown'
}

export interface CatchupDayBucket {
  dayOffset: number
  label: string
  dateString: string
  startOfDay: number
  endOfDay: number
}

function hasValidProgrammeRange(programme: Programme): boolean {
  return Number.isFinite(programme.start) && Number.isFinite(programme.stop) && programme.stop > programme.start
}

/**
 * Checks whether a given channel supports live catch-up / timeshift replay.
 */
export function isCatchupSupportedChannel(channel: Channel | null | undefined): boolean {
  if (!channel) return false
  const hasArchive = channel.tvArchive === 1 || (typeof channel.tvArchive === 'number' && channel.tvArchive > 0)
  if (!hasArchive) return false

  // Must have an Xtream stream ID or valid M3U catch-up format
  const hasXtream = Boolean(channel.xtreamStreamId && (channel.catchupSourceId ?? channel.sourceId))
  const catchupType = channel.catchupType?.trim().toLowerCase()
  const hasM3u = Boolean(channel.streamUrl && catchupType !== 'none' && (catchupType || channel.catchupSource))
  return hasXtream || hasM3u
}

/**
 * Checks whether a specific broadcast programme is currently playable via catch-up.
 */
export function isProgrammeCatchupAvailable(
  channel: Channel | null | undefined,
  programme: Programme | null | undefined,
  now: number = Date.now(),
): boolean {
  return getProgrammeCatchupAvailability(channel, programme, now) === 'available'
}
export function getProgrammeCatchupAvailability(
  channel: Channel | null | undefined,
  programme: Programme | null | undefined,
  now: number = Date.now(),
): 'available' | 'unknown' | 'unavailable' {
  if (!channel || !programme) return 'unavailable'
  if (!hasValidProgrammeRange(programme)) return 'unavailable'
  // A broadcast is replayable only after its scheduled end time.
  if (programme.stop > now) return 'unavailable'
  return getProgrammeArchiveWindowAvailability(channel, programme, now)
}

export function getProgrammeStartOverAvailability(
  channel: Channel | null | undefined,
  programme: Programme | null | undefined,
  now: number = Date.now(),
): 'available' | 'unknown' | 'unavailable' {
  if (!programme || !hasValidProgrammeRange(programme) || programme.start > now || programme.stop <= now) return 'unavailable'
  return getProgrammeArchiveWindowAvailability(channel, programme, now)
}

function getProgrammeArchiveWindowAvailability(
  channel: Channel | null | undefined,
  programme: Programme,
  now: number,
): 'available' | 'unknown' | 'unavailable' {
  if (!channel || !isCatchupSupportedChannel(channel)) return 'unavailable'

  const archiveDays = channel.tvArchiveDuration
  if (!Number.isFinite(archiveDays) || !archiveDays || archiveDays < 0) return 'unknown'
  return (now - programme.start) <= archiveDays * 24 * 60 * 60 * 1000 ? 'available' : 'unavailable'
}

/**
 * Creates the playback reference for a catch-up broadcast.
 */
export function getCatchupWatchRef(
  channel: Channel,
  programme: Programme,
): string | null {
  if (!hasValidProgrammeRange(programme) || !isCatchupSupportedChannel(channel)) return null

  const startSec = Math.floor(programme.start / 1000)
  const stopSec = Math.floor(programme.stop / 1000)
  const durationMins = Math.max(1, Math.round((programme.stop - programme.start) / 60000))

  const xtreamSourceId = channel.catchupSourceId ?? channel.sourceId
  if (channel.xtreamStreamId && xtreamSourceId) {
    return catchupRef(xtreamSourceId, channel.xtreamStreamId, startSec, durationMins,channel.catchupPublication??channel.xtreamPlaybackPublication)
  }

  if (channel.streamUrl && (channel.catchupType || channel.catchupSource)) {
    return m3uCatchupRef(channel.id, startSec, durationMins, stopSec)
  }

  return null
}

/**
 * Computes the relative day buckets (from 0 = Today down to -7 = 7 days ago).
 */
export function getCatchupDayBuckets(
  maxDays = 7,
  now: number = Date.now(),
): CatchupDayBucket[] {
  const buckets: CatchupDayBucket[] = []
  const today = new Date(now)

  for (let offset = 0; offset >= -maxDays; offset--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset)
    const start = d.getTime()
    const end = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() - 1

    let label = `${Math.abs(offset)} days ago`
    if (offset === 0) label = 'Today'
    else if (offset === -1) label = 'Yesterday'

    const dateString = d.toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    })

    buckets.push({
      dayOffset: offset,
      label,
      dateString,
      startOfDay: start,
      endOfDay: end,
    })
  }

  return buckets
}

/**
 * Collects and normalizes catch-up eligible programmes across channels.
 */
export function collectCatchupProgrammes(
  channels: Channel[],
  schedulesByChannel: Record<string, Programme[]>,
  options: {
    dayOffset?: number
    channelId?: string
    searchQuery?: string
    category?: string
    now?: number
  } = {},
): CatchupProgrammeItem[] {
  const now = options.now ?? Date.now()
  const dayBuckets = getCatchupDayBuckets(7, now)
  const targetBucket = options.dayOffset !== undefined
    ? dayBuckets.find((b) => b.dayOffset === options.dayOffset)
    : undefined

  const results: CatchupProgrammeItem[] = []
  const query = options.searchQuery?.trim().toLowerCase()

  for (const channel of channels) {
    if (!isCatchupSupportedChannel(channel)) continue
    if (options.channelId && channel.id !== options.channelId) continue
    if (options.category && options.category !== 'All' && !channel.categories?.includes(options.category)) {
      continue
    }

    const programmes = schedulesByChannel[channel.id] || []
    for (const prog of programmes) {
      if (prog.stop > now) continue
      const availability = getProgrammeCatchupAvailability(channel, prog, now)
      if (availability === 'unavailable') continue

      if (targetBucket) {
        if (prog.start < targetBucket.startOfDay || prog.start > targetBucket.endOfDay) {
          continue
        }
      }

      if (query) {
        const matchesTitle = prog.title.toLowerCase().includes(query)
        const matchesDesc = prog.desc?.toLowerCase().includes(query)
        const matchesChannel = channel.name.toLowerCase().includes(query)
        if (!matchesTitle && !matchesDesc && !matchesChannel) continue
      }

      const watchRef = getCatchupWatchRef(channel, prog)
      if (!watchRef) continue

      // Calculate which day offset bucket this belongs to
      let assignedOffset = 0
      for (const bucket of dayBuckets) {
        if (prog.start >= bucket.startOfDay && prog.start <= bucket.endOfDay) {
          assignedOffset = bucket.dayOffset
          break
        }
      }

      const durationMins = Math.max(1, Math.round((prog.stop - prog.start) / 60000))

      results.push({
        ref: watchRef,
        channelId: channel.id,
        channelName: channel.name,
        channelLogo: channel.logoUrl || null,
        programmeId: prog.id,
        title: prog.title,
        description: prog.desc,
        category: prog.category,
        start: prog.start,
        stop: prog.stop,
        durationMins,
        dayOffset: assignedOffset,
        availability,
      })
    }
  }

  // Sort descending by broadcast start time (most recent first)
  results.sort((a, b) => b.start - a.start)
  return results
}
