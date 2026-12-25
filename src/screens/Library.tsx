import { isPairedArtworkContentId } from '../lib/pairedXtreamArtwork'
import { useState, useEffect, useLayoutEffect, useMemo, useRef, type Ref, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { DropdownSelect } from '../components/design-system'
import { localEpisodeRef, localMovieRef, localSeriesRef, resolve, type Resolved } from '../data/refs'
import type { Channel, Programme } from '../data/types'
import { Dialog } from '../components/Dialog'
import { ContextualTip } from '../components/ContextualTip'
import { Icon, resolveIconName } from '../components/Icon'
import { PageHeader } from '../components/PageHeader'
import { LibraryAccessNotice } from '../components/LibraryAccessNotice'
import { PosterCard, Section, WideCard, XtreamArt } from '../components/Tiles'
import { useToast } from '../components/Toast'
import { useSavedMembershipAction } from '../components/useSavedMembershipAction'
import { useArtwork } from '../lib/useArtwork'
import { xtreamArtworkRefContentId, ownedXtreamArtworkKeyForRef } from '../lib/native'
import { toCustomArtworkType } from '../lib/artworkResolver'
import { type ArtworkType } from '../data/artworkEngine'
import { Art, ChannelMark, StateBlock } from '../components/ui'
import { isRefKidSafe } from '../lib/kidsMode'
import { continueWatching } from '../lib/library'
import { bundledEditorialStill } from '../lib/bundledEditorialStill'
import { buildCollectionExport } from '../lib/collectionExport'
import { useReorderFocus } from '../lib/useReorderFocus'
import { dayLabel, minutesLeft, relative, useNow } from '../lib/time'
import { useProfiles } from '../state/profiles'
import { useStore, type Collection } from '../state/store'
import { SourcesPersonalTab } from './SourcesPersonalTab'
import { ResourceCard } from '../components/ResourceCard'
import { ResourceDetailModal } from '../components/ResourceDetailModal'
import type { MediaResource } from '../data/personalLibrary'
import { RatingControls } from '../components/RatingControls'
import type { RatingValue, DislikeReason } from '../state/userPreferences'
import { Badge } from '../components/design-system/Badge'
import { SaveIndicator } from '../components/design-system/Feedback'
import { movies, series } from '../data/catalog'
import { LocalMediaTab } from './LocalMediaTab'
import { ArtworkLibraryScreen } from './ArtworkLibraryScreen'
import { ViewingHabitsTab } from './ViewingHabitsTab'
import { CollectionCoverMontage } from '../components/CollectionCoverMontage'
import { SmartCollectionModal } from '../components/SmartCollectionModal'
import { useLocalMedia } from '../state/localMedia'
import { useSampleEpisodeArtwork } from '../lib/sampleEpisodeArtwork'
import { useFeatureFlag } from '../lib/featureFlags'
import {
  buildUnifiedMediaCatalog,
  evaluateSmartCollection,
  getSmartItemRoute,
  loadSmartCollections,
} from '../lib/smartCollections'
import './LocalMediaTab.css'
import './Library.css'

const tabs = [
  { id: 'overview', label: 'Overview' },
  { id: 'local', label: 'Local Media' },
  { id: 'artwork', label: 'Artwork' },
  { id: 'watchlist', label: 'Watchlist' },
  { id: 'favourites', label: 'Favourites' },
  { id: 'ratings', label: 'Ratings & Preferences' },
  { id: 'sources', label: 'Saved Sources' },
  { id: 'collections', label: 'Collections' },
  { id: 'history', label: 'Recently watched' },
  { id: 'insights', label: 'Viewing Habits' },
  { id: 'hidden', label: 'Hidden Items' },
] as const
type TabId = (typeof tabs)[number]['id']
type Kind = 'all' | 'channel' | 'movie' | 'series'

const resolveAll = (
  refs: string[], now: number, find: (id: string) => Channel | undefined, at: (c: Channel, t: number) => Programme | undefined,
  titles: boolean,
  findMovie?: (sourceId: string, id: string) => { name: string; year: number | null; artworkKey: string | null; backdropArtworkKey?: string; extension: string } | undefined,
  findSeries?: (sourceId: string, id: string) => { name: string; year: number | null; artworkKey: string | null; backdropArtworkKey?: string } | undefined,
) =>
  refs.map((r) => resolve(r, now, find, at, titles, findMovie, findSeries)).filter((r): r is Resolved => !!r)

const findCatalogTitle = (id: string) => movies.find((m) => m.id === id) ?? series.find((s) => s.id === id)

export function Library() {
  const store = useStore()
  const { mediaLibrary } = store
  const [params, setParams] = useSearchParams()
  const [manualResource, setManualResource] = useState<{owner:string;id:string} | null>(null)
  const linkedResourceId = params.get('resource')
  const selectionId = linkedResourceId ?? (manualResource?.owner === store.activeProfile.id ? manualResource.id : null)
  const selectedResource = selectionId === null ? null :
    mediaLibrary.allResources.find(resource => resource.id === selectionId) ??
    mediaLibrary.mySources.find(item => item.resourceId === selectionId)?.resource ?? null
  const setSelectedResource = (resource: MediaResource | null) => setManualResource(resource ? {owner:store.activeProfile.id,id:resource.id} : null)
  const closeResource = () => {
    setManualResource(null)
    if (linkedResourceId !== null) setParams(current => { const next = new URLSearchParams(current); next.delete('resource'); return next }, {replace:true})
  }
  const tab = (tabs.some((t) => t.id === params.get('tab')) ? params.get('tab') : 'overview') as TabId
  const unavailable = store.libraryAccess === 'unavailable'
  const requiresLibrary = ['overview', 'watchlist', 'favourites', 'collections', 'history', 'insights'].includes(tab)
  const go = (id: TabId) => setParams(id === 'overview' ? {} : { tab: id }, { replace: true })
  const tabsRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const strip = tabsRef.current
    const active = strip?.querySelector<HTMLButtonElement>('[aria-selected="true"]')
    if (!strip || !active) return

    // Deep links and keyboard navigation reveal the selected tab before paint,
    // without animating or scrolling any ancestor of the horizontal strip.
    const stripStart = strip.getBoundingClientRect().left + strip.clientLeft
    const stripEnd = stripStart + strip.clientWidth
    const bounds = active.getBoundingClientRect()
    const offset = bounds.left < stripStart
      ? bounds.left - stripStart
      : Math.max(0, bounds.right - stripEnd)
    if (offset !== 0) strip.scrollTo({ left: strip.scrollLeft + offset, behavior: 'instant' })
  }, [tab])

  const tabList = (
      <div
        ref={tabsRef}
        className="tabs library-section-tabs"
        data-preserve-route-focus
        role="tablist"
        aria-label="Library sections"
        onKeyDown={(e) => {
          const i = tabs.findIndex((t) => t.id === tab)
          let targetIndex = i
          if (e.key === 'ArrowRight') {
            targetIndex = (i + 1) % tabs.length
          } else if (e.key === 'ArrowLeft') {
            targetIndex = (i - 1 + tabs.length) % tabs.length
          } else if (e.key === 'Home') {
            targetIndex = 0
          } else if (e.key === 'End') {
            targetIndex = tabs.length - 1
          } else {
            return
          }
          e.preventDefault()
          const next = tabs[targetIndex]
          if (next) {
            go(next.id)
            document.getElementById(`lib-tab-${next.id}`)?.focus({ preventScroll: true })
          }
        }}
      >
        {tabs.map((t) => (
          <button key={t.id} id={`lib-tab-${t.id}`} data-tour={t.id === 'watchlist' || t.id === 'favourites' ? `library-${t.id}` : undefined} type="button" role="tab" className="tab" aria-selected={tab === t.id} tabIndex={tab === t.id ? 0 : -1} aria-controls="lib-panel" onClick={() => go(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
  )

  const inLib = selectedResource ? mediaLibrary.isInPersonalLibrary(selectedResource.id) : false
  const isFav = selectedResource ? mediaLibrary.isResourceFavourite(selectedResource.id) : false
  const notes = selectedResource ? mediaLibrary.getResourceNotes(selectedResource.id) : ''

  return (
    <>
    <PageHeader
      title="Library"
      tabs={tabList}
      actions={
        <button
          type="button"
          className="btn btn-secondary btn-small"
          onClick={() => window.dispatchEvent(new CustomEvent('kinora:open-downloads'))}
        >
          <Icon name="download" size={16} />
          <span>Downloads</span>
        </button>
      }
    />
    <div className="page library">
      {store.demoTitles && <p className="library-sample-note"><Icon name="info" size={15} /> Sample activity is separate from your personal library.</p>}
      <LibraryAccessNotice inLibrary />
      {linkedResourceId !== null && !selectedResource && <StateBlock icon="sources" title="Source unavailable" action={<button type="button" className="btn btn-secondary" onClick={closeResource}>Dismiss</button>}>This source is not available in the current profile or directory.</StateBlock>}
      <div id="lib-panel" role="tabpanel" aria-labelledby={`lib-tab-${tab}`} className="lib-panel">
        {unavailable && requiresLibrary ? <p className="faint">Saved activity is unavailable, not empty. Retry access to view or change it.</p> : <>
        {tab === 'overview' && <Overview go={go} onSelectResource={setSelectedResource} />}
        {tab === 'local' && <LocalMediaTab />}
        {tab === 'artwork' && <ArtworkLibraryScreen embedded />}
        {tab === 'watchlist' && <SavedList list="watchlist" />}
        {tab === 'favourites' && <SavedList list="favourites" />}
        {tab === 'ratings' && <RatingsTab />}
        {tab === 'sources' && <SourcesPersonalTab />}
        {tab === 'collections' && <Collections />}
        {tab === 'history' && <History />}
        {tab === 'insights' && <ViewingHabitsTab />}
        {tab === 'hidden' && <HiddenTab />}
        </>}
      </div>
    </div>
    <ResourceDetailModal
      key={`${store.activeProfile.id}:${selectedResource?.id ?? 'none'}`}
      resource={selectedResource}
          endpointCheck={selectedResource ? store.mediaLibrary.getEndpointCheck?.(selectedResource.id) : undefined}
      inLibrary={inLib}
      isFavourite={isFav}
      userNotes={notes}
      isEnabled={selectedResource ? mediaLibrary.isSourceEnabled(selectedResource.id) : true}
      onClose={closeResource}
      onToggleLibrary={() => {
        if (!selectedResource) return
        return inLib ? mediaLibrary.removeFromPersonalLibrary(selectedResource.id)
          : mediaLibrary.addToPersonalLibrary(selectedResource.id)
      }}
      onToggleFavourite={() => selectedResource ? mediaLibrary.toggleResourceFavourite(selectedResource.id) : undefined}
      onToggleEnabled={() => selectedResource ? mediaLibrary.toggleSourceEnabled(selectedResource.id) : undefined}
      onSaveNotes={(n) => selectedResource ? mediaLibrary.updateResourceNotes(selectedResource.id, n) : false}
      onSaveConfig={(updates) => selectedResource && mediaLibrary.updateSourceConfig(selectedResource.id, updates)}
      onVerifyNow={(id) => mediaLibrary.verifyResourceNow(id)}
      onPlay={mediaLibrary.toggleResourcePlayback}
      isPlaying={selectedResource ? mediaLibrary.isResourcePlaying(selectedResource) : false}
    />
    </>
  )
}

function Overview({ go, onSelectResource }: { go: (t: TabId) => void; onSelectResource?: (r: MediaResource) => void }) {
  const now = useNow()
  const store = useStore()
  const { library, findChannel, programmeAt, demoTitles, xtreamCatalogue, mediaLibrary } = store
  const { isKidsMode } = useProfiles()
  const [params, setParams] = useSearchParams()
  const focusResume = params.get('focus') === 'continue-watching'
  const resumeRegion = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!focusResume) return
    const frame = window.requestAnimationFrame(() => {
      resumeRegion.current?.focus({ preventScroll: true })
      resumeRegion.current?.scrollIntoView({ block: 'start' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [focusResume])
  const [analyticsTimeRange, setAnalyticsTimeRange] = useState<'7d' | '30d' | 'this-year' | 'all'>('all')
  const findMovie = (sId: string, id: string) => xtreamCatalogue.movies.find((m) => m.sourceId === sId && m.id === id)
  const findSeries = (sId: string, id: string) => xtreamCatalogue.series.find((s) => s.sourceId === sId && s.id === id)
  const safeRef = (r: string) => isRefKidSafe(r, isKidsMode, findChannel, findCatalogTitle)
  const resume = continueWatching(library, demoTitles, findMovie, findSeries).filter((r) => safeRef(r.ref))
  const favRefs = isKidsMode ? library.favourites.filter(safeRef) : library.favourites
  const favs = resolveAll(favRefs, now, findChannel, programmeAt, demoTitles, findMovie, findSeries)
  const channels = favs.filter((r) => r.kind === 'channel')
  const films = favs.filter((r) => r.kind === 'movie')
  const shows = favs.filter((r) => r.kind === 'series')
  const favouriteBreakdown = [
    { label: 'Films', singular: 'Film', count: films.length, color: '#f59e0b' },
    { label: 'Series', singular: 'Series', count: shows.length, color: 'var(--accent)' },
    { label: 'Channels', singular: 'Channel', count: channels.length, color: '#3b82f6' },
  ]
  const favouriteCount = favouriteBreakdown.reduce((sum, category) => sum + category.count, 0)
  const historyRefs = isKidsMode ? library.history.map((h) => h.ref).filter(safeRef) : library.history.map((h) => h.ref)
  const recent = resolveAll(historyRefs, now, findChannel, programmeAt, demoTitles, findMovie, findSeries).slice(0, 8)
  const watchlistRefs = isKidsMode ? library.watchlist.filter(safeRef) : library.watchlist
  const watchlist = resolveAll(watchlistRefs, now, findChannel, programmeAt, demoTitles, findMovie, findSeries)
  const savedPreview = watchlist.filter((r) => r.kind === 'movie' || r.kind === 'series').slice(0, 4)
  const showStarter = !focusResume && !resume.length && !favs.length && !recent.length && !watchlist.length && !library.collections.length && !mediaLibrary.mySources.length
  const sampleStill = (art?: string | null) => demoTitles ? bundledEditorialStill(art) : undefined
  const seeAll = (t: TabId) => <button type="button" className="view-all" onClick={() => go(t)}>View All<Icon name="right" size={16} /></button>

  const yearStart = new Date(new Date(now).getFullYear(), 0, 1).getTime()
  const filteredHistory = library.history.filter((h) => {
    if (analyticsTimeRange === '7d') return now - h.at <= 7 * 86400000
    if (analyticsTimeRange === '30d') return now - h.at <= 30 * 86400000
    if (analyticsTimeRange === 'this-year') return h.at >= yearStart && h.at <= now
    return true
  })
  const libraryTitleCount =
    analyticsTimeRange === 'all'
      ? new Set([
          ...library.watchlist,
          ...library.favourites,
          ...library.watched,
          ...library.history.map((h) => h.ref),
        ]).size
      : new Set(filteredHistory.map((h) => h.ref)).size

  return (
    <div className="library-overview">
      {(resume.length > 0 || focusResume) && (
        <section id="library-continue-watching" ref={resumeRegion} tabIndex={-1} data-preserve-route-focus aria-labelledby="library-continue-watching-title">
          <div className="section-head">
            <h2 id="library-continue-watching-title" className="section-title"><Icon name="history" size={18} />{store.demoTitles ? 'Sample activity' : 'Continue Watching'}</h2>
          </div>
          {resume.length === 0 ? (
            <StateBlock icon="history" title="Nothing to resume yet">
              Titles with a saved playback position will appear here.
            </StateBlock>
          ) : (
            <div className="grid-cards library-overview-shelf">
              {resume.map((r, index) => (
                <WideCard key={r.ref} to={store.demoTitles ? r.href : r.play} title={r.title} artworkRef={r.ref} art={r.art} sub={`${r.kind === 'episode' ? r.meta : 'Movie'} · ${minutesLeft(0, r.secondsLeft)} min left`} backdropUrl={sampleStill(r.art)} artworkKey={'artworkKey' in r ? r.artworkKey ?? undefined : undefined} backdropArtworkKey={'backdropArtworkKey' in r ? r.backdropArtworkKey : undefined} focus={r.focus} progress={r.progress} playable={!store.demoTitles} captionBelow eager={index < 4} />
              ))}
            </div>
          )}
        </section>
      )}
      {savedPreview.length > 0 && (
        <section aria-labelledby="library-overview-watchlist">
          <div className="section-head">
            <h2 id="library-overview-watchlist" className="section-title"><Icon name="bookmark" size={18} />Watchlist</h2>
            <button type="button" className="view-all" aria-label="Open watchlist" onClick={(event) => {
              go('watchlist')
              if (event.detail === 0) document.getElementById('lib-tab-watchlist')?.focus()
            }}>View all<Icon name="right" size={16} /></button>
          </div>
          <div className="grid-cards library-overview-shelf">
            {savedPreview.map((r) => <WideCard key={r.ref} to={r.href} title={r.title} artworkRef={r.ref} art={r.art} sub={r.meta} backdropUrl={sampleStill(r.art)} artworkKey={'artworkKey' in r ? r.artworkKey ?? undefined : undefined} backdropArtworkKey={'backdropArtworkKey' in r ? r.backdropArtworkKey : undefined} focus={r.focus} captionBelow />)}
          </div>
        </section>
      )}
      {channels.length > 0 && (
        <section>
          <div className="section-head"><h2 className="section-title"><Icon name="tv" size={18} />Favourite Channels</h2>{seeAll('favourites')}</div>
          <ChannelGrid items={channels} />
        </section>
      )}
      {films.length > 0 && (
        <Section icon="film" title="Favourite Movies" grid="grid-posters">
          {films.map((r) => <PosterCard key={r.ref} to={r.href} title={r.title} art={r.art} artworkKey={'artworkKey' in r ? r.artworkKey ?? undefined : undefined} focus={r.focus} line={r.meta} />)}
        </Section>
      )}
      {shows.length > 0 && (
        <Section icon="series" title="Your Series" grid="grid-cards">
          {shows.map((r) => <WideCard key={r.ref} to={r.href} title={r.title} artworkRef={r.ref} sub={r.meta} art={r.art} artworkKey={'artworkKey' in r ? r.artworkKey ?? undefined : undefined} backdropArtworkKey={'backdropArtworkKey' in r ? r.backdropArtworkKey : undefined} focus={r.focus} />)}
        </Section>
      )}
      {mediaLibrary.mySources.length > 0 && (
        <section>
          <div className="section-head">
            <h2 className="section-title"><Icon name="sources" size={18} />Saved Media Sources ({mediaLibrary.mySources.length})</h2>
            {seeAll('sources')}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 16 }}>
            {mediaLibrary.mySources.slice(0, 4).map((item) => (
              <ResourceCard
                key={item.resourceId}
                resource={item.resource}
                variant="wide"
                inLibrary={true}
                isEnabled={mediaLibrary.isSourceEnabled(item.resourceId)}
                isFavourite={item.isFavourite}
                onToggleLibrary={() => mediaLibrary.removeFromPersonalLibrary(item.resourceId)}
                onToggleFavourite={() => mediaLibrary.toggleResourceFavourite(item.resourceId)}
                onOpenDetails={() => onSelectResource?.(item.resource)}
                onPlay={mediaLibrary.toggleResourcePlayback}
                isPlaying={mediaLibrary.isResourcePlaying(item.resource)}
              />
            ))}
          </div>
        </section>
      )}
      {recent.length > 0 && (
        <Section icon="history" title={demoTitles ? 'Sample history' : 'Recently Watched'} grid="grid-cards">
          {recent.map((r) => <WideCard key={r.ref} to={demoTitles ? r.href : r.kind === 'channel' ? r.play : r.href} title={r.title} artworkRef={r.ref} sub={r.meta} art={r.art} artworkKey={'artworkKey' in r ? r.artworkKey ?? undefined : undefined} backdropArtworkKey={'backdropArtworkKey' in r ? r.backdropArtworkKey : undefined} focus={r.focus} />)}
        </Section>
      )}
      {library.collections.length > 0 && (
        <section>
          <div className="section-head"><h2 className="section-title"><Icon name="folder" size={18} />Collections</h2>{seeAll('collections')}</div>
          <CollectionCards collections={library.collections} onOpen={(id) => setParams({ tab: 'collections', c: id })} />
        </section>
      )}

      {showStarter && (
        <section className="library-empty-starter" aria-labelledby="library-starter-title">
          <span className="library-starter-icon"><Icon name="library" size={26} /></span>
          <div>
            <h2 id="library-starter-title">Your library is empty</h2>
            <p>Save titles to your watchlist or connect a folder with your own movies and series. You can pick up where you left off here.</p>
            <ContextualTip>If you’re browsing first, save one title to your watchlist. There is no need to connect a folder to use the watchlist.</ContextualTip>
            <div className="library-starter-actions">
              <Link to="/movies" className="btn btn-primary"><Icon name="film" size={16} /> Browse movies</Link>
              <Link className="btn btn-secondary" to="/sources?section=local-folders"><Icon name="folder" size={16} /> Manage local folders</Link>
              <Link to="/sources?tab=my-sources" className="btn btn-ghost"><Icon name="sources" size={16} /> Saved sources</Link>
            </div>
          </div>
        </section>
      )}

      <Section icon="folder" title="Library Categories" grid="shortcut-grid">
        <button type="button" className="card shortcut" onClick={() => go('watchlist')}>
          <span className="shortcut-icon"><Icon name="bookmark" /></span>
          <span><strong>Watchlist</strong><span className="faint tnum">{library.watchlist.length} items</span></span>
          <Icon name="right" size={18} />
        </button>
        <button type="button" className="card shortcut" onClick={() => go('favourites')}>
          <span className="shortcut-icon"><Icon name="heart" /></span>
          <span><strong>Favourites</strong><span className="faint tnum">{favRefs.length} items</span></span>
          <Icon name="right" size={18} />
        </button>
        <button type="button" className="card shortcut" onClick={() => go('local')}>
          <span className="shortcut-icon"><Icon name="folder" /></span>
          <span><strong>Local Media</strong><span className="faint">Drives & NAS storage</span></span>
          <Icon name="right" size={18} />
        </button>
        <button type="button" className="card shortcut" onClick={() => go('sources')}>
          <span className="shortcut-icon"><Icon name="sources" /></span>
          <span><strong>Saved Sources</strong><span className="faint tnum">{mediaLibrary.mySources.length} sources</span></span>
          <Icon name="right" size={18} />
        </button>
      </Section>
      <details className="library-analytics-card">
        <summary>
          <Icon name="radar" size={18} />
          {store.demoTitles ? 'Sample viewing analytics' : 'Viewing metrics'}
          <Icon className="library-analytics-chevron" name="down" size={16} />
        </summary>
        <div className="library-analytics-content">
          <div className="section-head">
            <span className="faint">Titles, playback and favourites</span>
            <DropdownSelect
              variant="compact"
              align="right"
              value={analyticsTimeRange}
              onChange={(val) => setAnalyticsTimeRange(val as '7d' | '30d' | 'this-year' | 'all')}
              ariaLabel="Time range for viewing metrics"
              options={[
                { value: '7d', label: 'Past 7 Days' },
                { value: '30d', label: 'Past 30 Days' },
                { value: 'this-year', label: 'This Year' },
                { value: 'all', label: 'All Time' },
              ]}
            />
          </div>
          <div className="library-analytics-grid">
            <div className="lib-metric-box">
              <div className="lib-metric-head">
                <span className="lib-metric-icon"><Icon name="tv" size={18} /></span>
                <span className="lib-metric-num">{libraryTitleCount}</span>
              </div>
              <span className="lib-metric-label">Titles</span>
            </div>
            <div className="lib-metric-box">
              <div className="lib-metric-head">
                <span className="lib-metric-icon"><Icon name="history" size={18} /></span>
                <span className="lib-metric-num">{resume.length}</span>
              </div>
              <span className="lib-metric-label">In Progress</span>
            </div>
            <div className="lib-metric-box">
              <div className="lib-metric-head">
                <span className="lib-metric-icon"><Icon name="heart" size={18} /></span>
                <span className="lib-metric-num">{watchlistRefs.length}</span>
              </div>
              <span className="lib-metric-label">Watchlist</span>
            </div>
            <div className="lib-metric-box">
              <div className="lib-metric-head">
                <span className="lib-metric-icon"><Icon name="checkCircle" size={18} /></span>
                <span className="lib-metric-num">{library.watched.length}</span>
              </div>
              <span className="lib-metric-label">Completed</span>
            </div>
          </div>
          <div className="lib-analytics-distribution">
            <div className="lib-dist-header">
              <span style={{ fontSize: '0.8125rem', fontWeight: 600 }}>Favourites by type</span>
              <span className="faint" style={{ fontSize: '0.75rem' }}>
                {favouriteCount === 0 ? 'No favourite films, series or channels yet.' : favouriteBreakdown
                  .map(({ count, label, singular }) => `${count} ${count === 1 ? singular : label}`).join(' · ')}
              </span>
            </div>
            {favouriteCount > 0 && (
              <div className="lib-dist-bar" aria-hidden="true">
                {favouriteBreakdown.filter(({ count }) => count > 0).map(({ count, label, color }) => (
                  <div key={label} style={{ width: `${count / favouriteCount * 100}%`, background: color }} title={label} />
                ))}
              </div>
            )}
          </div>
        </div>
      </details>

    </div>
  )
}

function ChannelGrid({ items, onRemove, selectedRefs, onToggleSelect }: {
  items: Resolved[]
  onRemove?: (r: Resolved) => void
  selectedRefs?: string[]
  onToggleSelect?: (ref: string) => void
}) {
  return (
    <ul className="channel-grid">
      {items.map((r) => r.kind === 'channel' && (
        <li key={r.ref}>
          <Link to={r.play} className="card channel-tile">
            <ChannelMark channel={r.item} size={48} />
            <span><strong>{r.title}</strong><span className="faint">{r.meta}</span></span>
          </Link>
          {onToggleSelect && (
            <label className="channel-checkbox-label">
              <input
                type="checkbox"
                checked={selectedRefs?.includes(r.ref) ?? false}
                onChange={() => onToggleSelect(r.ref)}
                aria-label={`Select ${r.title}`}
              />
            </label>
          )}
          {onRemove && <button type="button" className="icon-btn remove-btn" aria-label={`Remove ${r.title}`} onClick={() => onRemove(r)}><Icon name="close" size={16} /></button>}
        </li>
      ))}
    </ul>
  )
}

function ItemGrid({
  items,
  onRemove,
  onReorder,
  bindSavedItemIdentity = false,
  selectMode = false,
  selectedRefs = [],
  onToggleSelect,
  demoTitles,
}: {
  items: Resolved[]
  onRemove: (r: Resolved) => void
  onReorder?: (fromIdx: number, toIdx: number) => boolean
  bindSavedItemIdentity?: boolean
  selectMode?: boolean
  selectedRefs?: string[]
  onToggleSelect?: (ref: string) => void
  demoTitles?: boolean
}) {
  const { list, rememberFocus } = useReorderFocus()
  const moveItem = (index: number, direction: 'up' | 'down') => {
    if (!onReorder) return
    const target = index + (direction === 'up' ? -1 : 1)
    if (onReorder(index, target)) rememberFocus(target, direction)
  }

  return (
    <ul ref={list} className="item-grid library-result-grid">
      {items.map((r, idx) => {
        const isSelected = selectedRefs.includes(r.ref)
        return (
          <li key={r.ref} className={`item-cell ${isSelected ? 'is-selected' : ''}`} style={{ position: 'relative' }}>
            {selectMode && onToggleSelect && (
              <label
                className="item-checkbox-label"
                style={{ position: 'absolute', top: 8, left: 8, zIndex: 10, background: 'rgba(0,0,0,0.7)', borderRadius: 4, padding: '2px 4px' }}
                onClick={(e) => e.stopPropagation()}
              >
                <input
                  type="checkbox"
                  checked={isSelected}
                  onChange={() => onToggleSelect(r.ref)}
                  aria-label={`Select ${r.title}`}
                />
              </label>
            )}
            <WideCard to={r.kind === 'channel' ? r.play : r.href} title={r.title} artworkRef={r.ref} art={r.art} itemRef={bindSavedItemIdentity ? r.ref : undefined} sub={`${{ movie: 'Movie', series: 'Series', episode: 'Episode', channel: 'Channel', catchup: 'Catch-up', recording: 'Recording' }[r.kind]} · ${r.meta}`} backdropUrl={demoTitles ? bundledEditorialStill(r.art) : undefined} artworkKey={'artworkKey' in r ? r.artworkKey ?? undefined : undefined} backdropArtworkKey={'backdropArtworkKey' in r ? r.backdropArtworkKey : undefined} focus={r.focus} captionBelow />
            {onReorder && (
              <div className="reorder-btns" style={{ position: 'absolute', top: 8, right: 38, display: 'flex', gap: 2, zIndex: 5 }}>
                <button
                  type="button"
                  className="icon-btn"
                  data-move-direction="up"
                  data-preserve-route-focus
                  disabled={idx === 0}
                  aria-label={`Move ${r.title} up`}
                  onClick={() => moveItem(idx, 'up')}
                  style={{ width: 24, height: 24, minWidth: 24, padding: 0 }}
                >
                  <Icon name="up" size={14} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  data-move-direction="down"
                  data-preserve-route-focus
                  disabled={idx === items.length - 1}
                  aria-label={`Move ${r.title} down`}
                  onClick={() => moveItem(idx, 'down')}
                  style={{ width: 24, height: 24, minWidth: 24, padding: 0 }}
                >
                  <Icon name="down" size={14} />
                </button>
              </div>
            )}
            {!selectMode && (
              <button type="button" className="icon-btn remove-btn" aria-label={`Remove ${r.title}`} onClick={() => onRemove(r)}>
                <Icon name="close" size={16} />
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function SavedList({ list }: { list: 'watchlist' | 'favourites' }) {
  const now = useNow()
  const store = useStore()
  const { catalogue } = useLocalMedia()
  const { isKidsMode } = useProfiles()
  const toast = useToast()
  const membership = useSavedMembershipAction()
  const [kind, setKind] = useState<Kind>('all')
  const [sort, setSort] = useState<'added' | 'title'>('added')
  const [selectMode, setSelectMode] = useState(false)
  const [selectedRefs, setSelectedRefs] = useState<string[]>([])
  useEffect(() => setSelectedRefs([]), [store.activeProfile.id, store.demoTitles])
  const findMovie = (sId: string, id: string) => store.xtreamCatalogue.movies.find((m) => m.sourceId === sId && m.id === id)
  const findSeries = (sId: string, id: string) => store.xtreamCatalogue.series.find((s) => s.sourceId === sId && s.id === id)
  const rawList = store.library[list]
  const targetRefs = isKidsMode
    ? rawList.filter((r) => isRefKidSafe(r, isKidsMode, store.findChannel, findCatalogTitle))
    : rawList
  const isLocal = (ref: string) => /^local-(?:movie|series|episode):/.test(ref)
  const savedLocal = useMemo(() => {
    const wanted = new Set(targetRefs.filter(isLocal))
    const matches = new Map<string, { title: string; art: string; meta: string; href?: string }>()
    if (wanted.size === 0) return matches
    const set = (ref: string, title: string, art: string | null, meta: string, href?: string) => {
      if (wanted.has(ref)) matches.set(ref, { title, art: art ?? '', meta, href })
    }
    for (const movie of catalogue.movies) {
      set(localMovieRef(movie.id), movie.title, movie.artPath, [movie.resolution, 'Local Media'].filter(Boolean).join(' · '))
    }
    for (const series of catalogue.series) {
      const seriesRef = localSeriesRef(series.id)
      set(seriesRef, series.title, series.artPath, 'Local Media')
      for (const season of series.seasons) {
        for (const episode of season.episodes) {
          set(localEpisodeRef(episode.id), episode.title || `Episode ${episode.episodeNumber}`, episode.artPath ?? series.artPath, series.title, `/series/${encodeURIComponent(seriesRef)}/episode/${encodeURIComponent(episode.id)}`)
        }
      }
    }
    return matches
  }, [catalogue, targetRefs])
  const all = targetRefs.flatMap((ref): Resolved[] => {
    const local = savedLocal.get(ref)
    if (isLocal(ref) && !local) return []
    const item = resolve(ref, now, store.findChannel, store.programmeAt, store.demoTitles, findMovie, findSeries)
    if (!item) return []
    // Catalogue metadata is current even on the render before shared resolver effects run.
    return local ? [{ ...item, title: local.title, art: local.art, meta: local.meta, href: local.href ?? item.href }] : [item]
  })
  const resolvedRefs = new Set(all.map((item) => item.ref))
  const unavailable = targetRefs.filter((ref) => !resolvedRefs.has(ref))
  const unavailableLocal = unavailable.some(isLocal)
  const unavailableExternal = unavailable.some((ref) => !isLocal(ref))
  const matchesKind = (entry: Resolved, filter: Kind) =>
    filter === 'all' || entry.kind === filter || (filter === 'series' && entry.kind === 'episode')
  const items = all.filter((entry) => matchesKind(entry, kind)).sort((a, b) => (sort === 'title' ? a.title.localeCompare(b.title) : 0))
  const kinds: Kind[] = list === 'favourites' ? ['all', 'channel', 'movie', 'series'] : ['all', 'movie', 'series']
  const kindLabel: Record<Kind, string> = { all: 'All', channel: 'Channels', movie: 'Movies', series: 'TV Shows' }
  const remove = (r: Resolved) => {
    membership.change(list, r.ref, false, `Removed ${r.title}`, true)
  }
  const channels = items.filter((r) => r.kind === 'channel')
  const others = items.filter((r) => r.kind !== 'channel')

  const visibleRefs = new Set(items.map((item) => item.ref))
  const visibleSelection = selectedRefs.filter((ref) => visibleRefs.has(ref))
  const visibleTitleRefs = new Set(others.map((item) => item.ref))
  const markableSelection = visibleSelection.filter((ref) => visibleTitleRefs.has(ref))
  const changeKind = (next: Kind) => {
    if (next === kind) return
    // A bulk action must never apply to titles hidden by a different filter.
    setSelectedRefs([])
    setKind(next)
  }

  const toggleSelect = (ref: string) => {
    setSelectedRefs((prev) => prev.includes(ref) ? prev.filter((x) => x !== ref) : [...prev, ref])
  }

  const unavailableNote = 'Unavailable items are still saved. Reconnect their sources to see them here again.'
  const reconnectActions = (
    <div className="title-actions">
      {unavailableExternal && <Link to="/sources" className="btn btn-ghost">Manage sources</Link>}
      {unavailableLocal && <Link to="/sources?section=local-folders" className="btn btn-ghost">Manage local folders</Link>}
    </div>
  )

  return (
    <>
      <div className="lib-toolbar">
        <div className="chips" role="group" aria-label="Type">
          {kinds.map((k) => (
            <button key={k} type="button" className="chip" aria-pressed={kind === k} onClick={() => changeKind(k)}>
              {kindLabel[k]} <span className="count tnum">{all.filter((entry) => matchesKind(entry, k)).length}</span>
            </button>
          ))}
          <Link to="/discover" className="chip" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} title="Explore by Genre in Discovery">
            <Icon name="tag" size={14} />
            <span>Explore Genres</span>
          </Link>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button
            type="button"
            className={`btn btn-small ${selectMode ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => {
              setSelectMode(!selectMode)
              setSelectedRefs([])
            }}
          >
            {selectMode ? 'Done' : 'Select'}
          </button>
          <select className="select select-inline" value={sort} onChange={(e) => setSort(e.target.value as 'added' | 'title')} aria-label="Sort">
            <option value="added">Most recently added</option>
            <option value="title">Title A to Z</option>
          </select>
        </div>
      </div>

      {selectMode && (
        <div className="batch-action-bar" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', padding: '10px 16px', background: 'var(--surface-2)', borderRadius: 'var(--r-m)', margin: '10px 0 16px' }}>
          <span style={{ fontWeight: 600, fontSize: '0.875rem' }}>
            {visibleSelection.length} selected
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-small"
            disabled={items.length === 0}
            onClick={() => setSelectedRefs(items.map((r) => r.ref))}
          >
            Select All
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-small"
            disabled={visibleSelection.length === 0}
            onClick={() => setSelectedRefs([])}
          >
            Deselect All
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-small"
            disabled={markableSelection.length === 0}
            onClick={() => {
              if (store.setWatched(markableSelection, true) === false) { toast('Could not save viewing status. Your selection was retained.'); return }
              toast(`Marked ${markableSelection.length} title${markableSelection.length === 1 ? '' : 's'} as watched`)
              setSelectedRefs((refs) => refs.filter((ref) => !visibleTitleRefs.has(ref)))
            }}
          >
            <Icon name="check" size={14} /> Mark Watched
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-small"
            disabled={visibleSelection.length === 0 || membership.isBatchPending(list)}
            onClick={() => {
              const { confirmed } = membership.changeBatch(list, visibleSelection, false, true)
              const done = new Set(confirmed)
              setSelectedRefs(current => current.filter(ref => !done.has(ref)))
            }}
          >
            <Icon name="trash" size={14} /> Remove
          </button>
        </div>
      )}

      {unavailable.length > 0 && (all.length === 0 ? (
        <StateBlock
          icon="folder"
          title={list === 'watchlist' ? 'Saved watchlist items unavailable' : 'Saved favourites unavailable'}
          action={reconnectActions}
        >
          {unavailableNote}
        </StateBlock>
      ) : (
        <div className="lib-toolbar">
          <div role="status">
            <h3 className="section-title">{unavailable.length} saved {unavailable.length === 1 ? 'item' : 'items'} unavailable</h3>
            <p className="faint">{unavailableNote}</p>
          </div>
          {reconnectActions}
        </div>
      ))}
      {all.length === 0 && unavailable.length > 0 ? null : items.length === 0 ? (
        <StateBlock
          icon={list === 'watchlist' ? 'bookmark' : 'heart'}
          title={all.length === 0 ? (list === 'watchlist' ? 'Your watchlist is empty' : 'No favourites yet') : `No ${kindLabel[kind].toLowerCase()} here`}
          action={all.length === 0 ? <Link to="/movies" className="btn btn-ghost">Browse films</Link> : <button type="button" className="btn btn-ghost" onClick={() => changeKind('all')}>Show everything</button>}
        >
          {list === 'watchlist' ? 'Use Watchlist on any film or series to save it for later.' : 'Use the heart on films, series and channels to keep them here.'}
        </StateBlock>
      ) : (
        <div className="stack">
          {channels.length > 0 && (
            <ChannelGrid
              items={channels}
              onRemove={selectMode ? undefined : remove}
              selectedRefs={visibleSelection}
              onToggleSelect={selectMode ? toggleSelect : undefined}
            />
          )}
          {others.length > 0 && (
            <ItemGrid
              bindSavedItemIdentity
              demoTitles={store.demoTitles}
              items={others}
              onRemove={remove}
              selectMode={selectMode}
              selectedRefs={visibleSelection}
              onToggleSelect={toggleSelect}
            />
          )}
        </div>
      )}
    </>
  )
}

function resolveManualCollectionItems(
  refs: string[],
  catalogue: ReturnType<typeof useLocalMedia>['catalogue'],
  loading: boolean,
  resolveCandidates: (eligibleRefs: string[]) => Resolved[],
) {
  const isLocal = (ref: string) => /^local-(?:movie|series|episode):/.test(ref)
  const localRefs = refs.filter(isLocal)
  const wanted = new Set(localRefs)
  const indexed = new Map<string, Pick<Resolved, 'title' | 'meta' | 'art' | 'href'>>()
  const add = (ref: string, title: string, meta: string, art: string | null | undefined, href: string) => {
    if (wanted.has(ref)) indexed.set(ref, { title, meta, art: art ?? '', href })
  }
  if (!loading && wanted.size > 0) {
    for (const film of catalogue.movies) {
      const ref = localMovieRef(film.id)
      add(ref, film.title, [film.resolution, 'Local Media'].filter(Boolean).join(' · '), film.artPath, '/movies/' + encodeURIComponent(ref))
    }
    for (const series of catalogue.series) {
      const ref = localSeriesRef(series.id)
      const href = '/series/' + encodeURIComponent(ref)
      add(ref, series.title, 'Local Media', series.artPath, href)
      for (const season of series.seasons) {
        for (const episode of season.episodes) {
          add(localEpisodeRef(episode.id), episode.title || 'Episode ' + episode.episodeNumber,
            series.title + ' · S' + episode.seasonNumber + ' E' + episode.episodeNumber,
            episode.artPath ?? series.artPath, href + '/episode/' + encodeURIComponent(episode.id))
        }
      }
    }
  }
  const items = resolveCandidates(refs.filter((ref) => !isLocal(ref) || indexed.has(ref))).map((item) => {
    const current = indexed.get(item.ref)
    return current ? { ...item, ...current } : item
  })
  const resolved = new Set(items.map((item) => item.ref))
  const checkingLocal = loading ? localRefs.length : 0
  const unavailableLocal = loading ? 0 : localRefs.filter((ref) => !resolved.has(ref)).length
  return {
    items, checkingLocal, unavailableLocal,
    unavailableSources: refs.filter((ref) => !isLocal(ref) && !resolved.has(ref)).length,
  }
}

function CollectionCards({ collections, onOpen, listRef }: { collections: Collection[]; onOpen: (id: string) => void; listRef?: Ref<HTMLUListElement> }) {
  const { isKidsMode } = useProfiles()
  const { findChannel } = useStore()
  return (
    <ul ref={listRef} className="collection-cards">
      {collections.map((c) => {
        const items = isKidsMode ? c.items.filter(ref => isRefKidSafe(ref, true, findChannel, findCatalogTitle)) : c.items
        return (
          <li key={c.id}>
            <button type="button" className="card collection-card" data-collection-card={c.id} data-preserve-route-focus onClick={() => onOpen(c.id)}>
              <CollectionCoverMontage items={items} />
              <strong>{c.name}</strong>
              <span className="faint">{items.length} {items.length === 1 ? 'title' : 'titles'}</span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

const SMART_COLLECTION_PAGE_SIZE = 60

function Collections() {
  const now = useNow()
  const store = useStore()
  const { isKidsMode, activeProfile } = useProfiles()
  const { catalogue: localCatalogue, loading: localCatalogueLoading } = useLocalMedia()
  const isSmartCollectionsEnabled = useFeatureFlag('smartCollections')
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const openId = params.get('c')
  const open = store.library.collections.find((c) => c.id === openId)
  const [dialog, setDialog] = useState<null | 'new' | 'rename' | 'delete'>(null)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [smartModalOpen, setSmartModalOpen] = useState(false)
  const [smartRev, setSmartRev] = useState(0)
  const [openSmartKey, setOpenSmartKey] = useState<{ profileId: string; id: string } | null>(null)
  const profileId = activeProfile?.id ?? 'default'
  const smartCollections = useMemo(
    () => isSmartCollectionsEnabled ? loadSmartCollections(profileId) : [],
    [isSmartCollectionsEnabled, profileId, smartRev],
  )
  // Keep identity, not a stale rules snapshot, when the editor changes storage.
  const openSmart = openSmartKey?.profileId === profileId
    ? smartCollections.find((collection) => collection.id === openSmartKey.id)
    : undefined
  const [smartPage, setSmartPage] = useState(0)
  const smartPageStatus = useRef<HTMLParagraphElement>(null)
  const smartDetailHeading = useRef<HTMLHeadingElement>(null)
  const smartCards = useRef<HTMLUListElement>(null)
  const smartListAction = useRef<HTMLButtonElement>(null)
  const smartCardOrigin = useRef<{ profileId: string; id: string; scrollY: number } | null>(null)
  const returningToSmartCards = useRef(false)

  useLayoutEffect(() => {
    const origin = smartCardOrigin.current
    if (!origin || origin.profileId !== profileId) {
      smartCardOrigin.current = null
      returningToSmartCards.current = false
      return
    }
    if (openSmart?.id === origin.id) {
      // The in-place detail can be much longer than the list. Open at its
      // header, not at the scroll offset of the card that launched it.
      window.scrollTo({ top: 0, behavior: 'instant' })
      smartDetailHeading.current?.focus({ preventScroll: true })
    } else if (!openSmart && returningToSmartCards.current) {
      returningToSmartCards.current = false
      smartCardOrigin.current = null
      const card = Array.from(smartCards.current?.querySelectorAll<HTMLButtonElement>('[data-smart-collection-card]') ?? [])
        .find(candidate => candidate.dataset.smartCollectionCard === origin.id)
      window.scrollTo({ top: origin.scrollY, behavior: 'instant' })
      const target = card ?? smartListAction.current
      const bounds = target?.getBoundingClientRect()
      target?.focus({ preventScroll: true })
      if (bounds && (bounds.bottom <= 0 || bounds.top >= window.innerHeight)) {
        target?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
      }
    }
  }, [openSmart?.id, profileId])

  const openSmartCard = (id: string) => {
    smartCardOrigin.current = { profileId, id, scrollY: window.scrollY }
    selectSmart(id)
  }
  const returnToSmartCards = () => {
    returningToSmartCards.current = true
    setOpenSmartKey(null)
  }
  const selectSmart = (id: string) => {
    setSmartPage(0)
    setOpenSmartKey({ profileId, id })
  }
  const closeSmartEditor = () => {
    setSmartPage(0)
    setSmartModalOpen(false)
    setSmartRev((n) => n + 1)
    const latest = loadSmartCollections(profileId)
    setOpenSmartKey((current) => current?.profileId === profileId && latest.some((collection) => collection.id === current.id)
      ? current : null)
  }
  const unifiedCatalog = buildUnifiedMediaCatalog(
    store.demoTitles ? movies : [],
    store.demoTitles ? series : [],
    store.xtreamCatalogue,
    [...(localCatalogue?.movies || []), ...(localCatalogue?.series || [])],
    store.channels,
    store.library.watched,
    store.library.progress,
  )

  const pendingCollectionFocus = useRef<{ heading: true } | { cardId: string; scrollY?: number } | null>(null)
  const manualCardOrigin = useRef<{ profileId: string; id: string; scrollY: number } | null>(null)
  const collectionHeading = useRef<HTMLHeadingElement>(null)
  const collectionCards = useRef<HTMLUListElement>(null)
  useLayoutEffect(() => {
    if (manualCardOrigin.current?.profileId !== profileId) manualCardOrigin.current = null
    const target = pendingCollectionFocus.current
    if (!target) return
    pendingCollectionFocus.current = null
    if ('heading' in target) {
      window.scrollTo({ top: 0, behavior: 'instant' })
      collectionHeading.current?.focus({ preventScroll: true })
    } else {
      const opener = Array.from(collectionCards.current?.querySelectorAll<HTMLButtonElement>('[data-collection-card]') ?? [])
        .find((card) => card.dataset.collectionCard === target.cardId)
      if (target.scrollY === undefined) {
        opener?.focus()
        return
      }
      window.scrollTo({ top: target.scrollY, behavior: 'instant' })
      opener?.focus({ preventScroll: true })
      const bounds = opener?.getBoundingClientRect()
      if (bounds && (bounds.bottom <= 0 || bounds.top >= window.innerHeight)) {
        opener?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
      }
    }
  }, [openId, profileId])
  const setOpen = (id: string | null, returnFocus = false) => {
    if (id) pendingCollectionFocus.current = { heading: true }
    else if (returnFocus && openId) {
      const origin = manualCardOrigin.current
      pendingCollectionFocus.current = { cardId: openId, scrollY: origin?.id === openId && origin.profileId === profileId ? origin.scrollY : undefined }
      manualCardOrigin.current = null
    } else if (!id) manualCardOrigin.current = null
    setParams(id ? { tab: 'collections', c: id } : { tab: 'collections' })
  }
  const openManualCard = (id: string) => {
    manualCardOrigin.current = { profileId, id, scrollY: window.scrollY }
    setOpen(id)
  }
  const startDialog = (d: 'new' | 'rename' | 'delete') => { setName(d === 'rename' && open ? open.name : ''); setError(''); setDialog(d) }
  const submitName = () => {
    const n = name.trim()
    if (!n) return setError('Give the collection a name.')
    if (store.library.collections.some((c) => c.name.toLowerCase() === n.toLowerCase() && c.id !== open?.id)) return setError('You already have a collection with that name.')
    if (dialog === 'new') {
      const result = store.createCollection(n)
      if (!result.ok) {
        if (result.reason === 'storage') setError('Could not save this collection. Check storage and try again.')
        return
      }
      setOpen(result.id)
      toast(`Created “${n}”`)
    }
    if (dialog === 'rename') {
      if (!open) return setError('This collection is no longer available.')
      const result = store.renameCollection(open.id, n)
      if (!result.ok) {
        return setError(result.reason === 'duplicate' ? 'You already have a collection with that name.'
          : result.reason === 'missing' ? 'This collection is no longer available.'
            : 'Could not rename this collection. Check storage and try again.')
      }
      toast('Collection renamed')
    }
    setDialog(null)
  }

  const nameDialog = (
    <Dialog
      open={dialog === 'new' || dialog === 'rename'}
      onClose={() => setDialog(null)}
      title={dialog === 'new' ? 'New collection' : 'Rename collection'}
      footer={<>
        <button type="button" className="btn btn-secondary" onClick={() => setDialog(null)}>Cancel</button>
        <button type="submit" form="collection-name" className="btn btn-primary">{dialog === 'new' ? 'Create' : 'Save'}</button>
      </>}
    >
      <form id="collection-name" onSubmit={(e) => { e.preventDefault(); submitName() }}>
        <label className="field">
          <span>Name</span>
          <input className="input" autoFocus value={name} maxLength={40} onChange={(e) => { setName(e.target.value); setError('') }} placeholder="Collection name" aria-invalid={error ? true : undefined} />
        </label>
        {error && <p className="field-error" role="alert" style={{ marginTop: 8 }}>{error}</p>}
      </form>
    </Dialog>
  )

  if (open) {
    const findMovie = (sId: string, id: string) => store.xtreamCatalogue.movies.find((m) => m.sourceId === sId && m.id === id)
    const findSeries = (sId: string, id: string) => store.xtreamCatalogue.series.find((s) => s.sourceId === sId && s.id === id)
    const targetItems = isKidsMode
      ? open.items.filter((r) => isRefKidSafe(r, isKidsMode, store.findChannel, findCatalogTitle))
      : open.items
    const { items, checkingLocal, unavailableLocal, unavailableSources } = resolveManualCollectionItems(
      targetItems, localCatalogue, localCatalogueLoading,
      (refs) => resolveAll(refs, now, store.findChannel, store.programmeAt, store.demoTitles, findMovie, findSeries),
    )
    const unavailable = unavailableLocal + unavailableSources
    const reconnect = (
      <div className="title-actions">
        {unavailableSources > 0 && <Link to="/sources" className="btn btn-ghost">Manage sources</Link>}
        {unavailableLocal > 0 && <Link to="/sources?section=local-folders" className="btn btn-ghost">Manage local folders</Link>}
      </div>
    )
    return (
      <>
        <div className="collection-head">
          <button type="button" className="text-link" onClick={() => setOpen(null, true)}><Icon name="back" size={16} />All collections</button>
          <h2 ref={collectionHeading} tabIndex={-1} data-preserve-route-focus className="title-l">{open.name}</h2>
          <p className="faint">
            {items.length} {items.length === 1 ? 'title' : 'titles'}{unavailable > 0 ? ` available · ${unavailable} unavailable` : ''}
            {' · '}created {relative(open.createdAt, now)}
          </p>
          {checkingLocal > 0 && <p role="status">Checking {checkingLocal} saved local {checkingLocal === 1 ? 'title' : 'titles'}…</p>}
          {items.length > 0 && unavailableLocal > 0 && <Link to="/sources?section=local-folders" className="btn btn-ghost btn-small">Manage local folders</Link>}
          <div className="title-actions">
            <button type="button" className="btn btn-ghost btn-small" onClick={() => startDialog('rename')}><Icon name="edit" size={16} />Rename</button>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              aria-describedby="collection-export-help"
              disabled={checkingLocal > 0}
              onClick={() => {
                const { filename, body } = buildCollectionExport(open.name, items, targetItems.length)
                const url = URL.createObjectURL(new Blob([body], { type: 'application/json;charset=utf-8' }))
                const a = document.createElement('a')
                a.href = url
                a.download = filename
                a.click()
                window.setTimeout(() => URL.revokeObjectURL(url), 1000)
                toast('Collection list download started')
              }}
            >
              <Icon name="download" size={16} />Export collection
            </button>
            <button type="button" className="btn btn-ghost btn-small" onClick={() => startDialog('delete')}><Icon name="trash" size={16} />Delete</button>
          </div>
          <p id="collection-export-help" className="faint">
            Exports title names and types in a JSON list, not a playable playlist.
          </p>
        </div>
        {items.length === 0 ? (
          unavailable > 0 ? (
            <StateBlock icon="folder" title="Saved titles are unavailable" action={reconnect}>
              {unavailable} saved {unavailable === 1 ? 'title is' : 'titles are'} unavailable. They are still in this collection. {unavailableLocal > 0 ? 'Check the relevant local folders or sources.' : 'Check that their sources are connected.'}
            </StateBlock>
          ) : checkingLocal > 0 ? null : (
            <StateBlock icon="folder"
              title={isKidsMode ? 'No titles available for this profile' : 'This collection is empty'}
              action={<Link to="/movies" className="btn btn-ghost">Browse films</Link>}>
              {isKidsMode ? 'Browse films and series available for this profile to find titles to add.' : 'Open any film or series and use the folder button to add it here.'}
            </StateBlock>
          )
        ) : (
          <ItemGrid
            items={items}
            onRemove={(r) => {
              const result = store.removeCollectionItem(open.id, r.ref)
              if (result.status !== 'saved') {
                if (result.status === 'storage') toast('Could not remove this title from the collection. Check storage and try again.')
                return
              }
              const undo = () => {
                const restored = result.undo()
                if (restored === 'storage') {
                  toast('Could not restore this title to the collection. Check storage and try again.', { label: 'Retry Undo', run: undo })
                } else {
                  toast(restored === 'saved'
                    ? `Restored ${r.title} to ${open.name}`
                    : 'This collection removal can no longer be undone.')
                }
              }
              toast(`Removed ${r.title} from ${open.name}`, { label: 'Undo', run: undo })
            }}
            onReorder={(fromIdx, toIdx) => {
              const fromRef = items[fromIdx]?.ref
              const toRef = items[toIdx]?.ref
              if (!fromRef || !toRef || fromRef === toRef) return false
              const result = store.moveCollectionItem(open.id, fromRef, toRef)
              if (result === 'storage') toast('Could not save the collection order. Check storage and try again.')
              if (result === 'saved') toast('Updated collection order')
              return result === 'saved'
            }}
          />
        )}
        {nameDialog}
        <Dialog
          open={dialog === 'delete'}
          onClose={() => setDialog(null)}
          title="Delete this collection?"
          footer={<>
            <button type="button" className="btn btn-secondary" onClick={() => setDialog(null)}>Keep it</button>
            <button type="button" className="btn btn-danger" onClick={() => {
              const result = store.deleteCollection(open.id)
              if (!result.ok) {
                setError(result.reason === 'storage'
                  ? 'Could not delete this collection. Your collection and other lists are unchanged. Check storage and try again.'
                  : 'This collection is no longer available.')
                return
              }
              setDialog(null)
              setOpen(null)
              toast(`Deleted “${open.name}”`)
            }}>Delete collection</button>
          </>}
        >
          <p className="muted">“{open.name}” and its saved list will be removed. This does not delete any media or change any other lists.</p>
          {error && <p className="field-error" role="alert">{error}</p>}
        </Dialog>
      </>
    )
  }

  if (openSmart) {
    const matched = evaluateSmartCollection(openSmart, unifiedCatalog)
    const pageCount = Math.ceil(matched.length / SMART_COLLECTION_PAGE_SIZE)
    const visiblePage = Math.min(smartPage, Math.max(0, pageCount - 1))
    const pageStart = visiblePage * SMART_COLLECTION_PAGE_SIZE
    const pageEnd = Math.min(pageStart + SMART_COLLECTION_PAGE_SIZE, matched.length)
    const showPage = (page: number) => {
      if (page < 0 || page >= pageCount) return
      setSmartPage(page)
      window.requestAnimationFrame(() => smartPageStatus.current?.focus())
    }
    return (
      <>
        <div className="collection-head">
          <button type="button" className="text-link" onClick={returnToSmartCards}><Icon name="back" size={16} />All collections</button>
          <h2 ref={smartDetailHeading} tabIndex={-1} data-preserve-route-focus className="title-l">{openSmart.name}</h2>
          <p className="faint tnum">{matched.length} matching {matched.length === 1 ? 'item' : 'items'} · {openSmart.rules.length} {openSmart.rules.length === 1 ? 'rule' : 'rules'} ({openSmart.matchMode.toUpperCase()})</p>
          <div className="title-actions">
            <button type="button" className="btn btn-secondary btn-small" onClick={() => setSmartModalOpen(true)}>
              <Icon name="sparkles" size={16} />Edit Smart Collections
            </button>
          </div>
        </div>
        {matched.length === 0 ? (
          <StateBlock icon="sparkles" title="No items match these rules" action={<button type="button" className="btn btn-secondary" onClick={() => setSmartModalOpen(true)}>Adjust rules</button>}>
            Add more sources or broaden this smart collection's rules.
          </StateBlock>
        ) : (
          <>
            {pageCount > 1 && (
              <nav className="lib-toolbar" aria-label="Smart collection pages">
                <p ref={smartPageStatus} role="status" tabIndex={-1} className="faint tnum">
                  Showing {pageStart + 1}–{pageEnd} of {matched.length} results
                </p>
                <div className="lib-filters">
                  <button type="button" className="btn btn-secondary btn-small" disabled={visiblePage === 0} onClick={() => showPage(visiblePage - 1)}>Previous page</button>
                  <button type="button" className="btn btn-secondary btn-small" disabled={visiblePage === pageCount - 1} onClick={() => showPage(visiblePage + 1)}>Next page</button>
                </div>
              </nav>
            )}
            <div className="grid-posters">
              {matched.slice(pageStart, pageEnd).map((item) => (
                <Link key={item.ref} to={getSmartItemRoute(item)} className="card">
                  <div className="card-media" style={{ aspectRatio: '2 / 3', display: 'grid', placeItems: 'center', background: 'var(--surface-2)' }}>
                    {item.posterUrl ? (
                      <Art src={item.posterUrl} alt={item.title} contentId={item.ref} fitMode="poster" fallbackIcon={item.mediaType === 'channel' ? 'live' : item.mediaType === 'series' ? 'series' : 'film'} />
                    ) : (
                      <Icon name={item.mediaType === 'channel' ? 'live' : item.mediaType === 'series' ? 'series' : 'film'} size={28} />
                    )}
                  </div>
                  <div className="card-caption">
                    <strong>{item.title}</strong>
                    <span>{[item.mediaType, item.year, item.genres[0]].filter(Boolean).join(' · ')}</span>
                  </div>
                </Link>
              ))}
            </div>
          </>
        )}
        <SmartCollectionModal
          open={smartModalOpen}
          onClose={closeSmartEditor}
          allMediaItems={unifiedCatalog}
          onSelectCollection={(col) => selectSmart(col.id)}
        />
      </>
    )
  }

  return (
    <>
      <div className="lib-toolbar">
        <p className="faint">{store.library.collections.length} collections{isSmartCollectionsEnabled ? ` · ${smartCollections.length} smart` : ''}</p>
        <div className="lib-collection-actions">
          {isSmartCollectionsEnabled && (
            <button type="button" ref={smartListAction} data-preserve-route-focus className="btn btn-secondary btn-small" onClick={() => setSmartModalOpen(true)}>
              <Icon name="sparkles" size={16} />Smart Collections
            </button>
          )}
          <button type="button" className="btn btn-ghost btn-small" onClick={() => startDialog('new')}><Icon name="plus" size={16} />New collection</button>
        </div>
      </div>
      {isSmartCollectionsEnabled && smartCollections.length > 0 && (
        <section style={{ marginBottom: 24 }}>
          <div className="section-head">
            <h2 className="section-title"><Icon name="sparkles" size={18} />Dynamic Smart Collections</h2>
          </div>
          <ul ref={smartCards} className="collection-cards">
            {smartCollections.map((sc) => {
              const count = evaluateSmartCollection(sc, unifiedCatalog).length
              return (
                <li key={sc.id}>
                  <button type="button" className="card collection-card" data-smart-collection-card={sc.id} data-preserve-route-focus onClick={() => openSmartCard(sc.id)}>
                    <div style={{ display: 'grid', placeItems: 'center', aspectRatio: '16 / 9', background: 'var(--surface-2)', borderRadius: 'var(--r-s)', marginBottom: 8 }}>
                      <Icon name={resolveIconName(sc.icon, 'sparkles')} size={28} />
                    </div>
                    <strong>{sc.name}</strong>
                    <span className="faint tnum">{count} matching · {sc.rules.length} {sc.rules.length === 1 ? 'rule' : 'rules'}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}
      {store.library.collections.length === 0 ? (
        <StateBlock icon="folder" title="No collections yet" action={<button type="button" className="btn btn-primary" onClick={() => startDialog('new')}>Create a collection</button>}>
          Group titles your own way, such as “Rainy Sunday” or “Watch with Dad”.
        </StateBlock>
      ) : (
        <CollectionCards collections={store.library.collections} onOpen={openManualCard} listRef={collectionCards} />
      )}
      {nameDialog}
      <SmartCollectionModal
        open={smartModalOpen}
        onClose={closeSmartEditor}
        allMediaItems={unifiedCatalog}
        onSelectCollection={(col) => selectSmart(col.id)}
      />
    </>
  )
}

function LibraryOwnedThumbnail({r, renderHistory}: {
  r: Resolved
  renderHistory?: (thumbnail: ReactNode, sample?: { owner: string; role?: string; label?: string }) => ReactNode
}) {
  const type: ArtworkType = r.kind === 'series' ? 'series-poster' : r.kind === 'episode' ? 'episode-still' : r.kind === 'movie' ? 'movie-poster' : 'epg-programme-artwork'
  const video = r.kind === 'movie' || r.kind === 'series' || r.kind === 'episode'
  const year = (r.kind === 'movie' || r.kind === 'series') && 'year' in r.item ? r.item.year : undefined
  const seasonNumber = r.kind === 'episode' ? ('season' in r.item ? r.item.season : r.item.seasonNumber) : undefined
  const episodeNumber = r.kind === 'episode' ? r.item.number : undefined
  const paired=isPairedArtworkContentId(r.ref)
  const localOwner = r.ref.match(/^local-(?:movie|series|episode):(.+)$/)?.[1]
  const { catalogueRevision, catalogueStatus } = useLocalMedia()
  const localCatalogueKey = catalogueStatus === 'ready' ? catalogueRevision : catalogueStatus
  const exactLocalStill = r.kind === 'episode' && 'still' in r.item ? r.item.still : undefined
  const art = useArtwork({
    contentId: paired ? undefined : r.ref, title: paired ? '' : r.title, type,
    localMediaId: localOwner, localCatalogueKey: localOwner ? localCatalogueKey : undefined, localArt: localOwner ? (r.kind === 'episode' ? exactLocalStill : r.art) : undefined,
    providerArt: paired || localOwner ? undefined : r.art, year, seasonNumber, episodeNumber, autoEnrich: false,
  })
  const { demoTitles } = useStore()
  const sampleArtwork = useSampleEpisodeArtwork(demoTitles && r.kind === 'episode' ? r.ref : undefined, art.src, art.candidateSrcs)
  const present = (thumbnail: ReactNode) => renderHistory ? renderHistory(thumbnail) : thumbnail
  if (r.kind === 'channel') return present(<ChannelMark channel={r.item} size={48} />)
  const expectedProviderOwner = xtreamArtworkRefContentId(r.ref)
  if (video && (paired || expectedProviderOwner || ('artworkKey' in r && r.artworkKey))) return present(<XtreamArt artworkKey={ownedXtreamArtworkKeyForRef(r.ref,'artworkKey' in r?r.artworkKey:undefined,'poster')} contentId={paired?r.ref:expectedProviderOwner} allowMetadataFallback={Boolean(expectedProviderOwner)} artType={type} alt={r.title} className="history-thumb" fallbackIcon={r.kind==='movie'?'film':'series'} />)
  if (sampleArtwork.fallback) {
    const thumbnail = <Art key={sampleArtwork.key} src={sampleArtwork.src} candidateSrcs={sampleArtwork.candidates} contentId={r.ref} artworkType="episode-still" requireLandscapeStill stillFallbackSources={[sampleArtwork.fallback]}
      alt="" focus={r.focus} className="history-thumb" fitMode="backdrop" fallbackIcon="series" onArtworkState={sampleArtwork.onArtworkState} />
    // History owns a narrow thumbnail and a separate readable text column.
    // Keep the provenance with the title, not squeezed into the image column.
    if (renderHistory) return renderHistory(thumbnail, { owner: r.ref, role: sampleArtwork.role, label: sampleArtwork.label })
    return <div className="sample-episode-thumb" data-sample-episode-art-owner={r.ref} data-sample-episode-art-role={sampleArtwork.role}>
      {thumbnail}
      {sampleArtwork.label && <span className="sample-episode-art-label">{sampleArtwork.label}</span>}
    </div>
  }
  return present(<Art src={video ? art.src ?? '' : r.art} candidateSrcs={video?art.candidateSrcs:undefined} contentId={r.ref} artworkType={toCustomArtworkType(type)} requireLandscapeStill={r.kind==='episode'} alt={r.title} focus={r.focus} className="history-thumb" fitMode={r.kind==='episode'?'backdrop':'poster'} />)
}

function History() {
  const now = useNow()
  const store = useStore()
  const { isKidsMode, getProfileOwnershipSnapshot } = useProfiles()
  const toast = useToast()
  const [confirm, setConfirm] = useState(false)
  const [clearError, setClearError] = useState(false)
  const historyToolbar = useRef<HTMLDivElement>(null)
  const noticeFocus = () => {
    const toolbar = historyToolbar.current
    return toolbar?.querySelector<HTMLButtonElement>('button:not([disabled])') ?? toolbar
  }
  const findMovie = (sId: string, id: string) => store.xtreamCatalogue.movies.find((m) => m.sourceId === sId && m.id === id)
  const findSeries = (sId: string, id: string) => store.xtreamCatalogue.series.find((s) => s.sourceId === sId && s.id === id)
  const findEpisode = (sourceId: string, seriesId: string, episodeId: string) =>
    store.xtreamSources.some((source) => source.id === sourceId && source.enabled !== false)
      ? store.findXtreamEpisode(sourceId, seriesId, episodeId) : undefined
  const visibleToProfile = (ref: string) => !isKidsMode || isRefKidSafe(ref, isKidsMode, store.findChannel, findCatalogTitle)
  const rawHistory = isKidsMode ? store.library.history.filter((entry) => visibleToProfile(entry.ref)) : store.library.history
  // A title can be temporarily unavailable, and resume positions are saved even when history is paused.
  const hasResumePoints = store.hasLocalResumePoints(visibleToProfile)
  const canClear = rawHistory.length > 0 || hasResumePoints
  const entries = rawHistory.map((h) => ({ h, r: resolve(h.ref, now, store.findChannel, store.programmeAt, store.demoTitles, findMovie, findSeries, findEpisode) })).filter((x): x is { h: typeof x.h; r: Resolved } => !!x.r)
  const byDay = new Map<string, typeof entries>()
  for (const e of entries) {
    const k = dayLabel(e.h.at, now)
    byDay.set(k, [...(byDay.get(k) ?? []), e])
  }

  return (
    <>
      <div className="lib-toolbar" ref={historyToolbar} tabIndex={-1}>
        <p className="faint">{store.prefs.keepHistory ? 'Viewing history is saved on this device.' : 'Viewing history is paused in Settings.'}</p>
        <button type="button" className="btn btn-ghost btn-small" onClick={() => { setClearError(false); setConfirm(true) }} disabled={!canClear}><Icon name="trash" size={16} />Clear history</button>
      </div>
      {entries.length === 0 ? (
        <StateBlock icon="history" title={rawHistory.length > 0 ? 'No available viewing history' : 'Nothing watched yet'} action={<Link to="/live" className="btn btn-ghost">Open Live TV</Link>}>
          {rawHistory.length > 0
            ? 'Some saved titles are not available right now. You can still clear their viewing history.'
            : hasResumePoints
              ? 'This list is empty, but playback resume points are still saved on this device. You can clear them here.'
              : 'Channels you tune to and titles you open in the player appear here, newest first.'}
        </StateBlock>
      ) : (
        [...byDay.entries()].map(([day, list]) => (
          <section key={day} className="history-day">
            <h2 className="label">{day}</h2>
            <ul>
              {list.map(({ h, r }) => (
                <li key={h.ref} className="history-row">
                  <LibraryOwnedThumbnail r={r} renderHistory={(thumbnail, sample) => (
                    <Link to={store.demoTitles ? r.href : r.kind === 'channel' ? r.play : r.kind === 'episode' ? r.play : r.href} className="history-link"
                      data-sample-episode-art-owner={sample?.owner} data-sample-episode-art-role={sample?.role}>
                      <div className="history-media">{thumbnail}</div>
                      <span className="history-copy">
                        <strong className="history-title">{r.title}</strong>
                        <span className="history-meta">{r.meta}</span>
                        {sample?.label && <span className="sample-episode-art-label">{sample.label}</span>}
                      </span>
                      <span className="faint history-when">{relative(h.at, now)}</span>
                    </Link>
                  )} />
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Remove ${r.title} from history`}
                    onClick={() => {
                      // Exact profile/sample domain and original history occurrence.
                      // A later confirmed receipt supersedes only this visual
                      // notice; its earlier failure remains in center history.
                      const owner = getProfileOwnershipSnapshot()
                      const transientKey = owner?.profileId === store.activeProfile.id
                        ? JSON.stringify(['history-removal', owner.profileId, owner.epoch, store.demoTitles, h.ref, h.at])
                        : undefined
                      const dismissFocus = () => {
                        const current = getProfileOwnershipSnapshot()
                        return owner && current?.profileId === owner.profileId && current.epoch === owner.epoch ? noticeFocus() : null
                      }
                      const passive = { transientKey, dismissible: true, dismissFocus }
                      const result = store.removeHistoryWithUndo(h.ref)
                      if (result.status !== 'saved') {
                        if (result.status === 'storage') toast('Could not remove this viewing history item. Check storage and try again.', passive)
                        return
                      }
                      toast(`Removed ${r.title} from history`, {
                        transientKey,
                        action: {
                          label: 'Undo',
                          run: () => {
                            const restored = result.undo()
                            toast(restored === 'saved' ? `Restored ${r.title} to history` : restored === 'storage'
                              ? 'Could not restore this viewing history item.'
                              : 'This history removal can no longer be undone.', restored === 'saved' ? passive : { dismissible: true, dismissFocus })
                          },
                        },
                      })
                    }}
                  >
                    <Icon name="close" size={16} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Clear viewing history?"
        footer={<>
          <button type="button" className="btn btn-secondary" onClick={() => setConfirm(false)}>Cancel</button>
          <button type="button" className="btn btn-danger" onClick={() => {
            if (!store.clearHistory()) { setClearError(true); return }
            setConfirm(false)
            toast('Viewing history cleared')
          }}>Clear history</button>
        </>}
      >
        <p className="muted">This removes recently watched items and resume points saved on this device for the current profile. Favourites, watchlist, collections and records on a paired server are kept.</p>
        {clearError && <p className="field-error" role="alert">Could not clear viewing history. Your history and resume points are unchanged. Check storage and try again.</p>}
      </Dialog>
    </>
  )
}

function RatingsTab() {
  const store = useStore()
  const now = useNow()
  const toast = useToast()
  const [filter, setFilter] = useState<'all' | 'like' | 'strong-like' | 'dislike'>('all')

  const findMovie = (sId: string, id: string) => store.xtreamCatalogue.movies.find((m) => m.sourceId === sId && m.id === id)
  const findSeries = (sId: string, id: string) => store.xtreamCatalogue.series.find((s) => s.sourceId === sId && s.id === id)

  const ratingsMap = store.userPreferences?.preferences.ratings ?? {}
  const dislikeFeedback = store.userPreferences?.preferences.dislikeFeedback ?? {}

  const entries: Array<{ ref: string; val: RatingValue; reason?: DislikeReason; r: Resolved }> = []
  for (const [ref, val] of Object.entries(ratingsMap)) {
    const r = resolve(ref, now, store.findChannel, store.programmeAt, store.demoTitles, findMovie, findSeries)
    if (r) {
      entries.push({
        ref,
        val: val as RatingValue,
        reason: val === 'dislike' ? dislikeFeedback[ref]?.reason : undefined,
        r,
      })
    }
  }

  const filtered = filter === 'all' ? entries : entries.filter((e) => e.val === filter)

  return (
    <div className="lib-ratings-tab">
      <div className="lib-toolbar">
        <div className="lib-filters">
          {(['all', 'strong-like', 'like', 'dislike'] as const).map((k) => (
            <button
              key={k}
              type="button"
              className={`chip ${filter === k ? 'is-active' : ''}`}
              aria-pressed={filter === k}
              onClick={() => setFilter(k)}
            >
              {k === 'all' ? 'All ratings' : k === 'strong-like' ? 'Loved' : k === 'like' ? 'Liked' : 'Disliked'}
              <span className="chip-count">
                {k === 'all' ? entries.length : entries.filter((e) => e.val === k).length}
              </span>
            </button>
          ))}
        </div>
        <SaveIndicator status={store.userPreferences?.saveState ?? 'idle'} />
      </div>

      {filtered.length === 0 ? (
        <StateBlock
          icon="sparkles"
          title="No ratings in this category"
          action={<Link to="/" className="btn btn-ghost">Discover titles on Home</Link>}
        >
          Rate movies, series, or channels using the thumbs up or love buttons to tune your local recommendation rails.
        </StateBlock>
      ) : (
        <ul className="lib-ratings-list">
          {filtered.map(({ ref, val, reason, r }) => (
            <li key={ref} className="lib-rating-row">
              <Link to={r.kind === 'channel' ? r.play : r.href} className="lib-rating-link">
                {<LibraryOwnedThumbnail r={r} />}
                <div className="lib-rating-info">
                  <strong>{r.title}</strong>
                  <span className="faint">{r.meta}</span>
                  {reason && <span className="lib-dislike-reason">Reason: {reason.replace(/-/g, ' ')}</span>}
                </div>
              </Link>
              <div className="lib-rating-actions">
                <Badge
                  tone={val === 'strong-like' ? 'accent' : val === 'like' ? 'emerald' : 'crimson'}
                  icon={val === 'strong-like' ? 'sparkles' : val === 'like' ? 'thumbsUp' : 'thumbsDown'}
                >
                  {val === 'strong-like' ? 'Loved' : val === 'like' ? 'Liked' : 'Disliked'}
                </Badge>
                <RatingControls itemRef={ref} title={r.title} compact />
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Clear rating for ${r.title}`}
                  title="Clear rating"
                  onClick={() => {
                    toast(store.userPreferences?.setRating(ref, null) ? `Cleared rating for ${r.title}` : 'Rating change could not be confirmed.')
                  }}
                >
                  <Icon name="trash" size={16} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function HiddenTab() {
  const store = useStore()
  const now = useNow()
  const toast = useToast()

  const findMovie = (sId: string, id: string) => store.xtreamCatalogue.movies.find((m) => m.sourceId === sId && m.id === id)
  const findSeries = (sId: string, id: string) => store.xtreamCatalogue.series.find((s) => s.sourceId === sId && s.id === id)

  const hidden = store.userPreferences?.preferences.hiddenItems ?? []
  const resolved = hidden.map((ref) => {
    const r = resolve(ref, now, store.findChannel, store.programmeAt, store.demoTitles, findMovie, findSeries)
    return { ref, r }
  })

  return (
    <div className="lib-hidden-tab">
      <div className="lib-toolbar">
        <p className="faint">
          {hidden.length} {hidden.length === 1 ? 'item hidden' : 'items hidden'} from discovery rails and guides.
        </p>
        {hidden.length > 0 && (
          <button
            type="button"
            className="btn btn-ghost btn-small"
            onClick={() => {
              const restored = hidden.filter((ref) => store.userPreferences?.unhideItem(ref)).length
              toast(restored === hidden.length ? 'Restored all hidden items' : `Restored ${restored} of ${hidden.length} hidden items. Remaining changes could not be confirmed.`)
            }}
          >
            Unhide all
          </button>
        )}
      </div>

      {hidden.length === 0 ? (
        <StateBlock icon="eye" title="No hidden items">
          Titles or channels you hide from your recommendations or guides will appear here, where you can restore them at any time.
        </StateBlock>
      ) : (
        <ul className="lib-ratings-list">
          {resolved.map(({ ref, r }) => (
            <li key={ref} className="lib-rating-row">
              <div className="lib-rating-link">
                {r && <LibraryOwnedThumbnail r={r} />}
                <div className="lib-rating-info">
                  <strong>{r?.title ?? ref}</strong>
                  <span className="faint">{r?.meta ?? 'Hidden element'}</span>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={() => {
                  toast(store.userPreferences?.unhideItem(ref) ? `Unhid ${r?.title ?? 'item'}` : 'Visibility change could not be confirmed.')
                }}
              >
                <Icon name="eye" size={14} />
                Unhide
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
