/**
 * Plex Media Server Client Adapter for Kinora.
 *
 * Implements native communication with Plex Media Server:
 * - Server identification and identity probing (/identity)
 * - X-Plex-Token header and query parameter authentication
 * - Library section discovery (/library/sections)
 * - Movie and TV show metadata retrieval (/library/sections/{id}/all)
 * - Season and episode hierarchies (/library/metadata/{id}/children)
 * - Direct part streaming and timeline watch progress synchronisation
 *
 * Strictly adheres to the zero em-dash typography standard.
 */

import { APP_VERSION } from '../native'
import { musicCatalogueId, readMusicLibraryPages, type MediaServerMusicTrack } from './musicCatalogue'
import { mediaServerFetch, readPlexVideoLibraryPages, requireMediaServerCatalogueAccess } from './transport'
import {
  extractPlexChaptersAndMarkers,
  readSourceClassification,
  type MediaServerConnectionTest,
  type MediaServerLibrary,
  type MediaServerItem,
  type MediaServerSeason,
  type MediaServerEpisode,
  type MediaServerPlaybackSession,
  type PlaybackProgressUpdate,
  type PlaybackSessionOptions,
} from './types'

export class PlexAdapter {
  private baseUrl: string
  private token: string
  private clientIdentifier = 'kinora-desktop'
  private productName = 'Kinora'
  private version = APP_VERSION

  constructor(config: { url: string; authToken?: string; clientIdentifier?: string }) {
    this.baseUrl = config.url.replace(/\/+$/, '')
    this.token = config.authToken || ''
    if (config.clientIdentifier) {
      this.clientIdentifier = config.clientIdentifier
    }
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = {
      Accept: 'application/json',
      'X-Plex-Client-Identifier': this.clientIdentifier,
      'X-Plex-Product': this.productName,
      'X-Plex-Version': this.version,
    }
    if (this.token) {
      h['X-Plex-Token'] = this.token
    }
    return h
  }

  /**
   * Tests connection to the Plex Media Server.
   */
  async testConnection(): Promise<MediaServerConnectionTest> {
    try {
      const res = await mediaServerFetch(`${this.baseUrl}/identity`, {
        headers: this.headers(),
      })

      if (!res.ok) {
        return {
          success: false,
          serverName: 'Plex Media Server',
          version: 'Unknown',
          message: `Server returned HTTP ${res.status} status. Verify token and port.`,
        }
      }

      const data = await res.json()
      const container = data.MediaContainer || {}
      const version = container.version || '1.x'

      // Check server root for friendly name
      let serverName = 'Plex Media Server'
      try {
        const rootRes = await mediaServerFetch(`${this.baseUrl}/`, { headers: this.headers() })
        if (rootRes.ok) {
          const rootData = await rootRes.json()
          serverName = rootData.MediaContainer?.friendlyName || rootData.MediaContainer?.myPlexUsername || serverName
        }
      } catch {
        // Fall back to default server name
      }

      return {
        success: true,
        serverName,
        version,
        userId: container.machineIdentifier,
        userName: serverName,
        message: `Connected successfully to ${serverName} (Plex ${version}).`,
      }
    } catch (e) {
      return {
        success: false,
        serverName: 'Plex Media Server',
        version: 'Unknown',
        message: e instanceof Error ? e.message : 'Could not reach Plex address.',
      }
    }
  }

  /**
   * Discovers library sections.
   */
  async getLibraries(): Promise<MediaServerLibrary[]> {
    const url = `${this.baseUrl}/library/sections`
    const res = await mediaServerFetch(url, { headers: this.headers() })
    requireMediaServerCatalogueAccess(res, `Failed to load Plex libraries: HTTP ${res.status}`)

    const data = await res.json()
    const container = data?.MediaContainer
    if (!container || typeof container !== 'object' || (!Array.isArray(container.Directory) && !(container.size === 0 && container.Directory === undefined))) {
      throw new Error('Plex returned an invalid library catalogue.')
    }
    const directories = container.Directory ?? []

    return directories.map((dir: Record<string, unknown>) => {
      const type = String(dir.type || '').toLowerCase()
      let kind: 'movies' | 'series' | 'music' | 'other' = 'other'
      if (type === 'movie') kind = 'movies'
      else if (type === 'show') kind = 'series'
      else if (type === 'artist') kind = 'music'

      return {
        id: String(dir.key),
        name: String(dir.title || 'Library'),
        kind,
        enabled: true,
      }
    })
  }

  /**
   * Retrieves media items for a specific section.
   */
  async getItems(libraryId: string, serverId: string, isCurrent = () => true): Promise<MediaServerItem[]> {
    const url = `${this.baseUrl}/library/sections/${encodeURIComponent(libraryId)}/all?includeMarkers=1&includeChapters=1`
    const items = await readPlexVideoLibraryPages(url, this.headers(), isCurrent)
    return items.map(({ record: it, id, isSeries }) => {
      const year = typeof it.year === 'number' ? it.year : null

      // Plex image URLs require token authentication
      const posterUrl = it.thumb
        ? `${this.baseUrl}${it.thumb}?X-Plex-Token=${this.token}`
        : null
      const backdropUrl = it.art
        ? `${this.baseUrl}${it.art}?X-Plex-Token=${this.token}`
        : null

      // Direct stream part extraction
      let streamUrl = ''
      const mediaList = (it.Media as Array<Record<string, unknown>>) || []
      const firstMedia = mediaList[0]
      if (!isSeries && firstMedia) {
        const parts = (firstMedia.Part as Array<Record<string, unknown>>) || []
        const firstPart = parts[0]
        if (firstPart && firstPart.key) {
          streamUrl = `${this.baseUrl}${firstPart.key}?X-Plex-Token=${this.token}`
        }
      }

      const durationMs = typeof it.duration === 'number' ? it.duration : null
      const viewOffset = typeof it.viewOffset === 'number' ? it.viewOffset : 0
      const isPlayed = typeof it.viewCount === 'number' && it.viewCount > 0

      return {
        id,
        serverId,
        serverType: 'plex',
        libraryId,
        kind: isSeries ? 'series' : 'movie',
        title: String(it.title || 'Untitled'),
        year,
        overview: typeof it.summary === 'string' ? it.summary : undefined,
        posterUrl,
        backdropUrl,
        rating: typeof it.rating === 'number' ? it.rating.toFixed(1) : null,
        sourceClassification: readSourceClassification(it.contentRating, 'contentRating'),
        durationMs,
        streamUrl,
        playbackPositionTicks: viewOffset * 10000,
        isPlayed,
        width: typeof firstMedia?.width === 'number' ? firstMedia.width : null,
        height: typeof firstMedia?.height === 'number' ? firstMedia.height : null,
        videoCodec: typeof firstMedia?.videoCodec === 'string' ? firstMedia.videoCodec : null,
        audioCodec: typeof firstMedia?.audioCodec === 'string' ? firstMedia.audioCodec : null,
        container: typeof firstMedia?.container === 'string' ? firstMedia.container : null,
        chapters: isSeries ? undefined : extractPlexChaptersAndMarkers(it),
      }
    })
  }

  /** Explicit music-track metadata query, never a video title or stream URL. */
  async getMusicTracks(libraryId:string,serverId:string,isCurrent:()=>boolean):Promise<readonly MediaServerMusicTrack[]>{
    if(!musicCatalogueId(libraryId)||!musicCatalogueId(serverId))throw Error('Invalid music catalogue source identity.')
    const url=`${this.baseUrl}/library/sections/${encodeURIComponent(libraryId)}/all?type=10`
    return readMusicLibraryPages(url,this.headers(),'plex',serverId,libraryId,isCurrent)
  }

  /**
   * Retrieves seasons for a TV show.
   */
  async getSeasons(seriesId: string): Promise<MediaServerSeason[]> {
    const url = `${this.baseUrl}/library/metadata/${seriesId}/children`
    const res = await mediaServerFetch(url, { headers: this.headers() })
    if (!res.ok) throw new Error(`Failed to load seasons for Plex series ${seriesId}: HTTP ${res.status}`)

    const data = await res.json()
    const container = data?.MediaContainer
    const items = container?.Metadata
    if (items === undefined && container?.size === 0) return []
    if (!Array.isArray(items)) throw new Error('Invalid season list from media server')

    const seen = new Set<string>()
    return items.map((s: Record<string, unknown> | null) => {
      const rawId = s?.ratingKey
      if (!s || !((typeof rawId === 'string' && rawId.trim() === rawId && rawId.length > 0) || (typeof rawId === 'number' && Number.isSafeInteger(rawId) && rawId > 0))) {
        throw new Error('Invalid season identity from media server')
      }
      const id = String(rawId)
      if (seen.has(id)) throw new Error('Duplicate season identity from media server')
      seen.add(id)
      const seasonNumber = typeof s.index === 'number' ? s.index : 1
      const posterUrl = s.thumb ? `${this.baseUrl}${s.thumb}?X-Plex-Token=${this.token}` : null

      return {
        id,
        seriesId,
        seasonNumber,
        name: String(s.title || `Season ${seasonNumber}`),
        overview: typeof s.summary === 'string' ? s.summary : undefined,
        posterUrl,
        episodesCount: typeof s.leafCount === 'number' ? s.leafCount : undefined,
      }
    })
  }

  /**
   * Retrieves episodes for a TV show season.
   */
  async getEpisodes(seriesId: string, seasonId: string): Promise<MediaServerEpisode[]> {
    const url = `${this.baseUrl}/library/metadata/${seasonId}/children?includeMarkers=1&includeChapters=1`
    const res = await mediaServerFetch(url, { headers: this.headers() })
    if (!res.ok) throw new Error(`Failed to load episodes for Plex season ${seasonId}: HTTP ${res.status}`)

    const data = await res.json()
    const container = data?.MediaContainer
    const items = container?.Metadata
    if (items === undefined && container?.size === 0) return []
    if (!Array.isArray(items)) throw new Error('Invalid episode list from media server')

    const seen = new Set<string>()
    return items.map((ep: Record<string, unknown> | null) => {
      const rawId = ep?.ratingKey
      if (!ep || !((typeof rawId === 'string' && rawId.trim() === rawId && rawId.length > 0) || (typeof rawId === 'number' && Number.isSafeInteger(rawId) && rawId > 0))) {
        throw new Error('Invalid episode identity from media server')
      }
      const id = String(rawId)
      if (seen.has(id)) throw new Error('Duplicate episode identity from media server')
      seen.add(id)
      const seasonNumber = typeof ep.parentIndex === 'number' ? ep.parentIndex : 1
      const episodeNumber = typeof ep.index === 'number' ? ep.index : 1
      const stillUrl = ep.thumb ? `${this.baseUrl}${ep.thumb}?X-Plex-Token=${this.token}` : null

      let streamUrl = ''
      const mediaList = (ep.Media as Array<Record<string, unknown>>) || []
      const firstMedia = mediaList[0]
      if (firstMedia) {
        const parts = (firstMedia.Part as Array<Record<string, unknown>>) || []
        const firstPart = parts[0]
        if (firstPart && firstPart.key) {
          streamUrl = `${this.baseUrl}${firstPart.key}?X-Plex-Token=${this.token}`
        }
      }

      const durationMs = typeof ep.duration === 'number' ? ep.duration : null
      const viewOffset = typeof ep.viewOffset === 'number' ? ep.viewOffset : 0
      const isPlayed = typeof ep.viewCount === 'number' && ep.viewCount > 0

      return {
        id,
        seriesId,
        seasonId,
        seasonNumber,
        episodeNumber,
        name: String(ep.title || `Episode ${episodeNumber}`),
        overview: typeof ep.summary === 'string' ? ep.summary : undefined,
        stillUrl,
        durationMs,
        streamUrl,
        isPlayed,
        playbackPositionTicks: viewOffset * 10000,
        chapters: extractPlexChaptersAndMarkers(ep),
      }
    })
  }

  /**
   * Starts a tracked Plex Universal HLS Transcoder session (or direct playback session).
   */
  async startPlaybackSession(
    serverId: string,
    itemId: string,
    opts: PlaybackSessionOptions = {},
    directPartUrl?: string,
  ): Promise<MediaServerPlaybackSession> {
    const nonce = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(6)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('')
    const playSessionId = `kinora-plex-${Date.now()}-${nonce}`
    const useTranscode = Boolean(opts.preferHlsTranscode || opts.maxBitrate || !directPartUrl)

    let streamUrl = directPartUrl || ''
    let playMethod: 'direct' | 'transcode' = 'direct'

    if (useTranscode) {
      const maxKbps = opts.maxBitrate ? Math.round(opts.maxBitrate / 1000) : 12000
      const videoRes = maxKbps <= 2000 ? '854x480' : maxKbps <= 5000 ? '1280x720' : '1920x1080'
      const params = new URLSearchParams({
        path: `/library/metadata/${itemId}`,
        mediaIndex: '0',
        partIndex: '0',
        protocol: 'hls',
        fastSeek: '1',
        directPlay: '0',
        directStream: '1',
        maxVideoBitrate: String(maxKbps),
        videoResolution: videoRes,
        session: playSessionId,
        'X-Plex-Client-Identifier': this.clientIdentifier,
        'X-Plex-Product': this.productName,
        'X-Plex-Version': this.version,
        'X-Plex-Token': this.token,
      })
      if (opts.startPositionMs && opts.startPositionMs > 0) {
        params.set('offset', String(Math.floor(opts.startPositionMs / 1000)))
      }
      streamUrl = `${this.baseUrl}/video/:/transcode/universal/start.m3u8?${params.toString()}`
      playMethod = 'transcode'
    }

    try {
      const timeMs = Math.round(opts.startPositionMs ?? 0)
      await mediaServerFetch(
        `${this.baseUrl}/:/timeline?ratingKey=${encodeURIComponent(itemId)}&key=%2Flibrary%2Fmetadata%2F${encodeURIComponent(itemId)}&state=playing&time=${timeMs}&X-Plex-Token=${encodeURIComponent(this.token)}`,
        { headers: this.headers() },
      )
    } catch {
      // Non-fatal
    }

    return {
      serverId,
      serverType: 'plex',
      itemId,
      playSessionId,
      streamUrl,
      playMethod,
      audioStreamIndex: opts.audioStreamIndex,
      subtitleStreamIndex: opts.subtitleStreamIndex,
      maxBitrate: opts.maxBitrate,
    }
  }

  /**
   * Stops a Plex timeline session and terminates any active Universal Transcoder session.
   */
  async stopPlaybackSession(session: MediaServerPlaybackSession, positionMs = 0): Promise<void> {
    try {
      const timeMs = Math.round(positionMs)
      await mediaServerFetch(
        `${this.baseUrl}/:/timeline?ratingKey=${encodeURIComponent(session.itemId)}&key=%2Flibrary%2Fmetadata%2F${encodeURIComponent(session.itemId)}&state=stopped&time=${timeMs}&X-Plex-Token=${encodeURIComponent(this.token)}`,
        { headers: this.headers() },
      )
    } catch {
      // Non-fatal
    }

    if (session.playMethod === 'transcode') {
      try {
        const params = new URLSearchParams({
          session: session.playSessionId,
          'X-Plex-Client-Identifier': this.clientIdentifier,
          'X-Plex-Token': this.token,
        })
        await mediaServerFetch(`${this.baseUrl}/video/:/transcode/universal/stop?${params.toString()}`, {
          method: 'DELETE',
          headers: this.headers(),
        })
      } catch {
        // Non-fatal
      }
    }
  }

  /**
   * Reports timeline playback progress to Plex.
   */
  async reportProgress(update: PlaybackProgressUpdate): Promise<void> {
    try {
      if (update.isCompleted) {
        // Scrobble item as watched
        await mediaServerFetch(`${this.baseUrl}/:/scrobble?key=${update.itemId}&identifier=com.plexapp.plugins.library&X-Plex-Token=${this.token}`, {
          headers: this.headers(),
        })
        return
      }

      const state = update.isPaused ? 'paused' : 'playing'
      const timeMs = Math.round(update.positionMs)
      const durationMs = Math.round(update.durationMs)

      await mediaServerFetch(
        `${this.baseUrl}/:/timeline?ratingKey=${update.itemId}&key=%2Flibrary%2Fmetadata%2F${update.itemId}&state=${state}&time=${timeMs}&duration=${durationMs}&X-Plex-Token=${this.token}`,
        { headers: this.headers() },
      )
    } catch {
      // Non-fatal
    }
  }
}
