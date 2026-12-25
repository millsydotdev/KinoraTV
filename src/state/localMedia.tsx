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
  scanning: Record<string, boolean>
  lastScanResult: LocalScanResult | null
  scanReceipts?: Record<string,LocalScanResult|null>
  loading: boolean
  addLibrary: (name: string, mediaType: LocalLibrary['mediaType'], folderPath: string) => Promise<LocalLibrary | null>
  removeLibrary: (id: string) => Promise<boolean>
  scanLibrary: (id: string) => Promise<LocalScanResult | null>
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
  const [scanning, setScanning] = useState<Record<string, boolean>>({})
  const [lastScanResult, setLastScanResult] = useState<LocalScanResult | null>(null)
  const [scanReceipts,setScanReceipts]=useState<Record<string,LocalScanResult|null>>({})
  const recordScan=(id:string,result:LocalScanResult|null):LocalScanResult|null=>{
    const checked=result&&result.libraryId===id&&Number.isSafeInteger(result.itemsIndexed)&&result.itemsIndexed>=0&&Number.isSafeInteger(result.itemsRemoved)&&result.itemsRemoved>=0&&Array.isArray(result.errors)&&result.errors.every(error=>typeof error==='string')?result:null
    if(mounted.current){setScanReceipts(prev=>({...prev,[id]:checked}));setLastScanResult(checked)}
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
    try {
      const summary = await getStorageVolumesInfo()
      if (mounted.current && generation === storageGeneration.current && summary) {
        setStorageSummary(summary)
      }
    } catch {
      // Storage inspection fallback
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
    async (name: string, mediaType: LocalLibrary['mediaType'], folderPath: string): Promise<LocalLibrary | null> => {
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
        saved = await saveLocalLibrary(newLib)
      } catch {
        return null
      }
      if(saved?.id===newLib.id&&saved.mediaType===mediaType&&saved.name===name&&Array.isArray(saved.folders)&&saved.folders.length===1&&typeof saved.folders[0]==='string'&&saved.folders[0].trim()) {
        setLibraries((prev) => [...prev.filter((l) => l.id !== newLib.id), saved])
        libraryGeneration.current++
        // Initial scan is the same owned operation as manual Scan Now.
        setScanning(prev=>({...prev,[newLib.id]:true}))
        beginCatalogueMutation()
        void scanLocalLibrary(newLib.id).then(res=>recordScan(newLib.id,res)).catch(()=>recordScan(newLib.id,null)).finally(async()=>{
          await endCatalogueMutation();if(mounted.current)setScanning(prev=>({...prev,[newLib.id]:false}))
        })
        return saved
      }
      await reloadAll()
      return null
    },
    [beginCatalogueMutation, endCatalogueMutation,reloadAll],
  )

  const removeLibrary = useCallback(async (id: string): Promise<boolean> => {
    beginCatalogueMutation()
    try {
      const ok = await deleteLocalLibrary(id)
      if (!ok) return false
      setLibraries((prev) => prev.filter((l) => l.id !== id))
      setScanReceipts(prev=>{const next={...prev};delete next[id];return next})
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
    async (id: string): Promise<LocalScanResult | null> => {
      setScanning((prev) => ({ ...prev, [id]: true }))
      beginCatalogueMutation()
      try {
        const res = await scanLocalLibrary(id)
        return recordScan(id,res)
      } catch {recordScan(id,null);return null}
      finally {
        await endCatalogueMutation()
        setScanning((prev) => ({ ...prev, [id]: false }))
      }
    },
    [beginCatalogueMutation, endCatalogueMutation],
  )

  const scanAllLibraries = useCallback(async () => {
    for (const lib of libraries) {
      await scanLibrary(lib.id)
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
