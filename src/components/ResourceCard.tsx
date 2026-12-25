import { ToastContext } from './Toast'
import { NotificationContext } from './Notifications'
import { useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { isNewsPublisherFeedRecord, isSportsPublisherFeedRecord, type MediaResource } from '../data/personalLibrary'
import { classifyMediaResource, hasDirectResourcePlayback } from '../data/provenance'
import { isEducationLesson } from '../lib/educationLessons'
import { DISCOVERED_RESOURCES } from '../data/discoveredResources'
import { cataloguePublisherLabel } from '../data/cataloguePublisher'
import { resourceCardArtworkUrl } from '../lib/resourceArtwork'
import { isHomeArchiveSource } from '../lib/homeArchiveSource'
import { canLinkRadioStation } from '../lib/radioStationLinks'
import { inNativeShell, loadProgrammeArtwork } from '../lib/native'
import { Icon, type IconName } from './Icon'
import { MediaContextMenu } from './MediaContextMenu'
import './ResourceCard.css'

// Browser cards have no native guarded artwork/cache receipt. Do not
// initiate a cross-origin image request while the browser reports offline.
// Local and same-origin assets do not depend on that external connection.
function requiresBrowserNetwork(src: string | undefined): boolean {
  if (!src || typeof window === 'undefined') return false
  try {
    const address = new URL(src, window.location.href)
    return (address.protocol === 'http:' || address.protocol === 'https:') && address.origin !== window.location.origin
  } catch { return false }
}
const readBrowserOnline = () => typeof navigator !== 'undefined' && navigator.onLine !== false
const browserOfflineSnapshot = () => false
const alwaysAvailableSnapshot = () => true
const subscribeNoNetwork = () => () => {}
function subscribeBrowserNetwork(notify: () => void) {
  window.addEventListener('online', notify)
  window.addEventListener('offline', notify)
  return () => {
    window.removeEventListener('online', notify)
    window.removeEventListener('offline', notify)
  }
}

export type ResourceCardVariant = 'compact' | 'square' | 'poster' | 'wide'

interface ResourceCardProps {
  resource: MediaResource
  inLibrary: boolean
  isFavourite: boolean
  isEnabled?: boolean
  checkStatus?: 'online' | 'offline' | 'degraded' | 'unchecked'
  lastChecked?: number
  onToggleLibrary: () => boolean | void
  onToggleFavourite: () => boolean | void
  onToggleEnabled?: () => boolean | void
  onOpenDetails: (trigger?: HTMLButtonElement) => void
  onPlay?: (resource: MediaResource) => void
  isPlaying?: boolean
  variant?: ResourceCardVariant
}

function getCategoryIcon(cat: string): IconName {
  switch (cat) {
    case 'radio': return 'radio'
    case 'podcasts': return 'podcast'
    case 'music': return 'music'
    case 'audiobooks':
    case 'books': return 'book'
    case 'documentaries': return 'documentary'
    case 'news': return 'news'
    case 'sports': return 'sports'
    case 'education': return 'education'
    case 'culture': return 'palette'
    case 'nature-science': return 'nature'
    case 'gaming': return 'gaming'
    case 'archives': return 'archive'
    case 'live-tv': return 'tv'
    case 'movies': return 'film'
    case 'series': return 'series'
    default: return 'sources'
  }
}

function getDefaultVariant(cat: string): ResourceCardVariant {
  if (cat === 'radio' || cat === 'podcasts' || cat === 'music') return 'square'
  if (cat === 'audiobooks' || cat === 'books') return 'poster'
  return 'wide'
}

export function isLogoArtwork(res: MediaResource): boolean {
  if (res.category === 'radio' || res.category === 'music' || res.category === 'live-tv' || res.category === 'news') return true
  if (res.resourceType === 'stream' || res.resourceType === 'directory' || res.resourceType === 'api' || res.resourceType === 'dataset') return true
  if (res.artworkUrl && (res.artworkUrl.includes('logo') || res.artworkUrl.includes('Logo') || res.artworkUrl.includes('badge') || res.artworkUrl.includes('.svg'))) return true
  return false
}

function getMonogram(name: string): string {
  const words = name.replace(/[^a-zA-Z0-9\s]/g, ' ').trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return 'KN'
  if (words.length === 1) return words[0]!.slice(0, 3).toUpperCase()
  return words.slice(0, 3).map((w) => w[0]!).join('').toUpperCase()
}

/** Only copy an uncredentialed source address, not private query/fragment parameters. */
function copyableSourceAddress(resource: MediaResource): string | undefined {
  const value = resource.url
  // A user-provided source URL can include path credentials as well as queries.
  if (!value || !DISCOVERED_RESOURCES.some(entry => entry.id === resource.id && entry.url === value)) return undefined
  try {
    const url = new URL(value)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return undefined
    return url.href
  } catch { return undefined }
}

export function getRoleLabel(res: MediaResource): string {
  if (isEducationLesson(res)) return 'Lesson video'
  if (res.resourceType === 'stream') return res.category === 'radio' ? 'Radio Station' : 'Live Stream'
  if (isSportsPublisherFeedRecord(res)) return 'Sports Publisher Feed'
  if (isNewsPublisherFeedRecord(res)) return 'News Publisher Feed'
  if (res.resourceType === 'rss') return 'Podcast Show'
  if (res.resourceType === 'archive') return 'Media Archive'
  if (res.resourceType === 'opds') return 'Book Collection'
  if (res.resourceType === 'directory') return 'Directory'
  if (res.resourceType === 'api') return 'Metadata API'
  if (res.resourceType === 'dataset') return 'Metadata Dataset'
  if (res.resourceType === 'xmltv') return 'EPG Schedule'
  if (hasDirectResourcePlayback(res)) return res.playbackType === 'hls' ? 'Live Stream' : 'Audio Stream'
  return 'Open Catalogue'
}

export function ResourceCard({
  resource,
  inLibrary,
  isFavourite,
  isEnabled = true,
  checkStatus: _checkStatus,
  lastChecked: _lastChecked,
  onToggleLibrary,
  onToggleFavourite,
  onToggleEnabled,
  onOpenDetails,
  onPlay,
  isPlaying,
  variant,
}: ResourceCardProps) {
  const toast = useContext(ToastContext)
  const notifications = useContext(NotificationContext)
  const runSavedChange = (action: (() => boolean | void) | undefined, success?: string) => {
    const key = 'personal-resource-save-refused:' + resource.id
    const result = action?.()
    if (result === false) toast?.('Could not save this personal source change. Your previous setting is unchanged.', { dedupeKey: key })
    else if (result === true) {
      notifications?.dismissByKey(key)
      if (success) toast?.(success)
    }
  }

  const hue = resource.accentHue ?? 215
  const iconName = resource.artworkFallbackIcon ?? getCategoryIcon(resource.category)
  const computedVariant = variant ?? getDefaultVariant(resource.category)
  const isPlayable = !isEducationLesson(resource) && hasDirectResourcePlayback(resource)
  const { capability } = classifyMediaResource(resource, inLibrary)
  const isLogo = isLogoArtwork(resource)
  const roleLabel = getRoleLabel(resource)
  const monogram = getMonogram(resource.name)
  const nativeShell = inNativeShell()
  const declaredArtworkUrl = resourceCardArtworkUrl(resource)
  const observesNetwork = !nativeShell && requiresBrowserNetwork(declaredArtworkUrl)
  const connectionAvailable = useSyncExternalStore(
    observesNetwork ? subscribeBrowserNetwork : subscribeNoNetwork,
    observesNetwork ? readBrowserOnline : alwaysAvailableSnapshot,
    observesNetwork ? browserOfflineSnapshot : alwaysAvailableSnapshot,
  )
  // Include the admitted URL in the render owner before an effect runs, so
  // an offline/online change or a retarget cannot briefly mount stale art.
  const sourceArtworkUrl = connectionAvailable ? declaredArtworkUrl : undefined
  const imageOwner = JSON.stringify([resource.id, sourceArtworkUrl])
  const [resolvedImage, setResolvedImage] = useState<{owner: string; src: string | null}>(() => ({owner: imageOwner, src: nativeShell ? null : sourceArtworkUrl ?? null}))
  const resolvedSrc = resolvedImage.owner === imageOwner ? resolvedImage.src : null
  const [imgFailed, setImgFailed] = useState(false)
  const [imgLoaded, setImgLoaded] = useState(false)
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null)

  const holdTimer = useRef<number | null>(null)
  const menuTrigger = useRef<HTMLButtonElement | null>(null)
  const touchOrigin = useRef<{x:number;y:number} | null>(null)
  const suppressClickUntil = useRef(0)
  const clearHold = () => {
    if (holdTimer.current !== null) window.clearTimeout(holdTimer.current)
    holdTimer.current = null
    touchOrigin.current = null
  }
  useEffect(() => () => clearHold(), [resource.id])
  const openMenu = (element: HTMLButtonElement, x: number, y: number) => {
    menuTrigger.current = element
    element.focus({preventScroll:true})
    setMenuPos({x,y})
  }
  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    clearHold()
    const primary = e.currentTarget.querySelector<HTMLButtonElement>('[data-rail-primary]')
    if (primary) openMenu(primary, e.clientX, e.clientY)
  }
  const primaryMenuProps = {
    'aria-haspopup': 'menu' as const,
    onKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>) => {
      if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return
      e.preventDefault()
      e.stopPropagation()
      const rect = e.currentTarget.getBoundingClientRect()
      openMenu(e.currentTarget, rect.left + rect.width / 2, rect.top + rect.height / 2)
    },
    onTouchStart: (e: React.TouchEvent<HTMLButtonElement>) => {
      clearHold()
      if (e.touches.length !== 1) return
      const touch = e.touches.item(0)
      if (!touch) return
      const primary = e.currentTarget
      const x=touch.clientX,y=touch.clientY
      touchOrigin.current={x,y}
      holdTimer.current=window.setTimeout(() => {
        suppressClickUntil.current=Date.now()+900
        openMenu(primary,x,y)
        clearHold()
      },480)
    },
    onTouchMove: (e: React.TouchEvent<HTMLButtonElement>) => {
      const start=touchOrigin.current,touch=e.touches.item(0)
      if (!start||!touch||Math.hypot(start.x-touch.clientX,start.y-touch.clientY)>10) clearHold()
    },
    onTouchEnd: clearHold,
    onTouchCancel: clearHold,
    onClick: (e: React.MouseEvent<HTMLButtonElement>) => {
      if (Date.now()<suppressClickUntil.current) {e.preventDefault();e.stopPropagation();return}
      onOpenDetails(e.currentTarget)
    },
  }
  const contextMenu = (
    <MediaContextMenu
      isOpen={!!menuPos}
      position={menuPos ?? { x: 0, y: 0 }}
      onClose={() => setMenuPos(null)}
      itemRef={resource.id}
      title={resource.name}
      kind="resource"
      onPlayAction={isPlayable && isEnabled && onPlay ? () => onPlay(resource) : undefined}
      resourceActions={{
        inLibrary, isFavourite, isEnabled, playing: isPlaying,
        homeRecommendationSource: isHomeArchiveSource(resource) || canLinkRadioStation(resource, () => isEnabled),
        toggleLibrary: () => runSavedChange(onToggleLibrary, inLibrary ? `Removed ${resource.name} from My Sources` : `Saved ${resource.name} to My Sources`),
        toggleFavourite: () => runSavedChange(onToggleFavourite, isFavourite ? `Removed ${resource.name} from favourites` : `Added ${resource.name} to favourites`),
        toggleEnabled: onToggleEnabled ? () => runSavedChange(onToggleEnabled, isEnabled ? `Disabled ${resource.name}` : `Enabled ${resource.name}`) : undefined,
        copyAddress: copyableSourceAddress(resource),
      }}
      onDetailsAction={() => onOpenDetails(menuTrigger.current ?? undefined)}
    />
  )

  useEffect(() => {
    setImgFailed(false)
    setImgLoaded(false)
    const setResolvedSrc = (src: string | null) => setResolvedImage({owner: imageOwner, src})
    if (!sourceArtworkUrl) {
      setResolvedSrc(null)
      return
    }
    if (!nativeShell) {
      setResolvedSrc(sourceArtworkUrl)
      return
    }
    let live = true
    setResolvedSrc(null)
    loadProgrammeArtwork(sourceArtworkUrl).then((uri) => {
      if (!live) return
      if (uri) {
        // Cached bytes still need to load in the webview before replacing the fallback.
        setResolvedSrc(uri)
      } else {
        setImgFailed(true)
      }
    }).catch(() => {
      if (live) setImgFailed(true)
    })
    return () => { live = false }
  }, [sourceArtworkUrl, imageOwner, nativeShell])

  // COMPACT VARIANT: Used primarily for Radio stations & quick audio stream cards
  if (computedVariant === 'compact') {
    return (
      <>
        <article
          className={`res-card res-card-compact ${isPlaying ? 'is-playing' : ''} ${!isEnabled ? 'is-disabled-card' : ''}`}
          onContextMenu={handleContextMenu}
        >
        <button type="button" className="res-card-main" data-rail-primary aria-label={`Open details for ${resource.name}`} {...primaryMenuProps} />
        <div className="res-compact-media" style={{ '--card-hue': hue } as React.CSSProperties}>
          {(!resolvedSrc || imgFailed || !imgLoaded) && (
            <div className="res-compact-fallback">
              <Icon name={iconName} size={22} />
            </div>
          )}
          {resolvedSrc && !imgFailed && (
            <img
              src={resolvedSrc}
              alt=""
              className={`res-compact-img ${isLogo ? 'res-compact-img-contain' : ''}`}
              style={imgLoaded ? undefined : { opacity: 0, position: 'absolute', inset: 0 }}
              loading="lazy"
              onLoad={() => setImgLoaded(true)}
              onError={() => setImgFailed(true)}
            />
          )}
          {isPlaying && <span className="res-compact-live-dot" aria-hidden="true" />}
          {!isEnabled && <span className="res-compact-disabled-pill">Off</span>}
        </div>

        <div className="res-compact-body">
          <div className="res-compact-header">
            <h3 className="res-compact-title" title={resource.name}>{resource.name}</h3>
            {resource.country && <span className="res-compact-country">{resource.country}</span>}
          </div>
          <div className="res-compact-meta">
            <span className="res-role-pill-inline">{roleLabel}</span>
          </div>
        </div>

        <div className="res-compact-actions">
          {isPlayable && onPlay && isEnabled && (
            <button
              type="button"
              className={`res-compact-play-btn ${isPlaying ? 'is-active' : ''}`}
              onClick={(e) => {
                e.stopPropagation()
                onPlay(resource)
              }}
              aria-label={isPlaying ? 'Pause' : 'Play stream'}
              title={isPlaying ? 'Currently playing' : 'Play stream'}
            >
              <Icon name={isPlaying ? 'pause' : 'play'} size={16} />
            </button>
          )}

          {inLibrary && onToggleEnabled && (
            <button
              type="button"
              className={`res-compact-toggle-btn ${isEnabled ? 'is-on' : 'is-off'}`}
              onClick={(e) => {
                e.stopPropagation()
                runSavedChange(onToggleEnabled)
              }}
              role="switch"
              aria-checked={isEnabled}
              aria-label={`Enable ${resource.name}`}
              title={isEnabled ? 'Source enabled in Kinora: click to disable' : 'Source disabled: click to enable'}
            >
              <span className="res-switch-track"><span className="res-switch-thumb" /></span>
            </button>
          )}

          <button
            type="button"
            className={`res-card-fav-btn res-compact-fav ${isFavourite ? 'is-fav' : ''}`}
            onClick={(e) => {
              e.stopPropagation()
              runSavedChange(onToggleFavourite)
            }}
            aria-pressed={isFavourite}
            aria-label={isFavourite ? 'Remove from favourites' : 'Add to favourites'}
            title={isFavourite ? 'Favourited' : 'Add to favourites'}
          >
            <Icon name="heart" size={15} />
          </button>

          <button
            type="button"
            className={`res-compact-add-btn ${inLibrary ? 'in-lib' : ''}`}
            onClick={(e) => {
              e.stopPropagation()
              runSavedChange(onToggleLibrary)
            }}
            aria-pressed={inLibrary}
            title={inLibrary ? 'Saved in personal library' : 'Save to My Sources'}
          >
            <Icon name={inLibrary ? 'check' : 'plus'} size={14} />
          </button>
        </div>
      </article>
      {contextMenu}
    </>
    )
  }

  // STANDARD VARIANTS: square (podcasts/music), poster (audiobooks/books), wide (documentaries/video/etc.)
  return (
    <>
      <article
        className={`res-card res-card-${computedVariant} ${!isEnabled ? 'is-disabled-card' : ''}`}
        onContextMenu={handleContextMenu}
      >
      <button type="button" className="res-card-main" data-rail-primary aria-label={`Open details for ${resource.name}`} {...primaryMenuProps} />
      {/* Visual Header / Artwork Tile */}
      <div className={`res-card-media res-media-${computedVariant}`} style={{ '--card-hue': hue } as React.CSSProperties}>
        {(!resolvedSrc || imgFailed || !imgLoaded) && (
          <div className="res-card-cinematic-fallback">
            <div className="res-card-fallback-glow" />
            <div className="res-card-fallback-watermark" aria-hidden="true">
              <Icon name={iconName} size={computedVariant === 'poster' ? 68 : 54} />
            </div>
            <div className="res-card-fallback-content">
              <span className="res-card-fallback-monogram" aria-hidden="true">{monogram}</span>
              <span className="res-card-fallback-cat">{resource.category.replace(/-/g, ' ').toUpperCase()}</span>
            </div>
          </div>
        )}
        {resolvedSrc && !imgFailed && (
          <img
            src={resolvedSrc}
            alt=""
            className={`res-card-img ${isLogo ? 'res-img-contain' : 'res-img-cover'}`}
            style={imgLoaded ? undefined : { opacity: 0, position: 'absolute', inset: 0 }}
            loading="lazy"
            onLoad={() => setImgLoaded(true)}
            onError={() => setImgFailed(true)}
          />
        )}

        {/* Essential format & status badge only */}
        <div className="res-card-badges">
          {!isEnabled && (
            <span className="res-status-pill res-pill-disabled" title="Source is currently disabled">
              <span className="res-status-dot" aria-hidden="true" />
              Disabled
            </span>
          )}
          <span className="res-cap-pill" title={capability.description}>
            <Icon name={capability.icon} size={11} />
            <span>{roleLabel}</span>
          </span>
        </div>

        {/* Top-right Favourite action */}
        <button
          type="button"
          className={`res-card-fav-btn ${isFavourite ? 'is-fav' : ''}`}
          onClick={(e) => {
            e.stopPropagation()
            runSavedChange(onToggleFavourite)
          }}
          aria-pressed={isFavourite}
            aria-label={isFavourite ? 'Remove from favourites' : 'Add to favourites'}
          title={isFavourite ? 'Favourited' : 'Add to favourites'}
        >
          <Icon name="heart" size={16} />
        </button>

        {/* Play overlay if stream is directly playable */}
        {isPlayable && onPlay && isEnabled && (
          <button
            type="button"
            className={`res-card-play-btn ${isPlaying ? 'is-active' : ''}`}
            onClick={(e) => {
              e.stopPropagation()
              onPlay(resource)
            }}
            aria-label={isPlaying ? 'Pause' : 'Play stream'}
            title={isPlaying ? 'Currently playing' : 'Play live'}
          >
            <Icon name={isPlaying ? 'pause' : 'play'} size={20} />
          </button>
        )}
      </div>

      {/* Card Content */}
      <div className="res-card-body">
        <div className="res-card-meta-top">
          <span className="res-card-provider">{cataloguePublisherLabel(resource)}</span>
          {resource.country && <span className="res-card-country">{resource.country}</span>}
        </div>

        <h3 className="res-card-name" title={resource.name}>{resource.name}</h3>
        <p className="res-card-desc">{resource.description}</p>

        {/* Tags / Subcategory */}
        <div className="res-card-tags">
          <span className="res-tag res-tag-category">{resource.subcategory.replace(/-/g, ' ')}</span>
          {resource.channelCount !== undefined && <span className="res-tag res-tag-channels">{resource.channelCount} {resource.channelCount === 1 ? 'channel' : 'channels'}</span>}
        </div>

        {/* Card Footer Actions */}
        <div className="res-card-foot">
          {inLibrary && onToggleEnabled && (
            <button
              type="button"
              className={`res-toggle-btn ${isEnabled ? 'is-on' : 'is-off'}`}
              onClick={(e) => {
                e.stopPropagation()
                runSavedChange(onToggleEnabled)
              }}
              role="switch"
              aria-checked={isEnabled}
              aria-label={`Enable ${resource.name}`}
              title={isEnabled ? 'Source active in Kinora: click to disable' : 'Source disabled: click to enable'}
            >
              <span className="res-switch-track"><span className="res-switch-thumb" /></span>
              <span>{isEnabled ? 'Active' : 'Disabled'}</span>
            </button>
          )}

          <button
            type="button"
            className={`res-action-btn ${inLibrary ? 'res-in-lib' : ''}`}
            onClick={(e) => {
              e.stopPropagation()
              runSavedChange(onToggleLibrary)
            }}
            aria-pressed={inLibrary}
            title={inLibrary ? 'Saved in personal library' : 'Save to My Sources'}
          >
            <Icon name={inLibrary ? 'check' : 'plus'} size={14} />
            <span>{inLibrary ? 'Saved' : 'Add Source'}</span>
          </button>

          <button
            type="button"
            className="res-details-btn"
            onClick={(e) => {
              e.stopPropagation()
              onOpenDetails()
            }}
            title="Inspect resource verification and endpoint details"
          >
            <Icon name="info" size={14} />
            <span>Details</span>
          </button>
        </div>
      </div>
    </article>
    {contextMenu}
  </>
  )
}
