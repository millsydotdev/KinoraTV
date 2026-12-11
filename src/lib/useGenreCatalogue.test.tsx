// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { genreEntryHref, useGenreCatalogue, type GenreCatalogueIndex } from './useGenreCatalogue'
import type { MediaResource } from '../data/personalLibrary'

const { state } = vi.hoisted(() => ({
  state: {
    demoTitles: true,
    isKidsMode: false,
    channels: [],
    mediaLibrary: { allResources: [] as MediaResource[], isSourceEnabled: (id: string) => id !== 'linked-off' },
    xtreamSources: [{ id: 'example', enabled: true, connected: true }],
    xtreamCatalogue: { movies: [] as unknown[], series: [] as unknown[] },
  },
}))

vi.mock('../state/store', () => ({ useStore: () => state }))
vi.mock('../state/genreCustomizations', () => ({
  useGenreCustomizations: () => ({ customizations: { customProviderMappings: {} } }),
}))

function readCatalogue(): GenreCatalogueIndex {
  let result: GenreCatalogueIndex | undefined
  const host = document.createElement('div')
  const root = createRoot(host)
  function Read() {
    result = useGenreCatalogue()
    return null
  }
  try {
    act(() => root.render(<Read />))
    return result!
  } finally {
    act(() => root.unmount())
  }
}

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('counts each visible demo science-fiction title only once', () => {
  const catalogue = readCatalogue()
  const entries = catalogue.getEntriesForGenre('science-fiction')
  expect(entries.length).toBeGreaterThan(0)
  expect(catalogue.countsByGenre.get('science-fiction')).toBe(entries.length)
})

it('keeps different formats with the same source ID in the parent and subgenre', () => {
  const sample = { id: 'shared', sourceId: 'example', categoryName: 'Space Opera' }
  state.xtreamCatalogue.movies = [{ ...sample, name: 'A movie' }]
  state.xtreamCatalogue.series = [{ ...sample, name: 'A series' }]
  try {
    const catalogue = readCatalogue()
    const parent = 'science-fiction'
    const subgenre = 'scifi-space-opera'
    const movieRef = 'movie:xt:example:shared'
    const seriesRef = 'series:xt:example:shared'
    expect(catalogue.getEntriesForGenre(parent).map(({ ref }) => ref)).toEqual(expect.arrayContaining([movieRef, seriesRef]))
    expect(catalogue.getEntriesForGenre(parent, subgenre).map(({ ref }) => ref)).toEqual([movieRef, seriesRef])
    expect(catalogue.countsBySubgenre.get(subgenre)).toBe(2)
    expect(catalogue.getEntriesForGenre(parent, subgenre, 'series').map(({ ref }) => ref)).toEqual([seriesRef])
  } finally {
    state.xtreamCatalogue.movies = []
    state.xtreamCatalogue.series = []
  }
})


it('counts an individual genre station, not a directory or feed carrying a sample', () => {
  const sample: MediaResource = {
    id: 'station', name: 'A station', description: '', resourceType: 'stream', category: 'radio', subcategory: 'rock',
    url: 'https://example.invalid/station', provider: 'Example', discoveryUrl: 'https://example.invalid',
    dateDiscovered: '', lastVerified: '', verificationStatus: 'discovered', provides: '', supportedByKinora: true,
    playbackUrl: 'https://example.invalid/audio', playbackType: 'audio', tags: ['Rock'],
  }
  state.mediaLibrary.allResources = [
    sample,
    { ...sample, id: 'directory', resourceType: 'directory' },
    { ...sample, id: 'feed', resourceType: 'rss', category: 'podcasts' },
    { ...sample, id: 'episode', resourceType: 'web', category: 'podcasts' },
    { ...sample, id: 'book-directory', category: 'books', resourceType: 'opds' },
    { ...sample, id: 'linked-off' },
    { ...sample, id: 'linked-unavailable', verificationStatus: 'unavailable' },
    { ...sample, id: 'https://example.invalid/not-an-id' },
  ]
  try {
    const catalogue = readCatalogue()
    expect(catalogue.allEntries.filter((entry) => entry.ref.startsWith('res:')).map((entry) => entry.ref)).toEqual(['res:station', 'res:episode'])
    const station = catalogue.allEntries.find((entry) => entry.ref === 'res:station')
    expect(station?.mediaType).toBe('audio')
    expect(genreEntryHref(station!)).toBe('/radio?station=station')
    expect(genreEntryHref(catalogue.allEntries.find((entry) => entry.ref === 'res:episode')!)).toBe('/podcasts')
  } finally {
    state.mediaLibrary.allResources = []
  }
})
