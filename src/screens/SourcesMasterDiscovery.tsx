import { useLayoutEffect, useMemo, useState } from 'react'
import { Icon } from '../components/Icon'
import { ResourceCard } from '../components/ResourceCard'
import { ResourceDetailModal } from '../components/ResourceDetailModal'
import { StateBlock } from '../components/ui'
import { useToast } from '../components/Toast'
import { useStore } from '../state/store'
import { MEDIA_TAXONOMY } from '../data/mediaTaxonomy'
import { isExternalPodcastReference } from '../data/provenance'
import { isEducationLesson } from '../lib/educationLessons'
import type { MediaResource } from '../data/personalLibrary'
import { fetchGuide, fetchPlaylist, removeGuide } from '../lib/native'
import { addressLabel, readForPreview } from '../state/playlists'
import { readGuideForPreview } from '../state/guides'
import { useSourceImportLease } from '../state/useSourceImportLease'

const PAGE_SIZE = 24

const REGIONS = [
  'all',
  'Europe',
  'North America',
  'South America',
  'Africa',
  'Middle East',
  'South Asia',
  'East Asia',
  'Southeast Asia',
  'Oceania',
  'Global',
]

const FORMATS = [
  { value: 'all', label: 'All Formats' },
  { value: 'm3u', label: 'M3U Playlists' },
  { value: 'stream', label: 'Live Streams' },
  { value: 'xmltv', label: 'XMLTV Guides' },
  { value: 'audio', label: 'Radio Streams' },
  { value: 'rss', label: 'Podcasts & RSS' },
  { value: 'api', label: 'Metadata APIs' },
  { value: 'archive', label: 'Digital Archives' },
]

export function SourcesMasterDiscovery({
  categorySelection,
  podcastSourceSelection,
}: {
  categorySelection?: { value: string; onChange: (category: string) => void }
  podcastSourceSelection?: { id: string | null; onDismiss: () => void }
} = {}) {
  const store = useStore()
  const toast = useToast()

  const [localCategory, setLocalCategory] = useState<string>('all')
  const selectedCategory = categorySelection?.value ?? localCategory
  const setSelectedCategory = categorySelection?.onChange ?? setLocalCategory
  const [selectedRegion, setSelectedRegion] = useState<string>('all')
  const [selectedCountry, setSelectedCountry] = useState<string>('all')
  const [selectedLanguage, setSelectedLanguage] = useState<string>('all')
  const [selectedFormat, setSelectedFormat] = useState<string>('all')
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [query, setQuery] = useState('')
  const [shown, setShown] = useState<number>(PAGE_SIZE)
  const [detailResourceId, setDetailResourceId] = useState<string | null>(null)
  const [importingId, setImportingId] = useState<string | null>(null)
  const beginSourceImport = useSourceImportLease(store.sourceEditOwner, store.canWriteSourceOwner, !store.isKidsMode)
  useLayoutEffect(() => {
    setImportingId(null)
  }, [store.sourceEditOwner, store.isKidsMode])

  const allResources = useMemo(() => store.mediaLibrary.allResources.filter((resource) => !isEducationLesson(resource)), [store.mediaLibrary.allResources])

  // Extract unique countries and languages for dropdowns
  const availableCountries = useMemo(() => {
    const set = new Set<string>()
    for (const r of allResources) {
      if (r.country && r.country !== 'International' && r.country !== 'Global') {
        set.add(r.country)
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b))
  }, [allResources])

  const availableLanguages = useMemo(() => {
    const set = new Set<string>()
    for (const r of allResources) {
      if (r.language && r.language !== 'Multilingual') {
        set.add(r.language)
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b))
  }, [allResources])

  const isPlaylistImported = (url: string) => store.playlists.some((p) => p.url === url)
  const isGuideImported = (url: string) => store.guides.some((g) => g.url === url)

  const filtered = useMemo(() => {
    let list = [...allResources]

    if (selectedCategory !== 'all') {
      list = list.filter((r) => r.category === selectedCategory)
    }

    if (selectedRegion !== 'all') {
      list = list.filter((r) => r.region?.toLowerCase() === selectedRegion.toLowerCase())
    }

    if (selectedCountry !== 'all') {
      list = list.filter((r) => r.country?.toLowerCase() === selectedCountry.toLowerCase())
    }

    if (selectedLanguage !== 'all') {
      list = list.filter((r) => r.language?.toLowerCase() === selectedLanguage.toLowerCase())
    }

    if (selectedFormat !== 'all') {
      if (selectedFormat === 'audio') {
        list = list.filter((r) => r.playbackType === 'audio' || r.category === 'radio')
      } else {
        list = list.filter((r) => r.resourceType === selectedFormat)
      }
    }

    if (statusFilter !== 'all') {
      list = list.filter((r) => r.verificationStatus === statusFilter)
    }

    if (query.trim()) {
      const q = query.toLowerCase()
      list = list.filter((r) =>
        r.name.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        r.provider.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q) ||
        (r.country && r.country.toLowerCase().includes(q)) ||
        (r.language && r.language.toLowerCase().includes(q)) ||
        r.tags.some((t) => t.toLowerCase().includes(q))
      )
    }

    return list
  }, [allResources, selectedCategory, selectedRegion, selectedCountry, selectedLanguage, selectedFormat, statusFilter, query])

  const linkedPodcastId = selectedCategory === 'podcasts' && !store.isKidsMode ? podcastSourceSelection?.id : null
  const linkedPodcast = linkedPodcastId
    ? allResources.find((resource) => resource.id === linkedPodcastId && isExternalPodcastReference(resource) &&
      Boolean(resource.discoveryUrl || resource.url))
    : undefined
  const detailResource = linkedPodcast ?? (detailResourceId ? allResources.find((resource) => resource.id === detailResourceId) : undefined)

  const handleImportPlaylist = async (res: MediaResource) => {
    if (isPlaylistImported(res.url)) return
    const lease = beginSourceImport()
    if (!lease) return
    setImportingId(res.id)
    try {
      const result = await readForPreview(() => fetchPlaylist(res.url))
      if (!lease.current()) return
      if ('error' in result) {
        toast(`Failed to read playlist: ${result.error}`)
        return
      }
      const taken = [...store.playlists, ...store.sources, ...store.guides, ...store.xtreamSources].map((s) => s.name.toLowerCase())
      let name = res.name.slice(0, 44).trim()
      if (taken.includes(name.toLowerCase())) {
        for (let i = 2; ; i++) {
          if (!taken.includes(`${name} ${i}`.toLowerCase())) {
            name = `${name} ${i}`
            break
          }
        }
      }
      const receipt = await store.addCheckedPlaylist({ name, origin: 'url', url: res.url, label: addressLabel(res.url) }, result.report, lease.current)
      if (!lease.current()) return
      if (receipt.status !== 'saved') { toast(receipt.status === 'uncertain' ? 'The playlist save could not be verified. Restart Kinora before retrying.' : 'The playlist could not be saved. Try again.'); return }
      toast(`Added ${name} to Live TV: ${result.report.channels.length} channels.`)
    } catch {
      if (lease.current()) toast('The playlist could not be confirmed. Check saved sources before retrying.')
    } finally {
      if (lease.finish()) setImportingId(null)
    }
  }

  const handleImportGuide = async (res: MediaResource) => {
    if (isGuideImported(res.url)) return
    const lease = beginSourceImport()
    if (!lease) return
    setImportingId(res.id)
    const guideId = `gd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    let preserveCache = false
    let publication:string|undefined
    try {
      const result = await readGuideForPreview(
        async () => {
          const summary = await fetchGuide(guideId, res.url)
          publication = summary?.publication
          return summary
        },
        async () => null,
      )
      if (!lease.current()) return
      if ('error' in result) {
        toast(`Failed to read guide: ${result.error}`)
        return
      }
      const forPlaylists = store.playlists.map((p) => p.id)
      preserveCache = true
      const receipt = await store.addCheckedGuide(guideId, { name: res.name.trim(), origin: 'url', url: res.url, label: addressLabel(res.url), playlists: forPlaylists }, result.summary, lease.current)
      preserveCache = receipt.status !== 'failed'
      if (!lease.current()) return
      if (receipt.status === 'uncertain') {
        toast('The guide save could not be verified. Restart Kinora before retrying.')
        return
      }
      if (receipt.status === 'failed') {
        toast(receipt.reason === 'guide-preview-stale'
          ? 'This guide changed before it could be saved. Read it again.'
          : 'The guide could not be saved. Try again.', { level: 'error' })
        return
      }
      const count = result.summary.programmes
      toast(count === 0
        ? `Added ${res.name.trim()}. No programmes listed.`
        : `Added ${res.name.trim()}: ${count} programme${count === 1 ? '' : 's'}.`, { level: 'success' })
    } catch {
      if (lease.current()) toast('The guide could not be confirmed. Check saved sources before retrying.')
    } finally {
      if (!preserveCache) await removeGuide(guideId,publication).catch(() => undefined)
      if (lease.finish()) setImportingId(null)
    }
  }

  const resetAllFilters = () => {
    setSelectedCategory('all')
    setSelectedRegion('all')
    setSelectedCountry('all')
    setSelectedLanguage('all')
    setSelectedFormat('all')
    setStatusFilter('all')
    setQuery('')
    setShown(PAGE_SIZE)
  }

  const hasActiveFilters = selectedCategory !== 'all' || selectedRegion !== 'all' || selectedCountry !== 'all' || selectedLanguage !== 'all' || selectedFormat !== 'all' || statusFilter !== 'all' || query.trim() !== ''

  return (
    <section className="master-discovery-section" aria-label="Media source directory">
      <div className="master-discovery-toolbar">
        <div className="personal-search-wrap">
          <Icon name="search" size={16} className="personal-search-icon" />
          <input
            type="search"
            aria-label="Search the media directory"
            placeholder="Search sources"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setShown(PAGE_SIZE) }}
            className="personal-search-input"
          />
        </div>

        <div className="master-discovery-filters" role="group" aria-label="Directory filters">
          <label className="master-discovery-filter">
            <span>Category</span>
            <select
              value={selectedCategory}
              onChange={(e) => { setSelectedCategory(e.target.value); setShown(PAGE_SIZE) }}
              className="personal-select"
              aria-label="Filter by category"
            >
              <option value="all">All categories</option>
              {MEDIA_TAXONOMY.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name} ({allResources.filter((r) => r.category === cat.id).length})
                </option>
              ))}
            </select>
          </label>

          <label className="master-discovery-filter">
            <span>Region</span>
            <select
              value={selectedRegion}
              onChange={(e) => { setSelectedRegion(e.target.value); setShown(PAGE_SIZE) }}
              className="personal-select"
              aria-label="Filter by region"
            >
              <option value="all">All Regions</option>
              {REGIONS.filter((r) => r !== 'all').map((r) => (
                <option key={r} value={r}>
                  {r} ({allResources.filter((res) => res.region?.toLowerCase() === r.toLowerCase()).length})
                </option>
              ))}
            </select>
          </label>

          <label className="master-discovery-filter">
            <span>Country</span>
            <select
              value={selectedCountry}
              onChange={(e) => { setSelectedCountry(e.target.value); setShown(PAGE_SIZE) }}
              className="personal-select"
              aria-label="Filter by country"
            >
              <option value="all">Any country</option>
              {availableCountries.map((c) => (
                <option key={c} value={c}>
                  {c} ({allResources.filter((res) => res.country === c).length})
                </option>
              ))}
            </select>
          </label>

          <label className="master-discovery-filter">
            <span>Language</span>
            <select
              value={selectedLanguage}
              onChange={(e) => { setSelectedLanguage(e.target.value); setShown(PAGE_SIZE) }}
              className="personal-select"
              aria-label="Filter by language"
            >
              <option value="all">Any language</option>
              {availableLanguages.map((l) => (
                <option key={l} value={l}>
                  {l} ({allResources.filter((res) => res.language === l).length})
                </option>
              ))}
            </select>
          </label>

          <label className="master-discovery-filter">
            <span>Format</span>
            <select
              value={selectedFormat}
              onChange={(e) => { setSelectedFormat(e.target.value); setShown(PAGE_SIZE) }}
              className="personal-select"
              aria-label="Filter by format"
            >
              {FORMATS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>

          <label className="master-discovery-filter">
            <span>Recorded status</span>
            <select
              value={statusFilter}
              onChange={(e) => { setStatusFilter(e.target.value); setShown(PAGE_SIZE) }}
              className="personal-select"
              aria-label="Filter by recorded catalogue status"
            >
              <option value="all">Any recorded status</option>
              <option value="working">Listed as working</option>
              <option value="verified">Listed as verified</option>
              <option value="partially-working">Listed as partially working</option>
            </select>
          </label>
        </div>
      </div>

      <div className="master-discovery-count-bar">
        <span>
          {filtered.length > shown ? <><strong>1–{shown}</strong> of {filtered.length} sources</>
            : <><strong>{filtered.length}</strong> {filtered.length === 1 ? 'source' : 'sources'}</>}
        </span>
        {hasActiveFilters && filtered.length > 0 && (
          <button type="button" className="text-link" onClick={resetAllFilters}>
            Reset all filters
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <StateBlock
          icon="search"
          title="No resources found"
          action={
            <button
              type="button"
              className="btn btn-secondary"
              onClick={resetAllFilters}
            >
              Reset filters
            </button>
          }
        >
          No resources matched your search terms and filters. Try clearing country or category filters to broaden your search.
        </StateBlock>
      ) : (
        <>
          <div className="master-discovery-results">
            {filtered.slice(0, shown).map((res) => (
              <ResourceCard
                key={res.id}
                resource={res}
                variant="compact"
                inLibrary={store.mediaLibrary.isInPersonalLibrary(res.id)}
                isEnabled={store.mediaLibrary.isSourceEnabled(res.id)}
                isFavourite={store.mediaLibrary.isResourceFavourite(res.id)}
                onToggleLibrary={() =>
                  store.mediaLibrary.isInPersonalLibrary(res.id)
                    ? store.mediaLibrary.removeFromPersonalLibrary(res.id)
                    : store.mediaLibrary.addToPersonalLibrary(res.id)
                }
                onToggleFavourite={() => store.mediaLibrary.toggleResourceFavourite(res.id)}
                onOpenDetails={() => setDetailResourceId(res.id)}
                onPlay={store.mediaLibrary.toggleResourcePlayback}
                isPlaying={store.mediaLibrary.isResourcePlaying(res)}
              />
            ))}
          </div>

          {filtered.length > shown && (
            <div style={{ display: 'flex', justifyContent: 'center', margin: '24px 0' }}>
              <button
                type="button"
                className="btn btn-secondary catalogue-more"
                onClick={() => setShown((n) => n + PAGE_SIZE)}
              >
                Show {Math.min(PAGE_SIZE, filtered.length - shown)} more of {filtered.length - shown}
              </button>
            </div>
          )}
        </>
      )}

      {detailResource && (
        <ResourceDetailModal
          key={`${store.activeProfile.id}:${detailResource.id}`}
          resource={detailResource}
          endpointCheck={store.mediaLibrary.getEndpointCheck?.(detailResource.id)}
          isEnabled={store.mediaLibrary.isSourceEnabled(detailResource.id)}
          inLibrary={store.mediaLibrary.isInPersonalLibrary(detailResource.id)}
          isFavourite={store.mediaLibrary.isResourceFavourite(detailResource.id)}
          userNotes={store.mediaLibrary.getResourceNotes(detailResource.id)}
          onClose={() => { setDetailResourceId(null); if (linkedPodcast) podcastSourceSelection?.onDismiss() }}
          onToggleLibrary={() =>
            store.mediaLibrary.isInPersonalLibrary(detailResource.id)
              ? store.mediaLibrary.removeFromPersonalLibrary(detailResource.id)
              : store.mediaLibrary.addToPersonalLibrary(detailResource.id)
          }
          onToggleFavourite={() => store.mediaLibrary.toggleResourceFavourite(detailResource.id)}
          onSaveNotes={(notes) => store.mediaLibrary.updateResourceNotes(detailResource.id, notes)}
          onVerifyNow={(id) => store.mediaLibrary.verifyResourceNow(id)}
          onPlay={store.mediaLibrary.toggleResourcePlayback}
          isPlaying={store.mediaLibrary.isResourcePlaying(detailResource)}
          isPlaylistImported={isPlaylistImported(detailResource.url)}
          isGuideImported={isGuideImported(detailResource.url)}
          onImportPlaylist={handleImportPlaylist}
          onImportGuide={handleImportGuide}
          importingNative={importingId === detailResource.id}
        />
      )}
    </section>
  )
}
