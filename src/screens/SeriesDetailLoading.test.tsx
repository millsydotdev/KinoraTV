// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { StoreProvider } from '../state/store'
import { LocalMediaProvider, useLocalMedia } from '../state/localMedia'
import { mediaServerEpisodeRef } from '../data/refs'
import { artworkEngine } from '../data/artworkEngine'
import { DEFAULT_METADATA_CONFIG, saveMetadataConfig } from '../data/metadataProviders'
import { mediaServerManager, type MediaServerEpisode, type MediaServerItem, type MediaServerSeason } from '../lib/mediaServer'
import { JellyfinAdapter } from '../lib/mediaServer/jellyfin'
import { SeriesDetail } from './SeriesDetail'
import * as native from '../lib/native'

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
  await saveMetadataConfig(DEFAULT_METADATA_CONFIG)
})

async function mountSeries(route = '/series/ms:srv-1:show-1') {
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[route]}>
        <ToastProvider>
          <StoreProvider initialDemo={false}>
            <LocalMediaProvider>
              <Routes>
                <Route path="/series/:id/episode/:epId" element={<SeriesDetail />} />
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
  it('opens the exact local episode from its canonical deep link and keeps series ownership', async () => {
    const first = { id: 'local-first', seriesId: 'owned', filePath: '/fixture/first.webm', seasonNumber: 1, episodeNumber: 1, title: 'Local pilot', fileSizeBytes: 1, durationSecs: 60, artPath: null, resolution: null, container: 'webm' }
    const second = { ...first, id: 'local-second', filePath: '/fixture/second.webm', episodeNumber: 2, title: 'Local sequel' }
    vi.spyOn(native, 'getLocalMediaCatalogue').mockResolvedValue({
      movies: [],
      series: [{
        id: 'owned', libraryId: 'local-lib', folderPath: '/fixture/owned', title: 'Local series', year: 2024,
        artPath: null, backdropPath: null, seasons: [{ seasonNumber: 1, episodes: [first, second] }],
      }],
      totalMediaBytes: 2,
    })

    await mountSeries('/series/local-series:owned/episode/local-second')
    await vi.waitFor(() => expect(host?.querySelector('h1.title-xl')?.textContent).toBe('Local series'))

    const play = host?.querySelector<HTMLAnchorElement>('.detail-hero .detail-actions a[href^="/watch/"]')
    expect(play?.getAttribute('href')).toBe('/watch/local-episode%3Alocal-second')
    expect(play?.textContent).toContain('Play S1 E2')
    expect(host?.querySelector('[aria-current="true"]')?.textContent).toContain('Local sequel')
    expect(host?.querySelectorAll('[aria-current="true"]')).toHaveLength(1)
  })

  it('keeps a missing local episode deep link non-playable and distinguishes ready from stale availability', async () => {
    const episode = {
      id: 'local-present', seriesId: 'owned', filePath: '/fixture/present.webm', seasonNumber: 1, episodeNumber: 1,
      title: 'Indexed episode', fileSizeBytes: 1, durationSecs: 60, artPath: null, resolution: null, container: 'webm',
    }
    const catalogue = {
      movies: [],
      series: [{
        id: 'owned', libraryId: 'local-lib', folderPath: '/fixture/owned', title: 'Local series', year: 2024,
        artPath: null, backdropPath: null, seasons: [{ seasonNumber: 1, episodes: [episode] }],
      }],
      totalMediaBytes: 1,
    }
    const read = vi.spyOn(native, 'getLocalMediaCatalogue').mockResolvedValueOnce(catalogue)
      .mockRejectedValueOnce(new Error('Fixture index refused'))
    let local!: ReturnType<typeof useLocalMedia>
    function Probe() { local = useLocalMedia(); return null }

    await act(async () => root!.render(
      <MemoryRouter initialEntries={['/series/local-series:owned/episode/missing']}>
        <ToastProvider><StoreProvider initialDemo={false}><LocalMediaProvider>
          <Probe />
          <Routes>
            <Route path="/series/:id/episode/:epId" element={<SeriesDetail />} />
            <Route path="/series/:id" element={<SeriesDetail />} />
          </Routes>
        </LocalMediaProvider></StoreProvider></ToastProvider>
      </MemoryRouter>,
    ))

    const missingStatus = () => Array.from(host?.querySelectorAll('[role="status"]') ?? [], node => node.textContent ?? '').join(' ')
    const play = () => host?.querySelector<HTMLAnchorElement>('.detail-hero .detail-actions a[href^="/watch/"]')
    await vi.waitFor(() => expect(missingStatus()).toContain('not in the current local library'))
    expect(play()).toBeNull()
    expect(host?.textContent).toContain('Indexed episode')
    expect(host?.querySelector('[aria-current="true"]')).toBeNull()
    expect(host?.querySelector('[role="dialog"]')).toBeNull()

    await act(async () => { await local.refreshCatalogue() })
    expect(read).toHaveBeenCalledTimes(2)
    expect(missingStatus()).toContain('not in the last checked local index')
    expect(play()).toBeNull()
    expect(host?.textContent).toContain('Indexed episode')
    expect(host?.querySelector('[aria-current="true"]')).toBeNull()
    expect(host?.querySelector('[role="dialog"]')).toBeNull()
  })

  it('opens the local episode detail on its exact canonical playback and artwork owner', async () => {
    const first = {id:'local-first',seriesId:'owned',filePath:'/fixture/first.webm',seasonNumber:1,episodeNumber:1,title:'Local pilot',fileSizeBytes:1,durationSecs:60,artPath:'/art/local-first.png',resolution:null,container:'webm'}
    const second = {...first,id:'local-second',filePath:'/fixture/second.webm',episodeNumber:2,title:'Local sequel',artPath:null}
    vi.spyOn(native,'getLocalMediaCatalogue').mockResolvedValue({movies:[],series:[{
      id:'owned',libraryId:'local-lib',folderPath:'/fixture/owned',title:'Local series',year:2024,artPath:'/art/own-poster.png',backdropPath:null,
      seasons:[{seasonNumber:1,episodes:[first,second]}],
    }],totalMediaBytes:2})
    await mountSeries('/series/local-series:owned')
    const detail = () => host?.querySelector<HTMLButtonElement>('button[aria-label="View details for Local pilot"]')
    await vi.waitFor(() => expect(detail()).not.toBeNull())
    const opener=detail()!
    await act(async () => { opener.focus(); opener.click() })
    const dialog = () => host?.querySelector('[role="dialog"][aria-label="S01 E01: Local pilot"]')
    expect(dialog()).not.toBeNull()
    expect(dialog()?.querySelector('a[href^="/watch/"]')?.getAttribute('href')).toBe('/watch/local-episode%3Alocal-first')
    const image=()=>host?.querySelector<HTMLImageElement>('.episode-detail-hero-media img:not(.art-ambient-blur)')
    await vi.waitFor(()=>expect(image()?.getAttribute('src')).toBe('/art/local-first.png'))
    const next=dialog()?.querySelector<HTMLButtonElement>('button.is-next')!
    await act(async()=>next.click())
    const nextDialog=host?.querySelector('[role="dialog"][aria-label="S01 E02: Local sequel"]')
    expect(nextDialog?.querySelector('a[href^="/watch/"]')?.getAttribute('href')).toBe('/watch/local-episode%3Alocal-second')
    await vi.waitFor(()=>expect(image()?.getAttribute('src')).toBe('/art/own-poster.png'))
    const nextImage = image()!
    Object.defineProperties(nextImage,{naturalWidth:{value:200,configurable:true},naturalHeight:{value:300,configurable:true}})
    await act(async()=>nextImage.dispatchEvent(new Event('load')))
    expect(nextDialog?.textContent).toContain('Episode-specific still unavailable (series poster shown)')
    await act(async()=>nextDialog?.querySelector<HTMLButtonElement>('button[aria-label="Close episode details"]')?.click())
    expect(host?.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('closes a removed local episode modal and focuses the surviving series or route return', async () => {
    const first={id:'local-first',seriesId:'owned',filePath:'/fixture/first.webm',seasonNumber:1,episodeNumber:1,title:'Local pilot',fileSizeBytes:1,durationSecs:60,artPath:null,resolution:null,container:'webm'}
    const second={...first,id:'local-second',filePath:'/fixture/second.webm',episodeNumber:2,title:'Local sequel'}
    const series={id:'owned',libraryId:'local-lib',folderPath:'/fixture/owned',title:'Local series',year:2024,artPath:null,backdropPath:null,seasons:[{seasonNumber:1,episodes:[first,second]}]}
    const catalogue={movies:[],series:[series],totalMediaBytes:2}
    const read=vi.spyOn(native,'getLocalMediaCatalogue').mockResolvedValue(catalogue)
    let local!:ReturnType<typeof useLocalMedia>
    function Probe(){local=useLocalMedia();return null}
    await act(async()=>root!.render(<MemoryRouter initialEntries={['/series/local-series:owned']}><ToastProvider><StoreProvider initialDemo={false}><LocalMediaProvider>
      <Probe/><Routes><Route path="/series/:id" element={<SeriesDetail/>}/></Routes>
    </LocalMediaProvider></StoreProvider></ToastProvider></MemoryRouter>))
    const detail=(name:string)=>host?.querySelector<HTMLButtonElement>('button[aria-label="View details for '+name+'"]')
    await vi.waitFor(()=>expect(detail('Local pilot')).not.toBeNull())
    await act(async()=>{detail('Local pilot')!.focus();detail('Local pilot')!.click()})
    expect(host?.querySelector('[role="dialog"]')).not.toBeNull()
    read.mockResolvedValue({...catalogue,series:[{...series,seasons:[{seasonNumber:1,episodes:[second]}]}]})
    await act(async()=>{await local.refreshCatalogue()})
    expect(host?.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(host?.querySelector('h1.title-xl'))
    await act(async()=>{detail('Local sequel')!.focus();detail('Local sequel')!.click()})
    expect(host?.querySelector('[role="dialog"]')).not.toBeNull()
    read.mockResolvedValue({movies:[],series:[],totalMediaBytes:0})
    await act(async()=>{await local.refreshCatalogue()})
    expect(host?.querySelector('[role="dialog"]')).toBeNull()
    expect(host?.textContent).toContain('TV show not found')
    expect(document.activeElement?.textContent).toContain('Browse TV shows')
  })

  it('distinguishes a held initial local index, failed retry, retained refresh and confirmed removal', async () => {
    const episode = {id:'local-owned-episode',seriesId:'local-owned',filePath:'/fixture/owned.webm',seasonNumber:1,episodeNumber:1,title:'Owned local episode',fileSizeBytes:1,durationSecs:60,artPath:null,resolution:null,container:'webm'}
    const catalogue = {movies:[],series:[{id:'local-owned',libraryId:'owned-lib',folderPath:'/fixture/owned',title:'Owned local series',year:2024,artPath:null,backdropPath:null,seasons:[{seasonNumber:1,episodes:[episode]}]}],totalMediaBytes:1}
    const initial = deferred<typeof catalogue>()
    const refresh = deferred<typeof catalogue>()
    const read = vi.spyOn(native,'getLocalMediaCatalogue').mockReturnValueOnce(initial.promise)
      .mockResolvedValueOnce(catalogue).mockReturnValueOnce(refresh.promise).mockResolvedValueOnce({movies:[],series:[],totalMediaBytes:0})
    let local!: ReturnType<typeof useLocalMedia>
    function Probe(){local=useLocalMedia();return null}
    await act(async()=>root!.render(<MemoryRouter initialEntries={['/series/local-series:local-owned']}><ToastProvider><StoreProvider initialDemo={false}><LocalMediaProvider>
      <Probe/><Routes><Route path="/series/:id" element={<SeriesDetail/>}/></Routes>
    </LocalMediaProvider></StoreProvider></ToastProvider></MemoryRouter>))
    expect(host?.querySelector('.episodes-skeleton')?.getAttribute('aria-busy')).toBe('true')
    expect(host?.querySelectorAll('.episode-card-skeleton')).toHaveLength(3)
    expect(host?.textContent).not.toContain('TV show not found')
    await act(async()=>{initial.reject(new Error('Fixture index refused'))})
    expect(host?.textContent).toContain('Local TV library unavailable')
    expect(host?.textContent).not.toContain('TV show not found')
    const retry=()=>Array.from(host!.querySelectorAll<HTMLButtonElement>('button')).find(b=>b.textContent?.trim()==='Retry local index')!
    expect(retry()).toBeDefined()
    await act(async()=>retry().click())
    const detail=()=>host?.querySelector<HTMLButtonElement>('button[aria-label="View details for Owned local episode"]')
    expect(detail()).not.toBeNull()
    const was=detail()
    await act(async()=>{void local.refreshCatalogue()})
    expect(host?.textContent).toContain('Refreshing the local index. Last checked episodes remain visible.')
    expect(detail()).toBe(was)
    await act(async()=>{refresh.reject(new Error('Fixture recheck refused'))})
    expect(host?.textContent).toContain('The local index could not be verified. Last checked episodes are shown.')
    expect(detail()).toBe(was)
    expect(host?.textContent).not.toContain('TV show not found')
    await act(async()=>retry().click())
    expect(read).toHaveBeenCalledTimes(4)
    expect(detail()).toBeNull()
    expect(host?.textContent).toContain('TV show not found')
    expect(host?.textContent).not.toContain('Last checked episodes')
  })

  it('falls back to the exact media-server series poster when a supplied backdrop fails', async () => {
    vi.mocked(mediaServerManager.getCachedItems).mockImplementation((serverId) =>
      serverId === 'srv-1' ? [{ ...sampleSeries,
        backdropUrl: 'https://fixture.example.invalid/show-1/backdrop.jpg',
        posterUrl: 'https://fixture.example.invalid/show-1/poster.jpg',
      }] : [],
    )
    vi.spyOn(mediaServerManager, 'getSeasons').mockResolvedValue([])
    await mountSeries('/series/ms:srv-1:show-1')
    const img = () => host?.querySelector<HTMLImageElement>('.detail-backdrop img:not(.art-ambient-blur)')
    await vi.waitFor(() => expect(img()?.getAttribute('src')).toContain('/show-1/backdrop.jpg'))
    await act(async () => { img()!.dispatchEvent(new Event('error')) })
    await vi.waitFor(() => expect(img()?.getAttribute('src')).toContain('/show-1/poster.jpg'))
  })

  it('never borrows an episode still from another configured server with the same bare IDs', async () => {
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvmazeEnabled: true })
    const bareId = 'shared-show'
    const sources = ['srv-alpha', 'srv-beta']
    const season = { ...seasonsFixture[0]!, seriesId: bareId }
    const episode = { ...season1Episodes[0]!, seriesId: bareId, stillUrl: '' }
    vi.mocked(mediaServerManager.getCachedItems).mockImplementation((serverId) =>
      serverId && sources.includes(serverId) ? [{ ...sampleSeries, id: bareId, serverId }] : [],
    )
    vi.mocked(mediaServerManager.loadServers).mockReturnValue(sources.map((id) => ({
      id, name: id, serverType: 'jellyfin', url: 'https://fixture.example.invalid', authToken: '',
    })))
    vi.spyOn(mediaServerManager, 'getSeasons').mockResolvedValue([season])
    vi.spyOn(mediaServerManager, 'getEpisodes').mockResolvedValue([episode])
    const register = (identity: string, file: string) => {
      const key = 'episode:still:' + identity + ':1:1'
      const scoped = identity.startsWith('ms:')
      const owner = scoped ? `episode:${identity}/${episode.id}` : key
      artworkEngine.registerRecord({
        id: key, contentId: owner, artworkType: 'episode-still', title: 'Orbital Transit S1E1',
        ...(scoped ? {sourceIdentifier:'tt1234567',identityBinding:{kind:'imdb' as const,ownerId:owner,value:'tt1234567'}} : {}),
        seasonNumber: 1, episodeNumber: 1, sourceUrl: 'https://images.example.test/' + file + '.jpg',
        sourceProvider: 'tvmaze', aspectRatio: '16:9', orientation: 'landscape',
        retrievalTime: Date.now(), verificationStatus: 'verified', confidence: 1, cacheKey: key,
      })
    }
    register(bareId, 'wrong-unscoped')
    register('ms:srv-alpha:' + bareId, 'exact-alpha')

    await mountSeries('/series/ms:srv-alpha:' + bareId)
    const still = () => host?.querySelector<HTMLImageElement>('.episode-card-art img')
    await vi.waitFor(() => expect(still()?.getAttribute('src')).toContain('exact-alpha.jpg'))

    await act(async () => root!.unmount())
    root = createRoot(host!)
    const unboundKey='episode:still:ms:srv-beta:'+bareId+':1:1'
    artworkEngine.registerRecord({id:unboundKey,contentId:unboundKey,artworkType:'episode-still',title:'Orbital Transit S1E1',
      seasonNumber:1,episodeNumber:1,sourceUrl:'https://images.example.test/unbound-beta.jpg',sourceProvider:'tvmaze',
      aspectRatio:'16:9',orientation:'landscape',retrievalTime:Date.now(),verificationStatus:'verified',confidence:1,cacheKey:unboundKey})
    await mountSeries('/series/ms:srv-beta:' + bareId)
    await vi.waitFor(() => expect(host?.querySelector('.episode-card-heading')?.textContent).toBe('Docking Bay'))
    expect(still()).toBeNull()
    expect(host?.innerHTML).not.toMatch(/exact-alpha|wrong-unscoped|unbound-beta/)
  })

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

  it('withdraws the previous season Play link during loading and failure, and retries only the selected season', async () => {
    const second = deferred<MediaServerEpisode[]>()
    const getSeasons = vi.spyOn(mediaServerManager, 'getSeasons').mockResolvedValue(seasonsFixture)
    const getEpisodes = vi.spyOn(mediaServerManager, 'getEpisodes')
      .mockResolvedValueOnce(season1Episodes).mockReturnValueOnce(second.promise).mockResolvedValueOnce(season2Episodes)
    await mountSeries()
    const play = () => document.querySelector<HTMLAnchorElement>('.detail-hero .detail-actions a[href^="/watch/"]')
    expect(play()?.getAttribute('href')).toBe('/watch/' + encodeURIComponent(mediaServerEpisodeRef('srv-1', 'show-1', 'ep-101')))
    const secondTab = Array.from(document.querySelectorAll<HTMLButtonElement>('button[role="tab"]'))
      .find((tab) => tab.textContent === 'Season 2')!
    await act(async () => { secondTab.click() })
    expect(secondTab.getAttribute('aria-selected')).toBe('true')
    expect(play()).toBeNull()
    expect(document.body.textContent).not.toContain('Docking Bay')
    expect(document.querySelector('.episodes-skeleton')).not.toBeNull()

    await act(async () => { second.reject(new Error('Fixture season not reachable')) })
    expect(document.body.textContent).toContain('Fixture season not reachable')
    expect(secondTab.getAttribute('aria-selected')).toBe('true')
    expect(play()).toBeNull()
    const retry = Array.from(document.querySelectorAll<HTMLButtonElement>('.episodes-section button'))
      .find((button) => button.textContent?.trim() === 'Try again')!
    await act(async () => { retry.click() })
    expect(getSeasons).toHaveBeenCalledTimes(1)
    expect(getEpisodes.mock.calls).toEqual([
      ['srv-1', 'show-1', 'sn-1'], ['srv-1', 'show-1', 'sn-2'], ['srv-1', 'show-1', 'sn-2'],
    ])
    expect(play()?.getAttribute('href')).toBe('/watch/' + encodeURIComponent(mediaServerEpisodeRef('srv-1', 'show-1', 'ep-201')))
    expect(document.body.textContent).toContain('Outer Relay')
    expect(document.body.textContent).not.toContain('Docking Bay')
  })

  it('shows only a finite positive known runtime on media-server episode cards', async () => {
    const sample = season1Episodes[0]!
    const fixtures: Array<{ id: string; name: string; durationMs: number | null | undefined }> = [
      { id: 'known', name: 'Ten minutes', durationMs: 600_000 },
      { id: 'short', name: 'Short but known', durationMs: 5_000 },
      { id: 'unknown', name: 'No duration property', durationMs: undefined },
      { id: 'null', name: 'Null duration', durationMs: null },
      { id: 'zero', name: 'Zero duration', durationMs: 0 },
      { id: 'negative', name: 'Negative duration', durationMs: -60_000 },
      { id: 'nan', name: 'Unreadable duration', durationMs: Number.NaN },
      { id: 'infinity', name: 'Nonfinite duration', durationMs: Number.POSITIVE_INFINITY },
    ]
    vi.spyOn(mediaServerManager, 'getSeasons').mockResolvedValue(seasonsFixture)
    vi.spyOn(mediaServerManager, 'getEpisodes').mockResolvedValue(fixtures.map(({ id, name, durationMs }, index) => {
      const episode: MediaServerEpisode = { ...sample, id, name, episodeNumber: index + 1 }
      if (durationMs === undefined) delete episode.durationMs
      else episode.durationMs = durationMs
      return episode
    }))
    await mountSeries()

    const cards = Array.from(document.querySelectorAll('.episodes-grid .episode-card'))
    expect(cards).toHaveLength(fixtures.length)
    for (const [index, { id, name }] of fixtures.entries()) {
      const card = cards[index]!
      expect(card.querySelector('h3')?.textContent).toBe(name)
      const metadata = Array.from(card.querySelectorAll('.episode-meta-text'), (node) => node.textContent?.trim())
      expect(metadata).toEqual(index === 0 ? ['10 min'] : index === 1 ? ['1 min'] : [])
      expect(card.querySelector('a.episode-btn-play')?.getAttribute('href')).toBe(
        '/watch/' + encodeURIComponent(mediaServerEpisodeRef('srv-1', 'show-1', id)),
      )
    }
  })

  it('distinguishes a successfully empty season list from a loader or a failed series', async () => {
    vi.spyOn(mediaServerManager, 'getSeasons').mockResolvedValue([])
    const getEpisodes = vi.spyOn(mediaServerManager, 'getEpisodes')
    await mountSeries()
    expect(document.body.textContent).toContain('No seasons found')
    expect(document.querySelector('.episodes-skeleton')).toBeNull()
    expect(document.querySelector('.detail-hero .detail-actions a[href^="/watch/"]')).toBeNull()
    expect(getEpisodes).not.toHaveBeenCalled()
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

    expect(document.body.textContent).toContain('Unable to load seasons')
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


it('keeps the selected season in recovery after a successful malformed response', async () => {
  const adapter = new JellyfinAdapter({ url: 'http://127.0.0.1:8096', userId: 'fixture', authToken: 'fixture' })
  const getSeasons = vi.spyOn(mediaServerManager, 'getSeasons').mockResolvedValue(seasonsFixture)
  const effectiveEpisodes = vi.spyOn(mediaServerManager, 'getEpisodes').mockImplementation((_server, series, season) => adapter.getEpisodes(series, season))
  const replies = [
    { Items: [{ Id: 'ep-101', SeriesId:'show-1', SeasonId:'sn-1', Name: 'Docking Bay' }] },
    { Items: [{ Name: 'Malformed episode without an ID' }] },
    { Items: [{ Id: 'ep-201', SeriesId:'show-1', SeasonId:'sn-2', Name: 'Outer Relay' }] },
  ]
  vi.spyOn(globalThis, 'fetch').mockImplementation(async request => {
    const url = new URL(String(request))
    if (!url.pathname.endsWith('/Shows/show-1/Episodes')) throw new Error('unexpected request in episode fixture')
    return new Response(JSON.stringify(replies.shift()), { status: 200 })
  })
  await mountSeries()
  const play = () => document.querySelector<HTMLAnchorElement>('.detail-hero .detail-actions a[href^="/watch/"]')
  expect(play()?.getAttribute('href')).toContain('ep-101')
  const second = Array.from(document.querySelectorAll<HTMLButtonElement>('button[role="tab"]')).find(tab => tab.textContent === 'Season 2')!
  await act(async () => second.click())
  expect(second.getAttribute('aria-selected')).toBe('true')
  expect(document.body.textContent).toContain('Unable to load episodes')
  expect(document.body.textContent).not.toContain('No episodes found')
  expect(document.body.textContent).not.toContain('Malformed episode without an ID')
  expect(play()).toBeNull()
  const retry = Array.from(document.querySelectorAll<HTMLButtonElement>('.episodes-section button')).find(button => button.textContent?.trim() === 'Try again')!
  await act(async () => retry.click())
  expect(getSeasons).toHaveBeenCalledTimes(1)
  expect(effectiveEpisodes.mock.calls.map(([, , season]) => season)).toEqual(['sn-1', 'sn-2', 'sn-2'])
  expect(play()?.getAttribute('href')).toBe('/watch/' + encodeURIComponent(mediaServerEpisodeRef('srv-1', 'show-1', 'ep-201')))
  expect(document.body.textContent).toContain('Outer Relay')
  expect(replies).toHaveLength(0)
})
