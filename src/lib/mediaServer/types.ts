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

import type { MediaServerPlaybackSourceEvidence } from './playbackSourceEvidence'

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

/** Non-credential snapshot of the exact source and library scope an action targets. */
export type MediaServerSyncOwner = Readonly<{
  id: string
  occurrence: symbol
  serverType: MediaServerType
  url: string
  userId: string | undefined
  clientIdentifier: string | undefined
  catalogueGeneration: string | undefined
  requiresReauthentication: boolean
  sessionOnlyConnection: boolean
  libraryScope: string
}>

export function makeMediaServerSyncOwner(config: MediaServerConfig, occurrence: symbol): MediaServerSyncOwner {
  const libraries = config.libraries
  const libraryScope = libraries === undefined ? 'undiscovered'
    : !Array.isArray(libraries) ? 'invalid'
      : JSON.stringify(libraries.map(library => library && [library.id, library.kind, library.enabled !== false]))
  return Object.freeze({
    id: config.id, occurrence, serverType: config.serverType, url: config.url, userId: config.userId,
    clientIdentifier: config.clientIdentifier, catalogueGeneration: config.catalogueGeneration,
    requiresReauthentication: Boolean(config.requiresReauthentication),
    sessionOnlyConnection: Boolean(config.sessionOnlyConnection), libraryScope,
  })
}

export function sameMediaServerSyncOwner(a: MediaServerSyncOwner, b: MediaServerSyncOwner): boolean {
  return a.id === b.id && a.occurrence === b.occurrence && a.serverType === b.serverType && a.url === b.url && a.userId === b.userId &&
    a.clientIdentifier === b.clientIdentifier && a.catalogueGeneration === b.catalogueGeneration &&
    a.requiresReauthentication === b.requiresReauthentication && a.sessionOnlyConnection === b.sessionOnlyConnection &&
    a.libraryScope === b.libraryScope
}

export type MediaServerSyncSkipReason = 'no-libraries' | 'unsupported' | 'disabled' | 'source-changed'

export type MediaServerSyncResult = {
  unsupportedLibraryCount: number
  disabledVideoLibraryCount: number
} & (
  | { status: 'synced'; items: MediaServerItem[]; syncedLibraryCount: number }
  | { status: 'skipped'; reason: MediaServerSyncSkipReason }
)

/** A committed partial catalogue refresh with manager-owned, bounded recovery details. */
export class MediaServerPartialSyncError extends Error {
  constructor(
    readonly failedLibraryCount: number,
    readonly totalLibraryCount: number,
    readonly recovery: 'signin' | 'permissions' | 'retry',
  ) {
    const next = recovery === 'signin' ? ' Sign in again on your media server.'
      : recovery === 'permissions' ? ' Check permissions on your media server.' : ''
    super(`Could not sync ${failedLibraryCount} of ${totalLibraryCount} media libraries. Previous items for those libraries were kept.${next}`)
    this.name = 'MediaServerPartialSyncError'
  }
}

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

// Read only explicit provider genre fields.
export function readVideoGenres(raw: unknown, provider: MediaServerType): string[] {
  if (!Array.isArray(raw)) return []
  const genres: string[] = []
  for (const entry of raw.slice(0, 64)) {
    const value = provider === 'plex' ? entry && typeof entry === 'object' ? entry.tag : undefined : entry
    if (typeof value !== 'string') continue
    const text = value.trim()
    if (text && text.length <= 128 && !/[\u0000-\u001f\u007f]/.test(text) && !genres.includes(text)) genres.push(text)
  }
  return genres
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
  genres?: string[]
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
  sourceEvidence?: MediaServerPlaybackSourceEvidence
  streamUrl: string
  playMethod: 'direct' | 'transcode'
  audioStreamIndex?: number
  subtitleStreamIndex?: number
  maxBitrate?: number
}

/** An absent/invalid measurement is unknown, never a fabricated zero. */
export function admitPlaybackStopPosition(positionMs: number | null | undefined): number | null {
  if (typeof positionMs !== 'number' || !Number.isFinite(positionMs) || positionMs < 0) return null
  const ticks = Math.round(positionMs * 10000)
  return Number.isSafeInteger(ticks) && ticks >= 0 ? positionMs : null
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


// Cached/source artwork is an unauthenticated reference, not proof of DNS
// reachability. External literal IP/local names and unqualified query keys
// are refused. The actual artwork fetch path must still enforce its policy.
const mediaAuthQuery = /^(api_?key|token|access_token|x-plex-token|x-emby-token|x-mediabrowser-token|authorization|auth|key|signature|sig|expires|credential|x-amz-.+)$/i
const publicArtworkQuery = /^(w|h|width|height|quality|format|fit|crop|auto|v|version|tag|size|dpr|rev)$/i
function validMediaUrlText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value &&
    !/[\\\u0000-\u001f\u007f]/u.test(value)
}
function tokenAbsent(value: string, token: string): boolean {
  if (!token) return true
  let current = value
  // Do not infer safety from a singly encoded credential.
  for (let round = 0; round < 3; round++) {
    if (current.includes(token)) return false
    let decoded: string
    try { decoded = decodeURIComponent(current) } catch { return false }
    if (decoded === current) return true
    current = decoded
  }
  return false
}

// Cold migration changes only credential-bearing legacy URL fields. An
// unqualified but credential-free historical URL can stay stored; it still
// may not be projected as a current transport or external-art receipt.
export function hasMediaServerCredentialMaterial(raw: unknown, token: string | undefined): boolean {
  if (typeof raw !== 'string' || !raw) return false
  try {
    const address=new URL(raw)
    return Boolean(address.username || address.password || address.hash ||
      [...address.searchParams.keys()].some(key=>mediaAuthQuery.test(key)) ||
      (token && !tokenAbsent(address.pathname+address.search,token)))
  } catch { return Boolean(token && !tokenAbsent(raw,token)) }
}

function rawPathOfAbsoluteUrl(raw: string): string | null {
  const match = raw.match(/^https?:\/\/[^/?#]+(\/[^?#]*)?/i)
  return match ? match[1] || '/' : null
}

function hasAmbiguousPath(rawPath: string): boolean {
  let path = rawPath
  // Validate before URL normalization; proxies can decode multiple times.
  for (let round = 0; round < 8; round++) {
    if (/[\\\u0000-\u001f\u007f]/u.test(path) || /%(?:25)*(?:2f|5c)/i.test(path)) return true
    if (path.split('/').some(segment => segment === '.' || segment === '..')) return true
    let decoded: string
    try { decoded = decodeURIComponent(path) } catch { return true }
    if (decoded === path) return false
    path = decoded
  }
  return true
}

function staysUnderOwnerPath(address: URL, owner: URL): boolean {
  const base = owner.pathname.replace(/\/+$/, '') || '/'
  return base === '/'
    ? address.pathname.startsWith('/')
    : address.pathname === base || address.pathname.startsWith(`${base}/`)
}

export function qualifiedMediaServerUrl(
  raw: unknown, ownerUrl: string, role: 'stream' | 'artwork',
  token: string | undefined, provider: MediaServerType, attachToken = false,
): string | null {
  if (!validMediaUrlText(raw) || !validMediaUrlText(ownerUrl)) return null
  try {
    const address = new URL(raw), owner = new URL(ownerUrl)
    if (![address,owner].every(url => ['http:','https:'].includes(url.protocol) && !url.username && !url.password)) return null
    if (address.origin !== owner.origin) {
      if (role !== 'artwork' || token === undefined || address.hash || address.port || address.hostname === owner.hostname) return null
      const host = address.hostname.toLowerCase()
      // A provider may explicitly reference public artwork, but not use this
      // exception for arbitrary private/local literals or signed requests.
      if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/i.test(host) ||
          /(?:^|\.)(localhost|local|lan|internal|home|onion)$/i.test(host)) return null
      for (const [key,value] of address.searchParams) {
        if (mediaAuthQuery.test(key) || !publicArtworkQuery.test(key) ||
            !/^[A-Za-z0-9._,-]{0,128}$/.test(value)) return null
      }
      return tokenAbsent(address.href,token) ? address.href : null
    }
    const rawPath = rawPathOfAbsoluteUrl(raw), ownerPath = rawPathOfAbsoluteUrl(ownerUrl)
    if (!rawPath || !ownerPath || hasAmbiguousPath(rawPath) || hasAmbiguousPath(ownerPath) || !staysUnderOwnerPath(address, owner)) return null
    for (const key of [...address.searchParams.keys()]) if (mediaAuthQuery.test(key)) address.searchParams.delete(key)
    address.hash = ''
    if (token && !tokenAbsent(address.pathname + address.search,token)) return null
    if (attachToken && token) address.searchParams.set(provider === 'plex' ? 'X-Plex-Token' : 'api_key',token)
    return address.href
  } catch { return null }
}

/** Plex root-relative references are relative to the configured proxy base. */
export function qualifiedPlexMediaUrl(raw: unknown, ownerUrl: string, role: 'stream'|'artwork', token: string): string | null {
  if (!validMediaUrlText(raw) || !validMediaUrlText(ownerUrl)) return null
  try {
    const rawOwnerPath = rawPathOfAbsoluteUrl(ownerUrl)
    const rawPath = /^https?:\/\//i.test(raw) ? rawPathOfAbsoluteUrl(raw) : raw.split(/[?#]/,1)[0]
    if (!rawOwnerPath || !rawPath || hasAmbiguousPath(rawOwnerPath) || hasAmbiguousPath(rawPath)) return null
    const owner = new URL(ownerUrl)
    if (!['http:','https:'].includes(owner.protocol) || owner.username || owner.password || owner.search || owner.hash) return null
    let address: URL
    if (/^https?:\/\//i.test(raw)) address = new URL(raw)
    else {
      if (raw.startsWith('//') || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(raw) || raw.startsWith('?') || raw.startsWith('#')) return null
      const prefix = owner.pathname.replace(/\/+$/, '') + '/'
      const originBase = new URL(prefix,owner.origin)
      address = new URL(raw.replace(/^\//,''), originBase)
      if (address.origin !== owner.origin || !address.pathname.startsWith(prefix)) return null
    }
    return qualifiedMediaServerUrl(address.href,owner.href,role,token,'plex',true)
  } catch { return null }
}
