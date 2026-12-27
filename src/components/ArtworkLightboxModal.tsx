import { useBackdropDismiss } from '../lib/useBackdropDismiss'
import { useCallback, useRef, useState } from 'react'
import { Icon } from './Icon'
import { Art, type RenderedArtwork } from './ui'
import { OpenTitleArtworkCredit } from './OpenTitleArtworkCredit'
import { useFocusTrap } from '../lib/useFocusTrap'
import type { ArtworkResolution } from '../lib/artworkResolver'
import './ArtworkLightboxModal.css'

export interface ArtworkLightboxItem {
  role: 'Backdrop' | 'Poster'
  url: string
  candidateUrls?: string[]
  candidateSources?: Record<string,string>
  source: string
}

export function artworkSourceLabel(url: string, resolution: ArtworkResolution): string {
  const candidate=resolution.candidateDetails?.find(item=>item.src===url) ??
    (url===resolution.src?{provider:resolution.provider,attribution:resolution.attribution}:undefined)
  if(candidate?.provider==='custom')return 'Your upload'
  if(candidate?.provider==='local')return 'Local artwork'
  if(candidate?.provider==='metadata')return candidate.attribution||'Metadata artwork'
  if(candidate?.provider==='bundled')return 'Bundled artwork'
  if(candidate?.provider==='provider')return 'Supplied artwork'
  // An unknown alternate is not upgraded to bundled provenance by path alone.
  return 'Alternate artwork'
}

export function ArtworkLightboxModal({
  items,
  onClose,
  title,
  ownerRef,
}: {
  items: ArtworkLightboxItem[]
  onClose: () => void
  title: string
  ownerRef?: string
}) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const [preferredRole, setPreferredRole] = useState<ArtworkLightboxItem['role'] | undefined>(items[0]?.role)
  const active = items.find((item) => item.role === preferredRole) ?? items[0]
  const imageKey = JSON.stringify([active?.role, active?.url, active?.candidateUrls, active?.candidateSources])
  const [result, setResult] = useState<{ key: string; artwork: RenderedArtwork }>()
  const [zoomKey, setZoomKey] = useState<string>()
  const updateArtwork = useCallback((artwork: RenderedArtwork) => setResult({ key: imageKey, artwork }), [imageKey])
  const { handlers: backdrop } = useBackdropDismiss({ onDismiss: onClose, enabled: Boolean(active), owner: JSON.stringify([ownerRef, imageKey]) })
  useFocusTrap(dialogRef, Boolean(active))
  if (!active) return null

  const artwork: RenderedArtwork = result?.key === imageKey ? result.artwork : { status: 'loading' }
  const loaded = artwork.status === 'loaded'
  const zoomed = loaded && zoomKey === imageKey
  const source = artwork.status === 'loaded' && artwork.sourceUrl !== active.url
    ? active.candidateSources?.[artwork.sourceUrl] || 'Alternate artwork'
    : active.source

  return (
    <div
      ref={dialogRef}
      className="artwork-lightbox-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`Artwork inspection: ${title}`}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          onClose()
        } else if (loaded && event.key.toLowerCase() === 'z' && !event.altKey && !event.ctrlKey && !event.metaKey) {
          event.stopPropagation()
          setZoomKey(zoomed ? undefined : imageKey)
        }
      }}
    >
      <header className="lightbox-header">
        <div className="lightbox-title-wrap">
          <h2 className="lightbox-title">{title}</h2>
          <div aria-live="polite" className="lightbox-subtitle">
            {artwork.status === 'loaded'
              ? `${source} · ${artwork.width} × ${artwork.height} px`
              : artwork.status === 'unavailable' ? `${active.role} unavailable` : `Loading ${active.role.toLowerCase()}…`}
          </div>
          <OpenTitleArtworkCredit owner={ownerRef} sourceUrl={artwork.status === 'loaded' ? artwork.sourceUrl : undefined} fitted />
        </div>
        <div className="lightbox-actions">
          <button
            type="button"
            className="icon-btn"
            onClick={() => setZoomKey(zoomed ? undefined : imageKey)}
            aria-label={zoomed ? 'Zoom out' : 'Zoom in'}
            disabled={!loaded}
          >
            <Icon name={zoomed ? 'pip' : 'fullscreen'} size={18} />
          </button>
          <button type="button" className="icon-btn" data-autofocus="true" onClick={onClose} aria-label="Close artwork viewer">
            <Icon name="close" size={18} />
          </button>
        </div>
      </header>
      {items.length > 1 && (
        <div className="lightbox-roles" role="group" aria-label="Artwork type">
          {items.map(({ role }) => (
            <button key={role} type="button" className="btn btn-ghost btn-small" aria-pressed={role === active.role} onClick={() => {
              if (role === active.role) return
              setZoomKey(undefined)
              setPreferredRole(role)
            }}>{role}</button>
          ))}
        </div>
      )}
      <div className="lightbox-body" {...backdrop}>
        <div className={`lightbox-image-wrap${zoomed ? ' is-zoomed' : ''}`}>
          <Art
            key={imageKey}
            src={active.url}
            candidateSrcs={active.candidateUrls}
            alt={`${title} ${active.role.toLowerCase()}`}
            eager
            fitMode="contain"
            className="lightbox-art"
            onArtworkState={updateArtwork}
          />
        </div>
      </div>
    </div>
  )
}
