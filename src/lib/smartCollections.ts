import type { Progress } from '../data/types'

export type MediaType = 'movie' | 'series' | 'channel' | 'local'
export type WatchedStatus = 'all' | 'unwatched' | 'in-progress' | 'watched'

export interface UnifiedMediaItem {
  id: string
  ref: string
  title: string
  mediaType: MediaType
  genres: string[]
  year?: number
  rating?: number
  resolution?: '4k' | 'hd' | 'sd'
  watchedStatus?: 'unwatched' | 'in-progress' | 'watched'
  overview?: string
  posterUrl?: string
  bannerUrl?: string
  runtimeMinutes?: number
}

export type SmartRuleField =
  | 'mediaType'
  | 'genre'
  | 'yearMin'
  | 'yearMax'
  | 'minRating'
  | 'watchedStatus'
  | 'resolution'
  | 'keyword'

export interface SmartCollectionRule {
  field: SmartRuleField
  value: string | number
}

export interface SmartCollection {
  id: string
  name: string
  description?: string
  icon?: string
  rules: SmartCollectionRule[]
  matchMode: 'all' | 'any'
  sortBy?: 'year' | 'rating' | 'title'
  sortOrder?: 'asc' | 'desc'
  createdAt: number
  updatedAt: number
}

export interface SmartCollectionConfig {
  version: 1
  collections: SmartCollection[]
}

export const STARTER_SMART_COLLECTIONS: SmartCollection[] = [
  {
    id: 'sc-unwatched-4k',
    name: 'Unwatched 4K Releases',
    description: 'High-definition 4K titles ready to watch',
    icon: 'sparkles',
    matchMode: 'all',
    rules: [
      { field: 'resolution', value: '4k' },
      { field: 'watchedStatus', value: 'unwatched' },
    ],
    sortBy: 'rating',
    sortOrder: 'desc',
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
  {
    id: 'sc-80s-scifi',
    name: '80s Sci-Fi & Fantasy',
    description: 'Iconic retro futuristic and fantasy cinema from 1980 to 1989',
    icon: 'film',
    matchMode: 'all',
    rules: [
      { field: 'genre', value: 'Sci-Fi' },
      { field: 'yearMin', value: 1980 },
      { field: 'yearMax', value: 1989 },
    ],
    sortBy: 'year',
    sortOrder: 'asc',
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
  {
    id: 'sc-top-series',
    name: 'Top Rated Series',
    description: 'Acclaimed television shows rated 8.0 or higher',
    icon: 'series',
    matchMode: 'all',
    rules: [
      { field: 'mediaType', value: 'series' },
      { field: 'minRating', value: 8.0 },
    ],
    sortBy: 'rating',
    sortOrder: 'desc',
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
]

export function getSmartCollectionStorageKey(profileId?: string): string {
  return profileId && profileId !== 'default'
    ? `kinora.smart_collections.v1.${profileId}`
    : 'kinora.smart_collections.v1'
}

function readSmartCollections(profileId?: string): SmartCollection[] | null {
  try {
    const raw = localStorage.getItem(getSmartCollectionStorageKey(profileId))
    if (raw === null) return [...STARTER_SMART_COLLECTIONS]
    const parsed = JSON.parse(raw) as Partial<SmartCollectionConfig> | null
    return Array.isArray(parsed?.collections) ? parsed.collections : null
  } catch {
    return null
  }
}

export function loadSmartCollections(profileId?: string): SmartCollection[] {
  return readSmartCollections(profileId) ?? [...STARTER_SMART_COLLECTIONS]
}

function saveSmartCollections(collections: SmartCollection[], profileId?: string): boolean {
  try {
    const payload: SmartCollectionConfig = {
      version: 1,
      collections,
    }
    localStorage.setItem(getSmartCollectionStorageKey(profileId), JSON.stringify(payload))
    return true
  } catch {
    return false
  }
}

export function matchesRule(item: UnifiedMediaItem, rule: SmartCollectionRule): boolean {
  switch (rule.field) {
    case 'mediaType':
      return item.mediaType.toLowerCase() === String(rule.value).toLowerCase()

    case 'genre': {
      const target = String(rule.value).toLowerCase()
      return item.genres.some((g) => g.toLowerCase().includes(target))
    }

    case 'yearMin': {
      const min = typeof rule.value === 'number' ? rule.value : parseInt(String(rule.value), 10)
      return item.year !== undefined && !isNaN(min) && item.year >= min
    }

    case 'yearMax': {
      const max = typeof rule.value === 'number' ? rule.value : parseInt(String(rule.value), 10)
      return item.year !== undefined && !isNaN(max) && item.year <= max
    }

    case 'minRating': {
      const minR = typeof rule.value === 'number' ? rule.value : parseFloat(String(rule.value))
      return item.rating !== undefined && !isNaN(minR) && item.rating >= minR
    }

    case 'watchedStatus':
      return item.watchedStatus === rule.value

    case 'resolution':
      return item.resolution === rule.value

    case 'keyword': {
      const kw = String(rule.value).toLowerCase()
      return (
        item.title.toLowerCase().includes(kw) ||
        (item.overview !== undefined && item.overview.toLowerCase().includes(kw))
      )
    }

    default:
      return true
  }
}

export function evaluateSmartCollection(
  collection: SmartCollection,
  items: UnifiedMediaItem[],
): UnifiedMediaItem[] {
  if (collection.rules.length === 0) return [...items]

  const matched = items.filter((item) => {
    if (collection.matchMode === 'any') {
      return collection.rules.some((rule) => matchesRule(item, rule))
    }
    return collection.rules.every((rule) => matchesRule(item, rule))
  })

  // Apply sorting if configured
  if (collection.sortBy) {
    const isAsc = collection.sortOrder === 'asc'
    matched.sort((a, b) => {
      if (collection.sortBy === 'year') {
        const valA = a.year ?? 0
        const valB = b.year ?? 0
        return isAsc ? valA - valB : valB - valA
      }
      if (collection.sortBy === 'rating') {
        const valA = a.rating ?? 0
        const valB = b.rating ?? 0
        return isAsc ? valA - valB : valB - valA
      }
      if (collection.sortBy === 'title') {
        return isAsc ? a.title.localeCompare(b.title) : b.title.localeCompare(a.title)
      }
      return 0
    })
  }

  return matched
}

type SmartCollectionDraft = Omit<SmartCollection, 'id' | 'createdAt' | 'updatedAt'>
type SmartCollectionVersion = Pick<SmartCollection, 'id' | 'createdAt' | 'updatedAt'>
type SmartCollectionWrite<T> = { status: 'saved'; value: T } | { status: 'storage' | 'stale' }

function matchesSavedVersion(collection: SmartCollection, expected: SmartCollectionVersion): boolean {
  return collection.id === expected.id &&
    collection.createdAt === expected.createdAt && collection.updatedAt === expected.updatedAt
}

export function createSmartCollection(
  collection: SmartCollectionDraft,
  profileId?: string,
): SmartCollectionWrite<SmartCollection> {
  const existing = readSmartCollections(profileId)
  if (!existing) return { status: 'storage' }
  const newCollection: SmartCollection = {
    ...collection,
    id: `sc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }
  return saveSmartCollections([...existing, newCollection], profileId)
    ? { status: 'saved', value: newCollection } : { status: 'storage' }
}

export function updateSmartCollection(
  expected: SmartCollectionVersion,
  updates: Partial<SmartCollectionDraft>,
  profileId?: string,
): SmartCollectionWrite<SmartCollection> {
  const existing = readSmartCollections(profileId)
  if (!existing) return { status: 'storage' }
  const idx = existing.findIndex((collection) => matchesSavedVersion(collection, expected))
  if (idx === -1) return { status: 'stale' }

  const previous = existing[idx]!
  const updated: SmartCollection = {
    ...previous,
    ...updates,
    updatedAt: Math.max(Date.now(), Number.isFinite(previous.updatedAt) ? previous.updatedAt + 1 : 0),
  }
  const next = [...existing]
  next[idx] = updated
  return saveSmartCollections(next, profileId) ? { status: 'saved', value: updated } : { status: 'storage' }
}

export function deleteSmartCollection(expected: SmartCollectionVersion, profileId?: string): SmartCollectionWrite<undefined> {
  const existing = readSmartCollections(profileId)
  if (!existing) return { status: 'storage' }
  const idx = existing.findIndex((collection) => matchesSavedVersion(collection, expected))
  if (idx === -1) return { status: 'stale' }
  const next = existing.filter((_, index) => index !== idx)
  return saveSmartCollections(next, profileId) ? { status: 'saved', value: undefined } : { status: 'storage' }
}

export function getSmartItemRoute(item: UnifiedMediaItem): string {
  if (item.ref.startsWith('channel:')) return `/watch/${encodeURIComponent(item.ref)}`
  if (item.ref.startsWith('local-movie:')) return `/watch/${encodeURIComponent(item.ref)}`
  if (item.ref.startsWith('local-series:')) return `/series/${encodeURIComponent(item.ref)}`
  if (item.ref.startsWith('movie:')) return `/movies/${encodeURIComponent(item.ref.slice('movie:'.length))}`
  if (item.ref.startsWith('series:')) return `/series/${encodeURIComponent(item.ref.slice('series:'.length))}`
  return item.mediaType === 'series' ? `/series/${encodeURIComponent(item.id)}` : `/movies/${encodeURIComponent(item.id)}`
}

function classifyLocalResolution(value: unknown): UnifiedMediaItem['resolution'] {
  if (typeof value !== 'string') return undefined
  switch (value.trim().toLowerCase()) {
    case '4k':
    case '4k hdr':
    case '2160p':
    case 'uhd':
      return '4k'
    case '720p':
    case '1080p':
    case '1080i':
    case 'hd':
    case 'fhd':
      return 'hd'
    case '480p':
    case '480i':
    case '576p':
    case '576i':
    case 'sd':
      return 'sd'
    default:
      return undefined
  }
}

export function buildUnifiedMediaCatalog(
  demoMovies: any[] = [],
  demoSeries: any[] = [],
  xtreamCatalogue?: { movies?: any[]; series?: any[] },
  localItems: any[] = [],
  channels: any[] = [],
  watchedRefs: string[] = [],
  progress: Readonly<Record<string, Progress>> = {},
): UnifiedMediaItem[] {
  const watchedSet = new Set(watchedRefs)
  const resumeRefs = new Set(Object.keys(progress).filter((ref) => !watchedSet.has(ref)))
  const seriesWithResumableEpisodes = new Set<string>()
  for (const ref of resumeRefs) {
    if (!ref.startsWith('episode:')) continue
    const separator = ref.lastIndexOf('/')
    if (separator > 'episode:'.length && separator < ref.length - 1) {
      seriesWithResumableEpisodes.add(`series:${ref.slice('episode:'.length, separator)}`)
    }
  }

  const status = (ref: string, hasResumableEpisode = seriesWithResumableEpisodes.has(ref)): UnifiedMediaItem['watchedStatus'] =>
    watchedSet.has(ref) ? 'watched' : resumeRefs.has(ref) || hasResumableEpisode ? 'in-progress' : 'unwatched'
  const items: UnifiedMediaItem[] = []

  // 1. Catalog Movies
  for (const m of demoMovies) {
    const ref = `movie:${m.id}`
    items.push({
      id: m.id,
      ref,
      title: m.title,
      mediaType: 'movie',
      genres: m.genres || [],
      year: m.year,
      rating: m.rating ? parseFloat(String(m.rating)) : undefined,
      resolution: m.tags?.includes('4K') ? '4k' : 'hd',
      watchedStatus: status(ref),
      overview: m.synopsis,
      posterUrl: m.posterUrl || m.poster || m.art,
      bannerUrl: m.backdropUrl || m.backdrop,
      runtimeMinutes: m.runtime,
    })
  }

  // 2. Catalog Series
  for (const s of demoSeries) {
    const ref = `series:${s.id}`
    items.push({
      id: s.id,
      ref,
      title: s.title,
      mediaType: 'series',
      genres: s.genres || [],
      year: s.year ?? (typeof s.years === 'string' ? parseInt(s.years, 10) || undefined : undefined),
      rating: s.rating ? parseFloat(String(s.rating)) : undefined,
      resolution: s.tags?.includes('4K') ? '4k' : 'hd',
      watchedStatus: status(ref),
      overview: s.synopsis,
      posterUrl: s.posterUrl || s.poster || s.art,
      bannerUrl: s.backdropUrl || s.backdrop,
    })
  }

  // 3. Xtream Movies
  if (xtreamCatalogue?.movies) {
    for (const xm of xtreamCatalogue.movies) {
      const rawId = String(xm.stream_id || xm.id)
      const ref = xm.sourceId ? `movie:xt:${xm.sourceId}:${rawId}` : `xtream-movie:${rawId}`
      items.push({
        id: rawId,
        ref,
        title: xm.name || xm.title || 'Movie',
        mediaType: 'movie',
        genres: xm.categoryName ? [xm.categoryName] : xm.category_name ? [xm.category_name] : ['Movies'],
        year: xm.year ? parseInt(String(xm.year), 10) : undefined,
        rating: xm.rating ? parseFloat(String(xm.rating)) : undefined,
        resolution: (xm.name && xm.name.toLowerCase().includes('4k')) ? '4k' : 'hd',
        watchedStatus: status(ref),
        posterUrl: xm.stream_icon,
      })
    }
  }

  // 3b. Xtream Series
  if (xtreamCatalogue?.series) {
    for (const xs of xtreamCatalogue.series) {
      const rawId = String(xs.series_id || xs.id)
      const ref = xs.sourceId ? `series:xt:${xs.sourceId}:${rawId}` : `xtream-series:${rawId}`
      items.push({
        id: rawId,
        ref,
        title: xs.name || xs.title || 'Series',
        mediaType: 'series',
        genres: xs.categoryName ? [xs.categoryName] : xs.category_name ? [xs.category_name] : ['Series'],
        year: xs.year ? parseInt(String(xs.year), 10) : undefined,
        rating: xs.rating ? parseFloat(String(xs.rating)) : undefined,
        resolution: (xs.name && xs.name.toLowerCase().includes('4k')) ? '4k' : 'hd',
        watchedStatus: status(ref),
        posterUrl: xs.cover || xs.stream_icon,
      })
    }
  }

  // 4. Local media items
  for (const l of localItems) {
    const isSeries = l.kind === 'series' || l.kind === 'episode' || Array.isArray(l.seasons)
    const ref = isSeries ? `local-series:${l.id}` : `local-movie:${l.id}`
    const hasResumableEpisode = isSeries && Array.isArray(l.seasons) && l.seasons.some(
      (season: { episodes?: { id: string }[] }) => season.episodes?.some((episode) => resumeRefs.has(`local-episode:${episode.id}`)),
    )
    items.push({
      id: l.id,
      ref,
      title: l.title || l.name,
      mediaType: isSeries ? 'series' : 'movie',
      genres: l.genres || ['Local'],
      year: l.year,
      resolution: classifyLocalResolution(l.resolution),
      watchedStatus: status(ref, hasResumableEpisode),
    })
  }

  // 5. Channels
  for (const c of channels) {
    const ref = `channel:${c.id}`
    items.push({
      id: c.id,
      ref,
      title: c.name,
      mediaType: 'channel',
      genres: c.categories || [c.group || 'Live TV'],
      resolution: c.hd ? 'hd' : 'sd',
      watchedStatus: 'unwatched',
      posterUrl: c.logoUrl || undefined,
    })
  }

  return items
}
