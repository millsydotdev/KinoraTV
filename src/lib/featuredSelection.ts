import type { Movie, Series, Channel, Programme, XtreamTitle, StreamVariant } from '../data/types'
import { movieRef, seriesRef, channelRef, stalkerVodRef } from '../data/refs'
import { featured, movies, series } from '../data/catalog'
import { OPEN_MOVIES } from '../data/openCatalogue'
import { verifiedOpenTitlePoster } from './openTitleArtwork'
import { filterKidSafeTitles, filterKidSafeChannels, filterKidSafeXtreamTitles } from './kidsMode'
import { clock } from './time'
import { categoryLabel } from '../state/playlists'
import type { MediaResource } from '../data/personalLibrary'
import { isImgurUrl } from './mediaUrl'
import { projectHomeChannelMembership, type ChannelPreferenceProjection } from './channelPreferenceProjection'
import { displayClassificationForTitle, type TitleClassificationDisplay } from './titleClassification'

import { isExactStalkerPoster, currentStalkerVodEntry, type StalkerVodEntry } from './stalker'

function isHeroEligibleMediaResource(r: MediaResource): boolean {
  const type = (r.resourceType || '').toLowerCase()
  const cat = (r.category || '').toLowerCase()
  if (type === 'api' || type === 'metadata' || type === 'guide' || type === 'directory') {
    return false
  }
  if (cat === 'epg' || cat === 'metadata' || cat === 'guide') {
    return false
  }
  const url = (r.url || '').toLowerCase()
  if (/^https?:\/\/api\.|\/api\/|\.(json|xml)(\?|$)/i.test(url)) {
    return false
  }
  return true
}

/** Explicit intent, not a guessed play label from the kind or an artwork receipt. */
export type FeaturedAction = {
  kind: 'title' | 'source' | 'schedule' | 'live' | 'movie'
  to: string
}

/** Mirrors the current LiveTV selection and Store preference: a selected
 * preferred variant, otherwise the first option. A catalogue ID alone is not a stream. */
export function featuredLiveAction(channel?: Channel, preferred?: StreamVariant, sample = false): FeaturedAction {
  if (!channel) return { kind: 'schedule', to: '/live' }
  const options = channel.streamOptions ?? []
  const selected = preferred ?? options[0]
  const stream = options.length ? selected?.streamUrl : channel.sourceId ? channel.streamUrl : null
  return !sample && Boolean(stream?.trim())
    ? { kind: 'live', to: `/live?channel=${encodeURIComponent(channel.id)}` }
    : { kind: 'schedule', to: `/live?focusChannel=${encodeURIComponent(channel.id)}` }
}

export interface FeaturedSlide {
  id: string
  kind: 'movie' | 'series' | 'live' | 'media'
  ref: string
  title: string
  tagline?: string
  synopsis?: string | null
  kicker: string
  badgeIcon?: string
  art?: string
  posterUrl?: string
  backdropUrl?: string
  logoUrl?: string
  imdbId?: string
  artworkKey?: string | null
  backdropArtworkKey?: string | null
  focus?: number
  genres?: string[]
  yearOrYears?: string | number
  runtime?: string | null
  classification?: TitleClassificationDisplay | null
  timeRemaining?: string | null
  to: string
  primaryAction: FeaturedAction
  channel?: Channel
  channelMarkText?: string
  channelMarkTone?: string
  programme?: Programme
  isLive?: boolean
}

export interface FeaturedSelectionInputs {
  now: number
  demoTitles: boolean
  isKidsMode?: boolean
  demoMovies?: Movie[]
  demoSeries?: Series[]
  channels?: Channel[]
  programmeAt?: (c: Channel, t: number) => Programme | undefined
  xtreamCatalogue?: {
    movies: XtreamTitle[]
    series: XtreamTitle[]
  }
  stalkerVodItems?: StalkerVodEntry[]
  mediaLibrary?: MediaResource[]
  favourites?: string[]
  hiddenItems?: string[]
  channelPreferenceProjection?: ChannelPreferenceProjection
  timeFormat?: '12h' | '24h'
}

export function isValidProgrammeTitle(p: Programme | undefined): boolean {
  const t = p?.title?.trim() ?? ''
  if (!t || t.startsWith('.')) return false
  const lower = t.toLowerCase()
  return (
    !lower.includes('programmes start at') &&
    !lower.includes('off air') &&
    !lower.includes('close down') &&
    !lower.includes('cease transmission')
  )
}

export function hasGenuineProgrammeArt(p: Programme | undefined): boolean {
  return Boolean(p?.icon || p?.art)
}

function formatMinutes(mins: number): string {
  const h = Math.floor(mins / 60)
  const m = mins % 60
  if (h > 0 && m > 0) return `${h}h ${m}m`
  if (h > 0) return `${h}h`
  return `${m}m`
}

/**
 * Intelligent, deliberate featured-content selection strategy.
 * Balances genuine content across movies, series, live TV, and media resources.
 * Enforces strict schedule validity (rejects expired programmes), scoring,
 * and diversity (at most 1 item per channel, distinct categories).
 */
export function selectFeaturedSlides(inputs: FeaturedSelectionInputs): FeaturedSlide[] {
  const {
    now,
    demoTitles,
    isKidsMode = false,
    demoMovies = movies,
    demoSeries = series,
    channels = [],
    programmeAt,
    xtreamCatalogue = { movies: [], series: [] },
    stalkerVodItems = [],
    mediaLibrary = [],
    favourites = [],
    timeFormat = '24h',
  } = inputs

  const favSet = new Set(favourites)

  // 1. DEMO / SAMPLE MODE: Return deterministic, premium slides
  if (demoTitles) {
    let pool: Array<Movie | Series>
    if (isKidsMode) {
      pool = filterKidSafeTitles([...demoMovies, ...demoSeries], true)
    } else {
      const saltMeridian = demoMovies.find((m) => m.id === 'salt-meridian')
      const ninthWard = demoSeries.find((s) => s.id === 'ninth-ward')
      const lowOrbit = demoMovies.find((m) => m.id === 'low-orbit')
      const fathom = demoSeries.find((s) => s.id === 'fathom')
      pool = [lowOrbit, ninthWard, fathom, saltMeridian].filter(
        (item): item is Movie | Series => Boolean(item),
      )
      if (pool.length === 0) {
        pool = featured.slice(0, 4)
      }
    }

    return pool.slice(0, 4).map((t) => {
      const isMovie = t.kind === 'movie'
      const ref = isMovie ? movieRef(t.id) : seriesRef(t.id)
      const formattedRuntime = isMovie && t.runtime ? formatMinutes(t.runtime) : null
      return {
        id: t.id,
        kind: t.kind,
        ref,
        title: t.title,
        tagline: t.tagline,
        synopsis: t.synopsis,
        kicker: isMovie ? 'FEATURED MOVIE' : 'FEATURED SERIES',
        badgeIcon: isMovie ? 'film' : 'tv',
        art: t.art,
        posterUrl: t.posterUrl,
        backdropUrl: t.backdropUrl,
        imdbId: t.imdbId,
        focus: t.focus,
        genres: t.genres,
        yearOrYears: isMovie ? t.year : t.years,
        runtime: formattedRuntime,
        classification: displayClassificationForTitle(t),
        to: isMovie ? `/movies/${t.id}` : `/series/${t.id}`,
        primaryAction: { kind: 'title', to: isMovie ? `/movies/${t.id}` : `/series/${t.id}` },
      }
    })
  }

  // 2. REAL USER MODE: Intelligent multi-source selection
  const slides: FeaturedSlide[] = []
  const usedChannelIds = new Set<string>()
  const usedCategories = new Set<string>()

  // A. Candidate On-Demand Movies / Series (from Xtream sources if connected)
  const safeXtreamMovies = filterKidSafeXtreamTitles(xtreamCatalogue.movies, isKidsMode)
  const safeXtreamSeries = filterKidSafeXtreamTitles(xtreamCatalogue.series, isKidsMode)

  if (safeXtreamMovies.length > 0) {
    const scoredMovies = safeXtreamMovies.map((m) => {
      let score = 0
      if (m.artworkKey) score += 50
      if (favSet.has(`movie:xt:${m.sourceId}:${m.id}`)) score += 40
      if (m.plot && m.plot.trim().length > 20) score += 15
      if (m.year && m.year >= 2020) score += 10
      return { item: m, score }
    })
    scoredMovies.sort((a, b) => b.score - a.score)
    const topMovie = scoredMovies[0]?.item
    if (topMovie) {
      const routeId = `xt:${topMovie.sourceId}:${topMovie.id}`
      slides.push({
        id: routeId,
        kind: 'movie',
        ref: `movie:${routeId}`,
        title: topMovie.name,
        synopsis: topMovie.plot,
        kicker: 'Featured movie',
        badgeIcon: 'film',
        artworkKey: topMovie.artworkKey,
        backdropArtworkKey: topMovie.backdropArtworkKey,
        yearOrYears: topMovie.year ?? undefined,
        genres: ['On Demand'],
        to: `/movies/${encodeURIComponent(routeId)}`,
        primaryAction: { kind: 'title', to: `/movies/${encodeURIComponent(routeId)}` },
      })
    }
  } else if (safeXtreamSeries.length > 0) {
    const scoredSeries = safeXtreamSeries.map((s) => {
      let score = 0
      if (s.artworkKey) score += 50
      if (favSet.has(`series:xt:${s.sourceId}:${s.id}`)) score += 40
      if (s.plot && s.plot.trim().length > 20) score += 15
      return { item: s, score }
    })
    scoredSeries.sort((a, b) => b.score - a.score)
    const topSeries = scoredSeries[0]?.item
    if (topSeries) {
      const routeId = `xt:${topSeries.sourceId}:${topSeries.id}`
      slides.push({
        id: routeId,
        kind: 'series',
        ref: `series:${routeId}`,
        title: topSeries.name,
        synopsis: topSeries.plot,
        kicker: 'Featured series',
        badgeIcon: 'tv',
        artworkKey: topSeries.artworkKey,
        backdropArtworkKey: topSeries.backdropArtworkKey,
        yearOrYears: topSeries.year ?? undefined,
        genres: ['On Demand'],
        to: `/series/${encodeURIComponent(routeId)}`,
        primaryAction: { kind: 'title', to: `/series/${encodeURIComponent(routeId)}` },
      })
    }
  }

  // Stalker titles are eligible only while the exact native owner receipt is current.
  // Prefer its own poster, never a similarly named title's metadata or channel logo.
  if (!isKidsMode && slides.length === 0) {
    const candidates = stalkerVodItems.map(currentStalkerVodEntry).filter((item):item is StalkerVodEntry=>item!==null)
      .map(item => ({ item, poster: item.poster && isExactStalkerPoster(stalkerVodRef(item.id), item.poster) ? item.poster : undefined }))
      .sort((a,b) => Number(Boolean(b.poster))-Number(Boolean(a.poster)))
    const top = candidates[0]
    if (top) {
      const ref = stalkerVodRef(top.item.id)
      const to = '/watch/' + encodeURIComponent(ref)
      slides.push({
        id: top.item.id, kind: 'movie', ref, title: top.item.name, kicker: 'Featured movie',
        badgeIcon: 'film', posterUrl: top.poster, yearOrYears: top.item.year ?? undefined,
        to, primaryAction: {kind:'movie',to},
      })
    }
  }

  // B. Live TV Candidate Scoring and Category Balancing
  // shortcut: Home scores the first 100 live channels; all channels remain browsable in Live TV.
  const localMembership = inputs.channelPreferenceProjection && projectHomeChannelMembership(
    filterKidSafeChannels(channels, isKidsMode), inputs.channelPreferenceProjection, inputs.hiddenItems ?? [], favourites,
  )
  const safeChannels = localMembership ? localMembership.channels.slice(0, 100)
    : filterKidSafeChannels(channels.slice(0, 100), isKidsMode)
  const isFavouriteChannel = (id: string) => localMembership
    ? localMembership.favouriteIds.has(id) : favSet.has(channelRef(id))
  interface LiveCandidate {
    channel: Channel
    programme?: Programme
    score: number
    category: string
  }

  const liveCandidates: LiveCandidate[] = []

  for (const c of safeChannels) {
    const category = categoryLabel(c)
    const p = programmeAt ? programmeAt(c, now) : undefined

    // Strict schedule validity: programme must be actively on air right now
    const isActivelyAiring = p && p.start <= now && now < p.stop && isValidProgrammeTitle(p)

    let score = 0
    if (isActivelyAiring) {
      if (hasGenuineProgrammeArt(p)) score += 50
      if (isFavouriteChannel(c.id)) score += 40
      if (p.desc && p.desc.trim().length > 15) score += 15
      const remainingSeconds = p.stop - now
      if (remainingSeconds >= 900) score += 10 // at least 15 mins left
      liveCandidates.push({ channel: c, programme: p, score, category })
    } else {
      // Fallback candidate if no active programme: score based on channel mark and favourite
      if (isFavouriteChannel(c.id)) score += 30
      if (c.mark.tone && c.mark.text) score += 15
      liveCandidates.push({ channel: c, programme: undefined, score, category })
    }
  }

  // Sort descending by score
  liveCandidates.sort((a, b) => b.score - a.score)

  // Enforce channel diversity (no duplicates) and category variety
  // First pass: distinct categories
  for (const cand of liveCandidates) {
    if (slides.length >= 4) break
    if (usedChannelIds.has(cand.channel.id)) continue
    if (!usedCategories.has(cand.category)) {
      usedChannelIds.add(cand.channel.id)
      usedCategories.add(cand.category)
      slides.push(buildLiveSlide(cand.channel, cand.programme, timeFormat))
    }
  }

  // Second pass: if we still need slides up to 3 live items, allow same category with different channel
  if (slides.length < 3) {
    for (const cand of liveCandidates) {
      if (slides.length >= 3) break
      if (usedChannelIds.has(cand.channel.id)) continue
      usedChannelIds.add(cand.channel.id)
      slides.push(buildLiveSlide(cand.channel, cand.programme, timeFormat))
    }
  }

  // B2. Fresh-launch open classic cinema fallback when no live channels or Xtream sources exist yet
  if (slides.length === 0 && safeChannels.length === 0) {
    const openMovieIds = new Set(OPEN_MOVIES.map((om) => om.id))
    const safeOpenMovies = filterKidSafeTitles(
      demoMovies.filter((m) => openMovieIds.has(m.id)),
      isKidsMode,
    )
    // Prefer titles with independently verified file-specific poster receipts, then retain catalogue order.
    const preferredOpenMovies = [...safeOpenMovies].sort((a, b) =>
      Number(Boolean(verifiedOpenTitlePoster(movieRef(b.id), b.posterUrl || b.art))) -
      Number(Boolean(verifiedOpenTitlePoster(movieRef(a.id), a.posterUrl || a.art))),
    )
    for (const m of preferredOpenMovies.slice(0, 3)) {
      const ref = movieRef(m.id)
      slides.push({
        id: m.id,
        kind: 'movie',
        ref,
        title: m.title,
        tagline: m.tagline,
        synopsis: m.synopsis,
        kicker: 'OPEN CINEMA',
        badgeIcon: 'film',
        art: m.art,
        posterUrl: m.posterUrl,
        backdropUrl: m.backdropUrl,
        imdbId: m.imdbId,
        focus: m.focus,
        genres: m.genres,
        yearOrYears: m.year,
        runtime: m.runtime ? formatMinutes(m.runtime) : null,
        classification: displayClassificationForTitle(m),
        to: `/movies/${m.id}`,
        // A known title with only metadata has no playable source. A declared
        // direct movie stream, if present, is resolved by the existing Player.
        primaryAction: m.streamUrl?.trim()
          ? { kind: 'movie', to: `/watch/${encodeURIComponent(ref)}` }
          : { kind: 'title', to: `/movies/${m.id}` },
      })
    }
  }

  // C. Cultural / Documentary / Media Resource (from personal media library, excluding API/EPG endpoints)
  const eligibleMedia = mediaLibrary.filter(isHeroEligibleMediaResource)
  if (eligibleMedia.length > 0 && slides.length < 4) {
    const scoredMedia = eligibleMedia.map((r) => {
      let score = 0
      if (favSet.has(`media:${r.id}`)) score += 30
      if (r.description && r.description.trim().length > 15) score += 15
      return { resource: r, score }
    })
    scoredMedia.sort((a, b) => b.score - a.score)
    for (const { resource: topMedia } of scoredMedia) {
      if (slides.length >= 4) break
      if (slides.some((s) => s.id === topMedia.id)) continue
      const cat = topMedia.category.replace('-', ' ')
      slides.push({
        id: topMedia.id,
        kind: 'media',
        ref: `media:${topMedia.id}`,
        title: topMedia.name,
        synopsis: topMedia.description,
        kicker: `FEATURED ${cat.toUpperCase()}`,
        badgeIcon: 'sparkles',
        // A resource directory cover is not a movie or programme still.
        genres: [topMedia.provider || cat],
        to: `/library?resource=${encodeURIComponent(topMedia.id)}`,
        primaryAction: { kind: 'source', to: `/library?resource=${encodeURIComponent(topMedia.id)}` },
      })
    }
  }

  // If still under 4 slides, add remaining live channels
  for (const cand of liveCandidates) {
    if (slides.length >= 4) break
    if (usedChannelIds.has(cand.channel.id)) continue
    usedChannelIds.add(cand.channel.id)
    slides.push(buildLiveSlide(cand.channel, cand.programme, timeFormat))
  }

  return slides
}

export function normalizeProgrammeArt(raw: string | undefined | null, targetAspect: '16:9' | '2:3' = '16:9'): string | undefined {
  if (!raw) return undefined
  if (raw.includes('images.metadata.sky.com/pd-image/')) {
    if (targetAspect === '16:9' && raw.endsWith('/cover')) {
      return raw.replace(/\/cover$/, '/16-9')
    }
    if (targetAspect === '2:3' && raw.endsWith('/16-9')) {
      return raw.replace(/\/16-9$/, '/cover')
    }
  }
  return raw
}

function buildLiveSlide(
  c: Channel,
  p: Programme | undefined,
  timeFormat: '12h' | '24h',
): FeaturedSlide {
  const category = categoryLabel(c)
  let timeStr: string | null = null
  if (p) {
    const endClock = clock(p.stop, timeFormat)
    timeStr = `until ${endClock}`
  }

  const rawArt = p?.art || (hasGenuineProgrammeArt(p) && p?.icon && !isImgurUrl(p.icon) ? p.icon : undefined) || undefined
  const landscapeStill = normalizeProgrammeArt(rawArt, '16:9')
  const isTransparentWordmark = Boolean(
    rawArt &&
    /\/logos?\/|title[-_]logo|wordmark|clearart|\.svg/i.test(rawArt) &&
    !/cover|poster|backdrop|still|thumb/i.test(rawArt)
  )

  return {
    id: c.id,
    kind: 'live',
    ref: channelRef(c.id),
    title: p?.title || c.name,
    synopsis: p?.desc || `Live broadcast on ${c.name}.`,
    kicker: `Now on ${c.name}`,
    badgeIcon: 'tv',
    art: landscapeStill,
    backdropUrl: landscapeStill,
    logoUrl: isTransparentWordmark ? rawArt : undefined,
    channel: c,
    programme: p,
    channelMarkText: c.mark.text,
    channelMarkTone: c.mark.tone,
    genres: [category],
    timeRemaining: timeStr,
    to: featuredLiveAction(c, undefined, true).to,
    primaryAction: featuredLiveAction(c),
    isLive: true,
  }
}
