// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProfileProvider, useProfiles } from './profiles'
import { StoreProvider, useStore } from './store'

const native = vi.hoisted(() => ({ updateRemoteLibrary: vi.fn(async () => true) }))
const sync = vi.hoisted(() => ({
  state: {
    status: 'disconnected' as 'disconnected' | 'connected', serverUrl: null, authToken: null, tlsFingerprint: null,
    serverInfo: null, lastSyncTime: null, error: null, sources: [], channels: [], epg: [], media: [],
    library: { favourites: ['movie:remote-only'], watchlist: [], watchProgress: [] },
  },
  toggleLibraryItem: vi.fn(async () => true),
  syncWatchProgress: vi.fn(async () => true),
  removeWatchProgress: vi.fn(async () => true),
}))
vi.mock('../lib/native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/native')>()),
  updateRemoteLibrary: native.updateRemoteLibrary,
}))
vi.mock('../lib/clientSync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/clientSync')>()),
  clientSyncManager: {
    getState: () => ({ status: 'disconnected', serverUrl: null, authToken: null }),
    subscribe: () => () => {},
    connect: vi.fn(async () => false),
  },
  useClientSync: () => ({
    ...sync.state,
    pairWithServer: vi.fn(async () => false), connect: vi.fn(async () => false), disconnect: vi.fn(), syncAll: vi.fn(async () => {}),
    syncWatchProgress: sync.syncWatchProgress, removeWatchProgress: sync.removeWatchProgress,
    toggleLibraryItem: sync.toggleLibraryItem, castMedia: vi.fn(async () => false), resolveStreamUrl: vi.fn(async () => null),
    openServerMediaStream: vi.fn(async () => null), fetchServerArtwork: vi.fn(async () => null),
  }),
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('sample activity privacy', () => {
  let mount: HTMLDivElement
  let root: Root
  let currentStore: ReturnType<typeof useStore> | null

  beforeEach(() => {
    localStorage.clear()
    native.updateRemoteLibrary.mockClear()
    sync.state.status = 'disconnected'
    sync.toggleLibraryItem.mockClear()
    sync.syncWatchProgress.mockClear()
    sync.removeWatchProgress.mockClear()
    currentStore = null
    mount = document.createElement('div')
    document.body.append(mount)
    root = createRoot(mount)
  })

  afterEach(() => {
    act(() => root.unmount())
    mount.remove()
  })

  it('never publishes simulated sample activity through the client sync command', async () => {
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider initialDemo><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(native.updateRemoteLibrary).not.toHaveBeenCalled()
  })

  it('keeps sample history separate from connected client data and never sends sample mutations to it', async () => {
    sync.state.status = 'connected'
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider initialDemo><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    expect(currentStore?.library.favourites).not.toContain('movie:remote-only')

    await act(async () => {
      currentStore?.toggleFavourite('movie:sample')
      currentStore?.toggleWatchlist('movie:sample')
      currentStore?.setWatched(['movie:sample'], true)
      currentStore?.setProgress('movie:sample', 30, 90)
      currentStore?.removeProgress('movie:sample')
    })

    expect(sync.toggleLibraryItem).not.toHaveBeenCalled()
    expect(sync.syncWatchProgress).not.toHaveBeenCalled()
    expect(sync.removeWatchProgress).not.toHaveBeenCalled()
    expect(currentStore?.library.favourites).toContain('movie:sample')
    expect(currentStore?.library.watchlist).toContain('movie:sample')
  })

  it('restores removed history in chronological order without overwriting a newer view', async () => {
    const newer = { ref: 'movie:glasshouse', at: 2000 }
    const older = { ref: 'movie:low-orbit', at: 1000 }
    localStorage.setItem('kinora.demoLibrary.v1', JSON.stringify({ history: [newer, older] }))
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider initialDemo><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })

    await act(async () => { currentStore?.removeHistory('movie:low-orbit') })
    await act(async () => { currentStore?.restoreHistoryItem('movie:low-orbit', older.at) })
    expect(currentStore?.library.history).toEqual([newer, older])

    await act(async () => { currentStore?.restoreHistoryItem('movie:low-orbit', 3000) })
    await act(async () => { currentStore?.restoreHistoryItem('movie:low-orbit', older.at) })
    expect(currentStore?.library.history).toEqual([{ ...older, at: 3000 }, newer])
  })

  it('refuses destructive viewing mutations on a failed write, then preserves history, progress and unrelated lists correctly', async () => {
    const key = 'kinora.library.v2'
    const ref = 'movie:low-orbit'
    const history = [{ ref, at: 1200 }]
    const progress = { [ref]: { pos: 20, dur: 90, at: 1300 } }
    const watchlist = ['movie:glasshouse']
    localStorage.setItem(key, JSON.stringify({ history, progress, watchlist }))
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('Disk refused') })
    try {
      await act(async () => {
        expect(currentStore?.removeHistoryWithUndo(ref)).toEqual({ status: 'storage' })
        expect(currentStore?.clearHistory()).toBe(false)
      })
      expect(currentStore?.library).toMatchObject({ history, progress, watchlist })
      expect(JSON.parse(localStorage.getItem(key) ?? '{}')).toMatchObject({ history, progress, watchlist })
    } finally { write.mockRestore() }

    let undo: (() => 'saved' | 'storage' | 'stale') | undefined
    await act(async () => {
      const result = currentStore!.removeHistoryWithUndo(ref)
      expect(result.status).toBe('saved')
      if (result.status === 'saved') undo = result.undo
    })
    expect(currentStore?.library).toMatchObject({ history: [], progress, watchlist })
    await act(async () => { expect(undo?.()).toBe('saved') })
    expect(currentStore?.library).toMatchObject({ history, progress, watchlist })
    await act(async () => {
      const result = currentStore!.removeHistoryWithUndo(ref)
      if (result.status === 'saved') undo = result.undo
    })
    await act(async () => { expect(currentStore?.clearHistory()).toBe(true) })
    await act(async () => { expect(undo?.()).toBe('stale') })
    expect(JSON.parse(localStorage.getItem(key) ?? '{}')).toMatchObject({ history: [], progress: {}, watchlist })
  })

  it('does not restore removed viewing activity after switching profile away and back', async () => {
    const key = 'kinora.library.v2'
    const guestKey = key + '.guest'
    const ref = 'movie:low-orbit'
    const guestOnly = [{ ref: 'movie:guest-only', at: 900 }]
    localStorage.setItem(key, JSON.stringify({ history: [{ ref, at: 1200 }] }))
    localStorage.setItem(guestKey, JSON.stringify({ history: guestOnly }))
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Owner', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'guest', name: 'Guest', avatarColor: '#10b981', avatarIcon: 'heart', isKids: false, createdAt: 2 },
    ]))
    let switchProfile: ReturnType<typeof useProfiles>['switchProfile'] | undefined
    const ActiveProfileProbe = () => {
      switchProfile = useProfiles().switchProfile
      return null
    }
    await act(async () => {
      root.render(<ProfileProvider><ActiveProfileProbe /><StoreProvider><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    let undo: (() => 'saved' | 'storage' | 'stale') | undefined
    await act(async () => {
      const result = currentStore!.removeHistoryWithUndo(ref)
      if (result.status === 'saved') undo = result.undo
    })
    await act(async () => { switchProfile?.('guest') })
    expect(currentStore?.activeProfile.id).toBe('guest')
    await act(async () => { switchProfile?.('default') })
    expect(currentStore?.activeProfile.id).toBe('default')
    expect(undo?.()).toBe('stale')
    expect(JSON.parse(localStorage.getItem(key) ?? '{}').history).toEqual([])
    expect(JSON.parse(localStorage.getItem(guestKey) ?? '{}').history).toEqual(guestOnly)
  })

  it('does not let an old Home undo replace newer playback or cross profile ownership', async () => {
    const key = 'kinora.library.v2'
    const guestKey = key + '.guest'
    const ref = 'movie:low-orbit'
    const checkpoint = { pos: 20, dur: 90, at: 1300 }
    const guestProgress = { [ref]: { pos: 41, dur: 90, at: 2000 } }
    localStorage.setItem(key, JSON.stringify({ progress: { [ref]: checkpoint } }))
    localStorage.setItem(guestKey, JSON.stringify({ progress: guestProgress }))
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Owner', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'guest', name: 'Guest', avatarColor: '#10b981', avatarIcon: 'heart', isKids: false, createdAt: 2 },
    ]))
    let switchProfile: ReturnType<typeof useProfiles>['switchProfile'] | undefined
    const ActiveProfileProbe = () => {
      switchProfile = useProfiles().switchProfile
      return null
    }
    await act(async () => {
      root.render(<ProfileProvider><ActiveProfileProbe /><StoreProvider><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    let undo: (() => 'saved' | 'storage' | 'stale') | undefined
    await act(async () => {
      const result = currentStore!.removeLocalResumeWithUndo(ref)
      expect(result.status).toBe('saved')
      if (result.status === 'saved') undo = result.undo
    })
    await act(async () => { currentStore!.setProgress(ref, 60, 90) })
    expect(undo?.()).toBe('stale')
    expect(currentStore?.library.progress[ref]?.pos).toBe(60)
    await act(async () => {
      const result = currentStore!.removeLocalResumeWithUndo(ref)
      expect(result.status).toBe('saved')
      if (result.status === 'saved') undo = result.undo
    })
    await act(async () => { switchProfile?.('guest') })
    expect(currentStore?.activeProfile.id).toBe('guest')
    expect(undo?.()).toBe('stale')
    await act(async () => { switchProfile?.('default') })
    expect(undo?.()).toBe('stale')
    expect(JSON.parse(localStorage.getItem(key) ?? '{}').progress).toEqual({})
    expect(JSON.parse(localStorage.getItem(guestKey) ?? '{}').progress).toEqual(guestProgress)
  })

  it('clears only local history and resume points while connected to another library owner', async () => {
    sync.state.status = 'connected'
    const ref = 'movie:elephants-dream'
    localStorage.setItem('kinora.library.v2', JSON.stringify({
      history: [{ ref, at: 1200 }],
      progress: { [ref]: { pos: 20, dur: 90, at: 1300 } },
    }))
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    expect(currentStore?.hasLocalResumePoints(() => true)).toBe(true)
    await act(async () => { expect(currentStore?.clearHistory()).toBe(true) })
    expect(currentStore?.hasLocalResumePoints(() => true)).toBe(false)
    expect(currentStore?.library.favourites).toContain('movie:remote-only')
    expect(sync.removeWatchProgress).not.toHaveBeenCalled()
    expect(sync.toggleLibraryItem).not.toHaveBeenCalled()
  })

  it('reports a failed setup write and retries the same progress durably', async () => {
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    const originalSetItem = localStorage.setItem.bind(localStorage)
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(function (key, value) {
      if (key === 'kinora.onboarding.v2') throw new Error('storage unavailable')
      return originalSetItem(key, value)
    })

    await act(async () => { currentStore?.saveSetupStep('channels') })
    expect(currentStore).toMatchObject({ setupStatus: 'recovery_required', setupRecoveryIssue: 'persistence_failed', setupPersistence: 'failed' })

    write.mockRestore()
    await act(async () => { currentStore?.retrySetupPersistence() })
    expect(currentStore).toMatchObject({ setupStatus: 'in_progress', setupStep: 'channels', setupPersistence: 'durable' })
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}')).toMatchObject({ status: 'in_progress', step: 'channels' })
  })

  it('keeps overlapping setup operation markers independent and stores no source address', async () => {
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })

    await act(async () => {
      expect(currentStore?.beginSetupOperation('playlist-request-1')).toBe(true)
      expect(currentStore?.beginSetupOperation('guide-request-2')).toBe(true)
    })
    expect(currentStore?.setupInterruptedOperations).toEqual([])
    expect(localStorage.getItem('kinora.onboarding.v2')).not.toContain('https://')

    await act(async () => { currentStore?.finishSetupOperation('playlist-request-1') })
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').pendingOperations)
      .toEqual(['guide-request-2'])
    await act(async () => { currentStore?.finishSetupOperation('guide-request-2') })
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').pendingOperations).toEqual([])
  })

  it('removes a deferred requirement when that step is later completed', async () => {
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })

    await act(async () => { currentStore?.saveSetupStep('appearance', { deferred: 'appearance' }) })
    expect(currentStore?.setupUnresolvedRequirements).toContain('appearance')

    await act(async () => { currentStore?.saveSetupStep('appearance') })
    expect(currentStore?.setupUnresolvedRequirements).toContain('appearance')
    expect(currentStore?.setupCompletedSteps).not.toContain('appearance')
    await act(async () => { currentStore?.saveSetupStep('done', { completed: 'appearance' }) })
    expect(currentStore?.setupCompletedSteps).toContain('appearance')
    expect(currentStore?.setupUnresolvedRequirements).not.toContain('appearance')
  })

  it('requires deliberate reset before replacing malformed setup progress', async () => {
    localStorage.setItem('kinora.onboarding.v2', '{damaged')
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    expect(currentStore).toMatchObject({ setupStatus: 'recovery_required', setupRecoveryIssue: 'corrupt_record' })
    expect(localStorage.getItem('kinora.onboarding.v2')).toBe('{damaged')

    expect(currentStore?.setupDone).toBe(false)
    await act(async () => { currentStore?.continueSetupRecovery() })
    expect(currentStore).toMatchObject({ setupDone: true, setupStatus: 'recovery_required', setupRecoveryIssue: 'corrupt_record' })
    expect(localStorage.getItem('kinora.onboarding.v2')).toBe('{damaged')

    await act(async () => { currentStore?.resetSetup() })
    expect(currentStore).toMatchObject({ setupStatus: 'not_started', setupPersistence: 'durable' })
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}')).toMatchObject({ status: 'not_started' })
  })

  it('starts a clean, offerable onboarding record when setup is restarted after a factory reset', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'completed', path: 'easy', step: 'done', interests: ['tv', 'books'],
      completedSteps: ['channels'], pendingOperations: ['guide-import'], unresolvedRequirements: ['guide'],
      startedAt: 1, updatedAt: 2, completedAt: 2, legacyConfigured: true,
    }))
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })

    localStorage.clear()
    await act(async () => { currentStore?.restartSetup() })

    expect(currentStore).toMatchObject({ setupDone: false, setupStatus: 'not_started', setupPath: null, setupStep: 'welcome', setupInterests: [], setupCompletedSteps: [], setupUnresolvedRequirements: [] })
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}')).toMatchObject({
      status: 'not_started', step: 'welcome', legacyConfigured: false, interests: [], completedSteps: [], pendingOperations: [], unresolvedRequirements: [], completedAt: null,
    })
  })
})

function Probe({ onStore }: { onStore: (store: ReturnType<typeof useStore>) => void }) {
  onStore(useStore())
  return <span>ready</span>
}
