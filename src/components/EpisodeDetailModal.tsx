import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from './Icon'
import { Art, ProgressBar, type RenderedArtwork } from './ui'
import { XtreamArt } from './Tiles'
import { progressOf, useStore } from '../state/store'
import { useToast } from './Toast'
import { AgeRatingBadge } from './AgeRatingBadge'
import { TechnicalBadge } from './TechnicalBadges'
import { deriveMediaBadges } from '../lib/qualityBadges'
import { artworkEngine } from '../data/artworkEngine'
import { getCustomArtwork } from '../state/customArtwork'
import { getTopOverlay } from '../lib/overlayFocus'
import './EpisodeDetailModal.css'

export interface EpisodeModalItem {
  id: string
  number: number
  title: string
  synopsis?: string
  runtime?: number | null
  airDate?: string | null
  still?: string
  artworkKey?: string | null
}

export interface EpisodeDetailModalProps {
  open: boolean
  onClose: () => void
  seriesId: string
  seriesTitle: string
  seriesBackdropUrl?: string
  seriesCertificate?: string
  seriesGenres?: string[]
  cast?: string[]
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
  seriesId,
  seriesTitle,
  seriesBackdropUrl,
  seriesCertificate,
  seriesGenres,
  cast = [],
  seasonNumber,
  availableSeasonNumbers = [seasonNumber],
  episodesInSeason,
  currentEpisodeId,
  onSelectEpisode,
  onSelectSeason,
  playable = false,
  sourceSwitch,
}: EpisodeDetailModalProps) {
  const store = useStore()
  const toast = useToast()
  const modalRef = useRef<HTMLDivElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const navFocus = useRef<{ button: HTMLElement; episodeId: string } | null>(null)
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
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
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

  const epRef = `episode:${seriesId}/${episode.id}`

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
      aria-label={`${epCode}: ${episode.title}`}
      tabIndex={-1}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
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
                  className="episode-detail-hero-media"
                  fallbackTitle={episode.title}
                  fallbackIcon="series"
                />
              ) : (
                <EpisodeStill
                  key={epRef}
                  episode={episode}
                  episodeRef={epRef}
                  seriesId={seriesId}
                  seasonNumber={seasonNumber}
                  seriesBackdropUrl={seriesBackdropUrl}
                />
              )}

              <div className="episode-detail-hero-scrim" />
            </div>

            <div className="episode-detail-summary">
              <div className="episode-detail-meta-row">
                {episode.airDate && <span className="episode-meta-tag">{episode.airDate}</span>}
                {episode.runtime != null && <span className="episode-meta-tag">{episode.runtime} min</span>}
                {seriesCertificate && <AgeRatingBadge rating={seriesCertificate} />}
                {deriveMediaBadges({ title: episode.title }).map((b) => (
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
                  <ProgressBar value={prog} label={`${Math.round(prog * 100)}% ${store.demoTitles ? 'simulated progress' : 'watched'}`} />
                </div>
              )}

              <div className="episode-detail-actions">
                <button
                  type="button"
                  className={`btn btn-secondary ${watched ? 'is-active' : ''}`}
                  onClick={() => {
                    store.setWatched([epRef], !watched)
                    toast(watched ? `Marked ${epCode} as unwatched` : `Marked ${epCode} as watched`)
                  }}
                >
                  <Icon name="check" size={16} />
                  <span>{watched ? 'Watched' : 'Mark as Watched'}</span>
                </button>

                <button
                  type="button"
                  className={`btn btn-secondary ${inWatchlist ? 'is-active' : ''}`}
                  onClick={() => {
                    store.toggleWatchlist(epRef)
                    toast(inWatchlist ? `Removed ${episode.title} from watchlist` : `Added ${episode.title} to watchlist`)
                  }}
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
            {/* CAST SECTION */}
            {cast.length > 0 && (
              <div className="episode-detail-cast-section">
                <h3 className="episode-section-heading">Cast & Characters</h3>
                <div className="episode-cast-tags">
                  {cast.map((actor) => (
                    <Link
                      key={actor}
                      to={`/search?q=${encodeURIComponent(actor)}`}
                      className="episode-cast-pill"
                      onClick={onClose}
                      title={`Search for titles involving ${actor}`}
                    >
                      <Icon name="user" size={14} />
                      <span>{actor}</span>
                    </Link>
                  ))}
                </div>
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
                      onClick={() => onSelectSeason(sNum)}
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

function EpisodeStill({ episode, episodeRef, seriesId, seasonNumber, seriesBackdropUrl }: {
  episode: EpisodeModalItem
  episodeRef: string
  seriesId: string
  seasonNumber: number
  seriesBackdropUrl?: string
}) {
  const [rendered, setRendered] = useState<RenderedArtwork>({ status: 'loading' })
  const providedStill = episode.still !== seriesBackdropUrl ? episode.still : undefined
  const matchedStill = !providedStill
    ? artworkEngine.getArtwork(`episode:still:${seriesId}:${seasonNumber}:${episode.number}`, 'episode-still')
    : null
  const matchedEpisodeSource = matchedStill?.sourceUrl !== seriesBackdropUrl ? matchedStill?.sourceUrl : undefined
  const episodeStill = providedStill || matchedEpisodeSource
  const customStill = getCustomArtwork(episodeRef, 'episode-still')?.dataUrl
  const source = rendered.status === 'loaded' ? rendered.sourceUrl : null
  const providerName = matchedStill?.sourceProvider === 'tvmaze' ? 'TVmaze'
    : matchedStill?.sourceProvider === 'tmdb' ? 'TMDB'
    : matchedStill?.sourceProvider === 'tvdb' ? 'TheTVDB'
    : null
  const showProvider = Boolean(source && source === matchedEpisodeSource && providerName)
  const showSeriesBackdrop = Boolean(source && source === seriesBackdropUrl && source !== episodeStill && source !== customStill)
  const showUnavailable = rendered.status === 'unavailable'

  return (
    <>
      <Art
        src={episodeStill || seriesBackdropUrl || ''}
        alt={episode.title}
        contentId={episodeRef}
        artworkType="episode-still"
        candidateSrcs={[episodeStill, seriesBackdropUrl].filter((url): url is string => Boolean(url))}
        eager
        fallbackIcon="series"
        className="episode-detail-hero-media"
        onArtworkState={setRendered}
      />
      {source && source === customStill && (
        <span className="episode-detail-artwork-source" aria-label="Artwork source">Your episode still</span>
      )}
      {showProvider && (
        <span className="episode-detail-artwork-source" aria-label="Artwork source" title={matchedStill?.attribution}>
          Artwork from {providerName}
        </span>
      )}
      {(showSeriesBackdrop || showUnavailable) && (
        <span className={`episode-detail-fallback-badge${showUnavailable ? ' is-unavailable' : ''}`}>
          <Icon name="info" size={14} aria-hidden="true" />
          <span>{showSeriesBackdrop ? 'Episode-specific still unavailable (series backdrop shown)' : 'Episode still unavailable'}</span>
        </span>
      )}
    </>
  )
}
