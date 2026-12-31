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
import { qualifiedMediaServerUrl, qualifiedPlexMediaUrl, readSourceClassification, ticksServerArtworkUrl, type MediaServerConfig } from './types'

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
      .mockResolvedValueOnce(response([{ Id: 'season-1', SeriesId:'series-1', Name: 'Season', IndexNumber: 1, ImageTags: { Primary: 'season-poster' } }]))
      .mockResolvedValueOnce(response([{ Id: 'episode-1', SeriesId:'series-1', SeasonId:'season-1', Name: 'Episode', IndexNumber: 1, ParentIndexNumber: 1, ImageTags: {} }]))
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
            { Id: 'season-1', SeriesId:'series-1', Name: 'Season 1', IndexNumber: 1, Overview: 'First season' },
          ],
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          Items: [
            {
              Id: 'ep-1', SeriesId:'series-1', SeasonId:'season-1',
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

  it('keeps opaque Plex item identity and token as single encoded query parameters',async()=>{
    const fetcher=vi.fn().mockResolvedValue({ok:true} as Response)
    global.fetch=fetcher
    const plex=new PlexAdapter({url:'https://plex.fixture.test',authToken:'one+two&three'})
    const id='catalogue/item&state=stopped#x'
    const update={itemId:id,positionMs:50,durationMs:100,isPaused:false}
    await plex.reportProgress(update)
    await plex.reportProgress({...update,isCompleted:true})
    const urls=fetcher.mock.calls.map(([url])=>new URL(String(url)))
    expect(urls[0]?.searchParams.get('ratingKey')).toBe(id)
    expect(urls[0]?.searchParams.get('key')).toBe('/library/metadata/'+id)
    expect(urls[0]?.searchParams.getAll('state')).toEqual(['playing'])
    expect(urls[0]?.searchParams.get('X-Plex-Token')).toBe('one+two&three')
    expect(urls[1]?.searchParams.get('key')).toBe(id)
    expect(urls[1]?.searchParams.get('X-Plex-Token')).toBe('one+two&three')
  })

  it.each([' \t','client A','client\r\nother','client-ā'])('refuses ambiguous or invalid explicit Plex client identifiers (%s)',(clientIdentifier)=>{
    expect(()=>new PlexAdapter({url:'https://plex.fixture.test',clientIdentifier})).toThrow('Invalid Plex client identifier')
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

  it('distinguishes one unreadable owner cache from a valid empty cache and recovers after readable storage returns', async () => {
    const manager = new MediaServerManager()
    const owner = { ...testConfig, id: 'cache-owner' }
    const peer = { ...testConfig, id: 'cache-peer', url: 'http://192.168.1.101:8096' }
    await manager.saveServer(owner)
    await manager.saveServer(peer)
    const peerItem = {
      id: 'peer-item', libraryId: 'films', serverId: peer.id, serverType: peer.serverType,
      kind: 'movie', title: 'Peer fixture', streamUrl: '',
    }

    const malformed = JSON.stringify({ [owner.id]: [null], [peer.id]: [peerItem] })
    localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY, malformed)
    expect(manager.getCachedItems().map(item => item.id)).toEqual(['peer-item'])
    expect(manager.getCatalogueCacheReadIssue(owner.id)).toContain('Cached catalogue unavailable')
    expect(manager.getCatalogueCacheReadIssue(peer.id)).toBeNull()
    expect(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBe(malformed)

    const validEmpty = JSON.stringify({ [owner.id]: [], [peer.id]: [peerItem] })
    localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY, validEmpty)
    expect(manager.getCachedItems(owner.id)).toEqual([])
    expect(manager.getCatalogueCacheReadIssue(owner.id)).toBeNull()
    expect(manager.getCachedItems().map(item => item.id)).toEqual(['peer-item'])
  })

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
        kind: 'movie', title: 'Film', streamUrl: testConfig.url + '/movie?api_key=test-token',
        posterUrl: testConfig.url + '/poster?api_key=test-token',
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
      .mockRejectedValueOnce(new Error('untrusted https://fixture.invalid?token=synthetic-secret'))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ Items: [{ Id: 'new-b', Name: 'Updated B', Type: 'Movie' }] }),
      } as Response)

    const failure = await mediaServerManager.syncServer(testConfig.id).catch(error => error)
    expect(failure).toMatchObject({name:'MediaServerPartialSyncError',failedLibraryCount:1,totalLibraryCount:2,recovery:'retry'})
    expect(failure.message).toContain('Could not sync 1 of 2 media libraries')
    expect(failure.message).not.toMatch(/fixture\.invalid|synthetic-secret/)
    expect(mediaServerManager.getCachedItems(testConfig.id).map((item) => item.id)).toEqual(['new-b', 'old-a'])
  })

  it.each([401,403])('reports bounded partial library recovery for HTTP %s without recording full success', async status=>{
    const owner={...testConfig,authToken:'',lastConnected:'2026-01-01T00:00:00.000Z',libraries:[
      {id:'lib-a',name:'A',kind:'movies' as const},{id:'lib-b',name:'B',kind:'movies' as const}]}
    const manager=new MediaServerManager();await manager.saveServer(owner)
    localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY,JSON.stringify({[owner.id]:[{id:'prior',libraryId:'lib-a',serverId:owner.id,serverType:owner.serverType,kind:'movie',title:'Prior',streamUrl:''}]}))
    global.fetch=vi.fn().mockResolvedValueOnce({ok:false,status,json:async()=>({error:'authored token must not be shown'})} as Response)
      .mockResolvedValueOnce({ok:true,json:async()=>({Items:[{Id:'new-b',Name:'Updated',Type:'Movie'}]})} as Response)
    const failure=await manager.syncServer(owner.id).catch(error=>error)
    expect(failure).toMatchObject({name:'MediaServerPartialSyncError',failedLibraryCount:1,totalLibraryCount:2,recovery:status===401?'signin':'permissions'})
    expect(failure.message).toContain(status===401?'Sign in again':'Check permissions')
    expect(failure.message).not.toContain('authored token')
    expect(manager.getCachedItems(owner.id).map(item=>item.id)).toEqual(['new-b','prior'])
    expect(manager.loadServers()[0]?.lastConnected).toEqual(owner.lastConnected)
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

  it('does not admit a successor source under an earlier sync intent during credential hydration', async () => {
    const manager=new MediaServerManager()
    const owner={...testConfig,authToken:'',libraries:[{id:'films',name:'Fixture films',kind:'movies' as const}]}
    await manager.saveServer(owner)
    const original=localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)
    global.fetch=vi.fn().mockResolvedValueOnce({ok:true,json:async()=>({Items:[{Id:'successor',Name:'Wrong owner',Type:'Movie'}]})} as Response)
    const pending=manager.syncServer(owner.id)
    const rows=JSON.parse(localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)!)
    rows[0].url='https://successor.fixture.test'
    localStorage.setItem(MEDIA_SERVERS_STORAGE_KEY,JSON.stringify(rows))
    await expect(pending).resolves.toMatchObject({status:'skipped',reason:'source-changed'})
    expect(global.fetch).not.toHaveBeenCalled()
    expect(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBe(original)
  })

  it('does not start a successor playback source substituted during credential admission', async()=>{
    const manager=new MediaServerManager(), owner={...testConfig,authToken:'',libraries:[{id:'films',name:'Films',kind:'movies' as const}]}
    await manager.saveServer(owner)
    global.fetch=vi.fn().mockResolvedValue({ok:true,json:async()=>({PlaySessionId:'wrong',MediaSources:[{Id:'wrong',SupportsDirectPlay:true}]})} as Response)
    const pending=manager.startPlaybackSession(owner.id,'item-fixture')
    const rows=JSON.parse(localStorage.getItem(MEDIA_SERVERS_STORAGE_KEY)!)
    rows[0].url='https://successor.fixture.test'
    localStorage.setItem(MEDIA_SERVERS_STORAGE_KEY,JSON.stringify(rows))
    await expect(pending).rejects.toThrow(/source changed/i)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('retires a late playback response and cleans only its exact original provider session', async()=>{
    const manager=new MediaServerManager(), owner={...testConfig,url:'https://original.fixture.test',authToken:'',libraries:[{id:'films',name:'Films',kind:'movies' as const}]}
    await manager.saveServer(owner)
    let release!: (value:Response)=>void
    const pendingResponse=new Promise<Response>(resolve=>{release=resolve})
    const fetcher=vi.fn().mockReturnValueOnce(pendingResponse).mockResolvedValue({ok:true} as Response)
    global.fetch=fetcher
    const pending=manager.startPlaybackSession(owner.id,'item-fixture')
    await vi.waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(1))
    await manager.saveServer({...owner,url:'https://successor.fixture.test'})
    release({ok:true,json:async()=>({PlaySessionId:'old',MediaSources:[{Id:'old-source',SupportsDirectPlay:true}]})} as Response)
    await expect(pending).rejects.toThrow(/source changed/i)
    const urls=fetcher.mock.calls.map(([url])=>String(url))
    expect(urls.every(url=>url.startsWith('https://original.fixture.test/'))).toBe(true)
    expect(urls.some(url=>url.includes('/Sessions/Playing/Stopped'))).toBe(false)
    expect(urls.some(url=>url.endsWith('/Sessions/Playing'))).toBe(false)
  })

  it('binds a paired edition to the concrete provider selection, session and catalogue owner', async()=>{
    const manager = new MediaServerManager()
    const owner = {...testConfig,url:'https://paired.fixture.test',authToken:'',libraries:[{id:'films',name:'Films',kind:'movies' as const}]}
    await manager.saveServer(owner)
    global.fetch = vi.fn(async (url) => String(url).includes('PlaybackInfo')
      ? {ok:true,json:async()=>({PlaySessionId:'one-session',MediaSources:[{Id:'source-a',SupportsDirectPlay:true,
        MediaStreams:[{Type:'Video',Index:0,Width:1920,Height:1080,Codec:'h264'}]}]})} as Response
      : {ok:true} as Response)
    const session = await manager.startPlaybackSession(owner.id,'item-fixture')
    const first = manager.pairedEdition(session.sourceEvidence)
    expect(first?.identity).toContain('source-a')
    expect(first?.identity).not.toContain('one-session')
    expect(manager.pairedEdition({...session.sourceEvidence!})).toBeNull()
    await manager.stopPlaybackSession(session,null)
    expect(first?.current()).toBe(false)
    const secondOwner = {...owner,id:'second',url:owner.url+'/'}
    await manager.saveServer(secondOwner)
    const next = await manager.startPlaybackSession(secondOwner.id,'item-fixture')
    const second = manager.pairedEdition(next.sourceEvidence)
    expect(second?.identity).toBe(first?.identity)
    await manager.saveServer({...secondOwner,url:'https://next.fixture.test'})
    expect(second?.current()).toBe(false)
    expect(manager.pairedEdition(next.sourceEvidence)).toBeNull()
    await manager.stopPlaybackSession(next,null)
    for (const [slot,url] of ['http://127.0.0.2:8096','http://[::1]:8096','http://localhost:8096'].entries()) {
      const id = 'local-' + slot
      await manager.saveServer({...owner,id,url})
      const local = await manager.startPlaybackSession(id,'item-fixture')
      expect(local.sourceEvidence?.mediaSourceId).toBe('source-a')
      expect(manager.pairedEdition(local.sourceEvidence)).toBeNull()
      await manager.stopPlaybackSession(local,null)
    }
  })

  it('stops the original admitted session once and never reuses a successor connection', async()=>{
    const manager=new MediaServerManager(), owner={...testConfig,url:'https://original.fixture.test',authToken:'',libraries:[{id:'films',name:'Films',kind:'movies' as const}]}
    await manager.saveServer(owner)
    const fetcher=vi.fn().mockResolvedValueOnce({ok:true,json:async()=>({PlaySessionId:'owner-session',MediaSources:[{Id:'old-source',SupportsDirectPlay:true}]})} as Response).mockResolvedValue({ok:true} as Response)
    global.fetch=fetcher
    const session=await manager.startPlaybackSession(owner.id,'item-fixture')
    await manager.saveServer({...owner,url:'https://successor.fixture.test'})
    fetcher.mockClear()
    await manager.stopPlaybackSession(session,1200)
    await manager.stopPlaybackSession(session,1200)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(String(fetcher.mock.calls[0]?.[0])).toBe('https://original.fixture.test/Sessions/Playing/Stopped')
    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body)).PlaySessionId).toBe('owner-session')
  })

  it.each(['jellyfin','emby','plex'] as const)('never turns an unknown %s stop into zero, preserves exact transcode cleanup and accepts measured zero',async(serverType)=>{
    const manager=new MediaServerManager(),owner={...testConfig,serverType,url:'https://original.fixture.test',authToken:'',
      libraries:[{id:'films',name:'Films',kind:'movies' as const}]}
    await manager.saveServer(owner)
    const response={ok:true,json:async()=>({PlaySessionId:'owned-session',MediaSources:[{Id:'owned-source',SupportsDirectPlay:false}]})} as Response
    const fetcher=vi.fn().mockResolvedValue(response)
    global.fetch=fetcher
    const unknown=await manager.startPlaybackSession(owner.id,'unknown',{preferHlsTranscode:true})
    fetcher.mockClear()
    await manager.stopPlaybackSession({...unknown},null)
    expect(fetcher).not.toHaveBeenCalled()
    await manager.stopPlaybackSession(unknown)
    const calls=()=>fetcher.mock.calls.map(([url,options])=>({url:new URL(String(url)),method:(options as RequestInit)?.method??'GET',body:(options as RequestInit)?.body}))
    if(serverType==='plex'){
      expect(calls()).toHaveLength(1)
      expect(calls()[0]?.url.pathname).toBe('/video/:/transcode/universal/stop')
      expect(calls()[0]?.url.searchParams.get('session')).toBe(unknown.playSessionId)
      expect(calls()[0]?.method).toBe('DELETE')
      expect(calls().some(call=>call.url.pathname==='/:/timeline')).toBe(false)
    }else{
      expect(calls().map(call=>[call.url.pathname,call.method])).toEqual([['/Sessions/Playing/Stopped','POST'],['/Videos/ActiveEncodings','DELETE']])
      expect(JSON.parse(String(calls()[0]?.body))).toEqual({ItemId:'unknown',MediaSourceId:'owned-source',PlaySessionId:'owned-session',Failed:true})
      expect(calls()[1]?.url.searchParams.get('playSessionId')).toBe(unknown.playSessionId)
    }
    const firstCount=fetcher.mock.calls.length
    await manager.stopPlaybackSession(unknown,0)
    await manager.reportProgress(unknown,{positionMs:0,durationMs:1000,isPaused:false})
    expect(fetcher.mock.calls.length).toBe(firstCount)

    const zero=await manager.startPlaybackSession(owner.id,'measured-zero',{preferHlsTranscode:true})
    fetcher.mockClear()
    await manager.stopPlaybackSession(zero,0)
    expect(calls()).toHaveLength(2)
    if(serverType==='plex'){
      expect(calls().map(call=>call.url.pathname)).toEqual(['/:/timeline','/video/:/transcode/universal/stop'])
      expect(calls()[0]?.url.searchParams.get('state')).toBe('stopped')
      expect(calls()[0]?.url.searchParams.get('ratingKey')).toBe('measured-zero')
      expect(calls()[0]?.url.searchParams.get('time')).toBe('0')
      expect(calls()[1]?.url.searchParams.get('session')).toBe(zero.playSessionId)
    }else{
      expect(JSON.parse(String(calls()[0]?.body))).toEqual({ItemId:'measured-zero',MediaSourceId:'owned-source',PlaySessionId:'owned-session',PositionTicks:0})
      expect(calls()[1]?.url.searchParams.get('playSessionId')).toBe(zero.playSessionId)
    }
  })

  it.each(['jellyfin','emby','plex'] as const)('retires a %s start superseded while its exact original timeline notification is in flight without inventing a stop position',async(serverType)=>{
    const manager=new MediaServerManager(),owner={...testConfig,serverType,url:'https://original.fixture.test',authToken:'',
      libraries:[{id:'films',name:'Films',kind:'movies' as const}]}
    await manager.saveServer(owner)
    const response={ok:true,json:async()=>({PlaySessionId:'late-session',MediaSources:[{Id:'late-source',SupportsDirectPlay:false}]})} as Response
    let release!:(value:Response)=>void
    const held=new Promise<Response>(resolve=>{release=resolve})
    const fetcher=vi.fn().mockImplementation((url:string)=>{
      const u=new URL(url)
      return u.pathname==='/Sessions/Playing'||u.pathname==='/:/timeline'&&u.searchParams.get('state')==='playing' ? held : Promise.resolve(response)
    })
    global.fetch=fetcher
    const pending=manager.startPlaybackSession(owner.id,'late',{preferHlsTranscode:true})
    const rejected=expect(pending).rejects.toThrow(/source changed/i)
    await vi.waitFor(()=>expect(fetcher.mock.calls.some(([url])=>{const u=new URL(String(url));return u.pathname==='/Sessions/Playing'||u.pathname==='/:/timeline'})).toBe(true))
    await manager.saveServer({...owner,url:'https://successor.fixture.test'})
    release(response)
    await rejected
    const calls=fetcher.mock.calls.map(([url,options])=>({url:new URL(String(url)),method:(options as RequestInit)?.method??'GET',body:(options as RequestInit)?.body}))
    expect(calls.every(call=>call.url.origin==='https://original.fixture.test')).toBe(true)
    if(serverType==='plex'){
      expect(calls.map(call=>call.url.pathname)).toEqual(['/:/timeline','/video/:/transcode/universal/stop'])
      expect(calls[0]?.url.searchParams.get('state')).toBe('playing')
      expect(calls[1]?.url.searchParams.get('session')).toMatch(/^kinora-plex-/)
      expect(calls[1]?.method).toBe('DELETE')
    }else{
      expect(calls.slice(-2).map(call=>[call.url.pathname,call.method])).toEqual([['/Sessions/Playing/Stopped','POST'],['/Videos/ActiveEncodings','DELETE']])
      expect(JSON.parse(String(calls.at(-2)?.body))).toEqual({ItemId:'late',MediaSourceId:'late-source',PlaySessionId:'late-session',Failed:true})
      expect(calls.at(-1)?.url.searchParams.get('playSessionId')).toBe('late-session')
    }
  })

  it('does not stop a successor which reused the same provider session identity', async()=>{
    const manager=new MediaServerManager(), owner={...testConfig,url:'https://original.fixture.test',authToken:'',libraries:[{id:'films',name:'Films',kind:'movies' as const}]}
    await manager.saveServer(owner)
    const response={ok:true,json:async()=>({PlaySessionId:'reused',MediaSources:[{Id:'source',SupportsDirectPlay:false}]})} as Response
    const fetcher=vi.fn().mockResolvedValue(response)
    global.fetch=fetcher
    const old=await manager.startPlaybackSession(owner.id,'first',{preferHlsTranscode:true})
    const next=await manager.startPlaybackSession(owner.id,'second',{preferHlsTranscode:true})
    fetcher.mockClear()
    await manager.stopPlaybackSession(old,10)
    expect(fetcher).not.toHaveBeenCalled()
    await manager.stopPlaybackSession(next,20)
    expect(fetcher.mock.calls.map(([url])=>String(url))).toEqual([
      'https://original.fixture.test/Sessions/Playing/Stopped',
      expect.stringContaining('/Videos/ActiveEncodings?'),
    ])
    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body)).ItemId).toBe('second')
  })

  it.each(['jellyfin','emby'] as const)('rejects older %s PlaybackInfo arriving after a newer same-endpoint same-session negotiation', async(serverType)=>{
    const manager=new MediaServerManager(), owner={...testConfig,serverType,url:'https://original.fixture.test',authToken:'',libraries:[{id:'films',name:'Films',kind:'movies' as const}]}
    await manager.saveServer(owner)
    const response={ok:true,json:async()=>({PlaySessionId:'reused',MediaSources:[{Id:'source',SupportsDirectPlay:false}]})} as Response
    let release!: (response:Response)=>void
    const held=new Promise<Response>(resolve=>{release=resolve})
    const fetcher=vi.fn().mockReturnValueOnce(held).mockResolvedValue(response)
    global.fetch=fetcher
    const older=manager.startPlaybackSession(owner.id,'same',{preferHlsTranscode:true,startPositionMs:10})
    const rejected=expect(older).rejects.toThrow(/source changed/i)
    await vi.waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(1))
    const newer=await manager.startPlaybackSession(owner.id,'same',{preferHlsTranscode:true,startPositionMs:20})
    release(response)
    await rejected
    let writes=fetcher.mock.calls.filter(([url])=>String(url).includes('/Sessions/Playing'))
    expect(writes).toHaveLength(1)
    expect(JSON.parse(String(writes[0]?.[1]?.body)).PositionTicks).toBe(200000)
    expect(fetcher.mock.calls.some(([url])=>String(url).includes('/ActiveEncodings'))).toBe(false)
    await manager.stopPlaybackSession(newer,30)
    writes=fetcher.mock.calls.filter(([url])=>String(url).includes('/Sessions/Playing/Stopped'))
    expect(writes).toHaveLength(1)
    expect(JSON.parse(String(writes[0]?.[1]?.body)).PositionTicks).toBe(300000)
    expect(fetcher.mock.calls.filter(([url])=>String(url).includes('/ActiveEncodings'))).toHaveLength(1)
  })

  it('serializes same-provider timeline start after an already-issued stop and transcode cleanup', async()=>{
    const manager=new MediaServerManager(), owner={...testConfig,url:'https://original.fixture.test',authToken:'',libraries:[{id:'films',name:'Films',kind:'movies' as const}]}
    await manager.saveServer(owner)
    const response={ok:true,json:async()=>({PlaySessionId:'reused',MediaSources:[{Id:'source',SupportsDirectPlay:false}]})} as Response
    let release!: (response:Response)=>void
    const held=new Promise<Response>(resolve=>{release=resolve})
    const fetcher=vi.fn().mockImplementation((url:string)=>url.endsWith('/Sessions/Playing/Stopped')?held:Promise.resolve(response))
    global.fetch=fetcher
    const old=await manager.startPlaybackSession(owner.id,'first',{preferHlsTranscode:true})
    fetcher.mockClear()
    const stop=manager.stopPlaybackSession(old,10)
    await vi.waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(1))
    const next=manager.startPlaybackSession(owner.id,'second',{preferHlsTranscode:true})
    await vi.waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(2))
    expect(fetcher.mock.calls.map(([url])=>String(url))).toEqual([expect.stringContaining('/Sessions/Playing/Stopped'),expect.stringContaining('/second/PlaybackInfo')])
    release(response)
    await stop
    await next
    expect(fetcher.mock.calls.map(([url])=>String(url))).toEqual([
      expect.stringContaining('/Sessions/Playing/Stopped'),expect.stringContaining('/second/PlaybackInfo'),
      expect.stringContaining('/Videos/ActiveEncodings?'),expect.stringContaining('/Sessions/Playing'),
    ])
  })

  it.each(['jellyfin','emby'] as const)('sends %s periodic progress only to its exact admitted provider timeline, rejects stale/replaced or forged owners', async(serverType)=>{
    const manager=new MediaServerManager(), owner={...testConfig,serverType,url:'https://original.fixture.test',authToken:'',libraries:[{id:'films',name:'Films',kind:'movies' as const}]}
    await manager.saveServer(owner)
    const response={ok:true,json:async()=>({PlaySessionId:'reused',MediaSources:[{Id:'source',SupportsDirectPlay:true}]})} as Response
    const fetcher=vi.fn().mockResolvedValue(response)
    global.fetch=fetcher
    const first=await manager.startPlaybackSession(owner.id,'same')
    const next=await manager.startPlaybackSession(owner.id,'same')
    fetcher.mockClear()
    const update={positionMs:15000,durationMs:100000,isPaused:false,isCompleted:false}
    await manager.reportProgress(first,update)
    await manager.reportProgress({...next},update)
    expect(fetcher).not.toHaveBeenCalled()
    await manager.reportProgress(next,update)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(String(fetcher.mock.calls[0]?.[0])).toBe('https://original.fixture.test/Sessions/Playing/Progress')
    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toMatchObject({ItemId:'same',MediaSourceId:'source',PlaySessionId:'reused',PositionTicks:150000000})
    await manager.saveServer({...owner,url:'https://successor.fixture.test'})
    fetcher.mockClear()
    await manager.reportProgress(next,{...update,isCompleted:true})
    expect(fetcher).not.toHaveBeenCalled()
  })

  it.each(['client-A',' \tclient-A \t'])('fences Plex shared client timelines across local source IDs and cleans only the retired transcode nonce (%s)', async(aliasClient)=>{
    const manager=new MediaServerManager(), owner={...testConfig,serverType:'plex' as const,url:'https://plex.fixture.test',authToken:'',clientIdentifier:'client-A',libraries:[{id:'films',name:'Films',kind:'movies' as const}]}
    const alias={...owner,id:'plex-alias',clientIdentifier:aliasClient}
    await manager.saveServer(owner)
    await manager.saveServer(alias)
    const fetcher=vi.fn().mockResolvedValue({ok:true} as Response)
    global.fetch=fetcher
    const old=await manager.startPlaybackSession(owner.id,'same',{preferHlsTranscode:true})
    const next=await manager.startPlaybackSession(alias.id,'same',{preferHlsTranscode:true})
    expect(old.playSessionId).not.toBe(next.playSessionId)
    expect(fetcher.mock.calls.map(([,init])=>new Headers((init as RequestInit)?.headers).get('X-Plex-Client-Identifier'))).toEqual(['client-A','client-A'])
    expect(new URL(next.streamUrl).searchParams.get('X-Plex-Client-Identifier')).toBe('client-A')
    fetcher.mockClear()
    const update={positionMs:15000,durationMs:100000,isPaused:false}
    await manager.reportProgress(old,update)
    await manager.reportProgress({...next},update)
    expect(fetcher).not.toHaveBeenCalled()
    await manager.stopPlaybackSession(old,15000)
    const calls=()=>fetcher.mock.calls.map(([url,options])=>({url:new URL(String(url)),method:(options as RequestInit)?.method??'GET'}))
    expect(calls()).toHaveLength(1)
    expect(calls()[0]?.url.pathname).toBe('/video/:/transcode/universal/stop')
    expect(calls()[0]?.url.searchParams.get('session')).toBe(old.playSessionId)
    expect(calls()[0]?.method).toBe('DELETE')
    await manager.reportProgress(next,update)
    await manager.stopPlaybackSession(next,15000)
    expect(calls().map(c=>c.url.pathname)).toEqual(['/video/:/transcode/universal/stop','/:/timeline','/:/timeline','/video/:/transcode/universal/stop'])
    expect(calls()[1]?.url.searchParams.get('ratingKey')).toBe('same')
    expect(calls()[2]?.url.searchParams.get('state')).toBe('stopped')
    expect(calls()[3]?.url.searchParams.get('session')).toBe(next.playSessionId)
  })

  it('does not retire another Plex client on the same endpoint', async()=>{
    const manager=new MediaServerManager(), owner={...testConfig,serverType:'plex' as const,url:'https://plex.fixture.test',authToken:'',clientIdentifier:'client-A',libraries:[{id:'films',name:'Films',kind:'movies' as const}]}
    const alias={...owner,id:'plex-other-client',clientIdentifier:'client-B'}
    await manager.saveServer(owner)
    await manager.saveServer(alias)
    const fetcher=vi.fn().mockResolvedValue({ok:true} as Response)
    global.fetch=fetcher
    const first=await manager.startPlaybackSession(owner.id,'same')
    const second=await manager.startPlaybackSession(alias.id,'same')
    fetcher.mockClear()
    const update={positionMs:15000,durationMs:100000,isPaused:true}
    await manager.reportProgress(first,update)
    await manager.reportProgress(second,update)
    expect(fetcher.mock.calls.map(([,init])=>new Headers((init as RequestInit)?.headers).get('X-Plex-Client-Identifier'))).toEqual(['client-A','client-B'])
    expect(fetcher.mock.calls.map(([url])=>new URL(String(url)).searchParams.get('state'))).toEqual(['paused','paused'])
  })

  it('serializes same-client Plex progress and stop with a newer start',async()=>{
    const manager=new MediaServerManager(), owner={...testConfig,serverType:'plex' as const,url:'https://plex.fixture.test',authToken:'',libraries:[{id:'films',name:'Films',kind:'movies' as const}]}
    await manager.saveServer(owner)
    const response={ok:true} as Response
    const fetcher=vi.fn().mockResolvedValue(response)
    global.fetch=fetcher
    const old=await manager.startPlaybackSession(owner.id,'first',{preferHlsTranscode:true})
    fetcher.mockClear()
    let release!: (response:Response)=>void
    const held=new Promise<Response>(resolve=>{release=resolve})
    fetcher.mockImplementation((url:string)=>new URL(url).searchParams.get('state')==='stopped'?held:Promise.resolve(response))
    const stop=manager.stopPlaybackSession(old,10)
    await vi.waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(1))
    const next=manager.startPlaybackSession(owner.id,'second',{preferHlsTranscode:true})
    try{
      await new Promise(resolve=>setTimeout(resolve,20))
      expect(fetcher).toHaveBeenCalledTimes(1)
    }finally{release(response);await Promise.all([stop,next])}
    expect(fetcher.mock.calls.map(([url])=>new URL(String(url)).pathname)).toEqual(['/:/timeline','/video/:/transcode/universal/stop','/:/timeline'])
    expect(new URL(String(fetcher.mock.calls[2]?.[0])).searchParams.get('ratingKey')).toBe('second')
  })

  it('cannot let a superseded Plex start send a late shared stop against its successor',async()=>{
    const manager=new MediaServerManager(), owner={...testConfig,serverType:'plex' as const,url:'https://plex.fixture.test',authToken:'',libraries:[{id:'films',name:'Films',kind:'movies' as const}]}
    await manager.saveServer(owner)
    const response={ok:true} as Response
    let release!: (response:Response)=>void
    const held=new Promise<Response>(resolve=>{release=resolve})
    const fetcher=vi.fn().mockImplementation((url:string)=>{
      const q=new URL(url).searchParams
      return q.get('ratingKey')==='first' && q.get('state')==='playing'?held:Promise.resolve(response)
    })
    global.fetch=fetcher
    const older=manager.startPlaybackSession(owner.id,'first',{preferHlsTranscode:true})
    const rejected=expect(older).rejects.toThrow('source changed')
    await vi.waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(1))
    const newer=manager.startPlaybackSession(owner.id,'second',{preferHlsTranscode:true})
    try{
      await new Promise(resolve=>setTimeout(resolve,20))
      expect(fetcher).toHaveBeenCalledTimes(1)
    }finally{release(response)}
    await rejected
    const next=await newer
    const calls=()=>fetcher.mock.calls.map(([url])=>new URL(String(url)))
    expect(calls().filter(url=>url.pathname==='/:/timeline').map(url=>[url.searchParams.get('ratingKey'),url.searchParams.get('state')])).toEqual([['first','playing'],['second','playing']])
    const cleanups=calls().filter(url=>url.pathname==='/video/:/transcode/universal/stop')
    expect(cleanups).toHaveLength(1)
    expect(cleanups[0]?.searchParams.get('session')).not.toBe(next.playSessionId)
    await manager.stopPlaybackSession(next,20)
    expect(calls().filter(url=>url.pathname==='/:/timeline').at(-1)?.searchParams.get('ratingKey')).toBe('second')
  })

  it('does not publish Plex progress through a replaced source even when its raw item and client IDs are reused',async()=>{
    const manager=new MediaServerManager(), owner={...testConfig,serverType:'plex' as const,url:'https://plex.fixture.test',authToken:'',clientIdentifier:'client-A',libraries:[{id:'films',name:'Films',kind:'movies' as const}]}
    await manager.saveServer(owner)
    const fetcher=vi.fn().mockResolvedValue({ok:true} as Response)
    global.fetch=fetcher
    const old=await manager.startPlaybackSession(owner.id,'same',{preferHlsTranscode:true})
    await manager.saveServer({...owner,url:'https://successor.fixture.test'})
    fetcher.mockClear()
    await manager.reportProgress(old,{positionMs:96000,durationMs:100000,isPaused:false,isCompleted:true})
    expect(fetcher).not.toHaveBeenCalled()
    await manager.stopPlaybackSession(old,96000)
    expect(fetcher.mock.calls.map(([url])=>new URL(String(url)).origin)).toEqual(['https://plex.fixture.test','https://plex.fixture.test'])
  })

  it('orders accepted final progress before exact timeline stop and rejects a retired progress request', async()=>{
    const manager=new MediaServerManager(), owner={...testConfig,url:'https://original.fixture.test',authToken:'',libraries:[{id:'films',name:'Films',kind:'movies' as const}]}
    await manager.saveServer(owner)
    const response={ok:true,json:async()=>({PlaySessionId:'old',MediaSources:[{Id:'source',SupportsDirectPlay:true}]})} as Response
    const fetcher=vi.fn().mockResolvedValue(response)
    global.fetch=fetcher
    const session=await manager.startPlaybackSession(owner.id,'same')
    fetcher.mockClear()
    const update={positionMs:15000,durationMs:100000,isPaused:true,isCompleted:false}
    const progress=manager.reportProgress(session,update)
    const stop=manager.stopPlaybackSession(session,15000)
    await Promise.all([progress,stop])
    expect(fetcher.mock.calls.map(([url])=>String(url))).toEqual([
      'https://original.fixture.test/Sessions/Playing/Progress','https://original.fixture.test/Sessions/Playing/Stopped'])
    await manager.reportProgress(session,update)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('does not fabricate a provider timeline for a response without a real session ID', async()=>{
    const manager=new MediaServerManager(), owner={...testConfig,url:'https://original.fixture.test',authToken:'',libraries:[{id:'films',name:'Films',kind:'movies' as const}]}
    await manager.saveServer(owner)
    const fetcher=vi.fn().mockResolvedValue({ok:true,json:async()=>({MediaSources:[{Id:'source',SupportsDirectPlay:true}]})} as Response)
    global.fetch=fetcher
    const result=await manager.startPlaybackSession(owner.id,'fixture')
    await manager.stopPlaybackSession(result)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(String(fetcher.mock.calls[0]?.[0])).toContain('/PlaybackInfo')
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

  it.each(['jellyfin','emby'] as const)('%s binds direct playback to the actual selected source and retains reported evidence only for that source', async kind=>{
    const data={PlaySessionId:'play-fixture',MediaSources:[
      {Id:'source-a',SupportsDirectPlay:true,DefaultAudioStreamIndex:2,MediaStreams:[
        {Type:'Video',Index:0,Width:1920,Height:1080,Codec:'h264',AverageFrameRate:23.976,BitRate:6_000_000},
        {Type:'Audio',Index:2,Codec:'aac',Channels:6,BitRate:384000,IsDefault:true}]},
      {Id:'source-b',SupportsDirectPlay:true,MediaStreams:[{Type:'Video',Index:0,Width:3840,Height:2160,Codec:'hevc',AverageFrameRate:60,BitRate:30_000_000}]},
    ]}
    global.fetch=vi.fn().mockResolvedValueOnce({ok:true,json:async()=>data} as Response).mockResolvedValueOnce({ok:true} as Response)
    const config={url:'https://media.fixture.test',authToken:'authored-token',userId:'fixture-user'}
    const adapter=kind==='jellyfin'?new JellyfinAdapter(config):new EmbyAdapter(config)
    const session=await adapter.startPlaybackSession('server-fixture','item-fixture')
    expect(new URL(session.streamUrl).searchParams.get('MediaSourceId')).toBe('source-a')
    expect(session.sourceEvidence).toEqual({mediaSourceId:'source-a',video:{index:0,width:1920,height:1080,codec:'h264',averageFrameRate:23.976,bitrateBps:6_000_000},audio:{index:2,selection:'default',codec:'aac',channels:6,bitrateBps:384000}})
    expect(JSON.stringify(session.sourceEvidence)).not.toMatch(/source-b|authored-token|media\.fixture/)
  })

  it.each(['jellyfin','emby'] as const)('%s does not treat an unproven source, bad or ambiguous fields as selected evidence', async kind=>{
    const config={url:'https://media.fixture.test',authToken:'authored-token',userId:'fixture-user'}
    const adapter=kind==='jellyfin'?new JellyfinAdapter(config):new EmbyAdapter(config)
    const start=async (sources:unknown[],opts={})=>{
      global.fetch=vi.fn().mockResolvedValueOnce({ok:true,json:async()=>({PlaySessionId:'play-fixture',MediaSources:sources})} as Response).mockResolvedValueOnce({ok:true} as Response)
      return adapter.startPlaybackSession('server-fixture','item-fixture',opts)
    }
    const video={Type:'Video',Index:0,Width:1920,Height:1080,Codec:'h264'}
    const audio={Type:'Audio',Index:2,Codec:'aac',Channels:2,IsDefault:true}
    expect((await start([{SupportsDirectPlay:true,MediaStreams:[video,audio]}])).sourceEvidence).toBeUndefined()
    expect((await start([{Id:'source-a',SupportsDirectPlay:true,MediaStreams:[video]},{Id:'source-a',SupportsDirectPlay:true,MediaStreams:[video]}])).sourceEvidence).toBeUndefined()
    expect((await start([{Id:'source-a',SupportsDirectPlay:true,MediaStreams:[video]},{Id:'SOURCE-A',SupportsDirectPlay:true,MediaStreams:[video]}])).sourceEvidence).toBeUndefined()
    expect((await start([{Id:'source-a',SupportsDirectPlay:true,MediaStreams:[video,{...video,Index:-1},audio,{...audio,Index:3}]}])).sourceEvidence).toBeUndefined()
    expect((await start([{Id:'source-a',SupportsDirectPlay:true,MediaStreams:[{...video,Width:-1,Height:Infinity,Codec:'https://unsafe.fixture.test?token=secret',AverageFrameRate:-1,BitRate:0}]}])).sourceEvidence).toBeUndefined()
    const fallback=await start([{Id:'source-a',SupportsDirectPlay:false,TranscodingUrl:'/videos/item-fixture/master.m3u8?api_key=authored-token',MediaStreams:[video]}],{preferHlsTranscode:true})
    expect(fallback.sourceEvidence).toBeUndefined()
    const devices={jellyfin:'kinora-desktop-v060',emby:'kinora-desktop-emby'}
    const params='?MediaSourceId=source-a&PlaySessionId=play-fixture&DeviceId='+devices[kind]
    const supplied=async (route:string)=>start([{Id:'source-a',SupportsDirectPlay:false,TranscodingUrl:route,MediaStreams:[video]}],{preferHlsTranscode:true})
    expect((await supplied('/videos/item-fixture/master.m3u8'+params)).sourceEvidence?.video?.width).toBe(1920)
    expect((await supplied('/videos/wrong-item/master.m3u8'+params)).sourceEvidence).toBeUndefined()
    expect((await supplied('/videos/item-fixture/master.m3u8'+params+'&playsessionid=other')).sourceEvidence).toBeUndefined()
    expect((await supplied('/videos/item-fixture/master.m3u8'+params.replace('play-fixture','wrong'))).sourceEvidence).toBeUndefined()
    expect((await start([{Id:'authored-token',SupportsDirectPlay:true,MediaStreams:[video]}])).sourceEvidence).toBeUndefined()
    expect((await start([{Id:'source-a',SupportsDirectPlay:true,MediaStreams:[{...video,Codec:'authored-token'}]}])).sourceEvidence?.video?.codec).toBeUndefined()

  })

  it.each(['jellyfin','emby'] as const)('%s preserves explicit audio selection in generated HLS transport and reports original source, not transcode output', async kind=>{
    const config={url:'https://media.fixture.test',authToken:'authored-token',userId:'fixture-user'}
    const adapter=kind==='jellyfin'?new JellyfinAdapter(config):new EmbyAdapter(config)
    global.fetch=vi.fn().mockResolvedValueOnce({ok:true,json:async()=>({PlaySessionId:'play-fixture',MediaSources:[{Id:'source-a',SupportsDirectPlay:false,MediaStreams:[
      {Type:'Video',Index:0,Width:3840,Height:2160,Codec:'hevc'},
      {Type:'Audio',Index:1,Codec:'aac',Channels:2,IsDefault:true},
      {Type:'Audio',Index:3,Codec:'flac',Channels:8}]}]})} as Response).mockResolvedValueOnce({ok:true} as Response)
    const result=await adapter.startPlaybackSession('server-fixture','item-fixture',{preferHlsTranscode:true,audioStreamIndex:3,subtitleStreamIndex:4})
    const query=new URL(result.streamUrl).searchParams
    expect(query.get('MediaSourceId')).toBe('source-a')
    expect(query.get('AudioStreamIndex')).toBe('3')
    expect(query.get('SubtitleStreamIndex')).toBe('4')
    expect(result.sourceEvidence).toMatchObject({mediaSourceId:'source-a',video:{width:3840,height:2160,codec:'hevc'},audio:{index:3,selection:'requested',codec:'flac',channels:8}})
    expect(result.playMethod).toBe('transcode')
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

  it('does not send an unqualified Plex direct timeline stop without a measured offset',async()=>{
    const fetcher=vi.fn().mockResolvedValue({ok:true} as Response)
    global.fetch=fetcher
    const plex=new PlexAdapter({url:'https://plex.fixture.test',authToken:'authored-token'})
    const session=await plex.startPlaybackSession('owner','item',{},'https://plex.fixture.test/library/parts/1/file.mp4')
    expect(session.playMethod).toBe('direct')
    fetcher.mockClear()
    await plex.stopPlaybackSession(session)
    await plex.stopPlaybackSession(session,Number.NaN)
    await plex.stopPlaybackSession(session,-1)
    expect(fetcher).not.toHaveBeenCalled()
    await plex.stopPlaybackSession(session,0)
    expect(fetcher).toHaveBeenCalledTimes(1)
    const url=new URL(String(fetcher.mock.calls[0]?.[0]))
    expect(url.pathname).toBe('/:/timeline')
    expect(url.searchParams.get('state')).toBe('stopped')
    expect(url.searchParams.get('time')).toBe('0')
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
            Id: 'ep-1', SeriesId:'series-1', SeasonId:'season-1',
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
              ratingKey: '404', grandparentRatingKey:'show-1', parentRatingKey:'season-1',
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
    expect(receipt).toMatchObject({id:'srv-jellyfin-'+fresh,credentialPersistence:'session-only',retiredRestoredAddress:false,
      syncOwner:{id:'srv-jellyfin-'+fresh,catalogueGeneration:fresh,serverType:'jellyfin',sessionOnlyConnection:true,libraryScope:'undiscovered'}})
    expect(receipt.syncOwner).not.toHaveProperty('authToken')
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
    ['Jellyfin', () => new JellyfinAdapter({url:'http://127.0.0.1',authToken:'fixture',userId:'fixture'}), (items: unknown[]) => ({Items:items}), {Id:'owned',SeriesId:'show',SeasonId:'season'}],
    ['Emby', () => new EmbyAdapter({url:'http://127.0.0.1',authToken:'fixture',userId:'fixture'}), (items: unknown[]) => ({Items:items}), {Id:'owned',SeriesId:'show',SeasonId:'season'}],
    ['Plex', () => new PlexAdapter({url:'http://127.0.0.1',authToken:'fixture'}), (items: unknown[]) => ({MediaContainer:{Metadata:items}}), {ratingKey:'owned',grandparentRatingKey:'show',parentRatingKey:'season'}],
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


describe('cached media URL owner and credential isolation', () => {
  it.each(['plex','jellyfin','emby'] as const)('%s attaches only the current owner credential to its exact origin', async serverType => {
    localStorage.clear()
    vi.restoreAllMocks()
    const native=await import('../native')
    vi.spyOn(native,'inNativeShell').mockReturnValue(false)
    const manager=new MediaServerManager()
    const owner:MediaServerConfig={id:'owner',name:'Owner',serverType,url:'https://owner.example.invalid',authToken:'authored-placeholder',userId:'fixture-user',libraries:[{id:'lib',name:'Films',kind:'movies',enabled:true}]}
    const row=(id:string,streamUrl:string,posterUrl:string|null=null,backdropUrl:string|null=null,type=serverType)=>({id,serverId:'owner',serverType:type,libraryId:'lib',kind:'movie',title:id,streamUrl,posterUrl,backdropUrl})
    const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher)
    try {
      await manager.saveServer(owner)
      const rows=[
        row('exact','https://owner.example.invalid:443/video?API_KEY=old&X-Plex-Token=wrong&tag=kept','https://owner.example.invalid/image?tag=art','https://owner.example.invalid/backdrop'),
        row('off-origin','https://owner.example.invalid.evil.invalid/video','https://external-art.example.invalid/poster','https://owner.example.invalid:444/backdrop'),
        row('userinfo','https://fixture:password@owner.example.invalid/video','https://fixture@owner.example.invalid/poster','http://owner.example.invalid/backdrop'),
        row('non-http','file:///fixture/video','data:image/png;base64,fixture','not a url'),
        row('external-auth','https://foreign.example.invalid/video','https://external-art.example.invalid/poster?X-Plex-Token=old','https://external-art.example.invalid/authored%2Dplaceholder'),
        row('external-local','https://foreign.example.invalid/video','http://127.0.0.1/poster','https://external-art.example.invalid/poster?signature=old'),
        row('wrong-type','https://owner.example.invalid/video',null,null,serverType==='plex'?'jellyfin':'plex'),
      ]
      localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY,JSON.stringify({owner:rows}))
      const items=manager.getCachedItems('owner')
      const exact=items.find(item=>item.id==='exact')!
      const expected=serverType==='plex'?'X-Plex-Token':'api_key'
      for(const value of [exact.streamUrl,exact.posterUrl!,exact.backdropUrl!]){
        const parsed=new URL(value)
        expect(parsed.origin).toBe('https://owner.example.invalid')
        expect([...parsed.searchParams].filter(([key])=>/^(api_?key|x-plex-token)$/i.test(key))).toEqual([[expected,'authored-placeholder']])
      }
      expect(new URL(exact.streamUrl).searchParams.get('tag')).toBe('kept')
      expect(items.find(item=>item.id==='off-origin')).toMatchObject({streamUrl:'',posterUrl:'https://external-art.example.invalid/poster',backdropUrl:null})
      for(const id of ['userinfo','non-http','external-auth','external-local']){
        expect(items.find(item=>item.id===id)).toMatchObject({streamUrl:'',posterUrl:null,backdropUrl:null})
      }
      expect(items.some(item=>item.id==='wrong-type')).toBe(false)
      expect(fetcher).not.toHaveBeenCalled()
      expect(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).not.toContain('authored-placeholder')
    } finally {vi.unstubAllGlobals();vi.restoreAllMocks()}
  })

  it('refuses a sync result claiming another provider type and preserves the cache', async()=>{
    localStorage.clear();vi.restoreAllMocks()
    const native=await import('../native');vi.spyOn(native,'inNativeShell').mockReturnValue(false)
    const manager=new MediaServerManager()
    const owner:MediaServerConfig={id:'owner',name:'Owner',serverType:'jellyfin',url:'https://owner.example.invalid',authToken:'authored-placeholder',userId:'fixture-user',libraries:[{id:'lib',name:'Films',kind:'movies',enabled:true}]}
    await manager.saveServer(owner)
    const prior=JSON.stringify({owner:[{id:'prior',serverId:'owner',serverType:'jellyfin',libraryId:'lib',kind:'movie',title:'Prior',streamUrl:''}]})
    localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY,prior)
    const request=vi.spyOn(JellyfinAdapter.prototype,'getItems').mockResolvedValue([{id:'foreign',serverId:'owner',serverType:'plex',libraryId:'lib',kind:'movie',title:'Foreign',streamUrl:'https://owner.example.invalid/video'}])
    try{
      await expect(manager.syncServer('owner')).rejects.toThrow('Could not sync any media libraries')
      expect(request).toHaveBeenCalledTimes(1)
      expect(localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)).toBe(prior)
    }finally{vi.restoreAllMocks()}
  })

  it('does not persist or return unowned fresh transport or artwork during sync', async()=>{
    localStorage.clear();vi.restoreAllMocks()
    const native=await import('../native');vi.spyOn(native,'inNativeShell').mockReturnValue(false)
    const manager=new MediaServerManager()
    const owner:MediaServerConfig={id:'owner',name:'Owner',serverType:'jellyfin',url:'https://owner.example.invalid',authToken:'authored-placeholder',userId:'fixture-user',libraries:[{id:'lib',name:'Films',kind:'movies',enabled:true}]}
    await manager.saveServer(owner)
    const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher)
    const request=vi.spyOn(JellyfinAdapter.prototype,'getItems').mockResolvedValue([
      {id:'foreign',serverId:'owner',serverType:'jellyfin',libraryId:'lib',kind:'movie',title:'Foreign',streamUrl:'https://foreign.example.invalid/video?api_key=authored-placeholder',posterUrl:'https://foreign.example.invalid/image',backdropUrl:'https://fixture@owner.example.invalid/backdrop'},
      {id:'exact',serverId:'owner',serverType:'jellyfin',libraryId:'lib',kind:'movie',title:'Exact',streamUrl:'https://owner.example.invalid/video?api_key=authored-placeholder',posterUrl:'https://owner.example.invalid/image?tag=keep'},
    ])
    try{
      const result=await manager.syncServer('owner')
      expect(result.status).toBe('synced')
      if(result.status!=='synced')throw Error('Expected a confirmed catalogue sync')
      expect(result.items.find(item=>item.id==='foreign')).toMatchObject({streamUrl:'',posterUrl:'https://foreign.example.invalid/image',backdropUrl:null})
      expect(result.items.find(item=>item.id==='exact')?.streamUrl).toContain('api_key=authored-placeholder')
      const raw=localStorage.getItem(MEDIA_SERVER_ITEMS_STORAGE_KEY)!
      expect(raw).not.toContain('authored-placeholder')
      expect(JSON.parse(raw).owner.find((item:{id:string})=>item.id==='foreign')).toMatchObject({streamUrl:'',posterUrl:'https://foreign.example.invalid/image',backdropUrl:null})
      expect(raw).not.toContain('fixture@')
      expect(request).toHaveBeenCalledTimes(1)
      expect(fetcher).not.toHaveBeenCalled()
    }finally{vi.unstubAllGlobals();vi.restoreAllMocks()}
  })
})


it('Plex maps genuine absolute artwork without credentials and keeps the proxy prefix on relative references', async()=>{
  vi.restoreAllMocks()
  const native=await import('../native');vi.spyOn(native,'inNativeShell').mockReturnValue(false)
  const adapter=new PlexAdapter({url:'https://owner.example.invalid/plex',authToken:'authored-placeholder'})
  const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce({
    ok:true,status:200,json:async()=>({MediaContainer:{Metadata:[
      {ratingKey:'one',type:'movie',thumb:'/library/metadata/one/thumb?tag=revision',art:'https://public-art.example.invalid/wall.jpg?width=640',Media:[{Part:[{key:'/library/parts/one/file'}]}]},
      {ratingKey:'two',type:'movie',thumb:'https://owner.example.invalid/plex/library/thumb?api_key=old',art:'https://public-art.example.invalid/wall.jpg?X-Plex-Token=old',Media:[{Part:[{key:'https://foreign.example.invalid/video'}]}]},
      {ratingKey:'three',type:'movie',thumb:'https://public-art.example.invalid/authored%2Dplaceholder.jpg',art:'//foreign.example.invalid/wall.jpg',Media:[{Part:[{key:'../foreign/file'}]}]},
    ]}}),
  } as Response)
  vi.stubGlobal('fetch',fetcher)
  try{
    const rows=await adapter.getItems('lib','owner')
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatchObject({
      posterUrl:'https://owner.example.invalid/plex/library/metadata/one/thumb?tag=revision&X-Plex-Token=authored-placeholder',
      backdropUrl:'https://public-art.example.invalid/wall.jpg?width=640',
      streamUrl:'https://owner.example.invalid/plex/library/parts/one/file?X-Plex-Token=authored-placeholder',
    })
    expect(rows[1]).toMatchObject({
      posterUrl:'https://owner.example.invalid/plex/library/thumb?X-Plex-Token=authored-placeholder',
      backdropUrl:null,streamUrl:'',
    })
    expect(rows[2]).toMatchObject({posterUrl:null,backdropUrl:null,streamUrl:''})
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(String(fetcher.mock.calls[0]?.[0])).toContain('/plex/library/sections/lib/all')
  }finally{vi.unstubAllGlobals();vi.restoreAllMocks()}
})


describe('fresh exact media-server series/season ownership', () => {
  it.each(['plex','jellyfin','emby'] as const)('%s refuses cross-series and stale results before publishing', async serverType => {
    localStorage.clear()
    vi.restoreAllMocks()
    const native=await import('../native')
    vi.spyOn(native,'inNativeShell').mockReturnValue(false)
    const manager=new MediaServerManager()
    const owner:MediaServerConfig={id:'owner',name:'Owner',serverType,url:'https://owner.example.invalid',authToken:'fixture-token',userId:'fixture-user',libraries:[{id:'lib',name:'TV',kind:'series',enabled:true}]}
    const rows=[{id:'show',serverId:'owner',serverType,libraryId:'lib',kind:'series',title:'Show',streamUrl:''}]
    const envelope=(items:unknown[])=>serverType==='plex'?{MediaContainer:{Metadata:items}}:{Items:items}
    const season=(id:string,series='show')=>serverType==='plex'?{ratingKey:id,parentRatingKey:series,index:1}:{Id:id,SeriesId:series,IndexNumber:1}
    const episode=(series='show',sn='season')=>serverType==='plex'?{ratingKey:'ep',grandparentRatingKey:series,parentRatingKey:sn,parentIndex:1,index:1}:{Id:'ep',SeriesId:series,SeasonId:sn,ParentIndexNumber:1,IndexNumber:1}
    const response=(items:unknown[])=>({ok:true,status:200,json:async()=>envelope(items)}) as Response
    const fetcher=vi.fn<typeof fetch>()
    vi.stubGlobal('fetch',fetcher)
    try {
      await manager.saveServer(owner)
      localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY,JSON.stringify({owner:rows}))
      fetcher.mockResolvedValueOnce(response([season('season')]))
      await expect(manager.getSeasons('owner','show')).resolves.toMatchObject([{id:'season',seriesId:'show'}])
      fetcher.mockClear().mockResolvedValueOnce(response([season('season','foreign')]))
      await expect(manager.getSeasons('owner','show')).rejects.toThrow()
      expect(fetcher).toHaveBeenCalledTimes(1)
      fetcher.mockClear().mockResolvedValueOnce(response([season('other')]))
      await expect(manager.getEpisodes('owner','show','season')).rejects.toThrow()
      expect(fetcher).toHaveBeenCalledTimes(1)
      fetcher.mockClear().mockResolvedValueOnce(response([season('season','foreign')]))
      await expect(manager.getEpisodes('owner','show','season')).rejects.toThrow()
      expect(fetcher).toHaveBeenCalledTimes(1)
      fetcher.mockClear().mockResolvedValueOnce(response([season('season')])).mockResolvedValueOnce(response([episode('foreign')]))
      await expect(manager.getEpisodes('owner','show','season')).rejects.toThrow()
      expect(fetcher).toHaveBeenCalledTimes(2)
      fetcher.mockClear().mockResolvedValueOnce(response([season('season')])).mockResolvedValueOnce(response([episode('show','foreign')]))
      await expect(manager.getEpisodes('owner','show','season')).rejects.toThrow()
      expect(fetcher).toHaveBeenCalledTimes(2)
      fetcher.mockClear().mockResolvedValueOnce(response([season('season')])).mockResolvedValueOnce(response([episode()]))
      await expect(manager.getEpisodes('owner','show','season')).resolves.toMatchObject([{id:'ep',seriesId:'show',seasonId:'season'}])
      let listingEntered!:()=>void,listingRelease!:(value:Response)=>void
      const listingReady=new Promise<void>(resolve=>{listingEntered=resolve})
      const listingHeld=new Promise<Response>(resolve=>{listingRelease=resolve})
      fetcher.mockClear().mockImplementationOnce(()=>{listingEntered();return listingHeld})
      const listing=manager.getSeasons('owner','show')
      const listingDenied=expect(listing).rejects.toThrow()
      await listingReady
      await manager.updateServerSettings('owner',{libraries:[{...owner.libraries![0]!,enabled:false}]})
      await manager.updateServerSettings('owner',{libraries:owner.libraries!})
      listingRelease(response([season('season')]))
      await listingDenied
      expect(fetcher).toHaveBeenCalledTimes(1)
      let entered!:()=>void,release!:(value:Response)=>void
      const ready=new Promise<void>(resolve=>{entered=resolve})
      const held=new Promise<Response>(resolve=>{release=resolve})
      fetcher.mockClear().mockImplementationOnce(()=>{entered();return held})
      const pending=manager.getEpisodes('owner','show','season')
      const denied=expect(pending).rejects.toThrow()
      await ready
      // Even identical restored cache bytes cannot revive a retired operation.
      await manager.updateServerSettings('owner',{libraries:[{...owner.libraries![0]!,enabled:false}]})
      await manager.updateServerSettings('owner',{libraries:owner.libraries!})
      release(response([season('season')]))
      await denied
      expect(fetcher).toHaveBeenCalledTimes(1)
      fetcher.mockClear().mockResolvedValueOnce(response([season('season')]))
      let episodeEntered!:()=>void,episodeRelease!:(value:Response)=>void
      const episodeReady=new Promise<void>(resolve=>{episodeEntered=resolve})
      const episodeHeld=new Promise<Response>(resolve=>{episodeRelease=resolve})
      fetcher.mockImplementationOnce(()=>{episodeEntered();return episodeHeld})
      const late=manager.getEpisodes('owner','show','season')
      const lateDenied=expect(late).rejects.toThrow()
      await episodeReady
      localStorage.setItem(MEDIA_SERVER_ITEMS_STORAGE_KEY,JSON.stringify({owner:[]}))
      episodeRelease(response([episode()]))
      await lateDenied
      expect(fetcher).toHaveBeenCalledTimes(2)
    } finally { vi.unstubAllGlobals();vi.restoreAllMocks() }
  })
})


describe('reverse-proxy path segment ownership', () => {
  it.each(['plex','jellyfin','emby'] as const)('%s binds credential restoration to the configured path prefix', provider => {
    const origin='https://owner.example.invalid'
    const token='authored-placeholder'
    const owner=origin+'/proxy/'
    const key=provider==='plex'?'X-Plex-Token':'api_key'
    for (const role of ['stream','artwork'] as const) {
      const rooted=qualifiedMediaServerUrl(origin+'/Items/valid',origin,role,token,provider,true)
      expect(new URL(rooted!).searchParams.get(key)).toBe(token)
      const matching=qualifiedMediaServerUrl(origin+'/proxy/Items/valid',owner,role,token,provider,true)
      expect(new URL(matching!).searchParams.get(key)).toBe(token)
      for (const filename of ['file%2ename','file%252ename']) {
        const permitted=qualifiedMediaServerUrl(origin+'/proxy/Items/'+filename,owner,role,token,provider,true)
        expect(new URL(permitted!).searchParams.get(key)).toBe(token)
      }
      for (const escape of ['/proxy/Items/../valid','/proxy/Items/.%2e/valid','/proxy/Items/%252e./valid','/proxy/Items/%255cvalid','/proxy/Items/%252fvalid']) {
        expect(qualifiedMediaServerUrl(origin+escape,owner,role,token,provider,true)).toBeNull()
      }
      for(const path of ['/admin/file','/proxyevil/file','/proxy/%2e%2e/admin','/proxy/%2fadmin','/proxy/%252fadmin','/proxy/%255cadmin','/proxy/%252e%252e/admin']) {
        expect(qualifiedMediaServerUrl(origin+path,owner,role,token,provider,true)).toBeNull()
      }
    }
    expect(qualifiedMediaServerUrl('https://public-art.example.invalid/item.jpg?width=640',owner,'artwork',token,provider,true)).toBe('https://public-art.example.invalid/item.jpg?width=640')
  })
  it('Plex absolute and relative artwork obey the same proxy path boundary', () => {
    const origin='https://owner.example.invalid', owner=origin+'/plex', token='authored-placeholder'
    expect(qualifiedPlexMediaUrl('/library/metadata/one/thumb',owner,'artwork',token)).toBe(origin+'/plex/library/metadata/one/thumb?X-Plex-Token='+token)
    expect(qualifiedPlexMediaUrl(origin+'/plex/library/metadata/one/thumb',owner,'artwork',token)).toBe(origin+'/plex/library/metadata/one/thumb?X-Plex-Token='+token)
    expect(qualifiedPlexMediaUrl(origin+'/admin/thumb',owner,'artwork',token)).toBeNull()
    expect(qualifiedPlexMediaUrl(origin+'/plexevil/thumb',owner,'artwork',token)).toBeNull()
    expect(qualifiedPlexMediaUrl('/library/file%2ename',owner,'artwork',token)).toBe(origin+'/plex/library/file%2ename?X-Plex-Token='+token)
    expect(qualifiedPlexMediaUrl('/library/../thumb',owner,'artwork',token)).toBeNull()
    expect(qualifiedPlexMediaUrl(origin+'/plex/library/%2e%2e/thumb',owner,'artwork',token)).toBeNull()
  })
})
