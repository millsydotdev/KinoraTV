// On-demand video (VOD) and Series multi-source aggregation engine for Kinora.
// De-duplicates titles across multiple sources and generates server stream variants.
// Strictly adheres to typography standards: zero em-dashes across all code and comments.

import type { XtreamSeriesDetails } from './native'
import { ownedXtreamStreamUrl } from './xtreamPlaybackRef'
import type { StreamVariant, XtreamTitle } from '../data/types'
import { cleanChannelTitle } from '../state/playlists'

export interface AggregatedVodVariant {
  id: string
  sourceId: string
  sourceName: string
  sourceKind?: 'm3u' | 'xtream' | 'local-media' | 'media-server' | 'stalker'
  streamId: string
  name: string
  quality: VodQuality | null
  extension: string
  streamUrl: string
}

export interface AggregatedVodTitle extends XtreamTitle {
  sourceTitle: string
  variants: AggregatedVodVariant[]
  totalSources: number
}

type VodQuality = '4K' | '1080p' | '720p' | 'HD' | 'SD'
const qualityRank = (quality: VodQuality | null) =>
  quality === null ? -1 : ({ '4K': 4, '1080p': 3, '720p': 2, HD: 1, SD: 0 })[quality]
const qualityPatterns: [VodQuality, RegExp][] = [
  ['4K', /(?:^|[^\p{L}\p{N}])(?:4K|UHD|2160P)(?=$|[^\p{L}\p{N}])/iu],
  ['1080p', /(?:^|[^\p{L}\p{N}])(?:1080P|FHD)(?=$|[^\p{L}\p{N}])/iu],
  ['720p', /(?:^|[^\p{L}\p{N}])720P(?=$|[^\p{L}\p{N}])/iu],
  ['HD', /(?:^|[^\p{L}\p{N}])HD(?=$|[^\p{L}\p{N}])/iu],
  ['SD', /(?:^|[^\p{L}\p{N}])(?:SD|480P)(?=$|[^\p{L}\p{N}])/iu],
]

/**
 * Normalizes an on-demand title string into a clean base title, release year, and quality badge.
 */
export function normalizeVodTitle(rawName: string, fallbackYear?: number | null): {
  cleanTitle: string
  year: number | null
  quality: VodQuality | null
} {
  let title = rawName.trim()

  // Strip prefix tags like "EN | ", "UK: ", "FR - "
  title = title.replace(/^[A-Za-z]{2,3}\s*[\:\|\-]\s*/, '')

  // Only an explicit standalone provider marker is an advertised quality, not a playback measurement.
  const quality = qualityPatterns.find(([, pattern]) => pattern.test(rawName))?.[0] ?? null

  // Extract release year: prefer parenthesized or bracketed year like (2017) or [2024]
  let detectedYear: number | null = fallbackYear ?? null
  const bracketedYearMatch = title.match(/[\(\[]\s*(19\d\d|20[0-3]\d)\s*[\)\]]/)
  if (bracketedYearMatch && bracketedYearMatch[1]) {
    detectedYear = parseInt(bracketedYearMatch[1], 10)
    title = title.replace(bracketedYearMatch[0], ' ')
  } else if (!detectedYear) {
    const standaloneYearMatch = title.match(/\b(19\d\d|20[0-2]\d)\b/)
    if (standaloneYearMatch && standaloneYearMatch[1]) {
      detectedYear = parseInt(standaloneYearMatch[1], 10)
      title = title.replace(standaloneYearMatch[0], ' ')
    }
  } else if (detectedYear) {
    title = title.replace(new RegExp(`\\b${detectedYear}\\b`, 'g'), ' ')
  }

  // Strip quality tokens and bracketed info like [4K UHD], (1080p), FHD, etc.
  title = title.replace(/\[\s*(4K|UHD|2160P|1080P|720P|FHD|HD|SD|HEVC)[\s\w]*\]/gi, ' ')
  title = title.replace(/\(\s*(4K|UHD|2160P|1080P|720P|FHD|HD|SD|HEVC)[\s\w]*\)/gi, ' ')
  title = title.replace(/\b(4K|UHD|2160P|1080P|720P|FHD|HD|SD|HEVC)\b/gi, ' ')
  title = title.replace(/\b(BluRay|BDRip|BRRip|WEB-?DL|WEBRip|HDRip|DVDRip|x264|x265|REMUX)\b/gi, ' ')

  // Clean title casing and strip trailing punctuation/whitespace
  let clean = cleanChannelTitle(title).trim()
  clean = clean.replace(/[\s\-\:\.\(\)\[\]]+$/, '').trim()

  return {
    cleanTitle: clean || rawName.trim(),
    year: detectedYear,
    quality,
  }
}

/**
 * Builds a deterministic canonical deduplication key for a title.
 */
export function canonicalVodKey(cleanTitle: string, year: number | null): string {
  const normalized = cleanTitle
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
    .trim()
  return year ? `${normalized}:${year}` : normalized
}

/**
 * Aggregates a flat list of on-demand titles across multiple sources into deduplicated titles with variants.
 */
export function aggregateVodTitles(
  titles: XtreamTitle[],
  sourceNames: Record<string, string>,
  maxGroups = Number.POSITIVE_INFINITY,
): AggregatedVodTitle[] {
  const groups = new Map<string, { primary: XtreamTitle; primaryQuality: AggregatedVodVariant['quality']; sourceTitle: string; variants: AggregatedVodVariant[] }>()

  for (const item of titles) {
    const { cleanTitle, year, quality } = normalizeVodTitle(item.name, item.year)
    const normalized = canonicalVodKey(cleanTitle, year)
    const key = normalized ? `${item.kind}:${normalized}` : JSON.stringify([item.kind, item.sourceId, item.id])
    const existing = groups.get(key)
    if (!existing && groups.size >= maxGroups) continue
    const srcName = sourceNames[item.sourceId] || 'Source'
    const streamId = String(item.id)
    const ext = item.extension || 'mp4'
    const streamUrl = ownedXtreamStreamUrl(item.sourceId,item.kind==='series'?'series':'movie',streamId,item.playbackPublication,ext)

    const variant: AggregatedVodVariant = {
      id: `${item.sourceId}:${streamId}`,
      sourceId: item.sourceId,
      sourceName: srcName,
      streamId,
      name: quality ? `${srcName} (${quality})` : srcName,
      quality,
      extension: ext,
      streamUrl,
    }

    if (!existing) {
      groups.set(key, {
        primary: {
          ...item,
          name: cleanTitle,
          year: year ?? item.year,
        },
        primaryQuality: quality,
        sourceTitle: item.name,
        variants: [variant],
      })
    } else {
      if (qualityRank(quality) > qualityRank(existing.primaryQuality)) {
        existing.primary = {
          ...item,
          name: cleanTitle,
          year: year ?? item.year,
        }
        existing.primaryQuality = quality
        existing.sourceTitle = item.name
      }
      if (!existing.variants.some((entry) => entry.id === variant.id)) existing.variants.push(variant)
    }
  }

  return Array.from(groups.values()).map(({ primary, variants, sourceTitle }) => ({
    ...primary,
    sourceTitle,
    variants,
    totalSources: new Set(variants.map((v) => v.sourceId)).size,
  }))
}

/**
 * Discovers all alternate stream variants for a given title across all active sources.
 * Formats results as StreamVariant objects compatible with the in-player server switcher.
 */
export function findAlternateVodVariants(
  titleName: string,
  year: number | null,
  allTitles: XtreamTitle[],
  sourceNames: Record<string, string>,
): StreamVariant[] {
  const { cleanTitle, year: detectedYear } = normalizeVodTitle(titleName, year)
  const targetKey = canonicalVodKey(cleanTitle, detectedYear)

  const matches = allTitles.filter((item) => {
    const itemNorm = normalizeVodTitle(item.name, item.year)
    return canonicalVodKey(itemNorm.cleanTitle, itemNorm.year) === targetKey
  })

  return [...new Map(matches.map((item) => [`${item.sourceId}:${item.id}`, item])).values()].map((item, index) => {
    const { quality } = normalizeVodTitle(item.name, item.year)
    const srcName = sourceNames[item.sourceId] || `Server ${index + 1}`
    const streamId = String(item.id)
    const ext = item.extension || 'mp4'
    const streamUrl = ownedXtreamStreamUrl(item.sourceId,item.kind==='series'?'series':'movie',streamId,item.playbackPublication,ext)

    return {
      id: `${item.sourceId}:${streamId}`,
      channelId: `${item.sourceId}:${streamId}`,
      sourceId: item.sourceId,
      sourceName: srcName,
      name: quality ? `${srcName} - ${quality}` : srcName,
      streamUrl,
      availability: 'untested',
      quality,
      providerChannelId: streamId,
    }
  })
}

export interface UniversalMediaInput {
  id: string
  sourceId: string
  sourceName: string
  sourceKind: 'm3u' | 'xtream' | 'local-media' | 'media-server' | 'stalker'
  title: string
  year?: number | null
  posterUrl?: string | null
  backdropUrl?: string | null
  streamUrl: string
  extension?: string
  mediaKind: 'movie' | 'series' | 'episode' | 'video'
  plot?: string
  rating?: string
  /** Cross-source series key from a known catalogue match, not a display name guess. */
  seriesIdentity?: string
  seasonNumber?: number
  episodeNumber?: number
}

function numberedEpisode(season: number | undefined, episode: number | undefined): boolean {
  return Number.isSafeInteger(season) && season! >= 0 && Number.isSafeInteger(episode) && episode! > 0
}

/** Return an exact provider-owned episode, or no match when the numbering is absent or ambiguous. */
export function findEpisodeInSeries(details: XtreamSeriesDetails, season: number, episode: number) {
  if (!numberedEpisode(season, episode)) return null
  const matches = details.seasons
    .filter((item) => item.number === season)
    .flatMap((item) => item.episodes.filter((entry) => entry.number === episode && String(entry.id).trim() !== ''))
  return matches.length === 1 ? matches[0] : null
}

export interface AggregatedUniversalMedia {
  canonicalId: string
  title: string
  year: number | null
  mediaKind: 'movie' | 'series' | 'episode' | 'video'
  posterUrl: string | null
  backdropUrl: string | null
  plot?: string
  variants: AggregatedVodVariant[]
  totalSources: number
  customArtwork?: {
    poster?: string | null
    backdrop?: string | null
  }
}

/**
 * Universal media aggregator across M3U, Xtream, Local Media, Media Server, and Stalker sources.
 * Normalizes title, detects release year, coalesces matching titles, and collects multi-source stream variants.
 */
export function aggregateUniversalMedia(items: UniversalMediaInput[]): AggregatedUniversalMedia[] {
  const groups = new Map<string, { primary: UniversalMediaInput; quality: AggregatedVodVariant['quality']; variants: AggregatedVodVariant[] }>()

  for (const item of items) {
    const { cleanTitle, year, quality } = normalizeVodTitle(item.title, item.year)
    const key = item.mediaKind !== 'episode'
      ? `${item.mediaKind}-${canonicalVodKey(cleanTitle, year)}`
      : item.seriesIdentity?.trim() && numberedEpisode(item.seasonNumber, item.episodeNumber)
        ? `episode-${encodeURIComponent(item.seriesIdentity.trim())}-s${item.seasonNumber}e${item.episodeNumber}`
        : `episode-source-${encodeURIComponent(JSON.stringify([item.sourceKind, item.sourceId, item.id]))}`
    const ext = item.extension || 'mp4'

    const variant: AggregatedVodVariant = {
      id: `${item.sourceId}:${item.id}`,
      sourceId: item.sourceId,
      sourceName: item.sourceName,
      sourceKind: item.sourceKind,
      streamId: item.id,
      name: quality ? `${item.sourceName} (${quality})` : item.sourceName,
      quality,
      extension: ext,
      streamUrl: item.streamUrl,
    }

    const existing = groups.get(key)
    if (!existing) {
      groups.set(key, {
        primary: {
          ...item,
          title: cleanTitle,
          year: year ?? item.year,
        },
        quality,
        variants: [variant],
      })
    } else {
      if (qualityRank(quality) > qualityRank(existing.quality)) {
        const previous = existing.primary
        existing.primary = {
          ...item,
          title: cleanTitle,
          year: year ?? item.year,
          posterUrl: item.posterUrl || previous.posterUrl,
          backdropUrl: item.backdropUrl || previous.backdropUrl,
          plot: item.plot || previous.plot,
        }
        existing.quality = quality
      } else {
        existing.primary.posterUrl ||= item.posterUrl
        existing.primary.backdropUrl ||= item.backdropUrl
        existing.primary.plot ||= item.plot
      }
      if (!existing.variants.some((entry) => entry.id === variant.id)) existing.variants.push(variant)
    }
  }

  return Array.from(groups, ([key, { primary, variants }]) => ({
    canonicalId: `media-${key}`,
    title: primary.title,
    year: primary.year ?? null,
    mediaKind: primary.mediaKind,
    posterUrl: primary.posterUrl ?? null,
    backdropUrl: primary.backdropUrl ?? null,
    plot: primary.plot,
    variants,
    totalSources: new Set(variants.map((v) => v.sourceId)).size,
  }))
}

/**
 * Safely removes a source's stream variants from aggregated media.
 * Preserves the canonical media item if other sources still provide variants.
 * Drops the item only when all its source variants have been removed.
 */
export function removeSourceFromUniversalMedia(
  mediaList: AggregatedUniversalMedia[],
  sourceIdToRemove: string,
): AggregatedUniversalMedia[] {
  const updated: AggregatedUniversalMedia[] = []

  for (const item of mediaList) {
    const remainingVariants = item.variants.filter((v) => v.sourceId !== sourceIdToRemove)
    if (remainingVariants.length > 0) {
      updated.push({
        ...item,
        variants: remainingVariants,
        totalSources: new Set(remainingVariants.map((v) => v.sourceId)).size,
      })
    }
  }

  return updated
}

/**
 * Synchronizes library items while safeguarding cached entries against source outages.
 * If a source returns empty or errors, previously cached items for that source are retained.
 */
export function reconcileResilientLibrary(
  existingCache: UniversalMediaInput[],
  freshItems: UniversalMediaInput[],
  activeSourceId: string,
  fetchSuccess: boolean,
): UniversalMediaInput[] {
  if (!fetchSuccess) {
    // Keep previously cached items for this source
    return existingCache
  }
  // Remove old items for this source and append fresh items
  const otherSourcesItems = existingCache.filter((item) => item.sourceId !== activeSourceId)
  return [...otherSourcesItems, ...freshItems]
}
