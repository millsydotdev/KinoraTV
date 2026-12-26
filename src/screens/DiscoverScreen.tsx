import { useProfiles } from '../state/profiles'
/**
 * Unified Genre & Content Discovery Screen for Kinora.
 *
 * Implements a rich discovery experience with parent genre exploration,
 * subgenre navigation, real catalogue previews and condition-aware genre results.
 * Strictly adheres to project typography standards: zero em-dashes across all code and comments.
 */

import { useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { PARENT_GENRES } from '../data/genreTaxonomy'
import { GENRE_BROWSE_FORMATS, parseGenreBrowseFormat, withGenreBrowseFormat, type GenreBrowseFormat } from '../lib/genreBrowseFormat'
import { useGenreCustomizations } from '../state/genreCustomizations'
import { genreEntryHref, useGenreCatalogue } from '../lib/useGenreCatalogue'
import { localMovieRef, localSeriesRef } from '../data/refs'
import { useLocalMedia } from '../state/localMedia'
import { useStore } from '../state/store'
import { Art } from '../components/ui'
import { audioCatalogue,ownedLocalMusicTracks } from '../lib/audioCatalogue'
import { useFeedAudiobookReceipt } from '../state/useFeedAudiobookReceipt'
import { isExternalItemKidSafe } from '../lib/kidsMode'
import { getPodcastEpisodes, getPodcastSubscriptions, podcastEpisodeRoute } from '../state/podcastSubscriptions'
import { loadBookshelf } from '../state/bookshelf'

import { PageHeader } from '../components/PageHeader'
import { GenreCard, GenreHeroBanner } from '../components/GenreCard'
import { ContentRail } from '../components/ContentRail'
import { PosterCard } from '../components/Tiles'
import { Icon, type IconName } from '../components/Icon'
import { Tabs } from '../components/design-system/Tabs'
import { EmptyState } from '../components/design-system/Feedback'
import './Browse.css'
import './MediaStreaming.css'

const MEDIA_FILTERS: Record<GenreBrowseFormat, { label: string; icon: IconName }> = {
  all: { label: 'All media', icon: 'compass' },
  movies: { label: 'Movies', icon: 'film' },
  series: { label: 'TV series', icon: 'series' },
  live: { label: 'Live TV', icon: 'live' },
  audio: { label: 'Audio', icon: 'audio' },
  books: { label: 'Books', icon: 'book' },
}

export function DiscoverScreen() {
  const [params, setParams] = useSearchParams()
  const { demoTitles, isKidsMode, activeProfile, mediaLibrary } = useStore()
  const profileId = activeProfile?.id ?? 'default'
  const profileEpoch=useProfiles().getProfileOwnershipSnapshot()?.epoch??null
  const { catalogue: localCatalogue,libraries:localLibraries,librariesStatus,catalogueStatus } = useLocalMedia()
  const { isGenreVisible, getEffectiveGenreName } = useGenreCustomizations()
  const { countsByGenre, getEntriesForGenre, allEntries } = useGenreCatalogue()
  const activeMediaType = parseGenreBrowseFormat(params.get('type'))
  const [searchQuery, setSearchQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const normalizedQuery = searchQuery.trim().toLowerCase()

  const selectMediaType = (next: GenreBrowseFormat) => {
    const updated = new URLSearchParams(params)
    if (next === 'all') updated.delete('type')
    else updated.set('type', next)
    setParams(updated, { replace: true })
  }
  const clearSearch = () => {
    setSearchQuery('')
    searchRef.current?.focus()
  }

  // Visible canonical parent genres filtered by selected media type
  const visibleParents = useMemo(() => {
    let list = PARENT_GENRES.filter((g) => isGenreVisible(g.id))
    if (activeMediaType !== 'all') {
      list = list.filter((g) => g.mediaTypes.includes(activeMediaType))
    }
    if (normalizedQuery) {
      const q = normalizedQuery
      list = list.filter((g) => {
        const name = getEffectiveGenreName(g).toLowerCase()
        return name.includes(q) || g.aliases.some((a) => a.toLowerCase().includes(q))
      })
    }
    return list
  }, [activeMediaType, normalizedQuery, isGenreVisible, getEffectiveGenreName])

  const visibleCounts = useMemo(() => {
    if (activeMediaType === 'all') return countsByGenre
    return new Map(visibleParents.map((genre) => [genre.id, getEntriesForGenre(genre.id, null, activeMediaType).length]))
  }, [activeMediaType, countsByGenre, getEntriesForGenre, visibleParents])
  const availableGenres = visibleParents.filter((genre) => (visibleCounts.get(genre.id) ?? 0) > 0)
  const heroGenre = availableGenres.find((genre) => genre.featured) ?? availableGenres[0]

  const previewTitles = useMemo(() => {
    // Local files provide title ownership, not genre tags. They belong in the title
    // rail without changing the genre index or leaking adult data into samples.
    const canShowLocal = !demoTitles && !isKidsMode
    const availableTitles = allEntries.filter((entry) =>
      (entry.mediaType === 'movies' || entry.mediaType === 'series') &&
      (activeMediaType === 'all' || activeMediaType === entry.mediaType),
    ).slice(0, 10)
    const localLimit = 10 - Math.min(2, availableTitles.length)
    const movieLimit = activeMediaType === 'all'
      ? Math.max(Math.ceil(localLimit / 2), localLimit - localCatalogue.series.length) : localLimit
    const localMovies = canShowLocal && (activeMediaType === 'all' || activeMediaType === 'movies')
      ? localCatalogue.movies.slice(0, movieLimit).map((item) => ({
          ref: localMovieRef(item.id), title: item.title, to: '/movies/' + encodeURIComponent(localMovieRef(item.id)),
          line: [item.year, 'Local film'].filter(Boolean).join(' · '), posterUrl: null, artworkKey: null,
          localMedia: { id: item.id, artworkPath: item.artPath },
        })) : []
    const localSeries = canShowLocal && (activeMediaType === 'all' || activeMediaType === 'series')
      ? localCatalogue.series.slice(0, localLimit - localMovies.length).map((item) => ({
          ref: localSeriesRef(item.id), title: item.title, to: '/series/' + encodeURIComponent(localSeriesRef(item.id)),
          line: [item.year, 'Local series'].filter(Boolean).join(' · '), posterUrl: null, artworkKey: null,
          localMedia: { id: item.id, artworkPath: item.artPath },
        })) : []
    const local = [...localMovies, ...localSeries]
    const other = availableTitles.slice(0, 10 - local.length).map((entry) => ({
      ref: entry.ref, title: entry.title, to: genreEntryHref(entry), posterUrl: entry.posterUrl, artworkKey: entry.artworkKey,
      localMedia: undefined, line: [entry.year, entry.genres[0]].filter(Boolean).join(' · '),
    }))
    return [...local, ...other]
  }, [activeMediaType, allEntries, demoTitles, isKidsMode, localCatalogue.movies, localCatalogue.series])

  const {receipt:audiobookReceipt}=useFeedAudiobookReceipt(profileId,!isKidsMode&&!demoTitles&&activeMediaType==='audio')
  const ownedEntries: Array<{ id: string; title: string; detail: string; to: string; art?: string; icon: IconName }> = []
  if (!demoTitles && activeMediaType === 'audio') {
    const recordings = (['music', 'audiobook'] as const).flatMap((kind) =>
      audioCatalogue([], mediaLibrary?.mySources ?? [], kind, isKidsMode, catalogueStatus==='ready'&&librariesStatus==='ready'?ownedLocalMusicTracks(localCatalogue.music,localLibraries):[]).map(({ track, routeId, localFile }) => ({
        id: `${kind}:${routeId}`, title: track.name, detail: localFile ? 'Local music' : kind === 'music' ? 'Saved music' : 'Saved audiobook',
        art: track.artworkUrl, icon: kind === 'music' ? 'music' as const : 'book' as const,
        to: localFile?`/music?folder=${encodeURIComponent(localFile.libraryId)}&play=${encodeURIComponent(routeId)}`:`/${kind === 'music' ? 'music' : 'audiobooks'}?play=${encodeURIComponent(routeId)}`,
      })),
    )
    const audiobooks=audiobookReceipt.status==='ready'?audiobookReceipt.books:[]
    for (const book of audiobooks) {
      if (!book.chapters.length) continue
      recordings.push({ id: `audiobook-feed:${book.id}`, title: book.title, detail: 'Saved audiobook',
        art: book.artworkUrl, icon: 'book', to: `/audiobooks?book=${encodeURIComponent(book.id)}` })
    }
    const episodes = new Map<string, (typeof ownedEntries)[number]>()
    for (const sub of getPodcastSubscriptions(profileId)) {
      for (const ep of getPodcastEpisodes(sub.id, profileId)) {
        if (!ep.audioUrl || (isKidsMode && !isExternalItemKidSafe(ep.title, null, ep.description))) continue
        episodes.set(JSON.stringify([sub.id,ep.id]), { id: `podcast:${sub.id}:${ep.id}`, title: ep.title, detail: sub.title, art: ep.artworkUrl ?? sub.artworkUrl ?? undefined,
          icon: 'podcast', to: podcastEpisodeRoute(profileId,sub.id,ep.id,profileEpoch) })
      }
    }
    ownedEntries.push(...recordings.slice(0, episodes.size ? 5 : 10))
    ownedEntries.push(...[...episodes.values()].slice(0, 10 - ownedEntries.length))
  } else if (!demoTitles && activeMediaType === 'books') {
    for (const book of loadBookshelf(profileId)) {
      if (!book.hasCachedFile || (isKidsMode && !isExternalItemKidSafe(book.title, null, book.author))) continue
      ownedEntries.push({ id: `book:${book.id}`, title: book.title, detail: [book.author, book.format.toUpperCase()].filter(Boolean).join(' · '),
        icon: 'book', art: book.shelfCover, to: `/books?open=${encodeURIComponent(book.id)}` })
      if (ownedEntries.length === 10) break
    }
  }

  return (
    <div className="streaming-page discover-screen">
      <PageHeader title="Discover" />

      <div className="streaming-content-container discover-content">
        <div className="discover-filter-bar">
          <Tabs
            ariaLabel="Discovery categories"
            items={GENRE_BROWSE_FORMATS.map((id) => ({ id, ...MEDIA_FILTERS[id] }))}
            activeId={activeMediaType}
            onChange={(id) => selectMediaType(parseGenreBrowseFormat(id))}
          />

          <div className="discover-genre-search">
            <input ref={searchRef} type="search" className="input" placeholder="Filter genres"
              value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)}
              aria-label="Filter genre list" />
            {searchQuery && <button type="button" className="icon-btn" onClick={clearSearch} aria-label="Clear genre filter"><Icon name="close" size={16} /></button>}
          </div>
        </div>

        {/* Featured Hero Genre Banner */}
        {heroGenre && !normalizedQuery && (
          <GenreHeroBanner
            genre={heroGenre}
            count={visibleCounts.get(heroGenre.id)}
            kicker="Featured genre"
            actions={
              <Link className="btn btn-primary" to={withGenreBrowseFormat(`/genres/${heroGenre.id}`, activeMediaType)}>
                <Icon name="compass" size={16} /> Browse {getEffectiveGenreName(heroGenre)}
              </Link>
            }
          />
        )}

        {ownedEntries.length > 0 && (
          <ContentRail id="discover-owned-media"
            icon={activeMediaType === 'books' ? 'book' : 'audio'}
            title={activeMediaType === 'books' ? 'From your Bookshelf' : 'From your audio library'}
            sub={activeMediaType === 'books' ? 'Open an available saved book' : 'Play indexed music, saved audio or podcast episodes'}
            layout="poster"
          >
            {ownedEntries.map((item) => (
              <Link key={item.id} to={item.to} data-rail-primary
                className={`card card-poster discover-owned-card${activeMediaType === 'audio' ? ' discover-owned-audio' : ''}`}
                aria-label={`${item.title}, ${item.detail}`}>
                <Art src={item.art ?? ''} alt="" contentId={item.id} fallbackIcon={item.icon}
                  fitMode={activeMediaType === 'books' ? 'poster' : 'cover'} className="card-media" />
                <span className="card-caption material-surface" data-material-surface="mediaCard" aria-hidden="true">
                  <strong title={item.title}>{item.title}</strong>
                  <span title={item.detail}>{item.detail}</span>
                </span>
              </Link>
            ))}
          </ContentRail>
        )}

        {/* Browse by Parent Genre Grid */}
        <section aria-label="Browse by Genre">
          <div className="discover-results-heading">
            <h2 className="streaming-rail-title">
              <Icon name="tag" size={20} />
              <span>Explore genres</span>
            </h2>
            <span className="faint" role="status">
              {visibleParents.length} {visibleParents.length === 1 ? 'genre' : 'genres'}
            </span>
          </div>

          {visibleParents.length === 0 && <EmptyState title="No matching genres" description="Try a different name or clear the genre filter." />}
          {visibleParents.length > 0 && availableGenres.length === 0 && (
            <div className="discover-availability-note">
              <p>No genre-tagged media {activeMediaType === 'all' ? 'in your catalogue' : 'in this format'} yet. You can still explore the genres below.</p>
              {activeMediaType === 'books' && <Link to="/books" className="btn btn-secondary btn-small">Open Bookshelf</Link>}
            </div>
          )}
          <div className="discover-genre-grid">
            {visibleParents.map((genre) => (
              <GenreCard
                key={genre.id}
                genre={genre}
                count={visibleCounts.get(genre.id) ?? 0}
                to={withGenreBrowseFormat(`/genres/${genre.id}`, activeMediaType)}
              />
            ))}
          </div>
        </section>

        {/* Cross-Genre Highlights & Recommendations */}
        {previewTitles.length > 0 && !normalizedQuery && (
          <div style={{ marginTop: 40 }}>
            <ContentRail
              id="discover-recommended-rail"
              icon="sparkles"
              title="From your available catalogue"
              sub="A selection of films and series you can explore now"
              layout="poster"
            >
              {previewTitles.map((item) => (
                <PosterCard
                  key={item.ref}
                  to={item.to}
                  title={item.title}
                  art={item.posterUrl || undefined}
                  artworkKey={item.artworkKey ?? undefined}
                  itemRef={item.ref}
                  localMedia={item.localMedia}
                  line={item.line}
                />
              ))}
            </ContentRail>
          </div>
        )}
      </div>
    </div>
  )
}
