// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalMediaProvider, useLocalMedia } from './localMedia'

const mocks = vi.hoisted(() => ({
  getLocalLibraries: vi.fn(), saveLocalLibrary: vi.fn(), deleteLocalLibrary: vi.fn(), scanLocalLibrary: vi.fn(),
  checkLocalMediaChanges: vi.fn(), getLocalMediaCatalogue: vi.fn(), getStorageVolumesInfo: vi.fn(), selectLocalMediaFolder: vi.fn(),
  listen: vi.fn(),
}))
vi.mock('../lib/native', () => mocks)
vi.mock('@tauri-apps/api/event', () => ({ listen: mocks.listen }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('LocalMediaProvider and real-time watcher integration', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getLocalLibraries.mockResolvedValue([])
    mocks.getLocalMediaCatalogue.mockResolvedValue({ movies: [], series: [], totalMediaBytes: 0 })
    mocks.getStorageVolumesInfo.mockResolvedValue(null)
    mocks.checkLocalMediaChanges.mockResolvedValue([])
    mocks.listen.mockResolvedValue(() => {})
  })

  it('provides default catalogue and exposes checkForChanges', async () => {
    let capturedState: ReturnType<typeof useLocalMedia> | null = null

    function TestConsumer() {
      capturedState = useLocalMedia()
      return (
        <div data-testid="consumer">
          <span data-testid="movies-count">{capturedState.catalogue.movies.length}</span>
          <span data-testid="libs-count">{capturedState.libraries.length}</span>
          <span data-testid="loading">{String(capturedState.loading)}</span>
        </div>
      )
    }

    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)

    await act(async () => {
      root.render(
        <LocalMediaProvider>
          <TestConsumer />
        </LocalMediaProvider>
      )
    })

    expect(capturedState).toBeTruthy()
    expect(capturedState!.catalogue.movies).toEqual([])
    expect(capturedState!.libraries).toEqual([])
    expect(typeof capturedState!.checkForChanges).toBe('function')

    // Exercise checkForChanges in non-Tauri / test environment (gracefully returns empty list)
    let checkResult: any = null
    await act(async () => {
      checkResult = await capturedState!.checkForChanges()
    })
    expect(Array.isArray(checkResult)).toBe(true)

    await act(async () => {
      root.unmount()
    })
    host.remove()
  })

  it('reports library persistence failures without leaking a rejected promise', async () => {
    mocks.saveLocalLibrary.mockRejectedValueOnce(new Error('disk unavailable'))
    mocks.deleteLocalLibrary.mockRejectedValueOnce(new Error('disk unavailable'))
    let captured: ReturnType<typeof useLocalMedia> | null = null
    function Consumer() { captured = useLocalMedia(); return null }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    await act(async () => { root.render(<LocalMediaProvider><Consumer /></LocalMediaProvider>) })
    let saved: unknown = null
    let removed = true
    await act(async () => { saved = await captured!.addLibrary('Films', 'movies', '/media/films') })
    await act(async () => { removed = await captured!.removeLibrary('library-id') })
    expect(saved).toBeNull()
    expect(removed).toBe(false)
    await act(async () => { root.unmount() })
    host.remove()
  })

  it('retains actual saved folders but admits an initial scan only for the exact current owner and settles the real result',async()=>{
    let captured!:ReturnType<typeof useLocalMedia>
    function Consumer(){captured=useLocalMedia();return null}
    const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
    const saved:import('../lib/native').LocalLibrary[]=[]
    mocks.getLocalLibraries.mockImplementation(async()=>[...saved])
    mocks.saveLocalLibrary.mockReset().mockImplementation(async(library:import('../lib/native').LocalLibrary)=>{saved.push(library);return library})
    mocks.scanLocalLibrary.mockReset()
    let current=false
    const dispatched=vi.fn(),declined=vi.fn(),settled=vi.fn()
    const makeReceipt=()=>({dispatched,declined,settled})
    const begin=vi.fn(makeReceipt)
    try{
      await act(async()=>root.render(<LocalMediaProvider><Consumer/></LocalMediaProvider>))
      await act(async()=>{expect(await captured.addLibrary('Not admitted','movies','/fixture/no',{current:()=>current,beginInitialScan:begin})).toBeNull()})
      expect(mocks.saveLocalLibrary).not.toHaveBeenCalled()
      current=true
      mocks.saveLocalLibrary.mockImplementationOnce(async(library:import('../lib/native').LocalLibrary)=>{saved.push(library);current=false;return library})
      await act(async()=>{expect(await captured.addLibrary('Saved but retired','movies','/fixture/one',{current:()=>current,beginInitialScan:begin})).toEqual(saved[0])})
      expect(begin).not.toHaveBeenCalled();expect(mocks.scanLocalLibrary).not.toHaveBeenCalled()
      expect(captured.libraries.map(l=>l.id)).toContain(saved[0]!.id)
      current=true
      begin.mockImplementationOnce(()=>{current=false;return makeReceipt()})
      await act(async()=>{expect(await captured.addLibrary('Retired in receipt','movies','/fixture/two',{current:()=>current,beginInitialScan:begin})).toEqual(saved[1])})
      expect(declined).toHaveBeenCalledOnce();expect(dispatched).not.toHaveBeenCalled();expect(settled).not.toHaveBeenCalled()
      expect(mocks.scanLocalLibrary).not.toHaveBeenCalled()
      current=true
      let finish!:(value:import('../lib/native').LocalScanResult)=>void
      mocks.scanLocalLibrary.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
      await act(async()=>{expect(await captured.addLibrary('Actual initial scan','movies','/fixture/three',{current:()=>current,beginInitialScan:begin})).toEqual(saved[2])})
      const id=saved[2]!.id
      expect(mocks.scanLocalLibrary).toHaveBeenCalledExactlyOnceWith(id)
      expect(dispatched).toHaveBeenCalledOnce()
      expect(captured.scanning[id]).toBe(true);expect(settled).not.toHaveBeenCalled()
      const result={libraryId:id,itemsIndexed:2,itemsRemoved:0,errors:[],durationMs:20}
      await act(async()=>finish(result))
      expect(settled).toHaveBeenCalledExactlyOnceWith(result)
      expect(captured.scanReceipts?.[id]).toEqual(result);expect(captured.scanning[id]).toBe(false)
      expect(captured.libraries.map(l=>l.id).sort()).toEqual(saved.map(l=>l.id).sort())
    }finally{await act(async()=>root.unmount());host.remove()}
  })

  it('does not clear a fresh manual scan during a declined initial reload, and refuses contradictory partial receipts',async()=>{
    let captured!:ReturnType<typeof useLocalMedia>
    function Consumer(){captured=useLocalMedia();return null}
    const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
    const saved:import('../lib/native').LocalLibrary[]=[]
    mocks.getLocalLibraries.mockImplementation(async()=>[...saved])
    mocks.saveLocalLibrary.mockReset().mockImplementation(async(library:import('../lib/native').LocalLibrary)=>{saved.push(library);return library})
    mocks.scanLocalLibrary.mockReset()
    let current=true
    const dispatched=vi.fn(),declined=vi.fn(),settled=vi.fn()
    const empty={movies:[],series:[],totalMediaBytes:0}
    let reload!:(value:typeof empty)=>void,finish!:(value:import('../lib/native').LocalScanResult)=>void
    try{
      await act(async()=>root.render(<LocalMediaProvider><Consumer/></LocalMediaProvider>))
      mocks.getLocalMediaCatalogue.mockImplementationOnce(()=>new Promise(resolve=>{reload=resolve}))
      await act(async()=>{await captured.addLibrary('Declined initial','movies','/fixture/declined',{
        current:()=>current,beginInitialScan:()=>{current=false;return {dispatched,declined,settled}},
      })})
      expect(declined).toHaveBeenCalledOnce();expect(dispatched).not.toHaveBeenCalled()
      expect(mocks.scanLocalLibrary).not.toHaveBeenCalled()
      const id=saved[0]!.id
      mocks.scanLocalLibrary.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
      let manual!:Promise<import('../lib/native').LocalScanResult|null>
      await act(async()=>{manual=captured.scanLibrary(id)})
      expect(captured.scanning[id]).toBe(true)
      await act(async()=>reload(empty))
      expect(captured.scanning[id]).toBe(true)
      const contradictory={libraryId:id,itemsIndexed:1,itemsRemoved:0,errors:['Authored partial contradiction'],durationMs:20}
      await act(async()=>{finish(contradictory);expect(await manual).toBeNull()})
      expect(captured.scanning[id]).toBe(false);expect(captured.scanReceipts?.[id]).toBeNull()
      current=true
      mocks.scanLocalLibrary.mockImplementationOnce((libraryId:string)=>Promise.resolve({...contradictory,libraryId}))
      await act(async()=>{await captured.addLibrary('Actual initial malformed','movies','/fixture/malformed',{current:()=>current,beginInitialScan:()=>({dispatched,declined,settled})})})
      expect(dispatched).toHaveBeenCalledOnce()
      expect(settled).toHaveBeenCalledExactlyOnceWith(null)
      expect(captured.scanReceipts?.[saved[1]!.id]).toBeNull()
      expect(captured.scanning[saved[1]!.id]).toBe(false)
    }finally{await act(async()=>root.unmount());host.remove()}
  })

  it('retires only the removed folder scan publication, not the actual held native operation',async()=>{
    const library={id:'removed-folder',name:'Authored folder',mediaType:'movies' as const,folders:['/fixture/removed'],lastScannedAt:null,autoScan:true,scanIntervalHours:6}
    let captured!:ReturnType<typeof useLocalMedia>
    function Consumer(){captured=useLocalMedia();return null}
    const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
    mocks.getLocalLibraries.mockResolvedValue([library])
    mocks.scanLocalLibrary.mockReset()
    const result={libraryId:library.id,itemsIndexed:1,itemsRemoved:0,errors:[],durationMs:20}
    let finish!:(value:typeof result)=>void
    try{
      await act(async()=>root.render(<LocalMediaProvider><Consumer/></LocalMediaProvider>))
      await act(async()=>{expect(await captured.scanLibrary(library.id,()=>false)).toBeNull()})
      expect(mocks.scanLocalLibrary).not.toHaveBeenCalled()
      mocks.scanLocalLibrary.mockResolvedValueOnce(result).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
      await act(async()=>{expect(await captured.scanLibrary(library.id,()=>true)).toEqual(result)})
      expect(captured.lastScanResult).toEqual(result);expect(captured.scanReceipts?.[library.id]).toEqual(result)
      let pending!:Promise<import('../lib/native').LocalScanResult|null>
      await act(async()=>{pending=captured.scanLibrary(library.id,()=>true)})
      expect(captured.scanning[library.id]).toBe(true)
      mocks.deleteLocalLibrary.mockResolvedValueOnce(true)
      mocks.getLocalLibraries.mockResolvedValue([])
      await act(async()=>expect(await captured.removeLibrary(library.id)).toBe(true))
      expect(captured.libraries).toEqual([]);expect(captured.lastScanResult).toBeNull()
      expect(captured.scanReceipts?.[library.id]).toBeUndefined()
      // The already submitted device call really settles, but cannot
      // republish the deleted folder or its scan receipt in the UI.
      await act(async()=>{finish(result);expect(await pending).toEqual(result)})
      expect(captured.libraries).toEqual([]);expect(captured.lastScanResult).toBeNull()
      expect(captured.scanReceipts?.[library.id]).toBeUndefined()
      expect(captured.scanning[library.id]).toBeUndefined()
      expect(mocks.scanLocalLibrary).toHaveBeenCalledTimes(2)
    }finally{await act(async()=>root.unmount());host.remove()}
  })

  it('unlistens when asynchronous listener registration finishes after unmount', async () => {
    let finishListen: ((fn: () => void) => void) | null = null
    const unlisten = vi.fn()
    mocks.listen.mockImplementationOnce(() => new Promise((resolve) => { finishListen = resolve }))
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} })
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    await act(async () => { root.render(<LocalMediaProvider><div /></LocalMediaProvider>) })
    await act(async () => { root.unmount() })
    await act(async () => { finishListen?.(unlisten); await Promise.resolve() })
    expect(unlisten).toHaveBeenCalledOnce()
    delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
    host.remove()
  })

  it('fences overlapping native scans before index mutation and admits only the final checked generation', async () => {
    let captured: ReturnType<typeof useLocalMedia> | null = null
    function Consumer(){captured=useLocalMedia();return null}
    const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
    let first!: (value:null)=>void, second!: (value:null)=>void
    let retired!: (value:unknown)=>void
    mocks.scanLocalLibrary.mockReset()
      .mockImplementationOnce(()=>new Promise(resolve=>{first=resolve}))
      .mockImplementationOnce(()=>new Promise(resolve=>{second=resolve}))
    try {
      await act(async()=>root.render(<LocalMediaProvider><Consumer/></LocalMediaProvider>))
      const revision=captured!.catalogueRevision
      mocks.getLocalMediaCatalogue.mockImplementationOnce(()=>new Promise(resolve=>{retired=resolve}))
      let read!:Promise<void>,a!:Promise<unknown>,b!:Promise<unknown>
      await act(async()=>{read=captured!.refreshCatalogue();await Promise.resolve()})
      await act(async()=>{a=captured!.scanLibrary('a');b=captured!.scanLibrary('b');await Promise.resolve()})
      expect(captured!.catalogueStatus).toBe('checking')
      await act(async()=>{retired({movies:[{id:'old'}],series:[],totalMediaBytes:0});await read})
      expect(captured!.catalogueStatus).toBe('checking')
      expect(captured!.catalogueRevision).toBe(revision)
      const reads=mocks.getLocalMediaCatalogue.mock.calls.length
      await act(async()=>{await captured!.refreshCatalogue()})
      expect(mocks.getLocalMediaCatalogue.mock.calls.length).toBe(reads)
      await act(async()=>{first(null);await a})
      expect(captured!.catalogueStatus).toBe('checking')
      mocks.getLocalMediaCatalogue.mockResolvedValueOnce({movies:[{id:'current'}],series:[],totalMediaBytes:0})
      await act(async()=>{second(null);await b})
      expect(captured!.catalogueStatus).toBe('ready')
      expect(captured!.catalogueRevision).toBeGreaterThan(revision)
      expect(captured!.catalogue.movies[0]?.id).toBe('current')
    } finally {await act(async()=>root.unmount());host.remove()}
  })

  it('keeps the latest catalogue when older reload responses arrive later', async () => {
    let resolveOld: ((value: { movies: { id: string }[]; series: []; totalMediaBytes: number }) => void) | null = null
    let resolveNew: ((value: { movies: { id: string }[]; series: []; totalMediaBytes: number }) => void) | null = null
    mocks.getLocalMediaCatalogue
      .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveNew = resolve }))
    let captured: ReturnType<typeof useLocalMedia> | null = null
    function Consumer() { captured = useLocalMedia(); return <div data-testid="movie-id">{captured.catalogue.movies[0]?.id ?? ''}</div> }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    await act(async () => { root.render(<LocalMediaProvider><Consumer /></LocalMediaProvider>); await Promise.resolve() })
    let refreshPromise!: Promise<void>
    await act(async () => { refreshPromise = captured!.refreshCatalogue(); await Promise.resolve() })
    await act(async () => { resolveNew?.({ movies: [{ id: 'new' }], series: [], totalMediaBytes: 0 }); await Promise.resolve() })
    await act(async () => { await refreshPromise })
    await act(async () => { resolveOld?.({ movies: [{ id: 'old' }], series: [], totalMediaBytes: 0 }); await Promise.resolve() })
    expect(host.querySelector('[data-testid="movie-id"]')?.textContent).toBe('new')
    await act(async () => { root.unmount() })
    host.remove()
  })

  it('keeps the last checked music when a later read fails, then accepts a confirmed empty retry', async () => {
    const old = { movies: [], series: [], music: [{ id: 'la_TestOne', libraryId: 'music-fixture', title: 'Owned tone', artist: null, album: null,
      trackNumber: null, durationSecs: 12, streamUrl: 'kstream://localhost/local/la_TestOne/stream' }], totalMediaBytes: 0 }
    const blank = { movies: [], series: [], music: [], totalMediaBytes: 0 }
    mocks.getLocalMediaCatalogue.mockResolvedValueOnce(old).mockRejectedValueOnce(new Error('disposable read refused')).mockResolvedValueOnce(blank)
    let captured: ReturnType<typeof useLocalMedia> | null = null
    function Consumer() { captured = useLocalMedia(); return null }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    try {
      await act(async () => { root.render(<LocalMediaProvider><Consumer /></LocalMediaProvider>) })
      expect(captured!.catalogueStatus).toBe('ready')
      expect(captured!.catalogue.music?.map(item => item.id)).toEqual(['la_TestOne'])
      await act(async () => { await captured!.refreshCatalogue() })
      expect(captured!.catalogueStatus).toBe('unavailable')
      expect(captured!.catalogue.music?.map(item => item.id)).toEqual(['la_TestOne'])
      await act(async () => { await captured!.refreshCatalogue() })
      expect(captured!.catalogueStatus).toBe('ready')
      expect(captured!.catalogue.music).toEqual([])
      expect(mocks.getLocalMediaCatalogue.mock.calls).toEqual(Array.from({ length: 3 }, () => [{ requireReceipt: true }]))
    } finally {
      await act(async () => { root.unmount() })
      host.remove()
    }
  })

  it('distinguishes aggregate limit refusal from an ordinary failure and clears it only on checked retry', async () => {
    const blank = { movies: [], series: [], music: [], totalMediaBytes: 0 }
    mocks.getLocalMediaCatalogue.mockRejectedValueOnce(Object.assign(new Error('limit'), { code: 'too-large' }))
      .mockResolvedValueOnce(blank).mockRejectedValueOnce(new Error('ordinary failure'))
    let captured: ReturnType<typeof useLocalMedia> | null = null
    function Consumer() { captured = useLocalMedia(); return null }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    try {
      await act(async () => { root.render(<LocalMediaProvider><Consumer /></LocalMediaProvider>) })
      expect(captured!.catalogueStatus).toBe('unavailable')
      expect(captured!.catalogueHasReceipt).toBe(false)
      expect(captured!.catalogueLimitExceeded).toBe(true)
      await act(async () => { await captured!.refreshCatalogue() })
      expect(captured!.catalogueStatus).toBe('ready')
      expect(captured!.catalogueLimitExceeded).toBe(false)
      await act(async () => { await captured!.refreshCatalogue() })
      expect(captured!.catalogueStatus).toBe('unavailable')
      expect(captured!.catalogueLimitExceeded).toBe(false)
    } finally {
      await act(async () => { root.unmount() })
      host.remove()
    }
  })

  it('exposes already checked folders and storage while the separate index is pending or refused', async () => {
    const folder = { id: 'owned', mediaType: 'movies', folders: ['/proof/media'], name: 'Owned films',
      lastScannedAt: 1, autoScan: false, scanIntervalHours: 24 }
    const storage = { volumes: [], totalDiskBytes: 100, availableDiskBytes: 90 }
    let failIndex!: (cause: Error) => void
    mocks.getLocalLibraries.mockResolvedValueOnce([folder])
    mocks.getStorageVolumesInfo.mockResolvedValueOnce(storage)
    mocks.getLocalMediaCatalogue.mockImplementationOnce(() => new Promise((_, reject) => { failIndex = reject }))
    let captured: ReturnType<typeof useLocalMedia> | null = null
    function Consumer() { captured = useLocalMedia(); return null }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    try {
      await act(async () => { root.render(<LocalMediaProvider><Consumer /></LocalMediaProvider>) })
      expect(captured!.loading).toBe(true)
      expect(captured!.librariesStatus).toBe('ready')
      expect(captured!.libraries).toEqual([folder])
      expect(captured!.storageSummary).toEqual(storage)
      expect(captured!.catalogueStatus).toBe('checking')
      expect(captured!.catalogueHasReceipt).toBe(false)
      await act(async () => { failIndex(new Error('fixture index refused')) })
      expect(captured!.loading).toBe(false)
      expect(captured!.catalogueStatus).toBe('unavailable')
      expect(captured!.libraries).toEqual([folder])
      await act(async () => { await captured!.refreshCatalogue() })
      expect(captured!.catalogueStatus).toBe('ready')
      expect(captured!.catalogueHasReceipt).toBe(true)
      expect(mocks.getLocalLibraries).toHaveBeenCalledExactlyOnceWith({ requireNativeDurableReceipt: true })
    } finally {
      await act(async () => { root.unmount() })
      host.remove()
    }
  })

  it('distinguishes a confirmed empty storage read from a failed retry and preserves the last summary', async () => {
    const previous = {
      volumes: [{ id: 'fixture-drive', mountPoint: '/fixture', label: 'Fixture drive', totalBytes: 100,
        availableBytes: 60, usedBytes: 40, percentUsed: 40 }],
      totalDiskBytes: 100, availableDiskBytes: 60, usedDiskBytes: 40, percentUsed: 40,
      mediaIndexedBytes: 20, mediaItemCount: 2,
    }
    const empty = {
      volumes: [], totalDiskBytes: 0, availableDiskBytes: 0, usedDiskBytes: 0,
      percentUsed: 0, mediaIndexedBytes: 0, mediaItemCount: 0,
    }
    mocks.getStorageVolumesInfo.mockResolvedValueOnce(previous)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(empty)
    let captured: ReturnType<typeof useLocalMedia> | null = null
    function Consumer() { captured = useLocalMedia(); return null }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    try {
      await act(async () => { root.render(<LocalMediaProvider><Consumer /></LocalMediaProvider>) })
      expect(captured!.storageStatus).toBe('available')
      expect(captured!.storageSummary).toEqual(previous)
      await act(async () => { await captured!.refreshStorage() })
      expect(captured!.storageStatus).toBe('unavailable')
      expect(captured!.storageSummary).toEqual(previous)
      await act(async () => { await captured!.refreshStorage() })
      expect(captured!.storageStatus).toBe('available')
      expect(captured!.storageSummary).toEqual(empty)
    } finally {
      await act(async () => { root.unmount() })
      host.remove()
    }
  })

  it('settles startup loading when one native catalogue request rejects', async () => {
    mocks.getLocalLibraries.mockRejectedValueOnce(new Error('offline'))
    let captured: ReturnType<typeof useLocalMedia> | null = null
    function Consumer() { captured = useLocalMedia(); return <div data-testid="loading">{String(captured.loading)}</div> }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    await act(async () => { root.render(<LocalMediaProvider><Consumer /></LocalMediaProvider>); await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(host.querySelector('[data-testid="loading"]')?.textContent).toBe('false')
    expect(captured!.librariesStatus).toBe('unavailable')
    expect(mocks.getLocalLibraries).toHaveBeenCalledWith({requireNativeDurableReceipt:true})
    await act(async () => { root.unmount() })
    host.remove()
  })
})
