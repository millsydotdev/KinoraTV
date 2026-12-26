import { findStalkerVodItem, getStalkerRevision, subscribeStalkerRevision } from '../lib/stalker'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useCallback, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { Channel, Programme } from '../data/types'
import { clock } from '../lib/time'
import { loadXtreamArtwork, loadXtreamArtworkReceipt, retryXtreamArtwork, isTypedXtreamArtworkHandle, type OwnedXtreamArtworkReceipt, xtreamArtworkContentId, xtreamArtworkRouteContentId, xtreamArtworkRefContentId, ownedXtreamArtworkKeyForRef } from '../lib/native'
import { clientSyncManager } from '../lib/clientSync'
import { isPairedArtworkContentId, pairedArtworkIdentity } from '../lib/pairedXtreamArtwork'
import { cleanChannelTitle } from '../state/playlists'
import { Icon, type IconName } from './Icon'
import { Art, ChannelMark, ProgressBar, ProgrammeArt, type RenderedArtwork } from './ui'
import { StoreContext, useStore } from '../state/store'
import { useUniversalPlayback } from '../state/playbackContext'
import { useToast } from './Toast'
import { useSavedMembershipAction } from './useSavedMembershipAction'
import { useMenuClipboardAction } from '../lib/useMenuClipboardAction'
import { ContextMenu, type ContextMenuItem } from './design-system/ContextMenu'
import { CollectionDialog } from './CollectionDialog'
import { ArtworkDiagnosticsModal } from './ArtworkDiagnosticsModal'
import { type ArtworkType } from '../data/artworkEngine'
import { TechnicalBadge, type TechnicalFormat } from './TechnicalBadges'
import { useArtwork } from '../lib/useArtwork'
import { useLocalEpisodeStill } from '../lib/useLocalEpisodeStill'
import { toCustomArtworkType } from '../lib/artworkResolver'
import { getArtworkSourcePreference, loadMetadataConfig } from '../data/metadataProviders'
import { resolve } from '../data/refs'
import { getCustomArtwork } from '../state/customArtwork'
import { useLocalMedia } from '../state/localMedia'
import { useSampleEpisodeArtwork } from '../lib/sampleEpisodeArtwork'

export function useCardContextMenu(to: string, title: string, itemRef?: string, onDismiss?: () => void) {
  const store = useStore()
  const toast = useToast()
  const membership = useSavedMembershipAction()
  const navigate = useNavigate()
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null)
  const location = useLocation()
  const clipboard=useMenuClipboardAction(JSON.stringify([location.key,to,title,itemRef]),menuPos!==null)
  const closeMenu = useCallback(() => setMenuPos(null), [])
  const [collectOpen, setCollectOpen] = useState(false)
  const [diagOpen, setDiagOpen] = useState(false)
  const touchTimerRef = useRef<number | null>(null)
  const suppressClickTimerRef = useRef<number | null>(null)
  const suppressClickRef = useRef(false)
  const touchStartRef = useRef<{ x: number; y: number } | null>(null)
  const menuOwnerRef = useRef<HTMLElement | null>(null)

  const clearTouchTimer = useCallback(() => {
    if (touchTimerRef.current !== null) {
      window.clearTimeout(touchTimerRef.current)
      touchTimerRef.current = null
    }
  }, [])

  useEffect(() => () => {
    clearTouchTimer()
    if (suppressClickTimerRef.current !== null) window.clearTimeout(suppressClickTimerRef.current)
  }, [clearTouchTimer])

  let ref = itemRef
  if (!ref) {
    if (to.startsWith('/watch/')) ref = decodeURIComponent(to.slice(7))
    else if (to.startsWith('/movies/')) ref = `movie:${to.slice(8)}`
    else if (to.startsWith('/series/')) ref = `series:${to.slice(8)}`
    else if (to.startsWith('/live?channel=')) ref = `channel:${to.slice(14)}`
  }

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    menuOwnerRef.current = e.currentTarget as HTMLElement
    const trigger = e.currentTarget.getBoundingClientRect()
    setMenuPos({
      x: e.clientX || trigger.left,
      y: e.clientY || trigger.bottom,
    })
  }

  const onTouchStart = (e: React.TouchEvent) => {
    menuOwnerRef.current = e.currentTarget as HTMLElement
    if (e.touches.length !== 1) {
      clearTouchTimer()
      touchStartRef.current = null
      return
    }
    const touch = e.touches.item(0)
    if (!touch) return
    const { clientX, clientY } = touch
    touchStartRef.current = { x: clientX, y: clientY }
    clearTouchTimer()
    touchTimerRef.current = window.setTimeout(() => {
      setMenuPos({ x: clientX, y: clientY })
      suppressClickRef.current = true
      touchStartRef.current = null
      touchTimerRef.current = null
    }, 480)
  }

  const onTouchMove = (e: React.TouchEvent) => {
    const start = touchStartRef.current
    const touch = e.touches.item(0)
    if (!start || !touch) return
    if (Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 10) {
      clearTouchTimer()
      touchStartRef.current = null
    }
  }

  const onTouchEnd = () => {
    clearTouchTimer()
    touchStartRef.current = null
    if (suppressClickRef.current) {
      if (suppressClickTimerRef.current !== null) window.clearTimeout(suppressClickTimerRef.current)
      suppressClickTimerRef.current = window.setTimeout(() => {
        suppressClickRef.current = false
        suppressClickTimerRef.current = null
      }, 800)
    }
  }

  const onClickCapture = (e: React.MouseEvent) => {
    if (!suppressClickRef.current) return
    e.preventDefault()
    e.stopPropagation()
    suppressClickRef.current = false
    if (suppressClickTimerRef.current !== null) {
      window.clearTimeout(suppressClickTimerRef.current)
      suppressClickTimerRef.current = null
    }
  }

  const items: (ContextMenuItem | 'separator')[] = []
  // Generate actions from current owner/membership only while the menu is
  // open. Hundreds of closed channel cards need no route resolution or action
  // closures; collection/diagnostic dialogs retain their independent state.
  if (menuPos) {
    const inWatchlist = ref ? store.library.watchlist.includes(ref) : false
    const inFavourites = ref ? store.library.favourites.includes(ref) : false
    const isWatched = ref ? store.library.watched.includes(ref) : false
    const auxiliaryItems: (ContextMenuItem | 'separator')[] = []

    const resolved = ref ? resolve(ref, Date.now(), store.findChannel, store.programmeAt, store.demoTitles, store.findXtreamMovie, store.findXtreamSeries, store.findXtreamEpisode) : undefined
    const streamUrl = resolved?.kind === 'channel'
      ? resolved.item.streamUrl
      : resolved?.kind === 'recording' || resolved?.kind === 'catchup'
        ? resolved.streamUrl
        : resolved && (resolved.kind === 'movie' || resolved.kind === 'episode')
          ? ('streamUrl' in resolved.item ? resolved.item.streamUrl : null) || resolved.streamUrl
          : null
    const playTarget = !store.demoTitles && streamUrl && resolved ? resolved.play : null

    if (playTarget) {
      items.push({
        id: 'play',
        label: 'Watch Now',
        icon: 'play',
        run: () => navigate(playTarget),
      })
    }

    items.push({
      id: 'open',
      label: 'Open Details',
      icon: 'info',
      run: () => navigate(to),
    })

    if (ref && membership.unavailable) items.push('separator', { id: 'library-unavailable', label: 'Library unavailable', icon: 'warning', disabled: true, run: () => {} })
    if (ref && !membership.unavailable) {
      items.push('separator')
      auxiliaryItems.push({
        id: 'watched',
        label: isWatched ? 'Mark as Unwatched' : 'Mark as Watched',
        icon: 'check',
        run: () => {
          if (store.setWatched([ref!], !isWatched) === false) { toast('Could not save viewing status.'); return }
          toast(isWatched ? `Marked ${title} as unwatched` : `Marked ${title} as watched`)
        },
      })
      items.push({
        id: 'watchlist',
        label: inWatchlist ? 'Remove from Watchlist' : 'Add to Watchlist',
        icon: inWatchlist ? 'check' : 'bookmark',
        disabled: membership.unavailable || membership.isPending('watchlist', ref!),
        run: () => membership.change('watchlist', ref!, !inWatchlist,
          inWatchlist ? `Removed ${title} from watchlist` : `Added ${title} to watchlist`),
      })
      items.push({
        id: 'favourite',
        label: inFavourites ? 'Remove from Favourites' : 'Add to Favourites',
        icon: 'heart',
        disabled: membership.unavailable || membership.isPending('favourites', ref!),
        run: () => membership.change('favourites', ref!, !inFavourites,
          inFavourites ? `Removed ${title} from favourites` : `Added ${title} to favourites`),
      })
      items.push({
        id: 'collection',
        label: 'Add to Collection...',
        icon: 'folder',
        run: () => setCollectOpen(true),
        children: store.library.collections.length > 0 ? [
          ...store.library.collections.slice(0, 6).map((col) => {
            const inCol = col.items.includes(ref!)
            return {
              id: `collection-${col.id}`,
              label: inCol ? `Remove from ${col.name}` : `Add to ${col.name}`,
              icon: (inCol ? 'check' : 'folder') as IconName,
              run: () => {
                const outcome = store.setCollectionMembership(col.id, col.createdAt, ref!, !inCol)
                if (outcome === 'storage') { toast('Could not save the membership change. The collection is unchanged.'); return }
                if (outcome === 'missing') { toast('This collection is no longer available.'); return }
                if (outcome !== 'saved') return
                toast(inCol ? `Removed ${title} from ${col.name}` : `Added ${title} to ${col.name}`)
              },
            }
          }),
          'separator' as const,
          {
            id: 'collection-manage',
            label: 'Manage Collections...',
            icon: 'adjustments',
            run: () => setCollectOpen(true),
          },
        ] : undefined,
      })

      if (store.library.progress[ref]) {
        items.push({
          id: 'remove-progress',
          label: 'Remove from Continue Watching',
          icon: 'close',
          run: () => {
            if (onDismiss) { onDismiss(); return }
            const savedProgress = store.library.progress[ref!]
            if (store.removeProgress(ref!) === false) { toast('Could not remove saved progress.'); return }
            toast(`Removed “${title}” from Continue Watching`, {
              label: 'Undo',
              run: () => {
                if (savedProgress) {
                  if (store.restoreProgress(ref!, savedProgress) === false) { toast('Could not restore saved progress.'); return }
                  toast(`Restored “${title}” to Continue Watching`)
                }
              },
            })
          },
        })
      }
    }

    if (auxiliaryItems.length) auxiliaryItems.push('separator')
    auxiliaryItems.push({
      id: 'copy-link',
      label: clipboard.busy ? 'Clipboard busy (wait)' : 'Copy Link',
      disabled:clipboard.busy,
      icon: 'link',
      run: () => {
        void clipboard.copy(`${window.location.origin}${to}`,()=>toast('Copy in progress…'),copied=>toast(copied ? `Copied link to ${title}` : 'Could not access clipboard'))
      },
    })
    auxiliaryItems.push({
      id: 'copy',
      label: clipboard.busy ? 'Clipboard busy (wait)' : 'Copy Title',
      disabled:clipboard.busy,
      icon: 'edit',
      run: () => {
        void clipboard.copy(title,()=>toast('Copy in progress…'),copied=>toast(copied ? `Copied “${title}”` : 'Could not access clipboard'))
      },
    })
    auxiliaryItems.push({
      id: 'diagnostics',
      label: 'Artwork Details and Diagnostics...',
      icon: 'film',
      run: () => setDiagOpen(true),
    })

    items.push('separator', { id: 'more-actions', label: 'More actions', icon: 'more', children: auxiliaryItems })
  }

  return {
    onContextMenu,
    touchProps: {
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel: onTouchEnd,
      onClickCapture,
    },
    menu: (
      <>
        {menuPos && (
          <ContextMenu
            open={!!menuPos}
            x={menuPos.x}
            y={menuPos.y}
            items={items}
            onClose={closeMenu}
            header={<strong>{title}</strong>}
            mediaCardLabel={`Options for ${title}`}
            portalContainer={menuOwnerRef.current?.closest('dialog[open]') as HTMLElement | null}
          />
        )}
        {collectOpen && ref && !membership.unavailable && (
          <CollectionDialog
            open={collectOpen}
            onClose={() => setCollectOpen(false)}
            itemRef={ref}
            itemTitle={title}
          />
        )}
        {diagOpen && (
          <ArtworkDiagnosticsModal
            open={diagOpen}
            onClose={() => setDiagOpen(false)}
            itemRef={ref}
            title={title}
          />
        )}
      </>
    ),
  }
}

/** Poster card: clean 2:3 artwork with optional caption underneath. */
const noStalkerCardSubscription=()=>()=>{}
const noStalkerCardRevision=()=>0
export function useStalkerCardPoster(ref:string|undefined):string|null|undefined {
  const stalker=Boolean(ref?.startsWith('movie:stalker:'))
  const readStalkerRevision=stalker?getStalkerRevision:noStalkerCardRevision
  useSyncExternalStore(stalker?subscribeStalkerRevision:noStalkerCardSubscription,readStalkerRevision,readStalkerRevision)
  return stalker?findStalkerVodItem(ref!.slice('movie:stalker:'.length))?.poster:undefined
}

export function artworkRefFromDetailRoute(to: string): string | undefined {
  const watch=to.match(/^\/watch\/([^?#]+)(?:[?#].*)?$/)
  if(watch){
    try {
      const ref=decodeURIComponent(watch[1]!)
      return ref.startsWith('movie:stalker:')?ref:undefined
    }catch{return undefined}
  }
  const match = to.match(/^\/(movies|series)\/([^?#]+)(?:[?#].*)?$/)
  if (!match) return undefined
  try {
    const decoded = decodeURIComponent(match[2]!)
    if (/^(movie|series|local-movie|local-series|episode|local-episode):/.test(decoded)) return decoded
    return `${match[1] === 'movies' ? 'movie' : 'series'}:${decoded}`
  } catch { return undefined }
}

export function PosterCard({ to, title, art, posterUrl, artworkKey, focus = 50, line, flag, badges, year, imdbId, itemRef, navigationId, localMedia, hideCaption = false, compactRow = false }: {
  to: string; title: string; art?: string; posterUrl?: string; artworkKey?: string; focus?: number; line?: string; flag?: ReactNode; badges?: TechnicalFormat[]; year?: number | null; imdbId?: string | null; itemRef?: string; navigationId?: string; localMedia?: { id: string; artworkPath: string | null }; hideCaption?: boolean; compactRow?: boolean
}) {
  const { onContextMenu, touchProps, menu } = useCardContextMenu(to, title, itemRef)
  const routeOwner=artworkRefFromDetailRoute(to)
  const resolvedId = routeOwner&&(routeOwner.startsWith('movie:stalker:')||itemRef?.startsWith('movie:stalker:')||isPairedArtworkContentId(routeOwner))?routeOwner:itemRef || routeOwner
  const stalkerCard=Boolean(resolvedId?.startsWith('movie:stalker:'))
  const stalkerPoster=useStalkerCardPoster(resolvedId)
  const paired=isPairedArtworkContentId(resolvedId)
  const localOwner = resolvedId?.match(/^local-(?:movie|series|episode):(.+)$/)?.[1]
  const localEpisode = Boolean(localOwner && resolvedId?.startsWith('local-episode:'))
  const isSeries = localOwner ? resolvedId?.startsWith('local-series:') || localEpisode : to.startsWith('/series') || Boolean(itemRef?.startsWith('series:'))
  const artType: ArtworkType = localEpisode ? 'episode-still' : isSeries ? 'series-poster' : 'movie-poster'
  const { catalogueRevision, catalogueStatus } = useLocalMedia()
  const localCatalogueKey = catalogueStatus === 'ready' ? catalogueRevision : catalogueStatus
  const resolved = useArtwork({
    contentId: paired?undefined:resolvedId,
    title:paired?'':title,
    autoEnrich:!paired && !localOwner && !stalkerCard,
    type: artType,
    providerArt: stalkerCard ? stalkerPoster : paired || localOwner ? undefined : posterUrl || art,
    localMediaId: localOwner,
    localArt: localOwner ? (localMedia ? (localMedia.id === localOwner ? localMedia.artworkPath : undefined) : art) : undefined,
    localCatalogueKey: localOwner ? localCatalogueKey : undefined,
    imdbId:paired?undefined:imdbId,
    year,
  })
  const effectiveArt = stalkerCard ? (stalkerPoster || '') : resolved.src || ''
  return (
    <>
      <Link to={to} className={compactRow ? 'card card-poster material-surface' : 'card card-poster'} data-material-surface={compactRow ? 'mediaCard' : undefined} data-rail-primary data-nav-id={navigationId} aria-label={line ? `${title}, ${line}` : title} onContextMenu={onContextMenu} {...touchProps}>
        {flag && <span className="card-flag">{flag}</span>}
        {badges && badges.length > 0 && (
          <span className="card-poster-badges force-dark">
            {badges.map((b) => (
              <TechnicalBadge key={b} format={b} compact />
            ))}
          </span>
        )}
        {!stalkerCard && !localOwner && (artworkKey || paired) ? (
          <XtreamArt artworkKey={artworkKey} alt={title} contentId={resolvedId} artType={artType} className="card-media" fallbackTitle={title} fallbackYear={year} fallbackIcon={isSeries ? 'series' : 'film'} />
        ) : (
          <Art
            src={effectiveArt}
            alt={title}
            contentId={resolvedId || to}
            artworkType={toCustomArtworkType(artType)}
            candidateSrcs={stalkerCard?undefined:resolved.candidateSrcs}
            requireLandscapeStill={localEpisode}
            posterFallbackSources={localOwner ? [] : undefined}
            artworkGeneration={localOwner ? localCatalogueKey : undefined}
            artworkChecking={localOwner ? resolved.localArtworkChecking : undefined}
            focus={focus}
            fitMode={localEpisode ? 'backdrop' : 'poster'}
            className="card-media"
            fallbackIcon={isSeries ? 'series' : 'film'}
            fallbackYear={year}
          />
        )}
        {!hideCaption && (
          <span className={compactRow ? 'card-caption' : 'card-caption material-surface'} data-material-surface={compactRow ? undefined : 'mediaCard'} aria-hidden="true">
            <strong title={title}>{title}</strong>
            {line && <span title={line}>{line}</span>}
          </span>
        )}
      </Link>
      {menu}
    </>
  )
}

/** Provider art is fetched by Rust only when the poster nears the viewport; falls back to custom/metadata artwork when missing or preferred. */
interface XtreamArtProps {
  artworkKey?: string | null
  fallbackArtworkKey?: string | null
  primaryIsPosterFallback?: boolean
  alt?: string
  className?: string
  eager?: boolean
  fallbackTitle?: string
  fallbackYear?: number | null
  fallbackIcon?: IconName
  contentId?: string
  artType?: ArtworkType
  autoEnrich?: boolean
  allowMetadataFallback?: boolean
  onArtworkRole?: (role: string | undefined) => void
  /** Explicit detail-only portal target; undefined forbids network retry. */
  retryControlTarget?: HTMLElement | null
}

function artworkOwnerKey(props:XtreamArtProps) {
  return JSON.stringify([props.contentId,props.artworkKey,props.fallbackArtworkKey,props.artType??props.fallbackIcon,props.primaryIsPosterFallback,props.allowMetadataFallback])
}
const subscribePairedArtwork=(notify:()=>void)=>clientSyncManager.subscribe(notify)
const readPairedArtworkRevision=()=>clientSyncManager.getPairedArtworkRevision()
function PairedXtreamArt(props:XtreamArtProps) {
  const revision=useSyncExternalStore(subscribePairedArtwork,readPairedArtworkRevision,readPairedArtworkRevision)
  const contentId=props.contentId
  const fetchArtwork=useCallback((key:string)=>{
    const identity=pairedArtworkIdentity(contentId)
    return identity?clientSyncManager.fetchPairedMediaArtwork(identity,key):Promise.resolve(null)
  },[contentId,revision])
  // A reconnect or media snapshot is a different owner, even for the same ID/key.
  return <XtreamArtwork key={JSON.stringify([revision,artworkOwnerKey(props)])} {...props} loadArtwork={fetchArtwork} pairedArtwork />
}
export function XtreamArt(props: XtreamArtProps) {
  // Reserved paired routes cannot silently use the unrelated local provider cache.
  if(isPairedArtworkContentId(props.contentId))return <PairedXtreamArt {...props}/>
  return <XtreamArtwork key={artworkOwnerKey(props)} {...props} />
}

function XtreamArtwork({
  artworkKey,
  fallbackArtworkKey,
  primaryIsPosterFallback = false,
  alt = '',
  className = '',
  eager = false,
  fallbackTitle,
  fallbackYear,
  fallbackIcon = 'film',
  contentId,
  artType,
  autoEnrich = true,
  allowMetadataFallback = true,
  onArtworkRole,
  retryControlTarget,
  loadArtwork = loadXtreamArtwork,
  pairedArtwork = false,
}: XtreamArtProps & {loadArtwork?:(key:string)=>Promise<string|null>;pairedArtwork?:boolean}) {
  const artRef = useRef<HTMLDivElement>(null)
  const [art, setArt] = useState('')
  const [failed, setFailed] = useState(false)
  const [usedPosterFallback,setUsedPosterFallback]=useState(false)
  const [retryPosterAfterDecode,setRetryPosterAfterDecode]=useState(false)
  const [nativeReceipt, setNativeReceipt] = useState<OwnedXtreamArtworkReceipt | null>(null)
  const [sourceFallbackContext, setSourceFallbackContext] = useState<string | null>(null)
  const [failedReceipt, setFailedReceipt] = useState<OwnedXtreamArtworkReceipt | null>(null)
  const [manual, setManual] = useState<{ artwork: OwnedXtreamArtworkReceipt; status: 'replaced' | 'changed'; attempt: number; context: string; target: HTMLElement } | null>(null)
  const [manualDecoded, setManualDecoded] = useState<{ attempt: number; result: Extract<RenderedArtwork, {status:'loaded'}> } | null>(null)
  const [retryFeedback, setRetryFeedback] = useState<{ state: 'pending' | 'checking' | 'recovered' | 'changed' | 'refused' | 'retired'; message: string } | null>(null)
  const retryEnabled = !pairedArtwork && retryControlTarget !== undefined
  const retryGeneration = useRef(0)
  const retryAlive = useRef(false)
  const retryBusy = useRef(false)
  useEffect(() => {
    retryAlive.current = true
    return () => { retryAlive.current = false; retryGeneration.current++; retryBusy.current = false }
  }, [])
  const ownerId = xtreamArtworkRefContentId(contentId) ?? contentId
  const effectiveTitle = fallbackTitle || alt
  const resolvedType: ArtworkType = artType ?? (fallbackIcon === 'series' ? 'series-poster' : 'movie-poster')
  const expectedRole = (key: string): 'backdrop' | 'poster' | null => {
    if (key === artworkKey) return resolvedType.includes('backdrop') && !primaryIsPosterFallback ? 'backdrop' : 'poster'
    return key === fallbackArtworkKey && resolvedType.includes('backdrop') ? 'poster' : null
  }
  const canReceipt = (key: string) => retryEnabled && isTypedXtreamArtworkHandle(key) &&
    xtreamArtworkContentId(key) === ownerId && expectedRole(key) !== null &&
    key.split(':')[3] === expectedRole(key)
  const permittedLegacy = (key: string) => /^xtream:(?:vod|series|episode|live):[A-Za-z0-9_-]{1,128}$/.test(key) || (expectedRole(key) === 'poster' && key === ownerId?.slice(3))

  const enriched = useArtwork({
    contentId: pairedArtwork ? undefined : contentId || xtreamArtworkContentId(artworkKey),
    title: pairedArtwork || !allowMetadataFallback ? '' : effectiveTitle,
    type: resolvedType,
    year: fallbackYear,
    autoEnrich:!pairedArtwork && allowMetadataFallback && autoEnrich,
  })
  // Xtream has no local artwork tier: local-first also falls through to
  // admitted metadata before native provider artwork.
  const preferMetadata = getArtworkSourcePreference(loadMetadataConfig().artworkSourcePreference) !== 'provider-first'

  useEffect(() => {
    let active = true
    setFailed(false)
    setUsedPosterFallback(false)
    if (retryPosterAfterDecode) { setArt(''); setNativeReceipt(null) }
    if (!artworkKey) {
      setFailed(true)
      return () => { active = false }
    }
    const load = () => {
      void (async () => {
        const read = async (key: string) => {
          if (canReceipt(key)) {
            const receipt = await loadXtreamArtworkReceipt(key)
            return { src: receipt?.dataUrl ?? null, receipt }
          }
          // Never let a wrong-owner/role or malformed typed key fall through
          // to a compatibility loader on a retry-enabled detail surface.
          if (retryEnabled && (/:poster:|:backdrop:/.test(key) || !permittedLegacy(key))) return { src: null, receipt: null }
          return { src: await loadArtwork(key), receipt: null }
        }
        const image = retryPosterAfterDecode ? null : await read(artworkKey)
        if (!active) return
        if (image?.src) {
          setArt(image.src); setNativeReceipt(image.receipt)
          if (resolvedType.includes('backdrop') && /:poster:[0-9a-f]{24}$/.test(artworkKey)) setUsedPosterFallback(true)
          return
        }
        if (fallbackArtworkKey && fallbackArtworkKey !== artworkKey) {
          const poster = await read(fallbackArtworkKey)
          if (!active) return
          if (poster.src) { setArt(poster.src); setNativeReceipt(poster.receipt); setUsedPosterFallback(true); return }
        }
        setFailed(true)
      })()
    }
    if (eager || typeof IntersectionObserver === 'undefined' || !artRef.current) load()
    else {
      const observer = new IntersectionObserver(([entry]) => {
        if (entry?.isIntersecting) { observer.disconnect(); load() }
      }, { rootMargin: '160px' })
      observer.observe(artRef.current)
      return () => { active = false; observer.disconnect() }
    }
    return () => { active = false }
  }, [artworkKey, fallbackArtworkKey, eager, retryPosterAfterDecode,loadArtwork,pairedArtwork,resolvedType,retryEnabled,ownerId,primaryIsPosterFallback])

  // Only admitted external metadata participates; an imported title never
  // inherits demo art. Keep the exact owning source after higher candidates
  // so an undecodable custom/metadata image cannot mask a valid provider image.
  const customRole = toCustomArtworkType(resolvedType)
  const customSrc = pairedArtwork || !customRole ? undefined : getCustomArtwork(contentId || xtreamArtworkContentId(artworkKey) || '', customRole)?.dataUrl
  const metadataSources = pairedArtwork || !allowMetadataFallback ? [] :
    enriched.candidateDetails?.filter(candidate => candidate.provider === 'metadata').map(candidate => candidate.src) ??
    (enriched.provider === 'metadata' && enriched.src ? [enriched.src] : [])
  const sourceSrc = art && !failed ? art : ''
  const higherSources = [customSrc, ...(preferMetadata ? metadataSources : [])].filter((value): value is string => Boolean(value))
  const orderedSources = [...new Set([...higherSources, sourceSrc, ...metadataSources].filter(Boolean))]
  const displaySrc = orderedSources[0] || ''
  const overrideSrc = higherSources[0] || null
  const retryContextKey = JSON.stringify([contentId, artworkKey, fallbackArtworkKey, higherSources, metadataSources, preferMetadata, retryEnabled])
  const sourceAfterOverride = sourceFallbackContext === retryContextKey
  const currentRetryContext = useRef(retryContextKey)
  currentRetryContext.current = retryContextKey
  const latestRetryTarget = useRef(retryControlTarget)
  latestRetryTarget.current = retryControlTarget
  const effectiveManual = (!overrideSrc || sourceAfterOverride) && manual?.context === retryContextKey && manual.target === retryControlTarget && manual.target.isConnected ? manual : null
  const confirmedManual = effectiveManual && manualDecoded?.attempt === effectiveManual.attempt ? manualDecoded.result : null
  const retryAllowed = retryEnabled && (!overrideSrc || sourceAfterOverride)
  const failedCurrent = retryAllowed && failedReceipt && canReceipt(failedReceipt.artworkKey) ? failedReceipt : null
  const clearAttempt = () => { retryGeneration.current++; retryBusy.current = false }
  const previousRetryContext = useRef(retryContextKey)
  const previousRetryTarget = useRef(retryControlTarget)
  useEffect(() => {
    const contextChanged = previousRetryContext.current !== retryContextKey
    const changed = contextChanged || previousRetryTarget.current !== retryControlTarget
    previousRetryContext.current = retryContextKey
    previousRetryTarget.current = retryControlTarget
    // If a custom/metadata candidate becomes authoritative while a retry is
    // pending, ignore the native response rather than replacing that artwork.
    if (!retryAllowed) {
      clearAttempt()
      setManual(null); setManualDecoded(null); setRetryFeedback(null); setFailedReceipt(null); setSourceFallbackContext(null)
    } else if (changed) {
      // A portal handoff can retire a completed visible candidate as well as
      // a pending one. Its feedback must never outlive the exact display.
      clearAttempt(); setManual(null); setManualDecoded(null); setRetryFeedback(null)
      if (contextChanged) { setFailedReceipt(null); setSourceFallbackContext(null) }
    }
  }, [retryAllowed, retryContextKey, retryControlTarget])
  const retryOwned = async (event: React.MouseEvent<HTMLButtonElement>) => {
    const target = latestRetryTarget.current
    if (!event.nativeEvent.isTrusted || !target?.isConnected || target !== retryControlTarget ||
        !event.currentTarget.isConnected || !target.contains(event.currentTarget) ||
        !failedCurrent || retryBusy.current || retryFeedback?.state === 'retired') return
    retryBusy.current = true
    const attempt = ++retryGeneration.current, context = currentRetryContext.current
    const current = () => retryAlive.current && target.isConnected && latestRetryTarget.current === target && attempt === retryGeneration.current && context === currentRetryContext.current
    const refuse = (message: string, state: 'refused' | 'retired' = 'refused') => {
      if (!current()) return
      retryBusy.current = false
      setRetryFeedback({ state, message })
    }
    setRetryFeedback({ state: 'pending', message: 'Retrying provider artwork' })
    const result = await retryXtreamArtwork(failedCurrent.artworkKey, failedCurrent.sha256)
    if (!current()) return
    if (result.status !== 'replaced' && result.status !== 'changed') {
      refuse(result.status === 'same-bytes' ? 'The provider returned the same undecodable artwork.'
        : result.status === 'owner-retired' || result.status === 'missing' ? 'This artwork receipt is no longer current. Refresh the source.'
          : result.status === 'recovery-required' ? 'Artwork storage could not confirm recovery. Refresh the source.'
            : 'Could not retry the provider artwork. Try again.', result.status === 'owner-retired' || result.status === 'missing' || result.status === 'recovery-required' ? 'retired' : 'refused')
      return
    }
    if (!canReceipt(result.artwork.artworkKey) || result.artwork.artworkKey !== failedCurrent.artworkKey) {
      refuse('The replacement artwork did not match this owner.'); return
    }
    setRetryFeedback({ state: 'checking', message: 'Checking replacement artwork' })
    // Keep the old decoded art mounted. The candidate layer itself must
    // provide its own exact intrinsic decoder receipt before it is revealed.
    setManualDecoded(null)
    setManual({ artwork: result.artwork, status: result.status, attempt, context, target })
  }

  useEffect(() => {
    if (!effectiveManual || confirmedManual) return
    const attempt = effectiveManual.attempt
    const timer = window.setTimeout(() => {
      if (!retryAlive.current || retryGeneration.current !== attempt || currentRetryContext.current !== effectiveManual.context) return
      retryGeneration.current++
      retryBusy.current = false
      setManual(null); setManualDecoded(null)
      setRetryFeedback({ state: 'refused', message: 'The replacement did not confirm decoding. Try again.' })
    }, 15000)
    return () => clearTimeout(timer)
  }, [effectiveManual, confirmedManual])

  const renderKey = JSON.stringify([contentId, artworkKey, fallbackArtworkKey, resolvedType, displaySrc, art,
    usedPosterFallback, primaryIsPosterFallback, overrideSrc, orderedSources, allowMetadataFallback, Boolean(confirmedManual)])
  const renderRequest = useMemo(() => ({ key: renderKey }), [renderKey])
  const [decoded, setDecoded] = useState<{ request: { key: string }; result: RenderedArtwork } | null>(null)
  const activeRenderRequest = useRef(renderRequest)
  activeRenderRequest.current = renderRequest
  const rememberDecoded = useCallback((result: RenderedArtwork) => {
    if (activeRenderRequest.current === renderRequest) setDecoded({ request: renderRequest, result })
  }, [renderRequest])
  const rememberedManual = useRef(effectiveManual)
  rememberedManual.current = effectiveManual
  const rememberManual = useCallback((result: RenderedArtwork) => {
    if (!retryAlive.current || !effectiveManual || rememberedManual.current !== effectiveManual ||
        effectiveManual.attempt !== retryGeneration.current || currentRetryContext.current !== effectiveManual.context ||
        latestRetryTarget.current !== effectiveManual.target || !effectiveManual.target.isConnected || !retryBusy.current ||
        result.status !== 'loaded' || result.sourceUrl !== effectiveManual.artwork.dataUrl || !result.width || !result.height) return
    retryBusy.current = false
    setManualDecoded({ attempt: effectiveManual.attempt, result })
    setFailedReceipt(null)
    setRetryFeedback({ state: effectiveManual.status === 'changed' ? 'changed' : 'recovered',
      message: effectiveManual.status === 'changed' ? 'Updated artwork decoded' : 'Artwork recovered' })
  }, [effectiveManual])
  const baseRendered = decoded && decoded.request === renderRequest ? decoded.result : null
  const rendered = confirmedManual ?? baseRendered
  const isPortrait = rendered?.status === 'loaded' && rendered.height > rendered.width * 1.05
  const actualPosterFallback = rendered?.status === 'loaded' && resolvedType.includes('backdrop') &&
    (confirmedManual ? /:poster:[0-9a-f]{24}$/.test(effectiveManual!.artwork.artworkKey)
      : rendered.sourceUrl === art && !higherSources.includes(rendered.sourceUrl) && (usedPosterFallback || primaryIsPosterFallback))
  const checkingPoster = !confirmedManual && retryPosterAfterDecode && !usedPosterFallback && !failed
  const renderedRole = checkingPoster ? 'artwork-loading' : rendered?.status === 'loaded' ? (actualPosterFallback ? (isPortrait ? 'source-portrait-fallback' : 'source-poster-fallback') : resolvedType)
    : rendered?.status === 'unavailable' || (!displaySrc && (failed || !artworkKey)) ? 'artwork-unavailable' : 'artwork-loading'
  useEffect(() => { onArtworkRole?.(renderedRole) }, [renderedRole, onArtworkRole])
  const isArtworkPending = renderedRole === 'artwork-loading'
  const isEpisodeArtPending = resolvedType === 'episode-still' && isArtworkPending
  // A native image receipt is not a decoded still. After all candidate decoders
  // refuse their bytes, use the same explicit unavailable presentation as a
  // missing native image rather than leaving the generic Art placeholder.
  const isEpisodeArtUnavailable = resolvedType === 'episode-still' && renderedRole === 'artwork-unavailable'
  const emptyArtLabel = isArtworkPending
    ? (alt ? `Loading artwork for ${alt}` : 'Loading artwork')
    : (alt ? `${alt}, artwork unavailable` : 'Artwork unavailable')

  const currentFeedback = previousRetryContext.current === retryContextKey && previousRetryTarget.current === retryControlTarget
    ? retryFeedback : null
  const retryFinished = currentFeedback?.state === 'recovered' || currentFeedback?.state === 'changed'
  const retryPending = currentFeedback?.state === 'pending' || currentFeedback?.state === 'checking'
  return (
    <>
    <div ref={artRef} data-artwork-request-role={resolvedType} data-artwork-role={renderedRole} className={`xtream-art ${isPortrait ? 'is-portrait' : 'is-landscape'} ${className}`}>
      {!confirmedManual && (displaySrc && !isEpisodeArtUnavailable ? (
        <>
        <Art
          key={renderKey}
          src={displaySrc}
          alt={alt}
          contentId={pairedArtwork?undefined:contentId || xtreamArtworkContentId(artworkKey)}
          artworkType={pairedArtwork?undefined:toCustomArtworkType(resolvedType)}
          candidateSrcs={orderedSources.slice(1)}
          requireLandscapeStill={resolvedType === 'episode-still'}
          fitMode={resolvedType.includes("backdrop") || resolvedType === "episode-still" ? "backdrop" : "poster"}
          eager={eager}
          fallbackIcon={fallbackIcon}
          fallbackYear={fallbackYear}
          onError={(event) => {
            if (!retryAlive.current || activeRenderRequest.current !== renderRequest || higherSources.includes(art) ||
                !event.currentTarget.isConnected || event.currentTarget.getAttribute('src') !== art) return
            const trustedFailure = event.nativeEvent.isTrusted === true
            if (retryEnabled && !trustedFailure) return
            if (trustedFailure && nativeReceipt && nativeReceipt.dataUrl === art && canReceipt(nativeReceipt.artworkKey)) {
              if (overrideSrc) setSourceFallbackContext(retryContextKey)
              setFailedReceipt(previous => previous ?? nativeReceipt)
            }
            if (!usedPosterFallback && !retryPosterAfterDecode && fallbackArtworkKey && fallbackArtworkKey !== artworkKey) setRetryPosterAfterDecode(true)
          }}
          onArtworkState={rememberDecoded}
        />
        {isEpisodeArtPending && <span className="episode-fallback-tag">Loading still</span>}
        </>
      ) : (
        <div className="xtream-art-fallback" role="img" aria-label={emptyArtLabel}>
          <div className="xtream-fallback-gradient" />
          <div className="xtream-fallback-content">
            <span className="xtream-fallback-icon"><Icon name={fallbackIcon} size={28} /></span>
            {fallbackTitle && <strong className="xtream-fallback-title">{fallbackTitle}</strong>}
            {resolvedType === 'episode-still' && (
              <span className="xtream-fallback-year">{isEpisodeArtPending ? 'Loading still' : 'Still unavailable'}</span>
            )}
            {fallbackYear != null && <span className="xtream-fallback-year">{fallbackYear}</span>}
          </div>
        </div>
      ))}
      {effectiveManual && (
        <Art key={'owned-retry-'+effectiveManual.attempt}
          src={effectiveManual.artwork.dataUrl} alt={alt}
          className={'provider-artwork-retry-layer'+(confirmedManual ? ' is-revealed' : ' is-pending')}
          ariaHidden={!confirmedManual}
          fitMode={resolvedType.includes('backdrop') || resolvedType === 'episode-still' ? 'backdrop' : 'poster'}
          eager fallbackIcon={fallbackIcon} fallbackYear={fallbackYear}
          onArtworkState={rememberManual}
          requireLandscapeStill={resolvedType === 'episode-still'}
          onStillRoleRejected={receipt=>{
            if(!retryAlive.current||rememberedManual.current!==effectiveManual||effectiveManual.attempt!==retryGeneration.current||
                currentRetryContext.current!==effectiveManual.context||latestRetryTarget.current!==effectiveManual.target||
                !effectiveManual.target.isConnected||receipt.sourceUrl!==effectiveManual.artwork.dataUrl)return
            retryGeneration.current++;retryBusy.current=false
            setManual(null);setManualDecoded(null);setFailedReceipt(null)
            setRetryFeedback({state:'retired',message:'The replacement image is not a landscape episode still. Refresh its source artwork.'})
          }}
          onError={event => {
            if (!retryAlive.current || rememberedManual.current !== effectiveManual ||
                effectiveManual.attempt !== retryGeneration.current || currentRetryContext.current !== effectiveManual.context ||
                latestRetryTarget.current !== effectiveManual.target || !effectiveManual.target.isConnected ||
                !event.nativeEvent.isTrusted || !event.currentTarget.isConnected ||
                event.currentTarget.getAttribute('src') !== effectiveManual.artwork.dataUrl) return
            retryGeneration.current++
            retryBusy.current = false
            setFailedReceipt(effectiveManual.artwork)
            setManual(null); setManualDecoded(null)
            setRetryFeedback({ state: 'refused', message: 'The replacement artwork could not be displayed.' })
          }} />
      )}
    </div>
    {retryAllowed && retryControlTarget && (failedCurrent || currentFeedback) && createPortal(
      <div className="provider-artwork-retry-control">
        <button type="button" className="btn btn-secondary provider-artwork-retry-button"
          aria-disabled={retryPending || retryFinished || currentFeedback?.state === 'retired'}
          onClick={event => { if (!retryPending && !retryFinished && currentFeedback?.state !== 'retired') void retryOwned(event) }}>
          {retryPending ? 'Retrying artwork…' : retryFinished ? 'Artwork decoded' : 'Retry provider artwork'}
        </button>
        {currentFeedback && <p role="status" aria-label="Artwork retry status">{currentFeedback.message}</p>}
      </div>, retryControlTarget)}
    </>
  )
}

/** Local media artwork loaded safely through Rust IPC (never raw filesystem paths in <img>), with external enrichment fallback. */
export function LocalMediaArt({
  mediaId,
  title,
  year,
  kind = 'movie',
  variant = 'poster',
  localArtPath,
  className = '',
  eager = false,
}: {
  mediaId: string
  title: string
  year?: number | null
  kind?: 'movie' | 'series' | 'episode'
  variant?: 'poster' | 'backdrop' | 'still'
  localArtPath?: string | null
  className?: string
  eager?: boolean
}) {
  const artType: ArtworkType =
    variant === 'still'
      ? 'episode-still'
      : variant === 'backdrop'
        ? kind === 'series'
          ? 'series-backdrop'
          : 'movie-backdrop'
        : kind === 'series'
          ? 'series-poster'
          : 'movie-poster'
  const { catalogueRevision, catalogueStatus } = useLocalMedia()
  const localCatalogueKey = catalogueStatus === 'ready' ? catalogueRevision : catalogueStatus
  const resolved = useArtwork({
    contentId: `local-${kind}:${mediaId}`,
    localMediaId: mediaId,
    localArt: localArtPath,
    localCatalogueKey,
    autoEnrich: false,
    title,
    year,
    type: artType,
  })
  return (
    <Art
      src={resolved.src || ''}
      alt={title}
      contentId={`local-${kind}:${mediaId}`}
      artworkType={toCustomArtworkType(artType)}
      candidateSrcs={resolved.candidateSrcs}
      requireLandscapeStill={variant==='still'}
      posterFallbackSources={[]}
      artworkGeneration={localCatalogueKey}
      artworkChecking={resolved.localArtworkChecking}
      eager={eager}
      className={className}
      fitMode={variant === 'poster' ? 'poster' : 'backdrop'}
      fallbackIcon={kind === 'series' || kind === 'episode' ? 'series' : 'film'}
      fallbackYear={year}
    />
  )
}

export function XtreamPosterCard({ to, title, artworkKey, line, year, flag, compactRow = false }: { to: string; title: string; artworkKey?: string | null; line?: string; year?: number | null; flag?: ReactNode; compactRow?: boolean }) {
  const isSeries = to.startsWith('/series')
  const routeOwner=artworkRefFromDetailRoute(to)
  return (
    <Link to={to} className={compactRow ? 'card card-poster material-surface' : 'card card-poster'} data-material-surface={compactRow ? 'mediaCard' : undefined} data-rail-primary aria-label={line ? `${title}, ${line}` : title}>
      {flag && <span className="card-flag">{flag}</span>}
      <XtreamArt
        artworkKey={artworkKey}
        alt={title}
        contentId={isPairedArtworkContentId(routeOwner)?routeOwner:xtreamArtworkContentId(artworkKey) ?? xtreamArtworkRouteContentId(to)}
        artType={isSeries ? 'series-poster' : 'movie-poster'}
        fallbackIcon={isSeries ? 'series' : 'film'}
        className="card-media"
        fallbackTitle={title}
        fallbackYear={year}
      />
      <span className={compactRow ? 'card-caption' : 'card-caption material-surface'} data-material-surface={compactRow ? undefined : 'mediaCard'}><strong title={title}>{title}</strong>{line && <span title={line}>{line}</span>}</span>
    </Link>
  )
}

export interface EpisodeCardProps {
  to: string
  playbackSelection?: {xtreamEpisodeSelection:string}
  seriesId: string
  seriesTitle: string
  episodeId: string
  episodeTitle: string
  seasonNumber: number
  episodeNumber: number
  stillUrl?: string
  /** Explicit local index path, including null for known missing sidecar. Never passed to <img>. */
  localArtworkPath?: string | null
  localCatalogueKey?: number | 'checking' | 'unavailable'
  sampleArtwork?: string
  artworkKey?: string | null
  seriesBackdropUrl?: string
  seriesPosterUrl?: string
  runtimeMin?: number | null
  airDate?: string | null
  synopsis?: string
  progress?: number | null
  playable?: boolean
  watched?: boolean
  isNext?: boolean
  itemRef?: string
  onToggleWatched?: () => void
  onOpenDetails?: () => void
}

function EpisodeCardStill({ id, descriptionId, episodeSources, seriesBackdropUrl, seriesPosterUrl, sampleArtwork, checkingLocal, statusTarget }: {
  id: string
  descriptionId: string
  episodeSources: string[]
  seriesBackdropUrl?: string
  seriesPosterUrl?: string
  sampleArtwork?: string
  checkingLocal?: boolean
  statusTarget: HTMLDivElement | null
}) {
  const custom = getCustomArtwork(id, 'episode-still')?.dataUrl
  const candidateKey = JSON.stringify([id, episodeSources, seriesBackdropUrl, seriesPosterUrl, sampleArtwork, custom])
  const request = useMemo(() => ({key:candidateKey}), [candidateKey])
  const [receipt, setReceipt] = useState<{request:{key:string}; result:RenderedArtwork} | null>(null)
  const rememberRendered = useCallback((result:RenderedArtwork) => setReceipt({request,result}), [request])
  const rendered = receipt && receipt.request===request ? receipt.result : {status:'loading' as const}
  const hasEpisodeSource = Boolean(custom || episodeSources.length)
  const isSeriesBackdrop = rendered.status === 'loaded' &&
    rendered.sourceUrl === seriesBackdropUrl && rendered.sourceUrl !== custom
  const isSeriesPoster = rendered.status === 'loaded' && rendered.sourceUrl === seriesPosterUrl && rendered.sourceUrl !== custom && !isSeriesBackdrop
  const isSampleArtwork = rendered.status === 'loaded' && rendered.sourceUrl === sampleArtwork && rendered.sourceUrl !== custom && !isSeriesBackdrop && !isSeriesPoster
  const checking = checkingLocal && !hasEpisodeSource
  const isUnavailable = !hasEpisodeSource || rendered.status === 'unavailable' || isSeriesBackdrop || isSeriesPoster || isSampleArtwork
  const candidates = [...episodeSources, seriesBackdropUrl, seriesPosterUrl, sampleArtwork].filter((src): src is string => Boolean(src))
  const status = checking ? <span id={descriptionId} className="episode-fallback-tag">Loading still</span> : isUnavailable
    ? <span id={descriptionId} className="episode-fallback-tag"
        title={isSeriesBackdrop ? 'Deliberate series artwork fallback' : isSeriesPoster ? 'Deliberate series poster fallback' : isSampleArtwork ? 'Decorative sample artwork, not a still from this episode' : undefined}>{isSampleArtwork ? 'Sample art · Still unavailable' : isSeriesBackdrop ? 'Series artwork · Still unavailable' : isSeriesPoster ? 'Series poster · Still unavailable' : 'Still unavailable'}</span>
    : <span id={descriptionId} hidden />
  return (
    <>
      <Art key={candidateKey} src={candidates[0] ?? ''} alt="" contentId={id}
        artworkType="episode-still" candidateSrcs={candidates}
        className="card-media episode-card-art" fallbackIcon="series" fitMode="backdrop"
        requireLandscapeStill stillFallbackSources={[seriesBackdropUrl,seriesPosterUrl,sampleArtwork].filter((src):src is string=>Boolean(src))}
        onArtworkState={rememberRendered} />
      {/* One description for the exact row; outside the clipped media control
          so compact layout can expose it at full card width. */}
      {statusTarget ? createPortal(status, statusTarget) : status}
    </>
  )
}

/**
 * Dedicated 16:9 landscape episode card with genuine still, season/episode badge,
 * progress bar, play affordance, details trigger, and deliberate series fallback.
 */
export function EpisodeCard({
  to,
  playbackSelection,
  seriesId,
  seriesTitle,
  episodeId,
  episodeTitle,
  seasonNumber,
  episodeNumber,
  stillUrl,
  localArtworkPath,
  localCatalogueKey,
  sampleArtwork,
  artworkKey,
  seriesBackdropUrl,
  seriesPosterUrl,
  runtimeMin,
  airDate,
  synopsis,
  progress,
  playable = false,
  watched = false,
  isNext = false,
  itemRef,
  onToggleWatched,
  onOpenDetails,
}: EpisodeCardProps) {
  const ref = itemRef || `episode:${seriesId}/${episodeId}`
  const { onContextMenu, touchProps, menu } = useCardContextMenu(to, episodeTitle, ref)
  const cardRef = useRef<HTMLDivElement>(null)
  const isLocal = ref === 'local-episode:' + episodeId && localArtworkPath !== undefined
  const localStill = useLocalEpisodeStill(isLocal ? episodeId : undefined, isLocal ? localArtworkPath : undefined, cardRef, localCatalogueKey)

  const resolvedEp = useArtwork({
    contentId: isLocal ? undefined : ref,
    title: isLocal ? '' : `${seriesTitle} S${seasonNumber}E${episodeNumber}`,
    type: 'episode-still',
    providerArt: isLocal ? undefined : stillUrl,
    seasonNumber: isLocal ? undefined : seasonNumber,
    episodeNumber: isLocal ? undefined : episodeNumber,
    autoEnrich: false,
  })
  // A feed can reuse its show backdrop in the episode image field. Treat an
  // exact alias as the explicitly labelled series fallback, not a verified still.
  const episodeCandidates = (isLocal ? [localStill.src] : [resolvedEp.src, ...(resolvedEp.candidateSrcs ?? [])])
    .filter((src): src is string => Boolean(src && src !== seriesBackdropUrl && src !== seriesPosterUrl && src !== sampleArtwork))
  const stillDescriptionId = useId()
  const [stillStatusTarget, setStillStatusTarget] = useState<HTMLDivElement | null>(null)
  const stillDescription = artworkKey ? undefined : stillDescriptionId
  const episodeArt = artworkKey ? (
    <XtreamArt artworkKey={artworkKey} alt={episodeTitle} contentId={ref}
      artType="episode-still" autoEnrich={false} className="card-media episode-card-art"
      fallbackTitle={episodeTitle} fallbackIcon="series" />
  ) : (
    <EpisodeCardStill key={JSON.stringify([ref, localCatalogueKey, episodeCandidates, seriesBackdropUrl, seriesPosterUrl, sampleArtwork])}
      id={ref} descriptionId={stillDescriptionId} statusTarget={stillStatusTarget}
      episodeSources={episodeCandidates} seriesBackdropUrl={seriesBackdropUrl} seriesPosterUrl={seriesPosterUrl} sampleArtwork={sampleArtwork} checkingLocal={localStill.checking} />
  )
  const epCode = `S${String(seasonNumber).padStart(2, '0')} E${String(episodeNumber).padStart(2, '0')}`

  return (
    <>
      <div
        ref={cardRef}
        className={`card episode-card${watched ? ' is-watched' : ''}${isNext ? ' is-next' : ''}`}
        onContextMenu={onContextMenu}
        {...touchProps}
      >
        <div className="episode-still-container">
          {playable ? <Link to={to} state={playbackSelection} className="episode-still" data-rail-primary aria-label={`Play ${epCode}, ${episodeTitle}`} aria-describedby={stillDescription}>
            {episodeArt}
            <span className="episode-still-badge">{epCode}</span>

            <span className="episode-still-play" aria-hidden="true">
              <span className="episode-play-circle">
                <Icon name="play" size={18} />
              </span>
            </span>

            {progress != null && (
              <ProgressBar value={progress} label={`${Math.round(progress * 100)}% watched`} />
            )}
          </Link> : <button type="button" className="episode-still" data-rail-primary onClick={onOpenDetails} disabled={!onOpenDetails} aria-label={`View details for ${epCode}, ${episodeTitle}`} aria-describedby={stillDescription}>
            {episodeArt}
            <span className="episode-still-badge">{epCode}</span>
            {progress != null && <ProgressBar value={progress} label={`${Math.round(progress * 100)}% simulated progress`} />}
          </button>}
          {!artworkKey && <div className="episode-still-status" ref={setStillStatusTarget} />}
        </div>

        <div className="episode-card-content">
          <div className="episode-card-meta">
            <span className="episode-code-label">{epCode}</span>
            {airDate && <span className="episode-meta-text">{airDate}</span>}
            {runtimeMin != null && <span className="episode-meta-text">{runtimeMin} min</span>}
            {isNext && <span className="episode-next-badge">Up next</span>}
          </div>

          <h3 className="episode-card-heading">
            {onOpenDetails ? (
              <button
                type="button"
                className="episode-title-button"
                onClick={onOpenDetails}
                title={`Open details for ${episodeTitle}`}
              >
                {episodeTitle}
              </button>
            ) : (
              <Link to={to} state={playbackSelection} className="episode-title-link" title={episodeTitle}>
                {episodeTitle}
              </Link>
            )}
          </h3>

          {synopsis && <p className="episode-card-plot">{synopsis}</p>}

          <div className="episode-card-btn-row">
            {playable && <Link to={to} state={playbackSelection} className="btn btn-primary btn-small episode-btn-play" aria-label={`Play ${episodeTitle}`}>
              <Icon name="play" size={13} />
              <span>{progress != null ? 'Resume' : 'Play'}</span>
            </Link>}

            {onOpenDetails && (
              <button
                type="button"
                className="btn btn-secondary btn-small episode-btn-details"
                onClick={onOpenDetails}
                aria-label={`View details for ${episodeTitle}`}
              >
                <Icon name="info" size={13} />
                <span>Details</span>
              </button>
            )}

            {onToggleWatched && (
              <button
                type="button"
                className={`episode-card-check ${watched ? 'is-checked' : ''}`}
                role="checkbox"
                aria-checked={watched}
                aria-label={`${epCode} watched`}
                title={watched ? 'Mark as unwatched' : 'Mark as watched'}
                onClick={onToggleWatched}
              >
                <Icon name="check" size={14} />
              </button>
            )}
          </div>
        </div>
      </div>
      {menu}
    </>
  )
}

/**
 * Landscape card. Text sits over a soft scrim by default; `captionBelow` moves it under the image
 * (series rows); `playable` shows a play affordance on hover/focus (continue watching).
 */
export function WideCard({ to, title, sub, art, backdropUrl, artworkKey, backdropArtworkKey, focus = 50, progress, flag, captionBelow = false, playable = false, eager = false, itemRef, artworkRef, onDismiss }: {
  to: string; title: string; sub?: string; art?: string; backdropUrl?: string; artworkKey?: string; backdropArtworkKey?: string; focus?: number; progress?: number | null; flag?: ReactNode; captionBelow?: boolean; playable?: boolean; eager?: boolean; itemRef?: string; artworkRef?: string; onDismiss?: () => void
}) {
  const { onContextMenu, touchProps, menu } = useCardContextMenu(to, title, itemRef, onDismiss)
  const { demoTitles } = useStore()
  const identity = artworkRef || itemRef
  const routeOwner=artworkRefFromDetailRoute(to)
  const resolvedId = routeOwner&&(routeOwner.startsWith('movie:stalker:')||identity?.startsWith('movie:stalker:')||isPairedArtworkContentId(routeOwner))?routeOwner:identity || routeOwner
  const stalkerCard=Boolean(resolvedId?.startsWith('movie:stalker:'))
  const stalkerPoster=useStalkerCardPoster(resolvedId)
  const paired=isPairedArtworkContentId(resolvedId)
  const localOwner = resolvedId?.match(/^local-(?:movie|series|episode):(.+)$/)?.[1]
  const isSeries = localOwner ? resolvedId?.startsWith('local-series:') : to.startsWith('/series') || Boolean(identity && /^series:/.test(identity))
  const isEpisode = localOwner ? resolvedId?.startsWith('local-episode:') : Boolean(identity && /^episode:/.test(identity))
  const artType: ArtworkType = isEpisode ? 'episode-still' : isSeries ? 'series-backdrop' : 'movie-backdrop'
  const { catalogueRevision, catalogueStatus } = useLocalMedia()
  const localCatalogueKey = catalogueStatus === 'ready' ? catalogueRevision : catalogueStatus
  const expectedProviderOwner = xtreamArtworkRefContentId(resolvedId)
  const providerOwner = paired ? resolvedId : expectedProviderOwner
  const ownedPosterKey = ownedXtreamArtworkKeyForRef(resolvedId, artworkKey, 'poster')
  const ownedBackdropKey = !isEpisode ? ownedXtreamArtworkKeyForRef(resolvedId, backdropArtworkKey, 'backdrop') : undefined
  const resolved = useArtwork({
    contentId: paired?undefined:resolvedId,
    title:paired?'':title,
    autoEnrich:!paired && !localOwner && !stalkerCard,
    type: artType,
    localMediaId: localOwner,
    localCatalogueKey: localOwner ? localCatalogueKey : undefined,
    localArt: localOwner && !isEpisode ? backdropUrl : undefined,
    providerArt: stalkerCard || paired || localOwner ? undefined : backdropUrl || (isEpisode ? art : undefined),
  })
  const poster = useArtwork({
    contentId: paired ? undefined : resolvedId,
    title: paired ? '' : title,
    type: isSeries ? 'series-poster' : 'movie-poster',
    localMediaId: !isEpisode ? localOwner : undefined,
    localCatalogueKey: !isEpisode && localOwner ? localCatalogueKey : undefined,
    localArt: localOwner && !isEpisode ? art : undefined,
    providerArt: stalkerCard ? stalkerPoster : !paired && !localOwner && !isEpisode ? art : undefined,
    autoEnrich: false,
  })
  const ownPoster = !isEpisode ? poster.src : undefined
  const effectiveArt = stalkerCard ? stalkerPoster || '' : resolved.src || (!localOwner ? ownPoster : undefined) || ''
  const localPosterFallback = localOwner && !isEpisode && !resolved.localArtworkChecking && poster.isGenuine && poster.provider !== 'bundled'
    ? [poster.src, ...(poster.candidateSrcs ?? [])].filter((value): value is string => Boolean(value)) : []
  const fallbackCandidates = stalkerCard ? [] : [...(resolved.candidateSrcs ?? []),...(ownPoster?[ownPoster]:[]),...(!isEpisode?poster.candidateSrcs??[]:[])]
  const sampleArtwork = useSampleEpisodeArtwork(demoTitles && isEpisode ? resolvedId : undefined, effectiveArt, fallbackCandidates)
  const sampleStatus = sampleArtwork.label
  const linkLabel = [title, sub, sampleStatus].filter(Boolean).join(', ')

  return (
    <>
      <article className="card card-wide" onContextMenu={onContextMenu} {...touchProps}>
        <Link data-sample-episode-art-owner={sampleArtwork.fallback ? resolvedId : undefined} data-sample-episode-art-role={sampleArtwork.role} to={to} className="card-wide-primary" data-rail-primary aria-label={linkLabel}>
        {flag && <span className="card-flag">{flag}</span>}
        {!stalkerCard && !localOwner && (backdropArtworkKey || artworkKey || providerOwner) ? (
          <div className={`card-media${captionBelow ? '' : ' card-shade'}`}>
            <XtreamArt artworkKey={ownedBackdropKey || ownedPosterKey} fallbackArtworkKey={ownedBackdropKey ? ownedPosterKey : undefined} alt={title} className="card-media" contentId={providerOwner} allowMetadataFallback={Boolean(expectedProviderOwner)} eager={eager} artType={artType} fallbackTitle={title} fallbackIcon={isSeries||isEpisode ? "series" : "film"} />
            {playable && <span className="card-play" aria-hidden="true"><Icon name="play" size={18} /></span>}
            {!captionBelow && (
              <span className={`card-overlay${progress != null ? ' has-progress' : ''}`} aria-hidden="true">
                <strong title={title}>{title}</strong>
                {sub && <span title={sub}>{sub}</span>}
              </span>
            )}
            {progress != null && <ProgressBar value={progress} label={`${Math.round(progress * 100)}% watched`} />}
          </div>
        ) : (
          <Art
            key={sampleArtwork.key}
            src={sampleArtwork.fallback ? sampleArtwork.src : effectiveArt}
            alt={sampleArtwork.fallback ? '' : title}
            contentId={resolvedId || to}
            artworkType={toCustomArtworkType(artType)}
            candidateSrcs={sampleArtwork.fallback ? sampleArtwork.candidates : localOwner ? resolved.candidateSrcs : fallbackCandidates}
            onArtworkState={sampleArtwork.onArtworkState}
            requireLandscapeStill={isEpisode} stillFallbackSources={sampleArtwork.fallback?[sampleArtwork.fallback]:undefined}
            posterFallbackSources={localOwner ? localPosterFallback : undefined}
            artworkGeneration={localOwner ? localCatalogueKey : undefined}
            artworkChecking={localOwner ? resolved.localArtworkChecking || (!isEpisode && poster.localArtworkChecking) : undefined}
            fitMode="backdrop"
            focus={focus}
            eager={eager}
            className={`card-media${captionBelow ? '' : ' card-shade'}`}
            fallbackIcon={isSeries || isEpisode ? 'series' : 'film'}
          >
            {playable && <span className="card-play" aria-hidden="true"><Icon name="play" size={18} /></span>}
            {!captionBelow && (
              <span className={`card-overlay${progress != null ? ' has-progress' : ''}`} aria-hidden="true">
                <strong title={title}>{title}</strong>
                {sub && <span title={sub}>{sub}</span>}
                {sampleStatus && <span className="sample-episode-art-label" title={sampleStatus}>{sampleStatus}</span>}
              </span>
            )}
            {progress != null && <ProgressBar value={progress} label={`${Math.round(progress * 100)}% watched`} />}
          </Art>
        )}
        {captionBelow && (
          <span className="card-caption material-surface" data-material-surface="mediaCard" aria-hidden="true">
            <strong title={title}>{title}</strong>
            {sub && <span title={sub}>{sub}</span>}
            {sampleStatus && <span className="sample-episode-art-label" title={sampleStatus}>{sampleStatus}</span>}
          </span>
        )}
        </Link>
        {onDismiss && (
          <button
            type="button"
            className="card-dismiss-btn"
            aria-label={`Remove ${title} from Continue Watching`}
            title="Remove from Continue Watching"
            onClick={onDismiss}
          >
            <Icon name="close" size={14} />
          </button>
        )}
        <button
          type="button"
          className="card-more-btn"
          aria-label={`Options for ${title}`}
          onClick={onContextMenu}
        >
          <Icon name="more" size={16} />
        </button>
      </article>
      {menu}
    </>
  )
}

/** What a channel shows with no current programme: playlist channels have no guide data yet. */
export const idleLabel = (c: Channel) => (c.sourceId ? 'No guide information' : 'Off air')

function ChannelCardAmbientArtwork({channel}:{channel:Channel}){
  return <div className="channel-card-ambient"><div className="channel-card-ambient-logo"><ChannelMark channel={channel} size={52}/></div></div>
}

/** Live channel card: wordmark and LIVE badge on top, programme, progress and next slot below. */
export function ChannelCard({ channel, now, next, to, format, selected, at, dataTour, nowConfirmed = true, programmePlaceholder }: {
  channel: Channel; now?: Programme; next?: Programme; to: string; format: '24h' | '12h'; selected?: boolean; at: number; dataTour?: string; nowConfirmed?: boolean
  programmePlaceholder?: string
}) {
  const store = useContext(StoreContext)
  const playbackCtx = useUniversalPlayback()
  const navigate = useNavigate()
  const failure = channel.id ? store?.getStreamFailure(channel.id) : undefined

  const displayName = useMemo(() => cleanChannelTitle(channel.name), [channel.name])
  const nextStart = next?.start
  const nextClock = useMemo(() => nextStart === undefined ? undefined : clock(nextStart, format), [nextStart, format])
  const isPlayable = Boolean(channel.streamUrl)
  const isActuallyPlaying = playbackCtx.activeStream?.channel?.id === channel.id && playbackCtx.playbackState.status === 'playing'
  const itemRef = channel.id ? `channel:${channel.id}` : undefined
  const { onContextMenu, touchProps, menu } = useCardContextMenu(to, displayName, itemRef)
  const lastKnown = Boolean(now && !nowConfirmed)
  const programmeTitle = now?.title ?? programmePlaceholder ?? idleLabel(channel)
  const remainingMins = nowConfirmed && now && now.stop > at ? Math.max(1, Math.round((now.stop - at) / 60000)) : undefined
  return (
    <>
      <article
        className={`card channel-card${selected ? ' is-selected' : ''}`}
        onContextMenu={onContextMenu}
        {...touchProps}
      >
        <Link
          to={to}
          className="channel-card-primary"
          data-rail-primary
          data-tour={dataTour}
          aria-label={`${displayName}: ${programmeTitle}${lastKnown ? ', last known programme' : ''}${failure ? `, stream offline: ${failure.message}` : ''}${next ? `, next at ${nextClock}` : ''}${isActuallyPlaying ? ', playing' : selected ? ', selected' : ''}`}
          onClick={() => {
            if (failure && channel.id) store?.clearStreamFailure(channel.id)
          }}
        >
        <div className="card-media card-shade channel-card-media" style={{ ['--channel-tone' as string]: channel.mark.tone }}>
          {store?.prefs.guideArt !== false && now
            ? <ProgrammeArt programme={now} channel={channel} alt={now.title} backdropOnly className="channel-card-art"
                emptyFallback={<ChannelCardAmbientArtwork channel={channel}/>}/>
            : <ChannelCardAmbientArtwork channel={channel}/>}
          <span className="card-top">
            <ChannelMark channel={channel} size={32} />
            <span className="channel-wordmark" title={displayName}>{displayName}</span>
            {channel.name !== displayName && <span className="sr-only">{channel.name}</span>}
            <span className="card-top-badges">
              {channel.hd && <span className="badge badge-hd">HD</span>}
              {(channel.streamOptions?.length ?? 0) > 1 && <span className="badge badge-hd" title={`${channel.streamOptions?.length} stream servers available`}>{channel.streamOptions?.length} servers</span>}
              {failure ? (
                <span
                  className="badge badge-offline channel-card-offline-badge"
                  title={`Stream offline: ${failure.message}`}
                  data-testid="channel-offline-badge"
                >
                  <Icon name="warning" size={10} />
                  <span>Offline</span>
                </span>
              ) : isActuallyPlaying ? (
                <span className="badge badge-accent">Playing</span>
              ) : selected ? (
                <span className="badge">Selected</span>
              ) : now && nowConfirmed ? (
                <span className="badge">Scheduled</span>
              ) : null}
              {!isPlayable && channel.sourceId && !failure && (
                <span className="badge badge-offline" title="Stream address pending source refresh">Unverified</span>
              )}
            </span>
          </span>
          <span className="card-overlay has-progress" aria-hidden="true">
            <span className="channel-card-prog-row">
              <strong className="channel-prog-title" title={programmeTitle}>{programmeTitle}</strong>
              {failure ? (
                <span className="channel-card-time-left channel-card-error-text" title={failure.message}>
                  Offline
                </span>
              ) : lastKnown ? (
                <span className="channel-card-time-left">Last known</span>
              ) : remainingMins != null ? (
                <span className="channel-card-time-left">{remainingMins} min left</span>
              ) : null}
            </span>
            {next && <span className="tnum channel-next-info" title={`Next ${nextClock} · ${next.title}`}>Next {nextClock} · {next.title}</span>}
          </span>
          {now && nowConfirmed && <ProgressBar value={(at - now.start) / (now.stop - now.start)} label="Programme progress" />}
        </div>
        </Link>
        {failure?.canRetry && (
          <button
            type="button"
            className="channel-card-retry-btn"
            aria-label={`Retry tuning ${displayName}`}
            title="Retry tuning"
            onClick={() => {
              if (channel.id) store?.clearStreamFailure(channel.id)
              if (selected) playbackCtx.retry()
              else navigate(to)
            }}
          >
            <Icon name="refresh" size={12} />
          </button>
        )}
      </article>
      {menu}
    </>
  )
}

/** Section: icon, title, optional count, "View All" on the right, then a grid of equal cards. */
export function Section({ icon, title, sub, viewAll, children, grid = 'grid-6' }: { icon: IconName; title: string; sub?: string; viewAll?: string; children: ReactNode; grid?: string }) {
  return (
    <section aria-label={title}>
      <div className="section-head">
        <h2 className="section-title"><Icon name={icon} size={18} />{title}{sub && <span className="section-sub">{sub}</span>}</h2>
        {viewAll && <Link to={viewAll} className="view-all">View All<Icon name="right" size={16} /></Link>}
      </div>
      <div className={grid}>{children}</div>
    </section>
  )
}
