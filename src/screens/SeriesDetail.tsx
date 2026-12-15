import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { series, seriesById } from '../data/catalog'
import { episodeRef, localEpisodeRef, localSeriesRef, mediaServerEpisodeRef, mediaServerSeriesRef, registerMediaServerEpisodes } from '../data/refs'
import { mediaServerManager, type MediaServerEpisode, type MediaServerItem, type MediaServerSeason } from '../lib/mediaServer'
import { useLocalMedia } from '../state/localMedia'
import type { LocalSeries } from '../lib/native'
import { Icon } from '../components/Icon'
import { PageHeader } from '../components/PageHeader'
import { EpisodeCard, PosterCard, Section, XtreamArt } from '../components/Tiles'
import { EpisodeDetailModal } from '../components/EpisodeDetailModal'
import { TitleActions } from '../components/TitleActions'
import { useToast } from '../components/Toast'
import { Art, ProgressBar, StateBlock } from '../components/ui'
import { seriesNextUp } from '../lib/library'
import { progressOf, useStore, type XtreamTitle } from '../state/store'
import { isTitleKidSafe, isXtreamTitleKidSafe } from '../lib/kidsMode'
import type { XtreamSeriesDetails as ProviderSeriesDetails } from '../lib/native'
import { AgeRatingBadge } from '../components/AgeRatingBadge'
import { TechnicalBadge } from '../components/TechnicalBadges'
import { deriveMediaBadges } from '../lib/qualityBadges'
import { Breadcrumbs } from '../components/Breadcrumbs'
import { CollectionDialog } from '../components/CollectionDialog'
import { RatingControls } from '../components/RatingControls'
import { TrailerPlayerModal } from '../components/TrailerPlayerModal'
import type { MediaResource } from '../data/personalLibrary'
import { VERIFICATION_STATUS_META } from '../data/personalLibrary'
import { classifyMediaResource } from '../data/provenance'
import { OPEN_SERIES } from '../data/openCatalogue'
import { findAlternateVodVariants, findEpisodeInSeries } from '../lib/vodAggregation'
import { useArtwork } from '../lib/useArtwork'
import { resolveRichSeriesDetails, type SeriesMetadataDetails } from '../data/metadataProviders'
import { artworkEngine } from '../data/artworkEngine'
import './Detail.css'

export function SeriesDetail() {
  const { id = '', epId } = useParams()
  const [params] = useSearchParams()
  const store = useStore()
  const { catalogue: localCatalogue } = useLocalMedia()
  const s = seriesById(id)

  if (id.startsWith('ms:')) {
    const [, serverId = '', ...idParts] = id.split(':')
    const itemId = idParts.join(':')
    const msItem = mediaServerManager.getCachedItems(serverId).find((it) => it.id === itemId && it.kind === 'series')
    if (msItem) {
      const serverName = mediaServerManager.loadServers().find((srv) => srv.id === serverId)?.name ?? msItem.serverType.toUpperCase()
      return <MediaServerSeriesDetail key={mediaServerSeriesRef(serverId, itemId)} item={msItem} serverName={serverName} />
    }
  }

  if (id.startsWith('local-series:') || id.startsWith('local-episode:')) {
    const localSeries = id.startsWith('local-series:')
      ? localCatalogue.series.find((ls) => ls.id === id.slice('local-series:'.length))
      : localCatalogue.series.find((ls) => ls.seasons.some((sn) => sn.episodes.some((ep) => ep.id === id.slice('local-episode:'.length))))
    if (localSeries) {
      const requestedEpisodeId = epId ?? params.get('episode') ?? (id.startsWith('local-episode:') ? id.slice('local-episode:'.length) : null)
      return <LocalSeriesDetail key={localSeries.id} seriesItem={localSeries} requestedEpisodeId={requestedEpisodeId} />
    }
  }

  if (s && store.isKidsMode && !isTitleKidSafe(s)) {
    return (
      <div className="page" style={{ padding: '48px 24px', textAlign: 'center' }}>
        <StateBlock
          icon="lock"
          title="Restricted in Kids Mode"
          action={<Link to="/series" className="btn btn-primary">Browse Family Shows</Link>}
        >
          {s.title} is rated {s.certificate} and is blocked for child profiles.
        </StateBlock>
      </div>
    )
  }

  const imported = store.xtreamCatalogue.series.find((item) => `xt:${item.sourceId}:${item.id}` === id || String(item.id) === id)

  if (imported) {
    if (store.isKidsMode && !isXtreamTitleKidSafe(imported)) {
      return (
        <div className="page" style={{ padding: '48px 24px', textAlign: 'center' }}>
          <StateBlock
            icon="lock"
            title="Restricted in Kids Mode"
            action={<Link to="/series" className="btn btn-primary">Browse Family Shows</Link>}
          >
            {imported.name} is restricted for child profiles.
          </StateBlock>
        </div>
      )
    }
    return <XtreamSeriesDetail key={`${imported.sourceId}:${imported.id}`} show={imported} initialEpisodeId={epId || params.get('episode') || null} />
  }

  const cleanResId = id.replace(/^res:/, '')
  const publicRes = store.mediaLibrary.allResources.find((r) => r.id === cleanResId || r.id === id)
  if (publicRes && (publicRes.category === 'series' || publicRes.subcategory.includes('tv') || publicRes.subcategory.includes('series') || publicRes.subcategory.includes('broadcasting'))) {
    return <PublicDiscoverySeriesDetail resource={publicRes} initialEpisodeId={epId || params.get('episode') || null} />
  }

  const isSampleProvider = typeof window !== 'undefined' && window.sessionStorage?.getItem('kinora.sample_provider_view') === '1'

  if (!store.demoTitles && !isSampleProvider) {
    const isOpenSeries = s ? OPEN_SERIES.some((item) => item.id === s.id) : false
    if (s && !isOpenSeries) {
      return (
        <div className="page detail-page">
          <PageHeader title="TV Shows" />
          <div style={{ maxWidth: 720, margin: '60px auto', padding: '0 20px' }}>
            <StateBlock
              icon="series"
              title="Series Unavailable in Personal Sources"
              action={
                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'center' }}>
                  <Link to="/series" className="btn btn-primary">
                    <Icon name="series" size={16} />
                    <span>Browse TV Series Catalogue</span>
                  </Link>
                  <Link to="/sources?tab=active" className="btn btn-secondary">
                    <Icon name="plus" size={16} />
                    <span>Connect On-Demand Provider</span>
                  </Link>
                </div>
              }
            >
              "{s.title}" is not available in your currently connected personal sources. Connect an on-demand provider in Sources or explore Kinora's verified public discovery television archives.
            </StateBlock>
          </div>
        </div>
      )
    }
    if (!s) {
      return (
        <div className="page">
          <PageHeader title="TV Shows" />
          <StateBlock icon="series" title="TV show not found" action={<Link to="/series" className="btn btn-primary">Browse TV shows</Link>}>
            There is no TV show at this address in the available catalogue.
          </StateBlock>
        </div>
      )
    }
  }
  if (!s) {
    return (
      <div className="page">
        <PageHeader title="TV Shows" />
        <StateBlock icon="series" title="TV show not found" action={<Link to="/series" className="btn btn-primary">Browse TV shows</Link>}>
          There is no TV show at this address in the available catalogue.
        </StateBlock>
      </div>
    )
  }

  return <CatalogSeriesDetailView key={s.id} seriesItem={s} initialEpisodeId={epId || params.get('episode') || null} isSampleProvider={isSampleProvider} />
}

function CatalogSeriesDetailView({
  seriesItem: s,
  initialEpisodeId,
  isSampleProvider,
}: {
  seriesItem: NonNullable<ReturnType<typeof seriesById>>
  initialEpisodeId: string | null
  isSampleProvider: boolean
}) {
  const [params, setParams] = useSearchParams()
  const store = useStore()
  const toast = useToast()
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const [trailerOpen, setTrailerOpen] = useState(false)

  const up = seriesNextUp(store.library, s)
  const matchedEpisodeSeason = useMemo(() => {
    if (!initialEpisodeId) return null
    for (let idx = 0; idx < s.seasons.length; idx++) {
      if (s.seasons[idx]?.some((e) => e.id === initialEpisodeId)) {
        return idx + 1
      }
    }
    return null
  }, [s.seasons, initialEpisodeId])
  const seasonNo = Math.min(s.seasons.length, Math.max(1, Number(params.get('season')) || matchedEpisodeSeason || up.episode.season))
  const episodes = s.seasons[seasonNo - 1] ?? []
  const [selectedEpisodeId, setSelectedEpisodeId] = useState<string | null>(initialEpisodeId)
  useEffect(() => {
    if (initialEpisodeId) setSelectedEpisodeId(initialEpisodeId)
  }, [initialEpisodeId])
  const seasonRefs = episodes.map((e) => episodeRef(s.id, e.id))
  const seasonWatched = seasonRefs.every((r) => store.library.watched.includes(r))
  const totalEps = s.seasons.flat().length
  const watchedEps = s.seasons.flat().filter((e) => store.library.watched.includes(episodeRef(s.id, e.id))).length

  const relatedSeries = useMemo(() => {
    return series.filter((item) => item.id !== s.id && item.genres.some((g) => s.genres.includes(g)))
  }, [s.id, s.genres])

  const seriesContentId = `series:${s.id}`
  const firstYear = Number.parseInt(String(s.years || '').slice(0, 4), 10) || undefined
  const [richSeriesMeta, setRichSeriesMeta] = useState<SeriesMetadataDetails | null>(() => {
    const cached = artworkEngine.getMetadataDetails(seriesContentId)
    return cached && 'seasons' in cached ? cached : null
  })

  const seriesCast = useMemo(() => {
    if (richSeriesMeta?.cast && richSeriesMeta.cast.length > 0) return richSeriesMeta.cast
    if (s.id === 'beverly-hillbillies') return ['Buddy Ebsen', 'Irene Ryan', 'Donna Douglas', 'Max Baer Jr.']
    if (s.id === 'dragnet-1951') return ['Jack Webb', 'Ben Alexander', 'Harry Morgan']
    if (s.id === 'one-step-beyond') return ['John Newland']
    return []
  }, [s.id, richSeriesMeta?.cast])

  const pickSeason = (n: number) => setParams({ season: String(n) }, { replace: true })
  const onTabKey = (e: KeyboardEvent) => {
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!dir) return
    e.preventDefault()
    const n = ((seasonNo - 1 + dir + s.seasons.length) % s.seasons.length) + 1
    pickSeason(n)
    tabs.current[n - 1]?.focus()
  }

  useEffect(() => {
    let active = true
    void resolveRichSeriesDetails({
      title: s.title,
      year: firstYear,
      imdbId: s.imdbId,
      seasonNumber: seasonNo,
    }).then((details) => {
      if (active && details) {
        artworkEngine.setMetadataDetails(seriesContentId, details)
        setRichSeriesMeta(details)
      }
    })
    return () => {
      active = false
    }
  }, [seriesContentId, s.title, firstYear, s.imdbId, seasonNo])

  const resolvedBackdrop = useArtwork({
    contentId: seriesContentId,
    title: s.title,
    type: 'series-backdrop',
    providerArt: richSeriesMeta?.backdropUrl || s.backdropUrl,
    imdbId: richSeriesMeta?.imdbId || s.imdbId,
    year: firstYear,
  })
  const resolvedPoster = useArtwork({
    contentId: seriesContentId,
    title: s.title,
    type: 'series-poster',
    providerArt: richSeriesMeta?.posterUrl || s.posterUrl || s.art,
    imdbId: richSeriesMeta?.imdbId || s.imdbId,
    year: firstYear,
  })
  const resolvedSeasonPoster = useArtwork({
    contentId: seriesContentId,
    title: `${s.title} - Season ${seasonNo}`,
    type: 'season-artwork',
    seasonNumber: seasonNo,
    autoEnrich: false,
  })

  const seasonBackdrop = resolvedBackdrop.src || s.backdropUrl || ''
  const effectiveSeriesPoster = resolvedPoster.src || s.posterUrl || s.art
  const effectiveSeriesGenres = richSeriesMeta?.genres?.length ? richSeriesMeta.genres : s.genres
  const effectiveSeriesSynopsis = richSeriesMeta?.overview || s.synopsis
  const activeMetaSeason = richSeriesMeta?.seasons?.find((sn) => sn.seasonNumber === seasonNo)
  const effectiveSeasonPoster = activeMetaSeason?.posterUrl || resolvedSeasonPoster.src
  const distinctSeasonPoster = effectiveSeasonPoster && effectiveSeasonPoster !== effectiveSeriesPoster ? effectiveSeasonPoster : null

  return (
    <article className="detail detail-series">
      <header className="detail-hero">
        <Art
          src={seasonBackdrop}
          alt=""
          contentId={seriesContentId}
          artworkType="series-backdrop"
          candidateSrcs={resolvedBackdrop.candidateSrcs}
          focus={s.focus}
          fitMode="backdrop"
          eager
          className="detail-backdrop"
          fallbackIcon="series"
        />
        <PageHeader overlay />
        <div className="detail-hero-content">
          <div className="detail-hero-layout">
            {effectiveSeriesPoster && (
              <div className="detail-hero-poster-wrap">
                <Art
                  src={effectiveSeriesPoster}
                  alt={`${s.title} poster`}
                  contentId={seriesContentId}
                  artworkType="series-poster"
                  candidateSrcs={resolvedPoster.candidateSrcs}
                  fitMode="poster"
                  eager
                  fallbackIcon="series"
                  fallbackYear={firstYear}
                />
              </div>
            )}
            <div className="detail-hero-meta-col">
              <Breadcrumbs crumbs={[{ label: 'Home', to: '/' }, { label: 'TV Shows', to: '/series' }, { label: s.title }]} />
              <p className="kicker"><Icon name="series" size={16} />TV Show · {effectiveSeriesGenres.join(' / ')}</p>
              <h1 className="title-xl">{s.title}</h1>
              <p className="detail-tagline">{s.tagline}</p>
              <div className="meta">
                <span>{s.years}</span>
                <span>{s.seasons.length} season{s.seasons.length > 1 ? 's' : ''}</span>
                <span>{totalEps} episodes</span>
                {richSeriesMeta?.network && <span>{richSeriesMeta.network}</span>}
                {deriveMediaBadges({ title: s.title }).map((b) => (
                  <TechnicalBadge key={b} format={b} compact />
                ))}
                {s.certificate && <AgeRatingBadge rating={s.certificate} />}
              </div>
              {(episodes.length > 0 || s.trailerUrl) && (
                <div className="series-hero-actions">
                  {episodes.length > 0 && (
                    <button type="button" className="btn btn-secondary series-episodes-jump" onClick={() => {
                      const season = tabs.current[seasonNo - 1]
                      season?.scrollIntoView({ block: 'start', behavior: 'auto' })
                      season?.focus({ preventScroll: true })
                    }}>
                      <Icon name="series" size={16} /> Browse episodes
                    </button>
                  )}
                  {s.trailerUrl && (
                    <button type="button" className="btn btn-ghost btn-small" onClick={() => setTrailerOpen(true)} title="Watch series preview">
                      <Icon name="play" size={14} /> Trailer
                    </button>
                  )}
                </div>
              )}
              <p className="detail-synopsis">{effectiveSeriesSynopsis}</p>
              {watchedEps > 0 && (
                <div className="detail-progress">
                  <ProgressBar value={watchedEps / totalEps} label="Series progress" />
                  <span className="faint tnum">{watchedEps} of {totalEps} episodes watched</span>
                </div>
              )}
              <TitleActions title={s} />
            </div>
          </div>
        </div>
      </header>

      <section className="episodes" aria-labelledby="series-episode-heading">
        <div className="series-episodes-intro">
          <h2 id="series-episode-heading" className="series-episode-heading">Episodes</h2>
          {(store.demoTitles || isSampleProvider) && (
            <p><Icon name="info" size={14} /> Sample activity stays separate from your viewing history.</p>
          )}
        </div>
        <div className="episodes-head">
          <div className="tabs" role="tablist" aria-label="Seasons" onKeyDown={onTabKey}>
            {s.seasons.map((_, i) => (
              <button
                key={i}
                ref={(el) => { tabs.current[i] = el }}
                type="button"
                role="tab"
                id={`season-tab-${i + 1}`}
                aria-selected={seasonNo === i + 1}
                aria-controls="season-panel"
                tabIndex={seasonNo === i + 1 ? 0 : -1}
                className="tab"
                onClick={() => pickSeason(i + 1)}
              >
                Season {i + 1}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-small"
            onClick={() => {
              const before = seasonRefs.filter((r) => store.library.watched.includes(r))
              store.setWatched(seasonRefs, !seasonWatched)
              toast(seasonWatched ? `Season ${seasonNo} marked as not watched` : `Season ${seasonNo} marked as watched`, {
                label: 'Undo',
                run: () => {
                  store.setWatched(seasonRefs, false)
                  store.setWatched(before, true)
                },
              })
            }}
          >
            <Icon name={seasonWatched ? 'close' : 'check'} size={16} />
            {seasonWatched ? 'Mark season unwatched' : 'Mark season watched'}
          </button>
        </div>

        {(distinctSeasonPoster || activeMetaSeason?.overview) && (
          <div className="season-poster-strip">
            {distinctSeasonPoster && (
              <div className="season-poster-thumb">
                <Art
                  src={distinctSeasonPoster}
                  alt={`${s.title} Season ${seasonNo} poster`}
                  contentId={`season:${s.id}:${seasonNo}`}
                  fitMode="poster"
                  eager
                  fallbackIcon="series"
                />
              </div>
            )}
            <div>
              <strong>{activeMetaSeason?.name || `Season ${seasonNo}`}</strong>
              <p className="faint" style={{ margin: '4px 0 0', fontSize: '0.84rem' }}>
                {activeMetaSeason?.overview || `${episodes.length} episodes in Season ${seasonNo}.`}
              </p>
            </div>
          </div>
        )}

        <ol id="season-panel" role="tabpanel" aria-labelledby={`season-tab-${seasonNo}`} className="episode-list">
          {episodes.map((e) => {
            const ref = episodeRef(s.id, e.id)
            const watched = store.library.watched.includes(ref)
            const prog = progressOf(store.library, ref)
            const isNext = up.episode.id === e.id && up.state !== 'rewatch'
            return (
              <li key={e.id} className="episode-item">
                <EpisodeCard
                  to={`/watch/${encodeURIComponent(ref)}`}
                  seriesId={s.id}
                  seriesTitle={s.title}
                  episodeId={e.id}
                  episodeTitle={e.title}
                  seasonNumber={e.season}
                  episodeNumber={e.number}
                  stillUrl={e.still}
                  seriesBackdropUrl={seasonBackdrop}
                  runtimeMin={e.runtime}
                  synopsis={e.synopsis}
                  progress={prog}
                  playable={Boolean(e.streamUrl)}
                  watched={watched}
                  isNext={isNext}
                  itemRef={ref}
                  onToggleWatched={() => store.setWatched([ref], !watched)}
                  onOpenDetails={() => setSelectedEpisodeId(e.id)}
                />
              </li>
            )
          })}
        </ol>
      </section>

      {relatedSeries.length > 0 && (
        <div className="detail-more">
          <Section icon="series" title="More Like This" viewAll={`/series?genre=${encodeURIComponent(s.genres[0] ?? '')}`} grid="grid-posters">
            {relatedSeries.slice(0, 7).map((item) => (
              <PosterCard key={item.id} to={`/series/${item.id}`} title={item.title} art={item.art} focus={item.focus} line={`${item.years} · ${item.genres[0]}`} />
            ))}
          </Section>
        </div>
      )}

      <EpisodeDetailModal
        open={Boolean(selectedEpisodeId)}
        onClose={() => setSelectedEpisodeId(null)}
        seriesId={s.id}
        seriesTitle={s.title}
        seriesBackdropUrl={seasonBackdrop}
        seriesCertificate={s.certificate}
        seriesGenres={s.genres}
        cast={seriesCast}
        seasonNumber={seasonNo}
        availableSeasonNumbers={s.seasons.map((season, index) => season[0]?.season ?? index + 1)}
        episodesInSeason={episodes.map((e) => ({
          id: e.id,
          number: e.number,
          title: e.title,
          synopsis: e.synopsis,
          runtime: e.runtime,
          still: e.still,
        }))}
        currentEpisodeId={selectedEpisodeId || episodes[0]?.id || ''}
        playable={Boolean(episodes.find((episode) => episode.id === selectedEpisodeId)?.streamUrl)}
        onSelectEpisode={(id) => setSelectedEpisodeId(id)}
        onSelectSeason={(n) => {
          const index = s.seasons.findIndex((season, seasonIndex) => (season[0]?.season ?? seasonIndex + 1) === n)
          if (index >= 0) {
            pickSeason(index + 1)
            setSelectedEpisodeId(s.seasons[index]?.[0]?.id ?? null)
          }
        }}
      />

      {trailerOpen && (
        <TrailerPlayerModal
          open={trailerOpen}
          onClose={() => setTrailerOpen(false)}
          title={s.title}
          trailerUrl={s.trailerUrl}
          posterUrl={s.posterUrl || s.art}
          playFullUrl={`/watch/${encodeURIComponent(episodeRef(s.id, up.episode.id))}`}
        />
      )}
    </article>
  )
}

function XtreamSeriesDetail({ show, initialEpisodeId }: { show: XtreamTitle; initialEpisodeId?: string | null }) {
  const store = useStore()
  const toast = useToast()
  const navigate = useNavigate()
  const sourceAttempt = useRef(0)
  const [sourcePending, setSourcePending] = useState(false)
  const [sourceNotice, setSourceNotice] = useState('')
  const [params, setParams] = useSearchParams()
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const [details, setDetails] = useState<ProviderSeriesDetails | null>(store.xtreamSeriesDetails[`${show.sourceId}:${show.id}`] ?? null)
  const routeEpisodeId = initialEpisodeId ?? params.get('episode') ?? null
  const [selectedEpisodeId, setSelectedEpisodeId] = useState<string | null>(routeEpisodeId)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [trailerOpen, setTrailerOpen] = useState(false)

  useEffect(() => {
    let active = true
    if (details) return () => { active = false }
    void store.loadXtreamSeries(show.sourceId, show.id).then((value) => {
      if (active) setDetails(value)
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : 'Kinora could not load this series.')
    })
    return () => { active = false }
  }, [show.sourceId, show.id, details, retry, store.loadXtreamSeries])

  const source = store.xtreamSources.find((item) => item.id === show.sourceId)
  const seasons = details?.seasons ?? []
  const initialSeasonNo = seasons[0]?.number ?? 1
  const paramSeason = Number(params.get('season'))
  useEffect(() => setSelectedEpisodeId(routeEpisodeId), [routeEpisodeId])

  useEffect(() => {
    setSourcePending(false)
    setSourceNotice('')
    return () => { sourceAttempt.current++ }
  }, [selectedEpisodeId, show.id, show.sourceId])
  const selectedEpisodeSeason = seasons.find((s) => s.episodes.some((episode) => String(episode.id) === String(selectedEpisodeId)))
  const activeSeason = selectedEpisodeSeason ?? seasons.find((s) => s.number === paramSeason) ?? seasons[0]
  const seasonNo = activeSeason?.number ?? initialSeasonNo

  const pickSeason = (n: number) => {
    setParams({ season: String(n) }, { replace: true })
    if (selectedEpisodeId) setSelectedEpisodeId(String(seasons.find((season) => season.number === n)?.episodes[0]?.id ?? ''))
  }

  const onTabKey = (e: KeyboardEvent) => {
    if (seasons.length <= 1) return
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!dir) return
    e.preventDefault()
    const currentIndex = seasons.findIndex((s) => s.number === seasonNo)
    const nextIndex = (currentIndex + dir + seasons.length) % seasons.length
    const nextSeason = seasons[nextIndex]
    if (nextSeason) {
      pickSeason(nextSeason.number)
      tabs.current[nextIndex]?.focus()
    }
  }

  const episodes = activeSeason?.episodes ?? []
  const providerGenres = details?.genre?.split(/[,;|\/]/).map((genre) => genre.trim()).filter(Boolean) ?? []
  const providerCast = details?.cast?.split(/[,;]/).map((person) => person.trim()).filter(Boolean) ?? []
  const seasonRefs = episodes.map((e) => `episode:xt:${show.sourceId}:${show.id}/${e.id}`)
  const seasonWatched = seasonRefs.length > 0 && seasonRefs.every((r) => store.library.watched.includes(r))

  const allEpisodes = seasons.flatMap((s) => s.episodes.map((e) => ({ ...e, seasonNumber: s.number })))
  const totalEps = allEpisodes.length
  const watchedEps = allEpisodes.filter((e) => store.library.watched.includes(`episode:xt:${show.sourceId}:${show.id}/${e.id}`)).length
  const nextUnwatchedEpisode = allEpisodes.find((e) => !store.library.watched.includes(`episode:xt:${show.sourceId}:${show.id}/${e.id}`)) ?? allEpisodes[0]
  const isStarted = watchedEps > 0
  const requestedEpisode = routeEpisodeId ? allEpisodes.find((episode) => String(episode.id) === routeEpisodeId) : undefined
  const invalidRouteEpisode = Boolean(details && routeEpisodeId && !requestedEpisode)
  // A deep link owns one exact episode. A missing target must not admit a sibling by default.
  const targetEpisode = routeEpisodeId ? requestedEpisode : nextUnwatchedEpisode
  const episodeProgress = requestedEpisode
    ? progressOf(store.library, `episode:xt:${show.sourceId}:${show.id}/${requestedEpisode.id}`)
    : null
  const playLabel = requestedEpisode
    ? (episodeProgress ? 'Resume Episode' : 'Play Episode')
    : isStarted ? (nextUnwatchedEpisode && watchedEps < totalEps ? 'Resume' : 'Watch again') : 'Play Series'
  const playSub = requestedEpisode ? `S${requestedEpisode.seasonNumber}·E${requestedEpisode.number}`
    : nextUnwatchedEpisode && isStarted && watchedEps < totalEps ? `S${nextUnwatchedEpisode.seasonNumber}·E${nextUnwatchedEpisode.number}` : null

  const ref = `series:xt:${show.sourceId}:${show.id}`
  const inWatchlist = store.library.watchlist.includes(ref)
  const inFav = store.library.favourites.includes(ref)
  const [collecting, setCollecting] = useState(false)

  const relatedSeries = useMemo(() => {
    return store.xtreamCatalogue.series.filter((item) => (
      item.sourceId === show.sourceId && item.id !== show.id && item.categoryId === show.categoryId
    )).slice(0, 7)
  }, [store.xtreamCatalogue.series, show.sourceId, show.id, show.categoryId])

  const sourceNames = useMemo(() => {
    const map: Record<string, string> = {}
    for (const s of store.xtreamSources) {
      map[s.id] = s.name
    }
    return map
  }, [store.xtreamSources])

  const variants = useMemo(() => {
    const enabledIds = new Set(store.xtreamSources.filter((entry) => entry.enabled).map((entry) => entry.id))
    return findAlternateVodVariants(show.name, show.year, store.xtreamCatalogue.series.filter((item) => enabledIds.has(item.sourceId)), sourceNames)
  }, [show.name, show.year, store.xtreamCatalogue.series, store.xtreamSources, sourceNames])

  const selectedEpisode = episodes.find((episode) => String(episode.id) === selectedEpisodeId)
  const episodeAlternates = selectedEpisode && details
    && findEpisodeInSeries(details, seasonNo, selectedEpisode.number)?.id === selectedEpisode.id
    ? variants.filter((variant) => variant.sourceId !== show.sourceId && variant.sourceId && variant.providerChannelId
      && variants.filter((candidate) => candidate.sourceId === variant.sourceId).length === 1)
    : []

  const switchEpisodeSource = async (sourceId: string, seriesId: string) => {
    if (!selectedEpisode || sourcePending) return
    const attempt = ++sourceAttempt.current
    setSourcePending(true)
    setSourceNotice('')
    try {
      const target = await store.loadXtreamSeries(sourceId, seriesId)
      if (attempt !== sourceAttempt.current) return
      const match = target && findEpisodeInSeries(target, seasonNo, selectedEpisode.number)
      if (!match) {
        setSourceNotice('This source does not list a unique match for this episode.')
        return
      }
      const next = new URLSearchParams({ season: String(seasonNo), episode: String(match.id) })
      navigate(`/series/${encodeURIComponent(`xt:${sourceId}:${seriesId}`)}?${next}`)
    } catch {
      if (attempt === sourceAttempt.current) setSourceNotice('Could not load episodes from that source. Try again.')
    } finally {
      if (attempt === sourceAttempt.current) setSourcePending(false)
    }
  }

  return (
    <article className="detail">
      <header className="detail-hero">
        <XtreamArt
          artworkKey={show.artworkKey}
          alt={show.name}
          fallbackTitle={show.name}
          fallbackYear={show.year}
          eager
          className="detail-backdrop"
        />
        <PageHeader overlay />
        <div className="detail-hero-content">
          <Link to="/series" className="text-link detail-back">
            <Icon name="back" size={16} />TV Shows
          </Link>
          <p className="kicker">
            <Icon name="series" size={16} />TV Show · {source?.name ?? 'Provider'}
          </p>
          <h1 className="title-xl">{show.name}</h1>
          <div className="meta">
            {show.year !== null && <span>{show.year}</span>}
            {seasons.length > 0 && <span>{seasons.length} season{seasons.length > 1 ? 's' : ''}</span>}
            {totalEps > 0 && <span>{totalEps} episodes</span>}
            {providerGenres.length > 0 && <span>{providerGenres.join(' · ')}</span>}
            {deriveMediaBadges({ title: show.name }).map((b) => (
              <TechnicalBadge key={b} format={b} compact />
            ))}
            <span>Provider catalogue</span>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={() => setTrailerOpen(true)}
              title="Watch series preview"
            >
              <Icon name="play" size={14} />
              <span>Trailer</span>
            </button>
          </div>
          {(details?.plot || show.plot) && (
            <p className="detail-synopsis">{details?.plot || show.plot}</p>
          )}
          {watchedEps > 0 && totalEps > 0 && (
            <div className="detail-progress">
              <ProgressBar value={watchedEps / totalEps} label="Series progress" />
              <span className="faint tnum">{watchedEps} of {totalEps} episodes watched</span>
            </div>
          )}
          <div className="title-actions">
            <div className="title-actions-primary">
              {targetEpisode && (
                <Link
                  to={`/watch/${encodeURIComponent(`episode:xt:${show.sourceId}:${show.id}/${targetEpisode.id}`)}`}
                  className="btn btn-primary"
                >
                  <Icon name="play" size={18} />
                  <span>{playLabel}</span>
                  {playSub && <span className="btn-sub">{playSub}</span>}
                </Link>
              )}
              <button
                type="button"
                className="btn btn-secondary"
                aria-pressed={inWatchlist}
                onClick={() => {
                  store.toggleWatchlist(ref)
                  toast(inWatchlist ? `Removed ${show.name} from your watchlist` : `Added ${show.name} to your watchlist`, {
                    label: 'Undo',
                    run: () => store.toggleWatchlist(ref),
                  })
                }}
              >
                <Icon name={inWatchlist ? 'check' : 'plus'} size={18} />
                <span>{inWatchlist ? 'In watchlist' : 'Add to watchlist'}</span>
              </button>
            </div>
            <div className="title-actions-feedback">
              <RatingControls itemRef={ref} title={show.name} />
            </div>
            <div className="title-actions-library">
              <button
                type="button"
                className="icon-btn ringed fav-toggle"
                aria-pressed={inFav}
                aria-label={inFav ? 'Remove from favourites' : 'Add to favourites'}
                title={inFav ? 'Favourite' : 'Add to favourites'}
                onClick={() => {
                  store.toggleFavourite(ref)
                  toast(inFav ? `Removed ${show.name} from favourites` : `Added ${show.name} to favourites`)
                }}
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
              <CollectionDialog open={collecting} onClose={() => setCollecting(false)} itemRef={ref} itemTitle={show.name} />
            </div>
          </div>
          {variants.length > 1 && (
            <div className="detail-variants" style={{ marginTop: 20 }}>
              <p style={{ fontSize: '0.85rem', color: 'rgb(var(--fg-muted-rgb))', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Icon name="hardDrive" size={14} />
                <span>Available across {variants.length} server sources:</span>
              </p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {variants.map((v) => {
                  const targetStreamId = v.providerChannelId || v.id.split(':')[1] || ''
                  const isCurrent = v.sourceId === show.sourceId && targetStreamId === String(show.id)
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
                      to={`/series/${encodeURIComponent(`xt:${v.sourceId}:${targetStreamId}`)}`}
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

      <section className="episodes" aria-label="Episodes">
        {error && (
          <StateBlock
            icon="warning"
            title="Could not load episodes"
            action={
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => { setError(''); setRetry((value) => value + 1) }}
              >
                Try again
              </button>
            }
          >
            {error}
          </StateBlock>
        )}

        {invalidRouteEpisode && <StateBlock icon="warning" title="Episode not found">The requested episode is not available in this series.</StateBlock>}

        {!details && !error && (
          <SeriesEpisodesSkeleton label="Loading seasons and episodes..." showSeasonTabs />
        )}

        {seasons.length > 0 && (
          <div className="episodes-head">
            <div className="tabs" role="tablist" aria-label="Seasons" onKeyDown={onTabKey}>
              {seasons.map((season, i) => (
                <button
                  key={season.number}
                  ref={(el) => { tabs.current[i] = el }}
                  type="button"
                  role="tab"
                  id={`xt-season-tab-${season.number}`}
                  aria-selected={seasonNo === season.number}
                  aria-controls="xt-season-panel"
                  tabIndex={seasonNo === season.number ? 0 : -1}
                  className="tab"
                  onClick={() => pickSeason(season.number)}
                >
                  Season {season.number}
                </button>
              ))}
            </div>

            {seasonRefs.length > 0 && (
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => {
                  const before = seasonRefs.filter((r) => store.library.watched.includes(r))
                  store.setWatched(seasonRefs, !seasonWatched)
                  toast(seasonWatched ? `Season ${seasonNo} marked as not watched` : `Season ${seasonNo} marked as watched`, {
                    label: 'Undo',
                    run: () => {
                      store.setWatched(seasonRefs, false)
                      store.setWatched(before, true)
                    },
                  })
                }}
              >
                <Icon name={seasonWatched ? 'close' : 'check'} size={16} />
                {seasonWatched ? 'Mark season unwatched' : 'Mark season watched'}
              </button>
            )}
          </div>
        )}

        {episodes.length > 0 && (
          <ol id="xt-season-panel" role="tabpanel" aria-labelledby={`xt-season-tab-${seasonNo}`} className="episode-list">
            {episodes.map((episode) => {
              const epRef = `episode:xt:${show.sourceId}:${show.id}/${episode.id}`
              const isWatched = store.library.watched.includes(epRef)
              const prog = progressOf(store.library, epRef)
              const runtimeMin = episode.runtimeSeconds != null ? Math.round(episode.runtimeSeconds / 60) : null
              return (
                <li key={episode.id} className="episode-item">
                  <EpisodeCard
                    to={`/watch/${encodeURIComponent(epRef)}`}
                    seriesId={`xt:${show.sourceId}:${show.id}`}
                    seriesTitle={show.name}
                    episodeId={String(episode.id)}
                    episodeTitle={episode.title}
                    seasonNumber={seasonNo}
                    episodeNumber={episode.number}
                    artworkKey={episode.artworkKey || null}
                    runtimeMin={runtimeMin}
                    synopsis={episode.plot || undefined}
                    progress={prog}
                    playable
                    watched={isWatched}
                    itemRef={epRef}
                    onToggleWatched={() => store.setWatched([epRef], !isWatched)}
                    onOpenDetails={() => setSelectedEpisodeId(String(episode.id))}
                  />
                </li>
              )
            })}
          </ol>
        )}

        {details && seasons.length === 0 && (
          <StateBlock icon="series" title="No episodes listed">
            The provider returned no season or episode entries for this series.
          </StateBlock>
        )}
      </section>

      {relatedSeries.length > 0 && (
        <div className="detail-more">
          <Section icon="series" title="More In This Category" grid="grid-posters">
            {relatedSeries.map((item) => (
              <PosterCard
                key={item.id}
                to={`/series/xt:${item.sourceId}:${item.id}`}
                title={item.name}
                art=""
                artworkKey={item.artworkKey || undefined}
                line={item.year != null ? String(item.year) : undefined}
              />
            ))}
          </Section>
        </div>
      )}

      <EpisodeDetailModal
        open={Boolean(selectedEpisodeId)}
        onClose={() => setSelectedEpisodeId(null)}
        seriesId={`xt:${show.sourceId}:${show.id}`}
        seriesTitle={show.name}
        seasonNumber={seasonNo}
        seriesGenres={providerGenres}
        cast={providerCast}
        availableSeasonNumbers={seasons.map((season) => season.number)}
        episodesInSeason={episodes.map((e) => ({
          id: String(e.id),
          number: e.number,
          title: e.title,
          synopsis: e.plot || undefined,
          runtime: e.runtimeSeconds != null ? Math.round(e.runtimeSeconds / 60) : undefined,
          airDate: e.releaseDate || undefined,
          artworkKey: e.artworkKey || null,
        }))}
        currentEpisodeId={selectedEpisodeId || ''}
        playable
        sourceSwitch={episodeAlternates.length > 0 ? (
          <section className="episode-detail-synopsis-section" aria-label="Other episode sources">
            <h3 className="episode-section-heading">Other episode sources</h3>
            <div className="episode-detail-actions">
              {episodeAlternates.map((entry) => (
                <button key={entry.id} type="button" className="btn btn-secondary" disabled={sourcePending}
                  onClick={() => { void switchEpisodeSource(entry.sourceId!, entry.providerChannelId!) }}>
                  Check {entry.sourceName}
                </button>
              ))}
            </div>
            {(sourcePending || sourceNotice) && <p role="status">{sourcePending ? 'Checking for this episode…' : sourceNotice}</p>}
          </section>
        ) : undefined}
        onSelectEpisode={(id) => setSelectedEpisodeId(id)}
        onSelectSeason={pickSeason}
      />

      {trailerOpen && (
        <TrailerPlayerModal
          open={trailerOpen}
          onClose={() => setTrailerOpen(false)}
          title={show.name}
          playFullUrl={targetEpisode ? `/watch/${encodeURIComponent(`episode:xt:${show.sourceId}:${show.id}/${targetEpisode.id}`)}` : undefined}
        />
      )}
    </article>
  )
}

function PublicDiscoverySeriesDetail({ resource, initialEpisodeId }: { resource: MediaResource; initialEpisodeId?: string | null }) {
  const store = useStore()
  const toast = useToast()
  const inLibrary = store.mediaLibrary.isInPersonalLibrary(resource.id)
  const isFav = store.mediaLibrary.isResourceFavourite(resource.id)
  const { provenance, capability } = classifyMediaResource(resource, inLibrary)
  const statusMeta = VERIFICATION_STATUS_META[resource.verificationStatus] ?? VERIFICATION_STATUS_META.discovered

  const matchingOpenSeries = useMemo(() => {
    return OPEN_SERIES.find(
      (s) =>
        s.id === resource.id ||
        resource.id.includes(s.id) ||
        s.id.includes(resource.id.replace(/^res-tv-/, '')) ||
        s.title.toLowerCase() === resource.name.toLowerCase(),
    )
  }, [resource.id, resource.name])
  const [selectedEpisodeId, setSelectedEpisodeId] = useState<string | null>(initialEpisodeId || null)
  const [trailerOpen, setTrailerOpen] = useState(false)
  const trailerUrl = resource.trailerUrl || matchingOpenSeries?.trailerUrl || null
  const openEpisodes = matchingOpenSeries?.seasons[0] ?? []

  const similarSeries = useMemo(() => {
    return store.mediaLibrary.allResources
      .filter((r) => r.id !== resource.id && (r.category === 'series' || r.subcategory.includes('tv') || r.subcategory.includes('series') || r.subcategory.includes('broadcasting')))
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
      store.mediaLibrary.removeFromPersonalLibrary(resource.id)
      toast(`Removed ${resource.name} from My Sources`)
    } else {
      store.mediaLibrary.addToPersonalLibrary(resource.id)
      toast(`Saved ${resource.name} to My Sources`)
    }
  }

  const toggleFav = () => {
    store.mediaLibrary.toggleResourceFavourite(resource.id)
    toast(isFav ? `Removed ${resource.name} from favourites` : `Added ${resource.name} to favourites`)
  }

  return (
    <article className="detail">
      <header className="detail-hero">
        <Art
          src={resource.artworkUrl || ''}
          alt={resource.name}
          className="detail-backdrop"
          fallbackIcon="series"
          eager
        />
        <PageHeader overlay />
        <div className="detail-hero-content">
          <Breadcrumbs crumbs={[{ label: 'Home', to: '/' }, { label: 'TV Shows', to: '/series' }, { label: resource.name }]} />
          <Link to="/series" className="text-link detail-back"><Icon name="back" size={16} />TV Shows</Link>
          <p className="kicker">
            <Icon name="archive" size={16} />
            Public Discovery Television · {resource.subcategory.replace(/-/g, ' ').toUpperCase()}
          </p>
          <h1 className="title-xl">{resource.name}</h1>
          <p className="detail-tagline">{resource.provider}</p>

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
              {statusMeta.label}
            </span>
            {resource.country && <span>{resource.country}</span>}
            {resource.language && <span>{resource.language}</span>}
            {trailerUrl && (
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => setTrailerOpen(true)}
                title="Watch series trailer"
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
                <span>Explore Series Archive</span>
              </button>
              {trailerUrl && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setTrailerOpen(true)}
                >
                  <Icon name="film" size={16} />
                  <span>Preview Trailer</span>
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
          <h2 className="title-m" style={{ marginBottom: 12 }}>Series & Archive Information</h2>
          <div className="detail-body-specs" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 14 }}>
            <div className="panel" style={{ padding: 14 }}>
              <span className="faint" style={{ fontSize: '0.75rem', textTransform: 'uppercase', display: 'block', marginBottom: 4 }}>Broadcaster / Archive</span>
              <strong>{resource.provider}</strong>
            </div>
            <div className="panel" style={{ padding: 14 }}>
              <span className="faint" style={{ fontSize: '0.75rem', textTransform: 'uppercase', display: 'block', marginBottom: 4 }}>Licence & Distribution</span>
              <strong>{resource.licence || 'Public Service Broadcaster / Heritage'}</strong>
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

      {openEpisodes.length > 0 && matchingOpenSeries && (
        <section className="episodes" aria-label="Episodes" style={{ padding: '0 24px 32px' }}>
          <h2 className="title-m" style={{ marginBottom: 16 }}>Available Episodes ({openEpisodes.length})</h2>
          <ol className="episode-list">
            {openEpisodes.map((e) => {
              const ref = episodeRef(matchingOpenSeries.id, e.id)
              const watched = store.library.watched.includes(ref)
              const prog = progressOf(store.library, ref)
              return (
                <li key={e.id} className="episode-item">
                  <EpisodeCard
                    to={`/watch/${encodeURIComponent(ref)}`}
                    seriesId={matchingOpenSeries.id}
                    seriesTitle={matchingOpenSeries.title}
                    episodeId={e.id}
                    episodeTitle={e.title}
                    seasonNumber={e.season}
                    episodeNumber={e.number}
                    stillUrl={e.still}
                    seriesBackdropUrl={matchingOpenSeries.backdropUrl || ''}
                    runtimeMin={e.runtime}
                    synopsis={e.synopsis}
                    progress={prog}
                    watched={watched}
                    itemRef={ref}
                    onToggleWatched={() => store.setWatched([ref], !watched)}
                    onOpenDetails={() => setSelectedEpisodeId(e.id)}
                  />
                </li>
              )
            })}
          </ol>
        </section>
      )}

      {similarSeries.length > 0 && (
        <section className="detail-similar" style={{ padding: '0 24px 32px' }}>
          <Section icon="series" title="Related Television Archives & Open Series" sub={`${similarSeries.length} titles`}>
            {similarSeries.map((sim) => (
              <PosterCard
                key={sim.id}
                to={`/series/${encodeURIComponent(sim.id)}`}
                title={sim.name}
                art={sim.artworkUrl}
                line={[sim.provider, sim.country].filter(Boolean).join(' · ')}
              />
            ))}
          </Section>
        </section>
      )}

      {matchingOpenSeries && (
        <EpisodeDetailModal
          open={Boolean(selectedEpisodeId)}
          onClose={() => setSelectedEpisodeId(null)}
          seriesId={matchingOpenSeries.id}
          seriesTitle={matchingOpenSeries.title}
          seriesBackdropUrl={matchingOpenSeries.backdropUrl || ''}
          seriesCertificate={matchingOpenSeries.certificate}
          seriesGenres={matchingOpenSeries.genres}
          seasonNumber={1}
          availableSeasonNumbers={matchingOpenSeries.seasons.map((season, index) => season[0]?.season ?? index + 1)}
          episodesInSeason={openEpisodes.map((e) => ({
            id: e.id,
            number: e.number,
            title: e.title,
            synopsis: e.synopsis,
            runtime: e.runtime,
            still: e.still,
          }))}
          currentEpisodeId={selectedEpisodeId || openEpisodes[0]?.id || ''}
          playable={Boolean(openEpisodes.find((episode) => episode.id === selectedEpisodeId)?.streamUrl)}
          onSelectEpisode={(id) => setSelectedEpisodeId(id)}
        />
      )}

      {trailerOpen && (
        <TrailerPlayerModal
          open={trailerOpen}
          onClose={() => setTrailerOpen(false)}
          title={resource.name}
          trailerUrl={trailerUrl}
          posterUrl={resource.artworkUrl}
          playFullUrl={openEpisodes[0] ? `/watch/${encodeURIComponent(episodeRef(matchingOpenSeries!.id, openEpisodes[0].id))}` : undefined}
        />
      )}
    </article>
  )
}

function SeriesEpisodesSkeleton({ label, showSeasonTabs = false, count = 3 }: { label: string; showSeasonTabs?: boolean; count?: number }) {
  return (
    <div className="episodes-skeleton" role="status" aria-live="polite" aria-busy="true">
      <p className="episodes-skeleton-label">{label}</p>
      {showSeasonTabs && (
        <div className="episodes-skeleton-tabs" aria-hidden="true">
          <div className="skeleton episodes-skeleton-tab" />
          <div className="skeleton episodes-skeleton-tab" />
          <div className="skeleton episodes-skeleton-tab" />
        </div>
      )}
      <ol className="episode-list" aria-hidden="true">
        {Array.from({ length: count }, (_, idx) => (
          <li key={idx} className="episode-card episode-card-skeleton">
            <div className="episode-still skeleton" />
            <div className="episode-skeleton-lines">
              <div className="skeleton episode-skeleton-line is-title" />
              <div className="skeleton episode-skeleton-line is-meta" />
              <div className="skeleton episode-skeleton-line is-body" />
            </div>
          </li>
        ))}
      </ol>
    </div>
  )
}

function MediaServerSeriesDetail({ item, serverName }: { item: MediaServerItem; serverName: string }) {
  const store = useStore()
  const toast = useToast()
  const [seasons, setSeasons] = useState<MediaServerSeason[]>([])
  const [selectedSeasonId, setSelectedSeasonId] = useState<string>('')
  const [episodePage, setEpisodePage] = useState<
    { seasonId: string; episodes: MediaServerEpisode[] } | { seasonId: string; error: string } | null
  >(null)
  const [loadingSeasons, setLoadingSeasons] = useState(true)
  const [seasonsError, setSeasonsError] = useState<string | null>(null)
  const [retrySeasons, setRetrySeasons] = useState(0)
  const [retryEpisodes, setRetryEpisodes] = useState(0)
  // An old page must be hidden on the selection render, before passive loading effects run.
  const activePage = episodePage?.seasonId === selectedSeasonId ? episodePage : null
  const episodes = activePage && 'episodes' in activePage ? activePage.episodes : []
  const episodesError = activePage && 'error' in activePage ? activePage.error : null
  const [collecting, setCollecting] = useState(false)

  const ref = mediaServerSeriesRef(item.serverId, item.id)
  const isFav = store.library.favourites.includes(ref)
  const inWatchlist = store.library.watchlist.includes(ref)

  useEffect(() => {
    let active = true
    setLoadingSeasons(true)
    setSeasons([])
    setSelectedSeasonId('')
    setEpisodePage(null)
    setSeasonsError(null)
    void mediaServerManager.getSeasons(item.serverId, item.id)
      .then((list) => {
        if (!active) return
        setSeasons(list)
        setSelectedSeasonId(list[0]?.id ?? '')
      })
      .catch((err) => {
        if (active) setSeasonsError(err instanceof Error ? err.message : 'Unable to load seasons from media server.')
      })
      .finally(() => {
        if (active) setLoadingSeasons(false)
      })
    return () => { active = false }
  }, [item.serverId, item.id, retrySeasons])

  useEffect(() => {
    if (!selectedSeasonId) return
    let active = true
    setEpisodePage(null)
    void mediaServerManager.getEpisodes(item.serverId, item.id, selectedSeasonId)
      .then((list) => {
        if (!active) return
        registerMediaServerEpisodes(item.serverId, item.id, list)
        setEpisodePage({ seasonId: selectedSeasonId, episodes: list })
      })
      .catch((err) => {
        if (active) setEpisodePage({ seasonId: selectedSeasonId,
          error: err instanceof Error ? err.message : 'Unable to load episodes from media server.' })
      })
    return () => { active = false }
  }, [item.serverId, item.id, selectedSeasonId, retryEpisodes])

  const firstEpRef = episodes[0] ? mediaServerEpisodeRef(item.serverId, item.id, episodes[0].id) : null

  return (
    <article className="detail">
      <header className="detail-hero">
        <Art
          src={item.backdropUrl || ''}
          alt={item.title}
          contentId={ref}
          fitMode="backdrop"
          eager
          className="detail-backdrop"
          fallbackIcon="series"
          fallbackYear={item.year ?? undefined}
        />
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
                  fallbackIcon="series"
                  fallbackYear={item.year ?? undefined}
                />
              </div>
            )}
            <div className="detail-hero-meta-col">
              <Breadcrumbs crumbs={[{ label: 'Home', to: '/' }, { label: 'TV Shows', to: '/series' }, { label: item.title }]} />
              <p className="kicker"><Icon name="server" size={16} />{item.serverType.toUpperCase()} · {serverName}</p>
              <h1 className="title-xl">{item.title}</h1>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginTop: 8 }}>
                {item.year && <span className="pill">{item.year}</span>}
                {seasons.length > 0 && <span className="pill">{seasons.length} season{seasons.length === 1 ? '' : 's'}</span>}
                {item.rating && <AgeRatingBadge rating={item.rating} />}
              </div>
              {item.overview && <p className="detail-synopsis" style={{ marginTop: 14 }}>{item.overview}</p>}
              <div className="detail-actions" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 18, alignItems: 'center' }}>
                {firstEpRef && (
                  <Link to={`/watch/${encodeURIComponent(firstEpRef)}`} className="btn btn-primary">
                    <Icon name="play" size={16} />
                    <span>Play S{episodes[0]?.seasonNumber ?? 1} E{episodes[0]?.episodeNumber ?? 1}</span>
                  </Link>
                )}
                <button
                  type="button"
                  className={`btn btn-secondary${inWatchlist ? ' is-active' : ''}`}
                  onClick={() => {
                    store.toggleWatchlist(ref)
                    toast(inWatchlist ? 'Removed from watchlist.' : 'Added to watchlist.')
                  }}
                >
                  <Icon name={inWatchlist ? 'check' : 'plus'} size={15} />
                  <span>{inWatchlist ? 'In Watchlist' : 'Watchlist'}</span>
                </button>
                <button
                  type="button"
                  className={`btn btn-ghost${isFav ? ' is-active' : ''}`}
                  onClick={() => {
                    store.toggleFavourite(ref)
                    toast(isFav ? 'Removed from favourites.' : 'Added to favourites.')
                  }}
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

      <section className="episodes-section" style={{ padding: '24px' }}>
        {seasonsError && (
          <StateBlock icon="info" title="Unable to load seasons" action={
            <button type="button" className="btn btn-ghost btn-small" onClick={() => setRetrySeasons((count) => count + 1)}>
              Try again
            </button>
          }>{seasonsError}</StateBlock>
        )}
        {!seasonsError && loadingSeasons && (
          <SeriesEpisodesSkeleton label={`Loading seasons from ${serverName}...`} showSeasonTabs />
        )}
        {!seasonsError && !loadingSeasons && seasons.length === 0 && (
          <StateBlock icon="series" title="No seasons found">The media server did not list seasons for this series.</StateBlock>
        )}
        {!seasonsError && !loadingSeasons && seasons.length > 0 && (
          <>
            <div className="chips" role="tablist" aria-label="Seasons" style={{ marginBottom: 16 }}>
              {seasons.map((sn) => (
                <button
                  key={sn.id}
                  type="button"
                  role="tab"
                  aria-selected={sn.id === selectedSeasonId}
                  className={`chip${sn.id === selectedSeasonId ? ' is-on' : ''}`}
                  onClick={() => setSelectedSeasonId(sn.id)}
                >
                  {sn.name || `Season ${sn.seasonNumber}`}
                </button>
              ))}
            </div>
            {episodesError ? (
              <StateBlock icon="info" title="Unable to load episodes" action={
                <button type="button" className="btn btn-ghost btn-small" onClick={() => {
                  setEpisodePage(null)
                  setRetryEpisodes((count) => count + 1)
                }}>Try again</button>
              }>{episodesError}</StateBlock>
            ) : !activePage ? (
              <SeriesEpisodesSkeleton label="Loading episodes..." />
            ) : episodes.length === 0 ? (
              <StateBlock icon="series" title="No episodes found">This season does not list any playable episodes.</StateBlock>
            ) : (
              <ol className="episodes-grid">
                {episodes.map((ep) => {
                  const epRef = mediaServerEpisodeRef(item.serverId, item.id, ep.id)
                  const prog = progressOf(store.library, epRef)
                  const watched = Boolean(ep.isPlayed) || store.library.watched.includes(epRef)
                  return (
                    <li key={ep.id} className="episode-item">
                      <EpisodeCard
                        to={`/watch/${encodeURIComponent(epRef)}`}
                        seriesId={item.id}
                        seriesTitle={item.title}
                        episodeId={ep.id}
                        episodeTitle={ep.name}
                        seasonNumber={ep.seasonNumber}
                        episodeNumber={ep.episodeNumber}
                        stillUrl={ep.stillUrl || ''}
                        seriesBackdropUrl={item.backdropUrl || ''}
                        runtimeMin={ep.durationMs ? Math.max(1, Math.round(ep.durationMs / 60_000)) : 45}
                        synopsis={ep.overview || ''}
                        progress={prog}
                        playable
                        watched={watched}
                        itemRef={epRef}
                        onToggleWatched={() => store.setWatched([epRef], !watched)}
                      />
                    </li>
                  )
                })}
              </ol>
            )}
          </>
        )}
      </section>
      <CollectionDialog open={collecting} onClose={() => setCollecting(false)} itemRef={ref} itemTitle={item.title} />
    </article>
  )
}

function LocalSeriesDetail({ seriesItem, requestedEpisodeId }: { seriesItem: LocalSeries; requestedEpisodeId: string | null }) {
  const store = useStore()
  const toast = useToast()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [collecting, setCollecting] = useState(false)
  const ref = localSeriesRef(seriesItem.id)
  const isFav = store.library.favourites.includes(ref)
  const inWatchlist = store.library.watchlist.includes(ref)
  const episodeSeason = requestedEpisodeId ? seriesItem.seasons.find((season) => season.episodes.some((episode) => episode.id === requestedEpisodeId)) : undefined
  const selectedEpisode = episodeSeason?.episodes.find((episode) => episode.id === requestedEpisodeId)
  const unknownEpisode = Boolean(requestedEpisodeId && !selectedEpisode)
  const seasonParam = params.get('season')
  const requestedSeason = seasonParam !== null && /^\d+$/.test(seasonParam)
    ? seriesItem.seasons.find((season) => season.seasonNumber === Number(seasonParam))
    : undefined
  const activeSeason = episodeSeason ?? requestedSeason ?? seriesItem.seasons[0]
  const episodes = activeSeason?.episodes ?? []
  const primaryEpisode = unknownEpisode ? undefined : selectedEpisode ?? episodes[0]
  const primaryRef = primaryEpisode ? localEpisodeRef(primaryEpisode.id) : null

  function selectSeason(seasonNumber: number) {
    const next = new URLSearchParams(params)
    next.delete('episode')
    next.set('season', String(seasonNumber))
    navigate({ pathname: '/series/' + encodeURIComponent(ref), search: '?' + next.toString() }, { replace: true })
  }
  const localBackdrop = useArtwork({ contentId: ref, title: seriesItem.title, type: 'series-backdrop', localMediaId: seriesItem.id, localArt: seriesItem.backdropPath, autoEnrich: false })
  const localPoster = useArtwork({ contentId: ref, title: seriesItem.title, type: 'series-poster', localMediaId: seriesItem.id, localArt: seriesItem.artPath, autoEnrich: false })

  return (
    <article className="detail">
      <header className="detail-hero">
        <Art
          src={localBackdrop.src ?? ''}
          contentId={ref}
          artworkType="series-backdrop"
          candidateSrcs={localBackdrop.candidateSrcs}
          fitMode="backdrop"
          eager
          className="detail-backdrop detail-local-series-backdrop"
          fallbackIcon="series"
          fallbackYear={seriesItem.year ?? undefined}
        />
        <PageHeader overlay />
        <div className="detail-hero-content">
          <div className="detail-hero-layout">
            <div className="detail-hero-poster-wrap">
              <Art
                src={localPoster.src ?? ''}
                alt={`${seriesItem.title} poster`}
                contentId={ref}
                artworkType="series-poster"
                candidateSrcs={localPoster.candidateSrcs}
                fitMode="poster"
                eager
                fallbackIcon="series"
                fallbackYear={seriesItem.year ?? undefined}
              />
            </div>
            <div className="detail-hero-meta-col">
              <Breadcrumbs crumbs={[{ label: 'Home', to: '/' }, { label: 'TV Shows', to: '/series' }, { label: seriesItem.title }]} />
              <p className="kicker"><Icon name="hardDrive" size={16} />Local Media Library</p>
              <h1 className="title-xl">{seriesItem.title}</h1>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginTop: 8 }}>
                {seriesItem.year && <span className="pill">{seriesItem.year}</span>}
                <span className="pill">{seriesItem.seasons.length} season{seriesItem.seasons.length === 1 ? '' : 's'}</span>
                <TechnicalBadge format="Local" />
              </div>
              <div className="detail-actions" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 18, alignItems: 'center' }}>
                {primaryRef && primaryEpisode && (
                  <Link to={`/watch/${encodeURIComponent(primaryRef)}`} className="btn btn-primary">
                    <Icon name="play" size={16} />
                    <span>{progressOf(store.library, primaryRef) ? 'Resume' : 'Play'} S{primaryEpisode.seasonNumber} E{primaryEpisode.episodeNumber}</span>
                  </Link>
                )}
                <button
                  type="button"
                  className={`btn btn-secondary${inWatchlist ? ' is-active' : ''}`}
                  onClick={() => {
                    store.toggleWatchlist(ref)
                    toast(inWatchlist ? 'Removed from watchlist.' : 'Added to watchlist.')
                  }}
                >
                  <Icon name={inWatchlist ? 'check' : 'plus'} size={15} />
                  <span>{inWatchlist ? 'In Watchlist' : 'Watchlist'}</span>
                </button>
                <button
                  type="button"
                  className={`btn btn-ghost${isFav ? ' is-active' : ''}`}
                  onClick={() => {
                    store.toggleFavourite(ref)
                    toast(isFav ? 'Removed from favourites.' : 'Added to favourites.')
                  }}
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

      <section className="episodes-section" style={{ padding: '24px' }}>
        {seriesItem.seasons.length > 0 && (
          <div className="chips" role="tablist" aria-label="Seasons" style={{ marginBottom: 16 }}>
            {seriesItem.seasons.map((sn) => (
              <button
                key={sn.seasonNumber}
                type="button"
                role="tab"
                aria-selected={sn.seasonNumber === (activeSeason?.seasonNumber ?? 1)}
                className={`chip${sn.seasonNumber === (activeSeason?.seasonNumber ?? 1) ? ' is-on' : ''}`}
                onClick={() => selectSeason(sn.seasonNumber)}
              >
                {sn.seasonNumber === 0 ? 'Specials' : `Season ${sn.seasonNumber}`}
              </button>
            ))}
          </div>
        )}
        {unknownEpisode && <p role="status">This episode is not in the current local library. Choose another episode below.</p>}
        {episodes.length === 0 && <p>No indexed episodes in this season.</p>}
        <ol className="episodes-grid">
          {episodes.map((ep) => {
            const epRef = localEpisodeRef(ep.id)
            const prog = progressOf(store.library, epRef)
            const watched = store.library.watched.includes(epRef)
            return (
              <li key={ep.id} className="episode-item" aria-current={selectedEpisode?.id === ep.id ? 'true' : undefined}>
                {selectedEpisode?.id === ep.id && <span className="faint">Selected episode</span>}
                <EpisodeCard
                  to={`/watch/${encodeURIComponent(epRef)}`}
                  seriesId={seriesItem.id}
                  seriesTitle={seriesItem.title}
                  episodeId={ep.id}
                  episodeTitle={ep.title || `Episode ${ep.episodeNumber}`}
                  seasonNumber={ep.seasonNumber}
                  episodeNumber={ep.episodeNumber}
                  stillUrl={ep.artPath ? `kstream://localhost/local-art/${ep.id}` : ''}
                  seriesBackdropUrl={localBackdrop.src ?? ''}
                  runtimeMin={ep.durationSecs != null && Number.isFinite(ep.durationSecs) && ep.durationSecs > 0 ? Math.max(1, Math.round(ep.durationSecs / 60)) : undefined}
                  synopsis={[ep.resolution, ep.container?.toUpperCase()].filter(Boolean).join(' · ') || 'Local episode file'}
                  progress={prog}
                  playable
                  watched={watched}
                  itemRef={epRef}
                  onToggleWatched={() => store.setWatched([epRef], !watched)}
                />
              </li>
            )
          })}
        </ol>
      </section>
      <CollectionDialog open={collecting} onClose={() => setCollecting(false)} itemRef={ref} itemTitle={seriesItem.title} />
    </article>
  )
}
