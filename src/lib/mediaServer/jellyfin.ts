import { readVideoGenres } from './types'
/**
 * Jellyfin Media Server Client Adapter for Kinora.
 *
 * Implements native communication with Jellyfin servers:
 * - Public system info and connectivity verification
 * - User authentication via username/password or API token
 * - Library view discovery (Movies, TV Shows, etc.)
 * - Media item retrieval with rich metadata and artwork URLs
 * - TV show season and episode hierarchies
 * - Direct stream URL formulation and playback progress reporting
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

function extractJellyfinStreamSpecs(it: Record<string, unknown>) {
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
    videoRange: typeof video?.VideoRangeType === 'string'
      ? video.VideoRangeType
      : typeof video?.VideoRange === 'string'
        ? video.VideoRange
        : null,
    container: typeof firstSource?.Container === 'string' ? firstSource.Container : null,
  }
}

function buildKinoraDeviceProfile(maxBitrate?: number) {
  return {
    Name: 'Kinora Desktop',
    MaxStreamingBitrate: maxBitrate ?? 40_000_000,
    DirectPlayProfiles: [
      { Container: 'mp4,m4v', Type: 'Video', VideoCodec: 'h264,hevc,av1', AudioCodec: 'aac,mp3,opus' },
      { Container: 'webm', Type: 'Video', VideoCodec: 'vp9,av1', AudioCodec: 'opus' },
    ],
    TranscodingProfiles: [
      {
        Container: 'ts',
        Type: 'Video',
        VideoCodec: 'h264',
        AudioCodec: 'aac',
        Protocol: 'hls',
        Context: 'Streaming',
        EstimateContentLength: false,
        EnableMpegtsM2TsMode: false,
        TranscodeSeekInfo: 'Auto',
        CopyTimestamps: false,
        BreakOnNonKeyFrames: true,
        MaxAudioChannels: '2',
      },
    ],
  }
}

export class JellyfinAdapter {
  private baseUrl: string
  private token: string
  private userId: string
  private clientName = 'Kinora'
  private deviceName = 'Desktop'
  private deviceId = 'kinora-desktop-v060'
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
      h['X-MediaBrowser-Token'] = this.token
    }
    return h
  }

  /**
   * Tests connection to the Jellyfin server.
   */
  async testConnection(username?: string, password?: string): Promise<MediaServerConnectionTest> {
    try {
      // 1. Check server public info
      const infoRes = await mediaServerFetch(`${this.baseUrl}/System/Info/Public`, {
        headers: { Accept: 'application/json' },
      })
      if (!infoRes.ok) {
        return {
          success: false,
          serverName: 'Jellyfin Server',
          version: 'Unknown',
          message: `Server returned HTTP ${infoRes.status} status.`,
        }
      }

      const info = await infoRes.json()
      const serverName = info.ServerName || 'Jellyfin Server'
      const version = info.Version || '10.x'

      // 2. If credentials are provided, authenticate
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

      // If already tokenized, verify current user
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
        serverName: 'Jellyfin Server',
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
   * Discovers top-level user libraries (Movies, TV Shows).
   */
  async getLibraries(): Promise<MediaServerLibrary[]> {
    const url = `${this.baseUrl}/Users/${encodeURIComponent(this.userId)}/Views`
    const res = await mediaServerFetch(url, { headers: this.headers() })
    requireMediaServerCatalogueAccess(res, `Failed to load Jellyfin libraries: HTTP ${res.status}`)

    const data = await res.json()
    const items = data?.Items
    if (!Array.isArray(items)) throw new Error('Jellyfin returned an invalid library catalogue.')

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
    const url = `${this.baseUrl}/Users/${encodeURIComponent(this.userId)}/Items?ParentId=${encodeURIComponent(libraryId)}&IncludeItemTypes=Movie,Series&Fields=Overview,MediaSources,UserData,ProviderIds,Chapters,CanDownload&SortBy=SortName&SortOrder=Ascending`
    const items = await readVideoLibraryPages(url, this.headers(), 'Jellyfin', isCurrent)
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
      const specs = extractJellyfinStreamSpecs(it)

      return {
        id,
        serverId,
        serverType: 'jellyfin',
        libraryId,
        kind: isSeries ? 'series' : 'movie',
        title: String(it.Name || 'Untitled'),
        year,
        overview: typeof it.Overview === 'string' ? it.Overview : undefined,
        genres: readVideoGenres(it.Genres, 'jellyfin'),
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
    const query=new URLSearchParams({UserId:this.userId,ParentId:libraryId,IncludeItemTypes:'Audio',Recursive:'true',SortBy:'SortName',SortOrder:'Ascending',EnableImages:'false',EnableUserData:'false'})
    const url=`${this.baseUrl}/Items?${query}`
    return readMusicLibraryPages(url,this.headers(),'jellyfin',serverId,libraryId,isCurrent)
  }

  /** Resolves an authenticated direct audio stream URL for one music track. */
  async resolveMusicStream(itemId: string, _isCurrent: () => boolean = () => true): Promise<{ streamUrl: string }> {
    if (!musicCatalogueId(itemId) || !this.token) throw Error('Invalid music track stream request.')
    const streamUrl = qualifiedMediaServerUrl(
      `${this.baseUrl}/Audio/${encodeURIComponent(itemId)}/stream?static=true`,
      this.baseUrl,
      'stream',
      this.token,
      'jellyfin',
      true,
    )
    if (!streamUrl) throw Error('Could not prepare Jellyfin audio stream.')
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
   * Negotiates PlaybackInfo and starts a tracked Direct Play or HLS Transcoding session.
   */
  async startPlaybackSession(
    serverId: string,
    itemId: string,
    opts: PlaybackSessionOptions = {},
    notifyTimeline: (sessionId: string, notify: () => Promise<void>) => Promise<boolean> = async (_id, notify) => { await notify(); return true },
  ): Promise<MediaServerPlaybackSession> {
    const query = new URLSearchParams({ UserId: this.userId })
    if (opts.maxBitrate) query.set('MaxStreamingBitrate', String(opts.maxBitrate))
    if (opts.audioStreamIndex !== undefined) query.set('AudioStreamIndex', String(opts.audioStreamIndex))
    if (opts.subtitleStreamIndex !== undefined) query.set('SubtitleStreamIndex', String(opts.subtitleStreamIndex))

    let playSessionId = `kinora-jf-${Date.now()}`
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
        DeviceProfile: buildKinoraDeviceProfile(opts.maxBitrate),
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
        } else {
          streamUrl = `${this.baseUrl}/Videos/${itemId}/stream?static=true&MediaSourceId=${encodeURIComponent(mediaSourceId)}&api_key=${encodeURIComponent(this.token)}`
          playMethod = 'direct'
        }
      }
      sourceEvidence = readPlaybackSourceEvidence(data.MediaSources,streamUrl,this.baseUrl,'jellyfin',itemId,providerSessionId,this.deviceId,playMethod,this.token,opts.audioStreamIndex)
    }

    // Notify server that playback started so session dashboard and transcode tracking stay accurate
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
      serverType: 'jellyfin',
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
   * Cleanly reports playback stop and terminates any active server-side transcoding job.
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
          // Jellyfin treats a null position on a successful stop as completed.
          // Failed=true ends the session but skips user play-state mutation.
          // https://github.com/jellyfin/jellyfin/blob/master/Emby.Server.Implementations/Session/SessionManager.cs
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
   * Reports playback progress back to the Jellyfin server.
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
