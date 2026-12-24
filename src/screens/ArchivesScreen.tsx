import { useRef } from 'react'
import { MediaCategoryPage } from '../components/MediaCategoryPage'
import { Icon } from '../components/Icon'
import { useSearchParams } from 'react-router-dom'
import { useStore } from '../state/store'
import { isHomeArchiveSource } from '../lib/homeArchiveSource'

export function ArchivesScreen() {
  const [params, setParams] = useSearchParams()
  const archiveHeading = useRef<HTMLHeadingElement>(null)
  const { restored, isKidsMode, mediaLibrary } = useStore()
  const sourceIds = params.getAll('source')
  const source = restored && !isKidsMode && sourceIds.length === 1
    ? mediaLibrary.allResources.find((resource) => resource.id === sourceIds[0] &&
        isHomeArchiveSource(resource) && mediaLibrary.isSourceEnabled(resource.id))
    : undefined
  const dismissSource = () => {
    const next = new URLSearchParams(params)
    next.delete('source')
    setParams(next, { replace: true })
  }
  const customHero = (
    <div className="media-hero-banner archives-hero">
      <div className="media-hero-content">
        <span className="media-hero-kicker">CULTURAL PRESERVATION & NATIONAL REGISTRIES</span>
        <h2 ref={archiveHeading} className="media-hero-title" tabIndex={-1} data-preserve-route-focus>Media Archives & Public Collections</h2>
        <p className="media-hero-subtitle">
          Browse national digital libraries, early cinema collections and historical recordings.
          Access and reuse rights depend on the individual collection and item.
        </p>

        {restored && sourceIds.length > 0 && !source && <div>
          <p role="status">This archive source is not available in your current profile.</p>
          <button type="button" className="btn btn-secondary btn-small" onClick={() => { archiveHeading.current?.focus({ preventScroll: true }); dismissSource() }}>Dismiss source link</button>
        </div>}

        <div className="media-hero-stats">
          <span className="media-stat-item">
            <Icon name="database" size={14} /> <strong>Internet Archive</strong> Open Digital Library
          </span>
          <span className="media-stat-separator" aria-hidden="true">·</span>
          <span className="media-stat-item">
            <Icon name="library" size={14} /> <strong>Library of Congress</strong> National Collections
          </span>
          <span className="media-stat-separator" aria-hidden="true">·</span>
          <span className="media-stat-item">
            <Icon name="check" size={14} /> <strong>Europeana</strong> Cultural Heritage Registry
          </span>
        </div>
      </div>
    </div>
  )

  const featured = ['res-arc-internet-archive', 'res-arc-loc-digital', 'res-arc-europeana', 'res-arc-wikimedia-commons', 'res-arc-bfi-national-archive']

  return <MediaCategoryPage categoryId="archives" customBannerHero={customHero} featuredIds={featured}
    linkedDetails={source ? { resource: source, onClose: dismissSource } : undefined} />
}
