import { useBackdropDismiss } from '../lib/useBackdropDismiss'
import { useState, useEffect, useMemo, useRef } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader } from '../components/PageHeader'
import { Icon } from '../components/Icon'
import { useToast } from '../components/Toast'
import { useStore, type XtreamCatalogueState, type XtreamSource } from '../state/store'
import { useLocalMedia } from '../state/localMedia'
import { useProfiles, isProfileStoreMutationAllowed } from '../state/profiles'
import { movies, series } from '../data/catalog'
import { OPEN_MOVIES, OPEN_SERIES } from '../data/openCatalogue'
import { localMovieRef, localSeriesRef, movieRef, seriesRef } from '../data/refs'
import { groupLocalMusic, localAlbumArtworkRef, localArtistArtworkRef, localAlbumSourceLabels } from '../lib/localMusicBrowse'
import { filterKidSafeTitles } from '../lib/kidsMode'
import { inNativeShell, type LocalLibrary, type LocalMediaCatalogue } from '../lib/native'
import {
  listCustomArtworks,
  readCustomArtworkStorage,
  recheckCustomArtworkStorage,
  recoverLegacyCustomArtwork,
  saveCustomArtwork,
  deleteCustomArtwork,
  validateAndProcessImageFile,
  type CustomArtworkRecord,
  type CustomArtworkType,
  type CustomArtworkAspectRatio,
} from '../state/customArtwork'
import './ArtworkLibraryScreen.css'

const ARTWORK_TYPES: { id: CustomArtworkType; label: string; ratio: CustomArtworkAspectRatio }[] = [
  { id: 'album-artwork', label: 'Album Cover', ratio: '1:1' },
  { id: 'artist-artwork', label: 'Artist Portrait', ratio: '1:1' },
  { id: 'channel-logo', label: 'Channel Logo', ratio: '1:1' },
  { id: 'movie-poster', label: 'Movie Poster', ratio: '2:3' },
  { id: 'movie-backdrop', label: 'Movie Backdrop', ratio: '16:9' },
  { id: 'series-poster', label: 'Series Poster', ratio: '2:3' },
  { id: 'series-backdrop', label: 'Series Backdrop', ratio: '16:9' },
  { id: 'episode-still', label: 'Episode Still', ratio: '16:9' },
  { id: 'epg-programme-artwork', label: 'EPG Programme Artwork', ratio: '16:9' },
]

type CatalogueKind = 'movie' | 'series' | 'local-album' | 'local-artist'
type AssignmentKind = CatalogueKind | 'channel' | 'custom'
type CatalogueTarget = { kind: CatalogueKind; ref: string; title: string; source: string; year?: string | number | null; edition?: string | null }
const ASSIGNMENT_KINDS: { id: AssignmentKind; label: string }[] = [
  { id: 'channel', label: 'TV Channel' }, { id: 'movie', label: 'Movie' },
  { id: 'series', label: 'TV Series' }, { id: 'local-album', label: 'Local Album' }, { id: 'local-artist', label: 'Local Artist' }, { id: 'custom', label: 'Custom ID' },
]
const MAX_ARTWORK_MATCHES = 50

function mediaArtworkKind(type: CustomArtworkType): CatalogueKind | undefined {
  if (type === 'album-artwork') return 'local-album'
  if (type === 'artist-artwork') return 'local-artist'
  if (type === 'movie-poster' || type === 'movie-backdrop') return 'movie'
  if (type === 'series-poster' || type === 'series-backdrop') return 'series'
}

function catalogueArtworkTargets({ includeSamples, kids, localMusicRowsAvailable, catalogue, libraries, xtreamSources, providerMovies, providerSeries }: {
  includeSamples: boolean
  kids: boolean
  localMusicRowsAvailable: boolean
  catalogue: LocalMediaCatalogue
  libraries: LocalLibrary[]
  xtreamSources: XtreamSource[]
  providerMovies: XtreamCatalogueState['movies']
  providerSeries: XtreamCatalogueState['series']
}): CatalogueTarget[] {
  const publicMovies = new Set(OPEN_MOVIES.map(({ id }) => id))
  const publicSeries = new Set(OPEN_SERIES.map(({ id }) => id))
  const rows: CatalogueTarget[] = [
    ...filterKidSafeTitles(includeSamples ? movies : OPEN_MOVIES, kids).map(({ id, title, year }) => ({
      kind: 'movie' as const, ref: movieRef(id), title, year, source: publicMovies.has(id) ? 'Public catalogue' : 'Sample catalogue',
    })),
    ...filterKidSafeTitles(includeSamples ? series : OPEN_SERIES, kids).map(({ id, title, years }) => ({
      kind: 'series' as const, ref: seriesRef(id), title, year: years, source: publicSeries.has(id) ? 'Public catalogue' : 'Sample catalogue',
    })),
  ]
  // Only existing app inventory is read. A match never causes a source or artwork request.
  const sourceNames = new Map(xtreamSources.filter((source) => source.enabled).map((source) => [source.id, source.name]))
  const addProvider = (kind: CatalogueKind, list: XtreamCatalogueState['movies']) => {
    for (const row of list) {
      if (!sourceNames.has(row.sourceId)) continue
      const id = `xt:${row.sourceId}:${row.id}`
      rows.push({ kind, ref: kind === 'movie' ? movieRef(id) : seriesRef(id), title: row.name, year: row.year, source: sourceNames.get(row.sourceId) || 'Connected source' })
    }
  }
  addProvider('movie', providerMovies)
  addProvider('series', providerSeries)

  if (!kids) {
    // Local imports do not have a rating to use for a child-profile title picker.
    const libraryNames = new Map(libraries.map((library) => [library.id, library.name]))
    const localLabel = (libraryId: string) => libraryNames.has(libraryId) ? `Local: ${libraryNames.get(libraryId)}` : 'Local library'
    for (const row of catalogue.movies) rows.push({ kind: 'movie', ref: localMovieRef(row.id), title: row.title, year: row.year, edition: row.edition, source: localLabel(row.libraryId) })
    for (const row of catalogue.series) rows.push({ kind: 'series', ref: localSeriesRef(row.id), title: row.title, year: row.year, source: localLabel(row.libraryId) })
    if (localMusicRowsAvailable) {
      const musicLibraries = libraries.filter((library) => library.mediaType === 'music')
      const liveIds = new Set(musicLibraries.map((library) => library.id))
      const { albums, artists } = groupLocalMusic((catalogue.music ?? []).filter((track) => liveIds.has(track.libraryId)))
      for (const artist of artists) rows.push({
        kind: 'local-artist', ref: localArtistArtworkRef(artist.key), title: artist.name,
        source: 'Local music artist tag',
      })
      const sourceLabels = localAlbumSourceLabels(albums, musicLibraries)
      for (const album of albums) rows.push({
        kind: 'local-album', ref: localAlbumArtworkRef(album.key), title: album.name,
        source: sourceLabels.get(album.key) ?? localLabel(album.libraryId), edition: album.artist,
      })
    }
  }

  const byRef = new Map<string, CatalogueTarget>()
  for (const row of rows) if (row.title.trim() && !byRef.has(row.ref)) byRef.set(row.ref, row)
  return [...byRef.values()].sort((left, right) => left.title.localeCompare(right.title) || left.source.localeCompare(right.source) || left.ref.localeCompare(right.ref))
}

function targetLabel(target: CatalogueTarget): string {
  return [target.title, target.year, target.source, target.edition].filter(Boolean).join(' · ')
}

export function ArtworkLibraryScreen({ embedded = false }: { embedded?: boolean } = {}) {
  const toast = useToast()
  const store = useStore()
  const { getProfileOwnershipSnapshot } = useProfiles()
  const renderedOwner = getProfileOwnershipSnapshot()
  const screenActive = useRef(true)
  useEffect(() => { screenActive.current = true; return () => { screenActive.current = false } }, [])
  const ownerCurrent = () => {
    const live = getProfileOwnershipSnapshot()
    return Boolean(screenActive.current && renderedOwner && live && live.profileId === renderedOwner.profileId &&
      live.epoch === renderedOwner.epoch && store.activeProfile.id === live.profileId && !store.isKidsMode && isProfileStoreMutationAllowed())
  }
  const [storageReceipt, setStorageReceipt] = useState(readCustomArtworkStorage)
  const storageReady = storageReceipt.status === 'ready'
  const artworks = useMemo(() => Object.values(storageReceipt.records).sort((a,b) => b.updatedAt - a.updatedAt), [storageReceipt.records])
  const [filterType, setFilterType] = useState<string>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [uploadModalOpen, setUploadModalOpen] = useState(false)
  const [replacingTarget, setReplacingTarget] = useState<CustomArtworkRecord | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const reload = () => setStorageReceipt(readCustomArtworkStorage())

  useEffect(() => {
    const handleUpdate = () => reload()
    window.addEventListener('kinora:custom-artwork-changed', handleUpdate)
    reload()
    return () => window.removeEventListener('kinora:custom-artwork-changed', handleUpdate)
  }, [])

  // Metrics
  const stats = useMemo(() => {
    const total = artworks.length
    const logos = artworks.filter((a) => a.artworkType === 'channel-logo').length
    const posters = artworks.filter((a) => a.artworkType === 'movie-poster' || a.artworkType === 'series-poster').length
    const backdrops = artworks.filter((a) => a.artworkType === 'movie-backdrop' || a.artworkType === 'series-backdrop').length
    const totalBytes = artworks.reduce((acc, a) => acc + (a.fileSize || 0), 0)
    const formattedBytes =
      totalBytes > 1024 * 1024
        ? `${(totalBytes / (1024 * 1024)).toFixed(1)} MB`
        : `${(totalBytes / 1024).toFixed(0)} KB`

    return { total, logos, posters, backdrops, formattedBytes }
  }, [artworks])

  const filtered = useMemo(() => {
    let list = artworks
    if (filterType !== 'all') {
      list = list.filter((a) => a.artworkType === filterType)
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase()
      list = list.filter(
        (a) => a.title.toLowerCase().includes(q) || a.contentId.toLowerCase().includes(q) || a.fileName.toLowerCase().includes(q),
      )
    }
    return list
  }, [artworks, filterType, searchQuery])

  const handleRemove = (record: CustomArtworkRecord) => {
    if (!storageReady || !ownerCurrent()) return
    setActionError(null)
    let removed = false
    try {
      removed = deleteCustomArtwork(record.contentId, { expected: record, isCurrent: ownerCurrent })
    } catch {
      removed = false
    }
    if (!removed) {
      const receipt = readCustomArtworkStorage()
      setStorageReceipt(receipt)
      const message = receipt.status === 'uncertain'
        ? 'Could not confirm restoring automatic artwork. Recheck artwork storage before retrying.'
        : receipt.records[record.contentId] && JSON.stringify(receipt.records[record.contentId]) === JSON.stringify(record)
          ? `Could not restore automatic artwork for ${record.title}. The saved custom artwork was kept; try again.`
          : 'The artwork assignment changed or its storage is unavailable. Recheck artwork storage before retrying.'
      setActionError(message)
      toast(message)
      return
    }
    reload()
    if (!ownerCurrent()) return
    toast(`Restored automatic artwork for ${record.title}`)
  }

  const handleOpenReplace = (record: CustomArtworkRecord) => {
    if (!storageReady || !ownerCurrent()) return
    setActionError(null)
    setReplacingTarget(record)
    setUploadModalOpen(true)
  }

  const openUploadModal = () => {
    if (!storageReady || !ownerCurrent()) return
    setActionError(null)
    setReplacingTarget(null)
    setUploadModalOpen(true)
  }

  return (
    <div className={`artwork-library-page${embedded ? ' is-embedded' : ''}`}>
      {embedded ? (
        <div className="artwork-embedded-head">
          <div className="artwork-lib-header-title">
            <div className="artwork-lib-header-icon" aria-hidden="true">
              <Icon name="palette" size={20} />
            </div>
            <div>
              <h2 className="artwork-lib-title">Personal Artwork Library</h2>
              <p className="artwork-lib-subtitle">
                Manage user-assigned custom channel logos, posters, and backdrops with absolute priority.
              </p>
            </div>
          </div>
          <button type="button" className="btn btn-primary" disabled={!storageReady || !ownerCurrent()} onClick={openUploadModal}>
            <Icon name="plus" size={16} />
            <span>Upload & Assign Artwork</span>
          </button>
        </div>
      ) : (
        <PageHeader
          title={
            <div className="artwork-lib-header-title">
              <div className="artwork-lib-header-icon" aria-hidden="true">
                <Icon name="palette" size={20} />
              </div>
              <div>
                <span className="artwork-lib-title">Personal Artwork Library</span>
                <span className="artwork-lib-subtitle">
                  Manage user-assigned custom channel logos, posters, and backdrops with absolute priority.
                </span>
              </div>
            </div>
          }
          actions={
            <button type="button" className="btn btn-primary" disabled={!storageReady || !ownerCurrent()} onClick={openUploadModal}>
              <Icon name="plus" size={16} />
              <span>Upload & Assign Artwork</span>
            </button>
          }
        />
      )}

      {/* Persistence error feedback */}
      {actionError && (
        <div className="artwork-action-error" role="alert">
          <Icon name="alertCircle" size={16} aria-hidden="true" />
          <span>{actionError}</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setActionError(null)}
            aria-label="Dismiss artwork error"
          >
            Dismiss
          </button>
        </div>
      )}

      {!storageReady && (
        <div className="artwork-action-error" role="status">
          <span>{storageReceipt.status === 'checking' ? 'Checking previous artwork storage…'
            : storageReceipt.status === 'legacy-recovery' ? `${storageReceipt.legacyCount} historical artwork assignments can be recovered together. Nothing has been applied automatically.`
              : storageReceipt.status === 'uncertain' ? 'The last artwork change could not be confirmed. Recheck storage before making another change.'
                : 'Artwork storage is unavailable. Previously checked entries, if shown, are read-only.'}</span>
          {storageReceipt.status === 'legacy-recovery' && (
            <button type="button" className="btn btn-secondary btn-sm" disabled={!ownerCurrent()} onClick={() => {
              if (!ownerCurrent()) return
              const recovered = recoverLegacyCustomArtwork(ownerCurrent)
              reload()
              const message = recovered ? 'Recovered historical custom artwork.' : 'Could not confirm artwork recovery. Recheck storage before retrying.'
              if (!ownerCurrent()) return
              if (!recovered) setActionError(message)
              toast(message)
            }}>Recover all previous artwork</button>
          )}
          {storageReceipt.status !== 'checking' && <button type="button" className="btn btn-secondary btn-sm" onClick={() => {
            void recheckCustomArtworkStorage().then(() => { if (screenActive.current) reload() })
          }}>Recheck artwork storage</button>}
        </div>
      )}

      {/* Metrics HUD */}
      {storageReady && <div className="artwork-lib-hud">
        <div className="artwork-hud-card">
          <span className="artwork-hud-value">{stats.total}</span>
          <span className="artwork-hud-label">Custom Artworks</span>
        </div>
        <div className="artwork-hud-card">
          <span className="artwork-hud-value">{stats.logos}</span>
          <span className="artwork-hud-label">Channel Logos</span>
        </div>
        <div className="artwork-hud-card">
          <span className="artwork-hud-value">{stats.posters + stats.backdrops}</span>
          <span className="artwork-hud-label">Posters & Backdrops</span>
        </div>
        <div className="artwork-hud-card">
          <span className="artwork-hud-value">{stats.formattedBytes}</span>
          <span className="artwork-hud-label">Storage Used</span>
        </div>
      </div>}

      {/* Controls & Filter Bar */}
      {(storageReady || artworks.length > 0) && <div className="artwork-lib-controls">
        <div className="artwork-lib-filters" role="group" aria-label="Filter by artwork type">
          <button
            type="button"
            className={`artwork-filter-btn ${filterType === 'all' ? 'is-active' : ''}`}
            onClick={() => setFilterType('all')}
          >
            All ({artworks.length})
          </button>
          <button
            type="button"
            className={`artwork-filter-btn ${filterType === 'channel-logo' ? 'is-active' : ''}`}
            onClick={() => setFilterType('channel-logo')}
          >
            Channel Logos ({stats.logos})
          </button>
          <button
            type="button"
            className={`artwork-filter-btn ${filterType === 'movie-poster' ? 'is-active' : ''}`}
            onClick={() => setFilterType('movie-poster')}
          >
            Movie Posters
          </button>
          <button
            type="button"
            className={`artwork-filter-btn ${filterType === 'movie-backdrop' ? 'is-active' : ''}`}
            onClick={() => setFilterType('movie-backdrop')}
          >
            Movie Backdrops
          </button>
          <button
            type="button"
            className={`artwork-filter-btn ${filterType === 'series-poster' ? 'is-active' : ''}`}
            onClick={() => setFilterType('series-poster')}
          >
            Series Posters
          </button>
          <button
            type="button"
            className={`artwork-filter-btn ${filterType === 'epg-programme-artwork' ? 'is-active' : ''}`}
            onClick={() => setFilterType('epg-programme-artwork')}
          >
            Programme Artwork
          </button>
        </div>

        <div className="artwork-lib-search">
          <Icon name="search" size={16} className="artwork-search-icon" />
          <input
            type="text"
            className="artwork-search-input"
            placeholder="Search custom artwork by title or ID..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {searchQuery && (
            <button
              type="button"
              className="artwork-search-clear"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
            >
              <Icon name="x" size={14} />
            </button>
          )}
        </div>
      </div>}

      {/* Main Content Area */}
      {filtered.length > 0 ? (
        <div className="artwork-grid">
          {filtered.map((item) => (
            <div key={item.id} className="artwork-card">
              <div className={`artwork-thumb-wrap is-${item.aspectRatio.replace(':', '-')}`}>
                <img src={item.dataUrl} alt={item.title} className="artwork-thumb-img" />
                <span className="artwork-ratio-badge">{item.aspectRatio}</span>
              </div>
              <div className="artwork-card-body">
                <span className="artwork-type-tag">{item.artworkType.replace('-', ' ').toUpperCase()}</span>
                <h4 className="artwork-card-title" title={item.title}>
                  {item.title}
                </h4>
                <div className="artwork-card-meta">
                  <span>{item.width} × {item.height} px</span>
                  <span>·</span>
                  <span>{(item.fileSize / 1024).toFixed(0)} KB</span>
                </div>
                <div className="artwork-target-row faint" title={item.contentId}>
                  Target: <code>{item.contentId}</code>
                </div>
              </div>
              <div className="artwork-card-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={!storageReady || !ownerCurrent()}
                  onClick={() => handleOpenReplace(item)}
                  title="Replace with a new image"
                >
                  <Icon name="adjustments" size={14} /> Replace
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={!storageReady || !ownerCurrent()}
                  onClick={() => handleRemove(item)}
                  title="Restore automatic artwork"
                >
                  <Icon name="rotateCw" size={14} /> Restore Auto
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : storageReady ? (
        <div className="artwork-empty-state">
          <div className="artwork-empty-icon" aria-hidden="true">
            <Icon name="palette" size={48} />
          </div>
          <h3 className="artwork-empty-title">
            {searchQuery || filterType !== 'all' ? 'No matching custom artwork' : 'Personal Artwork Library is Empty'}
          </h3>
          <p className="artwork-empty-desc">
            {searchQuery || filterType !== 'all'
              ? 'Try adjusting your search query or artwork type filters above.'
              : 'Upload custom high-resolution posters, backdrops, and channel logos to personalise your library. Custom artwork has highest priority and overrides automatic metadata.'}
          </p>
          <div className="artwork-empty-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!ownerCurrent()} onClick={openUploadModal}
            >
              <Icon name="plus" size={16} />
              <span>Upload Custom Artwork</span>
            </button>
            {store.channels.length > 0 && (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={!ownerCurrent()} onClick={openUploadModal}
              >
                <span>Assign Channel Logo</span>
              </button>
            )}
          </div>
        </div>
      ) : null}

      {/* Upload & Assignment Modal */}
      {uploadModalOpen && (
        <ArtworkUploadModal
          replacing={replacingTarget}
          onClose={() => {
            setUploadModalOpen(false)
            setReplacingTarget(null)
          }}
          onSaved={() => {
            setActionError(null)
            setUploadModalOpen(false)
            setReplacingTarget(null)
            reload()
          }}
        />
      )}
    </div>
  )
}

function ArtworkUploadModal({
  replacing,
  onClose,
  onSaved,
}: {
  replacing: CustomArtworkRecord | null
  onClose: () => void
  onSaved: () => void
}) {
  const store = useStore()
  const toast = useToast()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const { handlers: backdrop } = useBackdropDismiss({ onDismiss: onClose, owner: JSON.stringify([store.activeProfile.id, replacing?.id ?? null]) })
  const hasExplicitChoice = useRef(false)
  const imageSelectionGeneration = useRef(0)
  useEffect(() => { modalActive.current = true; return () => { modalActive.current = false; imageSelectionGeneration.current++ } }, [])
  const { catalogue, libraries, catalogueStatus, catalogueHasReceipt, catalogueLimitExceeded, catalogueRevision,
    librariesStatus, librariesRevision, isIndexReceiptCurrent, refreshCatalogue, refreshLibraries } = useLocalMedia()
  const openedForProfile = useRef(store.activeProfile.id)
  const { getProfileOwnershipSnapshot } = useProfiles()
  const openedOwner = useRef(getProfileOwnershipSnapshot())
  const modalActive = useRef(true)
  const { demoTitles, isKidsMode, xtreamSources, xtreamCatalogue } = store
  const includeSamples = demoTitles || (typeof window !== 'undefined' && window.sessionStorage?.getItem('kinora.sample_provider_view') === '1')
  const native = inNativeShell()
  const ownerCurrent = () => {
    const live = getProfileOwnershipSnapshot(), opened = openedOwner.current
    return Boolean(modalActive.current && opened && live && live.profileId === opened.profileId && live.epoch === opened.epoch &&
      store.activeProfile.id === openedForProfile.current && live.profileId === openedForProfile.current && !isKidsMode && isProfileStoreMutationAllowed())
  }
  useEffect(() => { if (!ownerCurrent()) onClose() })
  const localOwnerCurrent = ownerCurrent()
  const localReadCurrent = () => inNativeShell() && ownerCurrent() && librariesStatus === 'ready' &&
    catalogueStatus === 'ready' && catalogueHasReceipt && isIndexReceiptCurrent(catalogueRevision, librariesRevision)
  const musicFolders = libraries.filter(library => library.mediaType === 'music')
  const localIndexState = !native ? 'unsupported' : !localOwnerCurrent ? 'owner-unavailable'
    : librariesStatus === 'unavailable' ? 'folders-unavailable'
      : catalogueStatus === 'unavailable' ? (catalogueLimitExceeded ? 'limit-exceeded' : 'catalogue-unavailable')
        : !localReadCurrent() ? 'checking' : musicFolders.length === 0 ? 'no-folders' : 'ready'
  // Previously admitted rows remain inspectable during a recheck; only the
  // exact current two-receipt generation can authorize a local assignment.
  const localMusicRowsAvailable = native && localOwnerCurrent && catalogueHasReceipt
  const targets = useMemo(() => replacing && replacing.artworkType !== 'album-artwork' && replacing.artworkType !== 'artist-artwork' ? [] : catalogueArtworkTargets({
    includeSamples, kids: isKidsMode, localMusicRowsAvailable, catalogue, libraries, xtreamSources,
    providerMovies: xtreamCatalogue.movies, providerSeries: xtreamCatalogue.series,
  }), [replacing, includeSamples, isKidsMode, localMusicRowsAvailable, catalogue, libraries, xtreamSources, xtreamCatalogue.movies, xtreamCatalogue.series])

  const [fileData, setFileData] = useState<{
    width: number
    height: number
    mimeType: string
    dataUrl: string
    aspectRatio: CustomArtworkAspectRatio
    fileName: string
    fileSize: number
  } | null>(
    replacing
      ? {
          width: replacing.width,
          height: replacing.height,
          mimeType: replacing.mimeType,
          dataUrl: replacing.dataUrl,
          aspectRatio: replacing.aspectRatio,
          fileName: replacing.fileName,
          fileSize: replacing.fileSize,
        }
      : null,
  )

  const [artworkType, setArtworkType] = useState<CustomArtworkType>(replacing?.artworkType ?? 'channel-logo')
  const [targetKind, setTargetKind] = useState<AssignmentKind>('channel')
  const [targetQuery, setTargetQuery] = useState('')
  const [selectedTargetId, setSelectedTargetId] = useState('')
  const [customTitle, setCustomTitle] = useState('')
  const [isProcessing, setIsProcessing] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  // Do not commit stale owner content while the close effect retires its state.
  if (!ownerCurrent()) return null
  const storageStatus = readCustomArtworkStorage().status

  const isCatalogueTarget = targetKind !== 'custom' && targetKind !== 'channel'
  const roleKind = mediaArtworkKind(artworkType)
  const localRole = roleKind === 'local-album' || roleKind === 'local-artist'
  const targetNoun = targetKind === 'local-artist' ? 'local artist' : targetKind === 'local-album' ? 'local album' : targetKind === 'movie' ? 'movie' : 'TV series'
  const hasCatalogueRows = isCatalogueTarget && targets.some((row) => row.kind === targetKind)
  const query = targetQuery.trim().toLowerCase()
  const matches = isCatalogueTarget ? targets.filter((row) => row.kind === targetKind &&
    (!query || [row.ref, targetLabel(row)].some((value) => value.toLowerCase().includes(query)))) : []
  const shown = matches.slice(0, MAX_ARTWORK_MATCHES)
  const selectedRow = isCatalogueTarget ? shown.find((row) => row.ref === selectedTargetId) : undefined
  const currentLocalTarget = localRole && targets.find(row => row.kind === roleKind && row.ref === (replacing?.contentId ?? selectedTargetId))
  const localSaveReady = !localRole || (localIndexState === 'ready' && Boolean(currentLocalTarget) && (Boolean(replacing) || targetKind === roleKind))
  const labelCounts = new Map<string, number>()
  for (const row of matches) {
    const label = targetLabel(row)
    labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1)
  }

  function localIndexFeedback(kind: 'local-album' | 'local-artist', hasRows: boolean, replacement = false) {
    const noun = kind === 'local-album' ? 'album' : 'artist'
    const retained = hasRows && localIndexState !== 'ready'
    const stateText = localIndexState === 'unsupported' ? 'Local music artwork assignment requires the installed Kinora app.'
      : localIndexState === 'owner-unavailable' ? 'The active profile is no longer confirmed for this assignment. Reopen Artwork when it is available.'
        : localIndexState === 'checking' ? 'Checking local music folders and indexed titles…'
          : localIndexState === 'folders-unavailable' ? 'Could not verify the configured music folders.'
            : localIndexState === 'limit-exceeded' ? 'The local music index exceeds its supported size. No entries were silently truncated.'
              : localIndexState === 'catalogue-unavailable' ? 'Could not verify the local music index.'
                : localIndexState === 'no-folders' ? 'No music folders are configured in the checked folder list.'
                  : replacement && !currentLocalTarget ? `This saved ${noun} is not in the checked music catalogue. Reconnect its folder to replace the artwork.`
                    : !hasRows ? `No indexed local ${noun}s were found in the checked music catalogue.`
                      : replacement ? `The original ${noun} assignment is available in the checked music catalogue.`
                        : shown.length === 0 ? 'No catalogue matches. Try another title or ID.'
                          : matches.length > shown.length ? `Showing the first ${shown.length} of ${matches.length} matches. Narrow your search by title or ID.`
                            : kind === 'local-artist' ? 'Select the artist tag shown by your local music library.' : 'Select the album from its music folder.'
    const failed = localIndexState === 'folders-unavailable' || localIndexState === 'catalogue-unavailable' || localIndexState === 'limit-exceeded'
    return <div className="artwork-local-index-feedback" data-local-index-state={localIndexState}>
      <p className="faint artwork-catalogue-status" role={failed ? 'alert' : 'status'}>
        {stateText}{retained ? ' Last checked entries are shown. Saving is unavailable until verification succeeds.' : ''}
      </p>
      {failed && <button type="button" className="btn btn-secondary btn-sm" disabled={librariesStatus === 'checking' || catalogueStatus === 'checking'} onClick={() => {
        if (ownerCurrent() && inNativeShell() && librariesStatus !== 'checking' && catalogueStatus !== 'checking') void Promise.all([refreshLibraries(), refreshCatalogue()])
      }}>Retry local index</button>}
      {(localIndexState === 'no-folders' || localIndexState === 'limit-exceeded' || localIndexState === 'folders-unavailable') &&
        <Link className="btn btn-secondary btn-sm" to="/sources?section=local-folders" onClick={onClose}>Manage local folders</Link>}
    </div>
  }

  function resetTarget(next: AssignmentKind) {
    if (next === targetKind) return
    setTargetKind(next)
    setSelectedTargetId('')
    setCustomTitle('')
    setTargetQuery('')
  }

  function chooseCategory(nextType: CustomArtworkType) {
    hasExplicitChoice.current = true
    setArtworkType(nextType)
    resetTarget(mediaArtworkKind(nextType) ?? (nextType === 'channel-logo' ? 'channel' : 'custom'))
    setErrorMsg(null)
  }

  function chooseTargetKind(next: AssignmentKind) {
    hasExplicitChoice.current = true
    if (next === 'local-album') setArtworkType('album-artwork')
    if (next === 'local-artist') setArtworkType('artist-artwork')
    if (next === 'channel') setArtworkType('channel-logo')
    if (next === 'movie' || next === 'series') setArtworkType(`${next}-${artworkType.endsWith('-backdrop') ? 'backdrop' : 'poster'}`)
    resetTarget(next)
    setErrorMsg(null)
  }

  const handleFileChange = async (file: File) => {
    if (!ownerCurrent()) return
    const generation = ++imageSelectionGeneration.current
    setErrorMsg(null)
    setIsProcessing(true)
    try {
      const processed = await validateAndProcessImageFile(file)
      if (generation !== imageSelectionGeneration.current || !ownerCurrent()) return
      setFileData({
        ...processed,
        fileName: file.name,
        fileSize: file.size,
      })
      // Suggest once, never after an explicit choice or when replacing a saved image.
      if (replacing || fileData || hasExplicitChoice.current) return
      if (processed.aspectRatio === '1:1') {
        setArtworkType('channel-logo')
        setTargetKind('channel')
      } else if (processed.aspectRatio === '2:3') {
        setArtworkType('movie-poster')
        setTargetKind('movie')
      } else if (processed.aspectRatio === '16:9') {
        setArtworkType('movie-backdrop')
        setTargetKind('movie')
      }
    } catch (err) {
      if (generation === imageSelectionGeneration.current && ownerCurrent()) {
        // A refused selection must not leave the previous preview savable.
        setFileData(null)
        setErrorMsg((err as Error).message || 'Invalid image file.')
      }
    } finally {
      if (generation === imageSelectionGeneration.current && ownerCurrent()) setIsProcessing(false)
    }
  }

  const handleSave = () => {
    if (!ownerCurrent()) {
      setErrorMsg('The active profile changed or is unavailable. Reopen Artwork to make this change.')
      return
    }
    if (!fileData) {
      setErrorMsg('Please select an image file.')
      return
    }

    let contentId = replacing?.contentId ?? selectedTargetId.trim()
    let title = replacing?.title ?? customTitle.trim()

    if (roleKind === 'local-album' || roleKind === 'local-artist') {
      if (!ownerCurrent()) {
        setErrorMsg('The active profile changed or is unavailable. Reopen Artwork to make this change.')
        return
      }
      if (!localReadCurrent()) {
        setErrorMsg('The current local music folders and index could not be confirmed. Recheck them before saving artwork.')
        return
      }
      const target = targets.find((row) => row.kind === roleKind && row.ref === contentId)
      if (!target || (!replacing && targetKind !== roleKind)) {
        const noun = roleKind === 'local-album' ? 'album' : 'artist'
        setErrorMsg(replacing ? `This ${noun} is unavailable. Reconnect its music folder to replace the artwork, or remove the saved override.`
          : `Choose an available local ${noun} from the results.`)
        return
      }
      title = target.title
    }

    if (!replacing && roleKind) {
      const match = targets.find((row) => row.kind === roleKind && row.ref === contentId)
      if (!match) {
        setErrorMsg(targetKind === 'custom' ? 'Paste an exact catalogue ID for this artwork category.' : 'Choose an exact title from the catalogue results.')
        return
      }
      contentId = match.ref
      title = match.title
      if (listCustomArtworks().some((record) => record.contentId === contentId)) {
        setErrorMsg('This title already has custom artwork. Use Replace to change its image, or Restore Auto before assigning a different category.')
        return
      }
    }

    if (!replacing && targetKind === 'channel') {
      const channel = store.channels.find((item) => item.id === contentId)
      if (!channel) {
        setErrorMsg('Choose a channel from the available list.')
        return
      }
      contentId = channel.id
      title = channel.name
    }

    if (!contentId) {
      setErrorMsg('Please select a target channel or media item.')
      return
    }

    if (!title) {
      title = contentId
    }

    setErrorMsg(null)
    try {
      saveCustomArtwork({
        contentId,
        title,
        artworkType: replacing?.artworkType ?? artworkType,
        aspectRatio: fileData.aspectRatio,
        dataUrl: fileData.dataUrl,
        fileName: fileData.fileName,
        fileSize: fileData.fileSize,
        width: fileData.width,
        height: fileData.height,
        mimeType: fileData.mimeType,
      }, { expected: replacing ?? null, isCurrent: localRole ? localReadCurrent : ownerCurrent })
    } catch (err) {
      setErrorMsg(
        err instanceof Error && err.message.trim()
          ? err.message
          : 'Custom artwork could not be saved. Try again or choose a smaller image.',
      )
      return
    }

    if (!ownerCurrent()) return
    toast(replacing ? `Replaced artwork for ${title}` : `Custom artwork assigned to ${title}`)
    onSaved()
  }

  return (
    <div className="artwork-modal-backdrop" {...backdrop}>
      <div className="artwork-modal-card" role="dialog" aria-modal="true" aria-labelledby="artwork-modal-title">
        <header className="artwork-modal-header">
          <div className="artwork-modal-title-row">
            <Icon name="palette" size={20} className="artwork-modal-header-icon" />
            <h3 id="artwork-modal-title" className="artwork-modal-heading">
              {replacing ? `Replace Artwork for ${replacing.title}` : 'Upload & Assign Custom Artwork'}
            </h3>
          </div>
          <button type="button" className="artwork-modal-close-btn" onClick={onClose} aria-label="Close dialog">
            <Icon name="x" size={18} />
          </button>
        </header>

        <div className="artwork-modal-body">
          {errorMsg && (
            <div className="artwork-modal-error" role="alert">
              <Icon name="alertCircle" size={16} aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* STEP 1: Image File Selection & Preview */}
          <div className="artwork-modal-section">
            <label className="artwork-modal-label">1. Image File (PNG, JPEG, WebP, GIF - Max 5MB)</label>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void handleFileChange(file)
              }}
            />

            {fileData ? (
              <div className="artwork-preview-box">
                <img src={fileData.dataUrl} alt="Preview" className="artwork-preview-img" />
                <div className="artwork-preview-meta">
                  <span className="artwork-preview-name">{fileData.fileName}</span>
                  <span className="artwork-preview-specs">
                    {fileData.width} × {fileData.height} px · {(fileData.fileSize / 1024).toFixed(0)} KB · {fileData.aspectRatio}
                  </span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Icon name="folder" size={14} /> Change Image
                  </button>
                </div>
              </div>
            ) : (
              <div
                className="artwork-dropzone"
                role="button"
                tabIndex={0}
                aria-label="Select image file or drag and drop"
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    fileInputRef.current?.click()
                  }
                }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  const file = e.dataTransfer.files?.[0]
                  if (file) void handleFileChange(file)
                }}
              >
                <Icon name="upload" size={32} />
                <p className="artwork-dropzone-title">Click to select image or drag & drop here</p>
                <span className="artwork-dropzone-hint faint">Supports high-resolution PNG, JPEG, WebP, and GIF up to 5 MB</span>
              </div>
            )}
          </div>

          {replacing ? (
            <section className="artwork-modal-section" aria-label="Existing artwork assignment">
              <p className="artwork-modal-label">Keeping the same artwork assignment</p>
              <p>{ARTWORK_TYPES.find((type) => type.id === replacing.artworkType)?.label ?? 'Custom artwork'} · {replacing.title}</p>
              <div className="artwork-target-row faint">Target: <code>{replacing.contentId}</code></div>
              {localRole && localIndexFeedback(roleKind, Boolean(currentLocalTarget), true)}
            </section>
          ) : (
            <>
              {/* STEP 2: Artwork Type */}
              <div className="artwork-modal-section">
                <label className="artwork-modal-label">2. Artwork Category</label>
                <div className="artwork-types-grid">
                  {ARTWORK_TYPES.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className={`artwork-type-btn ${artworkType === t.id ? 'is-active' : ''}`}
                      aria-pressed={artworkType === t.id}
                      onClick={() => chooseCategory(t.id)}
                    >
                      <span className="artwork-type-label">{t.label}</span>
                      <span className="artwork-type-ratio faint">{t.ratio}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* STEP 3: Assignment Target */}
              <div className="artwork-modal-section">
                <label className="artwork-modal-label">3. Target Assignment</label>
                <div className="artwork-targets-tabs">
                  {ASSIGNMENT_KINDS.map(({ id, label }) => (
                    <button
                      key={id}
                      type="button"
                      className={`artwork-target-tab ${targetKind === id ? 'is-active' : ''}`}
                      aria-pressed={targetKind === id}
                      onClick={() => chooseTargetKind(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {targetKind === 'channel' && (
                  <div className="artwork-select-wrap">
                    <select
                      className="artwork-select"
                      aria-label="Choose a TV channel"
                      value={selectedTargetId}
                      onChange={(e) => {
                        hasExplicitChoice.current = true
                        setSelectedTargetId(e.target.value)
                        setErrorMsg(null)
                      }}
                    >
                      <option value="">Select a TV Channel ({store.channels.length} available)...</option>
                      {store.channels.slice(0, 500).map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.number ? `${c.number}. ` : ''}{c.name} {c.tvgId ? `(${c.tvgId})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {targetKind === 'custom' && (
                  <div className="artwork-custom-inputs">
                    <input
                      type="text"
                      aria-label={roleKind ? 'Exact catalogue ID' : 'Target content ID'}
                      className="artwork-text-input"
                      placeholder={roleKind ? 'Paste the exact ID shown in the catalogue' : 'Target Content ID (e.g. channel:bbc-one)'}
                      value={selectedTargetId}
                      onChange={(e) => {
                        hasExplicitChoice.current = true
                        setSelectedTargetId(e.target.value)
                        setErrorMsg(null)
                      }}
                    />
                    {!roleKind && <input
                      type="text"
                      aria-label="Display title"
                      className="artwork-text-input"
                      placeholder="Display Title (e.g. BBC One)"
                      value={customTitle}
                      onChange={(e) => setCustomTitle(e.target.value)}
                    />}
                  </div>
                )}

                {isCatalogueTarget && (
                  <div className="artwork-custom-inputs artwork-catalogue-picker">
                    <input
                      type="search"
                      aria-label={`Find a ${targetNoun} by title or ID`}
                      className="artwork-text-input"
                      placeholder={`Find a ${targetNoun} by title or ID`}
                      value={targetQuery}
                      onChange={(e) => {
                        hasExplicitChoice.current = true
                        setTargetQuery(e.target.value)
                        setSelectedTargetId('')
                        setErrorMsg(null)
                      }}
                    />
                    {!hasCatalogueRows && (targetKind === 'local-artist' || targetKind === 'local-album') && localIndexState === 'checking' && <div className="artwork-index-skeleton" aria-hidden="true" />}
                    {shown.length > 0 && <select
                      className="artwork-select"
                      aria-label={`Choose a ${targetNoun}`}
                      value={selectedTargetId}
                      onChange={(e) => {
                        hasExplicitChoice.current = true
                        setSelectedTargetId(e.target.value)
                        setErrorMsg(null)
                      }}
                    >
                      <option value="">Select an exact catalogue match</option>
                      {shown.map((row) => {
                        const label = targetLabel(row)
                        return <option key={row.ref} value={row.ref}>{(labelCounts.get(label) ?? 0) > 1 ? `${label} · ${row.ref}` : label}</option>
                      })}
                    </select>}
                    {targetKind === 'local-artist' || targetKind === 'local-album' ? localIndexFeedback(targetKind, hasCatalogueRows) :
                      <p className="faint artwork-catalogue-status" aria-live="polite">
                        {!hasCatalogueRows ? 'No titles available in this catalogue.'
                          : shown.length === 0 ? 'No catalogue matches. Try another title or ID.'
                          : matches.length > shown.length ? `Showing the first ${shown.length} of ${matches.length} matches. Narrow your search by title or ID.`
                          : 'Select the exact title. Check its year and source if names match.'}
                      </p>}
                    {selectedRow && <div className="artwork-target-row faint">Target: <code>{selectedRow.ref}</code></div>}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {storageStatus !== 'ready' && <div className="artwork-action-error" role="status">
          <span>Artwork storage is not ready. Recheck it before saving your changes.</span>
          {storageStatus !== 'checking' && <button type="button" className="btn btn-secondary btn-sm" onClick={() => {
            void recheckCustomArtworkStorage()
          }}>Recheck artwork storage</button>}
        </div>}
        <footer className="artwork-modal-footer">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!fileData || isProcessing || !localSaveReady || !ownerCurrent() || storageStatus !== 'ready'}
            onClick={handleSave}
          >
            <Icon name="check" size={16} />
            <span>{replacing ? 'Save Replacement' : 'Save & Assign Artwork'}</span>
          </button>
        </footer>
      </div>
    </div>
  )
}
