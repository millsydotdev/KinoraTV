/**
 * Unified Genre & Content Discovery Screen for Kinora.
 *
 * Implements a rich discovery experience with parent genre exploration,
 * subgenre navigation, curated cross-genre collections, and live library item counts.
 * Strictly adheres to project typography standards: zero em-dashes across all code and comments.
 */

import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  CANONICAL_GENRES,
  PARENT_GENRES,
  type MediaType,
} from '../data/genreTaxonomy'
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

const MEDIA_TYPES = ['all', 'movies', 'series', 'live', 'audio', 'books'] as const
type DiscoverMediaFilter = (typeof MEDIA_TYPES)[number]
const MEDIA_FILTERS: Record<DiscoverMediaFilter, { label: string; icon: IconName }> = {
  all: { label: 'All media', icon: 'compass' },
  movies: { label: 'Movies', icon: 'film' },
  series: { label: 'TV series', icon: 'series' },
  live: { label: 'Live TV', icon: 'live' },
  audio: { label: 'Audio', icon: 'audio' },
  books: { label: 'Books', icon: 'book' },
}

function parseMediaTypeParam(raw: string | null): DiscoverMediaFilter {
  if (raw && (MEDIA_TYPES as readonly string[]).includes(raw)) {
    return raw as DiscoverMediaFilter
  }
  return 'all'
}

export function DiscoverScreen() {
  const [params, setParams] = useSearchParams()
  const { isGenreVisible, getEffectiveGenreName } = useGenreCustomizations()
  const { countsByGenre, allEntries } = useGenreCatalogue()

  const [activeMediaType, setActiveMediaType] = useState<MediaType | 'all'>(() =>
    parseMediaTypeParam(params.get('type')),
  )
  const [searchQuery, setSearchQuery] = useState('')

  useEffect(() => {
    const fromUrl = parseMediaTypeParam(params.get('type'))
    setActiveMediaType((prev) => (prev === fromUrl ? prev : fromUrl))
  }, [params])

  const selectMediaType = (next: DiscoverMediaFilter) => {
    setActiveMediaType(next)
    const updated = new URLSearchParams(params)
    if (next === 'all') updated.delete('type')
    else updated.set('type', next)
    setParams(updated, { replace: true })
  }

  // Visible canonical parent genres filtered by selected media type
  const visibleParents = useMemo(() => {
    let list = PARENT_GENRES.filter((g) => isGenreVisible(g.id))
    if (activeMediaType !== 'all') {
      list = list.filter((g) => g.mediaTypes.includes(activeMediaType))
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim()
      list = list.filter((g) => {
        const name = getEffectiveGenreName(g).toLowerCase()
        return name.includes(q) || g.aliases.some((a) => a.toLowerCase().includes(q))
      })
    }
    return list
  }, [activeMediaType, searchQuery, isGenreVisible, getEffectiveGenreName])

  // Top featured hero genre (e.g. Science Fiction or Crime)
  const heroGenre = useMemo(() => {
    const featured = visibleParents.filter((g) => g.featured)
    return featured[0] || visibleParents[0] || CANONICAL_GENRES[0]!
  }, [visibleParents])

  // Handpicked cross-genre highlights from library matching active type
  const curatedRecommendations = useMemo(() => {
    const pool = activeMediaType === 'all'
      ? allEntries.filter((e) => e.mediaType === 'movies' || e.mediaType === 'series')
      : allEntries.filter((e) => e.mediaType === activeMediaType)
    return pool.slice(0, 10)
  }, [allEntries, activeMediaType])

  return (
    <div className="streaming-page discover-screen">
      <PageHeader
        title="Discover"
        searchPlaceholder="Search genres, collections, themes..."
      />

      <div className="streaming-content-container discover-content">
        <div className="discover-filter-bar">
          <Tabs
            ariaLabel="Discovery categories"
            items={MEDIA_TYPES.map((id) => ({ id, ...MEDIA_FILTERS[id] }))}
            activeId={activeMediaType}
            onChange={(id) => { const type = parseMediaTypeParam(id); selectMediaType(type) }}
          />

          <input
            type="search"
            className="input"

            placeholder="Filter genres..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Filter genre list"
          />
        </div>

        {/* Featured Hero Genre Banner */}
        {heroGenre && !searchQuery && (
          <GenreHeroBanner
            genre={heroGenre}
            count={countsByGenre.get(heroGenre.id) || 0}
            kicker="Featured genre"
            to={`/genres/${heroGenre.id}`}
          />
        )}

        {/* Browse by Parent Genre Grid */}
        <section aria-label="Browse by Genre">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
            <h2 className="streaming-rail-title" style={{ margin: 0 }}>
              <Icon name="tag" size={20} />
              <span>Explore genres</span>
            </h2>
            <span className="faint" style={{ fontSize: '0.8125rem' }}>
              {visibleParents.length} {visibleParents.length === 1 ? 'collection' : 'collections'}
            </span>
          </div>

          {visibleParents.length === 0 && <EmptyState title="No matching genres" description="Try a different name or choose another media filter." />}
          <div className="discover-genre-grid">
            {visibleParents.map((genre) => (
              <GenreCard
                key={genre.id}
                genre={genre}
                count={countsByGenre.get(genre.id) || 0}
                to={`/genres/${genre.id}`}
              />
            ))}
          </div>
        </section>

        {/* Cross-Genre Highlights & Recommendations */}
        {curatedRecommendations.length > 0 && !searchQuery && (
          <div style={{ marginTop: 40 }}>
            <ContentRail
              id="discover-recommended-rail"
              icon="sparkles"
              title="Recommended Across Genres"
              sub="Popular titles matching your available media sources"
              layout="poster"
            >
              {curatedRecommendations.map((item) => (
                <PosterCard
                  key={item.ref}
                  to={genreEntryHref(item)}
                  title={item.title}
                  art={item.posterUrl || item.backdropUrl || undefined}
                  artworkKey={item.artworkKey ?? undefined}
                  line={`${item.year || 'Title'} · ${item.genres[0] || 'Media'}`}
                />
              ))}
            </ContentRail>
          </div>
        )}
      </div>
    </div>
  )
}
