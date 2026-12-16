// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { JellyfinAdapter } from './jellyfin'
import { EmbyAdapter } from './emby'
import { PlexAdapter } from './plex'
import {
  mediaServerManager,
  MediaServerManager,
  MEDIA_SERVERS_STORAGE_KEY,
  MEDIA_SERVER_ITEMS_STORAGE_KEY,
} from './manager'
import type { MediaServerConfig } from './types'

describe('Jellyfin Media Server Integration', () => {
  const baseUrl = 'http://192.168.1.100:8096'
  const adapter = new JellyfinAdapter({
    url: baseUrl,
    authToken: 'jellyfin-token-xyz',
    userId: 'user-jf-1',
  })

  beforeEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('tests connection and discovers server info without credentials', async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ServerName: 'Living Room Jellyfin',
        Version: '10.8.13',
        Id: 'jf-srv-1',
      }),
    } as Response)

    const test = await adapter.testConnection()
    expect(test.success).toBe(true)
    expect(test.serverName).toBe('Living Room Jellyfin')
    expect(test.version).toBe('10.8.13')
    expect(test.message).toContain('Connected successfully')
  })

  it('authenticates user by name and password', async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ServerName: 'Living Room Jellyfin',
          Version: '10.8.13',
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          User: { Id: 'user-123', Name: 'alice' },
          AccessToken: 'token-abc',
        }),
      } as Response)

    const test = await adapter.testConnection('alice', 'password123')
    expect(test.success).toBe(true)
    expect(test.userId).toBe('user-123')
    expect(test.userName).toBe('alice')
  })

  it('discovers user libraries with category mapping', async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        Items: [
          { Id: 'lib-1', Name: 'Feature Films', CollectionType: 'movies' },
          { Id: 'lib-2', Name: 'Television Series', CollectionType: 'tvshows' },
          { Id: 'lib-3', Name: 'Soundtracks', CollectionType: 'music' },
        ],
      }),
    } as Response)

    const libs = await adapter.getLibraries()
    expect(libs.length).toBe(3)
    expect(libs[0]!.kind).toBe('movies')
    expect(libs[1]!.kind).toBe('series')
    expect(libs[2]!.kind).toBe('music')
  })

  it('retrieves media items with artwork and playback URLs', async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        Items: [
          {
            Id: 'item-101',
            Name: 'Inception',
            Type: 'Movie',
            ProductionYear: 2010,
            Overview: 'A thief who steals corporate secrets...',
            CommunityRating: 8.8,
            RunTimeTicks: 88800000000,
            UserData: { PlaybackPositionTicks: 1200000000, Played: false },
          },
        ],
      }),
    } as Response)

    const items = await adapter.getItems('lib-1', 'srv-1')
    expect(items.length).toBe(1)
    const movie = items[0]!
    expect(movie.title).toBe('Inception')
    expect(movie.year).toBe(2010)
    expect(movie.posterUrl).toContain('/Items/item-101/Images/Primary')
    expect(movie.backdropUrl).toContain('/Items/item-101/Images/Backdrop/0')
    expect(movie.streamUrl).toContain('/Videos/item-101/stream?static=true')
    expect(movie.playbackPositionTicks).toBe(1200000000)
    expect(movie.isPlayed).toBe(false)
  })

  it('retrieves seasons and episodes for TV series', async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          Items: [
            { Id: 'season-1', Name: 'Season 1', IndexNumber: 1, Overview: 'First season' },
          ],
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          Items: [
            {
              Id: 'ep-1',
              Name: 'Pilot',
              IndexNumber: 1,
              ParentIndexNumber: 1,
              RunTimeTicks: 30000000000,
              UserData: { Played: true },
            },
          ],
        }),
      } as Response)

    const seasons = await adapter.getSeasons('series-1')
    expect(seasons.length).toBe(1)
    expect(seasons[0]!.seasonNumber).toBe(1)

    const episodes = await adapter.getEpisodes('series-1', 'season-1')
    expect(episodes.length).toBe(1)
    expect(episodes[0]!.name).toBe('Pilot')
    expect(episodes[0]!.episodeNumber).toBe(1)
    expect(episodes[0]!.isPlayed).toBe(true)
    expect(episodes[0]!.streamUrl).toContain('/Videos/ep-1/stream')
  })

  it('reports progress updates and marks items played', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true })
    global.fetch = fetchSpy

    // Progress update
    await adapter.reportProgress({
      itemId: 'item-101',
      positionMs: 60000,
      durationMs: 120000,
      isPaused: false,
    })
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/Sessions/Playing/Progress'),
      expect.objectContaining({ method: 'POST' }),
    )

    // Completed
    await adapter.reportProgress({
      itemId: 'item-101',
      positionMs: 120000,
      durationMs: 120000,
      isPaused: false,
      isCompleted: true,
    })
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/Users/user-jf-1/PlayedItems/item-101'),
      expect.objectContaining({ method: 'POST' }),
    )
  })
})

describe('Emby Media Server Integration', () => {
  const adapter = new EmbyAdapter({
    url: 'http://192.168.1.105:8096',
    authToken: 'emby-token-123',
    userId: 'user-emby-1',
  })

  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('tests connection and reports Emby server version', async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ServerName: 'Emby Premiere Server',
        Version: '4.7.14.0',
      }),
    } as Response)

    const test = await adapter.testConnection()
    expect(test.success).toBe(true)
    expect(test.serverName).toBe('Emby Premiere Server')
    expect(test.version).toBe('4.7.14.0')
  })

  it('retrieves libraries and items with Emby tokens', async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          Items: [{ Id: 'emby-lib-1', Name: 'Movies', CollectionType: 'movies' }],
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          Items: [
            {
              Id: 'emby-item-1',
              Name: 'Interstellar',
              Type: 'Movie',
              ProductionYear: 2014,
            },
          ],
        }),
      } as Response)

    const libs = await adapter.getLibraries()
    expect(libs.length).toBe(1)

    const items = await adapter.getItems(libs[0]!.id, 'emby-srv')
    expect(items.length).toBe(1)
    expect(items[0]!.title).toBe('Interstellar')
    expect(items[0]!.serverType).toBe('emby')
    expect(items[0]!.streamUrl).toContain('api_key=emby-token-123')
  })
})

describe('Plex Media Server Integration', () => {
  const adapter = new PlexAdapter({
    url: 'http://192.168.1.110:32400',
    authToken: 'plex-secret-token',
  })

  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('tests identity connection and extracts server machine identifier', async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          MediaContainer: {
            machineIdentifier: 'plex-machine-123',
            version: '1.32.8.7639',
          },
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          MediaContainer: {
            friendlyName: 'Tower Plex',
          },
        }),
      } as Response)

    const test = await adapter.testConnection()
    expect(test.success).toBe(true)
    expect(test.serverName).toBe('Tower Plex')
    expect(test.userId).toBe('plex-machine-123')
    expect(test.version).toBe('1.32.8.7639')
  })

  it('retrieves Plex library sections and maps section types', async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        MediaContainer: {
          Directory: [
            { key: '1', title: 'Movies', type: 'movie' },
            { key: '2', title: 'TV Shows', type: 'show' },
          ],
        },
      }),
    } as Response)

    const libs = await adapter.getLibraries()
    expect(libs.length).toBe(2)
    expect(libs[0]!.kind).toBe('movies')
    expect(libs[1]!.kind).toBe('series')
  })

  it('retrieves Plex movie items with direct part playback URLs', async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        MediaContainer: {
          Metadata: [
            {
              ratingKey: '5001',
              type: 'movie',
              title: 'The Dark Knight',
              year: 2008,
              summary: 'Batman raises the stakes in his war on crime.',
              thumb: '/library/metadata/5001/thumb/123456',
              art: '/library/metadata/5001/art/123456',
              duration: 9120000,
              viewCount: 2,
              Media: [
                {
                  Part: [{ key: '/library/parts/9001/01.mkv' }],
                },
              ],
            },
          ],
        },
      }),
    } as Response)

    const items = await adapter.getItems('1', 'plex-srv')
    expect(items.length).toBe(1)
    const movie = items[0]!
    expect(movie.title).toBe('The Dark Knight')
    expect(movie.year).toBe(2008)
    expect(movie.posterUrl).toContain('/library/metadata/5001/thumb/123456?X-Plex-Token=plex-secret-token')
    expect(movie.backdropUrl).toContain('/library/metadata/5001/art/123456?X-Plex-Token=plex-secret-token')
    expect(movie.streamUrl).toBe('http://192.168.1.110:32400/library/parts/9001/01.mkv?X-Plex-Token=plex-secret-token')
    expect(movie.isPlayed).toBe(true)
  })

  it('reports timeline progress and scrobbles watched items', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true })
    global.fetch = fetchSpy

    // Timeline progress
    await adapter.reportProgress({
      itemId: '5001',
      positionMs: 45000,
      durationMs: 9120000,
      isPaused: false,
    })
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/:/timeline?ratingKey=5001'),
      expect.anything(),
    )

    // Scrobble watched
    await adapter.reportProgress({
      itemId: '5001',
      positionMs: 9120000,
      durationMs: 9120000,
      isPaused: false,
      isCompleted: true,
    })
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/:/scrobble?key=5001'),
      expect.anything(),
    )
  })
})

describe('MediaServerManager', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  const testConfig: MediaServerConfig = {
    id: 'srv-test-1',
    serverType: 'jellyfin',
    name: 'Home Jellyfin',
    url: 'http://192.168.1.100:8096',
    authToken: 'test-token',
    userId: 'user-1',
  }

  it('saves, loads, and deletes server configurations', async () => {
    await mediaServerManager.saveServer(testConfig)
    const loaded = mediaServerManager.loadServers()
    expect(loaded.length).toBe(1)
    expect(loaded[0]!.name).toBe('Home Jellyfin')

    await mediaServerManager.removeServer('srv-test-1')
    expect(mediaServerManager.loadServers().length).toBe(0)
  })

  it('reports configuration storage failures instead of reporting a saved server', async () => {
    const storage = globalThis.localStorage
    vi.stubGlobal('localStorage', {
      ...storage,
      getItem: storage.getItem.bind(storage),
      setItem: (key: string, value: string) => {
        if (key === MEDIA_SERVERS_STORAGE_KEY) throw new Error('quota exceeded')
        storage.setItem(key, value)
      },
    })

    try {
      await expect(mediaServerManager.saveServer(testConfig)).rejects.toThrow('Could not save media server configuration')
      expect(storage.getItem(MEDIA_SERVERS_STORAGE_KEY)).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('migrates legacy server tokens and tokenized media URLs out of persistent browser storage', async () => {
    const manager = new MediaServerManager()
    localStorage.setItem(MEDIA_SERVERS_STORAGE_KEY, JSON.stringify([testConfig]))
    localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY, JSON.stringify({
      [testConfig.id]: [{
        id: 'movie-1', serverId: testConfig.id, serverType: 'jellyfin', libraryId: 'movies',
        kind: 'movie', title: 'Film', streamUrl: 'http://media.test/movie?api_key=test-token',
        posterUrl: 'http://media.test/poster?api_key=test-token',
      }],
    }))

    await manager.hydrateCredentials()

    const storedServers = localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY) || ''
    const storedItems = localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY) || ''
    expect(storedServers).not.toContain('test-token')
    expect(storedItems).not.toContain('test-token')
    expect(manager.loadServers()[0]?.authToken).toBe('')
    expect(manager.getCachedItems(testConfig.id)[0]?.streamUrl).toContain('api_key=test-token')
  })

  it('scrubs legacy tokens when the native vault cannot be read and keeps them session-only', async () => {
    const manager = new MediaServerManager()
    const native = await import('../native')
    vi.spyOn(native, 'inNativeShell').mockReturnValue(true)
    vi.spyOn(native, 'loadMediaServerTokensVault').mockResolvedValue(null)
    localStorage.setItem(MEDIA_SERVERS_STORAGE_KEY, JSON.stringify([testConfig]))

    await manager.hydrateCredentials()
    expect(localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)).not.toContain('test-token')
    expect(manager.credentialsAreSessionOnly()).toBe(true)
    expect(manager.getCachedItems(testConfig.id)).toEqual([])
  })

  it('scrubs legacy tokens when the native vault cannot save them', async () => {
    const manager = new MediaServerManager()
    const native = await import('../native')
    vi.spyOn(native, 'inNativeShell').mockReturnValue(true)
    vi.spyOn(native, 'loadMediaServerTokensVault').mockResolvedValue({})
    vi.spyOn(native, 'saveMediaServerTokensVault').mockResolvedValue(false)
    localStorage.setItem(MEDIA_SERVERS_STORAGE_KEY, JSON.stringify([testConfig]))

    await manager.hydrateCredentials()
    expect(localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)).not.toContain('test-token')
    expect(manager.credentialsAreSessionOnly()).toBe(true)
  })

  it('syncs and caches only video items from a mixed catalogue and reports unsupported libraries', async () => {
    await mediaServerManager.saveServer(testConfig)

    // Mock libraries fetch and items fetch
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          Items: [
            { Id: 'lib-music', Name: 'Music', CollectionType: 'music' },
            { Id: 'lib-movies', Name: 'Movies', CollectionType: 'movies' },
            { Id: 'lib-books', Name: 'Books', CollectionType: 'books' },
          ],
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          Items: [
            {
              Id: 'mov-1',
              Name: 'Fixture Film',
              Type: 'Movie',
              ProductionYear: 2021,
            },
          ],
        }),
      } as Response)

    const synced = await mediaServerManager.syncServer('srv-test-1')
    expect(synced).toMatchObject({
      status: 'synced', syncedLibraryCount: 1, unsupportedLibraryCount: 2, disabledVideoLibraryCount: 0,
      items: [{ libraryId: 'lib-movies', title: 'Fixture Film' }],
    })
    expect(global.fetch).toHaveBeenCalledTimes(2)
    expect(global.fetch).toHaveBeenLastCalledWith(expect.stringContaining('ParentId=lib-movies'), expect.anything())

    const cached = mediaServerManager.getCachedItems('srv-test-1')
    expect(cached.length).toBe(1)
    expect(cached[0]!.title).toBe('Fixture Film')
    expect(mediaServerManager.loadServers()[0]?.lastConnected).toBeDefined()
  })

  it('skips a music-only server without recording a video sync and finds a video library on retry', async () => {
    await mediaServerManager.saveServer(testConfig)
    const music = { Id: 'lib-music', Name: 'Fixture Music', CollectionType: 'music' }
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({ Items: [music] }),
    } as Response)

    await expect(mediaServerManager.syncServer(testConfig.id)).resolves.toEqual({
      status: 'skipped', reason: 'unsupported', unsupportedLibraryCount: 1, disabledVideoLibraryCount: 0,
    })
    expect(global.fetch).toHaveBeenCalledTimes(1)
    expect(mediaServerManager.loadServers()[0]).toMatchObject({ libraries: [{ id: 'lib-music', kind: 'music' }] })
    expect(mediaServerManager.loadServers()[0]?.lastConnected).toBeUndefined()
    expect(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBeNull()

    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({ Items: [music, { Id: 'lib-films', Name: 'Empty Films', CollectionType: 'movies' }] }),
    } as Response).mockResolvedValueOnce({ ok: true, json: async () => ({ Items: [] }) } as Response)

    await expect(mediaServerManager.syncServer(testConfig.id)).resolves.toEqual({
      status: 'synced', items: [], syncedLibraryCount: 1, unsupportedLibraryCount: 1, disabledVideoLibraryCount: 0,
    })
    expect(global.fetch).toHaveBeenCalledTimes(2)
    expect(global.fetch).toHaveBeenLastCalledWith(expect.stringContaining('ParentId=lib-films'), expect.anything())
    expect(mediaServerManager.loadServers()[0]?.lastConnected).toBeDefined()
    expect(mediaServerManager.getCachedItems(testConfig.id)).toEqual([])
  })

  it('distinguishes no discovered libraries from an unsupported library type', async () => {
    await mediaServerManager.saveServer(testConfig)
    global.fetch = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ Items: [] }) } as Response)

    await expect(mediaServerManager.syncServer(testConfig.id)).resolves.toEqual({
      status: 'skipped', reason: 'no-libraries', unsupportedLibraryCount: 0, disabledVideoLibraryCount: 0,
    })
    expect(global.fetch).toHaveBeenCalledTimes(1)
    expect(mediaServerManager.loadServers()[0]?.lastConnected).toBeUndefined()
  })

  it('does not request disabled video libraries or mark them synced', async () => {
    await mediaServerManager.saveServer({
      ...testConfig,
      libraries: [{ id: 'lib-films', name: 'Disabled films', kind: 'movies', enabled: false }],
    })
    global.fetch = vi.fn()

    await expect(mediaServerManager.syncServer(testConfig.id)).resolves.toEqual({
      status: 'skipped', reason: 'disabled', unsupportedLibraryCount: 0, disabledVideoLibraryCount: 1,
    })
    expect(global.fetch).not.toHaveBeenCalled()
    expect(mediaServerManager.loadServers()[0]?.lastConnected).toBeUndefined()
  })

  it('keeps explicitly refused catalogues readable but fences session admission until a durable refresh', async () => {
    const config = { ...testConfig, authToken: '', libraries: [
      { id: 'owned-video', name: 'Films', kind: 'movies' as const },
    ] }
    await mediaServerManager.saveServer(config)
    localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY, JSON.stringify({ [config.id]: [{
      id: 'cached', libraryId: 'owned-video', serverId: config.id, serverType: 'jellyfin', title: 'Cached', kind: 'movie',
      streamUrl: 'https://media.fixture.invalid/will-not-be-loaded',
    }] }))
    global.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 401 } as Response)
      .mockResolvedValueOnce({ ok: false, status: 503 } as Response)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ Items: [{ Id: 'recovered', Name: 'Recovered', Type: 'Movie' }] }) } as Response)
    await expect(mediaServerManager.syncServer(config.id)).rejects.toThrow('sign-in required')
    const reopened = new MediaServerManager()
    expect(reopened.getCatalogueAccessIssue(config.id)).toBe(401)
    expect(reopened.getCachedItems(config.id).map(item => item.id)).toEqual(['cached'])
    await expect(reopened.startPlaybackSession(config.id, 'cached')).rejects.toThrow('Cached information only')
    await expect(reopened.getSeasons(config.id, 'cached')).rejects.toThrow('Cached information only')
    expect(global.fetch).toHaveBeenCalledTimes(1)
    await expect(reopened.syncServer(config.id)).rejects.toThrow('Cached items were kept')
    expect(reopened.getCatalogueAccessIssue(config.id)).toBe(401)
    await expect(reopened.syncServer(config.id)).resolves.toMatchObject({ status: 'synced' })
    expect(mediaServerManager.getCatalogueAccessIssue(config.id)).toBeNull()
    expect(mediaServerManager.getCachedItems(config.id).map(item => item.id)).toEqual(['recovered'])
  })

  it('does not replace a previous catalogue with a malformed successful video payload', async () => {
    const lastConnected = '2026-01-01T00:00:00.000Z'
    const config = { ...testConfig, authToken: '', lastConnected, libraries: [
      { id: 'owned-video-237', name: 'Films', kind: 'movies' as const },
    ] }
    await mediaServerManager.saveServer(config)
    const cache = JSON.stringify({ [config.id]: [{
      id: 'last-good', libraryId: 'owned-video-237', serverId: config.id,
      serverType: 'jellyfin', title: 'Last good', kind: 'movie', streamUrl: '',
    }] })
    localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY, cache)
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true, json: async () => ({ Items: [{ Name: 'Not an identified title', Type: 'Movie' }] }),
    } as Response)
    await expect(mediaServerManager.syncServer(config.id)).rejects.toThrow('Cached items were kept')
    expect(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBe(cache)
    expect(mediaServerManager.loadServers()[0]?.lastConnected).toBe(lastConnected)
  })

  it('keeps cached items for failed libraries while refreshing successful libraries', async () => {
    await mediaServerManager.saveServer({
      ...testConfig,
      libraries: [
        { id: 'lib-a', name: 'Films A', kind: 'movies' },
        { id: 'lib-b', name: 'Films B', kind: 'movies' },
      ],
    })
    const oldItem = (id: string, libraryId: string) => ({
      id, serverId: testConfig.id, serverType: 'jellyfin' as const, libraryId,
      kind: 'movie' as const, title: id, streamUrl: 'https://media.example/old',
    })
    localStorage.setItem('kinora.media_server_items.v1', JSON.stringify({
      [testConfig.id]: [oldItem('old-a', 'lib-a'), oldItem('old-b', 'lib-b')],
    }))
    global.fetch = vi.fn()
      .mockRejectedValueOnce(new Error('library A unavailable'))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ Items: [{ Id: 'new-b', Name: 'Updated B', Type: 'Movie' }] }),
      } as Response)

    await expect(mediaServerManager.syncServer(testConfig.id)).rejects.toThrow('Could not sync 1 of 2 media libraries')
    expect(mediaServerManager.getCachedItems(testConfig.id).map((item) => item.id)).toEqual(['new-b', 'old-a'])
  })

  it('does not report a successful media catalogue refresh when the cache cannot be written', async () => {
    const lastConnected = '2026-01-01T00:00:00.000Z'
    await mediaServerManager.saveServer({ ...testConfig, lastConnected, libraries:
      [{ id: 'lib-a', name: 'Films A', kind: 'movies' }],
    })
    const old = JSON.stringify({ [testConfig.id]: [{
      id: 'old-a', serverId: testConfig.id, serverType: 'jellyfin', libraryId: 'lib-a', kind: 'movie',
      title: 'Cached', streamUrl: 'https://media.fixture.invalid/old',
    }] })
    localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY, old)
    const setItem = localStorage.setItem.bind(localStorage)
    const deny = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key === MEDIA_SERVER_ITEMS_STORAGE_KEY) throw new DOMException('Fixture quota', 'QuotaExceededError')
      return setItem(key, value)
    })
    global.fetch = vi.fn().mockResolvedValue({
      ok: true, json: async () => ({ Items: [{ Id: 'new-a', Name: 'Replacement', Type: 'Movie' }] }),
    } as Response)
    try {
      await expect(mediaServerManager.syncServer(testConfig.id)).rejects.toThrow('Could not save the refreshed media catalogue')
      expect(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBe(old)
      expect(mediaServerManager.loadServers()[0]?.lastConnected).toBe(lastConnected)
    } finally { deny.mockRestore() }
    await expect(mediaServerManager.syncServer(testConfig.id)).resolves.toMatchObject({ status: 'synced' })
    expect(mediaServerManager.getCachedItems(testConfig.id).map(item => item.id)).toEqual(['new-a'])
    expect(mediaServerManager.loadServers()[0]?.lastConnected).not.toBe(lastConnected)
  })

  it.each((['jellyfin', 'emby', 'plex'] as const).flatMap(serverType =>
    ([[401, 'Sign in again'], [403, 'Check permissions']] as const).map(([status, recovery]) => ({serverType, status, recovery}))))(
    'keeps and labels $serverType cached items after HTTP $status without exposing the provider response', async ({serverType, status, recovery}) => {
    const lastConnected = '2026-01-01T00:00:00.000Z'
    await mediaServerManager.saveServer({ ...testConfig, serverType, lastConnected, libraries:
      [{ id: 'lib-a', name: 'Films A', kind: 'movies' }],
    })
    const old = JSON.stringify({ [testConfig.id]: [{ id:'kept', serverId:testConfig.id, libraryId:'lib-a', kind:'movie' }] })
    localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY, old)
    const body = vi.fn(async () => ({ raw:'do not expose this provider text' }))
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status, json: body } as unknown as Response)
    await expect(mediaServerManager.syncServer(testConfig.id)).rejects.toThrow(recovery)
    expect(body).not.toHaveBeenCalled()
    expect(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBe(old)
    expect(mediaServerManager.loadServers()[0]?.lastConnected).toBe(lastConnected)
  })

  it('preserves the complete cache and last successful sync time when every library fails', async () => {
    const lastConnected = '2026-01-01T00:00:00.000Z'
    await mediaServerManager.saveServer({
      ...testConfig,
      lastConnected,
      libraries: [
        { id: 'lib-a', name: 'Films A', kind: 'movies' },
        { id: 'lib-b', name: 'Films B', kind: 'movies' },
      ],
    })
    const cached = [{
      id: 'old-a', serverId: testConfig.id, serverType: 'jellyfin' as const, libraryId: 'lib-a',
      kind: 'movie' as const, title: 'Cached', streamUrl: 'https://media.example/old',
    }]
    localStorage.setItem('kinora.media_server_items.v1', JSON.stringify({ [testConfig.id]: cached }))
    global.fetch = vi.fn().mockRejectedValue(new Error('offline'))

    await expect(mediaServerManager.syncServer(testConfig.id)).rejects.toThrow('Cached items were kept')
    expect(mediaServerManager.getCachedItems(testConfig.id).map((item) => item.id)).toEqual(['old-a'])
    expect(localStorage.getItem('kinora.media_server_items.v1')).not.toContain('test-token')
    expect(mediaServerManager.loadServers()[0]?.lastConnected).toBe(lastConnected)
  })

  it('hides explicitly disabled cached libraries before and after a sibling-library refresh fails', async () => {
    const owner = { ...testConfig, authToken: '', lastConnected: '2026-01-01T00:00:00.000Z' }
    const active = { id: 'enabled-library', name: 'Enabled films', kind: 'movies' as const }
    const disabled = { id: 'disabled-library', name: 'Disabled films', kind: 'movies' as const, enabled: false }
    const sibling = { ...owner, id: 'second-owner', libraries: [{ ...disabled, enabled: true }] }
    await mediaServerManager.saveServer({ ...owner, libraries: [active, disabled] })
    await mediaServerManager.saveServer(sibling)
    const movie = (id: string, libraryId: string, serverId = owner.id) => ({
      id, libraryId, serverId, serverType: 'jellyfin' as const,
      kind: 'movie' as const, title: id, streamUrl: 'https://media.fixture.invalid/old',
    })
    const snapshot = JSON.stringify({
      [owner.id]: [movie('enabled-title', active.id), movie('disabled-title', disabled.id), movie('legacy-title', 'legacy-no-config-row')],
      [sibling.id]: [movie('matching-library-id', disabled.id, sibling.id)],
    })
    localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY, snapshot)

    expect(mediaServerManager.getCachedItems(owner.id).map(item => item.id)).toEqual(['enabled-title', 'legacy-title'])
    expect(mediaServerManager.getCachedItems().map(item => item.id)).toEqual(['enabled-title', 'legacy-title', 'matching-library-id'])
    expect(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBe(snapshot)

    const fetcher = vi.fn().mockResolvedValue({ ok: false, status: 503 } as Response)
    vi.stubGlobal('fetch', fetcher)
    try {
      await expect(mediaServerManager.syncServer(owner.id)).rejects.toThrow('Cached items were kept')
      expect(fetcher).toHaveBeenCalledTimes(1)
      expect(fetcher).toHaveBeenCalledWith(expect.stringContaining('ParentId=enabled-library'), expect.anything())
      expect(mediaServerManager.loadServers().find(server => server.id === owner.id)?.lastConnected).toBe(owner.lastConnected)
      expect(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBe(snapshot)
      const reopened = new MediaServerManager()
      await reopened.hydrateCredentials()
      expect(reopened.getCachedItems(owner.id).map(item => item.id)).toEqual(['enabled-title', 'legacy-title'])
      await reopened.updateServerSettings(owner.id, { libraries: [active, { ...disabled, enabled: true }] })
      expect(reopened.getCachedItems(owner.id).map(item => item.id)).toEqual(['enabled-title', 'disabled-title', 'legacy-title'])
      expect(fetcher).toHaveBeenCalledTimes(1)
      expect(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBe(snapshot)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it.each(['discovery', 'items', 'replaced'] as const)('does not publish a retired server catalogue during %s', async (phase) => {
    const owner = { ...testConfig, authToken: '', url: 'https://retired.fixture.invalid' }
    const movies = { id: 'owned-library', name: 'Films', kind: 'movies' as const }
    const sibling = { ...owner, id: 'retained-server', libraries: [movies] }
    await mediaServerManager.saveServer(phase === 'discovery' ? owner : { ...owner, libraries: [movies] })
    await mediaServerManager.saveServer(sibling)
    localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY, JSON.stringify({
      [sibling.id]: [{ id: 'kept-title', serverId: sibling.id, kind: 'movie', title: 'Kept title' }],
    }))
    let release!: (value: Response) => void
    let started!: () => void
    const reachedTransport = new Promise<void>((resolve) => { started = resolve })
    const late = { Id: 'late-title', Name: 'Late title', Type: 'Movie', MediaSources: [{}] }
    const itemResponse = { ok: true, json: async () => ({ Items: [late] }) } as Response
    const transport = vi.fn().mockResolvedValue(itemResponse).mockImplementationOnce(() => {
      started()
      return new Promise<Response>((resolve) => { release = resolve })
    })
    vi.stubGlobal('fetch', transport)
    try {
      const pending = mediaServerManager.syncServer(owner.id)
      await reachedTransport
      if (phase === 'replaced') await mediaServerManager.saveServer({ ...owner, url: 'https://replacement.fixture.invalid', libraries: [movies] })
      else await mediaServerManager.removeServer(owner.id)
      release(phase === 'discovery' ? {
        ok: true, json: async () => ({ Items: [{ Id: movies.id, Name: movies.name, CollectionType: 'movies' }] }),
      } as Response : itemResponse)
      await expect(pending).resolves.toMatchObject({ status: 'skipped', reason: 'source-changed' })
      expect(transport).toHaveBeenCalledTimes(1)
      expect(mediaServerManager.getCachedItems(owner.id)).toEqual([])
      expect(mediaServerManager.getCachedItems().map(({ id }) => id)).toEqual(['kept-title'])
      expect(JSON.parse(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY) ?? '{}')[owner.id]).toBeUndefined()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('preserves configuration edits made while library discovery and sync are in flight', async () => {
    await mediaServerManager.saveServer(testConfig)
    let resolveLibraries!: (response: Response) => void
    global.fetch = vi.fn()
      .mockImplementationOnce(() => new Promise((resolve) => { resolveLibraries = resolve }))
      .mockResolvedValueOnce({ ok: true, json: async () => ({ Items: [] }) } as Response)

    const syncing = mediaServerManager.syncServer(testConfig.id)
    await Promise.resolve()
    await mediaServerManager.saveServer({ ...testConfig, name: 'Renamed while syncing', transcodeQuality: '720p' })
    resolveLibraries({
      ok: true,
      json: async () => ({ Items: [{ Id: 'lib-movies', Name: 'Movies', CollectionType: 'movies' }] }),
    } as Response)
    await syncing

    const saved = mediaServerManager.loadServers()[0]!
    expect(saved.name).toBe('Renamed while syncing')
    expect(saved.transcodeQuality).toBe('720p')
    expect(saved.libraries?.map((library) => library.id)).toEqual(['lib-movies'])
  })
})

describe('Native guarded transport routing', () => {
  it('routes Jellyfin, Emby, and Plex requests through native mediaServerRequest IPC inside Tauri', async () => {
    const nativeMod = await import('../native')
    const inNativeSpy = vi.spyOn(nativeMod, 'inNativeShell').mockReturnValue(true)
    const ipcSpy = vi.spyOn(nativeMod, 'mediaServerRequest').mockImplementation(async (url) => {
      if (url.includes('/System/Info/Public')) {
        return { ok: true, status: 200, body: JSON.stringify({ ServerName: 'Guarded LAN Server', Version: '10.9.0' }) }
      }
      if (url.includes('/identity')) {
        return { ok: true, status: 200, body: JSON.stringify({ MediaContainer: { machineIdentifier: 'px-1', version: '1.40' } }) }
      }
      return { ok: true, status: 200, body: JSON.stringify({ MediaContainer: { friendlyName: 'Guarded Plex' } }) }
    })
    const fetchSpy = vi.fn(() => {
      throw new Error('Browser fetch must not be called inside Tauri desktop shell')
    })
    global.fetch = fetchSpy

    const jf = new JellyfinAdapter({ url: 'http://192.168.1.40:8096', authToken: 'tok-jf', userId: 'u1' })
    const emby = new EmbyAdapter({ url: 'http://192.168.1.41:8096', authToken: 'tok-emby', userId: 'u2' })
    const plex = new PlexAdapter({ url: 'http://192.168.1.42:32400', authToken: 'tok-plex' })

    expect((await jf.testConnection()).success).toBe(true)
    expect((await emby.testConnection()).success).toBe(true)
    expect((await plex.testConnection()).success).toBe(true)
    expect(ipcSpy).toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()

    inNativeSpy.mockRestore()
    ipcSpy.mockRestore()
  })
})

describe('Server-Side Transcoding Session Control & AccessToken Persistence', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('returns AccessToken on Jellyfin and Emby username/password authentication', async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ServerName: 'JF', Version: '10.9' }) } as Response)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ User: { Id: 'u1', Name: 'bob' }, AccessToken: 'jf-live-token' }) } as Response)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ServerName: 'Emby', Version: '4.8' }) } as Response)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ User: { Id: 'u2', Name: 'bob' }, AccessToken: 'emby-live-token' }) } as Response)

    const jf = new JellyfinAdapter({ url: 'http://192.168.1.50:8096' })
    const jfRes = await jf.testConnection('bob', 'secret')
    expect(jfRes.accessToken).toBe('jf-live-token')

    const emby = new EmbyAdapter({ url: 'http://192.168.1.51:8096' })
    const embyRes = await emby.testConnection('bob', 'secret')
    expect(embyRes.accessToken).toBe('emby-live-token')
  })

  it('negotiates Jellyfin HLS transcoding session and sends DELETE ActiveEncodings on stop', async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          PlaySessionId: 'ps-jf-99',
          MediaSources: [
            {
              Id: 'ms-1',
              SupportsDirectPlay: false,
              TranscodingUrl: '/videos/item-1/master.m3u8?PlaySessionId=ps-jf-99&api_key=tok',
            },
          ],
        }),
      } as Response)
      .mockResolvedValueOnce({ ok: true } as Response)
      .mockResolvedValueOnce({ ok: true } as Response)
      .mockResolvedValueOnce({ ok: true } as Response)
    global.fetch = fetchSpy

    const jf = new JellyfinAdapter({ url: 'http://192.168.1.50:8096', authToken: 'tok', userId: 'u1' })
    const session = await jf.startPlaybackSession('srv-1', 'item-1', { maxBitrate: 4_000_000 })
    expect(session.playMethod).toBe('transcode')
    expect(session.playSessionId).toBe('ps-jf-99')
    expect(session.streamUrl).toContain('/videos/item-1/master.m3u8')

    await jf.stopPlaybackSession(session, 120_000)
    const calls = fetchSpy.mock.calls.map(([u, init]) => ({ url: String(u), method: (init as RequestInit)?.method ?? 'GET' }))
    expect(calls.some((c) => c.url.includes('/Sessions/Playing/Stopped') && c.method === 'POST')).toBe(true)
    expect(calls.some((c) => c.url.includes('/Videos/ActiveEncodings') && c.url.includes('ps-jf-99') && c.method === 'DELETE')).toBe(true)
  })

  it('starts Plex Universal HLS Transcoder session and stops it via DELETE universal/stop', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true } as Response)
    global.fetch = fetchSpy

    const plex = new PlexAdapter({ url: 'http://192.168.1.52:32400', authToken: 'px-tok' })
    const session = await plex.startPlaybackSession('srv-px', '42', { maxBitrate: 4_000_000, preferHlsTranscode: true })
    expect(session.playMethod).toBe('transcode')
    expect(session.playSessionId).toMatch(/^kinora-plex-\d+-[a-f0-9]{12}$/)
    expect(session.streamUrl).toContain('/video/:/transcode/universal/start.m3u8')
    expect(session.streamUrl).toContain('maxVideoBitrate=4000')
    expect(session.streamUrl).toContain('videoResolution=1280x720')

    await plex.stopPlaybackSession(session, 60_000)
    const calls = fetchSpy.mock.calls.map(([u, init]) => ({ url: String(u), method: (init as RequestInit)?.method ?? 'GET' }))
    expect(calls.some((c) => c.url.includes('/:/timeline') && c.url.includes('state=stopped'))).toBe(true)
    expect(calls.some((c) => c.url.includes('/video/:/transcode/universal/stop') && c.method === 'DELETE')).toBe(true)
  })

  it('distinguishes empty media catalogues from malformed successful responses', async () => {
    const jellyfin = new JellyfinAdapter({ url: 'http://192.168.1.61:8096', authToken: 'jf-token', userId: 'user' })
    const emby = new EmbyAdapter({ url: 'http://192.168.1.62:8096', authToken: 'emby-token', userId: 'user' })
    const plex = new PlexAdapter({ url: 'http://192.168.1.63:32400', authToken: 'plex-token' })
    for (const [adapter, valid] of [
      [jellyfin, { Items: [] }],
      [emby, { Items: [] }],
      [plex, { MediaContainer: { Metadata: [] } }],
    ] as const) {
      global.fetch = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => valid } as Response)
      await expect(adapter.getItems('library', 'server')).resolves.toEqual([])
      global.fetch = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({}) } as Response)
      await expect(adapter.getItems('library', 'server')).rejects.toThrow('invalid library catalogue')
    }
  })

  it('only imports explicit film and series catalogue types at the production adapter boundary', async () => {
    const server = { url: 'http://media.fixture.invalid', authToken: '', userId: 'fixture-user' }
    const apiRows = [
      { Id: 'film-own', Name: 'Exact Film', Type: 'Movie' },
      { Id: 'series-own', Name: 'Exact Series', Type: 'Series' },
      { Id: 'song-never', Name: 'Not a movie', Type: 'Audio' },
      { Id: 'folder-never', Name: 'Not playable', Type: 'Folder' },
      { Id: 'episode-never', Name: 'Not a title', Type: 'Episode' },
    ]
    const plexRows = [
      { ratingKey: 10, title: 'Exact Film', type: 'movie' },
      { ratingKey: '20', title: 'Exact Series', type: 'show' },
      { ratingKey: '30', title: 'Not a movie', type: 'track' },
      { ratingKey: '40', title: 'Not playable', type: 'collection' },
      { ratingKey: '50', title: 'Not a title', type: 'episode' },
    ]
    const api = (items: unknown[]) => ({ Items: items })
    const plex = (items: unknown[]) => ({ MediaContainer: { Metadata: items } })
    for (const [adapter, payload, nonVideo, malformed, ids] of [
      [new JellyfinAdapter(server), api(apiRows), api(apiRows.slice(2)), api([{ Type: 'Movie' }]), ['film-own', 'series-own']],
      [new EmbyAdapter(server), api(apiRows), api(apiRows.slice(2)), api([{ Type: 'Movie', Id: '' }]), ['film-own', 'series-own']],
      [new PlexAdapter(server), plex(plexRows), plex(plexRows.slice(2)), plex([{ ratingKey: '50' }]), ['10', '20']],
    ] as const) {
      const response = (data: unknown) => ({ ok: true, json: async () => data } as Response)
      global.fetch = vi.fn().mockResolvedValueOnce(response(payload))
        .mockResolvedValueOnce(response(nonVideo)).mockResolvedValueOnce(response(malformed))
      const items = await adapter.getItems('catalogue-library', 'configured-instance')
      expect(items.map(({ id, kind, serverId, libraryId }) => [id, kind, serverId, libraryId])).toEqual([
        [ids[0], 'movie', 'configured-instance', 'catalogue-library'],
        [ids[1], 'series', 'configured-instance', 'catalogue-library'],
      ])
      expect(items[1]?.streamUrl).toBe('')
      await expect(adapter.getItems('catalogue-library', 'configured-instance')).resolves.toEqual([])
      await expect(adapter.getItems('catalogue-library', 'configured-instance')).rejects.toThrow('invalid library catalogue')
    }
  })

  it.each([JellyfinAdapter, EmbyAdapter])('reads complete owner-scoped video pages using raw offsets', async (Adapter) => {
    const adapter = new Adapter({ url: 'http://media.fixture.invalid', userId: 'fixture-user' })
    const pages = [
      { Items: [{ Id: 'a', Type: 'Movie' }, { Id: 'not-video', Type: 'Audio' }], TotalRecordCount: 4, StartIndex: 0 },
      { Items: [{ Id: 'b', Type: 'Series' }, { Id: 'c', Type: 'Movie' }], TotalRecordCount: 4, StartIndex: 2 },
    ]
    const fetcher = vi.fn<typeof fetch>(async (url) => {
      const query = new URL(String(url)).searchParams
      expect(query.get('Limit')).toBe('200')
      expect(query.get('EnableTotalRecordCount')).toBe('true')
      expect(query.get('ParentId')).toBe('owned library')
      return { ok: true, json: async () => pages[Number(query.get('StartIndex')) / 2] } as Response
    })
    global.fetch = fetcher
    const items = await adapter.getItems('owned library', 'one server')
    expect(items.map(({ id, kind, serverId, libraryId }) => [id, kind, serverId, libraryId])).toEqual([
      ['a', 'movie', 'one server', 'owned library'],
      ['b', 'series', 'one server', 'owned library'],
      ['c', 'movie', 'one server', 'owned library'],
    ])
    expect(fetcher.mock.calls.map(([url]) => new URL(String(url)).searchParams.get('StartIndex'))).toEqual(['0', '2'])
  })

  it.each([JellyfinAdapter, EmbyAdapter])('rejects incomplete, inconsistent or retired pages rather than returning an incomplete catalogue', async (Adapter) => {
    const adapter = new Adapter({ url: 'http://media.fixture.invalid', userId: 'fixture-user' })
    const row = { Id: 'first', Type: 'Movie' }
    const reply = (data: unknown) => ({ ok: true, json: async () => data } as Response)
    const first = reply({ Items: [row], StartIndex: 0, TotalRecordCount: 2 })
    for (const invalid of [
      { Items: [], StartIndex: 1, TotalRecordCount: 2 },
      { Items: [{ Id: 'next', Type: 'Series' }], StartIndex: 0, TotalRecordCount: 2 },
      { Items: [{ Id: 'next', Type: 'Series' }], StartIndex: 1, TotalRecordCount: 3 },
      { Items: [row], TotalRecordCount: 2 },
      { Items: [{ Id: 'next', Type: 'Series' }], StartIndex: 1 },
    ]) {
      global.fetch = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(reply(invalid))
      await expect(adapter.getItems('library', 'owner')).rejects.toThrow('invalid library catalogue')
    }
    global.fetch = vi.fn().mockResolvedValueOnce(reply({ Items: [row], StartIndex: 0, TotalRecordCount: 25_001 }))
    await expect(adapter.getItems('library', 'owner')).rejects.toThrow('invalid library catalogue')
    expect(global.fetch).toHaveBeenCalledTimes(1)
    global.fetch = vi.fn().mockResolvedValueOnce(reply({ Items: [], StartIndex: 0, TotalRecordCount: 0 }))
    await expect(adapter.getItems('library', 'owner')).resolves.toEqual([])
    let owned = true
    global.fetch = vi.fn().mockImplementation(async () => { owned = false; return first })
    await expect(adapter.getItems('library', 'owner', () => owned)).rejects.toThrow('source changed')
    expect(global.fetch).toHaveBeenCalledTimes(1)
  })

  it('extracts Jellyfin tick chapters and Plex chapters/skip markers', async () => {
    const jf = new JellyfinAdapter({ url: 'http://192.168.1.70:8096', authToken: 'jf-tok', userId: 'u1' })
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        Items: [
          {
            Id: 'ep-1',
            Name: 'Pilot',
            ParentIndexNumber: 1,
            IndexNumber: 1,
            Chapters: [
              { Name: 'Cold Open', StartPositionTicks: 0 },
              { Name: 'Intro', StartPositionTicks: 90 * 10_000_000 },
              { Name: 'Act 1', StartPositionTicks: 150 * 10_000_000 },
            ],
          },
        ],
      }),
    } as Response)

    const jfEps = await jf.getEpisodes('series-1', 'season-1')
    expect(jfEps[0]?.chapters).toEqual([
      { title: 'Cold Open', startSec: 0 },
      { title: 'Intro', startSec: 90 },
      { title: 'Act 1', startSec: 150 },
    ])

    const px = new PlexAdapter({ url: 'http://192.168.1.71:32400', authToken: 'px-tok' })
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        MediaContainer: {
          Metadata: [
            {
              ratingKey: '404',
              type: 'episode',
              title: 'Episode 1',
              parentIndex: 1,
              index: 1,
              Chapter: [{ tag: 'Prologue', startTimeOffset: 0, endTimeOffset: 45_000 }],
              Marker: [
                { type: 'intro', startTimeOffset: 45_000, endTimeOffset: 105_000 },
                { type: 'credits', startTimeOffset: 2400_000, endTimeOffset: 2520_000 },
              ],
            },
          ],
        },
      }),
    } as Response)

    const pxEps = await px.getEpisodes('show-1', 'season-1')
    expect(pxEps[0]?.chapters).toEqual([
      { title: 'Prologue', startSec: 0, endSec: 45 },
      { title: 'Intro', startSec: 45, endSec: 105 },
      { title: 'Credits', startSec: 2400, endSec: 2520 },
    ])
  })
})
