// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { StoreProvider } from '../state/store'
import { LocalMediaProvider } from '../state/localMedia'
import { mediaServerManager, type MediaServerEpisode, type MediaServerItem, type MediaServerSeason } from '../lib/mediaServer'
import { SeriesDetail } from './SeriesDetail'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const sampleSeries: MediaServerItem = {
  id: 'show-1',
  serverId: 'srv-1',
  serverType: 'jellyfin',
  libraryId: 'lib-1',
  kind: 'series',
  title: 'Orbital Transit',
  year: 2026,
  overview: 'A freight crew charts deep-space relay stations.',
  posterUrl: '',
  backdropUrl: '',
  streamUrl: '',
}

const seasonsFixture: MediaServerSeason[] = [
  { id: 'sn-1', seriesId: 'show-1', name: 'Season 1', seasonNumber: 1, episodesCount: 1 },
  { id: 'sn-2', seriesId: 'show-1', name: 'Season 2', seasonNumber: 2, episodesCount: 1 },
]

const season1Episodes: MediaServerEpisode[] = [
  { id: 'ep-101', seriesId: 'show-1', seasonId: 'sn-1', name: 'Docking Bay', seasonNumber: 1, episodeNumber: 1, overview: 'First launch.', durationMs: 2700_000, stillUrl: '', streamUrl: 'http://127.0.0.1:8096/ep-101.mp4' },
]

const season2Episodes: MediaServerEpisode[] = [
  { id: 'ep-201', seriesId: 'show-1', seasonId: 'sn-2', name: 'Outer Relay', seasonNumber: 2, episodeNumber: 1, overview: 'Second voyage.', durationMs: 2900_000, stillUrl: '', streamUrl: 'http://127.0.0.1:8096/ep-201.mp4' },
]

let host: HTMLDivElement | null = null
let root: Root | null = null

beforeEach(() => {
  localStorage.clear()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  vi.spyOn(mediaServerManager, 'getCachedItems').mockReturnValue([sampleSeries])
  vi.spyOn(mediaServerManager, 'loadServers').mockReturnValue([
    { id: 'srv-1', name: 'Home Jellyfin', serverType: 'jellyfin', url: 'http://127.0.0.1:8096', authToken: '' },
  ])
})

afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  host?.remove()
  root = null
  host = null
  vi.restoreAllMocks()
})

async function mountSeries(route = '/series/ms:srv-1:show-1') {
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[route]}>
        <ToastProvider>
          <StoreProvider initialDemo={false}>
            <LocalMediaProvider>
              <Routes>
                <Route path="/series/:id" element={<SeriesDetail />} />
              </Routes>
            </LocalMediaProvider>
          </StoreProvider>
        </ToastProvider>
      </MemoryRouter>,
    )
  })
}

describe('SeriesDetail dimensional skeletons, async race safety, and retry', () => {
  it('renders dimensional season and episode skeletons and ignores stale out-of-order season responses', async () => {
    const seasonsReq = deferred<MediaServerSeason[]>()
    const epReqS1 = deferred<MediaServerEpisode[]>()
    const epReqS2 = deferred<MediaServerEpisode[]>()

    vi.spyOn(mediaServerManager, 'getSeasons').mockReturnValueOnce(seasonsReq.promise)
    const getEpisodesSpy = vi.spyOn(mediaServerManager, 'getEpisodes').mockImplementation((_srv, _series, seasonId) => {
      if (seasonId === 'sn-1') return epReqS1.promise
      return epReqS2.promise
    })

    await mountSeries()

    // While seasons are loading, dimensional season tabs + episode cards skeleton should render (not plain text only)
    const skeleton = document.querySelector('.episodes-skeleton')
    expect(skeleton?.getAttribute('aria-busy')).toBe('true')
    expect(document.querySelectorAll('.episodes-skeleton-tab').length).toBeGreaterThanOrEqual(3)
    expect(document.querySelectorAll('.episode-card-skeleton').length).toBeGreaterThanOrEqual(3)

    // Resolve seasons -> triggers Season 1 episodes fetch (which stays pending)
    await act(async () => {
      seasonsReq.resolve(seasonsFixture)
      await Promise.resolve()
    })
    expect(getEpisodesSpy).toHaveBeenCalledWith('srv-1', 'show-1', 'sn-1')
    expect(document.querySelector('.episodes-skeleton')).not.toBeNull()

    // User switches rapidly to Season 2 before Season 1 finishes
    const season2Tab = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
      .find((tab) => tab.textContent?.includes('Season 2'))
    expect(season2Tab).toBeDefined()
    await act(async () => {
      season2Tab!.click()
      await Promise.resolve()
    })
    expect(getEpisodesSpy).toHaveBeenCalledWith('srv-1', 'show-1', 'sn-2')

    // Season 2 resolves first, then stale Season 1 resolves later
    await act(async () => {
      epReqS2.resolve(season2Episodes)
      await Promise.resolve()
    })
    expect(document.body.textContent).toContain('Outer Relay')

    await act(async () => {
      epReqS1.resolve(season1Episodes)
      await Promise.resolve()
    })
    // Stale Season 1 response must NOT overwrite Season 2 episodes
    expect(document.body.textContent).toContain('Outer Relay')
    expect(document.body.textContent).not.toContain('Docking Bay')
    expect(document.querySelector('.episodes-skeleton')).toBeNull()
  })

  it('recovers from a media server seasons failure through the Try again action', async () => {
    const getSeasonsSpy = vi.spyOn(mediaServerManager, 'getSeasons')
      .mockRejectedValueOnce(new Error('Media server timed out.'))
      .mockResolvedValueOnce(seasonsFixture)
    vi.spyOn(mediaServerManager, 'getEpisodes').mockResolvedValue(season1Episodes)

    await mountSeries()
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(document.body.textContent).toContain('Unable to load episodes')
    expect(document.body.textContent).toContain('Media server timed out.')
    const retryBtn = [...document.querySelectorAll<HTMLButtonElement>('button')]
      .find((btn) => btn.textContent?.trim() === 'Try again')
    expect(retryBtn).toBeDefined()

    await act(async () => {
      retryBtn!.click()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(getSeasonsSpy).toHaveBeenCalledTimes(2)
    expect(document.body.textContent).toContain('Docking Bay')
  })
})
