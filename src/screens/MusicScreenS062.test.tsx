// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { mediaServerManager } from '../lib/mediaServer'
import { musicHistoryStorageKey, writeMusicHistory } from '../lib/musicHistory'
import { localMusicPlaylistStorageKey } from '../lib/localMusicPlaylists'
import { smartMusicStorageKey } from '../lib/localSmartMusicPlaylists'
import { kstreamOrigin, type LocalLibrary, type LocalMusicTrack } from '../lib/native'
import { StoreProvider, useStore } from '../state/store'
import { LocalMusicPlaylists } from './LocalMusicPlaylists'
import { LocalSmartMusicPlaylists } from './LocalSmartMusicPlaylists'
import { MusicScreen } from './MusicScreen'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const mockLocalState = vi.hoisted(() => ({
  inNative: true,
  libraries: [] as LocalLibrary[],
  tracks: [] as LocalMusicTrack[],
}))

vi.mock('../lib/native', async (importOriginal) => {
  const original = await importOriginal<typeof import('../lib/native')>()
  return {
    ...original,
    inNativeShell: () => mockLocalState.inNative,
    isTauri: () => false,
    loadMediaServerTokensVault: vi.fn(async () => ({})),
    saveMediaServerTokensVault: vi.fn(async () => true),
    mediaServerRequest: vi.fn(async (url: string, method: string, headers: Record<string, string>, body: string | null) => {
      const res = await globalThis.fetch(url, { method, headers, body: body ?? undefined })
      return { ok: res.ok, status: res.status, body: await res.text() }
    }),
    loadSources: vi.fn(async () => ({ sources: [], guides: [], mappings: [], notice: null })),
    saveSources: vi.fn(async () => {}),
  }
})

vi.mock('../state/localMedia', () => ({
  useLocalMedia: () => ({
    libraries: mockLocalState.libraries,
    catalogue: { movies: [], series: [], music: mockLocalState.tracks, totalMediaBytes: 0 },
    catalogueStatus: 'ready' as const,
    catalogueLimitExceeded: false,
    catalogueHasReceipt: true,
    catalogueRevision: 1,
    librariesStatus: 'ready' as const,
    librariesRevision: 1,
    isIndexReceiptCurrent: () => true,
    storageSummary: null,
    scanning: {},
    lastScanResult: null,
    scanReceipts: {},
    loading: false,
    addLibrary: vi.fn(),
    removeLibrary: vi.fn(),
    scanLibrary: vi.fn(),
    scanAllLibraries: vi.fn(),
    checkForChanges: vi.fn(),
    chooseFolder: vi.fn(),
    refreshStorage: vi.fn(),
    refreshCatalogue: vi.fn(),
    refreshLibraries: vi.fn(),
  }),
}))

function MusicHarness() {
  const store = useStore()
  return (
    <>
      <MusicScreen />
      <output data-testid="music-state">
        {JSON.stringify({
          current: store.mediaLibrary.currentAudio?.id ?? null,
          streamUrl: store.mediaLibrary.currentAudio?.streamUrl ?? null,
          queue: store.mediaLibrary.audioQueue.map((t) => t.id),
          serverFavs: [...store.mediaLibrary.serverMusicFavourites],
          history: store.mediaLibrary.musicHistory.map((h) => h.track.id),
        })}
      </output>
    </>
  )
}

describe('MusicScreen S06.2 integration (media-server music, history, queue, playlists)', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    localStorage.clear()
    mockLocalState.inNative = true
    mockLocalState.libraries = []
    mockLocalState.tracks = []
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    localStorage.clear()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const stateOutput = () => JSON.parse(host.querySelector('[data-testid="music-state"]')?.textContent ?? '{}')
  const clickButton = async (label: string | RegExp) => {
    const btn = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      typeof label === 'string' ? b.textContent?.trim() === label : label.test(b.textContent ?? ''),
    )
    expect(btn).toBeDefined()
    await act(async () => btn!.click())
  }

  it('loads media-server music, supports error recovery, favourites, queueing, playback, and drops stale async responses', async () => {
    await mediaServerManager.saveServer({
      id: 'srv-music',
      serverType: 'jellyfin',
      name: 'Studio Jellyfin',
      url: 'https://jellyfin.example.invalid',
      authToken: 'secret-token',
      userId: 'user-1',
      libraries: [{ id: 'lib-m', name: 'Lossless Archive', kind: 'music', enabled: true }],
    })

    let resolveSecond!: (res: Response) => void
    const secondPromise = new Promise<Response>((resolve) => { resolveSecond = resolve })
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('unauthorized', { status: 401 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        Items: [
          { Type: 'Audio', MediaType: 'Audio', Id: 't-1', Name: 'Opening Suite', Artists: ['Kinora Band'], Album: 'First Record', RunTimeTicks: 1_200_000_000, IndexNumber: 1 },
          { Type: 'Audio', MediaType: 'Audio', Id: 't-2', Name: 'Closing Suite', Artists: ['Kinora Band'], Album: 'First Record', RunTimeTicks: 900_000_000, IndexNumber: 2 },
        ],
        StartIndex: 0,
        TotalRecordCount: 2,
      }), { status: 200 }))
      .mockImplementationOnce(() => secondPromise)
    vi.stubGlobal('fetch', fetchMock)

    await act(async () => root.render(
      <MemoryRouter initialEntries={['/music']}>
        <ToastProvider><StoreProvider initialDemo={false}><MusicHarness /></StoreProvider></ToastProvider>
      </MemoryRouter>,
    ))
    await act(async () => {})

    // First attempt failed with 401: honest error + Retry button, zero leaked secrets.
    expect(host.textContent).toContain('Sign-in required for Studio Jellyfin')
    expect(host.textContent).not.toContain('secret-token')
    await clickButton('Retry')
    await act(async () => {})

    // Tracks loaded: check duration, favourite, queue, and play.
    expect(host.textContent).toContain('Opening Suite')
    expect(host.textContent).toContain('2:00')
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Favourite Opening Suite"]')?.click())
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Add Closing Suite to Up Next"]')?.click())
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Play Opening Suite"]')?.click())

    expect(stateOutput()).toMatchObject({
      current: 'ms:srv-music:lib-m:t-1',
      streamUrl: 'kinora-ms-audio://srv-music/lib-m/t-1',
      queue: ['ms:srv-music:lib-m:t-2'],
      serverFavs: ['ms:srv-music:lib-m:t-1'],
    })

    // Browse Albums and queue the album inside Media Server Music.
    const serverPanel = host.querySelector('[aria-label="Browse media-server music"]')!.closest('section')!
    const serverButton = (label: string) => [...serverPanel.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === label)!
    await act(async () => serverButton('Albums').click())
    expect(serverPanel.textContent).toContain('First Record')
    await act(async () => serverButton('Browse album').click())
    expect(serverPanel.textContent).toContain('Play album')

    // Async owner change mid-refresh: disable library before response resolves -> stale data is never shown.
    await act(async () => serverButton('Refresh library').click())
    await mediaServerManager.updateServerSettings('srv-music', {
      libraries: [{ id: 'lib-m', name: 'Lossless Archive', kind: 'music', enabled: false }],
    })
    await act(async () => {
      resolveSecond(new Response(JSON.stringify({
        Items: [{ Type: 'Audio', MediaType: 'Audio', Id: 't-stale', Name: 'Stale Track', Artists: ['Ghost'], Album: 'Ghost' }],
        StartIndex: 0,
        TotalRecordCount: 1,
      }), { status: 200 }))
      await Promise.resolve()
    })
    expect(host.textContent).not.toContain('Stale Track')
  })

  it('displays persisted listening history with honest unavailability and supports removal/clear', async () => {
    mockLocalState.libraries = [{
      id: 'lib-local', name: 'Local Tunes', mediaType: 'music', folders: ['/music'], lastScannedAt: null, autoScan: false, scanIntervalHours: 6,
    }]
    mockLocalState.tracks = [{
      id: 'la_1', title: 'Live Track', artist: 'Local Artist', album: 'Local Album',
      libraryId: 'lib-local', trackNumber: 1, format: 'flac', durationSecs: 30,
      streamUrl: `${kstreamOrigin()}/local/la_1/stream`,
    }]
    writeMusicHistory(localStorage, 'default', [
      {
        track: {
          id: 'la_1', name: 'Live Track', provider: 'Local Artist · Local Album',
          streamUrl: `${kstreamOrigin()}/local/la_1/stream`, mediaType: 'music',
        },
        playedAt: Date.now() - 10_000,
        playCount: 3,
      },
      {
        track: {
          id: 'la_999', name: 'Disconnected Track', provider: 'Missing Folder',
          streamUrl: `${kstreamOrigin()}/local/la_999/stream`, mediaType: 'music',
        },
        playedAt: Date.now() - 20_000,
        playCount: 1,
      },
    ])

    await act(async () => root.render(
      <MemoryRouter initialEntries={['/music']}>
        <ToastProvider><StoreProvider initialDemo={false}><MusicHarness /></StoreProvider></ToastProvider>
      </MemoryRouter>,
    ))

    expect(host.textContent).toContain('Listening History')
    expect(host.textContent).toContain('Live Track')
    expect(host.textContent).toContain('3 plays')
    expect(host.textContent).toContain('Music folder unavailable')
    expect(host.querySelector('button[aria-label="Play Disconnected Track"]')).toBeNull()

    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Add Live Track to Up Next"]')?.click())
    expect(stateOutput().queue).toEqual(['la_1'])

    await clickButton('Clear history')
    expect(localStorage.getItem(musicHistoryStorageKey('default'))).toBeNull()
    expect(host.textContent).not.toContain('Disconnected Track')
    expect(host.textContent).not.toContain('Listening History')
  })

  it('queues manual and smart local playlists via Add to Up Next', async () => {
    const first: LocalMusicTrack = {
      id: 'la_10', title: 'Track Ten', artist: 'Ensemble', album: 'Suite',
      libraryId: 'lib-local', trackNumber: 1, format: 'wav', durationSecs: 15,
      streamUrl: `${kstreamOrigin()}/local/la_10/stream`,
    }
    const libs: LocalLibrary[] = [{
      id: 'lib-local', name: 'Local Tunes', mediaType: 'music', folders: ['/music'], lastScannedAt: null, autoScan: false, scanIntervalHours: 6,
    }]
    localStorage.setItem(localMusicPlaylistStorageKey('default'), JSON.stringify([
      { id: 'lp_mix', name: 'Evening Mix', trackIds: ['la_10'] },
    ]))
    localStorage.setItem(smartMusicStorageKey('default'), JSON.stringify({
      version: 1,
      lists: [{ id: 'sp_mix', name: 'Smart Suite', field: 'any', query: 'suite', sort: 'title' }],
    }))

    const onPlay = vi.fn()
    const onQueue = vi.fn(() => true)
    await act(async () => root.render(
      <>
        <LocalMusicPlaylists tracks={[first]} profileId="default" ready onPlay={onPlay} onQueue={onQueue} />
        <LocalSmartMusicPlaylists tracks={[first]} libraries={libs} profileId="default" ready checking={false} onPlay={onPlay} onQueue={onQueue} />
      </>,
    ))

    const manualSelect = [...host.querySelectorAll<HTMLSelectElement>('select')].find((s) => s.previousElementSibling?.textContent === 'Your local playlists')!
    await act(async () => { manualSelect.value = 'lp_mix'; manualSelect.dispatchEvent(new Event('change', { bubbles: true })) })
    const smartSelect = [...host.querySelectorAll<HTMLSelectElement>('select')].find((s) => s.previousElementSibling?.textContent === 'Saved smart playlists')!
    await act(async () => { smartSelect.value = 'sp_mix'; smartSelect.dispatchEvent(new Event('change', { bubbles: true })) })

    const addButtons = [...host.querySelectorAll<HTMLButtonElement>('button')].filter((b) => b.textContent?.trim() === 'Add to Up Next')
    expect(addButtons).toHaveLength(2)
    await act(async () => { addButtons[0]!.click(); addButtons[1]!.click() })
    expect(onQueue).toHaveBeenCalledTimes(2)
    expect(onQueue).toHaveBeenNthCalledWith(1, [first])
    expect(onQueue).toHaveBeenNthCalledWith(2, [first])
  })
})
