import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { Channel, Programme, ProgrammeArtworkOrigin } from '../data/types'
import { createPortal } from 'react-dom'
import { Icon, type IconName } from './Icon'
import { inNativeShell, loadCachedArtwork, loadChannelLogo, loadProgrammeArtwork, loadProgrammeArtworkReceipt, retryProgrammeArtwork, programmeArtworkOriginKey, type OwnedProgrammeArtworkReceipt } from '../lib/native'
import { isOwnedStalkerArtwork, isExactStalkerPoster, isExactStalkerLogo, isStalkerChannel, currentStalkerChannelAuthority, subscribeStalkerRevision, getStalkerRevision, resolveOwnedStalkerArtwork } from '../lib/stalker'
import { getCustomArtwork } from '../state/customArtwork'
import { artworkEngine, isGenericOrPromoGraphic } from '../data/artworkEngine'
import { clock } from '../lib/time'
import { exactProgrammeEnrichment } from '../lib/programmeArtworkIdentity'
import { declaredProgrammeArtworkAddress } from '../lib/programmeArtworkAddress'
import { useArtworkRegistryRevision } from '../lib/useArtwork'
import type { CustomArtworkType } from '../state/customArtwork'
import { normalizeProgressPercent } from './design-system/Feedback'
import { requiresBrowserArtworkNetwork, useBrowserArtworkConnection } from '../lib/browserArtworkNetwork'

const subscribeNoStalkerRevision=()=>()=>{}
const noStalkerRevision=()=>0

export type RenderedArtwork =
  | { status: 'loading' | 'unavailable' }
  | { status: 'loaded'; sourceUrl: string; width: number; height: number }

/** Artwork with explicit loading and failed states, so a missing image never leaves a blank hole. */
export function Art(props: Parameters<typeof ArtImage>[0]) {
  // Role provenance can change while the exact URL remains unchanged (e.g. a
  // current source poster substituted for a withdrawn backdrop). Force a new
  // decoder receipt for the complete role/owner/candidate generation.
  const custom = props.contentId && props.artworkType ? getCustomArtwork(props.contentId, props.artworkType)?.dataUrl : undefined
  const key = props.posterFallbackSources === undefined && !props.requireLandscapeStill ? undefined : JSON.stringify([
    props.contentId, props.artworkType, props.src, props.candidateSrcs, props.posterFallbackSources,
    props.fitMode, props.artworkGeneration, props.requireLandscapeStill, props.stillFallbackSources, custom,
  ])
  return <ArtImage key={key} {...props} />
}
function ArtImage({
  src,
  alt = '',
  focus,
  fitMode = 'cover',
  className = '',
  eager = false,
  contentId,
  artworkType,
  candidateSrcs = [],
  posterFallbackSources,
  requireLandscapeStill,
  stillFallbackSources,
  onStillRoleRejected,
  artworkChecking,
  fallbackIcon = 'film',
  fallbackYear,
  onLoad: onImageLoad,
  onError: onImageError,
  onArtworkState,
  onArtworkRole,
  ariaHidden,
  children,
}: {
  src: string
  alt?: string
  focus?: number
  fitMode?: 'cover' | 'poster' | 'backdrop' | 'contain'
  className?: string
  eager?: boolean
  contentId?: string
  artworkType?: CustomArtworkType
  candidateSrcs?: string[]
  /** Already admitted, exact same-title poster candidates; only used after backdrop sources. */
  posterFallbackSources?: string[]
  /** Exact episode artwork must be decoded at 4:3 or wider; explicitly
   * labelled same-owner fallback art is not an individual episode still. */
  requireLandscapeStill?: boolean
  stillFallbackSources?: string[]
  onStillRoleRejected?: (receipt:{sourceUrl:string;width:number;height:number}) => void
  artworkGeneration?: number | 'checking' | 'unavailable'
  artworkChecking?: boolean
  fallbackIcon?: IconName
  fallbackYear?: number | null
  onLoad?: (e: React.SyntheticEvent<HTMLImageElement>) => void
  onError?: (e: React.SyntheticEvent<HTMLImageElement>) => void
  onArtworkState?: (result: RenderedArtwork) => void
  onArtworkRole?: (role: string | undefined) => void
  ariaHidden?: boolean
  children?: ReactNode
}) {
  type ImageState = 'loading' | 'loaded' | 'error'
  const custom = contentId && artworkType ? getCustomArtwork(contentId, artworkType) : undefined
  const primaryCandidates = [...new Set([custom?.dataUrl, src, ...candidateSrcs].filter((value): value is string => Boolean(value)))]
  const allCandidates = [...new Set([...primaryCandidates, ...(posterFallbackSources ?? []).filter(Boolean)])]
  const stalkerContent=Boolean(contentId?.startsWith('movie:stalker:'))
  const observesStalker=stalkerContent||allCandidates.some(isOwnedStalkerArtwork)
  const readStalkerRevision=observesStalker?getStalkerRevision:noStalkerRevision
  useSyncExternalStore(observesStalker?subscribeStalkerRevision:subscribeNoStalkerRevision,readStalkerRevision,readStalkerRevision)
  const ownedCandidates = allCandidates.filter(url=>isOwnedStalkerArtwork(url)
    ? isExactStalkerPoster(contentId,url)
    : !stalkerContent || url===custom?.dataUrl)
  const native = inNativeShell()
  const browserConnection = useBrowserArtworkConnection(ownedCandidates, native)
  // Admission happens before creating an image element, not after its error.
  // Local/data fallback and authenticated native cache/typed source paths
  // keep their original precedence and ownership.
  const candidates = browserConnection ? ownedCandidates : ownedCandidates.filter(url=>!requiresBrowserArtworkNetwork(url))
  const candidateKey = JSON.stringify([contentId, artworkType, candidates])
  const [failedCandidates, setFailedCandidates] = useState<{ key: string; urls: string[] }>({ key: '', urls: [] })
  const failedUrls = failedCandidates.key === candidateKey ? failedCandidates.urls : []
  useEffect(() => {
    if (!browserConnection) setFailedCandidates(current => {
      const urls=current.urls.filter(url=>!requiresBrowserArtworkNetwork(url))
      return urls.length===current.urls.length ? current : {...current,urls}
    })
  }, [browserConnection])
  const effectiveSrc = candidates.find((candidate) => !failedUrls.includes(candidate)) || ''
  const usingPosterFallback = Boolean(effectiveSrc && !primaryCandidates.includes(effectiveSrc) && posterFallbackSources?.includes(effectiveSrc))
  const containerRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const lastRequestedSrcRef = useRef<string>('')

  const markCandidateFailed = (url: string) => {
    setFailedCandidates((current) => ({
      key: candidateKey,
      urls: current.key === candidateKey ? [...new Set([...current.urls, url])] : [url],
    }))
    setImageState(candidates.some((candidate) => candidate !== url && !failedUrls.includes(candidate)) ? 'loading' : 'error')
  }

  const rejectedStillRef = useRef<string>('')
  const admitDecodedStill = (el:HTMLImageElement):boolean => {
    if (!requireLandscapeStill || (effectiveSrc !== custom?.dataUrl && stillFallbackSources?.includes(effectiveSrc))) return true
    const width=el.naturalWidth,height=el.naturalHeight
    if (!width || !height) return false
    // A genuine archived 4:3 frame remains valid. Portrait/square artwork
    // has decoded successfully but is the wrong visual role, not a network
    // or decoder failure; do not invoke the transport onError callback.
    if (width*3>=height*4) return true
    const rejection=JSON.stringify([candidateKey,effectiveSrc])
    if (rejectedStillRef.current!==rejection) {
      rejectedStillRef.current=rejection
      markCandidateFailed(effectiveSrc)
      onStillRoleRejected?.({sourceUrl:effectiveSrc,width,height})
    }
    return false
  }

  const stalkerArt=isOwnedStalkerArtwork(effectiveSrc)
  const currentStalkerArt=!stalkerArt||isExactStalkerPoster(contentId,effectiveSrc)
  const isRemote = stalkerArt||Boolean(effectiveSrc && (effectiveSrc.startsWith('http://') || effectiveSrc.startsWith('https://')))
  const renderOwnerKey = JSON.stringify([contentId, artworkType, effectiveSrc])
  const [resolvedImage, setResolvedImage] = useState(() => ({
    owner: renderOwnerKey,
    src: !effectiveSrc || stalkerArt || (isRemote && native) ? '' : effectiveSrc,
  }))
  const resolvedSrc = currentStalkerArt && resolvedImage.owner === renderOwnerKey ? resolvedImage.src : ''
  const setResolvedSrc = (value: string) => setResolvedImage({owner:renderOwnerKey,src:value})

  const [imageState, setImageState] = useState<ImageState>(() => {
    if (!effectiveSrc) return 'error'
    return 'loading'
  })

  const [aspectClass, setAspectClass] = useState<string>('')

  const evaluateNaturalAspect = (el: HTMLImageElement) => {
    const w = el.naturalWidth
    const h = el.naturalHeight
    if (!w || !h) return
    const ratio = w / h
    if (fitMode === 'contain') {
      setAspectClass('is-aspect-contain')
    } else if (fitMode === 'poster') {
      // Preserve full poster composition: use contain when an image is landscape/square or ultra-tall
      setAspectClass(ratio > 0.85 || ratio < 0.52 ? 'is-aspect-contain' : '')
    } else if (fitMode === 'backdrop') {
      // Prevent portrait images from being stretched/cropped across full-width landscape backdrops
      setAspectClass(h > w * 1.05 ? 'is-portrait-art' : '')
    } else {
      setAspectClass('')
    }
  }

  useEffect(() => {
    let active = true
    if (!effectiveSrc || !currentStalkerArt) {
      lastRequestedSrcRef.current = ''
      setResolvedSrc('')
      setImageState('error')
      setAspectClass('')
      return
    }

    // Local/data assets are already immediate: never reset to 'loading' if already displaying this exact src
    if (!isRemote || (!native && !stalkerArt)) {
      const el = imgRef.current
      if (resolvedSrc === effectiveSrc && el && el.complete && el.naturalWidth > 0) {
        if (!admitDecodedStill(el)) return
        evaluateNaturalAspect(el)
        setImageState('loaded')
        return
      }
      if (lastRequestedSrcRef.current !== renderOwnerKey) {
        lastRequestedSrcRef.current = renderOwnerKey
        setAspectClass('')
        setImageState('loading')
        setResolvedSrc(effectiveSrc)
      }
      return
    }

    // Remote URL inside native Tauri shell: fetch safely through guarded Rust cache
    if (lastRequestedSrcRef.current === renderOwnerKey && resolvedSrc) {
      const el = imgRef.current
      if (el && el.complete && el.naturalWidth > 0) {
        if (!admitDecodedStill(el)) return
        evaluateNaturalAspect(el)
        setImageState('loaded')
      }
      return
    }

    const startRemoteLoad = () => {
      lastRequestedSrcRef.current = renderOwnerKey
      setAspectClass('')
      setResolvedSrc('')
      setImageState('loading')
      const cacheKey = contentId ? `art:${contentId}:${effectiveSrc}` : `url:${effectiveSrc}`
      const artworkRequest = stalkerArt ? resolveOwnedStalkerArtwork(effectiveSrc) : loadCachedArtwork(cacheKey, effectiveSrc)
      artworkRequest.then((dataUri) => {
          if (!active) return
          if (dataUri) {
            setResolvedSrc(dataUri)
          } else {
            markCandidateFailed(effectiveSrc)
          }
        })
        .catch(() => {
          if (active) markCandidateFailed(effectiveSrc)
        })
    }

    if (eager || typeof IntersectionObserver === 'undefined' || !containerRef.current) {
      startRemoteLoad()
    } else {
      let started = false
      const trigger = () => {
        if (!started) {
          started = true
          startRemoteLoad()
        }
      }
      const observer = new IntersectionObserver(
        ([entry]) => {
          if (entry?.isIntersecting) {
            observer.disconnect()
            trigger()
          }
        },
        { rootMargin: '400px' },
      )
      observer.observe(containerRef.current)
      // Safety fallback: if IntersectionObserver does not fire within 600ms (e.g. inside horizontal rails or programmatic scroll), trigger load
      const timer = setTimeout(trigger, 600)
      return () => {
        active = false
        clearTimeout(timer)
        observer.disconnect()
      }
    }

    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveSrc, isRemote, native, renderOwnerKey, eager, stalkerArt, currentStalkerArt])

  useEffect(() => {
    if (!resolvedSrc) return
    const checkComplete = () => {
      const el = imgRef.current
      if (el && el.complete && el.naturalWidth > 0) {
        if (!admitDecodedStill(el)) return true
        evaluateNaturalAspect(el)
        setImageState('loaded')
        onImageLoad?.({ currentTarget: el, target: el } as unknown as React.SyntheticEvent<HTMLImageElement>)
        return true
      }
      return false
    }
    if (checkComplete()) return
    if (resolvedSrc.startsWith('data:')) {
      const timer = setTimeout(() => {
        checkComplete()
      }, 150)
      return () => clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedSrc, onImageLoad, fitMode])

  const state = !effectiveSrc ? (artworkChecking ? 'loading' : 'error') : !resolvedSrc ? 'loading' : imageState
  useEffect(() => {
    if (!onArtworkState) return
    const image = imgRef.current
    const currentImage = isRemote && native ? lastRequestedSrcRef.current === renderOwnerKey : resolvedSrc === effectiveSrc
    if (state === 'error') {
      onArtworkState({ status: 'unavailable' })
    } else if (state === 'loaded' && currentImage && image?.naturalWidth && image.naturalHeight) {
      onArtworkState({ status: 'loaded', sourceUrl: effectiveSrc, width: image.naturalWidth, height: image.naturalHeight })
    } else {
      onArtworkState({ status: 'loading' })
    }
  }, [effectiveSrc, resolvedSrc, state, isRemote, native, onArtworkState])

  const inlinePos = focus !== undefined && focus !== 50 ? { objectPosition: `${focus}% 50%` } : undefined

  // Never present an unresolved or failed poster as a rendered backdrop.
  // The poster role is explicit even if a source-supplied poster happens to be landscape.
  const renderedRole = posterFallbackSources === undefined ? undefined
    : state === 'error' ? 'artwork-unavailable'
      : state !== 'loaded' ? 'artwork-loading'
        : usingPosterFallback ? (aspectClass === 'is-portrait-art' ? 'source-portrait-fallback' : 'source-poster-fallback')
          : artworkType

  useEffect(() => { onArtworkRole?.(renderedRole) }, [renderedRole, onArtworkRole])

  const showAmbientBackdrop =
    state === 'loaded' &&
    Boolean(resolvedSrc) &&
    (aspectClass === 'is-aspect-contain' || aspectClass === 'is-portrait-art')

  return (
    <div ref={containerRef} data-artwork-role={renderedRole} aria-hidden={ariaHidden} className={`art ${state === 'loading' ? 'is-loading' : ''} ${aspectClass} ${className}`}>
      {showAmbientBackdrop && (
        <img
          src={resolvedSrc}
          alt=""
          aria-hidden="true"
          className="art-ambient-blur"
        />
      )}
      {state !== 'error' && resolvedSrc ? (
        <img
          key={renderOwnerKey}
          ref={imgRef}
          src={resolvedSrc}
          alt={usingPosterFallback && alt ? alt + ' poster (backdrop unavailable)' : alt}
          loading={eager ? 'eager' : 'lazy'}
          decoding={eager ? 'sync' : 'async'}
          style={inlinePos}
          className={state === 'loaded' ? 'is-loaded' : ''}
          onLoad={(e) => {
            if (imgRef.current !== e.currentTarget || (posterFallbackSources !== undefined && (!e.currentTarget.naturalWidth || !e.currentTarget.naturalHeight))) return
            if (!admitDecodedStill(e.currentTarget)) return
            evaluateNaturalAspect(e.currentTarget)
            setImageState('loaded')
            onImageLoad?.(e)
          }}
          onError={(e) => {
            if (imgRef.current !== e.currentTarget) return
            markCandidateFailed(effectiveSrc)
            onImageError?.(e)
          }}
        />
      ) : null}
      {state === 'error' && (
        <div
          className="art-fallback art-fallback-branded"
          role="img"
          aria-label={alt ? `Artwork for ${alt}` : 'Artwork unavailable'}
        >
          <div className="art-fallback-glow" aria-hidden="true" />
          <Icon name={fallbackIcon} size={28} className="fallback-icon" />
          {alt && <span className="fallback-title">{alt}</span>}
          {fallbackYear != null && <span className="fallback-year">{fallbackYear}</span>}
        </div>
      )}
      {children}
    </div>
  )
}

/** One real artwork receipt at a time; CSS also gates it against the currently rendered role. */
export function TitleArtworkStatus({ role }: { role?: string }) {
  if (role === 'artwork-loading') return <p role="status" aria-label="Artwork status" className="local-title-artwork-status"><span className="local-title-artwork-loading">Checking artwork</span></p>
  if (role === 'source-poster-fallback' || role === 'source-portrait-fallback') return <p role="status" aria-label="Artwork status" className="local-title-artwork-status"><span className="local-title-artwork-poster">Using this title's poster (backdrop unavailable)</span></p>
  if (role === 'artwork-unavailable') return <p role="status" aria-label="Artwork status" className="local-title-artwork-status"><span className="local-title-artwork-unavailable">Artwork unavailable</span></p>
  return null
}

/**
 * Polished, honest branded programme placeholder.
 * Used when a real-mode broadcast has no XMLTV icon or when artwork retrieval fails.
 * Uses channel mark, programme title, broadcast times, and subtle channel styling.
 */
export function ProgrammeAmbientCard({
  programme,
  channel,
  className = '',
  compact = false,
  backdropOnly = false,
}: {
  programme?: Programme | null
  channel?: Channel | null
  className?: string
  compact?: boolean
  backdropOnly?: boolean
}) {
  const tone = channel?.mark.tone ?? '#3d4650'
  const markText = channel?.mark.text ?? (programme?.channelId ? programme.channelId.slice(0, 3).toUpperCase() : '')
  const title = programme?.title ?? (channel?.sourceId ? 'No guide information' : 'Television Broadcast')
  const category = programme?.category
  const time = programme?.start && programme?.stop
    ? `${clock(programme.start, '24h')} - ${clock(programme.stop, '24h')}`
    : null

  return (
    <div
      className={`programme-ambient-card ${compact ? 'is-compact' : ''} ${backdropOnly ? 'is-backdrop-only' : ''} ${className}`}
      style={{ ['--ambient-tone' as string]: tone }}
      role={backdropOnly ? 'presentation' : 'img'}
      aria-label={backdropOnly ? undefined : `${title}${channel ? ` on ${channel.name}` : ''}`}
      aria-hidden={backdropOnly ? true : undefined}
    >
      <div className="programme-ambient-mesh" />
      <div className="programme-ambient-watermark" aria-hidden="true">
        {markText}
      </div>
      {!backdropOnly && (
        <div className="programme-ambient-content">
          <div className="programme-ambient-header">
            {channel && <ChannelMark channel={channel} size={compact ? 24 : 32} />}
            {category && <span className="programme-ambient-pill">{category}</span>}
          </div>
          <div className="programme-ambient-footer">
            <strong className="programme-ambient-title">{title}</strong>
            {time && <span className="programme-ambient-time">{time}</span>}
          </div>
        </div>
      )}
    </div>
  )
}

type ProgrammeArtworkCandidate = { src: string; origin?: ProgrammeArtworkOrigin; role: 'custom-programme-artwork' | 'source-programme-artwork' | 'metadata-programme-artwork' | 'explicit-programme-artwork' }

function programmeArtworkCandidates(programme?: Programme | null, channel?: Channel | null, directIcon?: string | null, directArt?: string | null, backdropOnly = false): ProgrammeArtworkCandidate[] {
  // The supplied programme must belong to the channel whose surface is open.
  if (programme && channel && programme.channelId !== channel.id) return []
  const rawIconUrl = directIcon !== undefined ? directIcon : programme?.icon ?? null
  // Preserve the existing supported Sky portrait-to-landscape mapping.
  const normalizedIcon = declaredProgrammeArtworkAddress(rawIconUrl)
  const admitted = (src: string | null | undefined) => Boolean(src &&
    src !== channel?.logoUrl && !/\/tv-logo\/|\/channel-logo\/|channel_icon/i.test(src) &&
    !(backdropOnly && /\/logos?\/|title[-_]logo|wordmark|clearart/i.test(src)) &&
    !isGenericOrPromoGraphic(src, programme?.title))
  const custom = programme?.id ? getCustomArtwork(programme.id, 'epg-programme-artwork')?.dataUrl : undefined
  const enriched = exactProgrammeEnrichment(programme, channel)
  const explicit = directArt !== undefined ? directArt : programme?.art ?? null
  const candidates: ProgrammeArtworkCandidate[] = []
  const add = (src: string | null | undefined, role: ProgrammeArtworkCandidate['role'], origin?:ProgrammeArtworkOrigin) => {
    if (src && !candidates.some(candidate => candidate.src === src)) candidates.push({ src, role, ...(origin?{origin}:{}) })
  }
  add(custom, 'custom-programme-artwork')
  if (admitted(normalizedIcon) && rawIconUrl !== channel?.logoUrl) {
    const origin=programme?.artworkOrigin
    const exactOrigin=origin && programme && channel && channel.sourceId!=='kinora-server' && inNativeShell() &&
      programme.channelId===channel.id && origin.start===programme.start && origin.stop===programme.stop &&
      origin.role==='programme-icon' && normalizedIcon===declaredProgrammeArtworkAddress(programme.icon)
    // A current native origin must not silently fall through to an arbitrary
    // URL fetch if it is paired, retired, malformed or belongs to another airing.
    if (!origin || exactOrigin) add(normalizedIcon,'source-programme-artwork',exactOrigin?origin:undefined)
  }
  const aliasesOwnedSource=(value?:string|null)=>Boolean(programme?.artworkOrigin&&value&&
    declaredProgrammeArtworkAddress(value)===declaredProgrammeArtworkAddress(programme.icon))
  if (admitted(enriched)&&!aliasesOwnedSource(enriched)) add(enriched, 'metadata-programme-artwork')
  if (explicit && explicit !== channel?.logoUrl && !aliasesOwnedSource(explicit)) add(explicit, 'explicit-programme-artwork')
  return candidates
}

export function hasProgrammeArtwork(programme?: Programme | null, channel?: Channel | null, backdropOnly = false) {
  return programmeArtworkCandidates(programme, channel, undefined, undefined, backdropOnly).length > 0
}

export function ProgrammeArt({
  programme, channel, icon: directIcon, art: directArt, alt, focus = 50,
  className = '', eager = false, backdropOnly = false, children, retryControlTarget, emptyFallback,
}: {
  programme?: Programme | null
  channel?: Channel | null
  icon?: string | null
  art?: string | null
  alt?: string
  focus?: number
  className?: string
  eager?: boolean
  backdropOnly?: boolean
  children?: ReactNode
  retryControlTarget?: HTMLElement | null
  /** Optional leaf presentation only when no admitted candidate exists. Null
   * means omit this artwork entirely; omitted retains the normal ambient card. */
  emptyFallback?: ReactNode
}) {
  // Programme candidates admit only exact local registry art, custom,
  // current supplied programme art and explicit art. Metadata-provider
  // settings cannot authorize any additional programme candidate here.
  const revision=useArtworkRegistryRevision(false)
  // Include the complete descriptor shape so a malformed additional field
  // cannot memoize a previous valid native admission.
  const originKey=programme?.artworkOrigin?JSON.stringify(programme.artworkOrigin):null
  const native=inNativeShell()
  // The exact same owner across progress/parent renders does not need a new
  // registry/custom lookup. Native publication, custom/registry revisions and all candidate
  // inputs are included; changed owner never inherits a stale candidate.
  const {candidates,owner}=useMemo(()=>{
    const candidates=programmeArtworkCandidates(programme,channel,directIcon,directArt,backdropOnly)
    return {candidates,owner:JSON.stringify([programme?.id,programme?.channelId,programme?.start,programme?.stop,
      programme?.title,originKey,channel?.id,channel?.logoUrl,channel?.sourceId,backdropOnly,candidates])}
    // Exact scalar contract of programmeArtworkCandidates and owner receipt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[revision,originKey,native,programme?.id,programme?.channelId,programme?.start,programme?.stop,programme?.title,
    programme?.icon,programme?.art,channel?.id,channel?.logoUrl,channel?.sourceId,directIcon,directArt,backdropOnly])
  if(!candidates.length&&emptyFallback!==undefined) return <>{emptyFallback}</>
  return <ProgrammeArtworkSequence key={owner} candidates={candidates} programme={programme} channel={channel}
    alt={alt ?? programme?.title ?? ''} focus={focus} className={className} eager={eager} backdropOnly={backdropOnly} retryControlTarget={retryControlTarget}>{children}</ProgrammeArtworkSequence>
}

/** Each candidate is admitted and decoded independently. A retired owner cannot
 * write decode/aspect state into the next airing, even when its URL is reused. */
function ProgrammeArtworkSequence({ candidates, programme, channel, alt, focus, className, eager, backdropOnly, children, retryControlTarget }: {
  candidates: ProgrammeArtworkCandidate[]
  programme?: Programme | null
  channel?: Channel | null
  alt: string
  focus: number
  className: string
  eager: boolean
  backdropOnly: boolean
  children?: ReactNode
  retryControlTarget?: HTMLElement | null
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [index, setIndex] = useState(0)
  const [receipt,setReceipt]=useState<{index:number;src:string;owned?:OwnedProgrammeArtworkReceipt}|null>(null)
  const [failedSource,setFailedSource]=useState<OwnedProgrammeArtworkReceipt|null>(null)
  const [manual,setManual]=useState<{artwork:OwnedProgrammeArtworkReceipt;attempt:number;target:HTMLElement;status:'replaced'|'changed'}|null>(null)
  const [manualDecoded,setManualDecoded]=useState<{attempt:number;width:number;height:number}|null>(null)
  const [feedback,setFeedback]=useState<{target:HTMLElement;state:'pending'|'checking'|'done'|'refused'|'retired';message:string}|null>(null)
  const generation=useRef(0),busy=useRef(false),alive=useRef(false)
  const targetRef=useRef(retryControlTarget);targetRef.current=retryControlTarget
  const previousTarget=useRef(retryControlTarget)
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;generation.current++;busy.current=false}},[])
  useEffect(()=>{
    if(previousTarget.current!==retryControlTarget){
      previousTarget.current=retryControlTarget
      if(manual&&manualDecoded?.attempt===manual.attempt){
        // Completed, genuinely decoded bytes belong to this same programme,
        // independent of the transient placement of its optional control.
        setFeedback(retryControlTarget?.isConnected?{target:retryControlTarget,state:'done',
          message:manual.status==='changed'?'Updated programme artwork decoded':'Programme artwork recovered'}:null)
      }else{
        generation.current++;busy.current=false
        setManual(null);setManualDecoded(null);setFeedback(null)
      }
    }
    // The outer programme key retires the entire component on owner changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[retryControlTarget])
  const effectiveManual=manual&&((manual.target===retryControlTarget&&manual.target.isConnected)||manualDecoded?.attempt===manual.attempt)?manual:null
  const confirmedManual=effectiveManual&&manualDecoded?.attempt===effectiveManual.attempt?manualDecoded:null
  const latestManual=useRef(effectiveManual);latestManual.current=effectiveManual
  const baseRequest=useMemo(()=>({index}),[index,Boolean(confirmedManual)])
  const activeBaseRequest=useRef(baseRequest);activeBaseRequest.current=baseRequest
  const [decoded,setDecoded]=useState<{request:{index:number};width:number;height:number}|null>(null)
  const candidate=candidates[index]
  const isDirect=Boolean(candidate&&!candidate.origin&&(candidate.src.startsWith('data:')||candidate.src.startsWith('/')||
    (candidate.role==='explicit-programme-artwork'&&!inNativeShell())))
  const src=isDirect?candidate?.src:receipt?.index===index?receipt.src:undefined
  const baseRendered=decoded?.request===baseRequest?decoded:null
  const rendered=confirmedManual??baseRendered
  const role=confirmedManual?'source-programme-artwork':!candidate?'artwork-unavailable':baseRendered?candidate.role:'artwork-loading'
  const visibleSrc=confirmedManual?effectiveManual?.artwork.dataUrl:src
  const isPortrait=Boolean(rendered&&rendered.height>rendered.width*1.05)
  const advance=()=>setIndex(current=>current===index?current+1:current)
  const currentFeedback=feedback?.target===retryControlTarget?feedback:null
  const retryPending=currentFeedback?.state==='pending'||currentFeedback?.state==='checking'
  const retryDone=currentFeedback?.state==='done'
  const retryOwned=async(event:React.MouseEvent<HTMLButtonElement>)=>{
    const target=targetRef.current
    if(!event.nativeEvent.isTrusted||!target?.isConnected||!event.currentTarget.isConnected||!target.contains(event.currentTarget)||
        !failedSource||busy.current||retryDone||currentFeedback?.state==='retired')return
    const attempt=++generation.current;busy.current=true
    const current=()=>alive.current&&targetRef.current===target&&target.isConnected&&generation.current===attempt
    const report=(state:NonNullable<typeof feedback>['state'],message:string)=>setFeedback({target,state,message})
    report('pending','Retrying programme artwork')
    const result=await retryProgrammeArtwork(failedSource.origin,failedSource.sha256)
    if(!current())return
    if(result.status!=='replaced'&&result.status!=='changed'){
      busy.current=false
      const retired=result.status==='owner-retired'||result.status==='missing'||result.status==='recovery-required'
      report(retired?'retired':'refused',result.status==='owner-retired'?'This programme artwork is no longer current. Refresh the guide.':
        result.status==='same-bytes'?'The source returned the same undecodable artwork.':
        retired?'Programme artwork storage could not confirm recovery. Refresh the guide.':'Could not retry programme artwork. Try again.')
      return
    }
    if(programmeArtworkOriginKey(result.artwork.origin)!==programmeArtworkOriginKey(failedSource.origin)){
      busy.current=false;report('refused','The replacement artwork did not match this programme.');return
    }
    report('checking','Checking replacement programme artwork')
    setManualDecoded(null);setManual({artwork:result.artwork,attempt,target,status:result.status})
  }
  useEffect(()=>{
    if(!effectiveManual||confirmedManual)return
    const timer=window.setTimeout(()=>{
      if(!alive.current||latestManual.current!==effectiveManual||generation.current!==effectiveManual.attempt||targetRef.current!==effectiveManual.target)return
      generation.current++;busy.current=false
      setManual(null);setManualDecoded(null)
      setFeedback({target:effectiveManual.target,state:'refused',message:'The replacement artwork did not confirm decoding. Try again.'})
    },15000)
    return()=>clearTimeout(timer)
  },[effectiveManual,confirmedManual])
  const registered = useRef(new Set<number>())
  useEffect(() => {
    const declared = programme?.icon
    const equivalentDeclared = declaredProgrammeArtworkAddress(declared)
    if (!baseRendered || candidate?.role !== 'source-programme-artwork' || candidate.src !== equivalentDeclared || !programme?.icon ||
        !/^https?:\/\//.test(programme.icon) || registered.current.has(index)) return
    registered.current.add(index)
    artworkEngine.registerProgrammeIcon(programme, channel ?? undefined)
  }, [baseRendered, candidate?.role, programme, channel, index])

  useEffect(() => {
    if (!candidate || isDirect) return
    let active = true
    let started = false
    const load = () => {
      if (started) return
      started = true
      const request=candidate.origin
        ? loadProgrammeArtworkReceipt(candidate.origin).then(owned=>owned?{src:owned.dataUrl,owned}:null)
        : loadProgrammeArtwork(candidate.src).then(src=>src?{src}:null)
      void request.then(data => {
        if (!active) return
        if (data) setReceipt({ index, ...data })
        else {
          if (candidate.role === 'source-programme-artwork'&&!candidate.origin) artworkEngine.registerFailedDownload(programme?.id || '', candidate.src, 'Programme artwork response unavailable')
          advance()
        }
      }).catch(() => {
        if (active) {
          if (candidate.role === 'source-programme-artwork'&&!candidate.origin) artworkEngine.registerFailedDownload(programme?.id || '', candidate.src, 'Programme artwork request failed')
          advance()
        }
      })
    }
    if (eager || typeof IntersectionObserver === 'undefined' || !containerRef.current) load()
    else {
      const observer = new IntersectionObserver(([entry]) => {
        if (entry?.isIntersecting) { observer.disconnect(); load() }
      }, { rootMargin: '300px' })
      observer.observe(containerRef.current)
      const timer = setTimeout(load, 600)
      return () => { active = false; observer.disconnect(); clearTimeout(timer) }
    }
    return () => { active = false }
    // The outer key binds the full candidate and programme owner generation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, candidate?.src, isDirect, eager])

  const status = role === 'artwork-unavailable' ? 'Programme artwork unavailable'
    : role === 'artwork-loading' ? 'Checking programme artwork'
      : role === 'custom-programme-artwork' ? 'Custom programme artwork'
        : role === 'source-programme-artwork' ? 'Programme source artwork'
          : role === 'metadata-programme-artwork' ? 'Matched programme metadata artwork' : 'Explicit programme artwork'
  return (
    <>
    <div ref={containerRef} data-artwork-role={role} className={`programme-art ${!visibleSrc ? 'is-ambient' : isPortrait ? 'is-portrait' : 'is-landscape'} ${className}`}>
      {!backdropOnly && <span className="sr-only">{status}</span>}
      {!confirmedManual && (!src ? <ProgrammeAmbientCard programme={programme} channel={channel} backdropOnly={backdropOnly} /> : (
        <>
          {isPortrait && <div className="programme-art-stage-backdrop" style={{
            position: 'absolute', inset: 0, background: 'radial-gradient(ellipse at center, var(--surface-2) 0%, var(--bg) 100%)',
            zIndex: 0, pointerEvents: 'none',
          }} aria-hidden="true" />}
          <Art key={index} src={src} alt={alt} focus={focus} eager={eager}
            onArtworkState={result => {
              if (activeBaseRequest.current===baseRequest && result.status === 'loaded' && result.sourceUrl === src) {
                setDecoded(current => current?.request===baseRequest && current.width === result.width && current.height === result.height
                  ? current : {request:baseRequest,width:result.width,height:result.height})
              }
            }}
            onError={event => {
              if(activeBaseRequest.current!==baseRequest)return
              if(candidate?.origin){
                if(!event.nativeEvent.isTrusted||!event.currentTarget.isConnected||event.currentTarget.getAttribute('src')!==src)return
                if(receipt?.index===index&&receipt.owned&&receipt.owned.dataUrl===src)setFailedSource(receipt.owned)
              }
              if (candidate?.role === 'source-programme-artwork' && !candidate.origin && /^https?:\/\//.test(candidate.src)) {
                artworkEngine.registerFailedDownload(programme?.id || '', candidate.src, 'Programme artwork decoder refused the image')
              }
              advance()
            }} />
        </>
      ))}
      {effectiveManual && <Art key={'programme-retry-'+effectiveManual.attempt}
        src={effectiveManual.artwork.dataUrl} alt={alt} focus={focus} eager
        className={'programme-art-retry-layer'+(confirmedManual?' is-revealed':' is-pending')} ariaHidden={!confirmedManual}
        onArtworkState={result=>{
          if(!alive.current||latestManual.current!==effectiveManual||generation.current!==effectiveManual.attempt||targetRef.current!==effectiveManual.target||
            !effectiveManual.target.isConnected||!busy.current||result.status!=='loaded'||result.sourceUrl!==effectiveManual.artwork.dataUrl||!result.width||!result.height)return
          busy.current=false
          if(programme?.icon)artworkEngine.registerProgrammeIcon(programme,channel??undefined)
          setManualDecoded({attempt:effectiveManual.attempt,width:result.width,height:result.height});setFailedSource(null)
          setFeedback({target:effectiveManual.target,state:'done',message:effectiveManual.status==='changed'?'Updated programme artwork decoded':'Programme artwork recovered'})
        }}
        onError={event=>{
          if(!alive.current||latestManual.current!==effectiveManual||generation.current!==effectiveManual.attempt||
            (!confirmedManual&&(targetRef.current!==effectiveManual.target||!effectiveManual.target.isConnected))||
            !event.nativeEvent.isTrusted||!event.currentTarget.isConnected||event.currentTarget.getAttribute('src')!==effectiveManual.artwork.dataUrl)return
          generation.current++;busy.current=false;setFailedSource(effectiveManual.artwork);setManual(null);setManualDecoded(null)
          const target=targetRef.current
          setFeedback(target?.isConnected?{target,state:'refused',message:'The replacement programme artwork could not be displayed.'}:null)
        }}/>}
      {children}
    </div>
    {retryControlTarget && (failedSource||currentFeedback) && createPortal(
      <div className="programme-art-retry-control">
        <button type="button" className="btn btn-secondary programme-art-retry-button"
          aria-disabled={retryPending||retryDone||currentFeedback?.state==='retired'}
          onClick={event=>{if(!retryPending&&!retryDone&&currentFeedback?.state!=='retired')void retryOwned(event)}}>
          {retryPending?'Retrying artwork…':retryDone?'Artwork decoded':'Retry programme artwork'}
        </button>
        {currentFeedback&&<p role="status" aria-label="Programme artwork retry status">{currentFeedback.message}</p>}
      </div>,retryControlTarget)}
    </>
  )
}

/** Search keeps the channel logo a separate identity; custom-only and exact
 * metadata artwork are still eligible when programme artwork is permitted. */
export function ProgrammeBackdropIfAvailable({ programme, channel, className = '' }: { programme: Programme; channel: Channel; className?: string }) {
  return <ProgrammeArt programme={programme} channel={channel} alt="" backdropOnly className={className} emptyFallback={null}/>
}
export function ProgrammeArtworkThumbnail({ programme, channel, allowed }: { programme: Programme; channel: Channel; allowed: boolean }) {
  return allowed ? <ProgrammeArt programme={programme} channel={channel} emptyFallback={<ChannelMark channel={channel} size={44}/>}/>
    : <ChannelMark channel={channel} size={44}/>
}

export const ChannelMark = memo(function ChannelMark({ channel, size = 40 }: { channel: Channel; size?: number }) {
  const mark = useRef<HTMLSpanElement>(null)
  const [revision, setRevision] = useState(0)
  const [loaded, setLoaded] = useState<{ key: string; src: string | null } | null>(null)
  const [failed, setFailed] = useState<{ key: string; src: string } | null>(null)
  const [failedCustom, setFailedCustom] = useState<{ key: string; src: string } | null>(null)
  const stalkerChannel=isStalkerChannel(channel)
  const stalkerLogo=isOwnedStalkerArtwork(channel.logoUrl)
  const observesStalker=stalkerChannel||stalkerLogo
  const readStalkerRevision=observesStalker?getStalkerRevision:noStalkerRevision
  const stalkerRevision=useSyncExternalStore(observesStalker?subscribeStalkerRevision:subscribeNoStalkerRevision,readStalkerRevision,readStalkerRevision)
  const custom = useMemo(() => {
    const receipt=stalkerChannel?currentStalkerChannelAuthority(channel):null
    if(stalkerChannel&&!receipt)return undefined
    const tvgId=stalkerChannel?receipt?.tvgId:channel.tvgId
    const exactCustom=(id:string)=>{
      const record=getCustomArtwork(id,'channel-logo')
      return !stalkerChannel||record?.contentId===id||record?.contentId==='channel:'+id||record?.contentId==='tvg:'+id?record:undefined
    }
    return exactCustom(channel.id) || (tvgId ? exactCustom(tvgId) : undefined)
  },[channel.id, channel.tvgId, channel.sourceId, channel.streamUrl, revision, stalkerRevision, stalkerChannel])
  const customSrc = custom?.dataUrl || null
  const key = JSON.stringify([channel.id, channel.tvgId, channel.sourceId, channel.streamUrl, channel.logoUrl, custom?.id, custom?.updatedAt])
  const useCustom = Boolean(customSrc && !(failedCustom?.key === key && failedCustom.src === customSrc))
  const currentStalkerLogo=!(stalkerLogo||stalkerChannel)||isExactStalkerLogo(channel)
  const dataSource = !stalkerChannel&&channel.logoUrl?.startsWith('data:') ? channel.logoUrl : null
  const source = dataSource || (currentStalkerLogo && loaded?.key === key ? loaded.src : null)
  const logo = useCustom ? customSrc : source
  useEffect(() => {
    const update = () => setRevision((previous) => previous + 1)
    window.addEventListener('kinora:custom-artwork-changed', update)
    return () => window.removeEventListener('kinora:custom-artwork-changed', update)
  }, [])
  useEffect(() => {
    // Native logo admission also refuses an absent declared URL, including
    // any old cache alias for this channel. Keep the neutral/custom fallback
    // without allocating an observer, IPC, or redundant null state update.
    if (useCustom || dataSource || !channel.logoUrl || !currentStalkerLogo) return
    let active = true
    const load = () => {
      void (stalkerLogo?resolveOwnedStalkerArtwork(channel.logoUrl!):loadChannelLogo(channel.logoUrl, channel.id, channel.tvgId)).then((data) => {
        if (active) setLoaded({ key, src: data || (!stalkerLogo && !inNativeShell() ? channel.logoUrl : null) })
      })
    }
    if (typeof IntersectionObserver === 'undefined' || !mark.current) load()
    else {
      const observer = new IntersectionObserver(([entry]) => {
        if (entry?.isIntersecting) { observer.disconnect(); load() }
      }, { rootMargin: '96px' })
      observer.observe(mark.current)
      return () => { active = false; observer.disconnect() }
    }
    return () => { active = false }
  }, [key, useCustom, dataSource, channel.id, channel.logoUrl, channel.tvgId, stalkerLogo,currentStalkerLogo])
  return (
    <span ref={mark} className="channel-mark" style={{ width: size, background: channel.mark.tone, fontSize: size * (channel.mark.text.length > 2 ? 0.3 : 0.36) }} aria-hidden="true">
      {logo && !(failed?.key === key && failed.src === logo)
        ? <img key={logo} src={logo} alt="" loading="lazy" onError={() => {
          if (useCustom) setFailedCustom({ key, src: logo })
          else setFailed({ key, src: logo })
        }} />
        : channel.mark.text}
    </span>
  )
}, (before, after) =>
  before.size === after.size &&
  before.channel.id === after.channel.id &&
  before.channel.tvgId === after.channel.tvgId &&
  before.channel.logoUrl === after.channel.logoUrl &&
  before.channel.sourceId === after.channel.sourceId &&
  before.channel.streamUrl === after.channel.streamUrl &&
  before.channel.mark.tone === after.channel.mark.tone &&
  before.channel.mark.text === after.channel.mark.text,
)

export function Switch({ checked, onChange, label, id, dataTour, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; id?: string; dataTour?: string; disabled?: boolean }) {
  return <button id={id} type="button" role="switch" disabled={disabled} aria-checked={checked} aria-label={label} className="switch" onClick={() => onChange(!checked)} data-tour={dataTour} />
}

export function Segmented<T extends string | number>({ value, options, onChange, label, className = '' }: {
  value: T; options: { value: T; label: string; icon?: IconName; name?: string }[]; onChange: (v: T) => void; label: string; className?: string
}) {
  const groupRef = useRef<HTMLDivElement>(null)
  const move = (dir: number) => {
    const i = options.findIndex((o) => o.value === value)
    const nextIdx = (i + dir + options.length) % options.length
    const next = options[nextIdx]
    if (next) {
      onChange(next.value)
      const btns = groupRef.current?.querySelectorAll<HTMLButtonElement>('button[role="radio"]')
      btns?.[nextIdx]?.focus()
    }
  }
  return (
    <div
      ref={groupRef}
      className={`segmented ${className}`}
      role="radiogroup"
      aria-label={label}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); move(1) }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); move(-1) }
      }}
    >
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1}
          onClick={() => onChange(o.value)}
          aria-label={o.label ? undefined : o.name ?? String(o.value)}
          title={o.label ? undefined : o.name}
        >
          {o.icon && <Icon name={o.icon} size={16} />}
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function StateBlock({ icon = 'info', title, children, action }: { icon?: IconName; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="state" role="status">
      <span className="icon-mark"><Icon name={icon} /></span>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  )
}

export function DemoNote({ children }: { children: ReactNode }) {
  return (
    <p className="demo-note">
      <Icon name="info" size={16} />
      <span>{children}</span>
    </p>
  )
}

export function ProgressBar({ value, label }: { value: number; label?: string }) {
  const percent = normalizeProgressPercent(value * 100)
  return (
    <div className="progress" role="progressbar" aria-label={label ?? 'Progress'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)}>
      <i style={{ width: `${percent}%` }} />
    </div>
  )
}
