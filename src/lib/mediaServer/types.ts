/**
 * Media Server Integration Types for Kinora.
 *
 * Supports Jellyfin, Emby, and Plex media servers:
 * - Connection configurations, authentication tokens, and transcode preferences
 * - Library discovery (Movies, Series, Music, etc.)
 * - Media items (Movies, Shows, Seasons, Episodes) with real stream metadata
 * - Direct Play and server-side HLS transcoding session control
 * - Watch progress and completion synchronization
 *
 * Strictly adheres to the zero em-dash typography standard.
 */

export type MediaServerType = 'jellyfin' | 'emby' | 'plex'

export type TranscodeQualityPreset = 'original' | '1080p' | '720p' | '480p'

export interface MediaServerConfig {
  id: string
  serverType: MediaServerType
  name: string
  url: string
  authToken: string
  /** Opaque local catalogue ownership generation; never a token or token digest. */
  catalogueGeneration?: string
  /** A restored address must not use any inherited credential or cached media. */
  requiresReauthentication?: boolean
  /** The previous connection stored credentials only in its running session. */
  sessionOnlyConnection?: boolean
  userId?: string
  username?: string
  clientIdentifier?: string
  /** Time of the last successful video library sync, not merely connection or discovery. */
  lastConnected?: string
  libraries?: MediaServerLibrary[]
  /** Preferred playback/transcode bitrate profile for this server. */
  transcodeQuality?: TranscodeQualityPreset
}

export interface MediaServerLibrary {
  id: string
  name: string
  kind: 'movies' | 'series' | 'music' | 'other'
  itemCount?: number
  enabled?: boolean
}

export type MediaServerSyncSkipReason = 'no-libraries' | 'unsupported' | 'disabled' | 'source-changed'

export type MediaServerSyncResult = {
  unsupportedLibraryCount: number
  disabledVideoLibraryCount: number
} & (
  | { status: 'synced'; items: MediaServerItem[]; syncedLibraryCount: number }
  | { status: 'skipped'; reason: MediaServerSyncSkipReason }
)

export interface MediaServerChapter {
  title?: string
  startSec: number
  endSec?: number
}

export interface MediaServerSourceClassification {
  value: string
  sourceField: 'OfficialRating' | 'contentRating'
}
export function readSourceClassification(raw: unknown, sourceField: MediaServerSourceClassification['sourceField']): MediaServerSourceClassification | null {
  if (typeof raw !== 'string') return null
  const value = raw.trim()
  return /^[A-Za-z0-9][A-Za-z0-9 ._:+()/-]{0,63}$/.test(value) && !value.includes('://')
    ? { value, sourceField } : null
}

/**
 * Jellyfin/Emby report owned Primary and Backdrop image revisions in their item DTO.
 * Explicit empty tags mean that role is absent. An older server omitting the field
 * entirely may still answer its stable image endpoint; decoding remains authoritative.
 */
export function ticksServerArtworkUrl(
  baseUrl: string,
  itemId: string,
  row: Record<string, unknown>,
  role: 'primary' | 'backdrop',
): string | null {
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(itemId)) return null
  const validTag = (value: unknown): value is string =>
    typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value)
  let tag: string | undefined
  let backdropIndex = 0
  if (role === 'primary' && Object.hasOwn(row, 'ImageTags')) {
    const tags = row.ImageTags
    if (!tags || typeof tags !== 'object' || Array.isArray(tags)) return null
    const primary = (tags as Record<string, unknown>).Primary
    if (!validTag(primary)) return null
    tag = primary
  } else if (role === 'backdrop' && Object.hasOwn(row, 'BackdropImageTags')) {
    const tags = row.BackdropImageTags
    if (!Array.isArray(tags)) return null
    // The index belongs to the provider's ordered backdrop list, not its filtered copy.
    backdropIndex = tags.slice(0, 64).findIndex(validTag)
    if (backdropIndex < 0) return null
    tag = tags[backdropIndex]
  }
  const suffix = role === 'primary' ? 'Primary' : `Backdrop/${backdropIndex}`
  const query = new URLSearchParams({ quality: '90' })
  if (tag) query.set('tag', tag)
  return `${baseUrl}/Items/${encodeURIComponent(itemId)}/Images/${suffix}?${query}`
}

export interface MediaServerItem {
  id: string
  serverId: string
  serverType: MediaServerType
  libraryId: string
  kind: 'movie' | 'series' | 'season' | 'episode'
  title: string
  year?: number | null
  overview?: string
  posterUrl?: string | null
  backdropUrl?: string | null
  /** Last provider item DTO indication; not live entitlement or a download URL. */
  downloadPermission?: 'allowed' | 'denied'
  /** Community vote score, never an age/content classification. */
  rating?: string | null
  sourceClassification?: MediaServerSourceClassification | null
  durationMs?: number | null
  streamUrl: string
  seriesId?: string
  seasonNumber?: number | null
  episodeNumber?: number | null
  playbackPositionTicks?: number
  isPlayed?: boolean
  /** Detected source video/audio specifications for real quality badges. */
  width?: number | null
  height?: number | null
  videoCodec?: string | null
  audioCodec?: string | null
  videoRange?: string | null
  container?: string | null
  chapters?: MediaServerChapter[]
}

/** Normalize explicitly supported top-level video records without guessing an item type or ID. */
export function readVideoCatalogueRecords(
  rows: unknown,
  adapter: 'Jellyfin' | 'Emby' | 'Plex',
): Array<{ record: Record<string, unknown>; id: string; isSeries: boolean }> {
  const invalid = () => new Error(adapter + ' returned an invalid library catalogue.')
  if (!Array.isArray(rows)) throw invalid()
  const plex = adapter === 'Plex'
  return rows.flatMap((row: unknown) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw invalid()
    const record = row as Record<string, unknown>
    const type = record[plex ? 'type' : 'Type']
    if (typeof type !== 'string' || !type.trim()) throw invalid()
    const isSeries = type === (plex ? 'show' : 'Series')
    if (!isSeries && type !== (plex ? 'movie' : 'Movie')) return []
    const rawId = record[plex ? 'ratingKey' : 'Id']
    if (typeof rawId === 'string' && rawId.trim()) return [{ record, id: rawId, isSeries }]
    if (plex && typeof rawId === 'number' && Number.isSafeInteger(rawId) && rawId >= 0) {
      return [{ record, id: String(rawId), isSeries }]
    }
    // An unidentifiable video row is a malformed refresh, not a clean empty result.
    throw invalid()
  })
}

export interface MediaServerSeason {
  id: string
  seriesId: string
  seasonNumber: number
  name: string
  overview?: string
  posterUrl?: string | null
  episodesCount?: number
}

export interface MediaServerEpisode {
  id: string
  seriesId: string
  seasonId: string
  seasonNumber: number
  episodeNumber: number
  name: string
  overview?: string
  stillUrl?: string | null
  durationMs?: number | null
  streamUrl: string
  isPlayed?: boolean
  playbackPositionTicks?: number
  width?: number | null
  height?: number | null
  videoCodec?: string | null
  audioCodec?: string | null
  videoRange?: string | null
  container?: string | null
  chapters?: MediaServerChapter[]
}

export interface MediaServerConnectionTest {
  success: boolean
  /** Fresh credentials were accepted by an authenticated catalogue endpoint. */
  authenticated?: boolean
  serverName: string
  version: string
  userId?: string
  userName?: string
  /** Returned when authenticating with username/password so the caller can persist it. */
  accessToken?: string
  message?: string
}

export interface PlaybackSessionOptions {
  /** Max video bitrate in bits per second (e.g. 12_000_000 for 12 Mbps). */
  maxBitrate?: number
  /** Force HLS transcoding instead of direct file download. */
  preferHlsTranscode?: boolean
  audioStreamIndex?: number
  subtitleStreamIndex?: number
  startPositionMs?: number
}

export interface MediaServerPlaybackSession {
  serverId: string
  serverType: MediaServerType
  itemId: string
  playSessionId: string
  mediaSourceId?: string
  streamUrl: string
  playMethod: 'direct' | 'transcode'
  audioStreamIndex?: number
  subtitleStreamIndex?: number
  maxBitrate?: number
}

export interface PlaybackProgressUpdate {
  itemId: string
  positionMs: number
  durationMs: number
  isPaused: boolean
  isCompleted?: boolean
  playSessionId?: string
  mediaSourceId?: string
}

export function transcodePresetToBitrate(preset?: TranscodeQualityPreset): number | undefined {
  switch (preset) {
    case '1080p':
      return 12_000_000
    case '720p':
      return 4_000_000
    case '480p':
      return 1_500_000
    case 'original':
    default:
      return undefined
  }
}

/** Extracts chapters from Jellyfin/Emby `Chapters` arrays (`StartPositionTicks` in 100ns units). */
export function extractTicksChapters(item: Record<string, unknown>): MediaServerChapter[] | undefined {
  const raw = item.Chapters
  if (!Array.isArray(raw) || raw.length === 0) return undefined
  const parsed: MediaServerChapter[] = []
  for (const ch of raw) {
    if (!ch || typeof ch !== 'object') continue
    const rec = ch as Record<string, unknown>
    if (typeof rec.StartPositionTicks !== 'number' || !Number.isFinite(rec.StartPositionTicks) || rec.StartPositionTicks < 0) {
      continue
    }
    const startSec = rec.StartPositionTicks / 10_000_000
    const title = typeof rec.Name === 'string' && rec.Name.trim() ? rec.Name.trim() : undefined
    parsed.push({ title, startSec })
  }
  if (parsed.length === 0) return undefined
  parsed.sort((a, b) => a.startSec - b.startSec)
  return parsed
}

/** Extracts chapters and skip markers (`intro`, `recap`, `credits`) from Plex metadata objects. */
export function extractPlexChaptersAndMarkers(item: Record<string, unknown>): MediaServerChapter[] | undefined {
  const merged: MediaServerChapter[] = []
  if (Array.isArray(item.Chapter)) {
    for (const ch of item.Chapter) {
      if (!ch || typeof ch !== 'object') continue
      const rec = ch as Record<string, unknown>
      if (typeof rec.startTimeOffset !== 'number' || !Number.isFinite(rec.startTimeOffset) || rec.startTimeOffset < 0) {
        continue
      }
      const startSec = rec.startTimeOffset / 1000
      const endSec =
        typeof rec.endTimeOffset === 'number' && Number.isFinite(rec.endTimeOffset) && rec.endTimeOffset > rec.startTimeOffset
          ? rec.endTimeOffset / 1000
          : undefined
      const title = typeof rec.tag === 'string' && rec.tag.trim() ? rec.tag.trim() : undefined
      merged.push({ title, startSec, endSec })
    }
  }
  if (Array.isArray(item.Marker)) {
    for (const mk of item.Marker) {
      if (!mk || typeof mk !== 'object') continue
      const rec = mk as Record<string, unknown>
      if (typeof rec.startTimeOffset !== 'number' || !Number.isFinite(rec.startTimeOffset) || rec.startTimeOffset < 0) {
        continue
      }
      const markerType = typeof rec.type === 'string' ? rec.type.trim().toLowerCase() : ''
      const startSec = rec.startTimeOffset / 1000
      const endSec =
        typeof rec.endTimeOffset === 'number' && Number.isFinite(rec.endTimeOffset) && rec.endTimeOffset > rec.startTimeOffset
          ? rec.endTimeOffset / 1000
          : undefined
      const title =
        markerType === 'intro'
          ? 'Intro'
          : markerType === 'credits'
            ? 'Credits'
            : markerType === 'recap'
              ? 'Recap'
              : markerType || undefined
      merged.push({ title, startSec, endSec })
    }
  }
  if (merged.length === 0) return undefined
  merged.sort((a, b) => a.startSec - b.startSec)
  return merged
}
