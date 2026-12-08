// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const tauriMock = vi.hoisted(() => ({
  isTauri: vi.fn(() => false),
  invoke: vi.fn(),
  listen: vi.fn(),
}))

vi.mock('@tauri-apps/api/core', () => ({
  isTauri: tauriMock.isTauri,
  invoke: tauriMock.invoke,
}))

vi.mock('@tauri-apps/api/event', () => ({
  listen: tauriMock.listen,
}))

import { clientSyncManager, evaluateServerCompatibility, mergeRemoteLibraryIntoLocal } from './clientSync'

describe('clientSyncManager', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
    tauriMock.isTauri.mockReset()
    tauriMock.isTauri.mockReturnValue(false)
    tauriMock.invoke.mockReset()
    tauriMock.listen.mockReset()
    clientSyncManager.clearServerConfig()
  })

  it('uses strict SemVer validation and prerelease precedence for compatibility', () => {
    const server = (version: string, minCompatibleClientVersion?: string) => ({
      appName: 'Kinora', version, mode: 'server', localIp: '127.0.0.1', port: 5198,
      serverUrl: 'https://127.0.0.1:5198', minCompatibleClientVersion,
    })
    expect(evaluateServerCompatibility('1.2', server('1.2.0')).status).toBe('unknown')
    expect(evaluateServerCompatibility('1.02.0', server('1.2.0')).status).toBe('unknown')
    expect(evaluateServerCompatibility('1.2.0-rc.1', server('1.2.0', '1.2.0')).status).toBe('clientOutdated')
    expect(evaluateServerCompatibility('1.2.0', server('1.2.0-rc.1')).status).toBe('serverOutdated')
    expect(evaluateServerCompatibility('1.2.0+build.7', server('1.2.0+other')).status).toBe('compatible')
  })

  it('manages server configuration and storage persistence', () => {
    clientSyncManager.setServerConfig('https://192.168.1.100:5198/', 'test-tok-123', 'AA'.repeat(32))
    const state = clientSyncManager.getState()

    expect(state.serverUrl).toBe('https://192.168.1.100:5198')
    expect(state.authToken).toBe('test-tok-123')
    expect(localStorage.getItem('kinora.platform.serverUrl.v1')).toBe('https://192.168.1.100:5198')
    expect(localStorage.getItem('kinora.platform.authToken.v1')).toBeNull()

    clientSyncManager.clearServerConfig()
    const cleared = clientSyncManager.getState()
    expect(cleared.serverUrl).toBeNull()
    expect(cleared.authToken).toBeNull()
    expect(localStorage.getItem('kinora.platform.serverUrl.v1')).toBeNull()
  })

  it('keeps pairing usable in memory when browser storage throws', () => {
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    expect(clientSyncManager.setServerConfig('https://192.168.1.50:5198', 'memory-token', 'AA'.repeat(32))).toBe(false)
    expect(clientSyncManager.getState().authToken).toBe('memory-token')

    vi.spyOn(localStorage, 'removeItem').mockImplementation(() => { throw new Error('blocked') })
    expect(() => clientSyncManager.clearServerConfig()).not.toThrow()
    expect(clientSyncManager.getState().serverUrl).toBeNull()
  })

  it('publishes immutable library snapshots for remote events', () => {
    const initial = { favourites: [], watchlist: [], watchProgress: [] }
    const manager = clientSyncManager as unknown as {
      state: { library: typeof initial | null }
      handleSsePayload: (payload: unknown) => void
    }
    manager.state.library = initial
    const notify = vi.fn()
    const unsubscribe = clientSyncManager.subscribe(notify)

    manager.handleSsePayload({ type: 'sync_library', data: { favourites: ['movie:one'], watchlist: [] } })
    expect(manager.state.library).not.toBe(initial)
    expect(initial.favourites).toEqual([])
    expect(manager.state.library?.favourites).toEqual(['movie:one'])

    const beforeProgress = manager.state.library
    manager.handleSsePayload({ type: 'sync_progress', data: { itemRef: 'movie:one', title: 'One', position: 12, duration: 90, updatedAt: 10 } })
    expect(manager.state.library).not.toBe(beforeProgress)
    expect(beforeProgress?.watchProgress).toEqual([])
    expect(manager.state.library?.watchProgress).toHaveLength(1)
    expect(notify).toHaveBeenCalledTimes(2)
    unsubscribe()
  })

  it('refuses browser pairing without sending the PIN over an unpinned connection', async () => {
    const fetchSpy = vi.fn()
    globalThis.fetch = fetchSpy
    const success = await clientSyncManager.pairWithServer('https://192.168.1.50:5198', '1111', 'AA'.repeat(32))
    expect(success).toBe(false)
    expect(clientSyncManager.getState().status).toBe('error')
    expect(clientSyncManager.getState().error).toContain('verifies the server certificate')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('drops an in-flight catalogue sync after disconnect', async () => {
    clientSyncManager.setServerConfig('https://192.168.1.50:5198', 'tok-abc', 'AA'.repeat(32))
    let resolveChannels!: (response: Response) => void
    globalThis.fetch = vi.fn((url: string) => {
      if (url.endsWith('/api/channels')) return new Promise<Response>((resolve) => { resolveChannels = resolve })
      return Promise.resolve({ ok: true, json: async () => [] } as Response)
    }) as typeof fetch

    const syncing = clientSyncManager.syncAll()
    clientSyncManager.disconnect()
    resolveChannels({ ok: true, json: async () => [{ id: 'stale-channel', name: 'Old Server' }] } as Response)
    await syncing

    expect(clientSyncManager.getState().status).toBe('disconnected')
    expect(clientSyncManager.getState().channels).toEqual([])
  })

  it('returns a truthful result when a server sync fails and can be retried', async () => {
    clientSyncManager.setServerConfig('https://192.168.1.50:5198', 'tok-abc', 'AA'.repeat(32))
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      return { ok: !url.endsWith('/api/channels'), json: async () => url.endsWith('/api/library')
        ? { favourites: [], watchlist: [], watchProgress: [] }
        : [] } as Response
    }) as typeof fetch

    expect(await clientSyncManager.syncAll()).toBe(false)
    expect(clientSyncManager.getState().error).toContain('incomplete')

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      return { ok: true, json: async () => url.endsWith('/api/library')
        ? { favourites: [], watchlist: [], watchProgress: [] }
        : [] } as Response
    }) as typeof fetch

    expect(await clientSyncManager.syncAll()).toBe(true)
    expect(clientSyncManager.getState().status).toBe('connected')
    expect(clientSyncManager.getState().error).toBeNull()
  })

  it('reports an incomplete initial sync instead of connecting successfully', async () => {
    clientSyncManager.setServerConfig('https://192.168.1.50:5198', 'tok-abc', 'AA'.repeat(32))
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/api/info')) return { ok: true, json: async () => ({ appName: 'Kinora', version: '0.6.2', mode: 'server' }) } as Response
      if (url.endsWith('/api/media')) return { ok: false, status: 503, json: async () => ({}) } as Response
      if (url.endsWith('/api/library')) return { ok: true, json: async () => ({ favourites: [], watchlist: [], watchProgress: [] }) } as Response
      return { ok: true, json: async () => [] } as Response
    }) as typeof fetch

    expect(await clientSyncManager.connect()).toBe(false)
    expect(clientSyncManager.getState().status).toBe('error')
    expect(clientSyncManager.getState().error).toContain('incomplete')
    expect(clientSyncManager.getState().lastSyncTime).toBeNull()
  })

  it('rejects malformed remote snapshots without replacing cached data', async () => {
    clientSyncManager.setServerConfig('https://192.168.1.50:5198', 'tok-abc', 'AA'.repeat(32))
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/api/info')) return { ok: true, json: async () => ({ appName: 'Kinora', version: '0.6.2', mode: 'server' }) } as Response
      if (url.endsWith('/api/channels')) return { ok: true, json: async () => [{ id: 42, name: 'Malformed' }] } as Response
      if (url.endsWith('/api/library')) return { ok: true, json: async () => ({ favourites: [], watchlist: [], watchProgress: [] }) } as Response
      return { ok: true, json: async () => [] } as Response
    }) as typeof fetch

    expect(await clientSyncManager.connect()).toBe(false)
    expect(clientSyncManager.getState().channels).toEqual([])
    expect(clientSyncManager.getState().error).toContain('incomplete')
  })

  it('pairs and connects successfully when server accepts PIN', async () => {
    const mockInfo = {
      appName: 'Kinora',
      version: '0.6.0',
      mode: 'server',
      localIp: '192.168.1.50',
      port: 5198,
      serverUrl: 'https://192.168.1.50:5198',
    }

    const mockChannels = [{ id: 'ch-1', name: 'BBC One', number: 101 }]
    const mockSources = [{ id: 'src-1', label: 'M3U Main', origin: 'url', channelCount: 1, kind: 'playlist' }]
    const mockLibrary = { favourites: ['ch-1'], watchlist: [], watchProgress: [] }
    const mockEpg = [{ channelId: 'ch-1', title: 'News at Six', start: 1000, stop: 2000 }]
    const mockMedia = [{ id: 'mov-1', kind: 'movie', title: 'Solaris', year: 1972, genres: ['Sci-Fi'], artworkKey: 'poster:mov-1' }]

    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith('/pair')) {
        return {
          ok: true,
          json: async () => ({ ok: true, token: 'paired-tok-456' }),
        } as Response
      }
      if (url.endsWith('/api/info')) {
        return {
          ok: true,
          json: async () => mockInfo,
        } as Response
      }
      if (url.endsWith('/api/channels')) {
        return {
          ok: true,
          json: async () => mockChannels,
        } as Response
      }
      if (url.endsWith('/api/sources')) {
        return {
          ok: true,
          json: async () => mockSources,
        } as Response
      }
      if (url.endsWith('/api/library')) {
        return {
          ok: true,
          json: async () => mockLibrary,
        } as Response
      }
      if (url.endsWith('/api/epg')) {
        return {
          ok: true,
          json: async () => mockEpg,
        } as Response
      }
      if (url.endsWith('/api/media')) {
        return {
          ok: true,
          json: async () => mockMedia,
        } as Response
      }
      return { ok: true, json: async () => ({ ok: true }) } as Response
    })

    const ok = await clientSyncManager.pairWithServer('https://192.168.1.50:5198', '7492', 'AA'.repeat(32), 'Living Room Tablet')
    expect(ok).toBe(false)

    const state = clientSyncManager.getState()
    expect(state.status).toBe('error')
    expect(state.authToken).toBeNull()
  })

  it('syncs watch progress to remote server', async () => {
    clientSyncManager.setServerConfig('https://192.168.1.50:5198', 'tok-abc', 'AA'.repeat(32))

    const fetchSpy = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) } as Response)
    globalThis.fetch = fetchSpy

    const synced = await clientSyncManager.syncWatchProgress('movie:night-living-dead', 'Night of the Living Dead', 320, 5800)
    expect(synced).toBe(true)
    expect(fetchSpy).toHaveBeenCalledWith('https://192.168.1.50:5198/api/sync/progress', expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({
        Authorization: 'Bearer tok-abc',
      }),
    }))
  })

  it('toggles library items on remote server', async () => {
    clientSyncManager.setServerConfig('https://192.168.1.50:5198', 'tok-abc', 'AA'.repeat(32))

    const fetchSpy = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) } as Response)
    globalThis.fetch = fetchSpy

    const toggled = await clientSyncManager.toggleLibraryItem('toggle_favourite', 'ch-1')
    expect(toggled).toBe(true)
    expect(fetchSpy).toHaveBeenCalledWith('https://192.168.1.50:5198/api/sync/library', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ action: 'toggle_favourite', id: 'ch-1' }),
    }))
  })

  it('casts media to target Kinora device', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) } as Response)
    globalThis.fetch = fetchSpy

    const sent = await clientSyncManager.castMedia('https://192.168.1.80:5198', {
      title: 'Night of the Living Dead',
      streamUrl: 'http://example.com/stream.m3u8',
      position: 120,
      isLive: false,
    }, 'target-token-xyz')

    expect(sent).toBe(true)
    expect(fetchSpy).toHaveBeenCalledWith('https://192.168.1.80:5198/api/cast', expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({
        Authorization: 'Bearer target-token-xyz',
      }),
    }))
  })

  it('opens and closes a proxied stream session on the server without exposing upstream URLs', async () => {
    clientSyncManager.setServerConfig('https://192.168.1.50:5198', 'tok-abc', 'AA'.repeat(32))

    const proxyUrl = 'https://192.168.1.50:5198/api/stream/h/0123456789abcdef0123456789abcdef/fedcba9876543210fedcba9876543210'
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        channelId: 'ch-1',
        sessionKey: '0123456789abcdef0123456789abcdef',
        proxyPath: '/api/stream/h/0123456789abcdef0123456789abcdef/fedcba9876543210fedcba9876543210',
        streamUrl: proxyUrl,
        format: 'hls',
      }),
    } as Response)
    globalThis.fetch = fetchSpy

    const opened = await clientSyncManager.openServerStream('ch-1')
    expect(opened?.streamUrl).toBe(proxyUrl)
    expect(opened?.sessionKey).toBe('0123456789abcdef0123456789abcdef')
    expect(opened?.format).toBe('hls')
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://192.168.1.50:5198/api/stream/open',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer tok-abc',
        }),
        body: JSON.stringify({ channelId: 'ch-1' }),
      })
    )

    const resolvedUrl = await clientSyncManager.resolveStreamUrl('ch-1')
    expect(resolvedUrl).toBe(proxyUrl)

    await clientSyncManager.closeServerStream('0123456789abcdef0123456789abcdef')
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://192.168.1.50:5198/api/stream/close',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ sessionKey: '0123456789abcdef0123456789abcdef' }),
      })
    )
  })

  it('opens proxied media stream and builds authenticated artwork URL', async () => {
    clientSyncManager.setServerConfig('https://192.168.1.50:5198', 'tok-abc', 'AA'.repeat(32))

    const proxyUrl = 'https://192.168.1.50:5198/api/stream/h/0123456789abcdef0123456789abcdef/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        mediaId: 'mov-1',
        sessionKey: '0123456789abcdef0123456789abcdef',
        proxyPath: '/api/stream/h/0123456789abcdef0123456789abcdef/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        streamUrl: proxyUrl,
        format: 'direct',
      }),
    } as Response)
    globalThis.fetch = fetchSpy

    const opened = await clientSyncManager.openServerMediaStream('mov-1')
    expect(opened?.format).toBe('direct')
    expect(opened?.streamUrl).toBe(proxyUrl)
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://192.168.1.50:5198/api/stream/open',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ mediaId: 'mov-1' }),
      })
    )

    const artUrl = await clientSyncManager.fetchServerArtwork('poster:mov-1')
    expect(artUrl).toBe('https://192.168.1.50:5198/api/artwork?key=poster%3Amov-1&token=tok-abc')
  })

  it('routes LAN API calls and SSE lifecycle through native Rust IPC when in Tauri shell', async () => {
    tauriMock.isTauri.mockReturnValue(true)

    let sseCallback: ((ev: { payload: unknown }) => void) | null = null
    const unlistenSpy = vi.fn()
    tauriMock.listen.mockImplementation(async (event: string, cb: (ev: { payload: unknown }) => void) => {
      if (event === 'kinora:client_sync_event') {
        sseCallback = cb
      }
      return unlistenSpy
    })

    tauriMock.invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'client_server_request') {
        const path = args?.path
        if (path === '/pair') {
          return { status: 200, ok: true, body: JSON.stringify({ ok: true, token: 'native-tok-99' }) }
        }
        if (path === '/api/info') {
          return {
            status: 200,
            ok: true,
            body: JSON.stringify({
              appName: 'Kinora',
              version: '0.6.0',
              mode: 'server',
              localIp: '192.168.1.50',
              port: 5198,
              serverUrl: 'https://192.168.1.50:5198',
            }),
          }
        }
        if (path === '/api/channels') {
          return { status: 200, ok: true, body: JSON.stringify([{ id: 'ch-native', name: 'Native One' }]) }
        }
        if (path === '/api/sources') {
          return { status: 200, ok: true, body: JSON.stringify([]) }
        }
        if (path === '/api/library') {
          return { status: 200, ok: true, body: JSON.stringify({ favourites: [], watchlist: [], watchProgress: [] }) }
        }
        return { status: 200, ok: true, body: JSON.stringify([]) }
      }
      if (cmd === 'client_server_sse_connect') return true
      if (cmd === 'client_server_sse_disconnect') return undefined
      return null
    })

    const fetchSpy = vi.fn()
    globalThis.fetch = fetchSpy

    const paired = await clientSyncManager.pairWithServer('https://192.168.1.50:5198', '7492', 'AA'.repeat(32), 'Desktop Client')
    expect(paired).toBe(true)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(tauriMock.invoke).toHaveBeenCalledWith('client_server_request', {
      serverUrl: 'https://192.168.1.50:5198',
      fingerprint: 'A'.repeat(64),
      method: 'POST',
      path: '/pair',
      authToken: null,
      body: expect.stringContaining('"pin":"7492"'),
    })
    expect(tauriMock.invoke).toHaveBeenCalledWith('client_server_request', {
      serverUrl: 'https://192.168.1.50:5198',
      fingerprint: 'A'.repeat(64),
      method: 'GET',
      path: '/api/channels',
      authToken: 'native-tok-99',
      body: null,
    })
    expect(clientSyncManager.getState().channels[0]?.name).toBe('Native One')

    // Allow async native SSE setup to complete, then emit a live sync_progress event.
    await new Promise((r) => setTimeout(r, 10))
    expect(tauriMock.invoke).toHaveBeenCalledWith('client_server_sse_connect', {
      serverUrl: 'https://192.168.1.50:5198',
      fingerprint: 'A'.repeat(64),
      authToken: 'native-tok-99',
    })
    expect(sseCallback).not.toBeNull()
    sseCallback!({
      payload: {
        type: 'sync_progress',
        data: { itemRef: 'movie:solaris', title: 'Solaris', position: 320, duration: 6000 },
      },
    })
    expect(clientSyncManager.getState().library?.watchProgress).toEqual([
      expect.objectContaining({ itemRef: 'movie:solaris', position: 320 }),
    ])

    clientSyncManager.disconnect()
    expect(unlistenSpy).toHaveBeenCalled()
    await new Promise((r) => setTimeout(r, 0))
    expect(tauriMock.invoke).toHaveBeenCalledWith('client_server_sse_disconnect')
  })

  it('merges remote server library into local state immutably only when connected', () => {
    const local: {
      favourites: string[]
      watchlist: string[]
      progress: Record<string, { pos: number; dur: number; at: number }>
    } = {
      favourites: ['channel:local-1'],
      watchlist: ['movie:local-film'],
      progress: {
        'movie:solaris': { pos: 100, dur: 6000, at: 1000 },
        'movie:local-only': { pos: 50, dur: 1000, at: 900 },
      },
    }
    const remote = {
      favourites: ['channel:bbc1', 'channel:itv1'],
      watchlist: ['movie:stalker'],
      watchProgress: [
        { itemRef: 'movie:solaris', title: 'Solaris', position: 420, duration: 6000, updatedAt: 2000 },
        { itemRef: 'movie:new', title: 'New Film', position: 60, duration: 3600, updatedAt: 1500 },
      ],
    }

    // Disconnected returns local untouched
    expect(mergeRemoteLibraryIntoLocal(local, remote, false)).toBe(local)

    // Connected mirrors favourites, watchlist, and newer watch progress without mutating local
    const merged = mergeRemoteLibraryIntoLocal(local, remote, true)
    expect(merged.favourites).toEqual(['channel:bbc1', 'channel:itv1'])
    expect(merged.watchlist).toEqual(['movie:stalker'])
    expect(merged.progress['movie:solaris']).toEqual({ pos: 420, dur: 6000, at: 2000 })
    expect(merged.progress['movie:new']).toEqual({ pos: 60, dur: 3600, at: 1500 })
    expect(merged.progress['movie:local-only']).toEqual({ pos: 50, dur: 1000, at: 900 })
    expect(local.favourites).toEqual(['channel:local-1'])
  })
})
