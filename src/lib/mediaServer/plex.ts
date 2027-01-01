import { readVideoGenres } from './types'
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
  admitPlaybackStopPosition,
  qualifiedPlexMediaUrl,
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

export function plexClientIdentifier(configured?: string): string {
  if (configured === undefined || configured === '') return 'kinora-desktop'
  if (typeof configured !== 'string') throw new Error('Invalid Plex client identifier.')
  // HTTP removes outer SP/HTAB. Canonicalize before both ownership keying and
  // transmission; reject internal whitespace/control/non-ASCII values so a
  // different representation cannot identify the same client on the wire.
  const canonical = configured.replace(/^[ \t]+|[ \t]+$/g,'')
  if (!/^[!-~]+$/.test(canonical)) throw new Error('Invalid Plex client identifier.')
  return canonical
}

export class PlexAdapter {
  private baseUrl: string
  private token: string
  private clientIdentifier: string
  private productName = 'Kinora'
  private version = APP_VERSION

  constructor(config: { url: string; authToken?: string; clientIdentifier?: string }) {
    this.baseUrl = config.url.replace(/\/+$/, '')
    this.token = config.authToken || ''
    this.clientIdentifier = plexClientIdentifier(config.clientIdentifier)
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

      // Attach credentials solely to the configured owner. Explicit safe
      // external artwork is returned as an unauthenticated reference.
      const posterUrl = qualifiedPlexMediaUrl(it.thumb,this.baseUrl,'artwork',this.token)
      const backdropUrl = qualifiedPlexMediaUrl(it.art,this.baseUrl,'artwork',this.token)

      // Direct stream part extraction
      let streamUrl = ''
      const mediaList = (it.Media as Array<Record<string, unknown>>) || []
      const firstMedia = mediaList[0]
      if (!isSeries && firstMedia) {
        const parts = (firstMedia.Part as Array<Record<string, unknown>>) || []
        const firstPart = parts[0]
        if (firstPart && firstPart.key) {
          streamUrl = qualifiedPlexMediaUrl(firstPart.key,this.baseUrl,'stream',this.token) || ''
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
        genres: readVideoGenres(it.Genre, 'plex'),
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

  /** Resolves an authenticated direct audio part URL for one Plex music track. */
  async resolveMusicStream(itemId: string, isCurrent: () => boolean = () => true): Promise<{ streamUrl: string }> {
    if (!musicCatalogueId(itemId) || !this.token) throw Error('Invalid music track stream request.')
    if (!isCurrent()) throw Error('Music source changed before playback was ready.')
    const url = `${this.baseUrl}/library/metadata/${encodeURIComponent(itemId)}`
    const res = await mediaServerFetch(url, { headers: this.headers() })
    if (!isCurrent()) throw Error('Music source changed before playback was ready.')
    requireMediaServerCatalogueAccess(res, 'Could not verify Plex music track.')
    const data = await res.json<unknown>()
    if (!isCurrent()) throw Error('Music source changed before playback was ready.')
    const container = data && typeof data === 'object' && !Array.isArray(data)
      ? (data as Record<string, unknown>).MediaContainer : null
    const metadata = container && typeof container === 'object' && !Array.isArray(container)
      ? (container as Record<string, unknown>).Metadata : null
    const row = Array.isArray(metadata) ? metadata[0] as Record<string, unknown> | undefined : undefined
    const rawId = row?.ratingKey
    const rowId = typeof rawId === 'number' && Number.isSafeInteger(rawId) && rawId >= 0 ? String(rawId) : rawId
    if (!row || row.type !== 'track' || rowId !== itemId) {
      throw Error('Plex returned an unowned music track.')
    }
    const media = Array.isArray(row.Media) ? row.Media[0] as Record<string, unknown> | undefined : undefined
    const part = media && Array.isArray(media.Part) ? media.Part[0] as Record<string, unknown> | undefined : undefined
    const streamUrl = qualifiedPlexMediaUrl(part?.key, this.baseUrl, 'stream', this.token)
    if (!streamUrl) throw Error('Plex track does not expose a playable audio stream.')
    return { streamUrl }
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
      if (String(s.parentRatingKey ?? '') !== seriesId) throw new Error('Invalid season parent from media server')
      if (seen.has(id)) throw new Error('Duplicate season identity from media server')
      seen.add(id)
      const seasonNumber = typeof s.index === 'number' ? s.index : 1
      const posterUrl = qualifiedPlexMediaUrl(s.thumb,this.baseUrl,'artwork',this.token)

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
      if (String(ep.grandparentRatingKey ?? '') !== seriesId || String(ep.parentRatingKey ?? '') !== seasonId) throw new Error('Invalid episode parent from media server')
      if (seen.has(id)) throw new Error('Duplicate episode identity from media server')
      seen.add(id)
      const seasonNumber = typeof ep.parentIndex === 'number' ? ep.parentIndex : 1
      const episodeNumber = typeof ep.index === 'number' ? ep.index : 1
      const stillUrl = qualifiedPlexMediaUrl(ep.thumb,this.baseUrl,'artwork',this.token)

      let streamUrl = ''
      const mediaList = (ep.Media as Array<Record<string, unknown>>) || []
      const firstMedia = mediaList[0]
      if (firstMedia) {
        const parts = (firstMedia.Part as Array<Record<string, unknown>>) || []
        const firstPart = parts[0]
        if (firstPart && firstPart.key) {
          streamUrl = qualifiedPlexMediaUrl(firstPart.key,this.baseUrl,'stream',this.token) || ''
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
    notifyTimeline: (clientId: string, notify: () => Promise<void>) => Promise<boolean> = async (_id, notify) => { await notify(); return true },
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

    // Plex tracks a timeline by client identity, not its per-transcode nonce.
    // The manager coordinates admission and serializes writes for that client.
    await notifyTimeline(this.clientIdentifier, async () => {
      try {
        await this.writeTimeline(itemId, 'playing', Math.round(opts.startPositionMs ?? 0))
      } catch {
        // Reporting can fail independently of media playback.
      }
    })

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
  async stopPlaybackSession(session: MediaServerPlaybackSession, positionMs: number | null = null, ownsTimeline: () => boolean = () => true): Promise<void> {
    const position=admitPlaybackStopPosition(positionMs)
    // Plex documents time as the current playback offset, but no failed/no-
    // progress terminal equivalent. Never send an invented zero or assume an
    // omitted time is non-destructive. Retire local ownership regardless and
    // still terminate the exact transcode nonce below. Unknown direct remote
    // timeline completion remains unconfirmed (no server Session.Id receipt).
    // https://developer.plex.tv/pms/#tag/Media-Provider/operation/reportTimeline
    if (position!==null && ownsTimeline()) {
      try {
        await this.writeTimeline(session.itemId, 'stopped', Math.round(position))
      } catch {
        // Non-fatal
      }
    }

    // Even after a shared client timeline is replaced, the old transcode nonce
    // is unique to this receipt; it must never stop the successor's nonce.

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

  private async writeTimeline(itemId: string, state: 'playing' | 'paused' | 'stopped', timeMs: number, durationMs?: number): Promise<void> {
    const params = new URLSearchParams({ratingKey:itemId,key:`/library/metadata/${itemId}`,state,time:String(timeMs)})
    if (durationMs !== undefined) params.set('duration',String(durationMs))
    params.set('X-Plex-Token',this.token)
    await mediaServerFetch(`${this.baseUrl}/:/timeline?${params.toString()}`,{headers:this.headers()})
  }

  /**
   * Reports timeline playback progress to Plex.
   */
  async reportProgress(update: PlaybackProgressUpdate): Promise<void> {
    try {
      if (update.isCompleted) {
        // Scrobble item as watched
        const params = new URLSearchParams({key:update.itemId,identifier:'com.plexapp.plugins.library','X-Plex-Token':this.token})
        await mediaServerFetch(`${this.baseUrl}/:/scrobble?${params.toString()}`,{headers:this.headers()})
        return
      }

      const state = update.isPaused ? 'paused' : 'playing'
      const timeMs = Math.round(update.positionMs)
      const durationMs = Math.round(update.durationMs)

      await this.writeTimeline(update.itemId,state,timeMs,durationMs)
    } catch {
      // Non-fatal
    }
  }
}
