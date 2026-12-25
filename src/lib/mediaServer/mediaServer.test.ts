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
import { readSourceClassification, ticksServerArtworkUrl, type MediaServerConfig } from './types'

describe('Source classification parser',()=>{
  it('refuses invented or malformed source classifications',()=>{
    for(const v of [15,{},'https://example.invalid','', 'P\nG', 'A'.repeat(65)]) expect(readSourceClassification(v,'OfficialRating')).toBeNull()
    expect(readSourceClassification('BBFC:15','OfficialRating')).toEqual({value:'BBFC:15',sourceField:'OfficialRating'})
  })
})

describe('owned media-server image role and revision metadata', () => {
  const base = 'https://media.example.invalid'
  it('distinguishes missing DTO fields from reported absence, with no role substitution', () => {
    const row = { ImageTags: { Primary: 'owned-poster-v1' }, BackdropImageTags: [] }
    expect(ticksServerArtworkUrl(base, 'movie-1', row, 'backdrop')).toBeNull()
    expect(ticksServerArtworkUrl(base, 'movie-1', row, 'primary')).toBe(
      base + '/Items/movie-1/Images/Primary?quality=90&tag=owned-poster-v1')
    expect(ticksServerArtworkUrl(base, 'legacy', {}, 'backdrop')).toBe(
      base + '/Items/legacy/Images/Backdrop/0?quality=90')
    expect(ticksServerArtworkUrl(base, 'film', { ImageTags: { Thumb: 'not-primary' } }, 'primary')).toBeNull()
    expect(ticksServerArtworkUrl(base, '..', row, 'primary')).toBeNull()
    expect(ticksServerArtworkUrl(base, 'other/owner', row, 'primary')).toBeNull()
  })

  it.each(['Jellyfin', 'Emby'] as const)('%s keeps exact artwork revisions through catalogue, season and episode responses', async adapterName => {
    const adapter = adapterName === 'Jellyfin'
      ? new JellyfinAdapter({ url: base, authToken: 'synthetic', userId: 'test' })
      : new EmbyAdapter({ url: base, authToken: 'synthetic', userId: 'test' })
    const response = (Items: unknown[]) => ({ ok: true, json: async () => ({ Items }) } as Response)
    const entry = { Id: 'movie-1', Name: 'Authored sample', Type: 'Movie', ImageTags: { Primary: 'poster-v1' } }
    const mocked = vi.fn()
      .mockResolvedValueOnce(response([{ ...entry, BackdropImageTags: [null, 'wide-v1'] }]))
      .mockResolvedValueOnce(response([{ ...entry, ImageTags: { Primary: 'poster-v2' }, BackdropImageTags: ['wide-v2'] }]))
      .mockResolvedValueOnce(response([{ ...entry, ImageTags: {}, BackdropImageTags: [] }]))
      .mockResolvedValueOnce(response([{ Id: 'season-1', Name: 'Season', IndexNumber: 1, ImageTags: { Primary: 'season-poster' } }]))
      .mockResolvedValueOnce(response([{ Id: 'episode-1', Name: 'Episode', IndexNumber: 1, ParentIndexNumber: 1, ImageTags: {} }]))
    const originalFetch = global.fetch
    global.fetch = mocked
    try {
      const [first] = await adapter.getItems('library', 'server')
      expect(first?.posterUrl).toBe(base + '/Items/movie-1/Images/Primary?quality=90&tag=poster-v1')
      expect(first?.backdropUrl).toBe(base + '/Items/movie-1/Images/Backdrop/1?quality=90&tag=wide-v1')
      const [changed] = await adapter.getItems('library', 'server')
      expect(changed?.posterUrl).toBe(base + '/Items/movie-1/Images/Primary?quality=90&tag=poster-v2')
      expect(changed?.backdropUrl).toBe(base + '/Items/movie-1/Images/Backdrop/0?quality=90&tag=wide-v2')
      const [removed] = await adapter.getItems('library', 'server')
      expect(removed?.posterUrl).toBeNull()
      expect(removed?.backdropUrl).toBeNull()
      const [season] = await adapter.getSeasons('series-1')
      expect(season?.posterUrl).toBe(base + '/Items/season-1/Images/Primary?quality=90&tag=season-poster')
      const [episode] = await adapter.getEpisodes('series-1', 'season-1')
      expect(episode?.stillUrl).toBeNull()
    } finally {
      global.fetch = originalFetch
    }
  })
})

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
            OfficialRating: 'PG-13',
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
    expect(movie.rating).toBe('8.8')
    expect(movie.sourceClassification).toEqual({value:'PG-13',sourceField:'OfficialRating'})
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
              CommunityRating: 8.5,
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
    expect(items[0]!.rating).toBe('8.5')
    expect(items[0]!.sourceClassification).toBeNull()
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
              rating: 9.1, contentRating: 'PG-13',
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
    expect(movie.rating).toBe('9.1')
    expect(movie.sourceClassification).toEqual({value:'PG-13',sourceField:'contentRating'})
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

  it('never hydrates reserved backup placeholders or attaches a token/cache to restored disconnected addresses', async () => {
    const manager = new MediaServerManager()
    const native = await import('../native')
    vi.spyOn(native, 'inNativeShell').mockReturnValue(true)
    vi.spyOn(native, 'loadMediaServerTokensVault').mockResolvedValue({ restored: 'authored-orphan-token', peer: 'authored-peer-token' })
    const vaultWrite = vi.spyOn(native, 'saveMediaServerTokensVault').mockResolvedValue(true)
    const restored = { ...testConfig, id: 'restored', authToken: '[PROTECTED]', requiresReauthentication: true as const }
    localStorage.setItem(MEDIA_SERVERS_STORAGE_KEY, JSON.stringify([restored]))
    localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY, JSON.stringify({
      restored: [{ id: 'old-movie', serverId: 'restored', serverType: 'jellyfin', libraryId: 'old',
        kind: 'movie', title: 'Old', streamUrl: 'https://owned.invalid/stream' }],
    }))
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    try {
      await manager.hydrateCredentials()
      expect(localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)).not.toContain('[PROTECTED]')
      expect(manager.getCachedItems('restored')).toEqual([])
      await expect(manager.discoverLibraries('restored')).rejects.toThrow(/fresh sign-in/)
      await expect(manager.syncServer('restored')).rejects.toThrow(/fresh sign-in/)
      expect(fetchSpy).not.toHaveBeenCalled()
      await manager.updateServerSettings('restored', { transcodeQuality: '720p' })
      expect(manager.loadServers()[0]).toMatchObject({ requiresReauthentication: true, authToken: '', transcodeQuality: '720p' })
      expect(vaultWrite).not.toHaveBeenCalled()
      await manager.removeServer('restored')
      expect(vaultWrite).not.toHaveBeenCalled()
    } finally { vi.unstubAllGlobals() }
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

  it('refuses duplicate typed IDs across enabled libraries before publishing or recording success', async()=>{
    const owner={...testConfig,authToken:'',lastConnected:'2026-01-01T00:00:00.000Z',libraries:[
      {id:'lib-a',name:'A',kind:'movies' as const},{id:'lib-b',name:'B',kind:'movies' as const}]}
    const manager=new MediaServerManager();await manager.saveServer(owner)
    const old=JSON.stringify({[owner.id]:[{id:'prior',libraryId:'lib-a',serverId:owner.id,serverType:owner.serverType,kind:'movie',title:'Prior',streamUrl:''}]})
    localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY,old)
    const reply=(id:string,title:string,type='Movie')=>({ok:true,json:async()=>({Items:[{Id:id,Name:title,Type:type}]})}) as Response
    global.fetch=vi.fn().mockResolvedValueOnce(reply('same','Different A')).mockResolvedValueOnce(reply('same','Different B'))
    await expect(manager.syncServer(owner.id)).rejects.toThrow('ambiguous title identities')
    expect(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBe(old)
    expect(manager.loadServers()[0]?.lastConnected).toBe(owner.lastConnected)
    expect(manager.getCachedItems(owner.id).map(x=>x.id)).toEqual(['prior'])
    // Identical raw IDs in distinct type routes are not a typed duplicate.
    global.fetch=vi.fn().mockResolvedValueOnce(reply('same','Movie A')).mockResolvedValueOnce(reply('same','Series B','Series'))
    await expect(manager.syncServer(owner.id)).resolves.toMatchObject({status:'synced'})
    expect(manager.getCachedItems(owner.id).map(x=>[x.kind,x.id,x.title])).toEqual([['movie','same','Movie A'],['series','same','Series B']])
  })

  it('rejects an identity that collides with a retained failed-library row and leaves all prior bytes',async()=>{
    const owner={...testConfig,authToken:'',lastConnected:'2026-01-01T00:00:00.000Z',libraries:[
      {id:'lib-a',name:'A',kind:'movies' as const},{id:'lib-b',name:'B',kind:'movies' as const}]}
    const manager=new MediaServerManager();await manager.saveServer(owner)
    const row=(id:string,libraryId:string,title:string)=>({id,libraryId,serverId:owner.id,serverType:owner.serverType,kind:'movie',title,streamUrl:''})
    const old=JSON.stringify({[owner.id]:[row('same','lib-a','Kept A'),row('prior-b','lib-b','Kept B')]},null,2)
    localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY,old)
    global.fetch=vi.fn().mockRejectedValueOnce(new Error('A unavailable')).mockResolvedValueOnce({ok:true,json:async()=>({Items:[{Id:'same',Name:'Wrong B',Type:'Movie'}]})} as Response)
    await expect(manager.syncServer(owner.id)).rejects.toThrow('ambiguous title identities')
    expect(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBe(old)
    expect(manager.loadServers()[0]?.lastConnected).toBe(owner.lastConnected)
    expect(manager.getCachedItems(owner.id).map(x=>x.title)).toEqual(['Kept A','Kept B'])
  })

  it('quarantines both cold duplicate rows without deleting them, preserves typed and sibling identities, and refuses raw access',async()=>{
    const owner={...testConfig,id:'duplicate-owner',authToken:'',libraries:[
      {id:'lib-a',name:'A',kind:'movies' as const},{id:'lib-b',name:'B',kind:'movies' as const}]}
    const sibling={...owner,id:'duplicate-peer',url:'https://peer.fixture.invalid'}
    const manager=new MediaServerManager();await manager.saveServer(owner);await manager.saveServer(sibling)
    const row=(id:string,libraryId:string,title:string,kind='movie',serverId=owner.id)=>({id,libraryId,serverId,serverType:owner.serverType,kind,title,streamUrl:''})
    const old=JSON.stringify({[owner.id]:[row('same','lib-a','Ambiguous A'),row('same','lib-b','Ambiguous B'),row('same','lib-a','Exact series','series'),row('other','lib-b','Exact movie')],[sibling.id]:[row('same','lib-a','Independent peer','movie',sibling.id)]},null,2)
    localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY,old)
    const cold=new MediaServerManager();await cold.hydrateCredentials()
    expect(cold.getCachedItems(owner.id).map(x=>[x.kind,x.id,x.title])).toEqual([['series','same','Exact series'],['movie','other','Exact movie']])
    expect(cold.getCachedItems(sibling.id).map(x=>x.title)).toEqual(['Independent peer'])
    global.fetch=vi.fn()
    await expect(cold.startPlaybackSession(owner.id,'same')).rejects.toThrow('ambiguous source identity')
    expect(global.fetch).not.toHaveBeenCalled()
    expect(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBe(old)
    // Genuine successful refresh can resolve the old ambiguity; no automatic rewrite.
    global.fetch=vi.fn().mockResolvedValueOnce({ok:true,json:async()=>({Items:[{Id:'new-a',Name:'Fresh A',Type:'Movie'}]})} as Response)
      .mockResolvedValueOnce({ok:true,json:async()=>({Items:[{Id:'new-b',Name:'Fresh B',Type:'Movie'}]})} as Response)
    await expect(cold.syncServer(owner.id)).resolves.toMatchObject({status:'synced'})
    expect(cold.getCachedItems(owner.id).map(x=>x.id)).toEqual(['new-a','new-b'])
    expect(cold.getCachedItems(sibling.id).map(x=>x.title)).toEqual(['Independent peer'])
  })

  it('quarantines removed and unsupported catalogue members without altering their cache bytes; absent legacy scope stays distinct',async()=>{
    const base={...testConfig,authToken:'',id:'known-scope-owner'}
    const known={...base,libraries:[{id:'current',name:'Current',kind:'movies' as const},{id:'music',name:'Unsupported music',kind:'music' as const}]}
    const legacy={...base,id:'legacy-scope-owner'}
    const manager=new MediaServerManager();await manager.saveServer(known);await manager.saveServer(legacy)
    const row=(id:string,libraryId:string,serverId=known.id)=>({id,libraryId,serverId,serverType:base.serverType,kind:'movie',title:id,streamUrl:''})
    const old=JSON.stringify({[known.id]:[row('current-title','current'),row('removed-title','removed'),row('unsupported-title','music')],[legacy.id]:[row('legacy-unscoped','old',legacy.id)]},null,2)
    localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY,old)
    const cold=new MediaServerManager();await cold.hydrateCredentials()
    expect(cold.getCachedItems(known.id).map(x=>x.id)).toEqual(['current-title'])
    expect(cold.getCachedItems(legacy.id).map(x=>x.id)).toEqual(['legacy-unscoped'])
    expect(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBe(old)
    await cold.updateServerSettings(known.id,{libraries:[{id:'music',name:'Unsupported music',kind:'music'}]})
    expect(cold.getCachedItems(known.id)).toEqual([])
    // A verified unsupported-only discovery is not a catalogue refresh and
    // must not resurrect or silently delete stale title rows.
    global.fetch=vi.fn().mockResolvedValueOnce({ok:true,json:async()=>({Items:[{Id:'music',Name:'Music',CollectionType:'music'}]})} as Response)
    await expect(cold.syncServer(known.id)).resolves.toMatchObject({status:'skipped',reason:'unsupported'})
    expect(cold.getCachedItems(known.id)).toEqual([])
    expect(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBe(old)
    await cold.updateServerSettings(known.id,{libraries:[{id:'current',name:'Current',kind:'movies',enabled:false}]})
    global.fetch=vi.fn()
    await expect(cold.syncServer(known.id)).resolves.toMatchObject({status:'skipped',reason:'disabled'})
    expect(global.fetch).not.toHaveBeenCalled()
    expect(cold.getCachedItems(known.id)).toEqual([])
    expect(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBe(old)
  })

  it('does not project a duplicate saved source ID twice or guess its config; independent source remains readable',async()=>{
    const owner={...testConfig,authToken:'',id:'duplicate-config'}
    const peer={...owner,id:'unique-config'}
    const manager=new MediaServerManager();await manager.saveServer(owner);await manager.saveServer(peer)
    const configs=JSON.parse(localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)!)
    localStorage.setItem(MEDIA_SERVERS_STORAGE_KEY,JSON.stringify([...configs,{...configs[0],name:'Conflicting duplicate'}]))
    const row=(serverId:string)=>({id:'same',libraryId:'lib',serverId,serverType:owner.serverType,kind:'movie',title:serverId,streamUrl:''})
    const old=JSON.stringify({[owner.id]:[row(owner.id)],[peer.id]:[row(peer.id)]},null,2)
    localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY,old)
    const cold=new MediaServerManager();await cold.hydrateCredentials()
    expect(cold.loadServers().map(x=>x.id)).toEqual([peer.id])
    expect(cold.getCachedItems(owner.id)).toEqual([])
    expect(cold.getCachedItems().map(x=>x.serverId)).toEqual([peer.id])
    global.fetch=vi.fn()
    await expect(cold.syncServer(owner.id)).rejects.toThrow('not found')
    expect(global.fetch).not.toHaveBeenCalled()
    expect(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBe(old)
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

    expect(mediaServerManager.getCachedItems(owner.id).map(item => item.id)).toEqual(['enabled-title'])
    expect(mediaServerManager.getCachedItems().map(item => item.id)).toEqual(['enabled-title', 'matching-library-id'])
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
      expect(reopened.getCachedItems(owner.id).map(item => item.id)).toEqual(['enabled-title'])
      await reopened.updateServerSettings(owner.id, { libraries: [active, { ...disabled, enabled: true }] })
      expect(reopened.getCachedItems(owner.id).map(item => item.id)).toEqual(['enabled-title', 'disabled-title'])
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
    const siblingRows = [
      { id: 'kept-title', serverId: sibling.id, serverType: sibling.serverType, libraryId: movies.id, kind: 'movie', title: 'Kept title', streamUrl: '' },
      // A legacy row without the current configured library owner stays on
      // disk, but cannot acquire the sibling's known Films membership.
      { id: 'unbound-title', serverId: sibling.id, serverType: sibling.serverType, kind: 'movie', title: 'Unbound historical title', streamUrl: '' },
    ]
    localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY, JSON.stringify({ [sibling.id]: siblingRows }))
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
      expect(mediaServerManager.getCachedItems(sibling.id).map(({ id,libraryId }) => [id,libraryId])).toEqual([['kept-title',movies.id]])
      const retained=JSON.parse(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY) ?? '{}')
      expect(retained[owner.id]).toBeUndefined()
      expect(retained[sibling.id]).toEqual(siblingRows)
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

  it('advances Plex using raw row count and publishes only exact complete sections', async () => {
    const plex = new PlexAdapter({ url: 'http://media.fixture.invalid' })
    const first = [{ ratingKey: 10, type: 'movie' }, { ratingKey: '11', type: 'track' }]
    const second = [{ ratingKey: '12', type: 'show' }, { ratingKey: '13', type: 'movie' }]
    const fetcher = vi.fn<typeof fetch>(async (url) => {
      const request = new URL(String(url))
      expect(request.pathname).toBe('/library/sections/one%20section/all')
      expect(request.searchParams.get('includeMarkers')).toBe('1')
      expect(request.searchParams.get('includeChapters')).toBe('1')
      expect(request.searchParams.get('X-Plex-Container-Size')).toBe('200')
      const offset = Number(request.searchParams.get('X-Plex-Container-Start'))
      return { ok: true, json: async () => ({ MediaContainer: {
        offset, size: 2, totalSize: 4, Metadata: offset === 0 ? first : second,
      } }) } as Response
    })
    global.fetch = fetcher
    const items = await plex.getItems('one section', 'one owner')
    expect(items.map(({ id, kind, serverId, libraryId }) => [id, kind, serverId, libraryId])).toEqual([
      ['10', 'movie', 'one owner', 'one section'],
      ['12', 'series', 'one owner', 'one section'],
      ['13', 'movie', 'one owner', 'one section'],
    ])
    expect(fetcher.mock.calls.map(([url]) => new URL(String(url)).searchParams.get('X-Plex-Container-Start'))).toEqual(['0', '2'])
  })

  it('distinguishes true Plex emptiness, incomplete page data and retired owner', async () => {
    const plex = new PlexAdapter({ url: 'http://media.fixture.invalid' })
    const first = { ratingKey: 10, type: 'movie' }
    const next = { ratingKey: '12', type: 'show' }
    const reply = (MediaContainer: unknown) => ({ ok: true, json: async () => ({ MediaContainer }) } as Response)
    const start = reply({ offset: 0, size: 1, totalSize: 2, Metadata: [first] })
    for (const invalid of [
      { offset: 1, size: 0, totalSize: 2 },
      { offset: 0, size: 1, totalSize: 2, Metadata: [next] },
      { offset: 1, size: 1, totalSize: 3, Metadata: [next] },
      { offset: 1, size: 2, totalSize: 2, Metadata: [next] },
      { offset: 1, size: 1, totalSize: 2, Metadata: [{ ...first, ratingKey: '10' }] },
      { size: 1, totalSize: 2, Metadata: [next] },
      { offset: 1, size: 1, Metadata: [next] },
    ]) {
      global.fetch = vi.fn().mockResolvedValueOnce(start).mockResolvedValueOnce(reply(invalid))
      await expect(plex.getItems('library', 'owner')).rejects.toThrow('invalid library catalogue')
      expect(global.fetch).toHaveBeenCalledTimes(2)
    }
    for (const invalid of [
      { offset: 0, size: 1, totalSize: 25_001, Metadata: [first] },
      { offset: 0, size: 1, Metadata: [first] },
      { size: 1, totalSize: 2, Metadata: [first] },
      { size: 200, Metadata: Array.from({ length: 200 }, (_, ratingKey) => ({ ratingKey, type: 'movie' })) },
      { size: 1 },
    ]) {
      global.fetch = vi.fn().mockResolvedValueOnce(reply(invalid))
      await expect(plex.getItems('library', 'owner')).rejects.toThrow('invalid library catalogue')
      expect(global.fetch).toHaveBeenCalledTimes(1)
    }
    for (const empty of [{ size: 0 }, { offset: 0, size: 0, totalSize: 0 }]) {
      global.fetch = vi.fn().mockResolvedValueOnce(reply(empty))
      await expect(plex.getItems('library', 'owner')).resolves.toEqual([])
    }
    let owned = true
    global.fetch = vi.fn().mockImplementation(async () => { owned = false; return start })
    await expect(plex.getItems('library', 'owner', () => owned)).rejects.toThrow('source changed')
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

describe('Fresh media-server connection receipts', () => {
  const reply = (json: unknown, ok = true, status = ok ? 200 : 401) => ({ ok, status, json: async () => json }) as Response
  beforeEach(() => { vi.restoreAllMocks(); localStorage.clear() })
  it('reports public discovery without authorizing a save', async () => {
    global.fetch = vi.fn().mockResolvedValueOnce(reply({ ServerName: 'Authored', Version: '1' }))
    const result = await mediaServerManager.testConnection('jellyfin', 'https://authored.invalid')
    expect(result).toMatchObject({ success: true, authenticated: false, userId: undefined, accessToken: undefined })
    expect(global.fetch).toHaveBeenCalledTimes(1)
  })
  it.each(['jellyfin', 'emby'] as const)('binds %s credential receipt to authenticated library access', async (kind) => {
    const spy = vi.fn().mockResolvedValueOnce(reply({ ServerName: 'Authored', Version: '1' }))
      .mockResolvedValueOnce(reply({ User: { Id: 'authored-user' }, AccessToken: 'authored-token' }))
      .mockResolvedValueOnce(reply({ Items: [] }))
    global.fetch = spy
    const result = await mediaServerManager.testConnection(kind, 'https://authored.invalid', undefined, 'authored-user', 'fake-password')
    expect(result).toMatchObject({ success: true, authenticated: true, userId: 'authored-user', accessToken: 'authored-token' })
    expect(spy.mock.calls[2]?.[0]).toBe('https://authored.invalid/Users/authored-user/Views')
    expect(spy.mock.calls[2]?.[1]).toMatchObject({ redirect: 'error', credentials: 'omit' })
  })
  it('rejects a successful sign-in whose catalogue rejects credentials', async () => {
    global.fetch = vi.fn().mockResolvedValueOnce(reply({ ServerName: 'Authored' }))
      .mockResolvedValueOnce(reply({ User: { Id: 'authored-user' }, AccessToken: 'authored-token' }))
      .mockResolvedValueOnce(reply({}, false))
    const result = await mediaServerManager.testConnection('jellyfin', 'https://authored.invalid', undefined, 'authored-user', 'fake-password')
    expect(result).toMatchObject({ success: false, authenticated: false })
    expect(result.accessToken).toBeUndefined()
  })
  it('verifies token-only current user before library access', async () => {
    const spy = vi.fn().mockResolvedValueOnce(reply({ ServerName: 'Authored' }))
      .mockResolvedValueOnce(reply({ Id: 'verified-user' })).mockResolvedValueOnce(reply({ Items: [] }))
    global.fetch = spy
    expect(await mediaServerManager.testConnection('jellyfin', 'https://authored.invalid', 'authored-token'))
      .toMatchObject({ authenticated: true, userId: 'verified-user', accessToken: 'authored-token' })
    expect(spy.mock.calls[1]?.[0]).toBe('https://authored.invalid/Users/Me')
  })
  it('does not allow mixed credential modes or unverified placeholders', async () => {
    const spy = vi.fn(); global.fetch = spy
    expect(await mediaServerManager.testConnection('emby', 'https://authored.invalid', 'authored-token', 'authored-user', 'fake-password'))
      .toMatchObject({ success: false, authenticated: false })
    expect(await mediaServerManager.testConnection('emby', 'https://authored.invalid', '[PROTECTED]'))
      .toMatchObject({ success: false, authenticated: false })
    expect(spy).not.toHaveBeenCalled()
  })
  it('rejects Plex public identity followed by unrecognized catalogue', async () => {
    global.fetch = vi.fn().mockResolvedValueOnce(reply({ MediaContainer: { machineIdentifier: 'server' } }))
      .mockResolvedValueOnce(reply({ MediaContainer: { friendlyName: 'Authored' } }))
      .mockResolvedValueOnce(reply({ unrelated: true }))
    expect(await mediaServerManager.testConnection('plex', 'https://authored.invalid', 'authored-token'))
      .toMatchObject({ success: false, authenticated: false })
  })
})

describe('New media-server credential transactions', () => {
  const guarded: MediaServerConfig = {id:'guarded',serverType:'jellyfin',name:'Restored',url:'https://authored.invalid',authToken:'',requiresReauthentication:true}
  const peer: MediaServerConfig = {id:'peer',serverType:'jellyfin',name:'Peer',url:'https://peer.invalid',authToken:'',userId:'peer-user'}
  const input = {serverType:'jellyfin' as const,name:'Fresh',url:guarded.url,authToken:'fresh-authored-token',userId:'fresh-user'}
  beforeEach(() => {vi.restoreAllMocks();localStorage.clear();localStorage.setItem(MEDIA_SERVERS_STORAGE_KEY,JSON.stringify([guarded,peer]))})
  it('browser session-only new connection retains the guard and avoids cache/access collisions', async () => {
    const native = await import('../native')
    vi.spyOn(native,'inNativeShell').mockReturnValue(false)
    const vault = vi.spyOn(native,'saveMediaServerTokensVault')
    const manager = new MediaServerManager()
    const collision='00000000-0000-4000-8000-000000000001', fresh='00000000-0000-4000-8000-000000000002'
    const random=vi.spyOn(crypto,'randomUUID').mockReturnValueOnce(collision).mockReturnValueOnce(fresh)
    localStorage.setItem('kinora.media_server_catalogue_access.v1.srv-jellyfin-'+collision,'401')
    const receipt=await manager.saveNewServer(input,guarded)
    expect(receipt).toEqual({id:'srv-jellyfin-'+fresh,credentialPersistence:'session-only',retiredRestoredAddress:false})
    expect(random).toHaveBeenCalledTimes(2)
    expect(manager.loadServers()).toEqual([guarded,peer,expect.objectContaining({id:receipt.id,userId:'fresh-user',authToken:''})])
    expect(vault).not.toHaveBeenCalled()
    expect(manager.credentialsAreSessionOnly()).toBe(true)
    const cold = new MediaServerManager(); await cold.hydrateCredentials()
    expect(cold.loadServers().find(row=>row.id===receipt.id)).toMatchObject({requiresReauthentication:true,sessionOnlyConnection:true,authToken:''})
  })
  it('native receipt model securely retires only the guarded address using a fresh ID', async () => {
    const native=await import('../native');vi.spyOn(native,'inNativeShell').mockReturnValue(true)
    let persisted: Record<string,string>={guarded:'orphan-authored',peer:'peer-authored'}
    vi.spyOn(native,'loadMediaServerTokensVault').mockImplementation(async()=>({...persisted}))
    const write=vi.spyOn(native,'saveMediaServerTokensVault').mockImplementation(async map=>{persisted={...map};return true})
    const manager=new MediaServerManager()
    const receipt=await manager.saveNewServer(input,guarded)
    expect(receipt.credentialPersistence).toBe('secure');expect(receipt.retiredRestoredAddress).toBe(true)
    expect(manager.loadServers()).toEqual([expect.objectContaining({id:receipt.id,userId:'fresh-user',authToken:''}),peer])
    expect(receipt.id).not.toBe(guarded.id)
    expect(persisted).toEqual({guarded:'orphan-authored',peer:'peer-authored',[receipt.id]:'fresh-authored-token'})
    expect(write).toHaveBeenCalledTimes(1)
  })
  it('rolls back exact native vault on configuration refusal without retiring guarded address', async () => {
    const native=await import('../native');vi.spyOn(native,'inNativeShell').mockReturnValue(true)
    const original={guarded:'orphan-authored',peer:'peer-authored'}
    let persisted: Record<string,string>={...original}
    vi.spyOn(native,'loadMediaServerTokensVault').mockImplementation(async()=>({...persisted}))
    const write=vi.spyOn(native,'saveMediaServerTokensVault').mockImplementation(async map=>{persisted={...map};return true})
    const manager=new MediaServerManager();await manager.hydrateCredentials()
    const storage=globalThis.localStorage, before=storage.getItem(MEDIA_SERVERS_STORAGE_KEY)
    vi.stubGlobal('localStorage',{getItem:storage.getItem.bind(storage),setItem:(key:string,value:string)=>{if(key===MEDIA_SERVERS_STORAGE_KEY)throw Error('quota');storage.setItem(key,value)}})
    try{
      await expect(manager.saveNewServer(input,guarded)).rejects.toThrow('Could not save media server configuration')
      expect(storage.getItem(MEDIA_SERVERS_STORAGE_KEY)).toBe(before)
      expect(persisted).toEqual(original)
      expect(write).toHaveBeenCalledTimes(2)
      expect(write.mock.calls[1]?.[0]).toEqual(original)
    } finally {vi.unstubAllGlobals()}
  })
  it('does not connect if native vault refuses or rollback cannot be verified', async () => {
    const native=await import('../native');vi.spyOn(native,'inNativeShell').mockReturnValue(true)
    vi.spyOn(native,'loadMediaServerTokensVault').mockResolvedValue({guarded:'orphan-authored'})
    const write=vi.spyOn(native,'saveMediaServerTokensVault').mockResolvedValue(false)
    const manager=new MediaServerManager()
    const before=localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)
    await expect(manager.saveNewServer(input,guarded)).rejects.toThrow('credential rollback could not be verified')
    expect(localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)).toBe(before)
    expect(write).toHaveBeenCalledTimes(2)
  })
})

describe('Server season response identity (#097)', () => {
  for (const [name, create, envelope, row] of [
    ['Jellyfin', () => new JellyfinAdapter({url:'http://127.0.0.1',authToken:'fixture',userId:'fixture'}), (items: unknown[]) => ({Items:items}), {Id:'owned'}],
    ['Emby', () => new EmbyAdapter({url:'http://127.0.0.1',authToken:'fixture',userId:'fixture'}), (items: unknown[]) => ({Items:items}), {Id:'owned'}],
    ['Plex', () => new PlexAdapter({url:'http://127.0.0.1',authToken:'fixture'}), (items: unknown[]) => ({MediaContainer:{Metadata:items}}), {ratingKey:'owned'}],
  ] as const) {
    it(`${name} distinguishes confirmed empty and rejects malformed or ambiguous identity`, async () => {
      vi.restoreAllMocks()
      const native = await import('../native')
      vi.spyOn(native, 'inNativeShell').mockReturnValue(false)
      const fetchMock = vi.fn<typeof fetch>()
      vi.stubGlobal('fetch', fetchMock)
      const adapter = create()
      const reply = (value: unknown) => fetchMock.mockResolvedValueOnce({ok:true,json:async()=>value} as Response)
      try {
        for (const bad of [{}, envelope([null]), envelope([{}]), envelope([row,row])]) {
          reply(bad)
          await expect(adapter.getEpisodes('show','season')).rejects.toThrow(/Invalid episode|Duplicate episode/)
        }
        reply(envelope([]))
        await expect(adapter.getEpisodes('show','season')).resolves.toEqual([])
        reply(envelope([row]))
        await expect(adapter.getEpisodes('show','season')).resolves.toMatchObject([{id:'owned'}])
        if(name==='Plex') {
          reply({MediaContainer:{size:0}})
          await expect(adapter.getEpisodes('show','season')).resolves.toEqual([])
        }
        expect(fetchMock).toHaveBeenCalledTimes(name === 'Plex' ? 7 : 6)
      } finally {
        vi.unstubAllGlobals()
        vi.restoreAllMocks()
      }
    })
  }
})

describe('exact per-source catalogue operation generations through native IPC boundary', () => {
  it.each(['token', 'address-aba', 'remove-readd', 'disable-reenable', 'overlap', 'clear', 'cosmetic'] as const)(
    'does not publish a superseded native page or access status: %s', async phase => {
      localStorage.clear()
      vi.restoreAllMocks()
      const native = await import('../native')
      const manager = new MediaServerManager()
      const movies = { id: 'generation-video', name: 'Video', kind: 'movies' as const, enabled: true }
      const owner: MediaServerConfig = {id:'generation-owner', name:'Owner', serverType:'jellyfin',url:'https://owner.example.test',authToken:'authored-token-a',userId:'authored-user',libraries:[movies]}
      const sibling: MediaServerConfig = {...owner,id:'generation-sibling',url:'https://sibling.example.test',authToken:'authored-peer'}
      let vault: Record<string,string> = {}
      vi.spyOn(native,'inNativeShell').mockReturnValue(true)
      vi.spyOn(native,'loadMediaServerTokensVault').mockImplementation(async () => ({...vault}))
      vi.spyOn(native,'saveMediaServerTokensVault').mockImplementation(async tokens => { vault = {...tokens}; return true })
      const row = (Id:string, Name:string, TotalRecordCount=1, StartIndex=0) => ({
        ok:true,status:200,body:JSON.stringify({Items:[{Id,Name,Type:'Movie'}],StartIndex,TotalRecordCount}),
      })
      let arrived!:()=>void
      let release!: (response:ReturnType<typeof row>)=>void
      const held = new Promise<ReturnType<typeof row>>(resolve=>{release=resolve})
      const firstEntered = new Promise<void>(resolve=>{arrived=resolve})
      let count=0
      const request=vi.spyOn(native,'mediaServerRequest').mockImplementation(async (raw,method,headers)=>{
        const url=new URL(raw)
        expect(method).toBe('GET')
        expect(url.hostname).toBe('owner.example.test')
        expect(headers['X-MediaBrowser-Token']).toBe('authored-token-a')
        count++
        if(count===1){arrived();return held}
        if(url.searchParams.get('StartIndex')==='1')return row('late-tail','Stale continuation',2,1)
        return row('newest','Checked newer catalogue')
      })
      const browserFetch=vi.fn();vi.stubGlobal('fetch',browserFetch)
      try {
        await manager.saveServer(owner)
        await manager.saveServer(sibling)
        const before = { [owner.id]: [{id:'retained',serverId:owner.id,serverType:'jellyfin',libraryId:movies.id,kind:'movie',title:'Retained',streamUrl:''}],
          [sibling.id]: [{id:'same-raw',serverId:sibling.id,serverType:'jellyfin',libraryId:movies.id,kind:'movie',title:'Sibling',streamUrl:''}] }
        localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY,JSON.stringify(before))
        const pending=manager.syncServer(owner.id)
        await firstEntered
        if(phase==='token') await manager.saveServer({...owner,authToken:'authored-token-b'})
        if(phase==='address-aba'){
          await manager.saveServer({...owner,url:'https://changed.example.test'})
          await manager.saveServer(owner)
        }
        if(phase==='remove-readd'){
          await manager.removeServer(owner.id)
          await manager.saveServer(owner)
        }
        if(phase==='disable-reenable'){
          await manager.updateServerSettings(owner.id,{libraries:[{...movies,enabled:false}]})
          await manager.updateServerSettings(owner.id,{libraries:[movies]})
        }
        if(phase==='overlap'){
          await expect(manager.syncServer(owner.id)).resolves.toMatchObject({status:'synced',items:[{id:'newest'}]})
        }
        if(phase==='clear'){
          await manager.removeServer(owner.id)
        }
        if(phase==='cosmetic'){
          await manager.updateServerSettings(owner.id,{transcodeQuality:'720p'})
        }
        const admitted = localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)
        const saved = localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)
        release(row('late-first','Old held page',2,0))
        if(phase==='cosmetic'){
          await expect(pending).resolves.toMatchObject({status:'synced',items:[{id:'late-first'},{id:'late-tail'}]})
          expect(request).toHaveBeenCalledTimes(2)
          expect(manager.loadServers().find(x=>x.id===owner.id)?.transcodeQuality).toBe('720p')
        } else {
          await expect(pending).resolves.toMatchObject({status:'skipped',reason:'source-changed'})
          expect(request).toHaveBeenCalledTimes(phase==='overlap'?2:1)
          expect(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBe(admitted)
          expect(localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)).toBe(saved)
        }
        expect(JSON.parse(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)??'{}')[sibling.id]).toEqual(before[sibling.id])
        expect(vault[sibling.id]).toBe('authored-peer')
        expect(browserFetch).not.toHaveBeenCalled()
      } finally {
        release(row('late-first','Old held page',2,0))
        vi.unstubAllGlobals()
        vi.restoreAllMocks()
      }
    })
})

describe('durable media catalogue owner fence against same-ID credential/address changes',()=>{
  const owner:MediaServerConfig={id:'fence-owner',name:'Owned',serverType:'jellyfin',url:'https://owner.example.test',authToken:'authored-token-a',userId:'fixture-user'}
  const peer:MediaServerConfig={...owner,id:'fence-peer',url:'https://peer.example.test',authToken:'peer-only'}
  const fenceKey='kinora.media_server_catalogue_fence.v1.'+owner.id
  const oldRows={
    [owner.id]:[{id:'old-one',libraryId:'one',serverId:owner.id,serverType:'jellyfin',title:'Old owner',kind:'movie',streamUrl:''},
      {id:'old-two',libraryId:'two',serverId:owner.id,serverType:'jellyfin',title:'Old owner partial',kind:'movie',streamUrl:''}],
    [peer.id]:[{id:'peer-one',libraryId:'one',serverId:peer.id,serverType:'jellyfin',title:'Independent peer',kind:'movie',streamUrl:''}],
  }
  const oldRaw=JSON.stringify(oldRows)
  const response=(body:unknown,status=200)=>({ok:status===200,status,body:JSON.stringify(body)})
  async function setup(){
    const native=await import('../native')
    vi.restoreAllMocks();localStorage.clear()
    let persisted:Record<string,string>={}
    vi.spyOn(native,'inNativeShell').mockReturnValue(true)
    vi.spyOn(native,'loadMediaServerTokensVault').mockImplementation(async()=>({...persisted}))
    const save=vi.spyOn(native,'saveMediaServerTokensVault').mockImplementation(async tokens=>{persisted={...tokens};return true})
    const manager=new MediaServerManager()
    await manager.saveServer(owner);await manager.saveServer(peer)
    localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY,oldRaw)
    expect(manager.getCachedItems(owner.id).map(x=>x.id)).toEqual(['old-one','old-two'])
    return {native,manager,save,vault:()=>persisted}
  }
  it.each(['token','address-aba'] as const)('quarantines old rows on %s, including cold read and failed sibling-library continuation',async phase=>{
    const {native,manager,vault}=await setup()
    if(phase==='token')await manager.saveServer({...owner,authToken:'authored-token-b'})
    else{
      await manager.saveServer({...owner,url:'https://changed.example.test'})
      await manager.saveServer(owner)
    }
    expect(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBe(oldRaw)
    const saved=manager.loadServers().find(s=>s.id===owner.id)!
    expect(saved.catalogueGeneration).toMatch(/^[0-9a-f-]{36}$/)
    expect(saved.lastConnected).toBeUndefined()
    expect(JSON.parse(localStorage.getItem(fenceKey)!)).toEqual({generation:saved.catalogueGeneration,cache:null})
    expect(localStorage.getItem(fenceKey)).not.toContain('token')
    expect(manager.getCachedItems(owner.id)).toEqual([])
    const cold=new MediaServerManager();await cold.hydrateCredentials()
    expect(cold.getCachedItems(owner.id)).toEqual([])
    expect(cold.getCachedItems(peer.id).map(x=>x.id)).toEqual(['peer-one'])
    const rpc=vi.spyOn(native,'mediaServerRequest').mockImplementation(async(raw,_method,headers)=>{
      expect(headers['X-MediaBrowser-Token']).toBe(vault()[owner.id])
      const u=new URL(raw)
      if(u.pathname.endsWith('/Views'))return response({Items:[{Id:'one',Name:'One',CollectionType:'movies'},{Id:'two',Name:'Two',CollectionType:'movies'}]})
      return u.searchParams.get('ParentId')==='one'?response({Items:[{Id:'current-one',Name:'New owner',Type:'Movie'}],TotalRecordCount:1,StartIndex:0}):response({},503)
    })
    await expect(cold.startPlaybackSession(owner.id,'old-one')).rejects.toThrow('catalogue has not been verified')
    expect(rpc).not.toHaveBeenCalled()
    await expect(cold.syncServer(owner.id)).rejects.toThrow('Could not sync 1 of 2 media libraries')
    expect(cold.getCachedItems(owner.id).map(x=>x.id)).toEqual(['current-one'])
    expect(JSON.parse(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)!)[peer.id]).toEqual(oldRows[peer.id])
    const reopened=new MediaServerManager();await reopened.hydrateCredentials()
    expect(reopened.getCachedItems(owner.id).map(x=>x.id)).toEqual(['current-one'])
    expect(JSON.parse(localStorage.getItem(fenceKey)!)).toEqual({generation:saved.catalogueGeneration,cache:saved.catalogueGeneration})
  })
  it.each(['vault','configuration'] as const)('failed %s rotation cannot attach older cache to later credentials even cold',async phase=>{
    const {native,manager,save}=await setup()
    const storage=localStorage
    if(phase==='vault')save.mockResolvedValueOnce(false)
    else vi.stubGlobal('localStorage',{...storage,getItem:storage.getItem.bind(storage),setItem:(k:string,v:string)=>{
      if(k===MEDIA_SERVERS_STORAGE_KEY)throw new Error('fixture config refusal')
      storage.setItem(k,v)
    }})
    try{
      await expect(manager.saveServer({...owner,authToken:'authored-token-b'})).rejects.toThrow()
      expect(storage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBe(oldRaw)
      expect(manager.loadServers().find(x=>x.id===owner.id)).toMatchObject({requiresReauthentication:true})
      expect(manager.getCachedItems(owner.id)).toEqual([])
    }finally{vi.unstubAllGlobals()}
    const cold=new MediaServerManager();await cold.hydrateCredentials()
    expect(cold.getCachedItems(owner.id)).toEqual([])
    expect(cold.getCachedItems(peer.id).map(x=>x.id)).toEqual(['peer-one'])
    const rpc=vi.spyOn(native,'mediaServerRequest')
    await expect(cold.syncServer(owner.id)).rejects.toThrow('fresh sign-in')
    expect(rpc).not.toHaveBeenCalled()
  })
  it.each([false,true])('uncertain cache-admission receipt never restores old bytes under new generation (reclose refused=%s)',async refuseReclose=>{
    const {native,manager}=await setup()
    await manager.saveServer({...owner,authToken:'authored-token-b'})
    vi.spyOn(native,'mediaServerRequest').mockImplementation(async(raw)=>{
      if(new URL(raw).pathname.endsWith('/Views'))return response({Items:[{Id:'one',Name:'One',CollectionType:'movies'}]})
      return response({Items:[{Id:'current-one',Name:'New owner',Type:'Movie'}],TotalRecordCount:1,StartIndex:0})
    })
    const storage=localStorage;let failedReadback=false
    vi.stubGlobal('localStorage',{...storage,getItem:(key:string)=>{
      const raw=storage.getItem(key)
      if(key===fenceKey&&!failedReadback&&raw&&JSON.parse(raw).cache!==null){
        failedReadback=true;throw new Error('fixture lost readback')
      }
      return raw
    },setItem:(key:string,value:string)=>{
      if(refuseReclose&&failedReadback&&key===fenceKey&&JSON.parse(value).cache===null)throw new Error('fixture reclose refusal')
      storage.setItem(key,value)
    }})
    try{
      await expect(manager.syncServer(owner.id)).rejects.toThrow('storage receipt was not confirmed')
      expect(failedReadback).toBe(true)
      const present=manager.getCachedItems(owner.id).map(x=>x.id)
      expect(present).toEqual(refuseReclose?['current-one']:[])
      if(!refuseReclose)expect(storage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBe(oldRaw)
      expect(JSON.parse(storage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)!)[peer.id]).toEqual(oldRows[peer.id])
    }finally{vi.unstubAllGlobals()}
    const cold=new MediaServerManager();await cold.hydrateCredentials()
    expect(cold.getCachedItems(owner.id).map(x=>x.id)).toEqual(refuseReclose?['current-one']:[])
  })
})
