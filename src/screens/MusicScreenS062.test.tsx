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
import { serverMusicPlaylistStorageKey } from '../lib/mediaServer/localMusicPlaylists'
import { kstreamOrigin, type LocalLibrary, type LocalMusicTrack } from '../lib/native'
import { StoreProvider, useStore } from '../state/store'
import { ProfileProvider, useProfiles } from '../state/profiles'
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

  it('evaluates saved profile-local smart rules against the checked server catalogue without provider playlist writes', async () => {
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Primary User', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'guest', name: 'Guest', avatarColor: '#10b981', avatarIcon: 'heart', isKids: false, createdAt: 2 },
    ]))
    localStorage.setItem('kinora.active_profile.v1', 'default')
    await mediaServerManager.saveServer({
      id: 'srv-smart', serverType: 'jellyfin', name: 'Fixture Jellyfin', url: 'https://jellyfin.example.invalid',
      authToken: 'server-fixture-secret', userId: 'user-1',
      libraries: [{ id: 'lib-music', name: 'Music', kind: 'music', enabled: true }],
    })
    localStorage.setItem(smartMusicStorageKey('default'), JSON.stringify({ version: 1, lists: [
      { id: 'sp_fixture', name: 'Fixture Artist Mix', field: 'artist', query: 'Fixture Artist', sort: 'album' },
    ] }))
    localStorage.setItem(smartMusicStorageKey('guest'), JSON.stringify({ version: 1, lists: [
      { id: 'sp_private', name: 'Sibling Private Mix', field: 'artist', query: 'Other Artist', sort: 'title' },
    ] }))
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      Items: [
        { Type: 'Audio', MediaType: 'Audio', Id: 'same-id', Name: 'Second Disc', Artists: ['Fixture Artist'], Album: 'Owned Album', IndexNumber: 1, ParentIndexNumber: 2 },
        { Type: 'Audio', MediaType: 'Audio', Id: 'other', Name: 'Excluded Song', Artists: ['Other Artist'], Album: 'Other Album', IndexNumber: 1 },
        { Type: 'Audio', MediaType: 'Audio', Id: 'first', Name: 'First Disc', Artists: ['Fixture Artist'], Album: 'Owned Album', IndexNumber: 1, ParentIndexNumber: 1 },
      ], StartIndex: 0, TotalRecordCount: 3,
    }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    let switchProfile: ReturnType<typeof useProfiles>['switchProfile'] | undefined
    const ProfileProbe = () => { switchProfile = useProfiles().switchProfile; return null }
    await act(async () => root.render(
      <ProfileProvider>
        <ProfileProbe />
        <MemoryRouter initialEntries={['/music']}>
          <ToastProvider><StoreProvider initialDemo={false}><MusicHarness /></StoreProvider></ToastProvider>
        </MemoryRouter>
      </ProfileProvider>,
    ))
    const serverPanel = host.querySelector('[aria-label="Browse media-server music"]')!.closest('section')!
    await act(async () => {
      [...serverPanel.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === 'Smart rules')!.click()
    })
    const ruleSelect = [...serverPanel.querySelectorAll<HTMLSelectElement>('select')].find(select =>
      serverPanel.querySelector(`label[for="${select.id}"]`)?.textContent === 'Saved local smart rule')!
    expect([...ruleSelect.options].map(option => option.value)).toEqual(['', 'sp_fixture'])
    await act(async () => {
      ruleSelect.value = 'sp_fixture'
      ruleSelect.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(serverPanel.textContent).toContain('does not create or edit a server playlist')
    expect(serverPanel.textContent).toContain('First Disc')
    expect(serverPanel.textContent).toContain('Second Disc')
    expect(serverPanel.textContent).not.toContain('Excluded Song')
    await clickButton('Add all to Up Next')
    expect(stateOutput().queue).toEqual(['ms:srv-smart:lib-music:first', 'ms:srv-smart:lib-music:same-id'])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls.every(([url, options]) => new URL(String(url)).pathname === '/Items' &&
      (!options?.method || options.method === 'GET'))).toBe(true)

    localStorage.setItem(smartMusicStorageKey('default'), JSON.stringify({ version: 1, lists: [
      { id: 'sp_fixture', name: 'Fixture Artist Mix', field: 'artist', query: 'Changed rule', sort: 'album' },
    ] }))
    await clickButton('Add all to Up Next')
    await act(async () => serverPanel.querySelector<HTMLButtonElement>('[aria-label="Add First Disc to Up Next"]')?.click())
    expect(stateOutput().queue).toEqual(['ms:srv-smart:lib-music:first', 'ms:srv-smart:lib-music:same-id'])
    expect(serverPanel.textContent).toContain('Saved smart playlists changed. Reload the rules before playing or queueing.')

    await act(async () => { switchProfile?.('guest') })
    expect([...ruleSelect.options].map(option => option.value)).toEqual(['', 'sp_private'])
    expect(serverPanel.textContent).not.toContain('Fixture Artist Mix')
    expect(serverPanel.textContent).toContain('Sibling Private Mix')
    await act(async () => { switchProfile?.('default') })
    expect([...ruleSelect.options].map(option => option.value)).toEqual(['', 'sp_fixture'])
    expect(serverPanel.textContent).not.toContain('Sibling Private Mix')
  })

  it('creates and queues a manually curated profile-local server playlist from current exact catalogue tracks', async () => {
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Primary User', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'guest', name: 'Guest', avatarColor: '#10b981', avatarIcon: 'heart', isKids: false, createdAt: 2 },
    ]))
    localStorage.setItem('kinora.active_profile.v1', 'default')
    await mediaServerManager.saveServer({
      id: 'srv-manual', serverType: 'jellyfin', name: 'Fixture Jellyfin', url: 'https://jellyfin.example.invalid',
      authToken: 'server-fixture-secret', userId: 'user-1',
      libraries: [{ id: 'lib-manual', name: 'Music', kind: 'music', enabled: true }],
    })
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      Items: [{ Type: 'Audio', MediaType: 'Audio', Id: 'track-a', Name: 'Fixture Track', Artists: ['Fixture Artist'], Album: 'Fixture Album' }],
      StartIndex: 0, TotalRecordCount: 1,
    }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    let switchProfile: ReturnType<typeof useProfiles>['switchProfile'] | undefined
    const ProfileProbe = () => { switchProfile = useProfiles().switchProfile; return null }
    await act(async () => root.render(
      <ProfileProvider><ProfileProbe /><MemoryRouter initialEntries={['/music']}>
        <ToastProvider><StoreProvider initialDemo={false}><MusicHarness /></StoreProvider></ToastProvider>
      </MemoryRouter></ProfileProvider>,
    ))
    const serverPanel = host.querySelector('[aria-label="Browse media-server music"]')!.closest('section')!
    await act(async () => {
      [...serverPanel.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === 'Playlists')!.click()
    })
    const nameInput = [...serverPanel.querySelectorAll<HTMLInputElement>('input')].find(input =>
      serverPanel.querySelector(`label[for="${input.id}"]`)?.textContent === 'New playlist name')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(nameInput, 'Road Set')
      nameInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const createButton = [...serverPanel.querySelectorAll<HTMLButtonElement>('button')]
      .find(button => button.textContent?.trim() === 'Create playlist')!
    await act(async () => createButton.click())
    expect(serverPanel.textContent).toContain('Road Set')
    expect(serverPanel.textContent).toContain('not included in backups')
    await act(async () => serverPanel.querySelector<HTMLButtonElement>('[aria-label="Add Fixture Track to saved server playlist"]')?.click())
    expect(serverPanel.textContent).toContain('Added Fixture Track to Road Set.')
    await clickButton('Add playlist to Up Next')
    expect(stateOutput().queue).toEqual(['ms:srv-manual:lib-manual:track-a'])
    const saved = JSON.parse(localStorage.getItem(serverMusicPlaylistStorageKey('default')) ?? '{}')
    expect(saved.lists[0].tracks).toEqual([{ serverType: 'jellyfin', serverId: 'srv-manual', libraryId: 'lib-manual', trackId: 'track-a' }])
    expect(localStorage.getItem(serverMusicPlaylistStorageKey('guest'))).toBeNull()
    expect(fetchMock.mock.calls.every(([url, options]) => new URL(String(url)).pathname === '/Items' &&
      (!options?.method || options.method === 'GET'))).toBe(true)

    localStorage.setItem(serverMusicPlaylistStorageKey('default'), JSON.stringify({ version: 1, lists: [
      { ...saved.lists[0], name: 'Changed elsewhere' },
    ] }))
    await clickButton('Add playlist to Up Next')
    expect(stateOutput().queue).toEqual(['ms:srv-manual:lib-manual:track-a'])
    expect(serverPanel.textContent).toContain('Saved server music playlists changed. Reload them before playing or queueing.')
    const playlistSelect = [...serverPanel.querySelectorAll<HTMLSelectElement>('select')].find(select =>
      serverPanel.querySelector(`label[for="${select.id}"]`)?.textContent === 'Saved server music playlist')!
    await act(async () => { switchProfile?.('guest') })
    expect([...playlistSelect.options].map(option => option.value)).toEqual([''])
    await act(async () => { switchProfile?.('default') })
    expect([...playlistSelect.options].map(option => option.textContent?.trim())).toEqual(['Choose a saved playlist', 'Changed elsewhere'])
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
