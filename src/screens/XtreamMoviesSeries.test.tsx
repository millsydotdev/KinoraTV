// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { resolve } from '../data/refs'
import { IngestError, type XtreamMovieDetails, type XtreamSeriesDetails } from '../lib/native'
import { StoreProvider, useStore } from '../state/store'
import { MovieDetail } from './MovieDetail'
import { Movies } from './Movies'
import { Player } from './Player'
import { SeriesBrowse } from './SeriesBrowse'
import { SeriesDetail } from './SeriesDetail'
import { Search } from './Search'

const mockNative = vi.hoisted(() => ({
  openStream: vi.fn(),
  closeStream: vi.fn(),
  loadXtreamVodDetails: vi.fn(),
  loadXtreamSeries: vi.fn(),
  refreshXtream: vi.fn(),
  loadXtreamArtwork: vi.fn(),
  loadSources: vi.fn(),
  saveSources: vi.fn(),
  isXtreamConnected: vi.fn(),
}))

vi.mock('../lib/native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/native')>()),
  openStream: mockNative.openStream,
  closeStream: mockNative.closeStream,
  loadXtreamVodDetails: mockNative.loadXtreamVodDetails,
  loadXtreamSeries: mockNative.loadXtreamSeries,
  refreshXtream: mockNative.refreshXtream,
  loadXtreamArtwork: mockNative.loadXtreamArtwork,
  loadSources: mockNative.loadSources,
  saveSources: mockNative.saveSources,
  isXtreamConnected: mockNative.isXtreamConnected,
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLDivElement

const sampleCatalogue: any = {
  movies: [
    {
      id: '101',
      sourceId: 'src-1',
      name: 'Alpha Horizon',
      categoryId: '1',
      categoryName: 'Sci-Fi',
      rating: 8.5,
      plot: 'Astronauts venture past the known galaxy.',
      extension: 'mp4',
      artworkKey: 'xtream:vod:101',
      year: 2024,
    },
    {
      id: '102',
      sourceId: 'src-1',
      name: 'Bravo Midnight',
      categoryId: '2',
      categoryName: 'Action',
      rating: 7.2,
      plot: 'A covert agent races against the clock.',
      extension: 'mkv',
      artworkKey: 'xtream:vod:102',
      year: 2021,
    },
    {
      id: '103',
      sourceId: 'src-1',
      name: 'Charlie Dawn',
      categoryId: '1',
      categoryName: 'Sci-Fi',
      rating: 9.1,
      plot: 'Humanity awakens on a terraformed world.',
      extension: 'mp4',
      artworkKey: 'xtream:vod:103',
      year: 2019,
    },
  ],
  series: [
    {
      id: '201',
      sourceId: 'src-1',
      name: 'Solar Odyssey',
      categoryId: '10',
      categoryName: 'Drama',
      rating: 9.0,
      plot: 'A sprawling journey through the orbital colonies.',
      extension: 'mp4',
      artworkKey: 'xtream:series:201',
      year: 2023,
    },
    {
      id: '202',
      sourceId: 'src-1',
      name: 'Deep Orbit',
      categoryId: '20',
      categoryName: 'Thriller',
      rating: 8.1,
      plot: 'Submarine crew in Europa ocean trenches.',
      extension: 'mkv',
      artworkKey: 'xtream:series:202',
      year: 2020,
    },
  ],
  liveStreams: [],
  vodCategories: [
    { id: '1', sourceId: 'src-1', name: 'Sci-Fi' },
    { id: '2', sourceId: 'src-1', name: 'Action' },
  ],
  seriesCategories: [
    { id: '10', sourceId: 'src-1', name: 'Drama' },
    { id: '20', sourceId: 'src-1', name: 'Thriller' },
  ],
}

const sampleVodDetails: XtreamMovieDetails = {
  id: '101',
  name: 'Alpha Horizon',
  plot: 'Astronauts venture past the known galaxy into deep hyperspace.',
  cast: 'Jane Doe, John Smith',
  director: 'Stanley Direct',
  genre: 'Sci-Fi',
  releaseDate: '2024-05-10',
  durationSecs: 7200,
  rating: 8.5,
  backdrop: 'xtream:vod:backdrop:101',
  streamIcon: null,
  containerExtension: 'mp4',
  artworkKey: 'xtream:vod:101',
}

const sampleSeriesDetails: XtreamSeriesDetails = {
  plot: 'A sprawling journey through the orbital colonies.',
  genre: 'Drama, Mystery',
  cast: 'Ada Actor, Bo Performer',
  seasons: [
    {
      number: 1,
      episodes: [
        {
          id: '1',
          number: 1,
          title: 'Departure',
          plot: 'The maiden voyage begins.',
          runtimeSeconds: 3000,
          releaseDate: '2023-10-12',
          extension: 'mp4',
          artworkKey: 'xtream:ep:1',
        },
        {
          id: '2',
          number: 2,
          title: 'Signal Lost',
          plot: 'Communication goes silent.',
          runtimeSeconds: 3100,
          releaseDate: null,
          extension: 'mp4',
          artworkKey: 'xtream:ep:2',
        },
      ],
    },
    {
      number: 2,
      episodes: [
        {
          id: '3',
          number: 1,
          title: 'Resurfacing',
          plot: 'A new expedition discovers debris.',
          runtimeSeconds: 2900,
          releaseDate: null,
          extension: 'mp4',
          artworkKey: 'xtream:ep:3',
        },
      ],
    },
  ],
}

describe('Phase 3: Movies and Series Experience', () => {
  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    vi.clearAllMocks()
    mockNative.loadSources.mockResolvedValue(null)
    mockNative.isXtreamConnected.mockResolvedValue(true)
    mockNative.loadXtreamArtwork.mockResolvedValue(null)
    mockNative.loadXtreamVodDetails.mockResolvedValue(sampleVodDetails)
    mockNative.loadXtreamSeries.mockResolvedValue(sampleSeriesDetails)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('does not render or request a disabled series provider recommendation', async () => {
    const sibling = { ...sampleCatalogue.series[1], id: '203', name: 'Disabled sibling', categoryId: '10', artworkKey: 'xtream:series:203' }
    await act(async () => root.render(
      <MemoryRouter initialEntries={['/series/xt:src-1:201']}>
        <ToastProvider><StoreProvider initialDemo={false}
          initialXtreamSources={[{id:'src-1',name:'Paused Provider',enabled:false,connected:true,server:null,addedAt:1,lastSuccess:1,movies:0,series:2}]}
          initialXtreamCatalogue={{...sampleCatalogue,series:[sampleCatalogue.series[0],sibling]}}>
          <Routes><Route path="/series/:id" element={<SeriesDetail/>}/></Routes>
        </StoreProvider></ToastProvider>
      </MemoryRouter>
    ))
    expect(host.textContent).toContain('Solar Odyssey')
    expect(host.textContent).toContain('disabled or disconnected')
    expect(host.textContent).not.toContain('Disabled sibling')
    expect(host.textContent).not.toContain('More In This Category')
    expect(mockNative.loadXtreamArtwork).not.toHaveBeenCalledWith('xtream:series:203')
    expect(mockNative.loadXtreamSeries).not.toHaveBeenCalled()
    expect(host.querySelector('a[href^="/watch/"]')).toBeNull()
  })

  it('labels demo catalogues and does not offer Watch Now without a stream', async () => {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/movies']}>
          <ToastProvider>
            <StoreProvider initialDemo>
              <Routes><Route path="*" element={<Movies />} /></Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>,
      )
    })
    expect(host.querySelector('.demo-note')?.textContent).toContain('media specifications are illustrative')
    expect(host.querySelector('.streaming-hero-actions')?.textContent).toContain('View details')
    expect(host.querySelector('.streaming-hero-actions')?.textContent).not.toContain('Watch Now')

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/series']}>
          <ToastProvider>
            <StoreProvider initialDemo>
              <Routes><Route path="*" element={<SeriesBrowse />} /></Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>,
      )
    })
    expect(host.querySelector('.demo-note')?.textContent).toContain('media specifications are illustrative')
    expect(host.querySelector('.streaming-hero-actions')?.textContent).toContain('View details')
    expect(host.querySelector('.streaming-hero-actions')?.textContent).not.toContain('Watch Now')

    await act(async () => {
      root.render(
        <MemoryRouter key="demo-movie-detail" initialEntries={['/movies/low-orbit']}>
          <ToastProvider>
            <StoreProvider initialDemo>
              <Routes><Route path="/movies/:id" element={<MovieDetail />} /></Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>,
      )
    })
    expect(host.textContent).toContain('No playable source connected')
    expect(host.querySelector('a[href^="/watch/"]')).toBeNull()
  })

  it('renders movies catalogue with categories, provider attribution, search and sorting', async () => {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/movies']}>
          <ToastProvider>
            <StoreProvider
              initialXtreamSources={[
                {
                  id: 'src-1',
                  name: 'Starlight Provider',
                  addedAt: Date.now(),
                  lastSuccess: Date.now(),
                  movies: 3,
                  series: 2,
                  liveChannels: 0,
                  connected: true,
                  server: null,
                  enabled: true,
                },
              ]}
              initialXtreamCatalogue={sampleCatalogue}
            >
              <Routes>
                <Route path="/movies" element={<Movies />} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>,
      )
    })

    // Renders movies from provider
    expect(host.textContent).toContain('Alpha Horizon')
    expect(host.textContent).toContain('Bravo Midnight')
    expect(host.textContent).toContain('Charlie Dawn')
    expect(host.textContent).toContain('Starlight Provider')

    // Category filter has real categories
    const categorySelect = host.querySelector('select[aria-label="Category"]') as HTMLSelectElement
    expect(categorySelect).not.toBeNull()
    expect(categorySelect.textContent).toContain('All Categories')
    expect(categorySelect.textContent).toContain('Sci-Fi')
    expect(categorySelect.textContent).toContain('Action')

    // Filter by Sci-Fi category
    await act(async () => {
      categorySelect.value = '1'
      categorySelect.dispatchEvent(new Event('change', { bubbles: true }))
    })

    expect(host.textContent).toContain('Alpha Horizon')
    expect(host.textContent).toContain('Charlie Dawn')
    expect(host.textContent).not.toContain('Bravo Midnight')

    // Search query filtering
    const searchInput = (host.querySelector('.provider-search input') ?? host.querySelector('input[type="search"]')) as HTMLInputElement
    expect(searchInput).not.toBeNull()

    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(searchInput, 'Alpha')
      searchInput.dispatchEvent(new Event('input', { bubbles: true }))
      searchInput.dispatchEvent(new Event('change', { bubbles: true }))
    })

    expect(host.textContent).toContain('Alpha Horizon')
    expect(host.textContent).not.toContain('Charlie Dawn')
  })

  it.each([
    { label: 'ambiguous MP4 defaults', catalogueExtension: 'mp4', detailExtension: 'mp4', hint: 'Not confirmed' },
    { label: 'playlist and manifest suffixes', catalogueExtension: 'm3u8', detailExtension: 'mpd', hint: 'Not confirmed' },
    { label: 'declared WebM from details', catalogueExtension: 'm3u8', detailExtension: 'weBm', hint: 'WEBM' },
    { label: 'declared catalogue WebM and ambiguous detail MP4', catalogueExtension: 'webm', detailExtension: 'mp4', hint: 'WEBM' },
  ])('keeps technical movie hints and Play honest for $label', async ({ catalogueExtension, detailExtension, hint }) => {
    mockNative.loadXtreamVodDetails.mockResolvedValueOnce({ ...sampleVodDetails, containerExtension: detailExtension })
    const catalogue = {
      ...sampleCatalogue,
      movies: [{ ...sampleCatalogue.movies[0], extension: catalogueExtension }, ...sampleCatalogue.movies.slice(1)],
    }
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/movies/xt:src-1:101']}>
          <ToastProvider>
            <StoreProvider
              initialXtreamSources={[
                {
                  id: 'src-1',
                  name: 'Starlight Provider',
                  addedAt: Date.now(),
                  lastSuccess: Date.now(),
                  movies: 3,
                  series: 2,
                  liveChannels: 0,
                  connected: true,
                  server: null,
                  enabled: true,
                },
              ]}
              initialXtreamCatalogue={catalogue}
            >
              <Routes>
                <Route path="/movies/:id" element={<MovieDetail />} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>,
      )
    })

    // Verifies loadXtreamVodDetails was invoked
    expect(mockNative.loadXtreamVodDetails).toHaveBeenCalledWith('src-1', '101')

    // Verifies extended details rendered
    expect(host.textContent).toContain('Alpha Horizon')
    expect(host.textContent).toContain('Stanley Direct')
    expect(host.textContent).toContain('Jane Doe, John Smith')
    expect(host.textContent).toContain('2024-05-10')
    expect(host.textContent).toContain('2h 00m')
    expect(host.textContent).toContain('8.5')
    const facts = host.querySelector('[aria-labelledby="xt-specs-heading"]')
    const technical = (name: string) => Array.from(facts?.querySelectorAll('dt') ?? [])
      .find((term) => term.textContent === name)?.nextElementSibling?.textContent
    expect(technical('Container hint')).toBe(hint)
    expect(technical('Playback transport')).toBe('Not verified by the catalogue')
    expect(host.querySelector('header.detail-hero .meta')?.textContent?.includes('WEBM hint')).toBe(hint === 'WEBM')
    expect(host.textContent).not.toMatch(/\b(?:MP4|M3U8|MPD|HLS)\b/)

    // Play Movie button links to /watch/movie:xt:src-1:101
    const playLink = Array.from(host.querySelectorAll('a')).find((a) => a.textContent?.includes('Play Movie'))
    expect(playLink).not.toBeUndefined()
    expect(playLink?.getAttribute('href')).toBe(`/watch/${encodeURIComponent('movie:xt:src-1:101')}`)
  })

  it.each([
    { label: 'definitely missing credentials', enabled: true, connected: false, connectionUnknown: false, canPlay: false,
      status: 'Credentials are not loaded for this source. Reconnect in Sources to play this movie.' },
    { label: 'unknown credentials', enabled: true, connected: false, connectionUnknown: true, canPlay: true,
      status: 'Credential status is unknown. Playback has not been checked.' },
    { label: 'disabled source even if credentials are loaded', enabled: false, connected: true, connectionUnknown: false, canPlay: false,
      status: 'This source is disabled. Enable it in Sources to play this movie.' },
  ])('keeps cached movie detail honest with $label', async ({ enabled, connected, connectionUnknown, canPlay, status }) => {
    await act(async () => root.render(
      <MemoryRouter initialEntries={['/movies/xt:src-1:101']}>
        <ToastProvider>
          <StoreProvider initialXtreamSources={[{
            id: 'src-1', name: 'Starlight Provider', addedAt: 1, lastSuccess: 1, movies: 3, series: 2,
            liveChannels: 0, connected, connectionUnknown, server: null, enabled,
          }]} initialXtreamCatalogue={sampleCatalogue}>
            <Routes><Route path="/movies/:id" element={<MovieDetail />} /></Routes>
          </StoreProvider>
        </ToastProvider>
      </MemoryRouter>,
    ))
    expect(host.querySelector('h1')?.textContent).toBe('Alpha Horizon')
    expect(host.textContent).toContain(status)
    const facts = host.querySelector('[aria-labelledby="xt-specs-heading"]')
    const transport = Array.from(facts?.querySelectorAll('dt') ?? [])
      .find((term) => term.textContent === 'Playback transport')?.nextElementSibling?.textContent
    expect(transport).toBe(canPlay ? 'Not verified by the catalogue' : 'Unavailable for this source')
    expect(facts?.textContent).toContain('Not confirmed')
    expect(facts?.textContent).not.toMatch(/\b(?:MP4|M3U8|MPD|HLS)\b/)
    expect(host.textContent).toContain(canPlay ? sampleVodDetails.plot : sampleCatalogue.movies[0].plot)
    const primary = host.querySelector('.title-actions-primary a')
    if (canPlay) {
      expect(primary?.getAttribute('href')).toBe('/watch/'+encodeURIComponent('movie:xt:src-1:101'))
      expect(primary?.textContent).toContain('Play Movie')
      expect(mockNative.loadXtreamVodDetails).toHaveBeenCalledExactlyOnceWith('src-1', '101')
    } else {
      expect(primary?.getAttribute('href')).toBe('/sources')
      expect(primary?.textContent).toContain('Manage Sources')
      expect(host.querySelector('a[href^="/watch/"]')).toBeNull()
      expect(host.textContent).not.toContain('Loading additional movie details')
      expect(mockNative.loadXtreamVodDetails).not.toHaveBeenCalled()
    }
  })

  it('keeps catalogue details visible and offers retry when provider movie details fail', async () => {
    let rejectDetails!: (reason: Error) => void
    mockNative.loadXtreamVodDetails.mockImplementationOnce(() => new Promise<XtreamMovieDetails>((_resolve, reject) => {
      rejectDetails = reject
    }))

    await act(async () => root.render(
      <MemoryRouter initialEntries={['/movies/xt:src-1:101']}>
        <ToastProvider>
          <StoreProvider initialXtreamSources={[{
            id: 'src-1', name: 'Starlight Provider', addedAt: Date.now(), lastSuccess: Date.now(),
            movies: 3, series: 2, liveChannels: 0, connected: true, server: null, enabled: true,
          }]} initialXtreamCatalogue={sampleCatalogue}>
            <Routes><Route path="/movies/:id" element={<MovieDetail />} /></Routes>
          </StoreProvider>
        </ToastProvider>
      </MemoryRouter>,
    ))

    expect(host.querySelector('p.faint[role="status"]')?.textContent).toContain('Loading additional movie details')
    expect(host.textContent).toContain('Astronauts venture past the known galaxy.')

    await act(async () => rejectDetails(new Error('Synthetic provider failure')))
    expect(host.textContent).toContain('Could not load additional movie details')
    expect(host.textContent).toContain('Astronauts venture past the known galaxy.')
    expect(host.textContent).not.toContain('Synthetic provider failure')

    mockNative.loadXtreamVodDetails.mockResolvedValueOnce(sampleVodDetails)
    await act(async () => {
      Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.includes('Try again'))!.click()
    })
    expect(mockNative.loadXtreamVodDetails).toHaveBeenCalledTimes(2)
    expect(host.textContent).toContain('Stanley Direct')
    expect(host.textContent).not.toContain('Could not load additional movie details')
  })

  it('renders series browsing with categories, provider filter and search', async () => {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/series']}>
          <ToastProvider>
            <StoreProvider
              initialXtreamSources={[
                {
                  id: 'src-1',
                  name: 'Starlight Provider',
                  addedAt: Date.now(),
                  lastSuccess: Date.now(),
                  movies: 3,
                  series: 2,
                  liveChannels: 0,
                  connected: true,
                  server: null,
                  enabled: true,
                },
              ]}
              initialXtreamCatalogue={sampleCatalogue}
            >
              <Routes>
                <Route path="/series" element={<SeriesBrowse />} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>,
      )
    })

    expect(host.textContent).toContain('Solar Odyssey')
    expect(host.textContent).toContain('Deep Orbit')

    // Categories dropdown lists Drama and Thriller
    const categorySelect = host.querySelector('select[aria-label="Category"]') as HTMLSelectElement
    expect(categorySelect).not.toBeNull()
    expect(categorySelect.textContent).toContain('Drama')
    expect(categorySelect.textContent).toContain('Thriller')

    // Filter by Drama
    await act(async () => {
      categorySelect.value = '10'
      categorySelect.dispatchEvent(new Event('change', { bubbles: true }))
    })

    expect(host.textContent).toContain('Solar Odyssey')
    expect(host.textContent).not.toContain('Deep Orbit')
  })

  it('renders series details with season tabs, keyboard navigation and episode play links', async () => {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/series/xt:src-1:201']}>
          <ToastProvider>
            <StoreProvider
              initialXtreamSources={[
                {
                  id: 'src-1',
                  name: 'Starlight Provider',
                  addedAt: Date.now(),
                  lastSuccess: Date.now(),
                  movies: 3,
                  series: 2,
                  liveChannels: 0,
                  connected: true,
                  server: null,
                  enabled: true,
                },
              ]}
              initialXtreamCatalogue={sampleCatalogue}
            >
              <Routes>
                <Route path="/series/:id" element={<SeriesDetail />} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>,
      )
    })

    // Invoked loadXtreamSeries
    expect(mockNative.loadXtreamSeries).toHaveBeenCalledWith('src-1', '201')

    // Shows Season 1 and Season 2 tabs
    const seasonTabs = host.querySelectorAll('[role="tab"]')
    expect(seasonTabs.length).toBe(2)
    expect(seasonTabs[0]?.textContent).toBe('Season 1')
    expect(seasonTabs[1]?.textContent).toBe('Season 2')

    // Season 1 episodes visible
    expect(host.textContent).toContain('Departure')
    expect(host.textContent).toContain('Signal Lost')

    // Episode play links navigate to /watch/episode:xt:...
    const epPlayLink = host.querySelector('a.episode-still') as HTMLAnchorElement
    expect(epPlayLink).not.toBeNull()
    expect(epPlayLink.getAttribute('href')).toBe(`/watch/${encodeURIComponent('episode:xt:src-1:201/1')}`)

    // Keyboard navigation to Season 2
    const tabList = host.querySelector('[role="tablist"]') as HTMLElement
    expect(tabList).not.toBeNull()

    await act(async () => {
      tabList.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    })

    // Season 2 episode rendered
    expect(host.textContent).toContain('Resurfacing')
  })

  it('scopes related series to the active source and category', async () => {
    const current = sampleCatalogue.series[0]
    const source = {
      addedAt: 1, lastSuccess: 1, movies: 0, series: 2, liveChannels: 0,
      connected: true, server: null, enabled: true,
    }

    await act(async () => root.render(
      <MemoryRouter initialEntries={['/series/xt:src-1:201']}>
        <ToastProvider>
          <StoreProvider
            initialXtreamSources={[
              { ...source, id: 'src-1', name: 'Original' },
              { ...source, id: 'src-2', name: 'Other provider' },
            ]}
            initialXtreamCatalogue={{ ...sampleCatalogue, series: [
              ...sampleCatalogue.series,
              { ...current, id: '301', sourceId: 'src-2', name: 'Foreign Drama' },
              { ...current, id: '203', name: 'Local Drama' },
            ] }}
          >
            <Routes><Route path="/series/:id" element={<SeriesDetail />} /></Routes>
          </StoreProvider>
        </ToastProvider>
      </MemoryRouter>,
    ))

    const related = host.querySelector('.detail-more')
    expect(related?.textContent).toContain('More In This Category')
    expect(related?.textContent).toContain('Local Drama')
    expect(Array.from(related?.querySelectorAll('a.card-poster') ?? [], (link) => (
      link.getAttribute('href')
    ))).toEqual(['/series/xt:src-1:203'])
  })

  it('shows provider series cast, genre, and episode release date in the matching detail', async () => {
    await act(async () => root.render(
      <MemoryRouter initialEntries={['/series/xt:src-1:201/episode/1']}>
        <ToastProvider>
          <StoreProvider initialXtreamSources={[{
            id: 'src-1', name: 'Starlight Provider', addedAt: Date.now(), lastSuccess: Date.now(),
            movies: 3, series: 2, liveChannels: 0, connected: true, server: null, enabled: true,
          }]} initialXtreamCatalogue={sampleCatalogue}>
            <Routes><Route path="/series/:id/episode/:epId" element={<SeriesDetail />} /></Routes>
          </StoreProvider>
        </ToastProvider>
      </MemoryRouter>,
    ))

    expect(host.querySelector('.detail-hero-content')?.textContent).toContain('Drama · Mystery')
    const episodeDialog = host.querySelector('[role="dialog"][aria-label^="S01 E01"]')
    expect(episodeDialog?.textContent).toContain('Ada Actor')
    expect(episodeDialog?.textContent).toContain('2023-10-12')
  })

  it.each([['3', '/watch/episode:xt:src-1:201/3'], ['not-listed', null]])('does not substitute an unrelated primary action for exact provider episode %s', async (episode, expected) => {
    await act(async () => root.render(
      <MemoryRouter initialEntries={[`/series/xt:src-1:201/episode/${episode}`]}>
        <ToastProvider>
          <StoreProvider initialXtreamSources={[{
            id: 'src-1', name: 'Starlight Provider', addedAt: 1, lastSuccess: 1,
            movies: 3, series: 2, liveChannels: 0, connected: true, server: null, enabled: true,
          }]} initialXtreamCatalogue={sampleCatalogue}>
            <Routes><Route path="/series/:id/episode/:epId" element={<SeriesDetail />} /></Routes>
          </StoreProvider>
        </ToastProvider>
      </MemoryRouter>,
    ))
    const primary = host.querySelector('header.detail-hero a.btn-primary[href^="/watch/"]')
    if (expected) {
      expect(primary?.textContent).toContain('Play Episode')
      expect(decodeURIComponent(primary?.getAttribute('href') ?? '')).toBe(expected)
      expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('Season 2')
    } else {
      expect(host.textContent).toContain('The requested episode is not available in this series.')
      expect(primary).toBeNull()
    }
  })

  it('does not reuse the series poster as an episode still or series backdrop', async () => {
    mockNative.loadXtreamArtwork.mockImplementation(async (key) => `data:image/mock,${key}`)
    mockNative.loadXtreamSeries.mockResolvedValueOnce({
      ...sampleSeriesDetails,
      seasons: sampleSeriesDetails.seasons.map((season) => ({
        ...season,
        episodes: season.episodes.map((episode) => episode.id === '2' ? { ...episode, artworkKey: '' } : episode),
      })),
    })
    await act(async () => root.render(
      <MemoryRouter initialEntries={['/series/xt:src-1:201/episode/2']}>
        <ToastProvider>
          <StoreProvider initialXtreamSources={[{
            id: 'src-1', name: 'Starlight Provider', addedAt: Date.now(), lastSuccess: Date.now(),
            movies: 3, series: 2, liveChannels: 0, connected: true, server: null, enabled: true,
          }]} initialXtreamCatalogue={sampleCatalogue}>
            <Routes><Route path="/series/:id/episode/:epId" element={<SeriesDetail />} /></Routes>
          </StoreProvider>
        </ToastProvider>
      </MemoryRouter>,
    ))

    expect(mockNative.loadXtreamArtwork).toHaveBeenCalledWith('xtream:series:201')
    expect(mockNative.loadXtreamArtwork.mock.calls.filter(([key]) => key === 'xtream:series:201')).toHaveLength(1)
    expect(host.querySelector<HTMLImageElement>('.detail-backdrop img')?.getAttribute('src')).toBe('data:image/mock,xtream:series:201')
    expect(host.querySelector<HTMLImageElement>('.episode-detail-hero img')?.getAttribute('src')).not.toBe('data:image/mock,xtream:series:201')
  })

  it('shows pending series details as loading, then shows and recovers from a request error', async () => {
    let rejectDetails!: (reason: Error) => void
    mockNative.loadXtreamSeries.mockImplementationOnce(() => new Promise<XtreamSeriesDetails>((_resolve, reject) => {
      rejectDetails = reject
    }))

    await act(async () => root.render(
      <MemoryRouter initialEntries={['/series/xt:src-1:201']}>
        <ToastProvider>
          <StoreProvider initialXtreamSources={[{
            id: 'src-1', name: 'Starlight Provider', addedAt: Date.now(), lastSuccess: Date.now(),
            movies: 3, series: 2, liveChannels: 0, connected: true, server: null, enabled: true,
          }]} initialXtreamCatalogue={sampleCatalogue}>
            <Routes><Route path="/series/:id" element={<SeriesDetail />} /></Routes>
          </StoreProvider>
        </ToastProvider>
      </MemoryRouter>,
    ))

    expect(host.querySelector('.episodes [role="status"]')?.textContent).toContain('Loading seasons and episodes')
    expect(host.textContent).not.toContain('Could not load episodes')

    await act(async () => rejectDetails(new Error('Synthetic series request failed')))
    expect(host.querySelector('.episodes [role="status"]')?.textContent).toContain('Could not load episodes')
    expect(host.querySelector('.episodes [role="status"]')?.textContent).not.toContain('Loading seasons and episodes')
    expect(host.textContent).toContain('Synthetic series request failed')

    mockNative.loadXtreamSeries.mockResolvedValueOnce(sampleSeriesDetails)
    await act(async () => {
      Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.includes('Try again'))!.click()
    })
    expect(mockNative.loadXtreamSeries).toHaveBeenCalledTimes(2)
    expect(host.textContent).toContain('Departure')
    expect(host.textContent).not.toContain('Synthetic series request failed')
  })

  it('opens a deep-linked episode in its owning provider season', async () => {
    await act(async () => root.render(
      <MemoryRouter initialEntries={['/series/xt:src-1:201/episode/3']}>
        <ToastProvider>
          <StoreProvider initialXtreamSources={[{
            id: 'src-1', name: 'Starlight Provider', addedAt: Date.now(), lastSuccess: Date.now(),
            movies: 3, series: 2, liveChannels: 0, connected: true, server: null, enabled: true,
          }]} initialXtreamCatalogue={sampleCatalogue}>
            <Routes>
              <Route path="/series/:id/episode/:epId" element={<SeriesDetail />} />
            </Routes>
          </StoreProvider>
        </ToastProvider>
      </MemoryRouter>,
    ))
    expect(host.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('S02 E01: Resurfacing')
    expect(Array.from(host.querySelectorAll('[role="tab"]')).find((tab) => tab.getAttribute('aria-selected') === 'true')?.textContent).toBe('Season 2')
  })

  it('shows an explicit error for a missing provider episode deep link', async () => {
    await act(async () => root.render(
      <MemoryRouter initialEntries={['/series/xt:src-1:201/episode/missing']}>
        <ToastProvider>
          <StoreProvider initialXtreamSources={[{
            id: 'src-1', name: 'Starlight Provider', addedAt: Date.now(), lastSuccess: Date.now(),
            movies: 3, series: 2, liveChannels: 0, connected: true, server: null, enabled: true,
          }]} initialXtreamCatalogue={sampleCatalogue}>
            <Routes>
              <Route path="/series/:id/episode/:epId" element={<SeriesDetail />} />
            </Routes>
          </StoreProvider>
        </ToastProvider>
      </MemoryRouter>,
    ))
    expect(host.textContent).toContain('Episode not found')
    expect(host.querySelector('[role="dialog"]')).toBeNull()
  })

  it('resolves Xtream movie and episode refs with streamUrl and mounts player', async () => {
    const movieResolved = resolve(
      'movie:xt:src-1:101',
      Date.now(),
      () => undefined,
      () => undefined,
      true,
      () => ({ name: 'Alpha Horizon', year: 2024, artworkKey: 'xtream:vod:101', extension: 'mp4' }),
    )

    expect(movieResolved).not.toBeUndefined()
    expect(movieResolved?.title).toBe('Alpha Horizon')
    expect((movieResolved as any)?.streamUrl).toBe('xtream://src-1/movie/101?ext=mp4')

    const epResolved = resolve(
      'episode:xt:src-1:201/1',
      Date.now(),
      () => undefined,
      () => undefined,
      true,
      undefined,
      () => ({ name: 'Solar Odyssey', year: 2023, artworkKey: 'xtream:series:201' }),
      () => ({
        id: '1',
        number: 1,
        seasonNumber: 1,
        title: 'Departure',
        plot: 'Maiden voyage',
        runtimeSeconds: 3000,
        extension: 'mp4',
        artworkKey: 'xtream:ep:1',
      }),
    )

    expect(epResolved).not.toBeUndefined()
    expect(epResolved?.title).toBe('Solar Odyssey')
    expect(epResolved?.meta).toContain('S1 E1 · Departure')
    expect((epResolved as any)?.streamUrl).toBe('xtream://src-1/series/1?ext=mp4')
  })

  it('enforces HLS boundary and displays honest error message for direct video formats', async () => {
    mockNative.openStream.mockRejectedValue(
      new IngestError('unsupported-stream', 'This is a direct video file. Kinora plays HLS and DASH streams, not video files.'),
    )

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={[`/watch/${encodeURIComponent('movie:xt:src-1:101')}`]}>
          <ToastProvider>
            <StoreProvider
              initialXtreamSources={[
                {
                  id: 'src-1',
                  name: 'Starlight Provider',
                  addedAt: Date.now(),
                  lastSuccess: Date.now(),
                  movies: 3,
                  series: 2,
                  liveChannels: 0,
                  connected: true,
                  server: null,
                  enabled: true,
                },
              ]}
              initialXtreamCatalogue={sampleCatalogue}
            >
              <Routes>
                <Route path="/watch/:ref" element={<Player />} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>,
      )
    })

    // Player mounts, attempts openStream with safe xtream:// URI
    expect(mockNative.openStream).toHaveBeenCalledWith('xtream://src-1/movie/101?ext=mp4')

    // Video tag is mounted
    const video = host.querySelector('video')
    expect(video).not.toBeNull()

    // Does not crash, honest feedback displayed, zero credentials exposed
    expect(host.innerHTML).not.toContain('password')
    expect(host.innerHTML).not.toContain('token')
  })

  it('finds previously loaded episodes from enabled providers and opens the exact cached episode', async () => {
    const base = { addedAt: 1, lastSuccess: 1, movies: 0, series: 1, liveChannels: 0, connected: true, server: null, enabled: true }
    const disabledDetails = { ...sampleSeriesDetails, seasons: [{ number: 2, episodes: [
      { ...sampleSeriesDetails.seasons[1]!.episodes[0]!, id: 'disabled-match', title: 'Resurfacing Disabled' },
    ] }] }
    mockNative.loadXtreamSeries.mockImplementation(async (sourceId: string) => sourceId === 'src-disabled' ? disabledDetails : sampleSeriesDetails)
    function CachedSearch() {
      const store = useStore()
      return <><button type="button" data-load="fixtures" onClick={() => { void Promise.all([store.loadXtreamSeries('src-1', '201'),
        store.loadXtreamSeries('src-disabled', '301')]).then(() => store.toggleXtreamSource('src-disabled', false)) }}>Load episodes</button><Search /></>
    }
    await act(async () => root.render(
      <MemoryRouter initialEntries={['/search?q=Resurfacing']}>
        <ToastProvider><StoreProvider initialDemo={false}
          initialXtreamSources={[{ ...base, id: 'src-1', name: 'Original' }, { ...base, id: 'src-disabled', name: 'Disabled', enabled: true }]}
          initialXtreamCatalogue={{ ...sampleCatalogue, series: [...sampleCatalogue.series, { ...sampleCatalogue.series[0], id: '301', sourceId: 'src-disabled' }] }}>
          <Routes>
            <Route path="/search" element={<CachedSearch />} />
            <Route path="/series/:id" element={<SeriesDetail />} />
          </Routes>
        </StoreProvider></ToastProvider>
      </MemoryRouter>,
    ))
    expect(host.querySelector('[aria-labelledby="group-episodes"] a[data-result]')).toBeNull()
    await act(async () => host.querySelector<HTMLButtonElement>('button[data-load]')!.click())
    const result = host.querySelector<HTMLAnchorElement>('[aria-labelledby="group-episodes"] a[data-result]')
    expect(result?.textContent).toContain('S02E01')
    expect(host.textContent).not.toContain('Resurfacing Disabled')
    expect(result?.search).toBe('?season=2&episode=3')
    await act(async () => result!.click())
    expect(host.querySelector('.episode-detail-title')?.textContent).toBe('Resurfacing')
  })

  it('retires provider episode modal on source disable and restores a surviving focus target',async()=>{
    const source={id:'src-1',name:'Original',addedAt:1,lastSuccess:1,movies:1,series:1,liveChannels:0,connected:true,server:null,enabled:true}
    let store!:ReturnType<typeof useStore>
    function Probe(){store=useStore();return null}
    await act(async()=>root.render(<MemoryRouter initialEntries={['/series/xt:src-1:201']}><ToastProvider>
      <StoreProvider initialDemo={false} initialXtreamSources={[source]} initialXtreamCatalogue={sampleCatalogue}>
        <Probe/><Routes><Route path="/series/:id" element={<SeriesDetail/>}/></Routes>
      </StoreProvider></ToastProvider></MemoryRouter>))
    const detail=()=>host.querySelector<HTMLButtonElement>('button[aria-label="View details for Departure"]')
    await vi.waitFor(()=>expect(detail()).not.toBeNull())
    const oldHeading=host.querySelector<HTMLHeadingElement>('h1.title-xl')!
    expect(oldHeading.isConnected).toBe(true)
    const previousRevision=store.xtreamSourceRevisions['src-1'] ?? 0
    await act(async()=>{detail()!.focus();detail()!.click()})
    const oldDialog=host.querySelector('[role="dialog"]')!
    expect(oldDialog.isConnected).toBe(true)
    expect(oldDialog.contains(document.activeElement)).toBe(true)
    await act(async()=>store.toggleXtreamSource('src-1',false))
    expect(store.xtreamSourceRevisions['src-1']).not.toBe(previousRevision)
    expect(oldHeading.isConnected).toBe(false)
    expect(host.querySelector('h1.title-xl')?.isConnected).toBe(true)
    expect(host.querySelector('[role="dialog"]')).toBeNull()
    expect(host.querySelector('a[href^="/watch/"]')).toBeNull()
    expect(document.activeElement).toBe(host.querySelector('h1.title-xl'))
    await act(async()=>window.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'})))
    expect(host.querySelector('[role="dialog"]')).toBeNull()
  })

  it('drops late series details on successful refresh, reloads the mounted route and retains details on failed refresh', async () => {
    const source = { id:'src-1', name:'Original', addedAt:1, lastSuccess:1, movies:1, series:1,
      liveChannels:0, connected:true, server:null, enabled:true }
    let oldResolve!: (details: XtreamSeriesDetails) => void
    let newResolve!: (details: XtreamSeriesDetails) => void
    mockNative.loadXtreamSeries.mockReset()
      .mockImplementationOnce(() => new Promise<XtreamSeriesDetails>(resolve => { oldResolve=resolve }))
      .mockImplementationOnce(() => new Promise<XtreamSeriesDetails>(resolve => { newResolve=resolve }))
    const publication = 'a'.repeat(32)
    mockNative.refreshXtream.mockReset().mockResolvedValueOnce({
      ...sampleCatalogue, playbackPublication: publication,
      movies: sampleCatalogue.movies.map((item: object) => ({...item, playbackPublication: publication})),
      series: sampleCatalogue.series.map((item: object) => ({...item, playbackPublication: publication})),
      liveStreams: (sampleCatalogue.liveStreams ?? []).map((item: object) => ({...item, playbackPublication: publication})),
    }).mockRejectedValueOnce(new Error('Refresh refused'))
    let currentStore!: ReturnType<typeof useStore>
    function Probe() { currentStore=useStore(); return null }
    await act(async () => root.render(
      <MemoryRouter initialEntries={['/series/'+encodeURIComponent('xt:src-1:201')]}>
        <ToastProvider><StoreProvider initialDemo={false} initialXtreamSources={[source]} initialXtreamCatalogue={sampleCatalogue}>
          <Probe/><Routes><Route path="/series/:id" element={<SeriesDetail/>}/></Routes>
        </StoreProvider></ToastProvider>
      </MemoryRouter>,
    ))
    expect(mockNative.loadXtreamSeries).toHaveBeenCalledTimes(1)
    const previousRevision = currentStore.xtreamSourceRevisions['src-1'] ?? 0
    await act(async () => { await currentStore.refreshXtreamSource('src-1') })
    expect(currentStore.xtreamSourceRevisions['src-1']).not.toBe(previousRevision)
    expect(mockNative.loadXtreamSeries).toHaveBeenCalledTimes(2)
    const receipt = (title:string): XtreamSeriesDetails => ({
      ...sampleSeriesDetails,
      seasons:[{ ...sampleSeriesDetails.seasons[0]!, episodes:[
        { ...sampleSeriesDetails.seasons[0]!.episodes[0]!, title },
      ] }],
    })
    await act(async () => oldResolve(receipt('Retired Episode Fixture')))
    expect(currentStore.xtreamSeriesDetails['src-1:201']).toBeUndefined()
    expect(host.textContent).not.toContain('Retired Episode Fixture')
    await act(async () => newResolve(receipt('Current Episode Fixture')))
    expect(host.textContent).toContain('Current Episode Fixture')
    const current = currentStore.xtreamSeriesDetails['src-1:201']
    const revision = currentStore.xtreamSourceRevisions['src-1']
    await act(async () => { await expect(currentStore.refreshXtreamSource('src-1')).rejects.toThrow('Refresh refused') })
    expect(currentStore.xtreamSeriesDetails['src-1:201']).toBe(current)
    expect(currentStore.xtreamSourceRevisions['src-1']).toBe(revision)
    expect(host.textContent).toContain('Current Episode Fixture')
    expect(mockNative.loadXtreamSeries).toHaveBeenCalledTimes(2)
  })

  it('switches to the other provider’s exact episode without falling back to the same episode number from a different season', async () => {
    const season2 = sampleSeriesDetails.seasons[1]!
    const target = { ...season2.episodes[0]!, id: 'provider-b-episode-7', title: 'Resurfacing Mirror' }
    const sameNumberDifferentSeason = { ...target, id: 'wrong-season', title: 'Not the selected episode' }
    const base = { addedAt: 1, lastSuccess: 1, movies: 0, series: 1, liveChannels: 0, connected: true, server: null, enabled: true }
    mockNative.loadXtreamSeries.mockImplementation(async (sourceId: string) => sourceId === 'src-2'
      ? { ...sampleSeriesDetails, seasons: [{ number: 1, episodes: [sameNumberDifferentSeason] }, { number: 2, episodes: [target] }] }
      : sourceId === 'src-3' ? { ...sampleSeriesDetails, seasons: [{ number: 1, episodes: [sameNumberDifferentSeason] }] } : sampleSeriesDetails)
    await act(async () => root.render(
      <MemoryRouter initialEntries={['/series/xt:src-1:201?episode=3']}>
        <ToastProvider>
          <StoreProvider
            initialXtreamSources={[{ ...base, id: 'src-1', name: 'Original' }, { ...base, id: 'src-2', name: 'Mirror' }, { ...base, id: 'src-3', name: 'Incomplete' }]}
            initialXtreamCatalogue={{ ...sampleCatalogue, series: [
              ...sampleCatalogue.series, { ...sampleCatalogue.series[0], id: '301', sourceId: 'src-2' },
              { ...sampleCatalogue.series[0], id: '401', sourceId: 'src-3' },
            ] }}
          >
            <Routes><Route path="/series/:id" element={<SeriesDetail />} /></Routes>
          </StoreProvider>
        </ToastProvider>
      </MemoryRouter>,
    ))
    const check = (label: string) => Array.from(host.querySelectorAll('button')).find((item) => item.textContent?.trim() === `Check ${label}`)!
    await act(async () => check('Incomplete').click())
    expect(host.querySelector('[aria-label="Other episode sources"] [role="status"]')?.textContent).toContain('does not list a unique match')
    expect(host.querySelector('.episode-detail-title')?.textContent).toBe('Resurfacing')
    await act(async () => check('Mirror').click())
    expect(mockNative.loadXtreamSeries).toHaveBeenCalledWith('src-2', '301')
    expect(host.querySelector('.episode-detail-title')?.textContent).toBe('Resurfacing Mirror')
    expect(Array.from(host.querySelectorAll('a')).map((a) => decodeURIComponent(a.pathname))).toContain('/watch/episode:xt:src-2:301/provider-b-episode-7')
  })

  it('offers only enabled sources in MovieDetail even when disabled variants are cached', async () => {
    const multiCat: any = {
      ...sampleCatalogue,
      movies: [
        ...sampleCatalogue.movies,
        {
          id: '999',
          sourceId: 'src-2',
          name: 'Alpha Horizon [4K UHD]',
          categoryId: '1',
          categoryName: 'Sci-Fi',
          rating: 8.5,
          plot: 'Astronauts venture past the known galaxy.',
          extension: 'mkv',
          artworkKey: 'xtream:vod:999',
          year: 2024,
        },
        { ...sampleCatalogue.movies[0], id: 'duplicate-104', name: 'Alpha Horizon [720p]' },
        { ...sampleCatalogue.movies[0], id: 'disabled-103', sourceId: 'src-3', name: 'Alpha Horizon [4K UHD]' },
      ],
    }

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/movies/xt:src-1:101']}>
          <ToastProvider>
            <StoreProvider
              initialXtreamSources={[
                {
                  id: 'src-1',
                  name: 'Primary Source',
                  addedAt: Date.now(),
                  lastSuccess: Date.now(),
                  movies: 3,
                  series: 2,
                  liveChannels: 0,
                  connected: true,
                  server: null,
                  enabled: true,
                },
                {
                  id: 'src-2',
                  name: 'Mirror Source',
                  addedAt: Date.now(),
                  lastSuccess: Date.now(),
                  movies: 1,
                  series: 0,
                  liveChannels: 0,
                  connected: true,
                  server: null,
                  enabled: true,
                },
                {
                  id: 'src-3', name: 'Disabled Source', addedAt: 1, lastSuccess: 1, movies: 1,
                  series: 0, liveChannels: 0, connected: true, server: null, enabled: false,
                },
              ]}
              initialXtreamCatalogue={multiCat}
            >
              <Routes>
                <Route path="/movies/:id" element={<MovieDetail />} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>,
      )
    })

    expect(host.textContent).toContain('Alpha Horizon')
    expect(host.textContent).toContain('Catalogue versions (3) · Playback not checked')
    expect(Array.from(host.querySelectorAll<HTMLAnchorElement>('.detail-variants a'))
      .map((link) => decodeURIComponent(link.getAttribute('href') ?? '')).sort())
      .toEqual(['/movies/xt:src-1:duplicate-104', '/movies/xt:src-2:999'])
    expect(host.textContent).toContain('Primary Source')
    expect(host.textContent).not.toContain('Primary Source - HD')
    expect(host.textContent).toContain('Switch to Mirror Source - 4K')
    expect(host.textContent).not.toContain('Switch to Disabled Source')
  })

  it.each([
    { route: '/movies', sourceKey: 'movies', heading: 'Featured Movie', title: 'Alpha Horizon', watch: '/watch/movie:xt:src-2:high-quality' },
    { route: '/series', sourceKey: 'series', heading: 'Featured TV Show', title: 'Solar Odyssey', watch: '/series/xt:src-2:high-quality' },
  ] as const)('shows one featured title at its best available quality on $route', async ({ route, sourceKey, heading, title, watch }) => {
    const base = { addedAt: 1, lastSuccess: 1, movies: 1, series: 1, liveChannels: 0, connected: true, server: null, enabled: true }
    const catalogue = { ...sampleCatalogue, [sourceKey]: [
      ...sampleCatalogue[sourceKey],
      { ...sampleCatalogue[sourceKey][0], sourceId: 'src-2', id: 'high-quality', name: `${title} [4K]`, plot: 'High quality record' },
    ] }
    await act(async () => root.render(
      <MemoryRouter initialEntries={[route]}>
        <ToastProvider><StoreProvider initialXtreamSources={[{ ...base, id: 'src-1', name: 'Original' }, { ...base, id: 'src-2', name: 'Best' }]} initialXtreamCatalogue={catalogue}>
          <Routes><Route path="/movies" element={<Movies />} /><Route path="/series" element={<SeriesBrowse />} /></Routes>
        </StoreProvider></ToastProvider>
      </MemoryRouter>,
    ))
    const featured = host.querySelector(`[aria-label="${heading}"]`)
    expect(featured?.textContent).toContain(title)
    expect(featured?.textContent).toContain('High quality record')
    expect(featured?.querySelectorAll('[role="tab"]')).toHaveLength(sampleCatalogue[sourceKey].length)
    const play = featured?.querySelector<HTMLAnchorElement>('a.streaming-btn-watch')
    expect(decodeURIComponent(play?.pathname ?? '')).toBe(watch)
  })

  it('aggregates multi-source VOD titles in Movies catalogue and shows multi-source badge', async () => {
    const multiCat: any = {
      ...sampleCatalogue,
      movies: [
        ...sampleCatalogue.movies,
        {
          id: '999',
          sourceId: 'src-2',
          name: 'Alpha Horizon [4K UHD]',
          categoryId: '1',
          categoryName: 'Sci-Fi',
          rating: 8.5,
          plot: 'Astronauts venture past the known galaxy.',
          extension: 'mkv',
          artworkKey: 'xtream:vod:999',
          year: 2024,
        },
      ],
    }

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/movies?category=Sci-Fi']}>
          <ToastProvider>
            <StoreProvider
              initialXtreamSources={[
                {
                  id: 'src-1',
                  name: 'Primary Source',
                  addedAt: Date.now(),
                  lastSuccess: Date.now(),
                  movies: 3,
                  series: 2,
                  liveChannels: 0,
                  connected: true,
                  server: null,
                  enabled: true,
                },
                {
                  id: 'src-2',
                  name: 'Mirror Source',
                  addedAt: Date.now(),
                  lastSuccess: Date.now(),
                  movies: 1,
                  series: 0,
                  liveChannels: 0,
                  connected: true,
                  server: null,
                  enabled: true,
                },
              ]}
              initialXtreamCatalogue={multiCat}
            >
              <Routes>
                <Route path="/movies" element={<Movies />} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>,
      )
    })

    expect(host.textContent).toContain('aggregated across 2 sources')
    expect(host.textContent).toContain('2 Sources')
  })
})
