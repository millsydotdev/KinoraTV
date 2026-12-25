import { cataloguePublisherLabel } from '../data/cataloguePublisher'
import type { Movie, Series, Channel, Programme, XtreamTitle } from '../data/types'
import type { MediaResource } from '../data/personalLibrary'
import type { MediaServerItem } from './mediaServer'
import type { LocalLibrary, LocalMediaCatalogue } from './native'
import type { StalkerVodEntry } from './stalker'
import type { Library } from '../state/store'
import type { Resolved } from '../data/refs'
import { mediaServerMovieRef, mediaServerSeriesRef, movieRef, seriesRef, channelRef, stalkerVodRef, localMovieRef, localEpisodeRef } from '../data/refs'
import { OPEN_MOVIES, OPEN_SERIES } from '../data/openCatalogue'
import { continueWatching } from './library'
import { isResourceKidSafe, isMediaServerItemKidSafe, isRefKidSafe, filterKidSafeChannels, filterKidSafeTitles, filterKidSafeXtreamTitles } from './kidsMode'
import {
  selectFeaturedSlides,
  hasGenuineProgrammeArt,
  isValidProgrammeTitle,
  type FeaturedSlide,
} from './featuredSelection'
import { computeRecommendations, type RecommendationResults } from './recommendations'
import { mediaServerManager } from './mediaServer'
import { loadStalkerVodItems, currentStalkerVodEntry } from './stalker'
import type { TechnicalFormat } from '../components/TechnicalBadges'
import { PARENT_GENRES, type GenreDefinition } from '../data/genreTaxonomy'
import { classifyMovie, classifySeries, classifyChannel } from './genreClassifier'
import { isHomeArchiveSource } from './homeArchiveSource'
import { canLinkRadioStation } from './radioStationLinks'

export type { FeaturedSlide } from './featuredSelection'

export interface HomeFeedInputs {
  now: number
  demoTitles: boolean
  isKidsMode: boolean
  library: Library
  channels: Channel[]
  findChannel: (id: string) => Channel | undefined
  programmeAt: (c: Channel, t: number) => Programme | undefined
  nextProgramme: (c: Channel, t: number) => Programme | undefined
  allMovies: Movie[]
  allSeries: Series[]
  xtreamCatalogue: {
    movies: XtreamTitle[]
    series: XtreamTitle[]
  }
  mediaLibrary: {
    allResources: MediaResource[]
    isSourceEnabled?: (resourceId: string) => boolean
    mySources: Array<{ resource: MediaResource }>
  }
  localCatalogue?: any
  /** Only the current checked folder and catalogue snapshots, never a retained result after a failed read. */
  localResumeAuthority?: {
    catalogue: Pick<LocalMediaCatalogue, 'movies' | 'series'>
    libraries: readonly Pick<LocalLibrary, 'id' | 'folders'>[]
  }
  mediaServerItems?: MediaServerItem[]
  stalkerVodItems?: StalkerVodEntry[]
  userPreferences?: {
    ratings?: Record<string, any>
    dislikeFeedback?: Record<string, any>
    hiddenItems?: string[]
    cardDensity?: 'compact' | 'comfortable' | 'spacious'
    timeFormat?: '12h' | '24h'
  }
  prefsTimeFormat?: '12h' | '24h'
}

export type ContinueWatchingItem = Resolved & {
  progress: number
  secondsLeft: number
  remainingFormatted: string
}

export interface LiveChannelFeedItem {
  channel: Channel
  now?: Programme
  next?: Programme
  progress: number
  remainingMinutes: number
  remainingFormatted: string
  isGenuineArt: boolean
}

export interface MovieFeedItem {
  id: string
  ref: string
  title: string
  to: string
  art?: string
  artworkKey?: string | null
  year?: number | string
  genres: string[]
  line?: string
  badges?: TechnicalFormat[]
  isXtream?: boolean
  sourceLabel?: string
}

export interface SeriesFeedItem {
  id: string
  ref: string
  title: string
  to: string
  art?: string
  artworkKey?: string | null
  year?: number | string
  genres: string[]
  seasonsCount?: number
  line?: string
  isXtream?: boolean
  sourceLabel?: string
}

export interface CulturalVaultItem {
  id: string
  ref: string
  title: string
  to: string
  art?: string
  provider: string
  subcategory: string
  line: string
  year?: string
  category: 'movies' | 'series' | 'archive'
}

export interface AudioFeedItem {
  resource: MediaResource
  isPlaying: boolean
}

export interface HomeFeedData {
  featuredSlides: FeaturedSlide[]
  continueWatching: ContinueWatchingItem[]
  liveChannels: LiveChannelFeedItem[]
  movies: MovieFeedItem[]
  series: SeriesFeedItem[]
  personalServerCounts: { movies: number; series: number }
  culturalVault: CulturalVaultItem[]
  audioItems: MediaResource[]
  favouriteChannels: Channel[]
  recommendations: RecommendationResults
  masterRecommendations: Array<{
    ref: string
    to: string
    title: string
    art: string
    focus: number
    badges: TechnicalFormat[]
    reason?: string
  }>
  recentlyAdded: Array<Movie | Series>
  exploreGenres: Array<{ genre: GenreDefinition; count: number }>
}

/** The Home widget counts catalogue entries, not carousel cards or playable sessions. */
export function countHomePersonalServerVideo(
  items: readonly MediaServerItem[],
  { demoTitles, isKidsMode }: { demoTitles: boolean; isKidsMode: boolean },
) {
  const movies = new Set<string>()
  const series = new Set<string>()
  if (!demoTitles) {
    for (const item of items) {
      if (item.kind !== 'movie' && item.kind !== 'series') continue
      if (isKidsMode && !isMediaServerItemKidSafe(item)) continue
      const exactOwnerItem = JSON.stringify([item.serverId, item.id])
      ;(item.kind === 'movie' ? movies : series).add(exactOwnerItem)
    }
  }
  return { movies: movies.size, series: series.size }
}

/** Format remaining seconds into a concise display string. */
export function formatRemainingTime(seconds: number): string {
  const totalMins = Math.max(1, Math.round(seconds / 60))
  const h = Math.floor(totalMins / 60)
  const m = totalMins % 60
  if (h > 0) {
    return `${h}h ${String(m).padStart(2, '0')}m left`
  }
  return `${m}m left`
}

/**
 * Extract a 4-digit release year from a title string or explicit year parameter.
 */
export function extractReleaseYear(title: string, explicitYear?: number | string | null): string | undefined {
  if (explicitYear !== undefined && explicitYear !== null && explicitYear !== '') {
    const str = String(explicitYear).trim()
    const match = str.match(/\b(19\d\d|20\d\d)\b/)
    if (match) return match[1]
    if (/^\d{4}$/.test(str)) return str
  }
  const match = title.match(/\b(19\d\d|20\d\d)\b/)
  return match ? match[1] : undefined
}

/** Normalize title strings for fuzzy deduplication comparison. */
export function normalizeTitleForDedupe(title: string): string {
  if (!title) return ''
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim()
}

export interface MediaIdentityOptions {
  title: string
  year?: number | string | null
  kind?: 'movie' | 'series' | 'episode' | 'channel' | 'recording' | 'audio'
  canonicalId?: string
  sourceId?: string
  streamId?: string
  edition?: string
  season?: number
  episode?: number
  director?: string
}

/** Extract recognized edition or remaster tags from a title string. */
export function extractEditionTag(title: string): string | undefined {
  if (!title) return undefined
  const match = title.match(
    /\b(director'?s cut|extended cut|extended edition|remastered|4k remaster|unrated|special edition|theatrical cut|final cut|redux|anniversary edition)\b/i,
  )
  return match ? match[1]?.toLowerCase().replace(/[^a-z0-9]/g, '') : undefined
}

/**
 * Primary identity hierarchy for media content items:
 * 1. Stable canonical identifier where available (e.g. tmdb:123, imdb:tt123, canonical UUID).
 * 2. Provider and source identifiers with reliable mapping.
 * 3. Content type and meaningful metadata (kind, edition, season/episode, director).
 * 4. Normalised title and release year fallback.
 */
export function getMediaContentIdentity(options: MediaIdentityOptions): string {
  const { title, year, kind, canonicalId, edition, season, episode, director } = options
  if (!title || !title.trim()) return ''

  const detectedEdition = edition
    ? edition.toLowerCase().replace(/[^a-z0-9]/g, '')
    : extractEditionTag(title)

  // 1. Stable Canonical Identifier
  if (canonicalId && canonicalId.trim()) {
    const cleanCanon = canonicalId.trim().toLowerCase()
    let key = `canon:${cleanCanon}`
    if (season !== undefined && episode !== undefined) {
      key += `:s${season}e${episode}`
    }
    if (detectedEdition) {
      key += `:${detectedEdition}`
    }
    return key
  }

  // 2. Meaningful Metadata (edition, episode, director) and Normalised Title / Year Fallback
  const parsedYear = extractReleaseYear(title, year)
  const cleanTitle = title
    .replace(/\b(19\d\d|20\d\d)\b/g, '')
    .replace(
      /\b(director'?s cut|extended cut|extended edition|remastered|4k remaster|unrated|special edition|theatrical cut|final cut|redux|anniversary edition)\b/gi,
      '',
    )
    .replace(/[()[\]{}]/g, '')
    .trim()
  const norm = normalizeTitleForDedupe(cleanTitle || title)
  if (!norm) return ''

  const prefix = kind ? `${kind}:` : ''
  let result = parsedYear ? `${prefix}${norm}_${parsedYear}` : `${prefix}${norm}`

  if (director && director.trim()) {
    result += `_dir:${normalizeTitleForDedupe(director)}`
  }

  if (detectedEdition) {
    result += `_${detectedEdition}`
  }

  if (season !== undefined && episode !== undefined) {
    result += `_s${season}e${episode}`
  }

  return result
}

/**
 * Generate a compound deduplication key that prevents accidental removal of
 * legitimate titles (e.g. different release years, alternate editions or remasters),
 * while cleanly eliminating genuine duplicates across sources.
 */
export function getMediaDedupeKey(
  title: string,
  year?: number | string | null,
  kind?: 'movie' | 'series' | 'episode' | 'channel' | 'recording' | 'audio',
  options?: Partial<MediaIdentityOptions>,
): string {
  return getMediaContentIdentity({
    title,
    year,
    kind,
    ...options,
  })
}

/**
 * Pure data preparation and global deduplication pipeline for the Kinora Home feed.
 * Ensures strict deduplication across rails so no media item repeats on screen.
 */
export function buildHomeFeed(inputs: HomeFeedInputs): HomeFeedData {
  const {
    now,
    demoTitles,
    isKidsMode,
    library,
    channels,
    findChannel,
    programmeAt,
    nextProgramme,
    allMovies,
    allSeries,
    xtreamCatalogue,
    localCatalogue,
    mediaLibrary,
    userPreferences,
    prefsTimeFormat = '24h',
  } = inputs

  const ratings = userPreferences?.ratings ?? {}
  const dislikeFeedback = userPreferences?.dislikeFeedback ?? {}
  const hiddenItems = userPreferences?.hiddenItems ?? []
  const timeFormat = userPreferences?.timeFormat ?? prefsTimeFormat

  // Filter content by kids mode safety
  const safeMovies = filterKidSafeTitles(allMovies, isKidsMode)
  const safeSeries = filterKidSafeTitles(allSeries, isKidsMode)
  const safeXtreamMovies = filterKidSafeXtreamTitles(xtreamCatalogue.movies, isKidsMode)
  const safeXtreamSeries = filterKidSafeXtreamTitles(xtreamCatalogue.series, isKidsMode)
  const safeChannels = filterKidSafeChannels(channels, isKidsMode).filter(
    (c) => !hiddenItems.includes(channelRef(c.id)),
  )

  // Tracking sets for global deduplication
  const seenRefs = new Set<string>()
  const seenDedupeKeys = new Set<string>()
  const seenSeriesTitles = new Set<string>()

  // 1. Featured Hero Slides
  const featuredSlides = selectFeaturedSlides({
    now,
    demoTitles,
    isKidsMode,
    demoMovies: safeMovies,
    demoSeries: safeSeries,
    channels: safeChannels,
    programmeAt,
    xtreamCatalogue,
    stalkerVodItems: inputs.stalkerVodItems?.filter(item=>!hiddenItems.includes(stalkerVodRef(item.id))),
    mediaLibrary:
      mediaLibrary.mySources.length > 0
        ? mediaLibrary.mySources.map((s) => s.resource).filter(resource => mediaLibrary.isSourceEnabled?.(resource.id) !== false)
        : mediaLibrary.allResources.filter(resource => mediaLibrary.isSourceEnabled?.(resource.id) !== false),
    favourites: library.favourites,
    timeFormat,
  })

  // Register hero items in deduplication sets so lower rails don't repeat the hero
  if (featuredSlides.length > 0 && featuredSlides[0]) {
    const primaryHero = featuredSlides[0]
    seenRefs.add(primaryHero.ref)
    const hKey = getMediaDedupeKey(primaryHero.title, primaryHero.yearOrYears, primaryHero.kind === 'series' ? 'series' : 'movie')
    if (hKey) seenDedupeKeys.add(hKey)
    if (primaryHero.kind === 'series') {
      const sNorm = normalizeTitleForDedupe(primaryHero.title)
      if (sNorm) seenSeriesTitles.add(sNorm)
    }
  }

  // 2. Continue Watching (strictly genuine playback progress only, including Xtream VOD)
  const findXtMovie = (sourceId: string, id: string) =>
    safeXtreamMovies.find((m) => m.sourceId === sourceId && m.id === id)
  const findXtSeries = (sourceId: string, id: string) =>
    safeXtreamSeries.find((s) => s.sourceId === sourceId && s.id === id)
  const rawResume = continueWatching(library, demoTitles, findXtMovie, findXtSeries)
  const safeResume = isKidsMode
    ? rawResume.filter((item) => {
        const findTitle = (id: string) => allMovies.find((m) => m.id === id) ?? allSeries.find((s) => s.id === id)
        return isRefKidSafe(item.ref, true, findChannel, findTitle)
      })
    : rawResume

  // The general resolver can intentionally represent a missing local title. A quick
  // play action needs a current, exact indexed occurrence and its configured owner.
  const wantedLocalResume = new Set(safeResume.filter(item => /^local-(movie|episode|series):/.test(item.ref)).map(item => item.ref))
  const localResume = new Map<string, Pick<Resolved, 'title' | 'meta' | 'art'> | null>()
  if (!demoTitles && !isKidsMode && wantedLocalResume.size && inputs.localResumeAuthority) {
    const { catalogue, libraries } = inputs.localResumeAuthority
    const activeOwners = new Set(libraries.filter(folder => folder.folders.length > 0).map(folder => folder.id))
    const record = (ref: string, display: Pick<Resolved, 'title' | 'meta' | 'art'> | null) => {
      if (wantedLocalResume.has(ref)) localResume.set(ref, localResume.has(ref) ? null : display)
    }
    for (const film of catalogue.movies) {
      record(localMovieRef(film.id), activeOwners.has(film.libraryId)
        ? { title: film.title, meta: 'Local Media', art: film.artPath ?? '' } : null)
    }
    for (const title of catalogue.series) {
      const owned = activeOwners.has(title.libraryId)
      for (const season of title.seasons) {
        for (const episode of season.episodes) {
          record(localEpisodeRef(episode.id), owned && episode.seriesId === title.id
            ? {
              title: episode.title ?? `Episode ${episode.episodeNumber}`,
              meta: `${title.title} · S${episode.seasonNumber} E${episode.episodeNumber}`,
              art: episode.artPath ?? title.artPath ?? '',
            } : null)
        }
      }
    }
  }

  const seenContinueSeries = new Set<string>()
  const continueWatchingItems: ContinueWatchingItem[] = []

  for (const resolved of safeResume) {
    const localIdentity = localResume.get(resolved.ref)
    if (wantedLocalResume.has(resolved.ref) && !localIdentity) continue
    const item = localIdentity ? { ...resolved, ...localIdentity } : resolved
    if (hiddenItems.includes(item.ref) || item.progress <= 0 || item.progress >= 0.98) {
      continue
    }
    const isEpisode = item.ref.startsWith('episode:')
    const seriesNorm = isEpisode ? normalizeTitleForDedupe(item.title) : undefined
    if (seriesNorm) {
      if (seenContinueSeries.has(seriesNorm)) continue
      seenContinueSeries.add(seriesNorm)
      seenSeriesTitles.add(seriesNorm)
    }

    seenRefs.add(item.ref)
    const dKey = getMediaDedupeKey(item.title, undefined, isEpisode ? 'series' : 'movie')
    if (dKey) seenDedupeKeys.add(dKey)

    continueWatchingItems.push({
      ...item,
      remainingFormatted: formatRemainingTime(item.secondsLeft),
    })
  }

  // 3. Live TV Right Now
  const liveChannels: LiveChannelFeedItem[] = safeChannels.slice(0, 16)
    .map((channel) => {
      const nowProg = programmeAt(channel, now)
      const nxtProg = nextProgramme(channel, now)
      const isGenuine = hasGenuineProgrammeArt(nowProg) && isValidProgrammeTitle(nowProg)
      const progStart = nowProg?.start ?? now
      const progStop = nowProg?.stop ?? now + 3600000
      const duration = Math.max(1, progStop - progStart)
      const progress = Math.min(1, Math.max(0, (now - progStart) / duration))
      const remainingMinutes = Math.max(1, Math.round((progStop - now) / 60000))
      const remainingFormatted = `${remainingMinutes}m left`

      return {
        channel,
        now: nowProg,
        next: nxtProg,
        progress,
        remainingMinutes,
        remainingFormatted,
        isGenuineArt: isGenuine,
      }
    })
    .sort((a, b) => {
      // Prioritize channels with genuine programme artwork and valid titles
      if (a.isGenuineArt && !b.isGenuineArt) return -1
      if (!a.isGenuineArt && b.isGenuineArt) return 1
      if (Boolean(a.now) && !Boolean(b.now)) return -1
      if (!Boolean(a.now) && Boolean(b.now)) return 1
      return 0
    })

  // 4. Master Reference Curated Recommendations (demo mode reference)
  // Pre-register curated picks so Movies rail does not duplicate them
  const masterRefRecommendations: Array<{
    ref: string
    to: string
    title: string
    art: string
    focus: number
    badges: TechnicalFormat[]
    reason?: string
  }> = []

  if (demoTitles) {
    const masterDefs: Array<{ id: string; badges: TechnicalFormat[] }> = [
      { id: 'the-outpost', badges: ['4K'] },
      { id: 'neon-district', badges: ['4K', 'HDR'] },
      { id: 'silent-tide', badges: ['4K'] },
      { id: 'the-archive', badges: ['4K'] },
      { id: 'valley-of-ashes', badges: ['4K'] },
      { id: 'redline', badges: ['4K', 'HDR'] },
    ]
    for (const def of masterDefs) {
      const m = safeMovies.find((item) => item.id === def.id)
      const ref = movieRef(def.id)
      if (m && !hiddenItems.includes(ref) && !seenRefs.has(ref)) {
        const dKey = getMediaDedupeKey(m.title, m.year, 'movie')
        if (dKey && seenDedupeKeys.has(dKey)) continue
        seenRefs.add(ref)
        if (dKey) seenDedupeKeys.add(dKey)
        masterRefRecommendations.push({
          ref,
          to: `/movies/${m.id}`,
          title: m.title.toUpperCase(),
          art: m.art,
          focus: m.focus,
          badges: def.badges,
        })
      }
    }
  }

  // 5. Movies Rail (excluding anything featured in Hero, Continue Watching or Master Recommendations)
  const movieItems: MovieFeedItem[] = []
  if (demoTitles) {
    for (const m of safeMovies) {
      const ref = movieRef(m.id)
      const dKey = getMediaDedupeKey(m.title, m.year, 'movie')
      if (seenRefs.has(ref) || (dKey && seenDedupeKeys.has(dKey)) || hiddenItems.includes(ref)) {
        continue
      }
      seenRefs.add(ref)
      if (dKey) seenDedupeKeys.add(dKey)
      movieItems.push({
        id: m.id,
        ref,
        title: m.title,
        to: `/movies/${m.id}`,
        art: m.art,
        year: m.year,
        genres: m.genres,
        line: `${m.year} · ${m.genres[0] || 'Cinema'}`,
      })
    }
  } else if (safeXtreamMovies.length > 0) {
    for (const m of safeXtreamMovies) {
      const ref = `xt:${m.sourceId}:${m.id}`
      const dKey = getMediaDedupeKey(m.name, m.year, 'movie')
      if (seenRefs.has(ref) || (dKey && seenDedupeKeys.has(dKey)) || hiddenItems.includes(ref)) {
        continue
      }
      seenRefs.add(ref)
      if (dKey) seenDedupeKeys.add(dKey)
      movieItems.push({
        id: m.id,
        ref,
        title: m.name,
        to: `/movies/${encodeURIComponent(ref)}`,
        artworkKey: m.artworkKey,
        year: m.year ?? undefined,
        genres: [],
        line: m.year ? String(m.year) : undefined,
        isXtream: true,
      })
    }
  } else {
    // Verified open public domain cinema for real environments without connected Xtream VOD
    const openSet = new Set(OPEN_MOVIES.map((om) => om.id))
    for (const m of safeMovies) {
      if (!openSet.has(m.id)) continue
      const ref = movieRef(m.id)
      const dKey = getMediaDedupeKey(m.title, m.year, 'movie')
      if (seenRefs.has(ref) || (dKey && seenDedupeKeys.has(dKey)) || hiddenItems.includes(ref)) {
        continue
      }
      seenRefs.add(ref)
      if (dKey) seenDedupeKeys.add(dKey)
      movieItems.push({
        id: m.id,
        ref,
        title: m.title,
        to: `/movies/${m.id}`,
        art: m.art,
        year: m.year,
        genres: m.genres,
        line: `${m.year} · ${m.genres[0] || 'Cinema'}`,
      })
    }
  }

  if (!demoTitles && inputs.mediaServerItems?.length) {
    const msMovieFeedItems: MovieFeedItem[] = []
    for (const ms of inputs.mediaServerItems) {
      if (ms.kind !== 'movie') continue
      if (isKidsMode && !isMediaServerItemKidSafe(ms)) continue
      const ref = mediaServerMovieRef(ms.serverId, ms.id)
      const dKey = getMediaDedupeKey(ms.title, ms.year, 'movie')
      if (seenRefs.has(ref) || (dKey && seenDedupeKeys.has(dKey)) || hiddenItems.includes(ref)) {
        continue
      }
      seenRefs.add(ref)
      if (dKey) seenDedupeKeys.add(dKey)
      msMovieFeedItems.push({
        id: ms.id,
        ref,
        title: ms.title,
        to: `/movies/${encodeURIComponent(`ms:${ms.serverId}:${ms.id}`)}`,
        art: ms.posterUrl || '',
        year: ms.year ?? undefined,
        genres: [],
        line: [ms.year, ms.serverType.toUpperCase()].filter(Boolean).join(' · '),
        sourceLabel: ms.serverType,
      })
    }
    if (msMovieFeedItems.length > 0) {
      movieItems.unshift(...msMovieFeedItems)
    }
  }

  if (!demoTitles && !isKidsMode && inputs.stalkerVodItems?.length) {
    const stalkerFeedItems: MovieFeedItem[] = []
    for (const supplied of inputs.stalkerVodItems) {
      const sv=currentStalkerVodEntry(supplied)
      if(!sv)continue
      const ref = stalkerVodRef(sv.id)
      if (seenRefs.has(ref) || hiddenItems.includes(ref)) {
        continue
      }
      seenRefs.add(ref)
      stalkerFeedItems.push({
        id: sv.id,
        ref,
        title: sv.name,
        to: `/watch/${encodeURIComponent(ref)}`,
        art: sv.poster ?? '',
        year: sv.year ?? undefined,
        genres: [],
        line: [sv.year, sv.portalName].filter(Boolean).join(' · '),
        sourceLabel: 'Stalker',
      })
    }
    if (stalkerFeedItems.length > 0) {
      movieItems.unshift(...stalkerFeedItems)
    }
  }

  if (!demoTitles && localCatalogue?.movies?.length) {
    for (const lm of localCatalogue.movies) {
      const ref = `local-movie:${lm.id}`
      const dKey = getMediaDedupeKey(lm.title, lm.year, 'movie')
      if (seenRefs.has(ref) || (dKey && seenDedupeKeys.has(dKey)) || hiddenItems.includes(ref)) {
        continue
      }
      seenRefs.add(ref)
      if (dKey) seenDedupeKeys.add(dKey)
      movieItems.unshift({
        id: lm.id,
        ref,
        title: lm.title,
        to: `/watch/${encodeURIComponent(ref)}`,
        art: lm.artPath ?? undefined,
        year: lm.year ?? undefined,
        genres: ['Local'],
        line: [lm.year, lm.resolution || 'Local Film'].filter(Boolean).join(' · '),
      })
    }
  }

  // 6. Series Rail (excluding series in Hero or Continue Watching)
  const seriesItems: SeriesFeedItem[] = []
  if (demoTitles) {
    for (const s of safeSeries) {
      const ref = seriesRef(s.id)
      const dKey = getMediaDedupeKey(s.title, s.years, 'series')
      const sNorm = normalizeTitleForDedupe(s.title)
      if (
        seenRefs.has(ref) ||
        (dKey && seenDedupeKeys.has(dKey)) ||
        (sNorm && seenSeriesTitles.has(sNorm)) ||
        hiddenItems.includes(ref)
      ) {
        continue
      }
      seenRefs.add(ref)
      if (dKey) seenDedupeKeys.add(dKey)
      if (sNorm) seenSeriesTitles.add(sNorm)
      seriesItems.push({
        id: s.id,
        ref,
        title: s.title,
        to: `/series/${s.id}`,
        art: s.art,
        year: s.years,
        genres: s.genres,
        seasonsCount: s.seasons.length,
        line: `${s.seasons.length} ${s.seasons.length === 1 ? 'Season' : 'Seasons'} · ${s.genres[0] || 'Drama'}`,
      })
    }
  } else if (safeXtreamSeries.length > 0) {
    for (const s of safeXtreamSeries) {
      const ref = `xt:${s.sourceId}:${s.id}`
      const dKey = getMediaDedupeKey(s.name, s.year, 'series')
      const sNorm = normalizeTitleForDedupe(s.name)
      if (
        seenRefs.has(ref) ||
        (dKey && seenDedupeKeys.has(dKey)) ||
        (sNorm && seenSeriesTitles.has(sNorm)) ||
        hiddenItems.includes(ref)
      ) {
        continue
      }
      seenRefs.add(ref)
      if (dKey) seenDedupeKeys.add(dKey)
      if (sNorm) seenSeriesTitles.add(sNorm)
      seriesItems.push({
        id: s.id,
        ref,
        title: s.name,
        to: `/series/${encodeURIComponent(ref)}`,
        artworkKey: s.artworkKey,
        year: s.year ?? undefined,
        genres: [],
        line: s.year ? String(s.year) : 'Series',
        isXtream: true,
      })
    }
  } else {
    // Verified open series for real environments without connected Xtream VOD
    const openSet = new Set(OPEN_SERIES.map((os) => os.id))
    for (const s of safeSeries) {
      if (!openSet.has(s.id)) continue
      const ref = seriesRef(s.id)
      const dKey = getMediaDedupeKey(s.title, s.years, 'series')
      const sNorm = normalizeTitleForDedupe(s.title)
      if (
        seenRefs.has(ref) ||
        (dKey && seenDedupeKeys.has(dKey)) ||
        (sNorm && seenSeriesTitles.has(sNorm)) ||
        hiddenItems.includes(ref)
      ) {
        continue
      }
      seenRefs.add(ref)
      if (dKey) seenDedupeKeys.add(dKey)
      if (sNorm) seenSeriesTitles.add(sNorm)
      seriesItems.push({
        id: s.id,
        ref,
        title: s.title,
        to: `/series/${s.id}`,
        art: s.art,
        year: s.years,
        genres: s.genres,
        seasonsCount: s.seasons.length,
        line: `${s.seasons.length} ${s.seasons.length === 1 ? 'Season' : 'Seasons'} · ${s.genres[0] || 'Drama'}`,
      })
    }
  }

  if (!demoTitles && inputs.mediaServerItems?.length) {
    const msSeriesFeedItems: SeriesFeedItem[] = []
    for (const ms of inputs.mediaServerItems) {
      if (ms.kind !== 'series') continue
      if (isKidsMode && !isMediaServerItemKidSafe(ms)) continue
      const ref = mediaServerSeriesRef(ms.serverId, ms.id)
      const dKey = getMediaDedupeKey(ms.title, ms.year, 'series')
      const sNorm = normalizeTitleForDedupe(ms.title)
      if (
        seenRefs.has(ref) ||
        (dKey && seenDedupeKeys.has(dKey)) ||
        (sNorm && seenSeriesTitles.has(sNorm)) ||
        hiddenItems.includes(ref)
      ) {
        continue
      }
      seenRefs.add(ref)
      if (dKey) seenDedupeKeys.add(dKey)
      if (sNorm) seenSeriesTitles.add(sNorm)
      msSeriesFeedItems.push({
        id: ms.id,
        ref,
        title: ms.title,
        to: `/series/${encodeURIComponent(`ms:${ms.serverId}:${ms.id}`)}`,
        art: ms.posterUrl || '',
        year: ms.year ? String(ms.year) : undefined,
        genres: [],
        line: [ms.year, ms.serverType.toUpperCase()].filter(Boolean).join(' · ') || 'Series',
        sourceLabel: ms.serverType,
      })
    }
    if (msSeriesFeedItems.length > 0) {
      seriesItems.unshift(...msSeriesFeedItems)
    }
  }

  if (!demoTitles && localCatalogue?.series?.length) {
    for (const ls of localCatalogue.series) {
      const ref = `local-series:${ls.id}`
      const dKey = getMediaDedupeKey(ls.title, ls.year, 'series')
      const sNorm = normalizeTitleForDedupe(ls.title)
      if (
        seenRefs.has(ref) ||
        (dKey && seenDedupeKeys.has(dKey)) ||
        (sNorm && seenSeriesTitles.has(sNorm)) ||
        hiddenItems.includes(ref)
      ) {
        continue
      }
      seenRefs.add(ref)
      if (dKey) seenDedupeKeys.add(dKey)
      if (sNorm) seenSeriesTitles.add(sNorm)
      seriesItems.unshift({
        id: ls.id,
        ref,
        title: ls.title,
        to: `/series/${encodeURIComponent(ref)}`,
        art: ls.artPath ?? undefined,
        year: ls.year ? String(ls.year) : undefined,
        genres: ['Local'],
        seasonsCount: ls.seasons.length,
        line: `${ls.seasons.length} ${ls.seasons.length === 1 ? 'Season' : 'Seasons'} · Local`,
      })
    }
  }

  // 7. Archive discovery has its own identity; providers aren't playable titles.
  const culturalVault: CulturalVaultItem[] = mediaLibrary.allResources
    .filter((resource) => !isKidsMode && isHomeArchiveSource(resource) &&
      !hiddenItems.includes(resource.id) && mediaLibrary.isSourceEnabled?.(resource.id) !== false)
    .slice(0, 16).map((resource) => ({
      id: resource.id, ref: resource.id, title: resource.name,
      to: '/archives?source=' + encodeURIComponent(resource.id),
      provider: cataloguePublisherLabel(resource),
      subcategory: resource.subcategory,
      line: [cataloguePublisherLabel(resource), 'Archive source'].filter(Boolean).join(' · '),
      category: 'archive',
    }))

  // 8. Live Radio & Spoken Audio
  const audioItems = mediaLibrary.allResources.filter(
    (r) => !hiddenItems.includes(r.id) && (!isKidsMode || isResourceKidSafe(r)) &&
      canLinkRadioStation(r, id => mediaLibrary.isSourceEnabled?.(id) !== false),
  )

  // 9. Favourite Channels (excluding channels already visible in Live TV Right Now)
  const liveChannelIds = new Set(liveChannels.slice(0, 8).map((l) => l.channel.id))
  const favouriteChannels = library.favourites
    .filter((r) => r.startsWith('channel:') && !hiddenItems.includes(r))
    .map((r) => findChannel(r.slice(8)))
    .filter((c): c is Channel => Boolean(c) && !liveChannelIds.has(c!.id))

  // 10. Recommendations Engine
  const msServers = mediaServerManager.loadServers()
  const mediaServerItems = msServers.flatMap((srv) =>
    mediaServerManager
      .getCachedItems(srv.id)
      .filter((i): i is typeof i & { kind: 'movie' | 'series' } => i.kind === 'movie' || i.kind === 'series')
      .map((i) => ({
        serverId: srv.id,
        id: i.id,
        type: i.kind,
        title: i.title,
        year: i.year ?? undefined,
        posterUrl: i.posterUrl ?? null,
        serverName: srv.name,
      })),
  )
  const stalkerVod = loadStalkerVodItems().map((v) => ({
    id: v.id,
    name: v.name,
    year: v.year ?? undefined,
    category: v.categoryId ?? undefined,
  }))
  const recs = computeRecommendations({
    ratings,
    dislikeFeedback,
    history: library.history,
    favourites: library.favourites,
    watchlist: library.watchlist,
    hiddenItems,
    demoTitles,
    demoMovies: safeMovies,
    demoSeries: safeSeries,
    channels: safeChannels,
    xtreamMovies: safeXtreamMovies,
    xtreamSeries: safeXtreamSeries,
    mediaServerItems,
    stalkerVod,
    programmeAt,
    now,
  })

  // 11. Recently Added Titles (strictly respect demoTitles vs real open catalogue)
  const openMovieIdSet = new Set(OPEN_MOVIES.map((m) => m.id))
  const openSeriesIdSet = new Set(OPEN_SERIES.map((s) => s.id))
  const eligibleRecentlyAdded = demoTitles
    ? [...safeMovies, ...safeSeries]
    : [
        ...safeMovies.filter((m) => openMovieIdSet.has(m.id)),
        ...safeSeries.filter((s) => openSeriesIdSet.has(s.id)),
      ]
  const recentlyAdded = eligibleRecentlyAdded
    .filter((t) => !hiddenItems.includes(t.kind === 'movie' ? movieRef(t.id) : seriesRef(t.id)))
    .sort((a, b) => b.added.localeCompare(a.added))
    .slice(0, 12)

  // 12. Explore Genres (Active canonical genres matching available library content)
  const genreCounts = new Map<string, number>()
  for (const m of safeMovies) {
    const c = classifyMovie(m)
    for (const g of c.canonicalGenres) {
      genreCounts.set(g.id, (genreCounts.get(g.id) ?? 0) + 1)
    }
  }
  for (const s of safeSeries) {
    const c = classifySeries(s)
    for (const g of c.canonicalGenres) {
      genreCounts.set(g.id, (genreCounts.get(g.id) ?? 0) + 1)
    }
  }
  // Provider groups repeat across large lineups. Classify each exact category vector once
  // while counting every channel, including categories found only after the first page.
  const channelsByCategory = new Map<string, { channel: Channel; count: number }>()
  for (const channel of safeChannels) {
    const categories = channel.categories?.length ? channel.categories : channel.group ? [channel.group] : []
    const key = JSON.stringify(categories)
    const existing = channelsByCategory.get(key)
    if (existing) existing.count++
    else channelsByCategory.set(key, { channel, count: 1 })
  }
  for (const { channel, count } of channelsByCategory.values()) {
    for (const g of classifyChannel(channel).canonicalGenres) {
      genreCounts.set(g.id, (genreCounts.get(g.id) ?? 0) + count)
    }
  }

  const exploreGenres = PARENT_GENRES
    .map((g) => ({ genre: g, count: genreCounts.get(g.id) || 0 }))
    .filter(({ genre, count }) => count > 0 || genre.featured)
    .slice(0, 12)

  return {
    featuredSlides,
    continueWatching: continueWatchingItems,
    liveChannels,
    movies: movieItems,
    series: seriesItems,
    personalServerCounts: countHomePersonalServerVideo(inputs.mediaServerItems ?? [], { demoTitles, isKidsMode }),
    culturalVault,
    audioItems,
    favouriteChannels,
    recommendations: recs,
    masterRecommendations: masterRefRecommendations,
    recentlyAdded,
    exploreGenres,
  }
}
