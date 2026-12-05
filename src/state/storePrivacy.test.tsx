// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProfileProvider } from './profiles'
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
})

function Probe({ onStore }: { onStore: (store: ReturnType<typeof useStore>) => void }) {
  onStore(useStore())
  return <span>ready</span>
}
