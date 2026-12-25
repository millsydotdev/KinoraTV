import { findEpisode, movieById, nextEpisode as nextDemoEpisode, seriesById } from './catalog'
import { OPEN_MOVIES, OPEN_SERIES } from './openCatalogue'
import { channelById, programmeAt } from './channels'
import type { Channel, Episode, Movie, Programme, Series, TitleClassification } from './types'
import { parseCatchupIdentity } from '../lib/xtreamCatchupIdentity'
import { ownedXtreamStreamUrl } from '../lib/xtreamPlaybackRef'
import type { LocalEpisode, LocalMovie, LocalSeries, LocalSubtitleTrack } from '../lib/native'
import { mediaServerManager, type MediaServerEpisode } from '../lib/mediaServer'
import { findStalkerVodItem } from '../lib/stalker'
import { hasNonChildSourceClassification } from '../lib/kidsMode'
import { describeSavedVideo } from '../lib/downloadPlayback'

let globalLocalMovieFinder: ((id: string) => LocalMovie | undefined) | null = null
let globalLocalEpisodeFinder: ((id: string) => { episode: LocalEpisode; series: LocalSeries } | undefined) | null = null
let globalLocalSeriesFinder: ((id: string) => LocalSeries | undefined) | null = null
let globalRecordingFinder: ((id: string) => { id: string; title: string; channelName: string; durationSecs?: number } | undefined) | null = null
const mediaServerEpisodeCache = new Map<string, { serverId: string; seriesId: string; episode: MediaServerEpisode }>()

export function registerMediaServerEpisodes(
  serverId: string,
  seriesId: string,
  episodes: MediaServerEpisode[],
) {
  for (const episode of episodes) {
    mediaServerEpisodeCache.set(`${serverId}:${seriesId}/${episode.id}`, {
      serverId,
      seriesId,
      episode,
    })
  }
}

export interface NextUpEpisode {
  ref: string
  title: string
  code: string
}

/** Finds the next sequential episode in a registered Media Server series. */
export function findNextMediaServerEpisode(
  serverId: string,
  seriesId: string,
  currentEpisodeId: string,
): NextUpEpisode | undefined {
  const list: MediaServerEpisode[] = []
  for (const entry of mediaServerEpisodeCache.values()) {
    if (entry.serverId === serverId && entry.seriesId === seriesId) {
      list.push(entry.episode)
    }
  }
  if (list.length < 2) return undefined
  list.sort((a, b) => (a.seasonNumber - b.seasonNumber) || (a.episodeNumber - b.episodeNumber))
  const idx = list.findIndex((e) => e.id === currentEpisodeId)
  const next = idx >= 0 ? list[idx + 1] : undefined
  if (!next) return undefined
  return {
    ref: mediaServerEpisodeRef(serverId, seriesId, next.id),
    title: next.name,
    code: `S${next.seasonNumber}E${next.episodeNumber}`,
  }
}

/** Finds the next sequential episode in a Local Media series. */
export function findNextLocalEpisode(currentEpisodeId: string): NextUpEpisode | undefined {
  const found = globalLocalEpisodeFinder?.(currentEpisodeId)
  if (!found) return undefined
  const all = found.series.seasons
    .flatMap((s) => s.episodes)
    .slice()
    .sort((a, b) => (a.seasonNumber - b.seasonNumber) || (a.episodeNumber - b.episodeNumber))
  const idx = all.findIndex((e) => e.id === currentEpisodeId)
  const next = idx >= 0 ? all[idx + 1] : undefined
  if (!next) return undefined
  return {
    ref: localEpisodeRef(next.id),
    title: next.title || `Episode ${next.episodeNumber}`,
    code: `S${next.seasonNumber}E${next.episodeNumber}`,
  }
}

export interface PublicResourceLookupItem {
  id: string
  name: string
  description?: string
  category?: string
  subcategory?: string
  url?: string
  playbackUrl?: string
  playbackType?: string
  artworkUrl?: string
  provider?: string
}

let globalResourceFinder: ((id: string) => PublicResourceLookupItem | undefined) | null = null

export function registerLocalMediaLookups(
  findMovie: ((id: string) => LocalMovie | undefined) | null,
  findEpisode: ((id: string) => { episode: LocalEpisode; series: LocalSeries } | undefined) | null,
  findSeries?: ((id: string) => LocalSeries | undefined) | null,
) {
  globalLocalMovieFinder = findMovie
  globalLocalEpisodeFinder = findEpisode
  if (findSeries !== undefined) {
    globalLocalSeriesFinder = findSeries
  }
}

export function registerRecordingLookup(
  findRecording: ((id: string) => { id: string; title: string; channelName: string; durationSecs?: number } | undefined) | null,
) {
  globalRecordingFinder = findRecording
}

export function registerResourceLookup(
  findResource: ((id: string) => PublicResourceLookupItem | undefined) | null,
) {
  globalResourceFinder = findResource
}

export type Resolved =
  | { kind: 'movie'; ref: string; title: string; meta: string; art: string; artworkKey?: string | null; backdropArtworkKey?: string; focus: number; href: string; play: string; item: Movie | { name: string; year: number | null; artworkKey: string | null; extension: string; kidSafetySourceUnverified?: boolean }; streamUrl?: string | null; localSubtitles?: LocalSubtitleTrack[] }
  | { kind: 'series'; ref: string; title: string; meta: string; art: string; artworkKey?: string | null; backdropArtworkKey?: string; focus: number; href: string; play: string; item: Series | { name: string; year: number | null; artworkKey: string | null; titleClassification?: TitleClassification; kidSafetySourceUnverified?: boolean } }
  | { kind: 'episode'; ref: string; title: string; meta: string; art: string; artworkKey?: string | null; focus: number; href: string; play: string; item: Episode | { id: string; number: number; seasonNumber: number; title: string; plot: string | null; runtimeSeconds: number | null; extension: string; artworkKey: string | null }; series?: Series | { name: string; year: number | null; artworkKey: string | null; titleClassification?: TitleClassification; kidSafetySourceUnverified?: boolean }; streamUrl?: string | null; localSubtitles?: LocalSubtitleTrack[] }
  | { kind: 'channel'; ref: string; title: string; meta: string; art: string; focus: number; href: string; play: string; item: Channel }
  | { kind: 'recording'; ref: string; title: string; meta: string; art: string; focus: number; href: string; play: string; streamUrl: string; item: { id: string; title: string; channelName: string; durationSecs: number } }
  | { kind: 'catchup'; ref: string; title: string; meta: string; art: string; focus: number; href: string; play: string; streamUrl: string; item: { sourceId?: string; streamId?: string; channelId?: string; startTimestamp: number; durationMins: number; stopTimestamp?: number } }

export const movieRef = (id: string) => `movie:${id}`
export const seriesRef = (id: string) => `series:${id}`
export const downloadRef = (id: string, ext: string = 'mp4') => `download:${id}/video.${ext.replace(/^\./, '')}`
export const channelRef = (id: string) => `channel:${id}`
export const episodeRef = (seriesId: string, episodeId: string) => `episode:${seriesId}/${episodeId}`
export const recordingRef = (id: string) => `recording:${id}`
export const localMovieRef = (id: string) => `local-movie:${id}`
export const localSeriesRef = (id: string) => `local-series:${id}`
export const localEpisodeRef = (id: string) => `local-episode:${id}`
export const mediaServerMovieRef = (serverId: string, itemId: string) => `movie:ms:${serverId}:${itemId}`
export const mediaServerSeriesRef = (serverId: string, itemId: string) => `series:ms:${serverId}:${itemId}`
export const mediaServerEpisodeRef = (serverId: string, seriesId: string, episodeId: string) =>
  `episode:ms:${serverId}:${seriesId}/${episodeId}`
export const stalkerVodRef = (id: string) => `movie:stalker:${id}`
export const catchupRef = (sourceId: string, streamId: string, startTimestamp: number, durationMins: number,publication?:string) =>
  `catchup:xt:${sourceId}:${streamId}:${startTimestamp}:${durationMins}${publication?`:${publication}`:''}`
export const m3uCatchupRef = (channelId: string, startTimestamp: number, durationMins: number, stopTimestamp: number) =>
  `catchup:m3u:${channelId}:${startTimestamp}:${durationMins}:${stopTimestamp}`

export const runtimeLabel = (mins: number) => (mins >= 60 ? `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, '0')}m` : `${mins}m`)
export const episodeCode = (e: Episode | { number: number; seasonNumber?: number }) => {
  const season = 'season' in e ? e.season : (e.seasonNumber ?? 1)
  return `S${season} E${e.number}`
}

export function findNextEpisodeFromRef(ref: string): NextUpEpisode | undefined {
  if (ref.startsWith('local-episode:')) return findNextLocalEpisode(ref.slice('local-episode:'.length))

  if (ref.startsWith('episode:ms:')) {
    const value = ref.slice('episode:ms:'.length)
    const slash = value.indexOf('/')
    if (slash <= 0) return undefined
    const identity = value.slice(0, slash)
    const separator = identity.indexOf(':')
    if (separator <= 0 || separator === identity.length - 1) return undefined
    return findNextMediaServerEpisode(identity.slice(0, separator), identity.slice(separator + 1), value.slice(slash + 1))
  }

  if (!ref.startsWith('episode:')) return undefined
  const value = ref.slice('episode:'.length)
  const slash = value.indexOf('/')
  if (slash <= 0 || slash === value.length - 1) return undefined
  const seriesId = value.slice(0, slash)
  const found = findEpisode(seriesId, value.slice(slash + 1))
  if (!found) return undefined
  const episode = nextDemoEpisode(found.series, found.episode)
  return episode
    ? { ref: episodeRef(seriesId, episode.id), title: episode.title, code: episodeCode(episode) }
    : undefined
}

/** `findChannel` and `at` default to the demonstration catalogue; screens pass the store's catalogue and guide. */
export function resolve(
  ref: string, now = Date.now(), findChannel: (id: string) => Channel | undefined = channelById,
  at: (c: Channel, t: number) => Programme | undefined = programmeAt,
  titles = true,
  findXtreamMovie?: (sourceId: string, id: string) => { name: string; year: number | null; artworkKey: string | null; backdropArtworkKey?: string; extension: string; playbackPublication?:string } | undefined,
  findXtreamSeries?: (sourceId: string, id: string) => { name: string; year: number | null; artworkKey: string | null; backdropArtworkKey?: string } | undefined,
  findXtreamEpisode?: (sourceId: string, seriesId: string, episodeId: string) => { id: string; number: number; seasonNumber: number; title: string; plot: string | null; runtimeSeconds: number | null; extension: string; artworkKey: string | null; playbackPublication?:string; parentSeries?:string;detailPublication?:string } | undefined,
): Resolved | undefined {
  const colonIndex = ref.indexOf(':')
  const kind = colonIndex >= 0 ? ref.slice(0, colonIndex) : ref
  const rest = colonIndex >= 0 ? ref.slice(colonIndex + 1) : ''
  const isXtream = rest.startsWith('xt:')
  const isMediaServer = rest.startsWith('ms:')
  const isStalkerVod = rest.startsWith('stalker:')
  const isOpenMedia = OPEN_MOVIES.some((m) => m.id === rest) || OPEN_SERIES.some((s) => rest.startsWith(s.id + '/') || s.id === rest)
  if (!titles && kind !== 'channel' && kind !== 'recording' && kind !== 'download' && kind !== 'catchup' && kind !== 'local-movie' && kind !== 'local-series' && kind !== 'local-episode' && kind !== 'res' && kind !== 'resource' && !isXtream && !isMediaServer && !isStalkerVod && !isOpenMedia) return undefined // fictional titles are hidden next to real playlists
  const play = `/watch/${encodeURIComponent(ref)}`
  if (kind === 'res' || kind === 'resource') {
    const cleanId = rest.replace(/^res:/, '')
    const resItem = globalResourceFinder?.(cleanId) ?? globalResourceFinder?.(rest)
    if (resItem?.category === 'education') return undefined // Lessons use the owned Education playback route.
    if (resItem) {
      return {
        kind: 'movie',
        ref,
        title: resItem.name,
        meta: [resItem.provider, resItem.category].filter(Boolean).join(' · ') || 'Public Media Resource',
        art: resItem.artworkUrl ?? '',
        focus: 50,
        href: `/movies/${encodeURIComponent(ref)}`,
        play,
        streamUrl: resItem.playbackUrl || resItem.url || null,
        item: {
          kind: 'movie',
          id: resItem.id,
          title: resItem.name,
          year: 2026,
          runtime: 90,
          genres: [resItem.category ?? 'Archive', resItem.subcategory ?? 'Film'].filter(Boolean),
          tagline: resItem.provider ?? 'Verified Public Media',
          synopsis: resItem.description ?? 'Verified public stream from open discovery catalogue.',
          art: resItem.artworkUrl ?? '',
          focus: 50,
          added: new Date().toISOString(),
          audio: ['Original stereo'],
          subtitles: [],
        },
      }
    }
  }
  if (kind === 'local-movie') {
    const movie = globalLocalMovieFinder?.(rest)
    return {
      kind: 'movie',
      ref,
      title: movie?.title ?? 'Local Film',
      meta: movie ? `${movie.resolution ?? 'HD'} · Local Media` : 'Local Media Library',
      art: movie?.artPath ?? '',
      focus: 50,
      href: `/movies/${encodeURIComponent(ref)}`,
      play,
      streamUrl: `kstream://localhost/local/${rest}/stream`,
      localSubtitles: movie?.subtitles,
      item: {
        kind: 'movie',
        id: rest,
        title: movie?.title ?? 'Local Film',
        year: movie?.year ?? 2026,
        runtime: movie?.durationSecs ? Math.round(movie.durationSecs / 60) : 120,
        genres: ['Local Media'],
        tagline: movie?.edition ?? 'Personal Media Library',
        synopsis: 'Local media file streamed directly from personal storage.',
        art: movie?.artPath ?? '',
        focus: 50,
        added: movie?.discoveredAt ? new Date(movie.discoveredAt * 1000).toISOString() : new Date().toISOString(),
        audio: ['Original'],
        subtitles: [],
      },
    }
  }
  if (kind === 'local-series') {
    const s = globalLocalSeriesFinder?.(rest)
    const epCount = s ? s.seasons.reduce((acc, sn) => acc + sn.episodes.length, 0) : 0
    return {
      kind: 'series',
      ref,
      title: s?.title ?? 'Local Series',
      meta: s ? `${s.seasons.length} season${s.seasons.length === 1 ? '' : 's'} · ${epCount} episode${epCount === 1 ? '' : 's'} · Local Media` : 'Local Media Library',
      art: s?.artPath ?? '',
      focus: 50,
      href: `/series/${encodeURIComponent(ref)}`,
      play: `/series/${encodeURIComponent(ref)}`,
      item: {
        kind: 'series',
        id: rest,
        title: s?.title ?? 'Local Series',
        years: s?.year ? String(s.year) : 'Local',
        genres: ['Local Media'],
        tagline: 'Personal Media Library',
        synopsis: 'Local TV series stored on personal media drives.',
        art: s?.artPath ?? '',
        posterUrl: s?.artPath ?? undefined,
        backdropUrl: s?.backdropPath ?? undefined,
        focus: 50,
        added: new Date().toISOString(),
        seasons: (s?.seasons ?? []).map((sn) =>
          sn.episodes.map((e) => ({
            id: e.id,
            seriesId: rest,
            number: e.episodeNumber,
            season: sn.seasonNumber,
            title: e.title ?? `Episode ${e.episodeNumber}`,
            synopsis: '',
            runtime: e.durationSecs ? Math.round(e.durationSecs / 60) : 45,
            still: e.artPath ?? '',
            stillFocus: 50,
          })),
        ),
      },
    }
  }
  if (kind === 'local-episode') {
    const epData = globalLocalEpisodeFinder?.(rest)
    const ep = epData?.episode
    const series = epData?.series
    return {
      kind: 'episode',
      ref,
      title: ep?.title ?? 'Local Episode',
      meta: series ? `${series.title} · S${ep?.seasonNumber ?? 1} E${ep?.episodeNumber ?? 1}` : 'Local Series',
      art: ep?.artPath ?? series?.artPath ?? '',
      focus: 50,
      href: series ? `/series/${encodeURIComponent(localSeriesRef(series.id))}` : `/series/${encodeURIComponent(ref)}`,
      play,
      streamUrl: `kstream://localhost/local/${rest}/stream`,
      localSubtitles: ep?.subtitles,
      item: {
        seriesId: series?.id ?? 'local',
        season: ep?.seasonNumber ?? 1,
        id: rest,
        number: ep?.episodeNumber ?? 1,
        title: ep?.title ?? 'Local Episode',
        synopsis: 'Local series episode streamed directly from personal storage.',
        runtime: ep?.durationSecs ? Math.round(ep.durationSecs / 60) : 45,
        still: ep?.artPath ?? '',
        stillFocus: 50,
      },
      series: series ? {
        kind: 'series',
        id: series.id,
        title: series.title,
        years: series.year ? String(series.year) : '2026',
        genres: ['Local Media'],
        tagline: 'Local Series',
        synopsis: 'Local series streamed directly from personal storage.',
        art: series.artPath ?? '',
        posterUrl: series.artPath ?? undefined,
        backdropUrl: series.backdropPath ?? undefined,
        focus: 50,
        added: new Date().toISOString(),
        seasons: series.seasons.map((sn) =>
          sn.episodes.map((e) => ({
            id: e.id,
            seriesId: series.id,
            number: e.episodeNumber,
            season: sn.seasonNumber,
            title: e.title ?? `Episode ${e.episodeNumber}`,
            synopsis: '',
            runtime: e.durationSecs ? Math.round(e.durationSecs / 60) : 45,
            still: e.artPath ?? '',
            stillFocus: 50,
          })),
        ),
      } : undefined,
    }
  }
  if (kind === 'recording') {
    const rec = globalRecordingFinder?.(rest)
    return {
      kind,
      ref,
      title: rec?.title ?? 'DVR Recording',
      meta: rec ? `${rec.channelName} · Recorded broadcast` : 'Recorded broadcast',
      art: '',
      focus: 50,
      href: '/recordings',
      play,
      streamUrl: `kstream://localhost/dvr/${rest}/playlist.m3u8`,
      item: { id: rest, title: rec?.title ?? 'DVR Recording', channelName: rec?.channelName ?? 'Live TV', durationSecs: rec?.durationSecs ?? 3600 },
    }
  }
  if (kind === 'download') return describeSavedVideo(ref)
  if (kind === 'catchup') {
    const parts = rest.split(':')
    const subkind = parts[0]
    if (subkind === 'm3u') {
      const [, channelId = '', startStr = '0', durStr = '60', stopStr = '0'] = parts
      const start = parseInt(startStr, 10) || 0
      const dur = parseInt(durStr, 10) || 60
      const stop = parseInt(stopStr, 10) || (start + dur * 60)
      const ch = findChannel ? findChannel(channelId) : undefined
      const title = ch ? `${ch.cleanName || ch.name} (Catch-up)` : 'Catch-up Programme'
      const query = new URLSearchParams()
      if (ch?.streamUrl) query.set('url', ch.streamUrl)
      if (ch?.catchupType) query.set('type', ch.catchupType)
      if (ch?.catchupSource) query.set('source', ch.catchupSource)
      query.set('start', String(start))
      query.set('dur', String(dur))
      query.set('stop', String(stop))
      return {
        kind,
        ref,
        title,
        meta: 'Past broadcast',
        art: ch?.logoUrl ?? '',
        focus: 50,
        href: '/live',
        play,
        streamUrl: `catchup://m3u/?${query.toString()}`,
        item: {
          channelId,
          startTimestamp: start,
          durationMins: dur,
          stopTimestamp: stop,
        },
      }
    }
    const selection=parseCatchupIdentity(ref)
    if(!selection)return undefined
    // Metadata only. Player must obtain explicit fresh native admission; a
    // stored history/deep link never carries the actual transport capability.
    return {
      kind,ref,title:'Catch-up Programme',meta:'Past broadcast',art:'',focus:50,
      href:play,play,streamUrl:'',
      item:{sourceId:selection.sourceId,streamId:selection.streamId,
        startTimestamp:selection.startTimestamp,durationMins:selection.durationMins},
    }
  }
  if (kind === 'movie') {
    if (isStalkerVod) {
      const vodId = rest.slice('stalker:'.length)
      const vod = findStalkerVodItem(vodId)
      if (vod) {
        return {
          kind,
          ref,
          title: vod.name,
          meta: [vod.year ? String(vod.year) : null, vod.portalName].filter(Boolean).join(' · '),
          art: vod.poster ?? '',
          focus: 50,
          href: '/movies',
          play,
          streamUrl: vod.streamUrl,
          item: { name:vod.name,year:vod.year,artworkKey:null,extension:'',kidSafetySourceUnverified:true },
        }
      }
      return undefined
    }
    if (isMediaServer) {
      const [, serverId = '', ...idParts] = rest.split(':')
      const itemId = idParts.join(':')
      const msItem = mediaServerManager.getCachedItems(serverId).find((it) => it.id === itemId && it.serverId === serverId && it.kind === 'movie')
      if (msItem) {
        const accessIssue = mediaServerManager.getCatalogueAccessIssue(serverId)
        const runtimeMins = msItem.durationMs ? Math.max(1, Math.round(msItem.durationMs / 60_000)) : 120
        const serverName = mediaServerManager.loadServers().find((s) => s.id === serverId)?.name ?? msItem.serverType.toUpperCase()
        return {
          kind,
          ref,
          title: msItem.title,
          meta: [msItem.year ? String(msItem.year) : null, runtimeLabel(runtimeMins), serverName].filter(Boolean).join(' · '),
          art: msItem.posterUrl ?? '',
          focus: 50,
          href: `/movies/${encodeURIComponent(rest)}`,
          play: accessIssue ? `/movies/${encodeURIComponent(rest)}` : play,
          streamUrl: accessIssue ? null : `mediaserver://${encodeURIComponent(serverId)}/${encodeURIComponent(itemId)}`,
          item: {
            kind: 'movie',
            id: rest,
            title: msItem.title,
            year: msItem.year ?? new Date().getFullYear(),
            runtime: runtimeMins,
            genres: [serverName],
            // Community votes are not certificates. Keep the existing unrated gate active
            // and preserve prior denials for malformed cached votes that resembled adult codes.
            certificate: undefined,
            ...(['12A', '15', '18'].includes(msItem.rating ?? '') || hasNonChildSourceClassification(msItem.sourceClassification)
              ? { kidSafetySourceUnverified: true } : {}),
            ...(msItem.sourceClassification ? {
              titleClassification: { ...msItem.sourceClassification, origin: 'source-reported' as const },
            } : {}),
            tagline: `${msItem.serverType.charAt(0).toUpperCase()}${msItem.serverType.slice(1)} · ${serverName}`,
            synopsis: msItem.overview || 'Streamed from your personal media server.',
            art: msItem.posterUrl ?? '',
            posterUrl: msItem.posterUrl ?? undefined,
            backdropUrl: msItem.backdropUrl ?? undefined,
            focus: 50,
            added: new Date().toISOString(),
            audio: [msItem.audioCodec ? msItem.audioCodec.toUpperCase() : 'Original'],
            subtitles: [],
            ...(msItem.chapters ? { chapters: msItem.chapters } : {}),
          },
        }
      }
    }
    if (isXtream && findXtreamMovie) {
      const [, sourceId = '', localId = ''] = rest.split(':')
      const paired = sourceId === 'kinora-server'
      // The connected server publishes its own full media reference, often
      // 'provider-id:item-id'. Pass it intact to the existing LAN proxy.
      const idStr = paired ? rest.slice('xt:kinora-server:'.length) : localId
      const m = findXtreamMovie(sourceId, idStr)
      if (m) {
        const sourceLabel = paired ? 'Kinora Server' : 'Provider catalogue'
        return {
          kind, ref, title: m.name, meta: m.year ? `${m.year} · ${paired ? sourceLabel : 'Provider'}` : sourceLabel,
          art: '', artworkKey: m.artworkKey, backdropArtworkKey: m.backdropArtworkKey, focus: 50, href: `/movies/${encodeURIComponent(rest)}`, play,
          item: m,
          streamUrl: paired ? `client-sync-media://${idStr}` : ownedXtreamStreamUrl(sourceId,'movie',idStr,m.playbackPublication,m.extension),
        }
      }
    }
    const m = movieById(rest)
    return m && { kind, ref, title: m.title, meta: `${m.year} · ${runtimeLabel(m.runtime)}`, art: m.art, focus: m.focus, href: `/movies/${m.id}`, play, item: m }
  }
  if (kind === 'series') {
    if (isMediaServer) {
      const [, serverId = '', ...idParts] = rest.split(':')
      const itemId = idParts.join(':')
      const msItem = mediaServerManager.getCachedItems(serverId).find((it) => it.id === itemId && it.serverId === serverId && it.kind === 'series')
      if (msItem) {
        const serverName = mediaServerManager.loadServers().find((s) => s.id === serverId)?.name ?? msItem.serverType.toUpperCase()
        return {
          kind,
          ref,
          title: msItem.title,
          meta: [msItem.year ? String(msItem.year) : null, serverName].filter(Boolean).join(' · '),
          art: msItem.posterUrl ?? '',
          focus: 50,
          href: `/series/${encodeURIComponent(rest)}`,
          play: `/series/${encodeURIComponent(rest)}`,
          item: {
            name: msItem.title, year: msItem.year ?? null, artworkKey: null,
            ...(msItem.sourceClassification ? {
              titleClassification: { ...msItem.sourceClassification, origin: 'source-reported' as const },
            } : {}),
            ...(hasNonChildSourceClassification(msItem.sourceClassification) ? { kidSafetySourceUnverified: true } : {}),
          },
        }
      }
    }
    if (isXtream && findXtreamSeries) {
      const [, sourceId = '', localId = ''] = rest.split(':')
      const paired = sourceId === 'kinora-server'
      const idStr = paired ? rest.slice('xt:kinora-server:'.length) : localId
      const s = findXtreamSeries(sourceId, idStr)
      if (s) {
        const sourceLabel = paired ? 'Kinora Server' : 'Provider catalogue'
        return {
          kind, ref, title: s.name, meta: s.year ? `${s.year} · ${paired ? sourceLabel : 'Provider'}` : sourceLabel,
          art: '', artworkKey: s.artworkKey, backdropArtworkKey: s.backdropArtworkKey, focus: 50, href: `/series/${encodeURIComponent(rest)}`, play: `/series/${encodeURIComponent(rest)}`,
          item: s,
        }
      }
    }
    const s = seriesById(rest)
    return s && { kind, ref, title: s.title, meta: `${s.seasons.length} season${s.seasons.length > 1 ? 's' : ''}`, art: s.art, focus: s.focus, href: `/series/${s.id}`, play, item: s }
  }
  if (kind === 'episode') {
    if (isMediaServer) {
      const withoutPrefix = rest.slice('ms:'.length)
      const slashIdx = withoutPrefix.indexOf('/')
      if (slashIdx > 0) {
        const seriesPart = withoutPrefix.slice(0, slashIdx)
        const episodeId = withoutPrefix.slice(slashIdx + 1)
        const colonIdx = seriesPart.indexOf(':')
        const serverId = colonIdx >= 0 ? seriesPart.slice(0, colonIdx) : ''
        const seriesId = colonIdx >= 0 ? seriesPart.slice(colonIdx + 1) : ''
        const cachedEp = mediaServerEpisodeCache.get(`${serverId}:${seriesId}/${episodeId}`)?.episode
        const msSeries = mediaServerManager.getCachedItems(serverId).find((it) => it.id === seriesId && it.serverId === serverId && it.kind === 'series')
        if (!msSeries) return undefined
        const accessIssue = mediaServerManager.getCatalogueAccessIssue(serverId)
        const runtimeMins = cachedEp?.durationMs ? Math.max(1, Math.round(cachedEp.durationMs / 60_000)) : 45
        const seasonNumber = cachedEp?.seasonNumber ?? 1
        const epNumber = cachedEp?.episodeNumber ?? 1
        return {
          kind,
          ref,
          title: cachedEp?.name ?? 'Media Server Episode',
          meta: `${msSeries?.title ?? 'Series'} · S${seasonNumber} E${epNumber}`,
          art: cachedEp?.stillUrl ?? '',
          focus: 50,
          href: `/series/${encodeURIComponent(`ms:${serverId}:${seriesId}`)}?season=${seasonNumber}`,
          play: accessIssue ? `/series/${encodeURIComponent(`ms:${serverId}:${seriesId}`)}?season=${seasonNumber}` : play,
          streamUrl: accessIssue ? null : `mediaserver://${encodeURIComponent(serverId)}/${encodeURIComponent(episodeId)}`,
          item: {
            seriesId: `ms:${serverId}:${seriesId}`,
            season: seasonNumber,
            id: episodeId,
            number: epNumber,
            title: cachedEp?.name ?? `Episode ${epNumber}`,
            synopsis: cachedEp?.overview ?? 'Streamed from your personal media server.',
            runtime: runtimeMins,
            still: cachedEp?.stillUrl ?? '',
            stillFocus: 50,
            ...(cachedEp?.chapters ? { chapters: cachedEp.chapters } : {}),
          },
          series: {
            name: msSeries.title, year: msSeries.year ?? null, artworkKey: null,
            ...(msSeries.sourceClassification ? {
              titleClassification: { ...msSeries.sourceClassification, origin: 'source-reported' as const },
            } : {}),
            ...(hasNonChildSourceClassification(msSeries.sourceClassification) ? { kidSafetySourceUnverified: true } : {}),
          },
        }
      }
    }
    // Paired catalogue does not publish or authorize individual series episodes.
    if (rest.startsWith('xt:kinora-server:')) return undefined
    if (isXtream && findXtreamEpisode) {
      const withoutPrefix = rest.slice('xt:'.length)
      const [seriesPart = '', episodeId = ''] = withoutPrefix.split('/')
      const [sourceId = '', seriesId = ''] = seriesPart.split(':')
      const ep = findXtreamEpisode(sourceId, seriesId, episodeId)
      const s = findXtreamSeries ? findXtreamSeries(sourceId, seriesId) : undefined
      if (ep) {
        return {
          kind, ref, title: s ? s.name : 'Series', meta: `S${ep.seasonNumber} E${ep.number} · ${ep.title}`,
          art: '', artworkKey: ep.artworkKey, focus: 50,
          href: `/series/${encodeURIComponent(`xt:${sourceId}:${seriesId}`)}?season=${ep.seasonNumber}`, play,
          item: ep, series: s,
          streamUrl: ownedXtreamStreamUrl(sourceId,'series',episodeId,ep.playbackPublication,ep.extension,ep.parentSeries===seriesId&&ep.detailPublication?{parentSeries:seriesId,detailPublication:ep.detailPublication}:undefined),
        }
      }
    }
    const [sid = '', eid = ''] = rest.split('/')
    const f = findEpisode(sid, eid)
    return f && {
      kind, ref, title: f.series.title, meta: `${episodeCode(f.episode)} · ${f.episode.title}`, art: f.episode.still, focus: f.episode.stillFocus,
      href: `/series/${sid}?season=${f.episode.season}`, play, item: f.episode, series: f.series,
    }
  }
  if (kind === 'channel') {
    const c = findChannel(rest)
    const p = c && at(c, now)
    return c && { kind, ref, title: c.name, meta: p ? `Now: ${p.title}` : c.categories.join(' · '), art: p?.art ?? '', focus: 50, href: `/live?channel=${c.id}`, play: `/live?channel=${c.id}`, item: c }
  }
  return undefined
}
