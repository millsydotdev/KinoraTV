// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  matchesRule,
  evaluateSmartCollection,
  loadSmartCollections,
  createSmartCollection,
  updateSmartCollection,
  deleteSmartCollection,
  buildUnifiedMediaCatalog,
  getSmartItemRoute,
  type SmartCollection,
  type UnifiedMediaItem,
} from './smartCollections'

const mockItems: UnifiedMediaItem[] = [
  {
    id: 'm-1',
    ref: 'movie:blade-runner',
    title: 'Blade Runner',
    mediaType: 'movie',
    genres: ['Sci-Fi', 'Thriller'],
    year: 1982,
    rating: 8.1,
    resolution: '4k',
    watchedStatus: 'unwatched',
    overview: 'A blade runner must pursue and terminate four replicants.',
  },
  {
    id: 'm-2',
    ref: 'movie:aliens',
    title: 'Aliens',
    mediaType: 'movie',
    genres: ['Sci-Fi', 'Action'],
    year: 1986,
    rating: 8.4,
    resolution: 'hd',
    watchedStatus: 'watched',
    overview: 'Ellen Ripley returns to LV-426 with colonial marines.',
  },
  {
    id: 'm-3',
    ref: 'series:cyberpunk',
    title: 'Cyberpunk Edgerunners',
    mediaType: 'series',
    genres: ['Animation', 'Sci-Fi'],
    year: 2022,
    rating: 8.3,
    resolution: '4k',
    watchedStatus: 'in-progress',
    overview: 'A street kid trying to survive in a technology and body modification-obsessed city.',
  },
  {
    id: 'm-4',
    ref: 'movie:comedy-gold',
    title: 'Laugh Out Loud',
    mediaType: 'movie',
    genres: ['Comedy'],
    year: 2020,
    rating: 6.5,
    resolution: 'sd',
    watchedStatus: 'unwatched',
  },
]

describe('smartCollections', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('matches individual rules accurately', () => {
    const item = mockItems[0]! // Blade Runner (1982, Sci-Fi, 4k, rating 8.1, unwatched)

    expect(matchesRule(item, { field: 'mediaType', value: 'movie' })).toBe(true)
    expect(matchesRule(item, { field: 'mediaType', value: 'series' })).toBe(false)

    expect(matchesRule(item, { field: 'genre', value: 'Sci-Fi' })).toBe(true)
    expect(matchesRule(item, { field: 'genre', value: 'Comedy' })).toBe(false)

    expect(matchesRule(item, { field: 'yearMin', value: 1980 })).toBe(true)
    expect(matchesRule(item, { field: 'yearMin', value: 1990 })).toBe(false)

    expect(matchesRule(item, { field: 'yearMax', value: 1985 })).toBe(true)
    expect(matchesRule(item, { field: 'yearMax', value: 1980 })).toBe(false)

    expect(matchesRule(item, { field: 'minRating', value: 8.0 })).toBe(true)
    expect(matchesRule(item, { field: 'minRating', value: 8.5 })).toBe(false)

    expect(matchesRule(item, { field: 'resolution', value: '4k' })).toBe(true)
    expect(matchesRule(item, { field: 'watchedStatus', value: 'unwatched' })).toBe(true)

    expect(matchesRule(item, { field: 'keyword', value: 'replicants' })).toBe(true)
    expect(matchesRule(item, { field: 'keyword', value: 'aliens' })).toBe(false)
  })

  it('evaluates collections with matchMode all (AND logic)', () => {
    const collection: SmartCollection = {
      id: 'sc-80s-scifi',
      name: '80s Sci-Fi',
      matchMode: 'all',
      rules: [
        { field: 'genre', value: 'Sci-Fi' },
        { field: 'yearMin', value: 1980 },
        { field: 'yearMax', value: 1989 },
      ],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }

    const result = evaluateSmartCollection(collection, mockItems)
    expect(result.map((i) => i.title)).toEqual(['Blade Runner', 'Aliens'])
  })

  it('evaluates collections with matchMode any (OR logic)', () => {
    const collection: SmartCollection = {
      id: 'sc-comedy-or-animation',
      name: 'Comedy or Animation',
      matchMode: 'any',
      rules: [
        { field: 'genre', value: 'Comedy' },
        { field: 'genre', value: 'Animation' },
      ],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }

    const result = evaluateSmartCollection(collection, mockItems)
    expect(result.map((i) => i.title)).toEqual(['Cyberpunk Edgerunners', 'Laugh Out Loud'])
  })

  it('sorts matched items by year, rating, or title', () => {
    const collection: SmartCollection = {
      id: 'sc-top',
      name: 'Top Rated',
      matchMode: 'all',
      rules: [{ field: 'minRating', value: 8.0 }],
      sortBy: 'rating',
      sortOrder: 'desc',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }

    const result = evaluateSmartCollection(collection, mockItems)
    expect(result.map((i) => i.title)).toEqual(['Aliens', 'Cyberpunk Edgerunners', 'Blade Runner'])
  })

  it('saves, loads, and manages collections in localStorage', () => {
    const starters = loadSmartCollections()
    expect(starters.length).toBeGreaterThan(0)

    const created = createSmartCollection({
      name: 'My Custom Collection',
      matchMode: 'all',
      rules: [{ field: 'resolution', value: '4k' }],
    })
    expect(created.status).toBe('saved')
    if (created.status !== 'saved') throw new Error('Expected a durable creation')
    expect(created.value.id).toBeDefined()
    expect(created.value.name).toBe('My Custom Collection')
    expect(loadSmartCollections().some((c) => c.id === created.value.id)).toBe(true)

    const updated = updateSmartCollection(created.value, { name: 'Ultra HD Favorites' })
    expect(updated.status).toBe('saved')
    if (updated.status !== 'saved') throw new Error('Expected a durable edit')
    expect(loadSmartCollections().find((c) => c.id === created.value.id)?.name).toBe('Ultra HD Favorites')
    expect(deleteSmartCollection(created.value)).toEqual({ status: 'stale' })
    expect(deleteSmartCollection(updated.value).status).toBe('saved')
    expect(loadSmartCollections().some((c) => c.id === created.value.id)).toBe(false)
  })

  it('fails closed when reading or writing the exact smart collection preference is refused', () => {
    const key = 'kinora.smart_collections.v1.fixture'
    const draft = { name: 'Retained owner draft', matchMode: 'all' as const, rules: [] }
    const created = createSmartCollection(draft, 'fixture')
    if (created.status !== 'saved') throw new Error('Expected the fixture to save')
    const savedStorage = globalThis.localStorage
    const original = savedStorage.getItem(key)
    let refusals = 0
    vi.stubGlobal('localStorage', {
      getItem: savedStorage.getItem.bind(savedStorage),
      setItem: (storageKey: string, value: string) => {
        if (storageKey !== key) return savedStorage.setItem(storageKey, value)
        refusals++
        throw new DOMException('Fixture quota refusal', 'QuotaExceededError')
      },
    })
    try {
      expect(createSmartCollection(draft, 'fixture')).toEqual({ status: 'storage' })
      expect(updateSmartCollection(created.value, { name: 'Refused edit' }, 'fixture')).toEqual({ status: 'storage' })
      expect(deleteSmartCollection(created.value, 'fixture')).toEqual({ status: 'storage' })
      expect(localStorage.getItem(key)).toBe(original)
      expect(refusals).toBe(3)
    } finally { vi.unstubAllGlobals() }
    localStorage.setItem(key, 'unparsed preference')
    expect(createSmartCollection(draft, 'fixture')).toEqual({ status: 'storage' })
    expect(localStorage.getItem(key)).toBe('unparsed preference')
  })

  it('matches in-progress titles and their canonical series without overriding watched state', () => {
    const resume = { pos: 400, dur: 3600, at: 1 }
    const items = buildUnifiedMediaCatalog(
      [{ id: 'paused', title: 'Paused' }, { id: 'completed', title: 'Completed' }, { id: 'new', title: 'New' }],
      [{ id: 'demo-series', title: 'Demo Series' }, { id: 'watched-episode-series', title: 'No Unfinished Episode' }],
      { series: [{ id: '123', sourceId: 'test', name: 'Xtream Series' }] },
      [{ id: 'local-series', title: 'Local Series', seasons: [{ episodes: [{ id: 'local-ep' }] }] }],
      [],
      ['movie:completed', 'episode:watched-episode-series/finished'],
      {
        'movie:paused': resume,
        'movie:completed': resume,
        'episode:demo-series/episode-one': resume,
        'episode:watched-episode-series/finished': resume,
        'episode:xt:test:123/episode-two': resume,
        'local-episode:local-ep': resume,
      },
    )

    expect(items.find(({ id }) => id === 'completed')?.watchedStatus).toBe('watched')
    expect(items.find(({ id }) => id === 'new')?.watchedStatus).toBe('unwatched')
    expect(items.find(({ id }) => id === 'watched-episode-series')?.watchedStatus).toBe('unwatched')
    expect(items.filter((item) => matchesRule(item, { field: 'watchedStatus', value: 'in-progress' })).map(({ ref }) => ref)).toEqual([
      'movie:paused', 'series:demo-series', 'series:xt:test:123', 'local-series:local-series',
    ])
  })

  it('does not classify unknown or standard-definition local media as HD', () => {
    const items = buildUnifiedMediaCatalog([], [], undefined, [
      { id: 'known-hd', title: 'Known HD', resolution: '1080p' },
      { id: 'known-sd', title: 'Known SD', resolution: '480p' },
      { id: 'unknown', title: 'Unmeasured', resolution: null },
      { id: 'local-series', title: 'Mixed Series', seasons: [] },
    ])
    expect(items.map(({ resolution }) => resolution)).toEqual(['hd', 'sd', undefined, undefined])
    expect(items.filter((item) => matchesRule(item, { field: 'resolution', value: 'hd' })).map(({ id }) => id)).toEqual(['known-hd'])
  })

  it('indexes Xtream movies, Xtream series, and local media with canonical refs and routes', () => {
    const unified = buildUnifiedMediaCatalog(
      [],
      [],
      {
        movies: [{ id: '10', sourceId: 'xt1', name: 'Cosmos 4K', year: 2024, categoryName: 'Documentary' }],
        series: [{ id: '20', sourceId: 'xt1', name: 'Frontier', year: 2023, categoryName: 'Sci-Fi' }],
      },
      [
        { id: 'loc-m1', title: 'Local Film', year: 2021, resolution: '2160p' },
        { id: 'loc-s1', title: 'Local Show', year: 2022, seasons: [[]] },
      ],
      [],
      ['movie:xt:xt1:10'],
    )

    const xtMovie = unified.find((i) => i.ref === 'movie:xt:xt1:10')
    const xtSeries = unified.find((i) => i.ref === 'series:xt:xt1:20')
    const localMovie = unified.find((i) => i.ref === 'local-movie:loc-m1')
    const localSeries = unified.find((i) => i.ref === 'local-series:loc-s1')

    expect(xtMovie?.watchedStatus).toBe('watched')
    expect(xtMovie?.resolution).toBe('4k')
    expect(getSmartItemRoute(xtMovie!)).toBe('/movies/xt%3Axt1%3A10')
    expect(xtSeries?.mediaType).toBe('series')
    expect(getSmartItemRoute(xtSeries!)).toBe('/series/xt%3Axt1%3A20')
    expect(localMovie?.resolution).toBe('4k')
    expect(getSmartItemRoute(localMovie!)).toBe('/watch/local-movie%3Aloc-m1')
    expect(localSeries?.mediaType).toBe('series')
    expect(getSmartItemRoute(localSeries!)).toBe('/series/local-series%3Aloc-s1')
  })
})
