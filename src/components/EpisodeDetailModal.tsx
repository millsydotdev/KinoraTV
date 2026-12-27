import { useBackdropDismiss } from '../lib/useBackdropDismiss'
import { type TitleClassificationDisplay } from '../lib/titleClassification'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from './Icon'
import { PersonCreditList } from './PersonCreditList'
import { getArtworkSourcePreference, loadMetadataConfig, type ExternalProviderId, type MetadataPersonCredit } from '../data/metadataProviders'
import { Art, ProgressBar, type RenderedArtwork } from './ui'
import { XtreamArt } from './Tiles'
import { progressOf, useStore } from '../state/store'
import { useToast } from './Toast'
import { useSavedMembershipAction } from './useSavedMembershipAction'
import { TitleClassificationBadge } from './AgeRatingBadge'
import { TechnicalBadge } from './TechnicalBadges'
import { deriveMediaBadges } from '../lib/qualityBadges'
import { resolveRegistryEpisodeStill } from '../lib/artworkResolver'
import { useArtworkRegistryRevision } from '../lib/useArtwork'
import { useLocalEpisodeStill } from '../lib/useLocalEpisodeStill'
import { localEpisodeRef } from '../data/refs'
import { getCustomArtwork } from '../state/customArtwork'
import { getTopOverlay } from '../lib/overlayFocus'
import './EpisodeDetailModal.css'

export interface EpisodeModalItem {
  id: string
  playbackSelection?: {xtreamEpisodeSelection:string}
  number: number
  title: string
  synopsis?: string
  runtime?: number | null
  airDate?: string | null
  still?: string
  localArtworkPath?: string | null
  localCatalogueKey?: number | 'checking' | 'unavailable'
  sampleArtwork?: string
  artworkKey?: string | null
}

export interface EpisodeDetailModalProps {
  open: boolean
  onClose: () => void
  getReturnFocusFallback?: () => HTMLElement | null
  seriesId: string
  seriesTitle: string
  seriesBackdropUrl?: string
  seriesPosterUrl?: string
  seriesClassification?: TitleClassificationDisplay | null
  seriesGenres?: string[]
  cast?: string[]
  seriesPeople?: MetadataPersonCredit[]
  seriesPeopleProvider?: ExternalProviderId
  /** Exact independently matched series detail provider owner, never an episode/title-name guess. */
  seriesPeopleTitleId?: number
  seasonNumber: number
  availableSeasonNumbers?: number[]
  episodesInSeason: EpisodeModalItem[]
  currentEpisodeId: string
  onSelectEpisode: (episodeId: string) => void
  onSelectSeason?: (seasonNumber: number) => void
  playable?: boolean
  sourceSwitch?: React.ReactNode
}

export function EpisodeDetailModal({
  open,
  onClose,
  getReturnFocusFallback,
  seriesId,
  seriesTitle,
  seriesBackdropUrl,
  seriesPosterUrl,
  seriesClassification,
  seriesGenres,
  cast = [],
  seriesPeople,
  seriesPeopleProvider,
  seriesPeopleTitleId,
  seasonNumber,
  availableSeasonNumbers = [seasonNumber],
  episodesInSeason,
  currentEpisodeId,
  onSelectEpisode,
  onSelectSeason,
  playable = false,
  sourceSwitch,
}: EpisodeDetailModalProps) {
  const { handlers: backdrop } = useBackdropDismiss({ onDismiss: onClose, enabled: open, owner: JSON.stringify([seriesId, seasonNumber, currentEpisodeId]) })
  const [retryTarget, setRetryTarget] = useState<HTMLDivElement | null>(null)
  const store = useStore()
  const toast = useToast()
  const membership = useSavedMembershipAction()
  const modalRef = useRef<HTMLDivElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const navFocus = useRef<{ button: HTMLElement; episodeId: string } | null>(null)
  const pendingSeasonFocus = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (!open) {
      pendingSeasonFocus.current = null
      return
    }
    const dialog = modalRef.current
    if (pendingSeasonFocus.current !== seasonNumber || !dialog) return
    pendingSeasonFocus.current = null
    if (getTopOverlay() !== dialog) return
    // A season transition can replace the dialog DOM before the new episode arrives.
    const seasonControl = dialog.querySelector<HTMLButtonElement>(`[data-episode-season="${seasonNumber}"]`)
    if (document.activeElement !== seasonControl) {
      (seasonControl ?? closeButtonRef.current)?.focus({ preventScroll: true })
    }
  }, [open, seasonNumber, currentEpisodeId])

  const selectAdjacentEpisode = useCallback((episodeId: string) => {
    const current = document.activeElement
    navFocus.current = current instanceof HTMLElement
      && modalRef.current?.contains(current)
      && current.matches('button.episode-nav-link')
      ? { button: current, episodeId }
      : null
    onSelectEpisode(episodeId)
  }, [onSelectEpisode])
  useLayoutEffect(() => {
    if (!open) {
      navFocus.current = null
      return
    }
    const requested = navFocus.current
    navFocus.current = null
    const dialog = modalRef.current
    if (requested?.episodeId !== currentEpisodeId || requested.button.isConnected
      || document.activeElement !== document.body || !dialog || getTopOverlay() !== dialog) return
    const fallback = dialog.querySelector<HTMLButtonElement>('button.episode-nav-link') ?? closeButtonRef.current
    fallback?.focus({ preventScroll: true })
  }, [open, currentEpisodeId])
  const returnFocusFallback = useRef(getReturnFocusFallback)
  returnFocusFallback.current = getReturnFocusFallback
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (!open) return
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeButtonRef.current?.focus()
    const handleTab = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return
      const focusable = Array.from(
        modalRef.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      ).filter((element) => !element.closest('[hidden], [inert]') && element.getAttribute('aria-hidden') !== 'true')
      if (focusable.length === 0) {
        event.preventDefault()
        modalRef.current?.focus()
      } else if (event.shiftKey && document.activeElement === focusable[0]) {
        event.preventDefault()
        focusable[focusable.length - 1]?.focus()
      } else if (!event.shiftKey && document.activeElement === focusable[focusable.length - 1]) {
        event.preventDefault()
        focusable[0]?.focus()
      }
    }
    window.addEventListener('keydown', handleTab)
    return () => {
      window.removeEventListener('keydown', handleTab)
      if (previousFocus?.isConnected && !previousFocus.closest('[hidden], [inert], [aria-hidden="true"], :disabled')) previousFocus.focus({ preventScroll: true })
      if (previousFocus && document.activeElement !== previousFocus && (document.activeElement === document.body || modalRef.current?.contains(document.activeElement))) {
        // A season change can remove the original episode card while Details is open.
        const fallback = returnFocusFallback.current?.()
        if (fallback?.isConnected && !fallback.closest('[hidden], [inert], [aria-hidden="true"]')) {
          fallback.focus({ preventScroll: true })
        }
      }
    }
  }, [open])

  const episodeIndex = episodesInSeason.findIndex((e) => String(e.id) === String(currentEpisodeId))
  const episode = episodeIndex >= 0 ? episodesInSeason[episodeIndex] : null
  const prevEpisode = episodeIndex > 0 ? episodesInSeason[episodeIndex - 1] : null
  const nextEpisode = episodeIndex < episodesInSeason.length - 1 ? episodesInSeason[episodeIndex + 1] : null

  // Keyboard navigation: Escape closes modal, Left/Right arrow navigates episodes
  useEffect(() => {
    if (!open) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'ArrowLeft' && prevEpisode) {
        e.preventDefault()
        selectAdjacentEpisode(prevEpisode.id)
      } else if (e.key === 'ArrowRight' && nextEpisode) {
        e.preventDefault()
        selectAdjacentEpisode(nextEpisode.id)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, onClose, prevEpisode, nextEpisode, selectAdjacentEpisode])

  if (!open || !episode) return null

  const isLocal = seriesId.startsWith('local-series:') && episode.localArtworkPath !== undefined
  const epRef = isLocal ? localEpisodeRef(episode.id) : `episode:${seriesId}/${episode.id}`

  const watched = store.library.watched.includes(epRef)
  const inWatchlist = store.library.watchlist.includes(epRef)
  const prog = progressOf(store.library, epRef)
  const playRoute = `/watch/${encodeURIComponent(epRef)}`

  const epCode = `S${String(seasonNumber).padStart(2, '0')} E${String(episode.number).padStart(2, '0')}`

  return (
    <div
      ref={modalRef}
      className="episode-detail-backdrop"
      role="dialog"
      aria-modal="true"
      data-preserve-route-focus={getReturnFocusFallback ? true : undefined}
      aria-label={`${epCode}: ${episode.title}`}
      tabIndex={-1}
      {...backdrop}
    >
      <div className="episode-detail-modal material-surface" data-material-surface="dialog">
        <header className="episode-detail-topbar">
          <div className="episode-detail-heading">
            <p className="episode-detail-context">
              <span>{seriesTitle}</span>
              <span className="episode-detail-code">{epCode}</span>
            </p>
            <h1 className="episode-detail-title">{episode.title}</h1>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            className="episode-detail-close-btn"
            aria-label="Close episode details"
            onClick={onClose}
          >
            <Icon name="close" size={20} />
          </button>
        </header>

        <div className="episode-detail-scroll">
          <div className="episode-detail-overview">
            <div className="episode-detail-hero">
              {episode.artworkKey ? (
                <XtreamArt
                  artworkKey={episode.artworkKey}
                  alt={episode.title}
                  contentId={epRef}
                  artType="episode-still"
                  autoEnrich={false}
                  retryControlTarget={retryTarget}
                  className="episode-detail-hero-media"
                  fallbackTitle={episode.title}
                  fallbackIcon="series"
                />
              ) : (
                <EpisodeStill
                  key={JSON.stringify([epRef, episode.localCatalogueKey, episode.localArtworkPath])}
                  episode={episode}
                  episodeRef={epRef}
                  seriesId={seriesId}
                  seasonNumber={seasonNumber}
                  seriesBackdropUrl={seriesBackdropUrl}
                  seriesPosterUrl={seriesPosterUrl}
                />
              )}

              <div className="episode-detail-hero-scrim" />
            </div>

            <div className="episode-detail-summary">
              <div ref={setRetryTarget} className="provider-artwork-retry-slot" />
              <div className="episode-detail-meta-row">
                {episode.airDate && <span className="episode-meta-tag">{episode.airDate}</span>}
                {episode.runtime != null && <span className="episode-meta-tag">{episode.runtime} min</span>}
                {store.prefs.showMediaRatings && <TitleClassificationBadge display={seriesClassification} scope="series" />}
                {(isLocal ? [] : deriveMediaBadges({ title: episode.title })).map((b) => (
                  <TechnicalBadge key={b} format={b} compact />
                ))}
                {watched && <span className="episode-meta-tag is-watched-tag"><Icon name="check" size={12} /> Watched</span>}
              </div>

              {seriesGenres && seriesGenres.length > 0 && (
                <p className="episode-detail-genres">{seriesGenres.join(' · ')}</p>
              )}

              {playable ? (
                <Link
                  to={playRoute}
                  state={episode.playbackSelection}
                  className="btn btn-primary episode-detail-hero-play"
                  aria-label={`${prog != null ? 'Resume' : 'Play'} ${epCode}: ${episode.title}`}
                >
                  <Icon name="play" size={16} />
                  <span>{prog != null ? `Resume (${Math.round(prog * 100)}%)` : 'Watch Episode'}</span>
                </Link>
              ) : (
                <p className="episode-detail-availability">
                  {store.demoTitles ? 'Sample activity is simulated and separate from your personal history.' : 'No playable source is connected for this episode.'}
                </p>
              )}

              {prog != null && (
                <div className="episode-detail-progress">
                  <ProgressBar value={prog} label={`${Math.round(prog * 100)}% ${store.demoTitles && !isLocal ? 'simulated progress' : 'watched'}`} />
                </div>
              )}

              <div className="episode-detail-actions">
                <button
                  type="button"
                  className={`btn btn-secondary ${watched ? 'is-active' : ''}`}
                  disabled={store.libraryAccess === 'unavailable'}
                  onClick={() => {
                    if (store.setWatched([epRef], !watched) === false) { toast('Could not save viewing status.'); return }
                    toast(watched ? `Marked ${epCode} as unwatched` : `Marked ${epCode} as watched`)
                  }}
                >
                  <Icon name="check" size={16} />
                  <span>{watched ? 'Watched' : 'Mark as Watched'}</span>
                </button>

                <button
                  type="button"
                  className={`btn btn-secondary ${inWatchlist ? 'is-active' : ''}`}
                  aria-pressed={store.libraryAccess === 'unavailable' ? undefined : inWatchlist}
                  disabled={membership.unavailable || membership.isPending('watchlist', epRef)}
                  onClick={() => membership.change('watchlist', epRef, !inWatchlist,
                    inWatchlist ? `Removed ${episode.title} from watchlist` : `Added ${episode.title} to watchlist`)}
                >
                  <Icon name={inWatchlist ? 'check' : 'bookmark'} size={16} />
                  <span>{inWatchlist ? 'In Watchlist' : 'Add to Watchlist'}</span>
                </button>
              </div>

              {sourceSwitch}

              <div className="episode-detail-synopsis-section episode-detail-main-synopsis">
                <h3 className="episode-section-heading">Synopsis</h3>
                <p className="episode-detail-synopsis-text">
                  {episode.synopsis || 'No detailed plot synopsis is currently recorded for this broadcast episode.'}
                </p>
              </div>
            </div>
          </div>

          <div className="episode-detail-body">
            {/* These are series-level credits, not a claim about this specific episode. */}
            {(cast.length > 0 || Boolean(seriesPeople?.length)) && (
              <div className="episode-detail-cast-section">
                <h3 className="episode-section-heading">Series Cast &amp; Crew</h3>
                <PersonCreditList owner={`series:${seriesId}`} provider={seriesPeopleProvider} titleKind="series" titleId={seriesPeopleTitleId}
                  people={seriesPeople} legacy={cast.map(name => ({name,role:'Cast'}))}
                  onNavigate={onClose}/>
              </div>
            )}

            {/* SEASON NAVIGATION */}
            {availableSeasonNumbers.length > 1 && onSelectSeason && (
              <div className="episode-detail-season-switch">
                <h3 className="episode-section-heading">Season</h3>
                <div className="episode-season-tabs">
                  {availableSeasonNumbers.map((sNum) => (
                    <button
                      key={sNum}
                      type="button"
                      className={`btn btn-small ${sNum === seasonNumber ? 'btn-primary' : 'btn-ghost'}`}
                      data-episode-season={sNum}
                      onClick={() => {
                        if (getReturnFocusFallback && sNum !== seasonNumber) pendingSeasonFocus.current = sNum
                        onSelectSeason(sNum)
                      }}
                    >
                      Season {sNum}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* PREVIOUS & NEXT EPISODE NAVIGATION */}
            <div className="episode-detail-nav">
              {prevEpisode ? (
                <button
                  type="button"
                  className="episode-nav-link is-prev"
                  onClick={() => selectAdjacentEpisode(prevEpisode.id)}
                >
                  <span className="nav-arrow"><Icon name="left" size={18} /></span>
                  <div className="nav-info">
                    <span className="nav-label">Previous Episode</span>
                    <strong className="nav-title">S{seasonNumber} E{prevEpisode.number}: {prevEpisode.title}</strong>
                  </div>
                </button>
              ) : (
                <div className="episode-nav-placeholder">
                  <span className="faint">First episode of season</span>
                </div>
              )}

              {nextEpisode ? (
                <button
                  type="button"
                  className="episode-nav-link is-next"
                  onClick={() => selectAdjacentEpisode(nextEpisode.id)}
                >
                  <div className="nav-info">
                    <span className="nav-label">Next Episode</span>
                    <strong className="nav-title">S{seasonNumber} E{nextEpisode.number}: {nextEpisode.title}</strong>
                  </div>
                  <span className="nav-arrow"><Icon name="right" size={18} /></span>
                </button>
              ) : (
                <div className="episode-nav-placeholder">
                  <span className="faint">Season finale</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function EpisodeStill({ episode, episodeRef, seriesId, seasonNumber, seriesBackdropUrl, seriesPosterUrl }: {
  episode: EpisodeModalItem
  episodeRef: string
  seriesId: string
  seasonNumber: number
  seriesBackdropUrl?: string
  seriesPosterUrl?: string
}) {
  const isLocal = seriesId.startsWith('local-series:') && episode.localArtworkPath !== undefined
  const localStill = useLocalEpisodeStill(isLocal ? episode.id : undefined, isLocal ? episode.localArtworkPath : undefined, undefined, episode.localCatalogueKey)
  const supplied = isLocal ? localStill.src : episode.still
  const providedStill = supplied !== seriesBackdropUrl && supplied !== seriesPosterUrl && supplied !== episode.sampleArtwork ? supplied : undefined
  useArtworkRegistryRevision()
  const cachedStill = !isLocal
    ? resolveRegistryEpisodeStill({contentId: seriesId.startsWith('series:ms:') ? `episode:${seriesId.slice(7)}/${episode.id}` : episodeRef, title: episode.title, type: 'episode-still', seasonNumber, episodeNumber: episode.number})
    : null
  const matchedStill = cachedStill
  const matchedEpisodeSource = matchedStill?.src !== seriesBackdropUrl && matchedStill?.src !== seriesPosterUrl && matchedStill?.src !== episode.sampleArtwork ? matchedStill?.src : undefined
  const preferMetadata = getArtworkSourcePreference(loadMetadataConfig().artworkSourcePreference)!=='provider-first'
  const matchedIsMetadata = matchedStill?.provider === 'metadata'
  const chooseMetadataFirst = preferMetadata && matchedIsMetadata
  const ordered = chooseMetadataFirst ? [matchedEpisodeSource,providedStill] : [providedStill,matchedEpisodeSource]
  const episodeCandidates = [...new Set(ordered.filter((url): url is string => Boolean(url && url !== seriesBackdropUrl && url !== seriesPosterUrl && url !== episode.sampleArtwork)))]
  const customStill = getCustomArtwork(episodeRef, 'episode-still')?.dataUrl
  const candidateKey = JSON.stringify([episodeRef, episode.localCatalogueKey, episodeCandidates, seriesBackdropUrl, seriesPosterUrl, episode.sampleArtwork, customStill])
  const request = useMemo(() => ({key:candidateKey}), [candidateKey])
  const [receipt, setReceipt] = useState<{request:{key:string}; result:RenderedArtwork} | null>(null)
  const rememberRendered = useCallback((result:RenderedArtwork) => setReceipt({request,result}), [request])
  const rendered = receipt && receipt.request===request ? receipt.result : {status:'loading' as const}
  const source = rendered.status === 'loaded' ? rendered.sourceUrl : null
  const providerName = matchedStill?.registrySourceProvider === 'tvmaze' ? 'TVmaze'
    : matchedStill?.registrySourceProvider === 'tmdb' ? 'TMDB'
    : matchedStill?.registrySourceProvider === 'tvdb' ? 'TheTVDB'
    : null
  const showProvider = Boolean(source && source !== customStill && source === matchedEpisodeSource && providerName && (chooseMetadataFirst || source !== providedStill))
  const showBundled = Boolean(source && source !== customStill && source === matchedEpisodeSource && matchedStill?.provider === 'bundled' && source !== providedStill)
  const showSupplied = Boolean(source && source !== customStill && source === providedStill && !isLocal && !showProvider)
  const showSeriesBackdrop = Boolean(source && source === seriesBackdropUrl && !episodeCandidates.includes(source) && source !== customStill)
  const showSeriesPoster = Boolean(source && source === seriesPosterUrl && !episodeCandidates.includes(source) && source !== customStill && !showSeriesBackdrop)
  const showSample = Boolean(source && source === episode.sampleArtwork && !episodeCandidates.includes(source) && source !== customStill && !showSeriesBackdrop && !showSeriesPoster)
  const showUnavailable = rendered.status === 'unavailable'
  const checking = localStill.checking && !episodeCandidates.length && !customStill

  return (
    <>
      <Art
        key={candidateKey}
        src={episodeCandidates[0] || seriesBackdropUrl || seriesPosterUrl || episode.sampleArtwork || ''}
        alt=""
        contentId={episodeRef}
        artworkType="episode-still"
        candidateSrcs={[...episodeCandidates, seriesBackdropUrl, seriesPosterUrl, episode.sampleArtwork].filter((url): url is string => Boolean(url))}
        fitMode="backdrop"
        requireLandscapeStill stillFallbackSources={[seriesBackdropUrl,seriesPosterUrl,episode.sampleArtwork].filter((src):src is string=>Boolean(src))}
        eager
        fallbackIcon="series"
        className="episode-detail-hero-media"
        onArtworkState={rememberRendered}
      />
      {source && source === localStill.src && !showSeriesBackdrop && !showSeriesPoster && source !== customStill && (
        <span className="episode-detail-artwork-source" aria-label="Artwork source">Local episode still</span>
      )}
      {source && source === customStill && (
        <span className="episode-detail-artwork-source" aria-label="Artwork source">Your episode still</span>
      )}
      {showProvider && (
        <span className="episode-detail-artwork-source" aria-label="Artwork source" title={matchedStill?.attribution}>
          Artwork from {providerName}
        </span>
      )}
      {showBundled && <span className="episode-detail-artwork-source" aria-label="Artwork source">Bundled episode still</span>}
      {showSupplied && <span className="episode-detail-artwork-source" aria-label="Artwork source">Source episode still</span>}
      {checking ? <span className="episode-detail-fallback-badge">Loading episode still</span> : (showSeriesBackdrop || showSeriesPoster || showSample || showUnavailable) && (
        <span className={`episode-detail-fallback-badge${showUnavailable ? ' is-unavailable' : ''}`}>
          <Icon name="info" size={14} aria-hidden="true" />
          <span>{showSeriesBackdrop ? 'Episode-specific still unavailable (series backdrop shown)' : showSeriesPoster ? 'Episode-specific still unavailable (series poster shown)' : showSample ? 'Episode-specific still unavailable (sample artwork shown)' : 'Episode still unavailable'}</span>
        </span>
      )}
    </>
  )
}
