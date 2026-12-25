import { cataloguePublisherLabel } from '../data/cataloguePublisher'
import { displayClassificationForTitle, displayClassificationForMediaServer } from '../lib/titleClassification'
import { mediaServerDownloadNotice } from '../lib/downloadAdmission'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { movieById, movies } from '../data/catalog'
import { localMovieRef, mediaServerMovieRef, movieRef, runtimeLabel } from '../data/refs'
import { describeMediaServerCatalogueAccess, mediaServerManager, type MediaServerItem } from '../lib/mediaServer'
import { useLocalMedia } from '../state/localMedia'
import { type LocalMovie, type XtreamMovieDetails } from '../lib/native'
import { Icon } from '../components/Icon'
import { Tabs } from '../components/design-system/Tabs'
import { TitleActions } from '../components/TitleActions'
import { matchesCreditTitleOwner, PersonCreditList } from '../components/PersonCreditList'
import { PageHeader } from '../components/PageHeader'
import { MediaServerTitleBackdrop } from '../components/MediaServerTitleBackdrop'
import { PosterCard, Section, XtreamArt } from '../components/Tiles'
import { useToast } from '../components/Toast'
import { useSavedMembershipAction } from '../components/useSavedMembershipAction'
import { Art, DemoNote, ProgressBar, StateBlock, type RenderedArtwork, TitleArtworkStatus } from '../components/ui'
import { OpenTitleArtworkCredit } from '../components/OpenTitleArtworkCredit'
import { verifiedOpenTitleArtwork, verifiedOpenTitlePoster } from '../lib/openTitleArtwork'
import { progressOf, useStore, type XtreamTitle } from '../state/store'
import { hasNonChildSourceClassification, isTitleKidSafe, isXtreamTitleKidSafe } from '../lib/kidsMode'
import { TitleClassificationBadge, MediaServerCommunityScore } from '../components/AgeRatingBadge'
import { TechnicalBadge } from '../components/TechnicalBadges'
import { deriveMediaBadges, resolutionFromDimensions } from '../lib/qualityBadges'
import { Breadcrumbs } from '../components/Breadcrumbs'
import { ArtworkLightboxModal, artworkSourceLabel, type ArtworkLightboxItem } from '../components/ArtworkLightboxModal'
import { CollectionDialog } from '../components/CollectionDialog'
import { LocalTitleExtras } from '../components/LocalTitleExtras'
import { RatingControls } from '../components/RatingControls'
import { TrailerPlayerModal } from '../components/TrailerPlayerModal'
import type { MediaResource } from '../data/personalLibrary'
import { VERIFICATION_STATUS_META } from '../data/personalLibrary'
import { classifyMediaResource } from '../data/provenance'
import { OPEN_MOVIES } from '../data/openCatalogue'
import { findAlternateVodVariants } from '../lib/vodAggregation'
import { bundledEditorialStill } from '../lib/bundledEditorialStill'
import { useArtwork, useArtworkRegistryRevision } from '../lib/useArtwork'
import { resolveRichMovieDetails, type MovieMetadataDetails, loadMetadataConfig, matchesRichMetadataOwner } from '../data/metadataProviders'
import { artworkEngine } from '../data/artworkEngine'
import './Detail.css'

const movieDetailTabs = [
  { id: 'overview', label: 'Overview' },
  { id: 'cast', label: 'Cast & Crew' },
  { id: 'trailers', label: 'Trailers' },
  { id: 'related', label: 'Related' },
] as const

export function MovieDetail() {
  const { id = '' } = useParams()
  const movie = movieById(id)
  const store = useStore()
  const { catalogue: localCatalogue } = useLocalMedia()
  const [trailerOpen, setTrailerOpen] = useState(false)
  const [activeDetailTab, setActiveDetailTab] = useState<'overview' | 'cast' | 'trailers' | 'related'>('overview')

  if (id.startsWith('ms:')) {
    const [, serverId = '', ...idParts] = id.split(':')
    const itemId = idParts.join(':')
    const msItem = mediaServerManager.getCachedItems(serverId).find((it) => it.id === itemId && it.kind === 'movie')
    if (msItem) {
      if (store.isKidsMode && hasNonChildSourceClassification(msItem.sourceClassification)) {
        return (
          <div className="page" style={{ padding: '48px 24px', textAlign: 'center' }}>
            <StateBlock icon="lock" title="Restricted in Kids Mode"
              action={<Link to="/movies" className="btn btn-primary">Browse Family Movies</Link>}>
              This title is restricted for child profiles by the active content policy.
            </StateBlock>
          </div>
        )
      }
      const serverName = mediaServerManager.loadServers().find((s) => s.id === serverId)?.name ?? msItem.serverType.toUpperCase()
      return <MediaServerMovieDetail key={mediaServerMovieRef(serverId,itemId)} item={msItem} serverName={serverName} />
    }
  }

  if (id.startsWith('local-movie:')) {
    const localId = id.slice('local-movie:'.length)
    const localMovie = localCatalogue.movies.find((m) => m.id === localId)
    if (localMovie) {
      return <LocalMovieDetail movie={localMovie} />
    }
  }

  if (movie && store.isKidsMode && !isTitleKidSafe(movie)) {
    return (
      <div className="page" style={{ padding: '48px 24px', textAlign: 'center' }}>
        <StateBlock
          icon="lock"
          title="Restricted in Kids Mode"
          action={<Link to="/movies" className="btn btn-primary">Browse Family Movies</Link>}
        >
          {movie.title} is blocked for child profiles by the active content policy.
        </StateBlock>
      </div>
    )
  }

  const exactImported = store.xtreamCatalogue.movies.find(item => `xt:${item.sourceId}:${item.id}` === id)
  const legacyImported = id.startsWith('xt:') ? [] : store.xtreamCatalogue.movies.filter(item => String(item.id) === id)
  const imported = exactImported ?? (legacyImported.length === 1 ? legacyImported[0] : undefined)

  if (imported) {
    if (store.isKidsMode && !isXtreamTitleKidSafe(imported)) {
      return (
        <div className="page" style={{ padding: '48px 24px', textAlign: 'center' }}>
          <StateBlock
            icon="lock"
            title="Restricted in Kids Mode"
            action={<Link to="/movies" className="btn btn-primary">Browse Family Movies</Link>}
          >
            {imported.name} is restricted for child profiles.
          </StateBlock>
        </div>
      )
    }
    return <XtreamMovieDetail key={`${imported.sourceId}:${imported.id}`} movie={imported} />
  }

  const cleanResId = id.replace(/^res:/, '')
  const publicRes = store.mediaLibrary.allResources.find((r) => r.id === cleanResId || r.id === id)
  if (publicRes && (publicRes.category === 'movies' || publicRes.subcategory.includes('film') || publicRes.subcategory.includes('cinema') || publicRes.subcategory.includes('archive') || publicRes.subcategory.includes('streaming'))) {
    return <PublicDiscoveryFilmDetail resource={publicRes} />
  }

  const isSampleProvider = typeof window !== 'undefined' && window.sessionStorage?.getItem('kinora.sample_provider_view') === '1'

  if (!store.demoTitles && !isSampleProvider) {
    const isOpenMovie = movie ? OPEN_MOVIES.some((om) => om.id === movie.id) : false
    if (movie && !isOpenMovie) {
      return (
        <div className="page detail-page">
          <PageHeader title="Movies" />
          <div style={{ maxWidth: 720, margin: '60px auto', padding: '0 20px' }}>
            <StateBlock
              icon="film"
              title="Movie Unavailable in Personal Sources"
              action={
                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'center' }}>
                  <Link to="/movies" className="btn btn-primary">
                    <Icon name="film" size={16} />
                    <span>Browse Movie Catalogue</span>
                  </Link>
                  <Link to="/sources?tab=active" className="btn btn-secondary">
                    <Icon name="plus" size={16} />
                    <span>Connect On-Demand Provider</span>
                  </Link>
                </div>
              }
            >
              "{movie.title}" is not available in your currently connected personal sources. You can connect an on-demand provider in Sources or explore Kinora's verified public discovery film archives to watch full-length feature films.
            </StateBlock>
          </div>
        </div>
      )
    }
    if (!movie) {
      return (
        <div className="page">
          <PageHeader title="Movies" />
          <StateBlock icon="film" title="Film not found" action={<Link to="/movies" className="btn btn-primary">Browse films</Link>}>
            There is no film at this address in the available catalogue.
          </StateBlock>
        </div>
      )
    }
  }
  if (!movie) {
    return (
      <div className="page">
        <PageHeader title="Movies" />
        <StateBlock icon="film" title="Film not found" action={<Link to="/movies" className="btn btn-primary">Browse films</Link>}>
          There is no film at this address in the available catalogue.
        </StateBlock>
      </div>
    )
  }

  const ref = movieRef(movie.id)
  const watched = store.library.watched.includes(ref)
  const progress = progressOf(store.library, ref)
  const similar = movies.filter((m) => m.id !== movie.id && m.genres.some((g) => movie.genres.includes(g)))

  return <MovieDetailView key={ref} movie={movie} itemRef={ref} watched={watched} progress={progress} similar={similar} trailerOpen={trailerOpen} setTrailerOpen={setTrailerOpen} activeDetailTab={activeDetailTab} setActiveDetailTab={setActiveDetailTab} />
}

function MovieDetailView({
  movie,
  itemRef: ref,
  watched,
  progress,
  similar,
  trailerOpen,
  setTrailerOpen,
  activeDetailTab,
  setActiveDetailTab,
}: {
  movie: NonNullable<ReturnType<typeof movieById>>
  itemRef: string
  watched: boolean
  progress: number | null
  similar: ReturnType<typeof movies.filter>
  trailerOpen: boolean
  setTrailerOpen: (v: boolean) => void
  activeDetailTab: 'overview' | 'cast' | 'trailers' | 'related'
  setActiveDetailTab: (t: 'overview' | 'cast' | 'trailers' | 'related') => void
}) {
  const store = useStore()
  const isSampleProvider = typeof window !== 'undefined' && window.sessionStorage?.getItem('kinora.sample_provider_view') === '1'
  const toast = useToast()
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const [heroReceipt, setHeroReceipt] = useState<{owner: string; artwork: RenderedArtwork}>()
  const [posterReceipt, setPosterReceipt] = useState<{owner: string; artwork: RenderedArtwork}>()
  const rememberHero = useCallback((artwork: RenderedArtwork) => setHeroReceipt({owner: ref, artwork}), [ref])
  const rememberPoster = useCallback((artwork: RenderedArtwork) => setPosterReceipt({owner: ref, artwork}), [ref])
  const [cachedRichMeta, setRichMeta] = useState<MovieMetadataDetails | null>(() => {
    const cached = artworkEngine.getMetadataDetails(ref)
    return cached && !('seasons' in cached) ? cached : null
  })
  useArtworkRegistryRevision()
  const metadataConfig = loadMetadataConfig()
  const detailProvider = cachedRichMeta?.provider ?? 'tmdb'
  const richMeta = cachedRichMeta && matchesRichMetadataOwner({title:movie.title,year:movie.year,imdbId:movie.imdbId},cachedRichMeta) && (
    detailProvider === 'tmdb' ? metadataConfig.tmdbEnabled && Boolean(metadataConfig.tmdbApiKey?.trim()) :
    detailProvider === 'tvmaze' ? metadataConfig.tvmazeEnabled :
    detailProvider === 'tvdb' ? metadataConfig.tvdbEnabled && Boolean(metadataConfig.tvdbApiKey?.trim()) : false
  ) ? cachedRichMeta : null


  useEffect(() => {
    let active = true
    const cached = artworkEngine.getMetadataDetails(ref)
    if (cached && !('seasons' in cached) && matchesRichMetadataOwner({title:movie.title,year:movie.year,imdbId:movie.imdbId},cached)) {
      setRichMeta(cached)
      return
    }
    void resolveRichMovieDetails({
      title: movie.title,
      year: movie.year,
      imdbId: movie.imdbId,
    }).then((details) => {
      if (active && details && matchesRichMetadataOwner({title:movie.title,year:movie.year,imdbId:movie.imdbId},details)) {
        artworkEngine.setMetadataDetails(ref, details)
        setRichMeta(details)
      }
    })
    return () => {
      active = false
    }
  }, [ref, movie.title, movie.year, movie.imdbId])

  const resolvedBackdrop = useArtwork({
    contentId: ref,
    title: movie.title,
    type: 'movie-backdrop',
    providerArt: movie.backdropUrl,
    imdbId: richMeta?.imdbId || movie.imdbId,
    year: movie.year,
  })
  const resolvedPoster = useArtwork({
    contentId: ref,
    title: movie.title,
    type: 'movie-poster',
    providerArt: movie.posterUrl || movie.art,
    imdbId: richMeta?.imdbId || movie.imdbId,
    year: movie.year,
  })

  const effectiveGenres = richMeta?.genres?.length ? richMeta.genres : movie.genres
  const effectiveSynopsis = richMeta?.overview || movie.synopsis
  const trailerUrl = movie.trailerUrl?.trim()
  const bundledStill = store.demoTitles || isSampleProvider ? bundledEditorialStill(movie.art) : undefined
  const effectiveBackdrop = resolvedBackdrop.src || movie.backdropUrl || bundledStill || ''
  const effectivePoster = resolvedPoster.src || movie.posterUrl || movie.art

  const ownedHeroPoster = !effectiveBackdrop && resolvedPoster.isGenuine && Boolean(verifiedOpenTitlePoster(ref, resolvedPoster.src))
  const decodedHeroUrl = heroReceipt?.owner === ref && heroReceipt.artwork.status === 'loaded' ? heroReceipt.artwork.sourceUrl : undefined
  const decodedPosterUrl = posterReceipt?.owner === ref && posterReceipt.artwork.status === 'loaded' ? posterReceipt.artwork.sourceUrl : undefined
  const creditedPosterUrl = verifiedOpenTitlePoster(ref, decodedHeroUrl) ? decodedHeroUrl : decodedPosterUrl
  const posterOnlyCandidate = ownedHeroPoster && (!effectivePoster || effectivePoster === resolvedPoster.src)
  const decodedOwnPosterFallback = Boolean(verifiedOpenTitlePoster(ref, decodedHeroUrl)) && decodedHeroUrl === effectivePoster
  const singlePoster = posterOnlyCandidate || decodedOwnPosterFallback
  const creditedBackdropUrl = verifiedOpenTitleArtwork(ref, decodedHeroUrl)?.role === 'backdrop' ? decodedHeroUrl : undefined
  const artworkItems: ArtworkLightboxItem[] = []
  if (effectiveBackdrop) artworkItems.push({
    role: 'Backdrop',
    url: effectiveBackdrop,
    candidateUrls: resolvedBackdrop.candidateSrcs,
    candidateSources: Object.fromEntries((resolvedBackdrop.candidateSrcs ?? []).map(url=>[url,artworkSourceLabel(url,resolvedBackdrop)])),
    source: artworkSourceLabel(effectiveBackdrop, resolvedBackdrop),
  })
  if (effectivePoster && effectivePoster !== effectiveBackdrop) artworkItems.push({
    role: 'Poster',
    url: effectivePoster,
    candidateUrls: resolvedPoster.candidateSrcs,
    candidateSources: Object.fromEntries((resolvedPoster.candidateSrcs ?? []).map(url=>[url,artworkSourceLabel(url,resolvedPoster)])),
    source: artworkSourceLabel(effectivePoster, resolvedPoster),
  })

  return (
    <article className={'detail detail-editorial-movie' + (singlePoster ? ' is-open-title-poster-fallback' : '')}>
      <header className="detail-hero">
        <Art
          src={posterOnlyCandidate ? resolvedPoster.src || '' : effectiveBackdrop}
          contentId={ref}
          artworkType={posterOnlyCandidate ? 'movie-poster' : 'movie-backdrop'}
          candidateSrcs={[
            ...(resolvedBackdrop.candidateSrcs ?? []),
            ...(resolvedPoster.isGenuine ? [resolvedPoster.src, ...(resolvedPoster.candidateSrcs ?? [])].filter((src): src is string => Boolean(src)) : []),
          ]}
          focus={movie.focus}
          fitMode="backdrop"
          eager
          className="detail-backdrop"
          onArtworkState={rememberHero}
          fallbackIcon="film"
          fallbackYear={movie.year}
        />
        <PageHeader overlay />
        <div className="detail-hero-content">
          <div className="detail-hero-layout">
            {!singlePoster && effectivePoster && effectivePoster !== effectiveBackdrop && (
              <div className="detail-hero-poster-wrap">
                <Art
                  src={effectivePoster}
                  alt={`${movie.title} poster`}
                  contentId={ref}
                  artworkType="movie-poster"
                  candidateSrcs={resolvedPoster.candidateSrcs}
                  fitMode="poster"
                  eager
                  onArtworkState={rememberPoster}
                  fallbackIcon="film"
                  fallbackYear={movie.year}
                />
              </div>
            )}
            <div className="detail-hero-meta-col">
              <Breadcrumbs crumbs={[{ label: 'Home', to: '/' }, { label: 'Movies', to: '/movies' }, { label: movie.title }]} />
              <p className="kicker"><Icon name="film" size={16} />Film{effectiveGenres.length > 0 && ` · ${effectiveGenres.join(' · ')}`}</p>
              <h1 className="title-xl">{movie.title}</h1>
              {movie.tagline && <p className="detail-tagline">{movie.tagline}</p>}
              <OpenTitleArtworkCredit owner={ref} sourceUrl={creditedBackdropUrl} />
              <OpenTitleArtworkCredit owner={ref} sourceUrl={creditedPosterUrl} fitted />
              <div className="meta">
                <span>{movie.year}</span>
                <span>{runtimeLabel(richMeta?.runtime || movie.runtime)}</span>
                {richMeta?.director && <span>Dir. {richMeta.director}</span>}
                {deriveMediaBadges({
                  title: movie.title,
                  audio: movie.audio,
                  subtitles: movie.subtitles,
                  includeIndicators: true,
                }).map((b) => (
                  <TechnicalBadge key={b} format={b} compact />
                ))}
                {store.prefs.showMediaRatings && <TitleClassificationBadge display={displayClassificationForTitle(movie)} />}
                {watched && <span className="watched-mark"><Icon name="check" size={14} />Watched</span>}
              </div>
              {progress !== null && (
                <div className="detail-progress">
                  <ProgressBar value={progress} label="Watched so far" />
                  <span className="faint tnum">{Math.round(progress * 100)}% watched</span>
                </div>
              )}
              <TitleActions title={movie} />
              <div className="detail-editorial-tools" aria-label="Title media">
                {trailerUrl && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    onClick={() => setTrailerOpen(true)}
                    title="Watch trailer preview"
                  >
                    <Icon name="play" size={14} />
                    <span>Trailer</span>
                  </button>
                )}
                {artworkItems.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    onClick={() => setLightboxOpen(true)}
                    title="Inspect this film’s artwork"
                  >
                    <Icon name="fullscreen" size={14} />
                    <span>Artwork</span>
                  </button>
                )}
              </div>
              {(store.demoTitles || isSampleProvider) && (
                <DemoNote>Sample title · Specifications are illustrative.</DemoNote>
              )}
            </div>
          </div>
        </div>
      </header>

      <Tabs
        items={movieDetailTabs.map(({ id, label }) => ({ id, label }))}
        activeId={activeDetailTab}
        onChange={(id) => {
          const tab = movieDetailTabs.find((item) => item.id === id)
          if (tab) setActiveDetailTab(tab.id)
        }}
        variant="line"
        ariaLabel="Movie detail navigation"
        className="detail-tabs-bar"
      />

      <div role="tabpanel" aria-label={movieDetailTabs.find(({ id }) => id === activeDetailTab)?.label} tabIndex={0}>
      {activeDetailTab === 'overview' && (
        <div className="detail-body">
          <section className="detail-story" aria-labelledby="story-heading">
            <h2 id="story-heading" className="section-title">
              <Icon name="info" size={18} />
              Story & Synopsis
            </h2>
            <p>{effectiveSynopsis}</p>
            {richMeta?.cast && richMeta.cast.length > 0 && (
              <p className="faint" style={{ fontSize: '0.86rem', marginTop: 8 }}>
                <strong>Starring:</strong> {richMeta.cast.slice(0, 6).join(', ')}
              </p>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-small"
              style={{ marginTop: '4px' }}
              disabled={store.libraryAccess === 'unavailable'}
              onClick={() => {
                if (store.setWatched([ref], !watched) === false) { toast('Could not save viewing status.'); return }
                toast(watched ? 'Marked as not watched' : 'Marked as watched')
              }}
            >
              <Icon name={watched ? 'close' : 'check'} size={16} />
              {watched ? 'Mark as not watched' : 'Mark as watched'}
            </button>
          </section>
          <aside className="detail-facts-wrap" aria-labelledby="specs-heading">
            <h2 id="specs-heading" className="section-title" style={{ marginBottom: 12 }}>
              <Icon name="settings" size={18} />
              Technical Specifications
            </h2>
            <dl className="detail-facts">
              <div><dt>Genres</dt><dd>{movie.genres.join(', ')}</dd></div>
              <div><dt>Running time</dt><dd>{runtimeLabel(movie.runtime)}</dd></div>
              {store.prefs.showMediaRatings && displayClassificationForTitle(movie) && <div className="rating-classification-fact"><dt>Content rating</dt><dd><TitleClassificationBadge display={displayClassificationForTitle(movie)} /></dd></div>}
              <div><dt>Audio</dt><dd>{movie.audio.join(', ')}</dd></div>
              <div><dt>Subtitles</dt><dd>{movie.subtitles.join(', ')}</dd></div>
            </dl>
          </aside>
        </div>
      )}

      {activeDetailTab === 'cast' && (
        <div className="detail-body">
          <section className="detail-story" style={{ width: '100%', gridColumn: '1 / -1' }}>
            <h2 className="section-title">
              <Icon name="user" size={18} />
              Cast &amp; Crew
            </h2>
            {(() => {
              const creditsMeta = matchesCreditTitleOwner({title:movie.title,year:movie.year,imdbId:movie.imdbId},richMeta)
                ? richMeta : null
              const legacy: { name: string; role: 'Director' | 'Cast' }[] = []
              if (creditsMeta?.director) legacy.push({name:creditsMeta.director,role:'Director'})
              for (const name of creditsMeta?.cast ?? []) legacy.push({name,role:'Cast'})
              if (!legacy.length && !creditsMeta?.people?.length) return <p className="faint">Cast and crew credits are not available for this title yet.</p>
              return <PersonCreditList owner={ref} provider={creditsMeta?.provider} titleKind="movie" titleId={creditsMeta?.tmdbId} people={creditsMeta?.people} legacy={legacy}/>
            })()}
          </section>
        </div>
      )}

      {activeDetailTab === 'trailers' && (
        <div className="detail-body" style={{ gridTemplateColumns: '1fr' }}>
          <section className="detail-story" style={{ width: '100%' }}>
            <h2 className="section-title">
              <Icon name="film" size={18} />
              Trailer Preview
            </h2>
            {trailerUrl ? (
              <div style={{ position: 'relative', isolation: 'isolate', width: '100%', maxWidth: 760, aspectRatio: '16 / 9', background: '#000', borderRadius: 'var(--r-l)', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px solid var(--border-subtle)', marginTop: 8 }}>
                <Art
                  src={movie.backdropUrl || ''}
                  alt={movie.title}
                  contentId={ref}
                  focus={movie.focus}
                  eager
                  className="detail-backdrop"
                  fallbackIcon="film"
                  fallbackYear={movie.year}
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setTrailerOpen(true)}
                  style={{ position: 'relative', zIndex: 2, borderRadius: 9999, padding: '12px 28px' }}
                >
                  <Icon name="play" size={20} />
                  <span>Play Trailer</span>
                </button>
              </div>
            ) : (
              <p className="faint">No trailer is available for this title.</p>
            )}
          </section>
        </div>
      )}

      {(activeDetailTab === 'overview' || activeDetailTab === 'related') && (
        similar.length > 0 ? (
          <div className="detail-more">
            <Section icon="film" title="More Like This" viewAll={`/movies?genre=${encodeURIComponent(movie.genres[0] ?? '')}`} grid="grid-posters">
              {similar.slice(0, 7).map((m) => (
                <PosterCard key={m.id} to={`/movies/${m.id}`} title={m.title} art={m.art} focus={m.focus} line={`${m.year} · ${m.genres[0]}`} />
              ))}
            </Section>
          </div>
        ) : activeDetailTab === 'related' ? (
          <div className="detail-body">
            <p className="faint">No related titles found in this catalogue.</p>
          </div>
        ) : null
      )}

      </div>

      {lightboxOpen && artworkItems.length > 0 && (
        <ArtworkLightboxModal
          onClose={() => setLightboxOpen(false)}
          items={artworkItems}
          ownerRef={ref}
          title={movie.title}
        />
      )}

      {trailerOpen && trailerUrl && (
        <TrailerPlayerModal
          open={trailerOpen}
          onClose={() => setTrailerOpen(false)}
          title={movie.title}
          trailerUrl={trailerUrl}
          posterUrl={movie.posterUrl || movie.art}
          playFullUrl={movie.streamUrl ? `/watch/${encodeURIComponent(ref)}` : undefined}
        />
      )}
    </article>
  )
}

function XtreamMovieDetail({ movie }: { movie: XtreamTitle }) {
  const store = useStore()
  const toast = useToast()
  const membership = useSavedMembershipAction()
  const isPairedServer = movie.sourceId === 'kinora-server'
  const source = store.xtreamSources.find((item) => item.id === movie.sourceId)
  const isProviderDisabled = !isPairedServer && source?.enabled === false
  const needsProviderCredentials = !isPairedServer && source?.connected === false && source.connectionUnknown !== true
  const canTryProvider = isPairedServer || Boolean(source && !isProviderDisabled && !needsProviderCredentials)
  const [heroArtworkRole, setHeroArtworkRole] = useState<string>()
  const [heroRetryTarget, setHeroRetryTarget] = useState<HTMLDivElement | null>(null)
  const showConnectionUnknown = !isPairedServer && canTryProvider && source?.connectionUnknown === true
  const detailsOwner = JSON.stringify([movie.sourceId, movie.id, movie.artworkKey, movie.backdropArtworkKey, store.xtreamSourceRevisions[movie.sourceId] ?? 0, source?.lastSuccess, canTryProvider])
  const [detailsReceipt, setDetails] = useState<{ owner: string; details: XtreamMovieDetails | null } | null>(null)
  const details = detailsReceipt?.owner === detailsOwner && canTryProvider ? detailsReceipt.details : null
  const [detailsLoading, setDetailsLoading] = useState(!isPairedServer && canTryProvider)
  const [detailsError, setDetailsError] = useState(false)
  const [detailsRetry, setDetailsRetry] = useState(0)
  const [collecting, setCollecting] = useState(false)

  useEffect(() => {
    if (isPairedServer || !canTryProvider) return // use locally available metadata
    let active = true
    setDetailsLoading(true)
    setDetailsError(false)
    store.loadXtreamVodDetails(movie.sourceId, String(movie.id))
      .then((res) => {
        if (active) setDetails({ owner: detailsOwner, details: res })
      })
      .catch(() => {
        if (active) setDetailsError(true)
      })
      .finally(() => {
        if (active) setDetailsLoading(false)
      })
    return () => { active = false }
  }, [isPairedServer, canTryProvider, movie.sourceId, movie.id, detailsOwner, detailsRetry, store.loadXtreamVodDetails])

  const ref = `movie:xt:${movie.sourceId}:${movie.id}`
  const inWatchlist = store.library.watchlist.includes(ref)
  const inFav = store.library.favourites.includes(ref)
  const watched = store.library.watched.includes(ref)
  const progress = progressOf(store.library, ref)
  const savedPosition = store.library.progress[ref]?.pos ?? 0
  const canResume = Number.isFinite(savedPosition) && savedPosition > 0

  const runtimeMins = details?.durationSecs ? Math.round(details.durationSecs / 60) : null
  const durationText = runtimeMins ? runtimeLabel(runtimeMins) : null
  // These fields do not carry provenance. The provider bridge can default to MP4 or M3U8.
  // Show a recognized non-fallback container only as a hint, never as a decoded format.
  const containerHint = [details?.containerExtension, movie.extension]
    .map((value) => value?.trim().toUpperCase() ?? '')
    .find((value) => /^(?:AVI|MKV|MOV|MPEG|MPG|M4V|WEBM|TS|M2TS|WMV|FLV|OGV|3GP)$/.test(value))
  const plot = details?.plot || movie.plot
  const rating = details?.rating ?? movie.rating
  const genres = details?.genre || movie.categoryName
  const backdropKey = details?.backdropArtworkKey || movie.backdropArtworkKey
  const posterKey = details?.artworkKey || movie.artworkKey
  const effectiveArtwork = backdropKey || posterKey

  const similar = useMemo(() => {
    if (!canTryProvider) return []
    return store.xtreamCatalogue.movies
      .filter((m) => m.sourceId === movie.sourceId && m.id !== movie.id && (m.categoryId === movie.categoryId || (m.categoryName && m.categoryName === movie.categoryName)))
      .slice(0, 6)
  }, [canTryProvider, store.xtreamCatalogue.movies, movie.sourceId, movie.id, movie.categoryId, movie.categoryName])

  const sourceNames = useMemo(() => {
    const map: Record<string, string> = {}
    for (const s of store.xtreamSources) {
      map[s.id] = s.name
    }
    return map
  }, [store.xtreamSources])

  const variants = useMemo(() => {
    const enabledIds = new Set(store.xtreamSources.filter((entry) => entry.enabled).map((entry) => entry.id))
    return findAlternateVodVariants(movie.name, movie.year, store.xtreamCatalogue.movies.filter((item) => enabledIds.has(item.sourceId)), sourceNames)
  }, [movie.name, movie.year, store.xtreamCatalogue.movies, store.xtreamSources, sourceNames])

  return (
    <article className="detail">
      <header className="detail-hero">
        <XtreamArt
          artworkKey={!canTryProvider ? null : effectiveArtwork}
          fallbackArtworkKey={!canTryProvider ? null : backdropKey ? posterKey : undefined}
          primaryIsPosterFallback={!backdropKey && Boolean(posterKey)}
          contentId={ref}
          artType="movie-backdrop"
          autoEnrich={canTryProvider}
          allowMetadataFallback={canTryProvider}
          onArtworkRole={setHeroArtworkRole}
          retryControlTarget={heroRetryTarget}
          alt={movie.name}
          fallbackTitle={movie.name}
          fallbackYear={movie.year}
          eager
          className="detail-backdrop"
        />
        <PageHeader overlay />
        <div className="detail-hero-content">
          <Link to="/movies" className="text-link detail-back">
            <Icon name="back" size={16} />Movies
          </Link>
          <p className="kicker">
            <Icon name="film" size={16} />Movie · {isPairedServer ? 'Kinora Server' : source?.name ?? 'Provider'}{genres ? ` · ${genres}` : ''}
          </p>
          <h1 className="title-xl">{details?.name || movie.name}</h1>
          <TitleArtworkStatus role={heroArtworkRole} />
          <div ref={setHeroRetryTarget} className="provider-artwork-retry-slot" />
          <div className="meta">
            {movie.year !== null && <span>{movie.year}</span>}
            {durationText && <span>{durationText}</span>}
            {rating != null && rating > 0 && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Icon name="star" size={13} fill="#fbbf24" style={{ color: '#fbbf24' }} />
                {typeof rating === 'number' ? rating.toFixed(1) : rating}
              </span>
            )}
            {containerHint && <span>{containerHint} hint</span>}
            {deriveMediaBadges({
              title: details?.name || movie.name,
              extension: containerHint?.toLowerCase(),
            }).map((b) => (
              <TechnicalBadge key={b} format={b} compact />
            ))}
            <span>{isPairedServer ? 'Kinora Server' : 'Provider catalogue'}</span>
            {watched && <span className="watched-mark"><Icon name="check" size={14} />Watched</span>}
          </div>
          {progress !== null && (
            <div className="detail-progress">
              <ProgressBar value={progress} label="Watched so far" />
              <span className="faint tnum">{Math.round(progress * 100)}% watched</span>
            </div>
          )}
          <div className="title-actions">
            <div className="title-actions-primary">
              {!canTryProvider ? (
                <Link to="/sources" className="btn btn-primary">
                  <Icon name="sources" size={18} />
                  <span>Manage Sources</span>
                </Link>
              ) : (
                <Link to={`/watch/${encodeURIComponent(ref)}`} className="btn btn-primary">
                  <Icon name="play" size={18} />
                  <span>{canResume && store.prefs.resume === 'resume' ? 'Resume Movie' : 'Play Movie'}</span>
                </Link>
              )}
              <button
                type="button"
                className="btn btn-secondary"
                aria-pressed={store.libraryAccess === 'unavailable' ? undefined : inWatchlist}
                disabled={membership.unavailable || membership.isPending('watchlist', ref)}
                aria-busy={membership.isPending('watchlist', ref)}
                onClick={() => membership.change('watchlist', ref, !inWatchlist,
                  inWatchlist ? `Removed ${movie.name} from your watchlist` : `Added ${movie.name} to your watchlist`, true)}
              >
                <Icon name={inWatchlist ? 'check' : 'plus'} size={18} />
                <span>{inWatchlist ? 'In watchlist' : 'Add to watchlist'}</span>
              </button>
            </div>
            <div className="title-actions-feedback">
              <RatingControls itemRef={ref} title={details?.name || movie.name} />
            </div>
            <div className="title-actions-library">
              <button
                type="button"
                className="icon-btn ringed fav-toggle"
                aria-pressed={store.libraryAccess === 'unavailable' ? undefined : inFav}
                aria-label={inFav ? 'Remove from favourites' : 'Add to favourites'}
                title={inFav ? 'Favourite' : 'Add to favourites'}
                disabled={membership.unavailable || membership.isPending('favourites', ref)}
                aria-busy={membership.isPending('favourites', ref)}
                onClick={() => membership.change('favourites', ref, !inFav,
                  inFav ? `Removed ${movie.name} from favourites` : `Added ${movie.name} to favourites`)}
              >
                <Icon name="heart" size={18} />
              </button>
              <button
                type="button"
                className="icon-btn ringed collection-toggle"
                aria-label="Add to a collection"
                title="Add to a collection"
                onClick={() => setCollecting(true)}
              >
                <Icon name="folder" size={18} />
              </button>
              <CollectionDialog open={collecting} onClose={() => setCollecting(false)} itemRef={ref} itemTitle={details?.name || movie.name} />
            </div>
          </div>
          {isProviderDisabled && <p role="status">This source is disabled. Enable it in Sources to play this movie.</p>}
          {!isProviderDisabled && needsProviderCredentials && <p role="status">Credentials are not loaded for this source. Reconnect in Sources to play this movie.</p>}
          {showConnectionUnknown && <p role="status">Credential status is unknown. Playback has not been checked.</p>}
          {variants.length > 1 && (
            <div className="detail-variants" style={{ marginTop: 20 }}>
              <p style={{ fontSize: '0.85rem', color: 'rgb(var(--fg-muted-rgb))', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Icon name="hardDrive" size={14} />
                <span>Catalogue versions ({variants.length}) · Playback not checked</span>
              </p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {variants.map((v) => {
                  const targetStreamId = v.providerChannelId || v.id.split(':')[1] || ''
                  const isCurrent = v.sourceId === movie.sourceId && targetStreamId === String(movie.id)
                  return isCurrent ? (
                    <span
                      key={v.id}
                      className="badge badge-primary"
                      style={{ padding: '6px 12px', fontSize: '0.82rem', display: 'inline-flex', alignItems: 'center', gap: 6 }}
                    >
                      <span>{v.name}</span>
                      <span style={{ opacity: 0.75 }}>(Active)</span>
                    </span>
                  ) : (
                    <Link
                      key={v.id}
                      to={`/movies/${encodeURIComponent(`xt:${v.sourceId}:${targetStreamId}`)}`}
                      className="btn btn-secondary btn-small"
                      style={{ padding: '6px 12px', fontSize: '0.82rem' }}
                    >
                      <Icon name="play" size={12} />
                      <span>Switch to {v.name}</span>
                    </Link>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      </header>

      <div className="detail-body">
        {canTryProvider && detailsLoading && <p className="faint" role="status">Loading additional movie details...</p>}
        {canTryProvider && detailsError && (
          <StateBlock
            icon="warning"
            title="Could not load additional movie details"
            action={<button type="button" className="btn btn-ghost btn-small" onClick={() => setDetailsRetry((value) => value + 1)}>Try again</button>}
          >
            Basic catalogue details remain available. Try again to load the additional provider metadata.
          </StateBlock>
        )}
        {plot && (
          <section className="detail-story" aria-labelledby="xt-story-heading">
            <h2 id="xt-story-heading" className="section-title"><Icon name="info" size={18} />Story</h2>
            <p>{plot}</p>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              disabled={store.libraryAccess === 'unavailable'}
              onClick={() => {
                if (store.setWatched([ref], !watched) === false) { toast('Could not save viewing status.'); return }
                toast(watched ? 'Marked as not watched' : 'Marked as watched')
              }}
            >
              <Icon name={watched ? 'close' : 'check'} size={16} />
              {watched ? 'Mark as not watched' : 'Mark as watched'}
            </button>
          </section>
        )}
        <aside className="detail-facts-wrap" aria-labelledby="xt-specs-heading">
          <h2 id="xt-specs-heading" className="section-title" style={{ marginBottom: 12 }}>
            <Icon name="settings" size={18} />
            Technical Specifications
          </h2>
          <dl className="detail-facts">
            <div><dt>Source</dt><dd>{source?.name ?? 'Provider'}</dd></div>
            {genres && <div><dt>Genre</dt><dd>{genres}</dd></div>}
            {details?.director && (
              <div>
                <dt>Director</dt>
                <dd>
                  <Link to={`/search?q=${encodeURIComponent(details.director.trim())}&type=films`} className="text-link">
                    {details.director}
                  </Link>
                </dd>
              </div>
            )}
            {details?.cast && (
              <div>
                <dt>Cast</dt>
                <dd>
                  {details.cast.split(',').map((actor, idx, arr) => {
                    const name = actor.trim()
                    return (
                      <span key={name}>
                        <Link to={`/search?q=${encodeURIComponent(name)}&type=films`} className="text-link">
                          {name}
                        </Link>
                        {idx < arr.length - 1 ? ', ' : ''}
                      </span>
                    )
                  })}
                </dd>
              </div>
            )}
            {details?.releaseDate && <div><dt>Release Date</dt><dd>{details.releaseDate}</dd></div>}
            <div><dt>Container hint</dt><dd>{containerHint ?? 'Not confirmed'}</dd></div>
            <div><dt>Playback transport</dt><dd>{canTryProvider ? 'Not verified by the catalogue' : 'Unavailable for this source'}</dd></div>
          </dl>
        </aside>
      </div>

      {similar.length > 0 && (
        <section className="detail-more" style={{ padding: '0 24px 32px' }}>
          <Section icon="film" title={`More in ${movie.categoryName || 'this category'}`} grid="grid-posters">
            {similar.map((sim) => (
              <PosterCard
                key={`${sim.sourceId}:${sim.id}`}
                to={`/movies/${encodeURIComponent(`xt:${sim.sourceId}:${sim.id}`)}`}
                title={sim.name}
                artworkKey={sim.artworkKey}
                line={[sim.year, source?.name].filter(Boolean).join(' · ')}
              />
            ))}
          </Section>
        </section>
      )}
    </article>
  )
}

function PublicDiscoveryFilmDetail({ resource }: { resource: MediaResource }) {
  const store = useStore()
  const toast = useToast()
  const [trailerOpen, setTrailerOpen] = useState(false)
  const inLibrary = store.mediaLibrary.isInPersonalLibrary(resource.id)
  const isFav = store.mediaLibrary.isResourceFavourite(resource.id)
  const { provenance, capability } = classifyMediaResource(resource, inLibrary)
  const statusMeta = VERIFICATION_STATUS_META[resource.verificationStatus] ?? VERIFICATION_STATUS_META.discovered

  // A source record cannot borrow playback from an individual film with the same name.
  const trailerUrl = resource.trailerUrl || null

  const similarFilms = useMemo(() => {
    return store.mediaLibrary.allResources
      .filter((r) => r.id !== resource.id && (r.category === 'movies' || r.subcategory.includes('film') || r.subcategory.includes('cinema') || r.subcategory.includes('archive')))
      .slice(0, 6)
  }, [store.mediaLibrary.allResources, resource.id])

  const handleOpenLink = () => {
    const targetUrl = resource.url || resource.discoveryUrl
    if (targetUrl) {
      window.open(targetUrl, '_blank', 'noopener,noreferrer')
    }
  }

  const toggleLibrary = () => {
    if (inLibrary) {
      if (store.mediaLibrary.removeFromPersonalLibrary(resource.id) === false) {
        toast('Could not remove this source. Your previous setting is unchanged.')
        return
      }
      toast(`Removed ${resource.name} from My Sources`)
    } else {
      if (store.mediaLibrary.addToPersonalLibrary(resource.id) === false) {
        toast('Could not save this source. Your previous setting is unchanged.')
        return
      }
      toast(`Saved ${resource.name} to My Sources`)
    }
  }

  const toggleFav = () => {
    if (store.mediaLibrary.toggleResourceFavourite(resource.id) === false) {
      toast('Could not save this favourite. Your previous setting is unchanged.')
      return
    }
    toast(isFav ? `Removed ${resource.name} from favourites` : `Added ${resource.name} to favourites`)
  }

  return (
    <article className="detail">
      <header className="detail-hero">
        <Art
          src={resource.artworkUrl || ''}
          alt={resource.name}
          className="detail-backdrop"
          fallbackIcon="film"
          eager
        />
        <PageHeader overlay />
        <div className="detail-hero-content">
          <Breadcrumbs crumbs={[{ label: 'Home', to: '/' }, { label: 'Movies', to: '/movies' }, { label: resource.name }]} />
          <p className="kicker">
            <Icon name="archive" size={16} />
            Public Discovery Cinema · {resource.subcategory.replace(/-/g, ' ').toUpperCase()}
          </p>
          <h1 className="title-xl">{resource.name}</h1>
          <p className="detail-tagline">{cataloguePublisherLabel(resource)}</p>

          <div className="meta detail-hero-meta">
            <span className={`res-provenance-pill ${inLibrary ? 'res-prov-personal' : 'res-prov-public'}`}>
              {provenance.label}
            </span>
            <span className="res-cap-pill">
              <Icon name={capability.icon} size={12} />
              <span>{capability.label}</span>
            </span>
            <span className="res-status-pill" style={{ '--pill-color': statusMeta.tone } as React.CSSProperties}>
              <span className="res-status-dot" aria-hidden="true" />
              Recorded catalogue status: {statusMeta.label}
            </span>
            {resource.country && <span>{resource.country}</span>}
            {resource.language && <span>{resource.language}</span>}
            {trailerUrl && (
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => setTrailerOpen(true)}
                title="Watch trailer preview"
              >
                <Icon name="play" size={14} />
                <span>Trailer</span>
              </button>
            )}
          </div>

          <p className="detail-synopsis">{resource.description}</p>

          <div className="title-actions-container">
            <div className="title-actions-primary">
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleOpenLink}
              >
                <Icon name="link" size={16} />
                <span>Explore Archive Portal</span>
              </button>
              {trailerUrl && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setTrailerOpen(true)}
                >
                  <Icon name="film" size={16} />
                  <span>View Source Preview</span>
                </button>
              )}
            </div>

            <div className="title-actions-feedback">
              <button
                type="button"
                className={`btn btn-ghost btn-small ${isFav ? 'is-active' : ''}`}
                onClick={toggleFav}
                aria-label={isFav ? 'Remove from favourites' : 'Add to favourites'}
                title={isFav ? 'Favourited' : 'Add to favourites'}
              >
                <Icon name="heart" size={16} />
                <span>{isFav ? 'Favourited' : 'Favourite'}</span>
              </button>
            </div>

            <div className="title-actions-library">
              <button
                type="button"
                className={`btn btn-secondary btn-small ${inLibrary ? 'is-active' : ''}`}
                onClick={toggleLibrary}
              >
                <Icon name={inLibrary ? 'check' : 'plus'} size={15} />
                <span>{inLibrary ? 'In My Sources' : 'Save to My Sources'}</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      <div className="detail-body">
        <section className="detail-body-main" style={{ maxWidth: 860 }}>
          <h2 className="title-m" style={{ marginBottom: 12 }}>Resource Information & Access</h2>
          <p className="faint">This page describes the source record. Check access and rights for the exact item at its source.</p>
          <div className="detail-body-specs" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 14 }}>
            <div className="panel" style={{ padding: 14 }}>
              <span className="faint" style={{ fontSize: '0.75rem', textTransform: 'uppercase', display: 'block', marginBottom: 4 }}>Provider / Institution</span>
              <strong>{cataloguePublisherLabel(resource)}</strong>
            </div>
            <div className="panel" style={{ padding: 14 }}>
              <span className="faint" style={{ fontSize: '0.75rem', textTransform: 'uppercase', display: 'block', marginBottom: 4 }}>Licence & Distribution</span>
              <strong>{resource.licence?.trim() ? resource.licence : 'Access terms not specified'}</strong>
            </div>
            <div className="panel" style={{ padding: 14 }}>
              <span className="faint" style={{ fontSize: '0.75rem', textTransform: 'uppercase', display: 'block', marginBottom: 4 }}>Date Discovered</span>
              <strong>{resource.dateDiscovered}</strong>
            </div>
            <div className="panel" style={{ padding: 14 }}>
              <span className="faint" style={{ fontSize: '0.75rem', textTransform: 'uppercase', display: 'block', marginBottom: 4 }}>Official Origin Portal</span>
              <a href={resource.discoveryUrl} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent)', wordBreak: 'break-all', fontSize: '0.85rem' }}>
                {resource.discoveryUrl}
              </a>
            </div>
          </div>
        </section>
      </div>

      {similarFilms.length > 0 && (
        <section className="detail-similar" style={{ padding: '0 24px 32px' }}>
          <Section icon="film" title="Related Film Archives & Public Cinema" sub={`${similarFilms.length} titles`}>
            {similarFilms.map((sim) => (
              <PosterCard
                key={sim.id}
                to={`/movies/${encodeURIComponent(sim.id)}`}
                title={sim.name}
                art={sim.artworkUrl}
                line={[cataloguePublisherLabel(sim), sim.country].filter(Boolean).join(' · ')}
              />
            ))}
          </Section>
        </section>
      )}

      {trailerOpen && (
        <TrailerPlayerModal
          open={trailerOpen}
          onClose={() => setTrailerOpen(false)}
          title={resource.name}
          trailerUrl={trailerUrl}
          posterUrl={resource.artworkUrl}
          sourcePreview
        />
      )}
    </article>
  )
}

function MediaServerMovieDetail({ item, serverName }: { item: MediaServerItem; serverName: string }) {
  const store = useStore()
  const membership = useSavedMembershipAction()
  const [collecting, setCollecting] = useState(false)
  const [heroArtworkRole,setHeroArtworkRole]=useState<string>()
  const ref = mediaServerMovieRef(item.serverId, item.id)
  const accessIssue = mediaServerManager.getCatalogueAccessIssue(item.serverId)
  const runtimeMins = item.durationMs ? Math.max(1, Math.round(item.durationMs / 60_000)) : null
  const progress = progressOf(store.library, ref)
  const isFav = store.library.favourites.includes(ref)
  const inWatchlist = store.library.watchlist.includes(ref)
  const watchPath = `/watch/${encodeURIComponent(ref)}`
  const sourceBadges = deriveMediaBadges(item)
  const resBadge = resolutionFromDimensions(item.width, item.height)


  return (
    <article className="detail">
      <header className="detail-hero">
        <MediaServerTitleBackdrop item={item} contentId={ref} onArtworkRole={setHeroArtworkRole} />
        <PageHeader overlay />
        <div className="detail-hero-content">
          <div className="detail-hero-layout">
            {item.posterUrl && (
              <div className="detail-hero-poster-wrap">
                <Art
                  src={item.posterUrl}
                  alt={`${item.title} poster`}
                  contentId={`${ref}:poster`}
                  fitMode="poster"
                  eager
                  fallbackIcon="film"
                  fallbackYear={item.year ?? undefined}
                />
              </div>
            )}
            <div className="detail-hero-meta-col">
              <Breadcrumbs crumbs={[{ label: 'Home', to: '/' }, { label: 'Movies', to: '/movies' }, { label: item.title }]} />
              <p className="kicker"><Icon name="server" size={16} />{item.serverType.toUpperCase()} · {serverName}</p>
              <h1 className="title-xl">{item.title}</h1>
              <TitleArtworkStatus role={heroArtworkRole} />
              <div className="detail-meta-row" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginTop: 8 }}>
                {item.year && <span className="pill">{item.year}</span>}
                {runtimeMins && <span className="pill">{runtimeLabel(runtimeMins)}</span>}
                {store.prefs.showMediaRatings && <TitleClassificationBadge display={displayClassificationForMediaServer(item.sourceClassification)} />}
                <MediaServerCommunityScore score={item.rating} source={item.serverType} />
                {sourceBadges.map((badge) => <TechnicalBadge key={badge} format={badge} />)}
              </div>
              {item.overview && <p className="detail-synopsis" style={{ marginTop: 14 }}>{item.overview}</p>}
              {progress !== null && progress > 0 && (
                <div style={{ maxWidth: 320, marginTop: 12 }}>
                  <ProgressBar value={progress} />
                </div>
              )}
              <div className="detail-actions" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 18, alignItems: 'center' }}>
                {accessIssue ? <Link to="/sources" className="btn btn-primary">Manage sources</Link> : (
                  <Link to={watchPath} className="btn btn-primary">
                    <Icon name="play" size={16} />
                    <span>{progress && progress > 0 && store.prefs.resume === 'resume' ? 'Resume' : 'Play'}</span>
                  </Link>
                )}
                <button
                  type="button"
                  className={`btn btn-secondary${inWatchlist ? ' is-active' : ''}`}
                  aria-pressed={store.libraryAccess === 'unavailable' ? undefined : inWatchlist}
                  disabled={membership.unavailable || membership.isPending('watchlist', ref)}
                  onClick={() => membership.change('watchlist', ref, !inWatchlist,
                    inWatchlist ? 'Removed from watchlist.' : 'Added to watchlist.')}
                >
                  <Icon name={inWatchlist ? 'check' : 'plus'} size={15} />
                  <span>{inWatchlist ? 'In Watchlist' : 'Watchlist'}</span>
                </button>
                <button
                  type="button"
                  className={`btn btn-ghost${isFav ? ' is-active' : ''}`}
                  aria-pressed={store.libraryAccess === 'unavailable' ? undefined : isFav}
                  disabled={membership.unavailable || membership.isPending('favourites', ref)}
                  onClick={() => membership.change('favourites', ref, !isFav,
                    isFav ? 'Removed from favourites.' : 'Added to favourites.')}
                >
                  <Icon name="heart" size={15} />
                  <span>{isFav ? 'Favourited' : 'Favourite'}</span>
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setCollecting(true)}>
                  <Icon name="folder" size={15} />
                  <span>Collection</span>
                </button>
                {!accessIssue && <span className="muted" role="note">{mediaServerDownloadNotice(item.downloadPermission)}</span>}
              </div>
              {accessIssue && <p className="muted" role="status">{describeMediaServerCatalogueAccess(accessIssue)}</p>}
            </div>
          </div>
        </div>
      </header>
      <div className="detail-body">
        <section className="detail-body-main" style={{ maxWidth: 860 }}>
          <h2 className="title-m" style={{ marginBottom: 12 }}>Stream & Server Information</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 14 }}>
            <div className="panel" style={{ padding: 14 }}>
              <span className="faint" style={{ fontSize: '0.75rem', textTransform: 'uppercase', display: 'block', marginBottom: 4 }}>Media Server</span>
              <strong>{serverName} ({item.serverType})</strong>
            </div>
            <div className="panel" style={{ padding: 14 }}>
              <span className="faint" style={{ fontSize: '0.75rem', textTransform: 'uppercase', display: 'block', marginBottom: 4 }}>Container / Video</span>
              <strong>{[item.container?.toUpperCase(), item.videoCodec?.toUpperCase(), resBadge].filter(Boolean).join(' · ') || 'Auto-negotiated'}</strong>
            </div>
            <div className="panel" style={{ padding: 14 }}>
              <span className="faint" style={{ fontSize: '0.75rem', textTransform: 'uppercase', display: 'block', marginBottom: 4 }}>Audio</span>
              <strong>{item.audioCodec ? item.audioCodec.toUpperCase() : 'Original'}</strong>
            </div>
          </div>
        </section>
      </div>
      <CollectionDialog open={collecting} onClose={() => setCollecting(false)} itemRef={ref} itemTitle={item.title} />
    </article>
  )
}

function LocalMovieDetail({ movie }: { movie: LocalMovie }) {
  const store = useStore()
  const { catalogueRevision, catalogueStatus } = useLocalMedia()
  const localCatalogueKey = catalogueStatus === 'ready' ? catalogueRevision : catalogueStatus
  const [heroArtworkRole, setHeroArtworkRole] = useState<string>()
  const membership = useSavedMembershipAction()
  const [collecting, setCollecting] = useState(false)
  const ref = localMovieRef(movie.id)
  const runtimeMins = movie.durationSecs ? Math.max(1, Math.round(movie.durationSecs / 60)) : null
  const progress = progressOf(store.library, ref)
  const isFav = store.library.favourites.includes(ref)
  const inWatchlist = store.library.watchlist.includes(ref)
  const watchPath = `/watch/${encodeURIComponent(ref)}`
  const localBackdrop = useArtwork({ contentId: ref, title: movie.title, year: Number.isInteger(movie.year)&&movie.year!>0?movie.year:undefined, type: 'movie-backdrop', localMediaId: movie.id, localArt: movie.backdropPath, localCatalogueKey, autoEnrich: false })
  const localPoster = useArtwork({ contentId: ref, title: movie.title, year: Number.isInteger(movie.year)&&movie.year!>0?movie.year:undefined, type: 'movie-poster', localMediaId: movie.id, localArt: movie.artPath, localCatalogueKey, autoEnrich: false })
  const sizeLabel = movie.fileSizeBytes
    ? movie.fileSizeBytes >= 1024 ** 3
      ? `${(movie.fileSizeBytes / 1024 ** 3).toFixed(2)} GB`
      : `${(movie.fileSizeBytes / 1024 ** 2).toFixed(0)} MB`
    : null

  return (
    <article className="detail">
      <header className="detail-hero">
        <Art
          src={localBackdrop.src ?? ''}
          alt={movie.title}
          contentId={ref}
          artworkType="movie-backdrop"
          candidateSrcs={localBackdrop.candidateSrcs}
          artworkGeneration={localCatalogueKey}
          onArtworkRole={setHeroArtworkRole}
          artworkChecking={localBackdrop.localArtworkChecking || localPoster.localArtworkChecking}
          posterFallbackSources={!localBackdrop.localArtworkChecking && localPoster.isGenuine && localPoster.provider !== 'bundled'
            ? [localPoster.src, ...(localPoster.candidateSrcs ?? [])].filter((value): value is string => Boolean(value)) : []}
          fitMode="backdrop"
          eager
          className="detail-backdrop"
          fallbackIcon="film"
          fallbackYear={movie.year ?? undefined}
        />
        <PageHeader overlay />
        <div className="detail-hero-content">
          <div className="detail-hero-layout">
            <div className="detail-hero-poster-wrap">
              <Art
                key={JSON.stringify([ref, localCatalogueKey, localPoster.src, localPoster.candidateSrcs])}
                src={localPoster.src ?? ''}
                alt={`${movie.title} poster`}
                contentId={ref}
                artworkType="movie-poster"
                candidateSrcs={localPoster.candidateSrcs}
                fitMode="poster"
                eager
                fallbackIcon="film"
                fallbackYear={movie.year ?? undefined}
              />
            </div>
            <div className="detail-hero-meta-col">
              <Breadcrumbs crumbs={[{ label: 'Home', to: '/' }, { label: 'Movies', to: '/movies' }, { label: movie.title }]} />
              <p className="kicker"><Icon name="hardDrive" size={16} />Local Media Library</p>
              <h1 className="title-xl">{movie.title}</h1>
              <TitleArtworkStatus role={heroArtworkRole} />
              <div className="detail-meta-row" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginTop: 8 }}>
                {movie.year && <span className="pill">{movie.year}</span>}
                {runtimeMins && <span className="pill">{runtimeLabel(runtimeMins)}</span>}
                {movie.edition && <span className="pill">{movie.edition}</span>}
                {movie.resolution && <span className="pill">{movie.resolution}</span>}
                <TechnicalBadge format="Local" />
              </div>
              {progress !== null && progress > 0 && (
                <div style={{ maxWidth: 320, marginTop: 12 }}>
                  <ProgressBar value={progress} />
                </div>
              )}
              <div className="detail-actions" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 18, alignItems: 'center' }}>
                <Link to={watchPath} className="btn btn-primary">
                  <Icon name="play" size={16} />
                  <span>{progress && progress > 0 && store.prefs.resume === 'resume' ? 'Resume' : 'Play'}</span>
                </Link>
                <button
                  type="button"
                  className={`btn btn-secondary${inWatchlist ? ' is-active' : ''}`}
                  aria-pressed={store.libraryAccess === 'unavailable' ? undefined : inWatchlist}
                  disabled={membership.unavailable || membership.isPending('watchlist', ref)}
                  onClick={() => membership.change('watchlist', ref, !inWatchlist,
                    inWatchlist ? 'Removed from watchlist.' : 'Added to watchlist.')}
                >
                  <Icon name={inWatchlist ? 'check' : 'plus'} size={15} />
                  <span>{inWatchlist ? 'In Watchlist' : 'Watchlist'}</span>
                </button>
                <button
                  type="button"
                  className={`btn btn-ghost${isFav ? ' is-active' : ''}`}
                  aria-pressed={store.libraryAccess === 'unavailable' ? undefined : isFav}
                  disabled={membership.unavailable || membership.isPending('favourites', ref)}
                  onClick={() => membership.change('favourites', ref, !isFav,
                    isFav ? 'Removed from favourites.' : 'Added to favourites.')}
                >
                  <Icon name="heart" size={15} />
                  <span>{isFav ? 'Favourited' : 'Favourite'}</span>
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setCollecting(true)}>
                  <Icon name="folder" size={15} />
                  <span>Collection</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </header>
      <div className="detail-body">
        <section className="detail-body-main" style={{ maxWidth: 860 }}>
          <h2 className="title-m" style={{ marginBottom: 12 }}>Local File Details</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 14 }}>
            <div className="panel" style={{ padding: 14 }}>
              <span className="faint" style={{ fontSize: '0.75rem', textTransform: 'uppercase', display: 'block', marginBottom: 4 }}>File Size</span>
              <strong>{sizeLabel ?? 'Unknown'}</strong>
            </div>
            <div className="panel" style={{ padding: 14 }}>
              <span className="faint" style={{ fontSize: '0.75rem', textTransform: 'uppercase', display: 'block', marginBottom: 4 }}>Container / Resolution</span>
              <strong>{[movie.container?.toUpperCase(), movie.resolution].filter(Boolean).join(' · ') || 'Local Video'}</strong>
            </div>
            <div className="panel" style={{ padding: 14 }}>
              <span className="faint" style={{ fontSize: '0.75rem', textTransform: 'uppercase', display: 'block', marginBottom: 4 }}>Edition</span>
              <strong>{movie.edition || 'Standard Release'}</strong>
            </div>
          </div>
          <LocalTitleExtras profileId={store.activeProfile.id} kidsMode={store.isKidsMode} ownerRef={ref} libraryId={movie.libraryId} />
        </section>
      </div>
      <CollectionDialog open={collecting} onClose={() => setCollecting(false)} itemRef={ref} itemTitle={movie.title} />
    </article>
  )
}
