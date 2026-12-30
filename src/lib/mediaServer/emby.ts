import { readVideoGenres } from './types'
/**
 * Emby Media Server Client Adapter for Kinora.
 *
 * Implements native communication with Emby servers:
 * - Public server identification and version detection
 * - Authentication via Emby Connect or local credentials
 * - User view and library collection discovery
 * - Movie and series metadata and high-definition artwork extraction
 * - Direct playback streaming and session progress reporting
 *
 * Strictly adheres to the zero em-dash typography standard.
 */

import { APP_VERSION } from '../native'
import { musicCatalogueId, readMusicLibraryPages, type MediaServerMusicTrack } from './musicCatalogue'
import { mediaServerFetch, requireMediaServerCatalogueAccess, readVideoLibraryPages } from './transport'
import { readPlaybackSourceEvidence, type MediaServerPlaybackSourceEvidence } from './playbackSourceEvidence'
import {
  extractTicksChapters,
  admitPlaybackStopPosition,
  qualifiedMediaServerUrl,
  readSourceClassification,
  ticksServerArtworkUrl,
  type MediaServerConnectionTest,
  type MediaServerLibrary,
  type MediaServerItem,
  type MediaServerSeason,
  type MediaServerEpisode,
  type MediaServerPlaybackSession,
  type PlaybackProgressUpdate,
  type PlaybackSessionOptions,
} from './types'

function extractEmbyStreamSpecs(it: Record<string, unknown>) {
  const sources = Array.isArray(it.MediaSources) ? (it.MediaSources as Array<Record<string, unknown>>) : []
  const firstSource = sources[0]
  const streams = Array.isArray(firstSource?.MediaStreams)
    ? (firstSource.MediaStreams as Array<Record<string, unknown>>)
    : []
  const video = streams.find((s) => s.Type === 'Video')
  const audio = streams.find((s) => s.Type === 'Audio' && s.IsDefault) ?? streams.find((s) => s.Type === 'Audio')
  return {
    width: typeof video?.Width === 'number' ? video.Width : null,
    height: typeof video?.Height === 'number' ? video.Height : null,
    videoCodec: typeof video?.Codec === 'string' ? video.Codec : null,
    audioCodec: typeof audio?.Codec === 'string' ? audio.Codec : null,
    videoRange: typeof video?.VideoRange === 'string' ? video.VideoRange : null,
    container: typeof firstSource?.Container === 'string' ? firstSource.Container : null,
  }
}

export class EmbyAdapter {
  private baseUrl: string
  private token: string
  private userId: string
  private clientName = 'Kinora'
  private deviceName = 'Desktop'
  private deviceId = 'kinora-desktop-emby'
  private version = APP_VERSION

  constructor(config: { url: string; authToken?: string; userId?: string }) {
    this.baseUrl = config.url.replace(/\/+$/, '')
    this.token = config.authToken || ''
    this.userId = config.userId || ''
  }

  private authHeader(): string {
    return `MediaBrowser Client="${this.clientName}", Device="${this.deviceName}", DeviceId="${this.deviceId}", Version="${this.version}", Token="${this.token}"`
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Emby-Authorization': this.authHeader(),
    }
    if (this.token) {
      h['X-Emby-Token'] = this.token
    }
    return h
  }

  /**
   * Tests connection to the Emby server.
   */
  async testConnection(username?: string, password?: string): Promise<MediaServerConnectionTest> {
    try {
      const infoRes = await mediaServerFetch(`${this.baseUrl}/System/Info/Public`, {
        headers: { Accept: 'application/json' },
      })
      if (!infoRes.ok) {
        return {
          success: false,
          serverName: 'Emby Server',
          version: 'Unknown',
          message: `Server returned HTTP ${infoRes.status} status.`,
        }
      }

      const info = await infoRes.json()
      const serverName = info.ServerName || 'Emby Server'
      const version = info.Version || '4.x'

      if (username) {
        const authRes = await mediaServerFetch(`${this.baseUrl}/Users/AuthenticateByName`, {
          method: 'POST',
          headers: this.headers(),
          body: JSON.stringify({ Username: username, Pw: password || '' }),
        })

        if (!authRes.ok) {
          return {
            success: false,
            serverName,
            version,
            message: 'Authentication failed. Please verify username and password.',
          }
        }

        const authData = await authRes.json()
        const accessToken = typeof authData.AccessToken === 'string' ? authData.AccessToken : undefined
        return {
          success: true,
          serverName,
          version,
          userId: authData.User?.Id,
          userName: authData.User?.Name || username,
          accessToken,
          message: `Connected successfully to ${serverName} (${version}).`,
        }
      }

      if (this.userId) {
        return {
          success: true,
          serverName,
          version,
          userId: this.userId,
          message: `Connected successfully to ${serverName}.`,
        }
      }

      return {
        success: true,
        serverName,
        version,
        message: `Discovered ${serverName} (${version}). Ready for authentication.`,
      }
    } catch (e) {
      return {
        success: false,
        serverName: 'Emby Server',
        version: 'Unknown',
        message: e instanceof Error ? e.message : 'Could not reach server address.',
      }
    }
  }

  /** Resolves the current account through the supplied authentication token. */
  async getCurrentUser(): Promise<string> {
    const res = await mediaServerFetch(`${this.baseUrl}/Users/Me`, { headers: this.headers() })
    requireMediaServerCatalogueAccess(res, 'Could not verify the media-server account.')
    const data = await res.json()
    if (typeof data?.Id !== 'string' || !data.Id.trim()) throw new Error('Media server did not return an authenticated user.')
    return data.Id
  }

  /**
   * Discovers top-level user libraries.
   */
  async getLibraries(): Promise<MediaServerLibrary[]> {
    const url = `${this.baseUrl}/Users/${encodeURIComponent(this.userId)}/Views`
    const res = await mediaServerFetch(url, { headers: this.headers() })
    requireMediaServerCatalogueAccess(res, `Failed to load Emby libraries: HTTP ${res.status}`)

    const data = await res.json()
    const items = data?.Items
    if (!Array.isArray(items)) throw new Error('Emby returned an invalid library catalogue.')

    return items.map((view: Record<string, unknown>) => {
      const collectionType = String(view.CollectionType || '').toLowerCase()
      let kind: 'movies' | 'series' | 'music' | 'other' = 'other'
      if (collectionType === 'movies') kind = 'movies'
      else if (collectionType === 'tvshows') kind = 'series'
      else if (collectionType === 'music') kind = 'music'

      return {
        id: String(view.Id),
        name: String(view.Name || 'Library'),
        kind,
        enabled: true,
      }
    })
  }

  /**
   * Retrieves media items for a specific library.
   */
  async getItems(libraryId: string, serverId: string, isCurrent = () => true): Promise<MediaServerItem[]> {
    const url = `${this.baseUrl}/Users/${encodeURIComponent(this.userId)}/Items?ParentId=${encodeURIComponent(libraryId)}&IncludeItemTypes=Movie,Series&Fields=Overview,MediaSources,UserData,ProviderIds,Chapters&SortBy=SortName&SortOrder=Ascending`
    const items = await readVideoLibraryPages(url, this.headers(), 'Emby', isCurrent)
    return items.map(({ record: it, id, isSeries }) => {
      const year = typeof it.ProductionYear === 'number' ? it.ProductionYear : null
      const userData = (it.UserData as Record<string, unknown>) || {}

      const posterUrl = ticksServerArtworkUrl(this.baseUrl, id, it, 'primary')
      const backdropUrl = ticksServerArtworkUrl(this.baseUrl, id, it, 'backdrop')
      const streamUrl = isSeries
        ? ''
        : `${this.baseUrl}/Videos/${id}/stream?static=true&api_key=${this.token}`

      const durationMs = typeof it.RunTimeTicks === 'number' ? Math.round(it.RunTimeTicks / 10000) : null
      const playbackTicks = typeof userData.PlaybackPositionTicks === 'number' ? userData.PlaybackPositionTicks : 0
      const specs = extractEmbyStreamSpecs(it)

      return {
        id,
        serverId,
        serverType: 'emby',
        libraryId,
        kind: isSeries ? 'series' : 'movie',
        title: String(it.Name || 'Untitled'),
        year,
        overview: typeof it.Overview === 'string' ? it.Overview : undefined,
        genres: readVideoGenres(it.Genres, 'emby'),
        posterUrl,
        backdropUrl,
        rating: typeof it.CommunityRating === 'number' ? it.CommunityRating.toFixed(1) : null,
        sourceClassification: readSourceClassification(it.OfficialRating, 'OfficialRating'),
        downloadPermission: typeof it.CanDownload === 'boolean' ? it.CanDownload ? 'allowed' : 'denied' : undefined,
        durationMs,
        streamUrl,
        playbackPositionTicks: playbackTicks,
        isPlayed: Boolean(userData.Played),
        ...specs,
        chapters: isSeries ? undefined : extractTicksChapters(it),
      }
    })
  }

  /** Explicit music-track metadata query, never a video title or stream URL. */
  async getMusicTracks(libraryId:string,serverId:string,isCurrent:()=>boolean):Promise<readonly MediaServerMusicTrack[]>{
    if(!musicCatalogueId(libraryId)||!musicCatalogueId(serverId)||!this.userId)throw Error('Invalid music catalogue source identity.')
    const query=new URLSearchParams({ParentId:libraryId,IncludeItemTypes:'Audio',Recursive:'true',SortBy:'SortName',SortOrder:'Ascending',EnableImages:'false',EnableUserData:'false'})
    const url=`${this.baseUrl}/Users/${encodeURIComponent(this.userId)}/Items?${query}`
    return readMusicLibraryPages(url,this.headers(),'emby',serverId,libraryId,isCurrent)
  }

  /** Resolves an authenticated direct audio stream URL for one music track. */
  async resolveMusicStream(itemId: string, _isCurrent: () => boolean = () => true): Promise<{ streamUrl: string }> {
    if (!musicCatalogueId(itemId) || !this.token) throw Error('Invalid music track stream request.')
    const streamUrl = qualifiedMediaServerUrl(
      `${this.baseUrl}/Audio/${encodeURIComponent(itemId)}/stream?static=true`,
      this.baseUrl,
      'stream',
      this.token,
      'emby',
      true,
    )
    if (!streamUrl) throw Error('Could not prepare Emby audio stream.')
    return { streamUrl }
  }

  /**
   * Retrieves seasons for a TV series.
   */
  async getSeasons(seriesId: string): Promise<MediaServerSeason[]> {
    const url = `${this.baseUrl}/Shows/${seriesId}/Seasons?userId=${this.userId}&Fields=Overview`
    const res = await mediaServerFetch(url, { headers: this.headers() })
    if (!res.ok) throw new Error(`Failed to load seasons for series ${seriesId}: HTTP ${res.status}`)

    const data = await res.json()
    const items = data?.Items
    if (!Array.isArray(items)) throw new Error('Invalid season list from media server')

    const seen = new Set<string>()
    return items.map((s: Record<string, unknown> | null) => {
      const rawId = s?.Id
      if (!s || !((typeof rawId === 'string' && rawId.trim() === rawId && rawId.length > 0))) {
        throw new Error('Invalid season identity from media server')
      }
      const id = String(rawId)
      if (s.SeriesId !== seriesId && s.ParentId !== seriesId || (s.SeriesId !== undefined && s.SeriesId !== seriesId) || (s.ParentId !== undefined && s.ParentId !== seriesId)) throw new Error('Invalid season parent from media server')
      if (seen.has(id)) throw new Error('Duplicate season identity from media server')
      seen.add(id)
      const seasonNumber = typeof s.IndexNumber === 'number' ? s.IndexNumber : 1
      const posterUrl = ticksServerArtworkUrl(this.baseUrl, id, s, 'primary')

      return {
        id,
        seriesId,
        seasonNumber,
        name: String(s.Name || `Season ${seasonNumber}`),
        overview: typeof s.Overview === 'string' ? s.Overview : undefined,
        posterUrl,
      }
    })
  }

  /**
   * Retrieves episodes for a TV series and season.
   */
  async getEpisodes(seriesId: string, seasonId: string): Promise<MediaServerEpisode[]> {
    const url = `${this.baseUrl}/Shows/${seriesId}/Episodes?seasonId=${seasonId}&userId=${this.userId}&Fields=Overview,UserData,Chapters`
    const res = await mediaServerFetch(url, { headers: this.headers() })
    if (!res.ok) throw new Error(`Failed to load episodes for season ${seasonId}: HTTP ${res.status}`)

    const data = await res.json()
    const items = data?.Items
    if (!Array.isArray(items)) throw new Error('Invalid episode list from media server')

    const seen = new Set<string>()
    return items.map((ep: Record<string, unknown> | null) => {
      const rawId = ep?.Id
      if (!ep || !((typeof rawId === 'string' && rawId.trim() === rawId && rawId.length > 0))) {
        throw new Error('Invalid episode identity from media server')
      }
      const id = String(rawId)
      if (ep.SeriesId !== seriesId || ep.SeasonId !== seasonId) throw new Error('Invalid episode parent from media server')
      if (seen.has(id)) throw new Error('Duplicate episode identity from media server')
      seen.add(id)
      const seasonNumber = typeof ep.ParentIndexNumber === 'number' ? ep.ParentIndexNumber : 1
      const episodeNumber = typeof ep.IndexNumber === 'number' ? ep.IndexNumber : 1
      const stillUrl = ticksServerArtworkUrl(this.baseUrl, id, ep, 'primary')
      const streamUrl = `${this.baseUrl}/Videos/${id}/stream?static=true&api_key=${this.token}`
      const userData = (ep.UserData as Record<string, unknown>) || {}
      const durationMs = typeof ep.RunTimeTicks === 'number' ? Math.round(ep.RunTimeTicks / 10000) : null
      const playbackTicks = typeof userData.PlaybackPositionTicks === 'number' ? userData.PlaybackPositionTicks : 0

      return {
        id,
        seriesId,
        seasonId,
        seasonNumber,
        episodeNumber,
        name: String(ep.Name || `Episode ${episodeNumber}`),
        overview: typeof ep.Overview === 'string' ? ep.Overview : undefined,
        stillUrl,
        durationMs,
        streamUrl,
        isPlayed: Boolean(userData.Played),
        playbackPositionTicks: playbackTicks,
        chapters: extractTicksChapters(ep),
      }
    })
  }

  /**
   * Negotiates PlaybackInfo and starts a tracked Direct Play or HLS Transcoding session on Emby.
   */
  async startPlaybackSession(
    serverId: string,
    itemId: string,
    opts: PlaybackSessionOptions = {},
    notifyTimeline: (sessionId: string, notify: () => Promise<void>) => Promise<boolean> = async (_id, notify) => { await notify(); return true },
  ): Promise<MediaServerPlaybackSession> {
    const query = new URLSearchParams({ UserId: this.userId })
    if (opts.maxBitrate) query.set('MaxStreamingBitrate', String(opts.maxBitrate))

    let playSessionId = `kinora-emby-${Date.now()}`
    let providerSessionId: string | undefined
    let mediaSourceId = itemId
    let streamUrl = `${this.baseUrl}/Videos/${itemId}/stream?static=true&api_key=${encodeURIComponent(this.token)}`
    let playMethod: 'direct' | 'transcode' = 'direct'
    let sourceEvidence: MediaServerPlaybackSourceEvidence | undefined

    const res = await mediaServerFetch(`${this.baseUrl}/Items/${itemId}/PlaybackInfo?${query.toString()}`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({
        UserId: this.userId,
        MaxStreamingBitrate: opts.maxBitrate ?? 40_000_000,
        StartTimeTicks: opts.startPositionMs ? Math.round(opts.startPositionMs * 10_000) : 0,
        AudioStreamIndex: opts.audioStreamIndex,
        SubtitleStreamIndex: opts.subtitleStreamIndex,
        EnableDirectPlay: !opts.preferHlsTranscode && !opts.maxBitrate,
        EnableDirectStream: true,
        EnableTranscoding: true,
        DeviceProfile: {
          Name: 'Kinora Desktop',
          MaxStreamingBitrate: opts.maxBitrate ?? 40_000_000,
          DirectPlayProfiles: [
            { Container: 'mp4,m4v', Type: 'Video', VideoCodec: 'h264,hevc,av1', AudioCodec: 'aac,mp3,opus' },
          ],
          TranscodingProfiles: [
            { Container: 'ts', Type: 'Video', VideoCodec: 'h264', AudioCodec: 'aac', Protocol: 'hls', Context: 'Streaming' },
          ],
        },
      }),
    })

    if (res.ok) {
      const data = await res.json()
      if (typeof data.PlaySessionId === 'string' && data.PlaySessionId) {
        playSessionId = data.PlaySessionId
        providerSessionId = data.PlaySessionId
      }
      const source = Array.isArray(data.MediaSources) ? data.MediaSources[0] : null
      if (source) {
        if (typeof source.Id === 'string' && source.Id) {
          mediaSourceId = source.Id
        }
        const useTranscode =
          Boolean(opts.preferHlsTranscode || opts.maxBitrate) ||
          (!source.SupportsDirectPlay && Boolean(source.TranscodingUrl))

        if (useTranscode && typeof source.TranscodingUrl === 'string' && source.TranscodingUrl) {
          streamUrl = source.TranscodingUrl.startsWith('http')
            ? source.TranscodingUrl
            : `${this.baseUrl}${source.TranscodingUrl}`
          playMethod = 'transcode'
        } else if (useTranscode) {
          const hlsParams = new URLSearchParams({
            MediaSourceId: mediaSourceId,
            PlaySessionId: playSessionId,
            DeviceId: this.deviceId,
            VideoCodec: 'h264',
            AudioCodec: 'aac',
            api_key: this.token,
          })
          if (opts.maxBitrate) hlsParams.set('VideoBitrate', String(opts.maxBitrate))
          if (opts.audioStreamIndex !== undefined) hlsParams.set('AudioStreamIndex', String(opts.audioStreamIndex))
          if (opts.subtitleStreamIndex !== undefined) hlsParams.set('SubtitleStreamIndex', String(opts.subtitleStreamIndex))
          streamUrl = `${this.baseUrl}/videos/${itemId}/master.m3u8?${hlsParams.toString()}`
          playMethod = 'transcode'
        } else if (typeof source.Id === 'string' && source.Id) {
          streamUrl = `${this.baseUrl}/Videos/${itemId}/stream?static=true&MediaSourceId=${encodeURIComponent(mediaSourceId)}&api_key=${encodeURIComponent(this.token)}`
        }
      }
      sourceEvidence = readPlaybackSourceEvidence(data.MediaSources,streamUrl,this.baseUrl,'emby',itemId,providerSessionId,this.deviceId,playMethod,this.token,opts.audioStreamIndex)
    }

    if (providerSessionId) await notifyTimeline(providerSessionId, async () => {
      try {
        await mediaServerFetch(`${this.baseUrl}/Sessions/Playing`, {
          method: 'POST',
          headers: this.headers(),
          body: JSON.stringify({
            ItemId: itemId,
            MediaSourceId: mediaSourceId,
            PlaySessionId: playSessionId,
            PlayMethod: playMethod === 'transcode' ? 'Transcode' : 'DirectPlay',
            PositionTicks: opts.startPositionMs ? Math.round(opts.startPositionMs * 10_000) : 0,
          }),
        })
      } catch {
        // Non-fatal
      }
    })

    return {
      serverId,
      serverType: 'emby',
      itemId,
      playSessionId,
      mediaSourceId,
      ...(sourceEvidence ? {sourceEvidence} : {}),
      streamUrl,
      playMethod,
      audioStreamIndex: opts.audioStreamIndex,
      subtitleStreamIndex: opts.subtitleStreamIndex,
      maxBitrate: opts.maxBitrate,
    }
  }

  /**
   * Reports playback stopped and terminates any active Emby server-side transcode.
   */
  async stopPlaybackSession(session: MediaServerPlaybackSession, positionMs: number | null = null, isCurrent: () => boolean = () => true): Promise<void> {
    if (!isCurrent()) return
    const position=admitPlaybackStopPosition(positionMs)
    try {
      await mediaServerFetch(`${this.baseUrl}/Sessions/Playing/Stopped`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({
          ItemId: session.itemId,
          MediaSourceId: session.mediaSourceId ?? session.itemId,
          PlaySessionId: session.playSessionId,
          // Emby's PlaybackStopInfo explicitly supports Failed and nullable
          // PositionTicks. An unmeasured stop is a failed admission, not zero.
          // https://dev.emby.media/reference/pluginapi/MediaBrowser.Model.Session.PlaybackStopInfo.html
          ...(position===null?{Failed:true}:{PositionTicks:Math.round(position*10000)}),
        }),
      })
    } catch {
      // Non-fatal
    }

    if (session.playMethod === 'transcode' && isCurrent()) {
      try {
        const params = new URLSearchParams({
          deviceId: this.deviceId,
          playSessionId: session.playSessionId,
        })
        await mediaServerFetch(`${this.baseUrl}/Videos/ActiveEncodings?${params.toString()}`, {
          method: 'DELETE',
          headers: this.headers(),
        })
      } catch {
        // Non-fatal
      }
    }
  }

  /**
   * Reports playback progress back to the Emby server.
   */
  async reportProgress(update: PlaybackProgressUpdate): Promise<void> {
    try {
      if (update.isCompleted) {
        await mediaServerFetch(`${this.baseUrl}/Users/${this.userId}/PlayedItems/${update.itemId}`, {
          method: 'POST',
          headers: this.headers(),
        })
        return
      }

      const ticks = update.positionMs * 10000
      await mediaServerFetch(`${this.baseUrl}/Sessions/Playing/Progress`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({
          ItemId: update.itemId,
          MediaSourceId: update.mediaSourceId ?? update.itemId,
          PlaySessionId: update.playSessionId,
          PositionTicks: ticks,
          IsPaused: update.isPaused,
        }),
      })
    } catch {
      // Non-fatal if server is unreachable
    }
  }
}
