import { formatStorageBytes as formatBytes } from '../lib/storageBytes'
import { nextOnboardingWorkflowStep } from '../lib/onboardingWorkflow'
import { useEffect, useLayoutEffect, useRef, useState, useId } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useLocalMedia } from '../state/localMedia'
import { Icon } from '../components/Icon'
import { Dialog } from '../components/Dialog'
import { LocalMediaArt } from '../components/Tiles'
import { LocalVideoIndexStatus } from '../components/LocalVideoIndexStatus'
import { PersonalPhotos } from '../components/PersonalPhotos'
import { useToast } from '../components/Toast'
import { useBackgroundTasks } from '../components/BackgroundTaskCenter'
import { inNativeShell, type LocalLibrary } from '../lib/native'
import { useStore } from '../state/store'
import { useProfiles } from '../state/profiles'
import { localScanTimeLabel, localFolderPathLabel, localIndexPresentation } from '../lib/localSourcePresentation'
import { useProfileFeedbackOwner } from '../lib/useProfileFeedbackOwner'
import './LocalMediaTab.css'

export const LOCAL_FOLDER_SOURCES = '/sources?section=local-folders'


function folderName(path: string): string {
  const parts = path.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] ?? ''
}

export function LocalMediaTab({ manageFolders = false }: { manageFolders?: boolean } = {}) {
  const store = useStore()
  const location = useLocation()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedOnboarding = searchParams.get('onboarding') === 'films'
  const fromOnboarding = manageFolders && requestedOnboarding
  const canAccessFolders = inNativeShell()
  const profileAuthority=useProfiles()
  const canRevealFolderPaths=manageFolders&&canAccessFolders&&!store.isKidsMode&&
    profileAuthority.activeProfile.id===store.activeProfile.id&&profileAuthority.isProfileOwnershipCurrent()
  const setupProgressRef = useRef({ profileId: store.activeProfile.id, status: store.setupStatus, step: store.setupStep, path: store.setupPath, interests: store.setupInterests })
  const activeProfileIdRef = useRef(store.activeProfile.id)
  const mountedRef = useRef(true)
  const pickerRunning = useRef(false)
  const pickerPathVersion = useRef(0)
  setupProgressRef.current = { profileId: store.activeProfile.id, status: store.setupStatus, step: store.setupStep, path: store.setupPath, interests: store.setupInterests }
  activeProfileIdRef.current = store.activeProfile.id
  const {
    libraries,
    catalogue,
    catalogueStatus,
    catalogueHasReceipt,
    librariesStatus,
    refreshCatalogue,
    storageSummary,
    scanning,
    lastScanResult,
    scanReceipts,
    addLibrary,
    removeLibrary,
    scanLibrary,
    chooseFolder,
    refreshStorage,
  } = useLocalMedia()

  const indexSummary=localIndexPresentation(catalogue,catalogueStatus,librariesStatus,catalogueHasReceipt)
  const toast = useToast()
  const captureFeedbackOwner = useProfileFeedbackOwner()
  const { startTask, completeTask, failTask, unconfirmTask } = useBackgroundTasks()
  const [addModalOpen, setAddModalOpen] = useState(false)
  const [addType, setAddType] = useState<LocalLibrary['mediaType']>('movies')
  const [addName, setAddName] = useState('')
  const [addPath, setAddPath] = useState('')
  const [adding, setAdding] = useState(false)
  const [pickerPending, setPickerPending] = useState(false)
  const [pickerNotice, setPickerNotice] = useState('')
  const addOperation=useRef<symbol|null>(null)
  const profileEpoch=profileAuthority.getProfileOwnershipSnapshot()?.epoch??null
  const addViewOwner=JSON.stringify([profileAuthority.activeProfile.id,profileAuthority.activeProfile.createdAt,profileEpoch,location.pathname,manageFolders])
  const addView=useRef(addViewOwner)
  useLayoutEffect(()=>{
    if(addView.current===addViewOwner)return
    addView.current=addViewOwner
    addOperation.current=null
    pickerPathVersion.current++
    setAdding(false);setAddModalOpen(false);setAddName('');setAddPath('');setPickerNotice('')
  },[addViewOwner])
  const musicCounts = new Map<string, number>()
  const videoCounts=new Map<string,number>()
  for(const item of [...catalogue.movies,...catalogue.series])videoCounts.set(item.libraryId,(videoCounts.get(item.libraryId)??0)+1)
  for (const song of catalogue.music ?? []) {
    musicCounts.set(song.libraryId, (musicCounts.get(song.libraryId) ?? 0) + 1)
  }
  const [activeMediaFilter, setActiveMediaFilter] = useState<'all' | 'movies' | 'tv'>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [expandedSeriesId, setExpandedSeriesId] = useState<string | null>(null)
  const [removeTarget, setRemoveTarget] = useState<LocalLibrary | null>(null)

  const nameId = useId()
  const pathId = useId()

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false; addOperation.current=null; pickerPathVersion.current++ }
  }, [])

  useEffect(() => {
    const routeState = location.state as { selectedFolder?: unknown } | null
    const selectedFolder = typeof routeState?.selectedFolder === 'string' ? routeState.selectedFolder : ''
    const requestedAdd = searchParams.get('addFolder') === '1' || Boolean(selectedFolder)
    if (!manageFolders) {
      if (!requestedAdd && !requestedOnboarding) return
      const next = new URLSearchParams({ section: 'local-folders' })
      if (requestedAdd) next.set('addFolder', '1')
      if (requestedOnboarding) next.set('onboarding', 'films')
      if (searchParams.get('mediaType') === 'music') next.set('mediaType', 'music')
      navigate(`/sources?${next}`, { replace: true, state: selectedFolder ? { selectedFolder } : null })
      return
    }
    if (!requestedAdd) return
    if (canAccessFolders) setAddModalOpen(true)
    if (canAccessFolders && selectedFolder) {
      pickerPathVersion.current++
      setAddPath(selectedFolder)
      const name = folderName(selectedFolder)
      if (name) setAddName((current) => current || name)
    }
    const next = new URLSearchParams(searchParams)
    if (canAccessFolders && next.get('mediaType') === 'music' && !fromOnboarding) setAddType('music')
    next.delete('addFolder')
    next.delete('mediaType')
    if (selectedFolder) {
      const query = next.toString()
      navigate(`${location.pathname}${query ? `?${query}` : ''}`, { replace: true, state: null })
    } else {
      setSearchParams(next, { replace: true })
    }
  }, [canAccessFolders, fromOnboarding, location, manageFolders, navigate, requestedOnboarding, searchParams, setSearchParams])

  const completeOnboardingStep = (requestProfileId: string) => {
    const current = setupProgressRef.current
    if (fromOnboarding && mountedRef.current && current.profileId === requestProfileId && current.status === 'paused' && current.step === 'films') {
      store.saveSetupStep(nextOnboardingWorkflowStep(current.path, current.interests, current.step), { completed: 'films' })
    }
  }

  const closeFolderForm = () => {
    addOperation.current=null
    setAdding(false)
    pickerPathVersion.current++
    setPickerNotice('')
    setAddModalOpen(false)
  }

  const handleBrowseFolder = async () => {
    if (!canAccessFolders || pickerRunning.current || adding) return
    const ownerCurrent=captureFeedbackOwner()
    if(!ownerCurrent()||profileAuthority.activeProfile.id!==store.activeProfile.id)return
    pickerRunning.current = true
    setPickerNotice('')
    setPickerPending(true)
    const version = pickerPathVersion.current
    const profile = activeProfileIdRef.current
    const isCurrent = () => mountedRef.current && ownerCurrent() && version === pickerPathVersion.current && profile === activeProfileIdRef.current
    try {
      const result = await chooseFolder(addPath || undefined)
      if (!isCurrent()) return
      if (result.status === 'selected') {
        setAddPath(result.path)
        const name = folderName(result.path)
        if (name) setAddName((current) => current || name)
      } else if (result.status === 'unsupported') {
        setPickerNotice('Choose local media folders in the Kinora desktop app. Browsers cannot grant Kinora access to arbitrary folders.')
      }
    } catch {
      if (isCurrent()) setPickerNotice('Could not open the folder picker. Enter a folder path manually or retry Browse.')
    } finally {
      pickerRunning.current = false
      if (mountedRef.current) setPickerPending(false)
    }
  }

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canAccessFolders || !addModalOpen || addOperation.current) return
    const ownerCurrent=captureFeedbackOwner()
    if(!ownerCurrent()||profileAuthority.activeProfile.id!==store.activeProfile.id)return
    if (!addPath.trim()) {
      toast('Please provide a valid folder path.')
      return
    }
    const finalName = addName.trim() || (addType === 'movies' ? 'Movies' : addType === 'tv' ? 'TV Shows' : 'Music')
    const requestProfileId = store.activeProfile.id
    const token=Symbol('local-library-add')
    addOperation.current=token
    const current=()=>mountedRef.current&&addOperation.current===token&&addView.current===addViewOwner&&ownerCurrent()
    let scanDispatched=false
    pickerPathVersion.current++
    setAdding(true)
    try {
      const created = await addLibrary(finalName, addType, addPath.trim(), {
        current,
        beginInitialScan: library=>{
          if(!current())return null
          const taskId=startTask(`Scanning ${library.name}`, 'Indexing local media files', undefined, 'profile', 'local-scan')
          return {
            dispatched:()=>{scanDispatched=true},
            declined:()=>unconfirmTask(taskId,'Initial scan was not submitted. Use Scan Now in Local folders if needed.'),
            settled:result=>{
              if(result&&result.errors.length===0)completeTask(taskId,`${result.itemsIndexed} indexed, ${result.itemsRemoved} removed`)
              else if(result)failTask(taskId,'Initial scan incomplete. Previously indexed media was kept.')
              else unconfirmTask(taskId,'Kinora received no confirmed initial scan result. Check Local folders before retrying.')
            },
          }
        },
      })
      if(!current())return
      if (created) {
        completeOnboardingStep(requestProfileId)
        if(!current())return
        toast(scanDispatched ? `Added library "${finalName}". Initial scan requested; follow progress in Background tasks.`
          : `Added library "${finalName}". Initial scan was not submitted. Use Scan Now when ready.`)
        if(!current())return
        closeFolderForm()
        setAddName('')
        setAddPath('')
      } else {
        toast('Failed to save library. Ensure the folder is accessible and does not overlap another library for the same media family.')
      }
    } catch {
      if(current())toast('The folder connection could not be confirmed. Check Local folders before retrying.')
    } finally {
      if(addOperation.current===token&&current()){
        addOperation.current=null
        setAdding(false)
      }
    }
  }

  const handleScan = async (lib: LocalLibrary) => {
    if (!canAccessFolders) return
    const feedbackIsCurrent = captureFeedbackOwner()
    if (!feedbackIsCurrent()) return
    const taskId = startTask(`Scanning ${lib.name}`, 'Indexing local media files', undefined, 'profile', 'local-scan')
    if(!feedbackIsCurrent()){
      unconfirmTask(taskId,'Scan was not submitted because the originating profile changed.')
      return
    }
    try {
      const pending=scanLibrary(lib.id,feedbackIsCurrent)
      if(feedbackIsCurrent())toast(`Scan requested for "${lib.name}".`)
      const res = await pending
      if (res && res.errors.length > 0) {
        const note = lib.mediaType === 'music'
          ? 'Music scan incomplete. Previously indexed tracks were kept.'
          : 'Video scan incomplete. Previously indexed titles were kept.'
        failTask(taskId, note)
        if (feedbackIsCurrent()) toast(note)
      } else if (res) {
        completeTask(taskId, `${res.itemsIndexed} indexed, ${res.itemsRemoved} removed`)
        if (feedbackIsCurrent()) toast(`Scan complete: ${res.itemsIndexed} indexed, ${res.itemsRemoved} removed.`)
      } else {
        unconfirmTask(taskId, 'Kinora received no confirmed scan result. Check the current local index before retrying.')
        if (feedbackIsCurrent()) toast('The scan outcome could not be confirmed. Check Local folders before retrying.')
        return
      }
    } catch {
      failTask(taskId, 'Local scan did not complete. Try Scan Now again.')
      if (feedbackIsCurrent()) toast(`Could not scan "${lib.name}".`)
      return
    }
    await refreshStorage()
  }

  const handleRemove = (lib: LocalLibrary) => {
    setRemoveTarget(lib)
  }

  const confirmRemove = async () => {
    if (!removeTarget) return
    const target = removeTarget
    setRemoveTarget(null)
    const ok = await removeLibrary(target.id)
    if (ok) {
      toast(`Disconnected "${target.name}".`)
    } else {
      toast(`Could not disconnect "${target.name}". Your library is still configured.`)
    }
  }

  const hasIndexedVideo = catalogue.movies.length > 0 || catalogue.series.length > 0
  const canCheckVideoIndex = canAccessFolders && !store.isKidsMode
  const showCounts = catalogueHasReceipt || hasIndexedVideo
  const filteredMovies = catalogue.movies.filter((m) => {
    if (activeMediaFilter === 'tv') return false
    if (!searchQuery) return true
    const q = searchQuery.toLowerCase()
    return m.title.toLowerCase().includes(q) || (m.year && m.year.toString().includes(q))
  })

  const filteredSeries = catalogue.series.filter((s) => {
    if (activeMediaFilter === 'movies') return false
    if (!searchQuery) return true
    const q = searchQuery.toLowerCase()
    return s.title.toLowerCase().includes(q) || (s.year && s.year.toString().includes(q))
  })

  return (
    <div className="local-media-tab">
      {fromOnboarding && <Link className="btn btn-secondary btn-small" to="/setup">{store.setupStep === 'done' ? 'Return to setup review' : 'Return to setup'}</Link>}
      {!canAccessFolders && <p className="muted" role="note">Local folder access requires the Kinora desktop app. A browser cannot grant access to arbitrary folders.{fromOnboarding && ' Return to setup to continue without a local folder.'}</p>}
      {!manageFolders && !requestedOnboarding && <PersonalPhotos key={store.activeProfile.id} />}
      {/* STORAGE OVERVIEW HUD */}
      {storageSummary && (
        <section className="storage-overview-card" aria-label="System Storage Overview">
          {librariesStatus==='unavailable'||librariesStatus==='checking' ? (
            <div className="storage-stat-group">
              <span className="storage-stat-icon"><Icon name="hardDrive" size={24} /></span>
              <div><h3 className="storage-stat-title">{librariesStatus==='checking'?'Checking media volumes…':'Media volume ownership could not be verified'}</h3>
              <p className="storage-stat-sub">Storage details require checked local folder definitions.</p></div>
            </div>
          ) : storageSummary.totalDiskBytes <= 0 ? (
            <div className="storage-overview-head">
              <div className="storage-stat-group">
                <span className="storage-stat-icon"><Icon name="hardDrive" size={24} /></span>
                <div>
                  <h3 className="storage-stat-title">{libraries.length ? 'Media volume unavailable' : 'No media volumes yet'}</h3>
                  <p className="storage-stat-sub">{libraries.length ? 'Check that a configured media folder is mounted and accessible.' : 'Add a media folder to see the storage it uses.'}</p>
                </div>
              </div>
            </div>
          ) : <>
          <div className="storage-overview-head">
            <div className="storage-stat-group">
              <span className="storage-stat-icon">
                <Icon name="hardDrive" size={24} />
              </span>
              <div>
                <h3 className="storage-stat-title">Storage volumes used by your folders</h3>
                <p className="storage-stat-sub">
                  {storageSummary.volumes.length} filesystem volume(s) containing configured media folders
                </p>
              </div>
            </div>
            <div className="storage-metric-summary">
              <span className="storage-metric-val">
                {formatBytes(storageSummary.availableDiskBytes)} free of {formatBytes(storageSummary.totalDiskBytes)}
              </span>
              <span className="storage-metric-pct">
                {storageSummary.percentUsed.toFixed(1)}% Used
              </span>
            </div>
          </div>

          <div className="storage-bar-track" aria-hidden="true">
            <div
              className="storage-bar-fill"
              style={{ width: `${Math.min(100, Math.max(0, storageSummary.percentUsed))}%` }}
            />
          </div>

          <div className="storage-volumes-grid">
            {storageSummary.volumes.map((vol) => (
              <div key={vol.id} className="storage-volume-pill" title={canRevealFolderPaths?`${vol.label} (${vol.mountPoint})`:undefined}>
                <Icon name="hardDrive" size={14} />
                <span className="vol-mount">{canRevealFolderPaths?vol.mountPoint:'Media volume'}</span>
                <span className="vol-avail">{formatBytes(vol.availableBytes)} free</span>
              </div>
            ))}
            <div className="storage-volume-pill is-indexed">
              <Icon name="film" size={14} />
              <span className="vol-mount">{indexSummary.label}</span>
              {indexSummary.totals&&<span className="vol-avail">
                {formatBytes(indexSummary.totals.bytes)} ({indexSummary.totals.count} {indexSummary.totals.count===1?'title':'titles'})
              </span>}
            </div>
          </div>
          </>}
        </section>
      )}

      {/* LIBRARIES CONTROLS */}
      <section className="local-libraries-section">
        <div className="section-head" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16, marginBottom: 16 }}>
          <div>
            <h2 className="section-title">
              <Icon name="folder" size={20} />
              Local Media Folders
            </h2>
            <p className="section-sub">
              {canAccessFolders ? manageFolders ? 'Manage personal movie, TV and music folders scanned from your drives.' : 'Browse indexed media here. Connect, scan or disconnect folders in Sources.' : 'Saved folder names are shown for reference. Paths are hidden here; use the desktop Sources page to connect or scan a folder.'}
            </p>
          </div>
          {!manageFolders && !store.isKidsMode && <Link className="btn btn-secondary" to={LOCAL_FOLDER_SOURCES}>Manage local folders in Sources</Link>}
          {manageFolders && canAccessFolders && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setAddModalOpen(true)}
              data-testid="add-local-folder-btn"
            >
              <Icon name="plus" size={16} />
              Connect Folder
            </button>
          )}
        </div>

        {libraries.length === 0 && librariesStatus === 'checking' ? (
          <p className="faint" role="status">Checking local folders…</p>
        ) : libraries.length === 0 && librariesStatus === 'unavailable' ? (
          <p className="faint" role="status">Could not check local folders.</p>
        ) : libraries.length === 0 ? (
          <div className="local-empty-card">
            <Icon name="folder" size={36} />
            <h3>{canAccessFolders ? 'No Local Folders Connected' : 'No saved folders'}</h3>
            {manageFolders && canAccessFolders && <>
              <p>
                Connect folders containing your personal movies, TV series or PCM WAV and FLAC music to play them directly
                within Kinora with automatic technical badges, resolution detection, and local artwork.
              </p>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setAddModalOpen(true)}
              >
                <Icon name="plus" size={16} />
                Connect Folder
              </button>
            </>}
          </div>
        ) : (
          <div className="local-libraries-grid">
            {libraries.map((lib) => {
              const isScanning = Boolean(scanning[lib.id])
              const pathLabel=localFolderPathLabel(lib.folders,canRevealFolderPaths)
              return (
                <div key={lib.id} className="local-library-card">
                  <div className="lib-card-top">
                    <span className="lib-type-badge">
                      <Icon name={lib.mediaType === 'movies' ? 'film' : lib.mediaType === 'tv' ? 'series' : 'music'} size={14} />
                      {lib.mediaType === 'movies' ? 'Movies' : lib.mediaType === 'tv' ? 'TV Shows' : 'Music'}
                    </span>
                    <span className="lib-last-scan">{canAccessFolders ? localScanTimeLabel(lib.lastScannedAt) : 'Saved path only'}</span>
                  </div>

                  <h3 className="lib-name">{lib.name}</h3>
                  <span className="lib-path" title={pathLabel.title}>
                    {pathLabel.text}
                  </span>
                  {canAccessFolders && (()=>{
                    const count=lib.mediaType==='music'?musicCounts.get(lib.id)??0:videoCounts.get(lib.id)??0
                    const unit=lib.mediaType==='music'?(count===1?'music track':'music tracks'):lib.mediaType==='movies'?(count===1?'movie':'movies'):'TV series'
                    const pendingUnit=lib.mediaType==='music'?'music tracks':lib.mediaType==='movies'?'movies':'TV series'
                    const last=scanReceipts&&Object.hasOwn(scanReceipts,lib.id)?scanReceipts[lib.id]:lastScanResult?.libraryId===lib.id?lastScanResult:undefined
                    return <>
                      {isScanning||catalogueStatus==='checking'?<p className="muted" role="status">Checking indexed {pendingUnit}…</p>:
                        catalogueStatus==='unavailable'||librariesStatus==='unavailable'?<p className="muted" role="status">Could not verify indexed {pendingUnit}.{catalogueHasReceipt?` Last checked: ${count}.`:''}</p>:
                        <p className="muted">{count} {unit} indexed. Rescan after adding new files.</p>}
                      {last===null&&<p role="alert">Scan result was not confirmed. Check the folder and retry.</p>}
                      {last&&last.errors.length>0&&<p role="alert">{lib.mediaType==='music'?'Music scan incomplete. Previously indexed tracks were kept.':'Video scan incomplete. Previously indexed titles were kept.'}</p>}
                    </>
                  })()}

                  {manageFolders && canAccessFolders && <div className="lib-card-actions">
                    {lib.mediaType === 'music' && !store.isKidsMode && catalogueStatus==='ready' && librariesStatus==='ready' && !isScanning && (musicCounts.get(lib.id) ?? 0) > 0 && (
                      <Link className="btn btn-secondary btn-sm" to={`/music?folder=${encodeURIComponent(lib.id)}`}>
                        <Icon name="music" size={14} /> Open Music
                      </Link>
                    )}
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => handleScan(lib)}
                      disabled={isScanning}
                      title="Scan folder for new and updated media files"
                    >
                      <Icon name={isScanning ? 'refresh' : 'search'} size={14} className={isScanning ? 'spin' : ''} />
                      {isScanning ? 'Scanning...' : 'Scan Now'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => handleRemove(lib)}
                      title="Disconnect folder from Kinora"
                    >
                      <Icon name="trash" size={14} />
                      Disconnect
                    </button>
                  </div>}
                </div>
              )
            })}
          </div>
        )}
      </section>

      {/* INDEXED MEDIA CATALOGUE */}
      {!manageFolders && (canCheckVideoIndex || hasIndexedVideo) && (
        <section className="indexed-media-section">
          <div className="indexed-toolbar">
            <div className="filter-chips">
              <button
                type="button"
                className={`chip ${activeMediaFilter === 'all' ? 'is-active' : ''}`}
                onClick={() => setActiveMediaFilter('all')}
              >
                All Video Titles{showCounts ? ' (' + (catalogue.movies.length + catalogue.series.length) + ')' : ''}
              </button>
              <button
                type="button"
                className={`chip ${activeMediaFilter === 'movies' ? 'is-active' : ''}`}
                onClick={() => setActiveMediaFilter('movies')}
              >
                Movies{showCounts ? ' (' + catalogue.movies.length + ')' : ''}
              </button>
              <button
                type="button"
                className={`chip ${activeMediaFilter === 'tv' ? 'is-active' : ''}`}
                onClick={() => setActiveMediaFilter('tv')}
              >
                TV Series{showCounts ? ' (' + catalogue.series.length + ')' : ''}
              </button>
            </div>

            <div className="indexed-search">
              <Icon name="search" size={16} />
              <input
                type="search"
                className="input input-sm"
                placeholder="Filter local titles..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Filter local titles"
              />
            </div>
          </div>

          {canCheckVideoIndex && <LocalVideoIndexStatus scope="library" status={catalogueStatus} hasIndexedVideo={hasIndexedVideo} refresh={refreshCatalogue} />}

          {canCheckVideoIndex && !catalogueHasReceipt && catalogueStatus === 'checking' && (
            <div className="media-group indexed-video-placeholder" aria-hidden="true">
              <div className="group-title indexed-video-placeholder-line" />
              <div className="local-media-grid">
                <div className="local-movie-card">
                  <div className="movie-poster-wrap" />
                  <div className="movie-info">
                    <span className="indexed-video-placeholder-line" />
                    <span className="indexed-video-placeholder-line" />
                  </div>
                </div>
              </div>
            </div>
          )}
          {canCheckVideoIndex && catalogueStatus === 'ready' && !hasIndexedVideo &&
            <p className="faint">No local video titles are indexed.</p>}
          {(catalogueStatus === 'ready' || hasIndexedVideo) && hasIndexedVideo && filteredMovies.length === 0 && filteredSeries.length === 0 &&
            <p className="faint" role="status">No local video titles match {searchQuery.trim() ? 'this search' : 'this filter'}{catalogueStatus !== 'ready' ? ' in the last checked results' : ''}.</p>}

          {/* MOVIES GRID */}
          {filteredMovies.length > 0 && (
            <div className="media-group">
              <h3 className="group-title">
                <Icon name="film" size={18} />
                Indexed Movies ({filteredMovies.length})
              </h3>
              <div className="local-media-grid">
                {filteredMovies.map((movie) => (
                  <div key={movie.id} className="local-movie-card">
                    <div className="movie-poster-wrap">
                      <LocalMediaArt
                        mediaId={movie.id}
                        title={movie.title}
                        year={movie.year}
                        kind="movie"
                        variant="poster"
                        localArtPath={movie.artPath}
                        className="movie-poster"
                      />
                      <div className="movie-poster-overlay">
                        <Link
                          to={`/watch/${encodeURIComponent('local-movie:' + movie.id)}`}
                          className="btn btn-primary btn-sm"
                          title={`Play ${movie.title}`}
                        >
                          <Icon name="play" size={14} /> Play
                        </Link>
                      </div>
                      <span className="local-badge">Local</span>
                      {movie.resolution && (
                        <span className="res-badge">{movie.resolution}</span>
                      )}
                    </div>
                    <div className="movie-info">
                      <strong className="movie-title" title={movie.title}>{movie.title}</strong>
                      <div className="movie-meta">
                        {movie.year && <span>{movie.year}</span>}
                        {movie.edition && <span className="edition-tag">{movie.edition}</span>}
                        <span>{formatBytes(movie.fileSizeBytes)}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* SERIES GRID */}
          {filteredSeries.length > 0 && (
            <div className="media-group">
              <h3 className="group-title">
                <Icon name="series" size={18} />
                Indexed TV Series ({filteredSeries.length})
              </h3>
              <div className="local-series-list">
                {filteredSeries.map((s) => {
                  const totalEpisodes = s.seasons.reduce((acc, sn) => acc + sn.episodes.length, 0)
                  const isExpanded = expandedSeriesId === s.id
                  return (
                    <div key={s.id} className="local-series-card">
                      <div className="series-header-row" onClick={() => setExpandedSeriesId(isExpanded ? null : s.id)}>
                        <div className="series-main-meta">
                          <Icon name="series" size={20} />
                          <div>
                            <strong className="series-title">{s.title}</strong>
                            <span className="series-sub">
                              {s.year ? `${s.year} · ` : ''}{s.seasons.length} Season(s), {totalEpisodes} Episode(s)
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          aria-label={isExpanded ? 'Collapse season details' : 'Expand season details'}
                        >
                          <Icon name={isExpanded ? 'up' : 'down'} size={16} />
                        </button>
                      </div>

                      {isExpanded && (
                        <div className="series-episodes-panel">
                          {s.seasons.map((season) => (
                            <div key={season.seasonNumber} className="season-group">
                              <h4 className="season-heading">Season {season.seasonNumber}</h4>
                              <div className="episodes-list">
                                {season.episodes.map((ep) => (
                                  <div key={ep.id} className="episode-row">
                                    <div className="ep-meta">
                                      <span className="ep-num">E{ep.episodeNumber}</span>
                                      <span className="ep-title">{ep.title || `Episode ${ep.episodeNumber}`}</span>
                                      {ep.resolution && <span className="res-badge">{ep.resolution}</span>}
                                      <span className="ep-size">{formatBytes(ep.fileSizeBytes)}</span>
                                    </div>
                                    <Link
                                      to={`/watch/${encodeURIComponent('local-episode:' + ep.id)}`}
                                      className="btn btn-secondary btn-sm"
                                    >
                                      <Icon name="play" size={12} /> Play
                                    </Link>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {/* ADD LIBRARY MODAL */}
      <Dialog
        open={manageFolders && canAccessFolders && addModalOpen}
        onClose={closeFolderForm}
        title="Connect Local Media Folder"
        footer={
          <>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={closeFolderForm}
              disabled={adding}
            >
              Cancel
            </button>
            <button
              type="submit"
              form="add-local-folder-form"
              className="btn btn-primary"
              disabled={adding || !addPath.trim()}
            >
              {adding ? 'Connecting...' : 'Connect & Scan'}
            </button>
          </>
        }
      >
        <form id="add-local-folder-form" onSubmit={handleAddSubmit} className="add-library-form">
          <p className="modal-description">
            Choose the media family you want this folder to index. Movies and TV use video files; Music uses PCM WAV and FLAC. Kinora reads matching files and artwork without modifying them. Choose a distinct folder for another competing media library.
          </p>

          <div className="form-field">
            <span className="label">Content Type</span>
            <div className="radio-pill-group">
              <button
                type="button"
                className={`pill-btn ${addType === 'movies' ? 'is-selected' : ''}`} aria-pressed={addType==='movies'}
                onClick={() => setAddType('movies')}
              >
                <Icon name="film" size={16} /> Movies
              </button>
              <button
                type="button"
                className={`pill-btn ${addType === 'tv' ? 'is-selected' : ''}`} aria-pressed={addType==='tv'}
                onClick={() => setAddType('tv')}
              >
                <Icon name="series" size={16} /> TV Shows
              </button>
              {!fromOnboarding && <button type="button" aria-pressed={addType === 'music'}
                className={`pill-btn ${addType === 'music' ? 'is-selected' : ''}`} onClick={() => setAddType('music')}>
                <Icon name="music" size={16} /> Music
              </button>}
            </div>
          </div>

          <div className="form-field">
            <label htmlFor={nameId} className="label">Library Name</label>
            <input
              id={nameId}
              type="text"
              className="input"
              placeholder={addType === 'movies' ? 'e.g. Films' : addType === 'tv' ? 'e.g. Drama Series' : 'e.g. Music collection'}
              value={addName}
              onChange={(e) => setAddName(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label htmlFor={pathId} className="label">Media Folder Path</label>
            <div className="input-group">
              <input
                id={pathId}
                type="text"
                className="input"
                placeholder="Enter a folder path"
                value={addPath}
                onChange={(e) => { pickerPathVersion.current++; setPickerNotice(''); setAddPath(e.target.value) }}
                required
              />
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleBrowseFolder}
                aria-disabled={pickerPending || adding}
                aria-busy={pickerPending}
                title="Browse folder via system dialog"
              >
                <Icon name="folder" size={16} /> Browse
              </button>
            </div>
            {pickerPending && <p role="status">Waiting for the folder picker. You can still type a path.</p>}
            {pickerNotice && <p role="alert">{pickerNotice}</p>}
            <p className="input-hint">For a network share, mount it in your operating system first, then choose that folder here.</p>
            <span className="input-hint">
              Choose a folder containing your {addType === 'movies' ? 'films' : addType === 'tv' ? 'TV episodes' : 'PCM WAV or FLAC music'}, or enter its path. Kinora checks that it is available before adding it.
            </span>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={Boolean(removeTarget)}
        onClose={() => setRemoveTarget(null)}
        title="Disconnect Local Folder"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setRemoveTarget(null)}>
              Cancel
            </button>
            <button type="button" className="btn btn-danger" onClick={() => void confirmRemove()}>
              Disconnect Folder
            </button>
          </>
        }
      >
        <p className="muted" style={{ margin: 0 }}>
          Disconnect <strong>{removeTarget?.name}</strong> from Kinora? Your media files on disk will not be deleted.
        </p>
      </Dialog>
    </div>
  )
}
