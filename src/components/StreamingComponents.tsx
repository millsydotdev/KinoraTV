import { type TitleClassificationDisplay } from '../lib/titleClassification'
import { isPairedArtworkContentId } from '../lib/pairedXtreamArtwork'
import { uiScrollBehavior } from '../lib/motion'
import { useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Icon, type IconName } from './Icon'
import { useStore } from '../state/store'
import { useSavedMembershipAction } from './useSavedMembershipAction'
import { useCardContextMenu, artworkRefFromDetailRoute, useStalkerCardPoster, XtreamArt } from './Tiles'
import { Art } from './ui'
import { TitleClassificationBadge } from './AgeRatingBadge'
import { TechnicalBadge, type TechnicalFormat } from './TechnicalBadges'
import { deriveMediaBadges } from '../lib/qualityBadges'
import { useArtwork } from '../lib/useArtwork'
import { toCustomArtworkType } from '../lib/artworkResolver'
import { bundledEditorialStill } from '../lib/bundledEditorialStill'
import { useLocalMedia } from '../state/localMedia'
import { useGenreCustomizations } from '../state/genreCustomizations'
import type { ArtworkType } from '../data/artworkEngine'
import '../screens/MediaStreaming.css'

export interface NavTabItem {
  id: string
  label: string
  icon: IconName
}

export function StreamingHeader({
  icon,
  title,
  subtitle,
  tabs,
  activeTab,
  onTabChange,
  actions,
}: {
  icon: IconName
  title: string
  subtitle: string
  tabs: NavTabItem[]
  activeTab: string
  onTabChange: (tabId: string) => void
  actions?: ReactNode
}) {
  return (
    <div className="streaming-header-wrap">
      <div className="streaming-header-top">
        <div className="streaming-title-group">
          <div className="streaming-icon-badge" aria-hidden="true">
            <Icon name={icon} size={22} />
          </div>
          <div className="streaming-title-meta">
            <h1 className="streaming-title">{title}</h1>
            <p className="streaming-subtitle">{subtitle}</p>
          </div>
        </div>
        <div className="streaming-header-actions">
          {actions}
        </div>
      </div>
      <nav className="streaming-nav-tabs" aria-label={`${title} navigation`}>
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              className={`streaming-nav-pill ${isActive ? 'is-active' : ''}`}
              aria-pressed={isActive}
              onClick={() => onTabChange(tab.id)}
            >
              <Icon name={tab.icon} size={15} />
              <span>{tab.label}</span>
            </button>
          )
        })}
      </nav>
    </div>
  )
}

export interface HeroSlideData {
  id: string
  kicker: string
  title: string
  synopsis: string
  art?: string
  posterUrl?: string
  backdropUrl?: string
  artworkKey?: string | null
  backdropArtworkKey?: string | null
  year: number | string
  genre: string
  runtime?: string
  classification?: TitleClassificationDisplay | null
  badges?: string[]
  playUrl: string
  canPlay?: boolean
  detailUrl: string
  itemRef: string
  trailerUrl?: string
  sourcePreview?: boolean
}

export function StreamingHero({
  slides,
  activeIndex,
  onPrev,
  onNext,
  onSelectIndex,
  isTv = false,
  onPlayTrailer,
}: {
  slides: HeroSlideData[]
  activeIndex: number
  onPrev: () => void
  onNext: () => void
  onSelectIndex: (idx: number) => void
  isTv?: boolean
  onPlayTrailer?: (slide: HeroSlideData, watchUrl?: string) => void
}) {
  const store = useStore()
  const membership = useSavedMembershipAction()

  const current = slides.length > 0 ? slides[activeIndex % slides.length] : undefined
  const heroArtType: ArtworkType = isTv ? 'series-backdrop' : 'movie-backdrop'
  const pairedHero=isPairedArtworkContentId(current?.itemRef)
  const resolvedHero = useArtwork({
    contentId: pairedHero?undefined:current?.itemRef,
    title: pairedHero?'':current?.title || '',
    type: heroArtType,
    providerArt: pairedHero?undefined:current?.backdropUrl,
    year: current && typeof current.year === 'number' ? current.year : Number(current?.year) || null,
    autoEnrich: !pairedHero && Boolean(current),
  })

  const posterType: ArtworkType = isTv ? 'series-poster' : 'movie-poster'
  // Directory previews are not title posters. Paired source art remains on its native-key path.
  const ownsPoster = !pairedHero && Boolean(current && !current.itemRef.startsWith('res:'))
  const resolvedPoster = useArtwork({
    contentId: ownsPoster ? current?.itemRef : undefined,
    title: ownsPoster ? current?.title || '' : '',
    type: posterType,
    providerArt: ownsPoster ? current?.posterUrl || current?.art : undefined,
    year: current && typeof current.year === 'number' ? current.year : Number(current?.year) || null,
    autoEnrich: false,
  })
  const heroCandidates = pairedHero ? [] : [...new Set([
    ...(resolvedHero.isGenuine ? [resolvedHero.src, ...(resolvedHero.candidateSrcs ?? [])] : []),
    store.demoTitles && ownsPoster ? bundledEditorialStill(current?.art) : undefined,
    ...(ownsPoster && resolvedPoster.isGenuine ? [resolvedPoster.src, ...(resolvedPoster.candidateSrcs ?? [])] : []),
  ].filter((src): src is string => Boolean(src)))]

  if (slides.length === 0 || !current) return null

  const inWatchlist = store.library.watchlist.includes(current.itemRef)
  const exactWatchRoute = '/watch/' + encodeURIComponent(current.itemRef)
  // An entry leading to title details or episode selection is not a Watch action.
  const watchUrl = current.canPlay !== false && current.playUrl === exactWatchRoute && current.detailUrl !== exactWatchRoute
    ? exactWatchRoute : undefined

  return (
    <section className="streaming-hero" aria-label={`Featured ${isTv ? 'TV Show' : 'Movie'}`}>
      <div className="streaming-hero-art">
        {pairedHero || current.backdropArtworkKey || current.artworkKey ? (
          <XtreamArt
            artworkKey={current.backdropArtworkKey || current.artworkKey}
            fallbackArtworkKey={current.backdropArtworkKey ? current.artworkKey : undefined}
            contentId={current.itemRef}
            artType={heroArtType}
            alt={current.title}
            eager
            className="hero-art"
            fallbackTitle={current.title}
            fallbackYear={typeof current.year === 'number' ? current.year : Number(current.year) || null}
            fallbackIcon={isTv ? 'series' : 'film'}
          />
        ) : (
          <Art
            src={heroCandidates[0] || ''}
            fitMode="backdrop"
            alt={current.title}
            contentId={current.itemRef}
            artworkType={toCustomArtworkType(heroArtType)}
            candidateSrcs={heroCandidates.slice(1)}
            eager
            className="hero-art"
            fallbackIcon={isTv ? 'series' : 'film'}
            fallbackYear={typeof current.year === 'number' ? current.year : Number(current.year) || null}
          />
        )}
      </div>
      <div className="streaming-hero-scrim" aria-hidden="true" />

      <div className="streaming-hero-content">
        <div className="streaming-hero-kicker">
          <span>{current.kicker}</span>
        </div>

        <h2 className={isTv ? 'streaming-hero-title-tv' : 'streaming-hero-title-movie'}>
          {current.title}
        </h2>

        <p className="streaming-hero-synopsis">{current.synopsis}</p>

        <div className="streaming-hero-meta force-dark">
          {store.prefs.showMediaRatings && <TitleClassificationBadge display={current.classification} />}
          {current.badges?.map((b) => (
            <TechnicalBadge key={b} format={b as TechnicalFormat} />
          ))}
          {current.year && (
            <>
              <span className="streaming-meta-sep">•</span>
              <span>{current.year}</span>
            </>
          )}
          {current.genre && (
            <>
              <span className="streaming-meta-sep">•</span>
              <span>{current.genre}</span>
            </>
          )}
          {current.runtime && (
            <>
              <span className="streaming-meta-sep">•</span>
              <span>{current.runtime}</span>
            </>
          )}
        </div>

        <div className="streaming-hero-actions">
          {!watchUrl ? (
            <Link to={current.detailUrl} className="streaming-btn-watch">
              <Icon name="info" size={17} />
              <span>View details</span>
            </Link>
          ) : (
            <>
              <Link to={watchUrl} className="streaming-btn-watch">
                <Icon name="play" size={18} />
                <span>Watch Now</span>
              </Link>
              <Link to={current.detailUrl} className="streaming-btn-pill">
                <Icon name="info" size={17} />
                <span>Details</span>
              </Link>
            </>
          )}
          <button
            type="button"
            className="streaming-btn-pill"
            aria-pressed={inWatchlist}
            disabled={membership.isPending('watchlist', current.itemRef)}
            aria-busy={membership.isPending('watchlist', current.itemRef)}
            onClick={() => membership.change('watchlist', current.itemRef, !inWatchlist,
              inWatchlist ? `Removed ${current.title} from your list` : `Added ${current.title} to your list`, true)}
          >
            <Icon name={inWatchlist ? 'check' : 'plus'} size={17} />
            <span>{membership.isPending('watchlist', current.itemRef) ? 'Requesting…' : inWatchlist ? 'In My List' : 'Add to My List'}</span>
          </button>
          {onPlayTrailer && current.trailerUrl?.trim() && (
            <button
              type="button"
              className="streaming-btn-pill"
              onClick={() => onPlayTrailer(current, watchUrl)}
              aria-label={(current.sourcePreview ? "View source preview for " : "Watch trailer for ") + current.title}
            >
              <Icon name="film" size={17} />
              <span>{current.sourcePreview ? 'Preview' : 'Trailer'}</span>
            </button>
          )}
        </div>
      </div>

      {slides.length > 1 && (
        <div className="streaming-hero-carousel">
          <div className="streaming-carousel-dots" role="tablist" aria-label="Featured carousel slides">
            {slides.slice(0, 5).map((s, idx) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={idx === (activeIndex % slides.length)}
                className={`streaming-dot ${idx === (activeIndex % slides.length) ? 'is-active' : ''}`}
                onClick={() => onSelectIndex(idx)}
                aria-label={`Go to slide ${idx + 1}`}
              />
            ))}
          </div>
          <div className="streaming-carousel-nav">
            <button
              type="button"
              className="streaming-nav-arrow"
              onClick={onPrev}
              aria-label="Previous slide"
              title="Previous slide"
            >
              <Icon name="left" size={16} />
            </button>
            <button
              type="button"
              className="streaming-nav-arrow"
              onClick={onNext}
              aria-label="Next slide"
              title="Next slide"
            >
              <Icon name="right" size={16} />
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

export interface GenreItem {
  id: string
  name: string
  art?: string
}

export function StreamingGenreRow({
  genres,
  selectedGenre,
  onSelectGenre,
  onViewAll,
}: {
  genres: GenreItem[]
  selectedGenre: string | null
  onSelectGenre: (genreName: string) => void
  onViewAll: () => void
}) {
  const { resolveArtwork } = useGenreCustomizations()
  return (
    <section className="streaming-genre-section" aria-label="Browse by Genre">
      <div className="streaming-genre-header">
        <h2 className="streaming-rail-title">
          <span>Browse by Genre</span>
        </h2>
        <button
          type="button"
          className="streaming-view-all"
          onClick={onViewAll}
        >
          <span>View All Genres</span>
          <Icon name="right" size={14} />
        </button>
      </div>

      <div className="streaming-genre-track" role="list">
        {genres.map((g) => {
          const isActive = selectedGenre === g.name
          const resolved = resolveArtwork(g.id, 'landscape')
          const artSrc = resolved.url || g.art || ''
          return (
            <button
              key={g.id}
              type="button"
              role="listitem"
              className={`streaming-genre-tile ${isActive ? 'is-active' : ''}`}
              style={{ background: resolved.cssGradient }}
              onClick={() => onSelectGenre(g.name)}
              title={`Browse ${g.name}`}
            >
              {artSrc && (
                <img
                  src={artSrc}
                  alt={g.name}
                  className="streaming-genre-tile-art"
                  loading="lazy"
                />
              )}
              <div className="streaming-genre-tile-scrim" />
              <span className="streaming-genre-tile-label">{g.name}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

export function StreamingRail({
  title,
  iconName,
  iconColor = '#ff253b',
  onSeeAll,
  children,
}: {
  title: string
  iconName?: IconName
  iconColor?: string
  onSeeAll?: () => void
  children: ReactNode
}) {
  const trackRef = useRef<HTMLDivElement>(null)
  const [canLeft, setCanLeft] = useState(false)
  const [canRight, setCanRight] = useState(true)

  const checkScroll = () => {
    const el = trackRef.current
    if (!el) return
    setCanLeft(el.scrollLeft > 10)
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 10)
  }

  const scroll = (direction: -1 | 1) => {
    const el = trackRef.current
    if (!el) return
    const step = Math.max(300, Math.floor(el.clientWidth * 0.75))
    el.scrollBy({ left: direction * step, behavior: uiScrollBehavior() })
  }

  return (
    <section className="streaming-rail-wrap" aria-label={title}>
      <div className="streaming-rail-header">
        <h2 className="streaming-rail-title">
          {iconName && (
            <span className="streaming-rail-icon" style={{ color: iconColor }} aria-hidden="true">
              <Icon name={iconName} size={18} />
            </span>
          )}
          <span>{title}</span>
        </h2>
        {onSeeAll && (
          <button
            type="button"
            className="streaming-view-all"
            onClick={onSeeAll}
          >
            <span>See All</span>
            <Icon name="right" size={14} />
          </button>
        )}
      </div>

      <div className="streaming-rail-stage">
        <button
          type="button"
          className="streaming-rail-btn is-left"
          onClick={() => scroll(-1)}
          disabled={!canLeft}
          aria-label={`Scroll ${title} left`}
        >
          <Icon name="left" size={18} />
        </button>

        <div
          ref={trackRef}
          className="streaming-rail-track"
          onScroll={checkScroll}
        >
          {children}
        </div>

        <button
          type="button"
          className="streaming-rail-btn is-right"
          onClick={() => scroll(1)}
          disabled={!canRight}
          aria-label={`Scroll ${title} right`}
        >
          <Icon name="right" size={18} />
        </button>
      </div>
    </section>
  )
}

export function StreamingProviderPrompt({
  kind,
}: {
  kind: 'movies' | 'tv'
}) {
  const isMovies = kind === 'movies'
  return (
    <aside className="streaming-provider-prompt" aria-label="On-demand provider connection">
      <div className="streaming-provider-prompt-icon" aria-hidden="true">
        <Icon name={isMovies ? 'film' : 'tv'} size={22} />
      </div>
      <div className="streaming-provider-prompt-content">
        <strong className="streaming-provider-prompt-title">
          Connect an On-Demand Provider
        </strong>
        <p className="streaming-provider-prompt-desc">
          {isMovies
            ? 'Add an Xtream compatible provider in Sources to stream films on demand, or explore the digital preservation works below.'
            : 'Add an Xtream compatible provider in Sources to stream television series on demand, or explore the open broadcast archive below.'}
        </p>
      </div>
      <div className="streaming-provider-prompt-actions">
        <Link to="/sources/add?kind=xtream" className="btn btn-primary btn-small">
          <Icon name="plus" size={15} />
          <span>Add Provider</span>
        </Link>
        <Link to="/sources" className="btn btn-ghost btn-small">
          <Icon name="sources" size={15} />
          <span>Sources</span>
        </Link>
      </div>
    </aside>
  )
}

export function StreamingCard({
  to,
  title,
  sub,
  art,
  artworkKey,
  badges,
  episodeBadge,
  seasonNumber,
  episodeNumber,
  itemRef,
  watched = false,
  progress = null,
  layout = 'wide',
}: {
  to: string
  title: string
  sub?: string
  art?: string
  artworkKey?: string | null
  badges?: string[]
  episodeBadge?: string
  seasonNumber?: number | null
  episodeNumber?: number | null
  itemRef?: string
  watched?: boolean
  progress?: number | null
  layout?: 'wide' | 'poster' | 'landscape'
}) {
  const { onContextMenu, touchProps, menu } = useCardContextMenu(to, title, itemRef)
  const isPoster = layout === 'poster'
  const routeOwner=artworkRefFromDetailRoute(to)
  const resolvedId = routeOwner&&(routeOwner.startsWith('movie:stalker:')||itemRef?.startsWith('movie:stalker:')||isPairedArtworkContentId(routeOwner))?routeOwner:itemRef || routeOwner
  const stalkerCard=Boolean(resolvedId?.startsWith('movie:stalker:'))
  const stalkerPoster=useStalkerCardPoster(resolvedId)
  const paired=isPairedArtworkContentId(resolvedId)
  const localOwner = resolvedId?.match(/^local-(?:movie|series|episode):(.+)$/)?.[1]
  const isEpisode = localOwner ? resolvedId?.startsWith('local-episode:') : Boolean(episodeBadge) || Boolean(itemRef?.startsWith('episode:'))
  const isSeries = localOwner ? resolvedId?.startsWith('local-series:') || isEpisode : isEpisode || to.startsWith('/series') || Boolean(itemRef?.startsWith('series:'))
  const cardArtType: ArtworkType = localOwner && isEpisode ? 'episode-still' : isPoster
    ? isSeries ? 'series-poster' : 'movie-poster'
    : isEpisode ? 'episode-still' : isSeries ? 'series-backdrop' : 'movie-backdrop'
  const { catalogueRevision, catalogueStatus } = useLocalMedia()
  const localCatalogueKey = catalogueStatus === 'ready' ? catalogueRevision : catalogueStatus
  const resolvedCard = useArtwork({
    contentId: paired?undefined:resolvedId,
    title:paired?'':title,
    autoEnrich:!paired && !localOwner && !stalkerCard,
    type: cardArtType,
    providerArt: stalkerCard?stalkerPoster:paired || localOwner ? undefined : art,
    localMediaId: localOwner,
    localCatalogueKey: localOwner ? localCatalogueKey : undefined,
    localArt: localOwner && (cardArtType.endsWith('poster') || cardArtType === 'episode-still') ? art : undefined,
    seasonNumber,
    episodeNumber,
  })
  const localPoster = useArtwork({
    contentId: localOwner && !isEpisode ? resolvedId : undefined,
    title: localOwner && !isEpisode ? title : '',
    type: isSeries ? 'series-poster' : 'movie-poster',
    localMediaId: localOwner && !isEpisode && !isPoster ? localOwner : undefined,
    localCatalogueKey: localOwner && !isEpisode && !isPoster ? localCatalogueKey : undefined,
    localArt: localOwner && !isEpisode && !isPoster ? art : undefined,
    autoEnrich: false,
  })
  const localFallbackPoster = localOwner && !isEpisode && !isPoster && !resolvedCard.localArtworkChecking &&
    localPoster.isGenuine && localPoster.provider !== 'bundled'
    ? [localPoster.src, ...(localPoster.candidateSrcs ?? [])].filter((value): value is string => Boolean(value)) : []
  const effectiveArt = stalkerCard ? (stalkerPoster || '') : resolvedCard.src || (!localOwner ? art : '') || ''

  const mediaElement = !stalkerCard && !localOwner && (artworkKey || paired) ? (
    <XtreamArt
      artworkKey={artworkKey}
      contentId={resolvedId}
      artType={cardArtType}
      alt={title}
      className="streaming-card-art"
      fallbackTitle={title}
      fallbackIcon={isSeries ? 'series' : 'film'}
    />
  ) : (
    <Art
      src={effectiveArt}
      alt={title}
      contentId={resolvedId || to}
      artworkType={toCustomArtworkType(cardArtType)}
      candidateSrcs={stalkerCard?undefined:resolvedCard.candidateSrcs}
      requireLandscapeStill={cardArtType==='episode-still'}
      posterFallbackSources={localOwner ? localFallbackPoster : undefined}
      artworkGeneration={localOwner ? localCatalogueKey : undefined}
      artworkChecking={localOwner ? resolvedCard.localArtworkChecking || (!isEpisode && !isPoster && localPoster.localArtworkChecking) : undefined}
      fitMode={cardArtType==='episode-still' ? 'backdrop' : localOwner ? (!isPoster ? 'backdrop' : 'poster') : isPoster ? 'poster' : 'cover'}
      className="streaming-card-art"
      fallbackIcon={isSeries ? 'series' : isPoster ? 'film' : 'tv'}
    />
  )

  const cardQualityBadges = (badges ?? []).slice(0, 2) as TechnicalFormat[]

  const topBadgesElement = (
    <div className="streaming-card-top-badges force-dark">
      {episodeBadge && (
        <span className="streaming-card-badge is-episode">{episodeBadge}</span>
      )}
      {cardQualityBadges.map((b) => (
        <TechnicalBadge key={b} format={b} compact />
      ))}
      {watched && (
        <span className="streaming-card-badge" title="Watched">
          <Icon name="check" size={11} />
        </span>
      )}
    </div>
  )

  return (
    <>
      <Link
        to={to}
        className={isPoster ? 'streaming-card-poster' : 'streaming-card-wide'}
        onContextMenu={onContextMenu}
        {...touchProps}
        aria-label={`${title}${sub ? `, ${sub}` : ''}`}
      >
        {isPoster ? (
          <>
            <div className="streaming-card-poster-media">
              {mediaElement}
              {topBadgesElement}
              {progress != null && progress > 0 && progress < 1 && (
                <div className="streaming-card-progress" aria-hidden="true">
                  <div
                    className="streaming-card-progress-fill"
                    style={{ width: `${Math.round(progress * 100)}%` }}
                  />
                </div>
              )}
            </div>
            <div className="streaming-card-poster-caption">
              <strong className="streaming-card-title" title={title}>{title}</strong>
              {sub && <span className="streaming-card-sub" title={sub}>{sub}</span>}
            </div>
          </>
        ) : (
          <>
            {mediaElement}
            <div className="streaming-card-scrim" />
            {topBadgesElement}
            <div className="streaming-card-bottom">
              <strong className="streaming-card-title" title={title}>{title}</strong>
              {sub && <span className="streaming-card-sub" title={sub}>{sub}</span>}
            </div>
            {progress != null && progress > 0 && progress < 1 && (
              <div className="streaming-card-progress" aria-hidden="true">
                <div
                  className="streaming-card-progress-fill"
                  style={{ width: `${Math.round(progress * 100)}%` }}
                />
              </div>
            )}
          </>
        )}
      </Link>
      {menu}
    </>
  )
}

export function StreamingEmptyState({
  kind,
  disabledSources = false,
  emptyCatalogue = false,
  onAddProvider,
  onOpenSources,
}: {
  kind: 'movies' | 'tv'
  disabledSources?: boolean
  emptyCatalogue?: boolean
  onAddProvider: () => void
  onOpenSources: () => void
}) {
  const isMovies = kind === 'movies'
  const title = disabledSources
    ? (isMovies ? 'Movie Provider Disabled' : 'TV Show Provider Disabled')
    : emptyCatalogue
      ? (isMovies ? 'No Movies in Connected Catalogue' : 'No TV Shows in Connected Catalogue')
      : (isMovies ? 'No Movie Provider Connected' : 'No TV Show Provider Connected')

  const desc = disabledSources
    ? `Your connected on-demand provider is currently disabled in Sources. Enable it in Sources to stream ${isMovies ? 'films' : 'series and episodes'}, or add an Xtream compatible provider in Sources.`
    : emptyCatalogue
      ? `Your connected provider is online, but no ${isMovies ? 'movies were found in its on-demand library' : 'TV shows were found in its on-demand library'}. Try refreshing the source or adding another provider in Sources.`
      : isMovies
        ? 'Your live TV playlists provide broadcast television, not on-demand movies. Add an Xtream compatible provider in Sources to stream films, or explore indexed media archives.'
        : 'Your live TV playlists provide broadcast television, not on-demand television series. Add an Xtream compatible provider in Sources to stream series and episodes.'

  return (
    <div className="streaming-empty-card" role="region" aria-label={title}>
      <div className="streaming-empty-icon-wrap" aria-hidden="true">
        <Icon name={isMovies ? 'film' : 'tv'} size={32} />
      </div>
      <h2 className="streaming-empty-title">{title}</h2>
      <p className="streaming-empty-desc">{desc}</p>
      <div className="streaming-empty-actions">
        <button
          type="button"
          className="btn btn-primary"
          onClick={onAddProvider}
        >
          <Icon name="plus" size={16} />
          <span>Add On-Demand Provider</span>
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={onOpenSources}
        >
          <Icon name="sources" size={16} />
          <span>Manage Sources</span>
        </button>
        <Link to="/archives" className="btn btn-ghost">
          <span>Public Media Archives</span>
        </Link>
      </div>
    </div>
  )
}

/** Technical properties declared by the source, never inferred from the displayed title. */
export function getTechnicalBadges(item: Parameters<typeof deriveMediaBadges>[0]): string[] {
  return deriveMediaBadges(item)
}
