import { RadioStationSchedule } from '../components/RadioStationSchedule'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from '../components/Icon'
import { ResourceCard } from '../components/ResourceCard'
import { ResourceDetailModal } from '../components/ResourceDetailModal'
import { StateBlock } from '../components/ui'
import { useStore } from '../state/store'
import { PodcastSources } from './PodcastSources'
import { MEDIA_TAXONOMY } from '../data/mediaTaxonomy'

export function SourcesPersonalTab({
  linkedResourceId = null,
  onDismissLinkedResource,
  podcastOnboarding = false,
  onPodcastConnected,
}: {
  linkedResourceId?: string | null
  onDismissLinkedResource?: () => void
  podcastOnboarding?: boolean
  onPodcastConnected?: () => void
} = {}) {
  const store = useStore()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const transferGeneration = useRef(0)

  const [query, setQuery] = useState('')
  const [selectedCategory, setSelectedCategory] = useState<string>('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'enabled' | 'disabled' | 'online' | 'offline'>('all')
  const [favouriteOnly, setFavouriteOnly] = useState(false)
  const [detailResourceId, setDetailResourceId] = useState<string | null>(null)
  const [importMessage, setImportMessage] = useState<string | null>(null)
  const profileId = store.activeProfile.id
  useLayoutEffect(() => {
    setImportMessage(null)
    return () => { transferGeneration.current++ }
  }, [profileId])

  const mySources = store.mediaLibrary.mySources

  const filtered = useMemo(() => {
    let list = [...mySources]
    if (selectedCategory !== 'all') {
      list = list.filter((item) => item.resource.category === selectedCategory)
    }
    if (statusFilter === 'enabled') {
      list = list.filter((item) => item.enabled !== false)
    } else if (statusFilter === 'disabled') {
      list = list.filter((item) => item.enabled === false)
    } else if (statusFilter === 'online') {
      list = list.filter((item) => store.mediaLibrary.getEndpointCheck?.(item.resourceId)?.status === 'responded')
    } else if (statusFilter === 'offline') {
      list = list.filter((item) => store.mediaLibrary.getEndpointCheck?.(item.resourceId)?.status === 'failed')
    }
    if (favouriteOnly) {
      list = list.filter((item) => item.isFavourite)
    }
    if (query.trim()) {
      const q = query.toLowerCase()
      list = list.filter((item) =>
        item.resource.name.toLowerCase().includes(q) ||
        item.resource.description.toLowerCase().includes(q) ||
        item.resource.provider.toLowerCase().includes(q) ||
        item.notes?.toLowerCase().includes(q) ||
        item.resource.tags.some((t) => t.toLowerCase().includes(q))
      )
    }
    return list
  }, [mySources, selectedCategory, statusFilter, favouriteOnly, query, store.mediaLibrary.getEndpointCheck])

  // A deep link is only allowed to open an item already saved in this profile.
  const selectedId = detailResourceId ?? linkedResourceId
  const selectedItem = mySources.find((item) => item.resourceId === selectedId)
  const detailResource = selectedItem?.resource
  const closeDetails = () => {
    setDetailResourceId(null)
    if (linkedResourceId) onDismissLinkedResource?.()
  }

  const handleExport = () => {
    const json = store.mediaLibrary.exportPersonalLibrary()
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `kinora-personal-library-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const owner = ++transferGeneration.current
    setImportMessage(null)
    const report = (message: string) => {
      if (transferGeneration.current !== owner) return
      setImportMessage(message)
      setTimeout(() => {
        if (transferGeneration.current === owner) setImportMessage(null)
      }, 5000)
    }
    try {
      const text = await file.text()
      if (transferGeneration.current !== owner) return
      const res = store.mediaLibrary.importPersonalLibrary(text)
      if (res.success) report('Successfully imported ' + res.count + ' personal resources.')
      else report(res.error ?? 'Could not import the personal library.')
    } catch {
      report('Could not read the selected personal library file.')
    }
  }

  const enabledCount = mySources.filter((i) => i.enabled !== false).length
  const onlineCount = mySources.filter((i) => store.mediaLibrary.getEndpointCheck?.(i.resourceId)?.status === 'responded').length
  const favCount = mySources.filter((i) => i.isFavourite).length

  return (
    <div className="personal-sources-tab">
      {/* Header & Stats Banner */}
      <div className="personal-sources-hero">
        <div className="personal-sources-facts">
          <div>
            <span className="personal-stat-num">{mySources.length}</span>
            <span className="personal-stat-lbl">Personal Resources</span>
          </div>
          <div className="personal-stat-divider" aria-hidden="true" />
          <div>
            <span className="personal-stat-num">{enabledCount}</span>
            <span className="personal-stat-lbl">Active / Enabled</span>
          </div>
          <div className="personal-stat-divider" aria-hidden="true" />
          <div>
            <span className="personal-stat-num">{onlineCount}</span>
            <span className="personal-stat-lbl">Responded this session</span>
          </div>
          <div className="personal-stat-divider" aria-hidden="true" />
          <div>
            <span className="personal-stat-num">{favCount}</span>
            <span className="personal-stat-lbl">Favourites</span>
          </div>
        </div>

        <div className="personal-sources-actions">
          <Link to="/sources/add?kind=custom" className="btn btn-primary btn-small">
            <Icon name="plus" size={16} /> Add Personal Resource
          </Link>
          <button type="button" className="btn btn-secondary btn-small" onClick={handleExport} disabled={mySources.length === 0}>
            <Icon name="download" size={16} /> Export JSON
          </button>
          <button type="button" className="btn btn-secondary btn-small" onClick={() => fileInputRef.current?.click()}>
            <Icon name="folder" size={16} /> Import JSON
          </button>
          <input ref={fileInputRef} type="file" accept=".json,application/json" hidden onChange={(e) => void handleFileSelect(e)} />
        </div>
      </div>

      <p className="faint">Source JSON transfers this profile’s personal resources. Exports can include private addresses and notes.</p>

      <PodcastSources key={store.activeProfile.id} profileId={store.activeProfile.id} onboarding={podcastOnboarding} onConnected={onPodcastConnected} />

      {importMessage && (
        <p className="personal-import-banner" role="status">{importMessage}</p>
      )}

      {/* Filter and Search Bar */}
      <div className="personal-toolbar">
        <div className="personal-search-wrap">
          <Icon name="search" size={16} className="personal-search-icon" />
          <input
            type="search"
            placeholder="Search personal resources or notes..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="personal-search-input"
          />
        </div>

        <select
          value={selectedCategory}
          onChange={(e) => setSelectedCategory(e.target.value)}
          className="personal-select"
          aria-label="Filter personal resources by category"
        >
          <option value="all">All Categories ({mySources.length})</option>
          {MEDIA_TAXONOMY.map((cat) => {
            const count = mySources.filter((i) => i.resource.category === cat.id).length
            if (count === 0) return null
            return (
              <option key={cat.id} value={cat.id}>
                {cat.name} ({count})
              </option>
            )
          })}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as any)}
          className="personal-select"
          aria-label="Filter personal resources by status"
        >
          <option value="all">All Statuses</option>
          <option value="enabled">Active / Enabled ({enabledCount})</option>
          <option value="disabled">Disabled ({mySources.length - enabledCount})</option>
          <option value="online">Responded ({onlineCount})</option>
          <option value="offline">Check failed ({mySources.filter((i) => store.mediaLibrary.getEndpointCheck?.(i.resourceId)?.status === 'failed').length})</option>
        </select>

        <button
          type="button"
          className={`btn btn-small ${favouriteOnly ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setFavouriteOnly((v) => !v)}
          title={favouriteOnly ? 'Showing favourites only' : 'Filter by favourites'}
        >
          <Icon name="heart" size={14} />
          <span>Favourites {favCount > 0 ? `(${favCount})` : ''}</span>
        </button>
      </div>

      {/* Resource Cards */}
      {mySources.length === 0 ? (
        <StateBlock
          icon="library"
          title="No personal resource links saved"
          action={
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
              <Link to="/sources?tab=discovery" className="btn btn-primary">
                <Icon name="radar" size={16} /> Browse Discovery
              </Link>
              <Link to="/sources/add?kind=custom" className="btn btn-secondary">
                <Icon name="plus" size={16} /> Add Custom Resource
              </Link>
            </div>
          }
        >
          Curate genuine media stream links, documented APIs, radio stations, podcast links, and digital archives. Indexed podcast feeds are managed separately above.
          Import verified public resources with one click, or browse the master directory.
        </StateBlock>
      ) : filtered.length === 0 ? (
        <StateBlock
          icon="search"
          title="No personal resources match your filters"
          action={
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => { setQuery(''); setSelectedCategory('all'); setStatusFilter('all'); setFavouriteOnly(false) }}
            >
              Reset filters
            </button>
          }
        >
          Try changing your search or filters.
        </StateBlock>
      ) : (
        <div className="media-resources-grid variant-wide">
          {filtered.map((item) => (
            <ResourceCard
              key={item.resourceId}
              resource={item.resource}
              variant="wide"
              inLibrary={true}
              isFavourite={item.isFavourite}
              isEnabled={item.enabled !== false}
              checkStatus={item.checkStatus}
              lastChecked={item.lastChecked}
              onToggleLibrary={() => store.mediaLibrary.removeFromPersonalLibrary(item.resourceId)}
              onToggleFavourite={() => store.mediaLibrary.toggleResourceFavourite(item.resourceId)}
              onToggleEnabled={() => store.mediaLibrary.toggleSourceEnabled(item.resourceId)}
              onOpenDetails={() => setDetailResourceId(item.resourceId)}
              onPlay={store.mediaLibrary.toggleResourcePlayback}
              isPlaying={store.mediaLibrary.isResourcePlaying(item.resource)}
            />
          ))}
        </div>
      )}

      {/* Details Modal */}
      {detailResource && (
        <ResourceDetailModal
          key={`${store.activeProfile.id}:${detailResource.id}`}
          resource={detailResource}
          endpointCheck={store.mediaLibrary.getEndpointCheck?.(detailResource.id)}
          radioSchedule={detailResource.category === 'radio' ? <RadioStationSchedule resourceId={detailResource.id} editable /> : undefined}
          inLibrary={true}
          isFavourite={store.mediaLibrary.isResourceFavourite(detailResource.id)}
          userNotes={store.mediaLibrary.getResourceNotes(detailResource.id)}
          isEnabled={selectedItem?.enabled !== false}
          checkStatus={selectedItem?.checkStatus}
          lastChecked={selectedItem?.lastChecked}
          isCustomResource={!!selectedItem?.customResource}
          onClose={closeDetails}
          onToggleLibrary={() => store.mediaLibrary.removeFromPersonalLibrary(detailResource.id)}
          onToggleFavourite={() => store.mediaLibrary.toggleResourceFavourite(detailResource.id)}
          onToggleEnabled={() => store.mediaLibrary.toggleSourceEnabled(detailResource.id)}
          onSaveNotes={(notes) => store.mediaLibrary.updateResourceNotes(detailResource.id, notes)}
          onSaveConfig={(updates) => store.mediaLibrary.updateSourceConfig(detailResource.id, updates)}
          onVerifyNow={(id) => store.mediaLibrary.verifyResourceNow(id)}
          onPlay={store.mediaLibrary.toggleResourcePlayback}
          isPlaying={store.mediaLibrary.isResourcePlaying(detailResource)}
        />
      )}
    </div>
  )
}
