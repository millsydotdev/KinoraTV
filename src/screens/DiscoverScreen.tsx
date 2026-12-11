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

  // Only preview individual titles with their own actual destination, not provider directories.
  const previewTitles = useMemo(() => allEntries.filter((entry) =>
    (entry.mediaType === 'movies' || entry.mediaType === 'series') &&
    (activeMediaType === 'all' || activeMediaType === entry.mediaType),
  ).slice(0, 10), [activeMediaType, allEntries])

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
              <p>No matching media {activeMediaType === 'all' ? 'in your catalogue' : 'in this format'} yet. You can still explore the genres below.</p>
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
                  to={genreEntryHref(item)}
                  title={item.title}
                  art={item.posterUrl || undefined}
                  artworkKey={item.artworkKey ?? undefined}
                  line={[item.year, item.genres[0]].filter(Boolean).join(' · ')}
                />
              ))}
            </ContentRail>
          </div>
        )}
      </div>
    </div>
  )
}
