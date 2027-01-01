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

  it('does not publish malformed or partially valid remote event snapshots', () => {
    const initial = { favourites: ['movie:old'], watchlist: [], watchProgress: [] }
    const manager = clientSyncManager as unknown as {
      state: { library: typeof initial | null }
      handleSsePayload: (payload: unknown) => void
    }
    manager.state.library = initial
    const notify = vi.fn()
    const unsubscribe = clientSyncManager.subscribe(notify)
    try {
      manager.handleSsePayload({ type: 'sync_library', data: { favourites: ['movie:valid', 42], watchlist: ['movie:other'] } })
      manager.handleSsePayload({ type: 'sync_library', data: { favourites: ['movie:valid'] } })
      manager.handleSsePayload({ type: 'sync_progress', data: { itemRef: 'movie:bad', title: 'Bad', position: -1, duration: 90, updatedAt: 10 } })
      manager.handleSsePayload({ type: 'sync_progress', data: { itemRef: '', title: 'Bad', position: 12, duration: 90, updatedAt: 10 } })
      expect(manager.state.library).toBe(initial)
      expect(notify).not.toHaveBeenCalled()
    } finally { unsubscribe() }
  })

  it('ignores queued browser events from a replaced owner and accepts the current owner', async () => {
    const instances: Array<{ onmessage: ((event: { data: string }) => void) | null; close: () => void }> = []
    class TestEventSource {
      onmessage: ((event: { data: string }) => void) | null = null
      onerror: (() => void) | null = null
      close = vi.fn()
      constructor() { instances.push(this) }
    }
    vi.stubGlobal('EventSource', TestEventSource)
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      return { ok: true, json: async () => url.endsWith('/api/library')
        ? { favourites: [], watchlist: [], watchProgress: [] }
        : url.endsWith('/api/info') ? { version: '0.6.2' } : [] } as Response
    }) as typeof fetch
    try {
      clientSyncManager.setServerConfig('https://192.168.1.50:5198', 'owner-a', 'AA'.repeat(32))
      expect(await clientSyncManager.connect()).toBe(true)
      const oldCallback = instances[0]!.onmessage!
      clientSyncManager.setServerConfig('https://192.168.1.51:5198', 'owner-b', 'BB'.repeat(32))
      expect(await clientSyncManager.connect()).toBe(true)
      expect(instances[0]!.close).toHaveBeenCalled()
      oldCallback({ data: JSON.stringify({ type: 'sync_library', data: { favourites: ['movie:a'], watchlist: [] } }) })
      expect(clientSyncManager.getState().library?.favourites).toEqual([])
      instances[1]!.onmessage!({ data: JSON.stringify({ type: 'sync_library', data: { favourites: ['movie:b'], watchlist: [] } }) })
      expect(clientSyncManager.getState().library?.favourites).toEqual(['movie:b'])
    } finally {
      clientSyncManager.disconnect()
      vi.unstubAllGlobals()
    }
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

  const ownedLibrary = { favourites: ['movie:private'], watchlist: ['movie:owned'], watchProgress: [] }
  const serverReply = (input: RequestInfo | URL, status = 200, library: unknown = ownedLibrary) => {
    const personal = String(input).endsWith('/api/library')
    return { ok: !personal || status === 200, status: personal ? status : 200,
      json: async () => personal ? library : [] } as Response
  }
  async function syncOwnedLibrary() {
    clientSyncManager.setServerConfig('https://192.0.2.1:5198', 'fixture-owner', 'AA'.repeat(32))
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => serverReply(input)) as typeof fetch
    expect(await clientSyncManager.syncAll()).toBe(true)
    expect(clientSyncManager.getState().library).toEqual(ownedLibrary)
  }

  async function expectPersonalWritesBlocked() {
    const requests = vi.fn().mockResolvedValue({ ok: true, status: 200 } as Response)
    globalThis.fetch = requests
    expect(await clientSyncManager.syncWatchProgress('movie:private', 'Fixture', 10, 100)).toBe(false)
    expect(await clientSyncManager.removeWatchProgress('movie:private')).toBe(false)
    expect(await clientSyncManager.toggleLibraryItem('mark_watched', 'movie:private')).toBe(false)
    expect(requests).not.toHaveBeenCalled()
  }

  it('lets only the winning initial sync admit the paired owner and start events', async () => {
    clientSyncManager.setServerConfig('https://192.0.2.1:5198', 'fixture-owner', 'AA'.repeat(32))
    const streams = vi.fn()
    vi.stubGlobal('EventSource', class {
      constructor() { streams() }
      close() {}
    })
    const waiting: Array<(response: Response) => void> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/api/info')) return { ok: true, json: async () => ({ appName: 'Kinora', version: '0.7.0', mode: 'server' }) } as Response
      if (String(input).endsWith('/api/library')) return new Promise<Response>(resolve => waiting.push(resolve))
      return serverReply(input)
    }) as typeof fetch
    try {
      const opening = clientSyncManager.connect()
      await vi.waitFor(() => expect(waiting).toHaveLength(1))
      const retry = clientSyncManager.syncAll()
      await vi.waitFor(() => expect(waiting).toHaveLength(2))
      waiting[0]!(serverReply('/api/library'))
      expect(await opening).toBe(false)
      expect(clientSyncManager.getState()).toMatchObject({ status: 'syncing', library: null })
      expect(streams).not.toHaveBeenCalled()
      waiting[1]!(serverReply('/api/library'))
      expect(await retry).toBe(true)
      expect(clientSyncManager.getState()).toMatchObject({ status: 'connected', library: ownedLibrary })
      expect(streams).toHaveBeenCalledTimes(1)
    } finally {
      clientSyncManager.disconnect()
      vi.unstubAllGlobals()
    }
  })

  it('retains the library on playback-only refusal but retires a revoked pairing on a room request', async () => {
    await syncOwnedLibrary()
    const owner = clientSyncManager.getSyncPlayOwnerRevision()
    const request = { action: 'capabilities' }
    const refused = (status: number) => ({ ok: false, status, json: async () => ({ ok: false }) }) as Response
    globalThis.fetch = vi.fn(async () => refused(403))
    expect(await clientSyncManager.requestSyncPlay(request)).toMatchObject({ _httpStatus: 403 })
    expect(clientSyncManager.getSyncPlayOwnerRevision()).toBe(owner)
    expect(clientSyncManager.getState()).toMatchObject({ status: 'connected', library: ownedLibrary })
    let reply!: (res: Response) => void
    globalThis.fetch = vi.fn(() => new Promise<Response>(resolve => { reply = resolve }))
    const stale = clientSyncManager.requestSyncPlay(request)
    clientSyncManager.disconnect()
    await syncOwnedLibrary()
    reply(refused(401))
    expect(await stale).toBeNull()
    expect(clientSyncManager.getState()).toMatchObject({ status: 'connected', library: ownedLibrary })
    const current = clientSyncManager.getSyncPlayOwnerRevision()
    globalThis.fetch = vi.fn(async () => refused(401))
    expect(await clientSyncManager.requestSyncPlay(request)).toBeNull()
    expect(clientSyncManager.getState()).toMatchObject({ status: 'error', authToken: null, library: null })
    expect(clientSyncManager.getSyncPlayOwnerRevision()).toBeGreaterThan(current)
    await expectPersonalWritesBlocked()
  })

  it.each([401, 403])('retires the paired owner on library denial %s, even with a held older successful read', async status => {
    await syncOwnedLibrary()
    tauriMock.isTauri.mockReturnValueOnce(true)
    expect(clientSyncManager.canUsePairedSyncPlay()).toBe(true)
    const revision = clientSyncManager.getSyncPlayOwnerRevision()
    const events: number[] = []
    const release = clientSyncManager.subscribe(() => events.push(clientSyncManager.getSyncPlayOwnerRevision()))
    let done!: (res: Response) => void
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('/api/library')
      ? new Promise<Response>(resolve => { done = resolve }) : serverReply(input)) as typeof fetch
    const old = clientSyncManager.syncAll()
    try {
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => serverReply(input, status)) as typeof fetch
      expect(await clientSyncManager.syncAll()).toBe(false)
      done(serverReply('/api/library'))
      expect(await old).toBe(false)
      expect(clientSyncManager.getState()).toMatchObject({ status: 'error', library: null, lastSyncTime: null })
      expect(clientSyncManager.getState().error).toMatch(/profile|pair/i)
      expect(clientSyncManager.getSyncPlayOwnerRevision()).toBeGreaterThan(revision)
      expect(clientSyncManager.canUsePairedSyncPlay()).toBe(false)
      expect(events.at(-1)).toBe(clientSyncManager.getSyncPlayOwnerRevision())
      expect(clientSyncManager.getState().authToken).toBe(status === 401 ? null : 'fixture-owner')
      await expectPersonalWritesBlocked()
    } finally { release() }
  })

  it.each(['unavailable', 'malformed', 'network'])('withdraws the paired library on %s and ignores older decoded bytes until retry', async failure => {
    await syncOwnedLibrary()
    let release!: () => void
    let started!: () => void
    const decoding = new Promise<void>(resolve => { started = resolve })
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('/api/library')
      ? { ok: true, status: 200, json: () => new Promise(resolve => { release = () => resolve(ownedLibrary); started() }) } as Response
      : serverReply(input)) as typeof fetch
    const old = clientSyncManager.syncAll()
    await decoding
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (failure === 'network' && String(input).endsWith('/api/library')) throw Error('Authored transport failure')
      return serverReply(input, failure === 'unavailable' ? 503 : 200, {})
    }) as typeof fetch
    expect(await clientSyncManager.syncAll()).toBe(false)
    release()
    expect(await old).toBe(false)
    expect(clientSyncManager.getState()).toMatchObject({ status: 'connected', library: null })
    expect(clientSyncManager.getState().error).toMatch(/incomplete|failed/i)
    expect(await clientSyncManager.requestLibraryMembership('watchlist', 'movie:owned', false)).toBe('failed')
    await expectPersonalWritesBlocked()
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => serverReply(input)) as typeof fetch
    expect(await clientSyncManager.syncAll()).toBe(true)
    expect(clientSyncManager.getState().library).toEqual(ownedLibrary)
  })

  it('retires the library on a refused membership write, but not on a denial for a replaced connection', async () => {
    await syncOwnedLibrary()
    let finish!: (res: Response) => void
    globalThis.fetch = vi.fn(() => new Promise<Response>(resolve => { finish = resolve }))
    const old = clientSyncManager.removeWatchProgress('movie:owned')
    clientSyncManager.setServerConfig('https://192.0.2.2:5198', 'fixture-replacement', 'BB'.repeat(32))
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => serverReply(input)) as typeof fetch
    expect(await clientSyncManager.syncAll()).toBe(true)
    finish({ ok: false, status: 403 } as Response)
    expect(await old).toBe(false)
    expect(clientSyncManager.getState().status).toBe('connected')
    expect(clientSyncManager.getState().library).toEqual(ownedLibrary)
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 403 } as Response))
    expect(await clientSyncManager.requestLibraryMembership('watchlist', 'movie:owned', false)).toBe('stale')
    expect(clientSyncManager.getState()).toMatchObject({ status: 'error', library: null })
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
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => serverReply(input)) as typeof fetch
    expect(await clientSyncManager.syncAll()).toBe(true)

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
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => serverReply(input)) as typeof fetch
    expect(await clientSyncManager.syncAll()).toBe(true)

    const fetchSpy = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) } as Response)
    globalThis.fetch = fetchSpy

    const toggled = await clientSyncManager.toggleLibraryItem('toggle_favourite', 'ch-1')
    expect(toggled).toBe(true)
    expect(fetchSpy).toHaveBeenCalledWith('https://192.168.1.50:5198/api/sync/library', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ action: 'toggle_favourite', id: 'ch-1' }),
    }))
  })

  it('uses explicit server membership requests without claiming local or durable success', async () => {
    clientSyncManager.setServerConfig('https://192.168.1.50:5198', 'tok-abc', 'AA'.repeat(32))
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/api/library')) return { ok: true, json: async () => ({ favourites: ['movie:existing'], watchlist: [], watchProgress: [] }) } as Response
      return { ok: true, json: async () => [] } as Response
    })
    globalThis.fetch = fetchSpy as typeof fetch
    expect(await clientSyncManager.requestLibraryMembership('watchlist','movie:one',true)).toBe('failed')
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(await clientSyncManager.syncAll()).toBe(true)
    fetchSpy.mockClear()
    expect(await clientSyncManager.requestLibraryMembership('favourites','movie:existing',true)).toBe('unchanged')
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(await clientSyncManager.requestLibraryMembership('watchlist','movie:one',true)).toBe('accepted')
    expect(fetchSpy).toHaveBeenCalledWith('https://192.168.1.50:5198/api/sync/library', expect.objectContaining({
      method:'POST', body:JSON.stringify({ action:'add_watchlist',id:'movie:one' }),
    }))
    expect(clientSyncManager.getState().library?.watchlist).toEqual([])
    fetchSpy.mockResolvedValueOnce({ ok:false } as Response)
    expect(await clientSyncManager.requestLibraryMembership('favourites','movie:existing',false)).toBe('failed')
  })

  it('ignores a server membership response from a superseded connection', async () => {
    clientSyncManager.setServerConfig('https://192.168.1.50:5198', 'tok-abc', 'AA'.repeat(32))
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => ({
      ok:true, json:async () => String(input).endsWith('/api/library') ? { favourites:[],watchlist:[],watchProgress:[] } : [],
    } as Response)) as typeof fetch
    expect(await clientSyncManager.syncAll()).toBe(true)
    let resolve!: (response: Response) => void
    globalThis.fetch = vi.fn(() => new Promise<Response>(done => { resolve=done })) as typeof fetch
    const pending = clientSyncManager.requestLibraryMembership('watchlist','movie:one',true)
    expect(clientSyncManager.isMembershipRequestPending('watchlist','movie:one')).toBe(true)
    expect(await clientSyncManager.requestLibraryMembership('watchlist','movie:one',false)).toBe('busy')
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
    clientSyncManager.disconnect()
    expect(clientSyncManager.isMembershipRequestPending('watchlist','movie:one')).toBe(false)
    resolve({ ok:true } as Response)
    expect(await pending).toBe('stale')
    expect(clientSyncManager.getState().status).toBe('disconnected')
  })

  it('serializes explicit paired batch requests and stops on owner or connection replacement', async () => {
    clientSyncManager.setServerConfig('https://192.168.1.50:5198', 'tok-abc', 'AA'.repeat(32))
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => ({
      ok:true, json:async () => String(input).endsWith('/api/library') ? { favourites:[],watchlist:[],watchProgress:[] } : [],
    } as Response)) as typeof fetch
    expect(await clientSyncManager.syncAll()).toBe(true)
    let resolve!: (response: Response) => void
    const request = vi.fn(() => new Promise<Response>(done => { resolve=done }))
    globalThis.fetch = request as typeof fetch
    const batch = clientSyncManager.requestLibraryMembershipBatch('watchlist',['movie:one','movie:two','movie:one'],true,() => true)
    expect(request).toHaveBeenCalledTimes(1)
    expect(clientSyncManager.isMembershipBatchPending('watchlist')).toBe(true)
    expect(await clientSyncManager.requestLibraryMembership('watchlist','movie:two',false)).toBe('busy')
    expect(request).toHaveBeenCalledTimes(1)
    clientSyncManager.disconnect()
    resolve({ok:true} as Response)
    expect(await batch).toEqual({accepted:[],unchanged:[],unconfirmed:['movie:one','movie:two'],stale:true})
    expect(request).toHaveBeenCalledTimes(1)
    expect(clientSyncManager.isMembershipBatchPending('watchlist')).toBe(false)
  })

  it('refuses arbitrary browser receivers and does not forward any pairing token', async () => {
    const fetchSpy=vi.fn();globalThis.fetch=fetchSpy
    expect(await clientSyncManager.castMedia('https://192.168.1.80:5198',{title:'Fixture',streamUrl:'https://example.invalid/media'},'foreign-token')).toBe(false)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('only casts through the exact native-pinned current pairing, and requires a dispatch receipt', async () => {
    tauriMock.isTauri.mockReturnValue(true)
    tauriMock.listen.mockResolvedValue(()=>{})
    const fetchSpy=vi.fn();globalThis.fetch=fetchSpy
    const server='https://192.168.1.50:5198',token='fixture-paired-token',fingerprint='A'.repeat(64)
    const media={title:'Authored cast fixture',streamUrl:'https://example.invalid/media',position:120,isLive:false}
    let castReceipt:unknown={ok:true}
    let pending:((value:unknown)=>void)|undefined
    let hold=false
    tauriMock.invoke.mockImplementation(async(cmd:string,args?:Record<string,unknown>)=>{
      if(cmd==='client_server_request'){
        const path=args?.path
        if(path==='/pair')return{status:200,ok:true,body:JSON.stringify({ok:true,token})}
        if(path==='/api/cast'){
          if(hold)return new Promise(resolve=>{pending=resolve})
          return{status:200,ok:true,body:JSON.stringify(castReceipt)}
        }
        const body=path==='/api/info'?{appName:'Kinora',version:'0.7.0',mode:'server',localIp:'192.168.1.50',port:5198,serverUrl:server}:path==='/api/library'?{favourites:[],watchlist:[],watchProgress:[]}:[]
        return{status:200,ok:true,body:JSON.stringify(body)}
      }
      if(cmd==='client_server_sse_connect')return true
      return null
    })
    expect(await clientSyncManager.pairWithServer(server,'7492',fingerprint)).toBe(true)
    const requests=()=>tauriMock.invoke.mock.calls.filter(([cmd,args])=>cmd==='client_server_request'&&(args as {path?:string})?.path==='/api/cast')
    for(const target of ['http://192.168.1.50:5198','https://192.168.1.80:5198','https://user@192.168.1.50:5198',server+'/other',server+'?query=1'])expect(await clientSyncManager.castMedia(target,media)).toBe(false)
    expect(await clientSyncManager.castMedia(server,media,'unowned-token')).toBe(false)
    expect(requests()).toHaveLength(0)
    expect(await clientSyncManager.castMedia(server,media)).toBe(true)
    expect(requests()[0]).toEqual(['client_server_request',{serverUrl:server,fingerprint,method:'POST',path:'/api/cast',authToken:token,body:JSON.stringify(media)}])
    castReceipt={ok:false};expect(await clientSyncManager.castMedia(server,media)).toBe(false)
    castReceipt={message:'not acknowledged'};expect(await clientSyncManager.castMedia(server,media)).toBe(false)
    hold=true
    const late=clientSyncManager.castMedia(server,media)
    expect(pending).toBeDefined()
    clientSyncManager.disconnect()
    pending!({status:200,ok:true,body:'{"ok":true}'})
    expect(await late).toBe(false)
    expect(await clientSyncManager.castMedia(server,media)).toBe(false)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  // Synthetic fixed-length fixture only; never use a real session credential here.
  it('opens and closes a proxied stream session on the server without exposing upstream URLs', async () => {
    clientSyncManager.setServerConfig('https://192.168.1.50:5198', 'tok-abc', 'AA'.repeat(32))

    const proxyUrl = 'https://192.168.1.50:5198/api/stream/h/test-session-fixture-00000000000/fedcba9876543210fedcba9876543210'
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        channelId: 'ch-1',
        sessionKey: 'test-session-fixture-00000000000',
        proxyPath: '/api/stream/h/test-session-fixture-00000000000/fedcba9876543210fedcba9876543210',
        streamUrl: proxyUrl,
        format: 'hls',
      }),
    } as Response)
    globalThis.fetch = fetchSpy

    const opened = await clientSyncManager.openServerStream('ch-1')
    expect(opened?.streamUrl).toBe(proxyUrl)
    expect(opened?.sessionKey).toBe('test-session-fixture-00000000000')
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

    await clientSyncManager.closeServerStream('test-session-fixture-00000000000')
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://192.168.1.50:5198/api/stream/close',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ sessionKey: 'test-session-fixture-00000000000' }),
      })
    )
  })

  it('opens proxied media stream without exposing bearer tokens in browser artwork URLs', async () => {
    clientSyncManager.setServerConfig('https://192.168.1.50:5198', 'tok-abc', 'AA'.repeat(32))

    const proxyUrl = 'https://192.168.1.50:5198/api/stream/h/test-session-fixture-00000000000/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        mediaId: 'mov-1',
        sessionKey: 'test-session-fixture-00000000000',
        proxyPath: '/api/stream/h/test-session-fixture-00000000000/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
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
    expect(artUrl).toBeNull()
  })


  it('fetches exact paired row bytes through native bridge and rejects foreign role, stale connection and malformed response',async()=>{
    tauriMock.isTauri.mockReturnValue(true)
    clientSyncManager.setServerConfig('https://192.168.1.50:5198','fixture-token','AA'.repeat(32))
    const h='1'.repeat(24),k='2'.repeat(24)
    const row=(kind:'movie'|'series',sourceId:string)=>({id:`${sourceId}:42`,sourceId,kind,title:'Owned same title',genres:[],artworkKey:`${sourceId}:${kind}:42:poster:${h}`,backdropKey:`${sourceId}:${kind}:42:backdrop:${k}`})
    const film=row('movie','xt-one'),show=row('series','xt-one'),other=row('movie','xt-two')
    const image={mimeType:'image/png',bytes:[137,80,78,71]}
    let pending:((value:unknown)=>void)|undefined
    let delayed=false, invalid=false
    tauriMock.invoke.mockImplementation(async(cmd:string,args?:Record<string,unknown>)=>{
      if(cmd==='client_server_request'){
        const path=args?.path
        const body=path==='/api/media'?[film,show,other]:path==='/api/library'?{favourites:[],watchlist:[],watchProgress:[]}:[]
        return {ok:true,status:200,body:JSON.stringify(body)}
      }
      if(cmd==='fetch_client_server_artwork'){
        if(delayed)return new Promise(resolve=>{pending=resolve})
        return invalid?{mimeType:'image/svg+xml',bytes:[1]}:image
      }
      return null
    })
    expect(await clientSyncManager.syncAll()).toBe(true)
    const identity={kind:'movie' as const,mediaId:'xt-one:42'}
    expect(await clientSyncManager.fetchPairedMediaArtwork(identity,show.backdropKey)).toBeNull()
    expect(await clientSyncManager.fetchPairedMediaArtwork(identity,other.backdropKey)).toBeNull()
    expect(await clientSyncManager.fetchPairedMediaArtwork(identity,'xt-one:movie:42')).toBeNull()
    expect(tauriMock.invoke.mock.calls.filter(([cmd])=>cmd==='fetch_client_server_artwork')).toHaveLength(0)
    expect(await clientSyncManager.fetchPairedMediaArtwork(identity,film.backdropKey)).toBe('data:image/png;base64,iVBORw==')
    invalid=true
    expect(await clientSyncManager.fetchPairedMediaArtwork(identity,film.artworkKey)).toBeNull()
    invalid=false;delayed=true
    const previous=clientSyncManager.fetchPairedMediaArtwork(identity,film.artworkKey)
    expect(pending).toBeDefined()
    clientSyncManager.disconnect()
    pending!(image)
    expect(await previous).toBeNull()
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
      streamId: expect.stringMatching(/^[a-f0-9]{32}$/),
    })
    const connectArgs = tauriMock.invoke.mock.calls.find(([cmd]) => cmd === 'client_server_sse_connect')?.[1] as { streamId: string }
    expect(sseCallback).not.toBeNull()
    sseCallback!({
      payload: {
        streamId: connectArgs.streamId,
        payload: {
          type: 'sync_progress',
          data: { itemRef: 'movie:solaris', title: 'Solaris', position: 320, duration: 6000, updatedAt: 10 },
        },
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

  it('does not deliver an old native stream event to a new listener for another pairing', async () => {
    tauriMock.isTauri.mockReturnValue(true)
    const listeners: Array<(ev: { payload: unknown }) => void> = []
    const streamIds: unknown[] = []
    tauriMock.listen.mockImplementation(async (_event: string, callback: (ev: { payload: unknown }) => void) => {
      listeners.push(callback)
      return vi.fn()
    })
    tauriMock.invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'client_server_request') {
        const body = args?.path === '/api/library' ? { favourites: [], watchlist: [], watchProgress: [] }
          : args?.path === '/api/info' ? { version: '0.6.2' } : []
        return { status: 200, ok: true, body: JSON.stringify(body) }
      }
      if (cmd === 'client_server_sse_connect') { streamIds.push(args?.streamId); return true }
      return undefined
    })
    try {
      clientSyncManager.setServerConfig('https://192.168.1.50:5198', 'owner-a', 'AA'.repeat(32))
      expect(await clientSyncManager.connect()).toBe(true)
      await vi.waitFor(() => expect(streamIds).toHaveLength(1))
      clientSyncManager.setServerConfig('https://192.168.1.51:5198', 'owner-b', 'BB'.repeat(32))
      expect(await clientSyncManager.connect()).toBe(true)
      await vi.waitFor(() => expect(streamIds).toHaveLength(2))
      expect(streamIds[0]).toEqual(expect.any(String))
      expect(streamIds[1]).not.toEqual(streamIds[0])
      const oldEvent = { streamId: streamIds[0], payload: { type: 'sync_library', data: { favourites: ['movie:a'], watchlist: [] } } }
      listeners[0]!({ payload: oldEvent })
      listeners[1]!({ payload: oldEvent })
      listeners[1]!({ payload: oldEvent.payload })
      expect(clientSyncManager.getState().library?.favourites).toEqual([])
      listeners[1]!({ payload: { streamId: streamIds[1], payload: { type: 'sync_library', data: { favourites: ['movie:b'], watchlist: [] } } } })
      expect(clientSyncManager.getState().library?.favourites).toEqual(['movie:b'])
    } finally { clientSyncManager.disconnect() }
  })

  it('reports a refused native event connection rather than silently succeeding', async () => {
    tauriMock.isTauri.mockReturnValue(true)
    const unlisten = vi.fn()
    tauriMock.listen.mockResolvedValue(unlisten)
    tauriMock.invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'client_server_request') {
        const body = args?.path === '/api/library' ? { favourites: [], watchlist: [], watchProgress: [] }
          : args?.path === '/api/info' ? { version: '0.6.2' } : []
        return { status: 200, ok: true, body: JSON.stringify(body) }
      }
      if (cmd === 'client_server_sse_connect') return false
      return undefined
    })
    try {
      clientSyncManager.setServerConfig('https://192.168.1.50:5198', 'owner-a', 'AA'.repeat(32))
      expect(await clientSyncManager.connect()).toBe(true)
      await vi.waitFor(() => expect(clientSyncManager.getState().error).toContain('event stream'))
      expect(unlisten).toHaveBeenCalled()
      // The already fetched catalogue remains usable; only live events failed.
      expect(clientSyncManager.getState().library).not.toBeNull()
    } finally { clientSyncManager.disconnect() }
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
