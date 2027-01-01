// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, expect, it, vi } from 'vitest'
import { StoreProvider, useStore, type XtreamSource } from '../state/store'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
const native = vi.hoisted(() => ({
  publish: vi.fn(async (_items: Array<{ id: string }>, _generation: number | null) => true),
  inShell: vi.fn(() => false),
  load: vi.fn<() => Promise<unknown>>(async () => null),
  cached: vi.fn<(sourceId: string) => Promise<unknown>>(async () => null),
  connected: vi.fn(async () => true),
  disconnect: vi.fn(async () => {}),
}))
vi.mock('../lib/native', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/native')>(),
  bindRemoteMediaOwner: async (owner: string | null) => owner ? 7 : null,
  updateRemoteMedia: native.publish,
  inNativeShell: native.inShell,
  loadSources: native.load,
  loadXtreamCatalogue: native.cached,
  isXtreamConnected: native.connected,
  disconnectXtream: native.disconnect,
}))

const active: XtreamSource = { id: 'xt-published-a', name: 'Active', addedAt: 1, lastSuccess: 1, movies: 1, series: 0, connected: true, server: null, enabled: true }
const disabled: XtreamSource = { ...active, id: 'xt-published-b', name: 'Disabled', enabled: false }
const offline: XtreamSource = { ...active, id: 'xt-published-c', name: 'Offline', connected: false }
const item = (sourceId: string, name: string) => ({ id: '101', kind: 'movie' as const, sourceId, name, categoryId: 'f', categoryName: 'Documentary', year: 2025, plot: 'Disposable fixture', extension: 'mp4', artworkKey: 'art' })

function ProviderSwitch() {
  const store = useStore()
  const enabled = store.xtreamSources.find(({ id }) => id === active.id)?.enabled !== false
  return <>
    <button type="button" onClick={() => store.toggleXtreamSource(active.id, !enabled)}>Toggle availability</button>
    <button type="button" onClick={() => void store.removeXtreamSource(active.id)}>Remove source</button>
  </>
}

beforeEach(() => {
  vi.clearAllMocks()
  native.publish.mockImplementation(async () => true)
  native.inShell.mockReturnValue(false)
  native.load.mockResolvedValue(null)
  native.cached.mockResolvedValue(null)
  native.connected.mockResolvedValue(true)
  localStorage.clear()
})

it.each(['filter', 'clear'])('publishes the truthful provider snapshot: %s', async (mode) => {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  try {
    const initialXtreamSources = mode === 'filter' ? [active, disabled, offline] : [active]
    const movies = initialXtreamSources.map((source) => item(source.id, source.name))
    await act(async () => root.render(<StoreProvider initialXtreamSources={initialXtreamSources} initialXtreamCatalogue={{ movies, series: [] }}>
      <ProviderSwitch />
    </StoreProvider>))
    const last = () => native.publish.mock.lastCall?.[0].map(({ id }) => id)
    expect(native.publish.mock.lastCall?.[1]).toBe(7)
    expect(last()).toEqual(['xt-published-a:101'])
    if (mode === 'clear') {
      await act(async () => host.querySelector('button')!.click())
      expect(last()).toEqual([])
      await act(async () => host.querySelector('button')!.click())
      expect(last()).toEqual(['xt-published-a:101'])
      await act(async () => host.querySelectorAll('button')[1]!.click())
      expect(native.disconnect).not.toHaveBeenCalled() // Browser-only session hide is not a native removal.
      expect(last()).toEqual([])
    }
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it.each(['config', 'catalogue', 'partial catalogue', 'connection'])('does not replace a last-good server listing when %s restore fails', async (failure) => {
  const lastGood = [{ id: 'xt-existing:550' }]
  let serverFixture = lastGood
  native.publish.mockImplementation(async (items) => {
    serverFixture = items
    return true
  })
  native.inShell.mockReturnValue(true)
  if (failure === 'config') native.load.mockRejectedValueOnce(new Error('temporary source file read failure'))
  else {
    const pending = { ...active, id: 'xt-pending', name: 'Pending' }
    const xtreamSources = failure === 'partial catalogue' ? [active, pending] : [active]
    native.load.mockResolvedValueOnce({ sources: [], guides: [], mappings: [], xtreamSources, notice: null })
    if (failure === 'partial catalogue' || failure === 'connection') native.cached.mockResolvedValueOnce({ movies: [item(active.id, active.name)], series: [] })
    if (failure === 'connection') native.connected.mockRejectedValueOnce(new Error('temporary connection check failure'))
  }
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  try {
    await act(async () => root.render(<StoreProvider><ProviderSwitch /></StoreProvider>))
    expect(native.load).toHaveBeenCalled()
    if (failure !== 'config') expect(native.cached).toHaveBeenCalledWith(active.id)
    if (failure === 'partial catalogue') expect(native.cached).toHaveBeenCalledWith('xt-pending')
    expect(native.publish).not.toHaveBeenCalled()
    expect(serverFixture).toEqual(lastGood)
    if (failure === 'connection') {
      await act(async () => host.querySelector('button')!.click())
      expect(serverFixture).toEqual([])
    }
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it('can replace a last-good server listing with confirmed explicitly empty source settings', async () => {
  native.inShell.mockReturnValue(true)
  native.load.mockResolvedValueOnce({ sources: [], guides: [], mappings: [], xtreamSources: [], notice: null })
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  try {
    await act(async () => root.render(<StoreProvider><ProviderSwitch /></StoreProvider>))
    expect(native.load).toHaveBeenCalled()
    expect(native.publish.mock.lastCall?.[0]).toEqual([])
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})


it('publishes separate exact typed poster and backdrop for same raw ID across movie/series/source',async()=>{
  const host=document.body.appendChild(document.createElement('div')),root=createRoot(host)
  const mirror={...active,id:'xt-published-mirror',name:'Mirror'}
  const h='1'.repeat(24),k='2'.repeat(24)
  const film={...item(active.id,'Owned movie'),artworkKey:`${active.id}:movie:101:poster:${h}`,backdropArtworkKey:`${active.id}:movie:101:backdrop:${k}`}
  const show={...item(active.id,'Owned series'),kind:'series' as const,artworkKey:`${active.id}:series:101:poster:${h}`,backdropArtworkKey:`${active.id}:series:101:backdrop:${k}`}
  const bad={...item(mirror.id,'Other source'),artworkKey:`${mirror.id}:movie:101`,backdropArtworkKey:film.backdropArtworkKey}
  try{
    await act(async()=>root.render(<StoreProvider initialXtreamSources={[active,mirror]} initialXtreamCatalogue={{movies:[film,bad],series:[show]}}><ProviderSwitch/></StoreProvider>))
    expect(native.publish.mock.lastCall?.[0]).toEqual(expect.arrayContaining([
      expect.objectContaining({id:`${active.id}:101`,kind:'movie',artworkKey:film.artworkKey,backdropKey:film.backdropArtworkKey}),
      expect.objectContaining({id:`${active.id}:101`,kind:'series',artworkKey:show.artworkKey,backdropKey:show.backdropArtworkKey}),
      expect.objectContaining({id:`${mirror.id}:101`,kind:'movie',artworkKey:null,backdropKey:null}),
    ]))
    expect(native.publish.mock.lastCall?.[0].every(row=>!('streamUrl' in row))).toBe(true)
  }finally{await act(async()=>root.unmount());host.remove()}
})
