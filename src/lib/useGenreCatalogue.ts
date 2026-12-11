/**
 * Unified Genre Catalogue & Media Indexing Hook for Kinora.
 *
 * Scans available movies, series, live TV channels, and audio resources
 * across configured sources and builds an efficient inverted index of
 * canonical genre and subgenre associations.
 * Strictly adheres to project typography standards: zero em-dashes across all code and comments.
 */

import { useMemo } from 'react'
import { useStore } from '../state/store'
import { movies, series } from '../data/catalog'
import { OPEN_MOVIES, OPEN_SERIES } from '../data/openCatalogue'
import { hasDirectResourcePlayback } from '../data/provenance'
import {
  CANONICAL_GENRES,
  type MediaType,
} from '../data/genreTaxonomy'
import {
  classifyMovie,
  classifySeries,
  classifyChannel,
  classifyAudioResource,
} from './genreClassifier'
import { useGenreCustomizations } from '../state/genreCustomizations'
import {
  filterKidSafeChannels,
  filterKidSafeResources,
  filterKidSafeTitles,
  filterKidSafeXtreamTitles,
} from './kidsMode'

export interface GenreMediaEntry {
  id: string
  ref: string
  title: string
  mediaType: MediaType
  year?: number | string
  posterUrl?: string | null
  backdropUrl?: string | null
  artworkKey?: string | null
  overview?: string
  genres: string[]
  canonicalGenreIds: string[]
  subgenreIds: string[]
  rating?: string | number | null
  channelId?: string
  resourceCategory?: string
  itemRef: string
}

export interface GenreCatalogueIndex {
  entriesByGenre: Map<string, GenreMediaEntry[]>
  entriesBySubgenre: Map<string, GenreMediaEntry[]>
  countsByGenre: Map<string, number>
  countsBySubgenre: Map<string, number>
  allEntries: GenreMediaEntry[]
  getEntriesForGenre: (
    genreId: string,
    subgenreId?: string | null,
    mediaType?: MediaType | 'all',
  ) => GenreMediaEntry[]
}

function uniqueByMediaRef(entries: Iterable<GenreMediaEntry>): GenreMediaEntry[] {
  const unique = new Map<string, GenreMediaEntry>()
  for (const entry of entries) unique.set(entry.ref, entry)
  return Array.from(unique.values())
}

function* genreWithSubgenres(
  parent: GenreMediaEntry[],
  subgenreIds: string[],
  subgenres: Map<string, GenreMediaEntry[]>,
): Iterable<GenreMediaEntry> {
  yield* parent
  for (const id of subgenreIds) yield* subgenres.get(id) ?? []
}

export function useGenreCatalogue(): GenreCatalogueIndex {
  const store = useStore()
  const { customizations } = useGenreCustomizations()
  const { customProviderMappings } = customizations

  return useMemo(() => {
    const allEntries: GenreMediaEntry[] = []
    const entriesByGenre = new Map<string, GenreMediaEntry[]>()
    const entriesBySubgenre = new Map<string, GenreMediaEntry[]>()
    const countsByGenre = new Map<string, number>()
    const countsBySubgenre = new Map<string, number>()
    // Restored caches intentionally survive disabling or disconnecting a
    // provider, but Explore should only present titles that can be opened.
    const enabledXtreamIds = new Set(store.xtreamSources
      .filter((source) => source.enabled !== false && source.connected)
      .map((source) => source.id))
    const providerAvailable = (sourceId: string) => sourceId === 'kinora-server' || enabledXtreamIds.has(sourceId)

    for (const g of CANONICAL_GENRES) {
      entriesByGenre.set(g.id, [])
      entriesBySubgenre.set(g.id, [])
    }

    // 1. Process Movie Titles (Demo, Open Catalogue, and Xtream VOD)
    const standardMovies = filterKidSafeTitles(
      [...(store.demoTitles ? movies : []), ...OPEN_MOVIES],
      store.isKidsMode,
    )

    for (const m of standardMovies) {
      const classified = classifyMovie(m, customProviderMappings)
      const canonicalIds = classified.canonicalGenres.map((g) => g.id)
      const subIds = classified.subgenres.map((g) => g.id)
      const entry: GenreMediaEntry = {
        id: m.id,
        ref: `movie:${m.id}`,
        title: m.title,
        mediaType: 'movies',
        year: m.year,
        posterUrl: m.posterUrl || m.art,
        backdropUrl: m.backdropUrl,
        overview: m.synopsis,
        genres: classified.canonicalGenres.map((g) => g.name),
        canonicalGenreIds: canonicalIds,
        subgenreIds: subIds,
        itemRef: `movie:${m.id}`,
      }
      allEntries.push(entry)

      for (const gid of canonicalIds) {
        entriesByGenre.get(gid)?.push(entry)
      }
      for (const sid of subIds) {
        entriesBySubgenre.get(sid)?.push(entry)
      }
    }

    for (const m of filterKidSafeXtreamTitles(store.xtreamCatalogue.movies.filter((item) => providerAvailable(item.sourceId)), store.isKidsMode)) {
      const classified = classifyMovie(
        {
          title: m.name,
          categoryName: m.categoryName ?? undefined,
          genres: m.categoryName ? [m.categoryName] : [],
        },
        customProviderMappings,
      )
      const canonicalIds = classified.canonicalGenres.map((g) => g.id)
      const subIds = classified.subgenres.map((g) => g.id)
      const routeId = `xt:${m.sourceId}:${m.id}`
      const entry: GenreMediaEntry = {
        id: routeId,
        ref: `movie:${routeId}`,
        title: m.name,
        mediaType: 'movies',
        year: m.year ?? undefined,
        artworkKey: m.artworkKey ?? null,
        overview: m.plot ?? undefined,
        genres: classified.canonicalGenres.map((g) => g.name),
        canonicalGenreIds: canonicalIds,
        subgenreIds: subIds,
        rating: m.rating ?? undefined,
        itemRef: `movie:${routeId}`,
      }
      allEntries.push(entry)

      for (const gid of canonicalIds) {
        entriesByGenre.get(gid)?.push(entry)
      }
      for (const sid of subIds) {
        entriesBySubgenre.get(sid)?.push(entry)
      }
    }

    // 2. Process TV Series
    const standardSeries = filterKidSafeTitles(
      [...(store.demoTitles ? series : []), ...OPEN_SERIES],
      store.isKidsMode,
    )

    for (const s of standardSeries) {
      const classified = classifySeries(s, customProviderMappings)
      const canonicalIds = classified.canonicalGenres.map((g) => g.id)
      const subIds = classified.subgenres.map((g) => g.id)
      const entry: GenreMediaEntry = {
        id: s.id,
        ref: `series:${s.id}`,
        title: s.title,
        mediaType: 'series',
        year: s.years,
        posterUrl: s.posterUrl || s.art,
        backdropUrl: s.backdropUrl,
        overview: s.synopsis,
        genres: classified.canonicalGenres.map((g) => g.name),
        canonicalGenreIds: canonicalIds,
        subgenreIds: subIds,
        itemRef: `series:${s.id}`,
      }
      allEntries.push(entry)

      for (const gid of canonicalIds) {
        entriesByGenre.get(gid)?.push(entry)
      }
      for (const sid of subIds) {
        entriesBySubgenre.get(sid)?.push(entry)
      }
    }

    for (const s of filterKidSafeXtreamTitles(store.xtreamCatalogue.series.filter((item) => providerAvailable(item.sourceId)), store.isKidsMode)) {
      const classified = classifySeries(
        {
          title: s.name,
          categoryName: s.categoryName ?? undefined,
          genres: s.categoryName ? [s.categoryName] : [],
        },
        customProviderMappings,
      )
      const canonicalIds = classified.canonicalGenres.map((g) => g.id)
      const subIds = classified.subgenres.map((g) => g.id)
      const routeId = `xt:${s.sourceId}:${s.id}`
      const entry: GenreMediaEntry = {
        id: routeId,
        ref: `series:${routeId}`,
        title: s.name,
        mediaType: 'series',
        year: s.year ?? undefined,
        artworkKey: s.artworkKey ?? null,
        overview: s.plot ?? undefined,
        genres: classified.canonicalGenres.map((g) => g.name),
        canonicalGenreIds: canonicalIds,
        subgenreIds: subIds,
        rating: s.rating ?? undefined,
        itemRef: `series:${routeId}`,
      }
      allEntries.push(entry)

      for (const gid of canonicalIds) {
        entriesByGenre.get(gid)?.push(entry)
      }
      for (const sid of subIds) {
        entriesBySubgenre.get(sid)?.push(entry)
      }
    }

    // 3. Process Live TV Channels (never expose raw logoUrl or streamUrl here; UI uses ChannelMark)
    for (const ch of filterKidSafeChannels(store.channels, store.isKidsMode)) {
      const classified = classifyChannel(ch, customProviderMappings)
      const canonicalIds = classified.canonicalGenres.map((g) => g.id)
      const subIds = classified.subgenres.map((g) => g.id)
      const entry: GenreMediaEntry = {
        id: ch.id,
        ref: `channel:${ch.id}`,
        title: ch.name,
        mediaType: 'live',
        posterUrl: null,
        backdropUrl: null,
        genres: classified.canonicalGenres.map((g) => g.name),
        canonicalGenreIds: canonicalIds,
        subgenreIds: subIds,
        channelId: ch.id,
        itemRef: `channel:${ch.id}`,
      }
      allEntries.push(entry)

      for (const gid of canonicalIds) {
        entriesByGenre.get(gid)?.push(entry)
      }
      for (const sid of subIds) {
        entriesBySubgenre.get(sid)?.push(entry)
      }
    }

    // 4. Index individual playable audio and book records, not provider directories.
    for (const r of filterKidSafeResources(store.mediaLibrary.allResources, store.isKidsMode)) {
      if (!['music', 'radio', 'podcasts', 'audiobooks', 'books'].includes(r.category) || !hasDirectResourcePlayback(r)) continue
      const classified = classifyAudioResource(r, customProviderMappings)
      const canonicalIds = classified.canonicalGenres.map((g) => g.id)
      const subIds = classified.subgenres.map((g) => g.id)
      const entry: GenreMediaEntry = {
        id: r.id,
        ref: `res:${r.id}`,
        title: r.name,
        mediaType: r.category === 'books' ? 'books' : 'audio',
        posterUrl: r.artworkUrl,
        genres: classified.canonicalGenres.map((g) => g.name),
        canonicalGenreIds: canonicalIds,
        subgenreIds: subIds,
        resourceCategory: r.category,
        itemRef: `res:${r.id}`,
      }
      allEntries.push(entry)

      for (const gid of canonicalIds) {
        entriesByGenre.get(gid)?.push(entry)
      }
      for (const sid of subIds) {
        entriesBySubgenre.get(sid)?.push(entry)
      }
    }

    // Count exactly the same typed records the shelves display. Demo and Open
    // Catalogues share some refs; unrelated formats can share a bare source ID.
    for (const [sid, list] of entriesBySubgenre) {
      const unique = uniqueByMediaRef(list)
      entriesBySubgenre.set(sid, unique)
      countsBySubgenre.set(sid, unique.length)
    }
    for (const genre of CANONICAL_GENRES) {
      const parent = entriesByGenre.get(genre.id) ?? []
      const unique = uniqueByMediaRef(genreWithSubgenres(parent, genre.subgenreIds, entriesBySubgenre))
      entriesByGenre.set(genre.id, unique)
      countsByGenre.set(genre.id, unique.length)
    }

    const getEntriesForGenre = (
      genreId: string,
      subgenreId?: string | null,
      mediaType: MediaType | 'all' = 'all',
    ): GenreMediaEntry[] => {
      const results = subgenreId
        ? entriesBySubgenre.get(subgenreId) ?? []
        : entriesByGenre.get(genreId) ?? []
      return mediaType === 'all' ? results : results.filter((it) => it.mediaType === mediaType)
    }

    return {
      entriesByGenre,
      entriesBySubgenre,
      countsByGenre,
      countsBySubgenre,
      allEntries: uniqueByMediaRef(allEntries),
      getEntriesForGenre,
    }
  }, [store.demoTitles, store.isKidsMode, store.xtreamCatalogue.movies, store.xtreamCatalogue.series, store.xtreamSources, store.channels, store.mediaLibrary.allResources, customProviderMappings])
}

export function genreEntryHref(entry: GenreMediaEntry): string {
  if (entry.mediaType === 'movies') return `/movies/${encodeURIComponent(entry.id)}`
  if (entry.mediaType === 'series') return `/series/${encodeURIComponent(entry.id)}`
  if (entry.mediaType === 'live') return `/live?channel=${encodeURIComponent(entry.channelId ?? entry.id)}`
  if (entry.mediaType === 'books') return '/books'
  const cat = entry.resourceCategory
  if (cat === 'radio') return '/radio'
  if (cat === 'podcasts') return '/podcasts'
  if (cat === 'music') return '/music'
  if (cat === 'audiobooks') return '/audiobooks'
  if (cat === 'documentaries') return '/documentaries'
  if (cat === 'news') return '/news'
  if (cat === 'sports') return '/sports'
  if (cat === 'education') return '/education'
  if (cat === 'gaming') return '/gaming'
  if (cat === 'nature-science') return '/nature-science'
  if (cat === 'archives') return '/archives'
  if (cat === 'culture') return '/culture'
  return `/sources?tab=my-sources&select=${encodeURIComponent(entry.id)}`
}
