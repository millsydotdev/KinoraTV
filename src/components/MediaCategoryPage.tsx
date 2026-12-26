import { cataloguePublisherLabel } from '../data/cataloguePublisher'
import { canLinkRadioStation } from '../lib/radioStationLinks'
import { RadioStationSchedule } from './RadioStationSchedule'
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { getTopOverlay } from '../lib/overlayFocus'
import { Link } from 'react-router-dom'
import { PageHeader } from './PageHeader'
import { Icon } from './Icon'
import { ResourceCard, type ResourceCardVariant } from './ResourceCard'
import { ResourceDetailModal } from './ResourceDetailModal'
import { Segmented, StateBlock } from './ui'
import { filterKidSafeResources } from '../lib/kidsMode'
import { useProfiles } from '../state/profiles'
import { useStore } from '../state/store'
import { getCategory } from '../data/mediaTaxonomy'
import type { MediaResource } from '../data/personalLibrary'
import { classifyMediaResource } from '../data/provenance'
import { isEducationLesson } from '../lib/educationLessons'
import './MediaCategoryPage.css'

interface MediaCategoryPageProps {
  categoryId: string
  customBannerHero?: React.ReactNode
  featuredIds?: string[]
  cardVariant?: ResourceCardVariant
  discoveryHref?: string
  linkedDetails?: { resource: MediaResource | null; onClose: () => void }
}

function isDirectMediaResource(resource: MediaResource): boolean {
  if (resource.resourceType === 'stream') return true

  // A playback link can be a catalogue sample or API endpoint. Only an
  // explicitly playable web record qualifies; feeds (including OPDS and RSS)
  // and provider records stay in discovery regardless of their capabilities.
  return resource.resourceType === 'web' && classifyMediaResource(resource, false).capability.isPlayableInApp
}

function splitResources(resources: MediaResource[]) {
  const direct: MediaResource[] = []
  const sources: MediaResource[] = []
  for (const resource of resources) {
    (isDirectMediaResource(resource) ? direct : sources).push(resource)
  }
  return { direct, sources }
}

export function MediaCategoryPage({ categoryId, customBannerHero, featuredIds, cardVariant, linkedDetails, discoveryHref }: MediaCategoryPageProps) {
  const store = useStore()
  const { isKidsMode } = useProfiles()
  const categoryDef = getCategory(categoryId)

  const computedCardVariant: ResourceCardVariant = cardVariant ?? (
    categoryId === 'radio' || categoryId === 'podcasts' || categoryId === 'music' ? 'square' :
    categoryId === 'audiobooks' || categoryId === 'books' ? 'poster' : 'wide'
  )

  const [searchQuery, setSearchQuery] = useState('')
  const [selectedSubcategory, setSelectedSubcategory] = useState<string>('all')
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [viewFilter, setViewFilter] = useState<'all' | 'my-sources' | 'favourites'>('all')
  const [sortBy, setSortBy] = useState<'name' | 'recent' | 'status'>('name')
  const [selectedResourceId, setSelectedResourceId] = useState<string | null>(null)

  // Resources belonging to this category
  const categoryResources = useMemo(() => {
    const raw = store.mediaLibrary.allResources.filter((r) => r.category === categoryId && !isEducationLesson(r) && (!discoveryHref || (
      isDirectMediaResource(r) && Boolean(r.playbackUrl) && store.mediaLibrary.isSourceEnabled(r.id)
    )))
    return isKidsMode ? filterKidSafeResources(raw, true) : raw
  }, [store.mediaLibrary.allResources, store.mediaLibrary.isSourceEnabled, categoryId, isKidsMode, discoveryHref])
  const hasDirectMedia = categoryResources.some(isDirectMediaResource)

  // Filter and sort
  const filteredResources = useMemo(() => {
    let list = [...categoryResources]

    if (viewFilter === 'my-sources') {
      list = list.filter((r) => store.mediaLibrary.isInPersonalLibrary(r.id))
    } else if (viewFilter === 'favourites') {
      list = list.filter((r) => store.mediaLibrary.isResourceFavourite(r.id))
    }

    if (selectedSubcategory !== 'all') {
      list = list.filter((r) => r.subcategory === selectedSubcategory)
    }

    if (statusFilter !== 'all') {
      list = list.filter((r) => r.verificationStatus === statusFilter)
    }

    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase()
      list = list.filter((r) =>
        r.name.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        r.provider.toLowerCase().includes(q) ||
        r.tags.some((t) => t.toLowerCase().includes(q)) ||
        (categoryId === 'radio' && [r.country, r.region, r.language].some((value) => value?.toLowerCase().includes(q)))
      )
    }

    list.sort((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name)
      if (sortBy === 'recent') return b.dateDiscovered.localeCompare(a.dateDiscovered)
      if (sortBy === 'status') return a.verificationStatus.localeCompare(b.verificationStatus)
      return 0
    })

    return list
  }, [categoryResources, categoryId, viewFilter, selectedSubcategory, statusFilter, searchQuery, sortBy, store.mediaLibrary])

  const selectedResource = useMemo(() => {
    if (!selectedResourceId) return null
    return categoryResources.find((r) => r.id === selectedResourceId) ?? null
  }, [selectedResourceId, categoryResources])

  const hasNarrowedResults = selectedSubcategory !== 'all' || searchQuery.trim() !== '' || statusFilter !== 'all'
  const isFiltering = hasNarrowedResults || viewFilter !== 'all'
  const resultGroups = useMemo(() => splitResources(filteredResources), [filteredResources])

  const mayPlay = (res: MediaResource) => res.category !== 'radio' || canLinkRadioStation(res, store.mediaLibrary.isSourceEnabled)

  const handlePlay = (res: MediaResource) => {
    if (!mayPlay(res)) return
    if (res.playbackUrl || res.playbackType === 'audio') {
      const streamUrl = res.playbackUrl ?? res.url
      const current = store.mediaLibrary.currentAudio
      if (current?.id === res.id && current.streamUrl === streamUrl) {
        store.mediaLibrary.toggleAudioPlay()
        return
      }
      store.mediaLibrary.playAudio({
        id: res.id,
        name: res.name,
        provider: cataloguePublisherLabel(res),
        ...(res.category === 'podcasts' ? { podcastCreditSource: 'catalogue' as const } : {}),
        streamUrl,
        artworkUrl: res.artworkUrl,
        accentHue: res.accentHue,
        mediaType: res.category === 'radio' ? 'radio' : res.category === 'podcasts' ? 'podcast' : res.category === 'audiobooks' ? 'audiobook' : res.category === 'music' ? 'music' : 'stream',
      })
    } else {
      setSelectedResourceId(res.id)
    }
  }

  const workingCount = categoryResources.filter((r) => r.verificationStatus === 'working').length
  const hasResults = filteredResources.length > 0
  const visibleDetail = linkedDetails ? linkedDetails.resource : selectedResource
  const selectedIsDirect = visibleDetail !== null && isDirectMediaResource(visibleDetail)
  const detailTrigger = useRef<HTMLButtonElement | null>(null)
  const filtersRef = useRef<HTMLDivElement>(null)
  const catalogueSearchRef = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    if (visibleDetail || linkedDetails) return
    const trigger = detailTrigger.current
    detailTrigger.current = null
    if (document.activeElement === document.body && trigger?.isConnected &&
      !trigger.closest('[hidden], [inert], [aria-hidden="true"]') && !getTopOverlay()) {
      trigger.focus({ preventScroll: true })
    }
  }, [visibleDetail, linkedDetails])

  const resetResults = (event: React.MouseEvent<HTMLButtonElement>) => {
    const resumeKeyboardSearch = event.detail === 0 && searchQuery.trim() !== ''
    setSearchQuery('')
    setSelectedSubcategory('all')
    setStatusFilter('all')
    setViewFilter('all')
    // The empty-state action will unmount. Move focus to stable controls without opening the touch keyboard.
    if (resumeKeyboardSearch && catalogueSearchRef.current) catalogueSearchRef.current.focus()
    else filtersRef.current?.focus()
  }

  const renderCards = (resources: MediaResource[], direct: boolean) => (
    <div className={`media-resources-grid variant-${computedCardVariant}`}>
      {resources.map((res) => (
        <ResourceCard
          key={res.id}
          resource={res}
          variant={computedCardVariant}
          inLibrary={store.mediaLibrary.isInPersonalLibrary(res.id)}
          isEnabled={store.mediaLibrary.isSourceEnabled(res.id)}
          isFavourite={store.mediaLibrary.isResourceFavourite(res.id)}
          onToggleLibrary={() => store.mediaLibrary.isInPersonalLibrary(res.id) ? store.mediaLibrary.removeFromPersonalLibrary(res.id) : store.mediaLibrary.addToPersonalLibrary(res.id)}
          onToggleFavourite={() => store.mediaLibrary.toggleResourceFavourite(res.id)}
          onOpenDetails={(trigger) => {
            detailTrigger.current = trigger ?? null
            setSelectedResourceId(res.id)
          }}
          onPlay={direct && mayPlay(res) ? handlePlay : undefined}
          isPlaying={direct && store.mediaLibrary.currentAudio?.id === res.id && store.mediaLibrary.isAudioPlaying}
        />
      ))}
    </div>
  )

  return (
    <>
      <PageHeader
        title={categoryDef?.name ?? 'Media Category'}
        search={false}
      />

      <div className="page media-category-page">
        {/* Hero Section */}
        {customBannerHero ? (
          customBannerHero
        ) : (
          <div className="media-hero-banner">
            <div className="media-hero-content">
              <span className="media-hero-kicker">KINORA DISCOVERY</span>
              <h2 className="media-hero-title">{categoryDef?.name}</h2>
              <p className="media-hero-subtitle">{categoryDef?.description}</p>

              <div className="media-hero-stats">
                <span className="media-stat-item">
                  <strong>{categoryResources.length}</strong> Catalogue records
                </span>
                <span className="media-stat-separator" aria-hidden="true">·</span>
                <span className="media-stat-item">
                  <strong>{workingCount}</strong> Listed as working
                </span>
                <span className="media-stat-separator" aria-hidden="true">·</span>
                <span className="media-stat-item">
                  <strong>{categoryDef?.subcategories.length ?? 0}</strong> Subcategories
                </span>
              </div>
            </div>
          </div>
        )}

        {discoveryHref ? (
          <Link className="btn btn-secondary" to={discoveryHref}>Find podcast sources</Link>
        ) : <MediaSourceBoundaryNotice hasDirectMedia={hasDirectMedia} />}

        {/* Subcategories Filter Rail */}
        {!discoveryHref && categoryDef && categoryDef.subcategories.length > 0 && (
          <div className="media-subcategories-rail" role="group" aria-label="Filter by Subcategory">
            <button
              type="button"
              className={`media-subcat-chip ${selectedSubcategory === 'all' ? 'active' : ''}`}
              aria-pressed={selectedSubcategory === 'all'}
              onClick={() => setSelectedSubcategory('all')}
            >
              All ({categoryResources.length})
            </button>
            {categoryDef.subcategories.map((sub) => {
              const count = categoryResources.filter((r) => r.subcategory === sub.id).length
              return (
                <button
                  key={sub.id}
                  type="button"
                  className={`media-subcat-chip ${selectedSubcategory === sub.id ? 'active' : ''}`}
                  aria-pressed={selectedSubcategory === sub.id}
                  onClick={() => setSelectedSubcategory(sub.id)}
                >
                  {sub.name} {count > 0 && <span className="chip-count">({count})</span>}
                </button>
              )
            })}
            <Link
              to={categoryId === 'music' || categoryId === 'radio' || categoryId === 'podcasts' ? '/discover?type=audio' : categoryId === 'books' || categoryId === 'audiobooks' ? '/discover?type=books' : '/discover'}
              className="media-subcat-chip media-genre-hub-link"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, borderColor: 'var(--accent)' }}
              title="Explore canonical genres in Discovery"
            >
              <Icon name="tag" size={12} />
              <span>Explore Genres</span>
            </Link>
          </div>
        )}

        {/* Controls Toolbar */}
        {(!discoveryHref || hasDirectMedia) && <div ref={filtersRef} className="media-toolbar" role="group" aria-label="Catalogue filters" tabIndex={-1}>
          <div className="media-search-wrap">
            <Icon name="search" size={16} className="media-search-icon" />
            <input
              ref={catalogueSearchRef}
              type="search"
              placeholder={discoveryHref ? "Search playable podcasts" : "Search media and sources…"}
              aria-label={discoveryHref ? "Search playable podcasts" : "Search media and sources"}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="media-search-input"
              data-tour="media-search"
            />
          </div>

          <div className="media-filters-group">
            {/* Search and view filters apply to both result groups. */}
            <Segmented
              label="View filter"
              value={viewFilter}
              onChange={setViewFilter}
              options={[
                { value: 'all', label: 'All results' },
                { value: 'my-sources', label: `Saved (${categoryResources.filter((r) => store.mediaLibrary.isInPersonalLibrary(r.id)).length})` },
                { value: 'favourites', label: 'Favourites' },
              ]}
            />

            {/* Status filter */}
            {!discoveryHref && <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="media-select"
              aria-label="Filter by recorded catalogue status"
            >
              <option value="all">All recorded statuses</option>
              <option value="working">Listed as working</option>
              <option value="verified">Listed as verified</option>
              <option value="partially-working">Listed as partially working</option>
              <option value="unsupported">External / Unsupported</option>
            </select>}

            {/* Sort order */}
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'name' | 'recent' | 'status')}
              className="media-select"
              aria-label="Sort resources"
            >
              <option value="name">Sort by Name</option>
              <option value="recent">Recently Discovered</option>
              {!discoveryHref && <option value="status">Recorded catalogue status</option>}
            </select>
          </div>
        </div>}

        {hasResults ? (
          <>
            {resultGroups.direct.length > 0 && (
              <MediaResultSection
                title={viewFilter === 'my-sources' ? 'Saved direct media' : viewFilter === 'favourites' ? 'Favourite direct media' : 'Direct media'}
                description="Individual media and streams. Availability depends on the source."
                resources={resultGroups.direct}
                featuredIds={isFiltering ? undefined : featuredIds}
                renderCards={(resources) => renderCards(resources, true)}
              />
            )}
            {resultGroups.sources.length > 0 && (
              <MediaResultSection
                title={viewFilter === 'my-sources' ? 'Saved discovery sources' : viewFilter === 'favourites' ? 'Favourite discovery sources' : 'Discovery sources'}
                description="Find providers, directories, feeds and metadata. These listings are sources, not individual items."
                resources={resultGroups.sources}
                featuredIds={isFiltering ? undefined : featuredIds}
                renderCards={(resources) => renderCards(resources, false)}
              />
            )}
          </>
        ) : (!discoveryHref || hasDirectMedia) && (
          <section className="media-sec" aria-label="Catalogue results">
            {viewFilter === 'my-sources' ? (
              <StateBlock
                icon="sources"
                title={hasNarrowedResults ? 'No saved results match your filters' : 'Nothing saved in this category'}
                action={
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={resetResults}
                  >
                    Browse all results
                  </button>
                }
              >
                Use the add button on a media or source card to save it.
              </StateBlock>
            ) : viewFilter === 'favourites' ? (
              <StateBlock
                icon="heart"
                title={hasNarrowedResults ? 'No favourites match your filters' : 'No favourites in this category'}
                action={
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={resetResults}
                  >
                    Browse all results
                  </button>
                }
              >
                Use the heart button on a media or source card to add it to your favourites.
              </StateBlock>
            ) : (
              <StateBlock
                icon="search"
                title="No resources match your filters"
                action={
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={resetResults}
                  >
                    Reset all filters
                  </button>
                }
              >
                {discoveryHref ? 'Try clearing the search to see more playable podcasts.' : 'Try clearing the search or choosing another subcategory to see more media and discovery sources.'}
              </StateBlock>
            )}
          </section>
        )}
      </div>

      {/* Detail Modal */}
      {visibleDetail && (
        <ResourceDetailModal
          key={`${store.activeProfile.id}:${visibleDetail.id}`}
          resource={visibleDetail}
          endpointCheck={store.mediaLibrary.getEndpointCheck?.(visibleDetail.id)}
          radioSchedule={visibleDetail.category === 'radio' ? <RadioStationSchedule resourceId={visibleDetail.id} /> : undefined}
          inLibrary={store.mediaLibrary.isInPersonalLibrary(visibleDetail.id)}
          isEnabled={store.mediaLibrary.isSourceEnabled(visibleDetail.id)}
          isFavourite={store.mediaLibrary.isResourceFavourite(visibleDetail.id)}
          userNotes={store.mediaLibrary.getResourceNotes(visibleDetail.id)}
          onClose={() => {
            setSelectedResourceId(null)
            linkedDetails?.onClose()
          }}
          onToggleLibrary={() => store.mediaLibrary.isInPersonalLibrary(visibleDetail.id) ? store.mediaLibrary.removeFromPersonalLibrary(visibleDetail.id) : store.mediaLibrary.addToPersonalLibrary(visibleDetail.id)}
          onToggleFavourite={() => store.mediaLibrary.toggleResourceFavourite(visibleDetail.id)}
          onSaveNotes={(notes) => store.mediaLibrary.updateResourceNotes(visibleDetail.id, notes)}
          onVerifyNow={(id) => store.mediaLibrary.verifyResourceNow(id)}
          onPlay={selectedIsDirect && mayPlay(visibleDetail) ? handlePlay : undefined}
          isPlaying={selectedIsDirect && (visibleDetail.category === 'radio'
            ? store.mediaLibrary.isResourcePlaying(visibleDetail)
            : store.mediaLibrary.currentAudio?.id === visibleDetail.id && store.mediaLibrary.isAudioPlaying)}
        />
      )}
    </>
  )
}

interface MediaResultSectionProps {
  title: string
  description: string
  resources: MediaResource[]
  featuredIds?: string[]
  renderCards: (resources: MediaResource[]) => React.ReactNode
}

function MediaResultSection({ title, description, resources, featuredIds, renderCards }: MediaResultSectionProps) {
  const headingId = useId()
  const featured = featuredIds?.length ? resources.filter((resource) => featuredIds.includes(resource.id)) : []
  const showFeatured = featured.length >= 2 && resources.length - featured.length >= 2
  const main = showFeatured ? resources.filter((resource) => !featured.includes(resource)) : resources

  return (
    <section className="media-sec media-result-section" aria-labelledby={headingId}>
      <header className="media-result-heading">
        <h2 id={headingId} className="media-sec-title">
          {title} <span className="media-sec-count">({resources.length})</span>
        </h2>
        <p>{description}</p>
      </header>
      {showFeatured && (
        <div className="media-sec featured-sec">
          <h3 className="media-featured-title"><Icon name="radar" size={16} /> Featured</h3>
          {renderCards(featured)}
        </div>
      )}
      {renderCards(main)}
    </section>
  )
}

/** Clarifies the difference between discovered providers and items ingested from them. */
function MediaSourceBoundaryNotice({ hasDirectMedia }: { hasDirectMedia: boolean }) {
  return (
    <aside className="media-source-boundary" aria-label="Discovery catalogue information">
      <div className="media-source-boundary-copy">
        <strong>{hasDirectMedia ? 'Direct media and discovery sources are listed separately' : 'No direct media in these discovery listings yet'}</strong>
        <p>
          A discovery listing does not mean its individual items have been imported or that playback is available.
        </p>
      </div>
      <nav className="media-source-boundary-links" aria-label="Media and source management">
        <Link to="/sources" className="media-source-boundary-link">Manage sources</Link>
        <Link to="/library" className="media-source-boundary-link">Open Library</Link>
      </nav>
    </aside>
  )
}
