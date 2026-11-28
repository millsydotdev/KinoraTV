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
  userId?: string
  username?: string
  clientIdentifier?: string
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
  rating?: string | null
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
}

export interface MediaServerConnectionTest {
  success: boolean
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
