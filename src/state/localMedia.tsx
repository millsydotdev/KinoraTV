import { createContext, useContext, useEffect, useState, useCallback, useRef, type ReactNode } from 'react'
import { registerLocalMediaLookups } from '../data/refs'
import {
  getLocalLibraries,
  saveLocalLibrary,
  deleteLocalLibrary,
  scanLocalLibrary,
  checkLocalMediaChanges,
  getLocalMediaCatalogue,
  getStorageVolumesInfo,
  selectLocalMediaFolder,
  type LocalMediaFolderPickerResult,
  type LocalLibrary,
  type LocalMediaCatalogue,
  type LocalScanResult,
  type StorageVolumesSummary,
} from '../lib/native'

type CatalogueStatus = 'checking' | 'ready' | 'unavailable'

export interface LocalLibraryAddAdmission {
  /** Exact originating form/profile authority, checked before each IPC admission. */
  current: () => boolean
  beginInitialScan: (library: LocalLibrary) => {
    dispatched: () => void
    declined: () => void
    settled: (result: LocalScanResult | null) => void
  } | null
}
export interface LocalMediaState {
  libraries: LocalLibrary[]
  catalogue: LocalMediaCatalogue
  catalogueStatus: CatalogueStatus
  catalogueLimitExceeded?: boolean
  catalogueHasReceipt: boolean
  /** Generation of the exact checked index, including same-path rescans. */
  catalogueRevision: number
  librariesStatus: CatalogueStatus
  /** Generation of the exact checked folder inventory, independent of catalogue reads. */
  librariesRevision: number
  isIndexReceiptCurrent: (catalogueRevision: number, librariesRevision: number) => boolean
  storageSummary: StorageVolumesSummary | null
  storageStatus: 'checking' | 'available' | 'unavailable'
  scanning: Record<string, boolean>
  lastScanResult: LocalScanResult | null
  scanReceipts?: Record<string,LocalScanResult|null>
  loading: boolean
  addLibrary: (name: string, mediaType: LocalLibrary['mediaType'], folderPath: string, admission?: LocalLibraryAddAdmission) => Promise<LocalLibrary | null>
  removeLibrary: (id: string) => Promise<boolean>
  scanLibrary: (id: string, ownerCurrent?:()=>boolean) => Promise<LocalScanResult | null>
  scanAllLibraries: () => Promise<void>
  checkForChanges: () => Promise<LocalScanResult[]>
  chooseFolder: (defaultPath?: string) => Promise<LocalMediaFolderPickerResult>
  refreshStorage: () => Promise<void>
  refreshCatalogue: () => Promise<void>
  refreshLibraries: () => Promise<void>
}

const emptyCatalogue: LocalMediaCatalogue = {
  movies: [],
  series: [],
  totalMediaBytes: 0,
}

const LocalMediaContext = createContext<LocalMediaState | null>(null)

export function LocalMediaProvider({ children }: { children: ReactNode }) {
  const [libraries, setLibraries] = useState<LocalLibrary[]>([])
  const [catalogue, setCatalogue] = useState<LocalMediaCatalogue>(emptyCatalogue)
  const [catalogueStatus, setCatalogueStatus] = useState<CatalogueStatus>('checking')
  const [catalogueLimitExceeded, setCatalogueLimitExceeded] = useState(false)
  const [catalogueHasReceipt, setCatalogueHasReceipt] = useState(false)
  const [catalogueRevision, setCatalogueRevision] = useState(0)
  const [librariesStatus, setLibrariesStatus] = useState<CatalogueStatus>('checking')
  const [librariesRevision, setLibrariesRevision] = useState(0)
  const [storageSummary, setStorageSummary] = useState<StorageVolumesSummary | null>(null)
  const [storageStatus, setStorageStatus] = useState<'checking' | 'available' | 'unavailable'>('checking')
  const [scanning, setScanning] = useState<Record<string, boolean>>({})
  const [lastScanResult, setLastScanResult] = useState<LocalScanResult | null>(null)
  const [scanReceipts,setScanReceipts]=useState<Record<string,LocalScanResult|null>>({})
  const scanTokens=useRef(new Map<string,Set<symbol>>())
  const latestScanToken=useRef(new Map<string,symbol>())
  const beginScan=(id:string)=>{
    const token=Symbol('local-scan');const tokens=scanTokens.current.get(id)??new Set<symbol>()
    tokens.add(token);scanTokens.current.set(id,tokens);latestScanToken.current.set(id,token)
    if(mounted.current)setScanning(prev=>({...prev,[id]:true}))
    return token
  }
  const endScan=(id:string,token:symbol)=>{
    const tokens=scanTokens.current.get(id)
    if(!tokens?.delete(token))return
    if(tokens.size===0){scanTokens.current.delete(id);if(mounted.current)setScanning(prev=>({...prev,[id]:false}))}
  }
  const recordScan=(id:string,token:symbol,result:LocalScanResult|null):LocalScanResult|null=>{
    const checked=result&&result.libraryId===id&&Number.isSafeInteger(result.itemsIndexed)&&result.itemsIndexed>=0&&Number.isSafeInteger(result.itemsRemoved)&&result.itemsRemoved>=0&&Array.isArray(result.errors)&&result.errors.every(error=>typeof error==='string')&&
      (result.errors.length===0||(result.itemsIndexed===0&&result.itemsRemoved===0))?result:null
    if(mounted.current&&latestScanToken.current.get(id)===token){setScanReceipts(prev=>({...prev,[id]:checked}));setLastScanResult(checked)}
    return checked
  }
  const [loading, setLoading] = useState(true)
  const mounted = useRef(false)
  const reloadGeneration = useRef(0)
  const catalogueGeneration = useRef(0)
  const catalogueMutations = useRef(0)
  const libraryGeneration = useRef(0)
  const storageGeneration = useRef(0)

  // An exact published revision, not a stale rendered status, admits local
  // index-bound actions. A read/mutation starts by advancing its generation.
  const isIndexReceiptCurrent = useCallback((catalogueReceipt: number, librariesReceipt: number) =>
    mounted.current && catalogueMutations.current === 0 && catalogueReceipt > 0 && librariesReceipt > 0 &&
    catalogueGeneration.current === catalogueReceipt && libraryGeneration.current === librariesReceipt, [])

  const refreshLibraries = useCallback(async () => {
    if (!mounted.current) return
    const generation = ++libraryGeneration.current
    setLibrariesStatus('checking')
    try {
      const checked = await getLocalLibraries({ requireNativeDurableReceipt: true })
      if (mounted.current && generation === libraryGeneration.current) {
        setLibraries(checked)
        setLibrariesRevision(generation)
        setLibrariesStatus('ready')
      }
    } catch {
      if (mounted.current && generation === libraryGeneration.current) setLibrariesStatus('unavailable')
    }
  }, [])

  const refreshStorage = useCallback(async () => {
    if (!mounted.current) return
    const generation = ++storageGeneration.current
    setStorageStatus('checking')
    try {
      const summary = await getStorageVolumesInfo()
      if (mounted.current && generation === storageGeneration.current) {
        if (summary) {
          setStorageSummary(summary)
          setStorageStatus('available')
        } else {
          setStorageStatus('unavailable')
        }
      }
    } catch {
      if (mounted.current && generation === storageGeneration.current) setStorageStatus('unavailable')
    }
  }, [])

  const refreshCatalogue = useCallback(async () => {
    if (!mounted.current || catalogueMutations.current > 0) return
    const generation = ++catalogueGeneration.current
    setCatalogueStatus('checking')
    try {
      const cat = await getLocalMediaCatalogue({ requireReceipt: true })
      if (mounted.current && catalogueMutations.current === 0 && generation === catalogueGeneration.current) {
        setCatalogue(cat)
        setCatalogueRevision(generation)
        setCatalogueHasReceipt(true)
        setCatalogueLimitExceeded(false)
        setCatalogueStatus('ready')
      }
    } catch (error) {
      // Retain the last checked title list; a failed read does not establish that it is empty.
      if (mounted.current && catalogueMutations.current === 0 && generation === catalogueGeneration.current) {
        setCatalogueLimitExceeded(Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'too-large'))
        setCatalogueStatus('unavailable')
      }
    }
  }, [])

  const reloadAll = useCallback(async () => {
    if (!mounted.current) return
    const generation = ++reloadGeneration.current
    setLoading(true)
    try {
      // Expose each confirmed result as it arrives. A held index must not hide known folders or storage.
      await Promise.allSettled([refreshLibraries(), refreshCatalogue(), refreshStorage()])
    } finally {
      if (mounted.current && generation === reloadGeneration.current) setLoading(false)
    }
  }, [refreshLibraries, refreshCatalogue, refreshStorage])

  useEffect(() => {
    mounted.current = true
    void reloadAll()
    return () => {
      mounted.current = false
      reloadGeneration.current++
      catalogueGeneration.current++
      libraryGeneration.current++
      storageGeneration.current++
    }
  }, [reloadAll])

  // Real-time filesystem watcher listener for newly added, modified, or removed media
  useEffect(() => {
    let unlisten: (() => void) | undefined
    let disposed = false
    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
      import('@tauri-apps/api/event')
        .then(({ listen }) => {
          listen<LocalScanResult[]>('kinora:local_media_changed', (event) => {
            if (event.payload && event.payload.length > 0) {
              reloadAll()
            }
          })
            .then((fn) => {
              if (disposed) fn()
              else unlisten = fn
            })
            .catch(() => {})
        })
        .catch(() => {})
    }
    return () => {
      disposed = true
      if (unlisten) unlisten()
    }
  }, [reloadAll])

  useEffect(() => {
    registerLocalMediaLookups(
      (id) => catalogue.movies.find((m) => m.id === id),
      (id) => {
        for (const s of catalogue.series) {
          for (const sn of s.seasons) {
            const ep = sn.episodes.find((e) => e.id === id)
            if (ep) return { episode: ep, series: s }
          }
        }
        return undefined
      },
      (id) => catalogue.series.find((s) => s.id === id),
    )
  }, [catalogue])

  // Fence native index mutations before dispatch, including concurrent scans.
  // An otherwise successful read while another scan is in flight is not a current index receipt.
  const beginCatalogueMutation = useCallback(() => {
    catalogueMutations.current++
    catalogueGeneration.current++
    if (mounted.current) setCatalogueStatus('checking')
  }, [])
  const endCatalogueMutation = useCallback(async () => {
    catalogueMutations.current = Math.max(0, catalogueMutations.current - 1)
    if (catalogueMutations.current === 0 && mounted.current) await reloadAll()
  }, [reloadAll])

  const addLibrary = useCallback(
    async (name: string, mediaType: LocalLibrary['mediaType'], folderPath: string, admission?: LocalLibraryAddAdmission): Promise<LocalLibrary | null> => {
      const newLib: LocalLibrary = {
        id: `lib_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        name,
        mediaType,
        folders: [folderPath],
        lastScannedAt: null,
        autoScan: mediaType !== 'music',
        scanIntervalHours: 6,
      }
      let saved: LocalLibrary
      try {
        if (!mounted.current || (admission && !admission.current())) return null
        saved = await saveLocalLibrary(newLib)
      } catch {
        return null
      }
      if(saved?.id===newLib.id&&saved.mediaType===mediaType&&saved.name===name&&Array.isArray(saved.folders)&&saved.folders.length===1&&typeof saved.folders[0]==='string'&&saved.folders[0].trim()) {
        // The device folder was actually saved; do not roll it back if the
        // originating profile or form retired while its native save ran.
        if(mounted.current){
          setLibraries((prev) => [...prev.filter((l) => l.id !== newLib.id), saved])
          libraryGeneration.current++
        }
        if(!mounted.current || (admission && !admission.current())) {
          if(mounted.current)void refreshLibraries()
          return saved
        }
        let receipt:ReturnType<LocalLibraryAddAdmission['beginInitialScan']>|undefined
        try{receipt=admission?.beginInitialScan(saved)}catch{void refreshLibraries();return saved}
        if(admission&&!receipt){void refreshLibraries();return saved}
        // Initial scan is a distinct actual host request. The task receipt
        // admission can itself reenter profile authority; recheck after it.
        beginCatalogueMutation()
        void (async()=>{
          let dispatched=false
          let token:symbol|null=null
          let checked:LocalScanResult|null=null
          try{
            if(!mounted.current||(admission&&!admission.current()))return
            const pending=scanLocalLibrary(newLib.id)
            dispatched=true
            token=beginScan(newLib.id)
            try{receipt?.dispatched()}catch{/* Feedback must not detach the actual scan. */}
            checked=recordScan(newLib.id,token,await pending)
          }catch{if(dispatched&&token)checked=recordScan(newLib.id,token,null)}
          finally{
            try{if(dispatched)receipt?.settled(checked);else receipt?.declined()}
            catch{/* Actual device index receipt is still retained separately. */}
            finally{await endCatalogueMutation();if(token)endScan(newLib.id,token)}
          }
        })()
        return saved
      }
      await reloadAll()
      return null
    },
    [beginCatalogueMutation, endCatalogueMutation,reloadAll,refreshLibraries],
  )

  const removeLibrary = useCallback(async (id: string): Promise<boolean> => {
    beginCatalogueMutation()
    try {
      const ok = await deleteLocalLibrary(id)
      if (!ok) return false
      setLibraries((prev) => prev.filter((l) => l.id !== id))
      latestScanToken.current.delete(id)
      scanTokens.current.delete(id)
      setScanning(prev=>{const next={...prev};delete next[id];return next})
      setScanReceipts(prev=>{const next={...prev};delete next[id];return next})
      setLastScanResult(prev=>prev?.libraryId===id?null:prev)
      setCatalogueStatus('checking')
      setCatalogue((prev) => ({
        ...prev,
        movies: prev.movies.filter((item) => item.libraryId !== id),
        series: prev.series.filter((item) => item.libraryId !== id),
        music: prev.music?.filter((item) => item.libraryId !== id),
      }))
      return true
    } catch { return false }
    finally { await endCatalogueMutation() }
  }, [beginCatalogueMutation, endCatalogueMutation])

  const scanLibrary = useCallback(
    async (id: string, ownerCurrent?:()=>boolean): Promise<LocalScanResult | null> => {
      if(!mounted.current||(ownerCurrent&&!ownerCurrent()))return null
      const token=beginScan(id)
      beginCatalogueMutation()
      try {
        if(!mounted.current||(ownerCurrent&&!ownerCurrent()))return null
        const res = await scanLocalLibrary(id)
        return recordScan(id,token,res)
      } catch(error){recordScan(id,token,null);throw error}
      finally {
        await endCatalogueMutation()
        endScan(id,token)
      }
    },
    [beginCatalogueMutation, endCatalogueMutation],
  )

  const scanAllLibraries = useCallback(async () => {
    for (const lib of libraries) {
      try{await scanLibrary(lib.id)}catch{/* A refused scan must not prevent checking the remaining folders. */}
    }
  }, [libraries, scanLibrary])

  const checkForChanges = useCallback(async (): Promise<LocalScanResult[]> => {
    beginCatalogueMutation()
    try { return await checkLocalMediaChanges() }
    catch { return [] }
    finally { await endCatalogueMutation() }
  }, [beginCatalogueMutation, endCatalogueMutation])

  const chooseFolder = useCallback(async (defaultPath?: string): Promise<LocalMediaFolderPickerResult> => {
    return selectLocalMediaFolder(defaultPath)
  }, [])

  const value: LocalMediaState = {
    libraries,
    catalogue,
    catalogueStatus,
    catalogueLimitExceeded,
    catalogueHasReceipt,
    catalogueRevision,
    librariesStatus,
    librariesRevision,
    isIndexReceiptCurrent,
    storageSummary,
    storageStatus,
    scanning,
    lastScanResult,
    scanReceipts,
    loading,
    addLibrary,
    removeLibrary,
    scanLibrary,
    scanAllLibraries,
    checkForChanges,
    chooseFolder,
    refreshStorage,
    refreshCatalogue,
    refreshLibraries,
  }

  return <LocalMediaContext.Provider value={value}>{children}</LocalMediaContext.Provider>
}

const defaultLocalMediaState: LocalMediaState = {
  libraries: [],
  catalogue: emptyCatalogue,
  catalogueStatus: 'ready',
  catalogueHasReceipt: true,
  catalogueRevision: 0,
  librariesStatus: 'ready',
  librariesRevision: 0,
  isIndexReceiptCurrent: () => false,
  storageSummary: null,
  storageStatus: 'unavailable',
  scanning: {},
  lastScanResult: null,
  loading: false,
  addLibrary: async () => null,
  removeLibrary: async () => false,
  scanLibrary: async () => null,
  scanAllLibraries: async () => {},
  checkForChanges: async () => [],
  chooseFolder: async () => ({ status: 'unsupported' }),
  refreshStorage: async () => {},
  refreshCatalogue: async () => {},
  refreshLibraries: async () => {},
}

export function useLocalMedia(): LocalMediaState {
  const ctx = useContext(LocalMediaContext)
  return ctx || defaultLocalMediaState
}
