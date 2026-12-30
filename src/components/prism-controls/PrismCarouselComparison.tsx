import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type MouseEvent } from 'react'
import { Icon } from '../Icon'
import { Carousel, CarouselContent, CarouselItem, CarouselViewport, type CarouselController } from '@ui-sdk/react/carousel'
import { PrismSceneDecoration, usePrismSceneRole, type PrismSceneOptions } from './PrismSceneDecoration'
import type { PrismOpticalScene } from './PrismOpticalSurface'
import { stepNativeSpring } from './prismNativeMotion'
import { carouselDestination, carouselReleaseSpeed, type DragPoint, type CarouselDirection, carouselSwipeDelta, carouselTabDelta, carouselWheelStep, carouselDirection } from './carouselMotion'
import { createCarouselBend } from './CarouselBendCanvas'
import { paintStudyFace } from './carouselStudyPaint'
import './prism-carousel-comparison.css'
import './prism-carousel-planes.css'

// The former MIT-adapted bend shader was replaced with a local strip
// projector. Preserve the original license and demo provenance below.

/*
 * Lab-only comparator fixture. The seven watermelon backdrop palettes and the
 * fruit geometry and 40px fine-grid stage are adapted from the official
 * GlassCarousel basic demo at pinned commit
 * 38ed8b9b2792e80cc6878230f395318a9c1d4d61, under its retained MIT license in
 * src/vendor/liquid-glass-source/LICENSE.upstream. This is an MIT-adapted
 * CSS artwork fixture, not independently authored reference pixels. No
 * third-party bitmap, branding or font is copied here.
 *
 * The base interaction contract follows Kinora HomeHero (Previous, Next,
 * roving tablist with arrows/Home/End). Autoplay, pause semantics, pointer
 * swipe, and interactive 3D neighbors are Lab-only extensions for parity study;
 * production Home/Streaming owners remain unchanged.
 */
const BACKDROPS = [
  { wall: '#F6EDDC', table: '#EADCC2', plate: '#FBF7EC' },
  { wall: '#B5302F', table: '#9E2828', plate: '#CC4A45' },
  { wall: '#CFE5EE', table: '#B9D5E1', plate: '#E8F3F7' },
  { wall: '#26262A', table: '#1B1B1D', plate: '#3A3A3F' },
  { wall: '#F4D58D', table: '#E8C26E', plate: '#FAE6B4' },
  { wall: '#0F3D26', table: '#0B301E', plate: '#1B5236' },
  { wall: '#F7CFCB', table: '#EFBAB5', plate: '#FBE3E0' },
] as const

function WatermelonScene({ index }: { index: number }) {
  const backdrop = BACKDROPS[index]!
  return <div className="kp-carousel-art" style={{ '--kp-fruit-wall': backdrop.wall, '--kp-fruit-table': backdrop.table, '--kp-fruit-plate': backdrop.plate } as CSSProperties} aria-hidden="true">
    <span className="kp-carousel-table" />
    <span className="kp-carousel-plate" />
    <span className="kp-carousel-slice">
      <span className="kp-carousel-rind" /><span className="kp-carousel-pith" /><span className="kp-carousel-inner-pith" /><span className="kp-carousel-flesh" />
      {[['23.7%', '24%'], ['34.2%', '45%'], ['48.5%', '52.5%'], ['62.8%', '45%'], ['73.3%', '24%'], ['37.8%', '17%'], ['48.5%', '25.5%'], ['59.2%', '17%']].map(([left, top], seed) => <span key={seed} className="kp-carousel-seed" style={{ left, top }} />)}
    </span>
  </div>
}

type ControlOptics = Pick<PrismSceneOptions,'material'|'profile'|'tint'|'tintAmount'|'frost'>
export function PrismCarouselComparison({ compact=false, stockFixture, scene, controlOptics, paginationOptics, page, defaultPage, onPageChange, loop=false, orientation='horizontal', controller }: {
  /** The current slide, numbered from one. Supplying it makes selection controlled. */
  page?: number
  /** The initial slide, numbered from one, when `page` is not supplied. */
  defaultPage?: number
  /** Reports user or autoplay page requests, numbered from one. */
  onPageChange?: (page: number) => void
  /** Allows manual previous/next navigation to wrap at either end. */
  loop?: boolean
  /** Selects the main axis and matching arrow keys, as in the pinned carousel API. */
  orientation?: 'horizontal' | 'vertical'
  /** Optional controller created by @ui-sdk/react/carousel. */
  controller?: CarouselController
  controlOptics?: ControlOptics
  paginationOptics?: ControlOptics
  compact?: boolean
  /** Exact Lab-only control ownership variants for the pinned basic demos. */
  stockFixture?: 'horizontal' | 'vertical'
  scene?: PrismOpticalScene
} = {}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const compactMode = compact || stockFixture === 'horizontal'
  const initialPage = stockFixture ? 2 : compact ? 2 : 3
  // Keep the existing Lab controls and start slide. The compact specimen
  // uses the second page (the demo page numbers start at one).
  const normalizePage = (value: number) => Math.min(BACKDROPS.length, Math.max(1, Number.isFinite(value) ? Math.trunc(value) : 1))
  const [uncontrolledPage, setUncontrolledPage] = useState(() => normalizePage(defaultPage ?? initialPage))
  const selected = normalizePage(page ?? uncontrolledPage) - 1
  const [reducedMotion, setReducedMotion] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'reduce')
  const [rotationEnabled, setRotationEnabled] = useState(false)
  const [rotationChanged, setRotationChanged] = useState(false)
  const [hovered, setHovered] = useState(false)
  const hoveredCurrent = useRef(false)
  const [hidden, setHidden] = useState(() => document.visibilityState === 'hidden')
  const symbolRef = useRef<HTMLSpanElement>(null)
  // One transition per activation. A later optical repaint must not
  // restart an already settled symbol, even on the same native button.
  useLayoutEffect(() => {
    if (!rotationChanged) return
    const glyph = symbolRef.current
    const owner = glyph?.closest('.kp-carousel-compact-play[data-disc-light], .kp-carousel-stock-horizontal-controls')
    const plane = owner?.querySelector('canvas[data-optical-ready]')
    const consume = () => {
      if (symbolRef.current !== glyph) return
      glyph?.removeAttribute('data-arriving')
      setRotationChanged(false)
    }
    if (!glyph || !plane || !owner || reducedMotion || hidden || typeof MutationObserver === 'undefined') {
      const frame = window.requestAnimationFrame(consume)
      return () => window.cancelAnimationFrame(frame)
    }
    const done = (event: AnimationEvent) => {
      if (event.target === glyph && event.animationName === 'kp-rotation-arrival') consume()
    }
    glyph.addEventListener('animationend',done)
    glyph.addEventListener('animationcancel',done)
    const witness = new MutationObserver(records => {
      if (records.some(record => record.type === 'attributes'
        ? (record.target === plane || record.target === owner) &&
          (record.oldValue === null || !(record.target as Element).hasAttribute(record.attributeName!))
        : Array.from(record.removedNodes).some(node => node.contains(plane) || node.contains(owner)))) consume()
    })
    witness.observe(owner,{attributeFilter:['data-optical-ready','data-disc-light'], attributeOldValue:true, childList:true, subtree:true})
    // The renderer/host may be moved out and back under a different ancestor
    // without unmounting this glyph. Observe its live parent chain so an
    // ancestor ABA retires the one-shot before a later paint can reuse it.
    for (let ancestor = owner.parentElement; ancestor; ancestor = ancestor.parentElement) {
      witness.observe(ancestor,{childList:true})
    }
    glyph.dataset.arriving = ''
    // Suppressed CSS animations need not emit an end event.
    const timeout = window.setTimeout(consume, 400)
    return () => {
      window.clearTimeout(timeout)
      witness.disconnect()
      glyph.removeEventListener('animationend',done)
      glyph.removeEventListener('animationcancel',done)
      glyph.removeAttribute('data-arriving')
    }
  }, [rotationEnabled, rotationChanged, reducedMotion, hidden, compactMode])
  const [stageOwner, setStageOwner] = useState<HTMLDivElement | null>(null)
  const [sceneCanvas, setSceneCanvas] = useState<HTMLCanvasElement | null>(null)
  const [stageScene, setStageScene] = useState<PrismOpticalScene | null>(null)
  const backdrop = scene ?? stageScene
  const homeControls = usePrismSceneRole('homeControls', Boolean(backdrop))
  const rotationCurrent = useRef(false)
  const selectedCurrent = useRef(selected)
  selectedCurrent.current = selected
  const pendingTabFocus = useRef<{ origin: HTMLButtonElement; next: number } | null>(null)
  const wheel = useRef({ distance: 0, lastAt: -Infinity, consumed: false })
  const suppressedOwners = useRef(new Map<string, number>())
  // isPrimary is per pointer type, not a global gesture lock. Keep at most one
  // ignored primary occurrence for each standard pointer type (plus unknown).
  const ignoredPrimary = useRef(new Map<string, number>())
  const lastPrimaryRelease = useRef<number|null>(null)
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])
  const pointer = useRef<{ id: number; selectedAtStart: number; startX: number; startY: number; startAt: number; lastX: number; pitch: number; direction: CarouselDirection; orientation:'horizontal'|'vertical'; measured: boolean; origin: number; takeup: number; samples: DragPoint[]; kind: string; horizontalDrag: boolean; verticalGesture: boolean } | null>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const currentRef = useRef<HTMLDivElement>(null)
  const bendStartRef = useRef<HTMLCanvasElement>(null)
  const bendEndRef = useRef<HTMLCanvasElement>(null)
  const activeScene = useRef<PrismOpticalScene | null>(null)
  const bendRenderer = useRef<ReturnType<typeof createCarouselBend> | null>(null)
  const springFrame = useRef(0)
  const tablistId = `${uid}-tabs`
  const panelId = `${uid}-panel`
  const stageId = `${uid}-stage`
  const controlsId = `${uid}-control-glass`
  const rotate = (enabled: boolean) => {
    if(enabled!==rotationCurrent.current)setRotationChanged(true)
    rotationCurrent.current = enabled
    setRotationEnabled(enabled)
  }
  const resetTrack = () => {
    const gesture = pointer.current
    pointer.current = null
    const panel = currentRef.current
    if (gesture) {
      suppressedOwners.current.set(gesture.kind, gesture.id)
      if (panel?.hasPointerCapture?.(gesture.id)) panel.releasePointerCapture(gesture.id)
    }
    window.cancelAnimationFrame(springFrame.current)
    springFrame.current = 0
    trackRef.current?.style.removeProperty('--kp-carousel-drag-offset')
    if (gesture) bendRenderer.current?.draw('pointer')
  }
  useLayoutEffect(() => {
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') resetTrack()
    }
    window.addEventListener('keydown', escape)
    window.addEventListener('blur', resetTrack)
    window.addEventListener('resize', resetTrack)
    return () => {
      window.removeEventListener('keydown', escape)
      window.removeEventListener('blur', resetTrack)
      window.removeEventListener('resize', resetTrack)
      resetTrack()
    }
  }, [])
  useLayoutEffect(() => resetTrack(), [compactMode])
  const moveTo = (index: number, focusFrom?: HTMLButtonElement) => {
    resetTrack()
    rotate(false)
    const requested = Math.trunc(index)
    const next = loop
      ? ((requested % BACKDROPS.length) + BACKDROPS.length) % BACKDROPS.length
      : Math.min(BACKDROPS.length-1,Math.max(0,requested))
    // This focus request belongs to the currently focused physical tab, not
    // to a future RAF. Even the same selected index cannot revive it.
    pendingTabFocus.current = focusFrom && next !== selectedCurrent.current ? { origin: focusFrom, next } : null
    if (next === selectedCurrent.current) return
    onPageChange?.(next + 1)
    if (page !== undefined) return
    selectedCurrent.current = next
    setUncontrolledPage(next + 1)
  }
  useLayoutEffect(() => {
    const request = pendingTabFocus.current
    pendingTabFocus.current = null
    if (!request || request.next !== selected || selectedCurrent.current !== selected || document.activeElement !== request.origin) return
    const target = tabRefs.current[selected]
    if (!target?.isConnected || !request.origin.isConnected || !stageOwner || !stageOwner.contains(request.origin) || !stageOwner.contains(target) || target.getAttribute('aria-selected') !== 'true') return
    target.focus()
  }, [selected, stageOwner])
  useLayoutEffect(() => {
    const retire = (event: Event) => {
      const pending = pendingTabFocus.current
      if (pending && (event.type === 'pointerdown' || event.type === 'focusout' || event.target !== pending.origin)) pendingTabFocus.current = null
    }
    document.addEventListener('focusin', retire, true)
    document.addEventListener('focusout', retire, true)
    document.addEventListener('pointerdown', retire, true)
    return () => { pendingTabFocus.current = null; document.removeEventListener('focusin', retire, true); document.removeEventListener('focusout', retire, true); document.removeEventListener('pointerdown', retire, true) }
  }, [])
  useLayoutEffect(() => {
    if (!stageOwner) return
    const updateDirection = () => {
      const direction = carouselDirection(stageOwner)
      if (stageOwner.dataset.carouselDirection !== direction) {
        if (pointer.current?.direction !== direction) resetTrack()
        stageOwner.dataset.carouselDirection = direction
      }
    }
    updateDirection()
    const observer = new MutationObserver(updateDirection)
    for (let owner: HTMLElement | null = stageOwner; owner; owner = owner.parentElement) observer.observe(owner, { attributes: true, attributeFilter: ['dir', 'class', 'style'] })
    window.addEventListener('resize', updateDirection)
    return () => { observer.disconnect(); window.removeEventListener('resize', updateDirection) }
  }, [stageOwner])
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => {
      const reduced = query.matches || document.documentElement.dataset.motion === 'reduce'
      setReducedMotion(reduced)
      if (reduced) { rotationCurrent.current = false; setRotationEnabled(false) }
    }
    const observer = new MutationObserver(update)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] })
    query.addEventListener('change', update); update()
    return () => { observer.disconnect(); query.removeEventListener('change', update) }
  }, [])
  useEffect(() => {
    const update = () => {
      const next = document.visibilityState === 'hidden'
      setHidden(next)
      // Cancel the live gesture and visual return in a background document.
      if (next) {
        pendingTabFocus.current = null
        resetTrack()
      }
    }
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  const remaining = useRef(3000)
  useEffect(() => {
    if (!rotationEnabled || reducedMotion) {
      remaining.current = 3000
      return
    }
    if (hovered || hidden) return
    const start = performance.now()
    const delay = remaining.current
    let advanced = false
    const timer = window.setTimeout(() => {
      if (!rotationCurrent.current || hoveredCurrent.current || document.visibilityState === 'hidden') return
      advanced = true
      // An undecided touch must not outlive its slide, even if autoplay
      // cycles back to the same index before the first horizontal move.
      if (pointer.current) resetTrack()
      const next = (selectedCurrent.current + 1) % BACKDROPS.length
      onPageChange?.(next + 1)
      if (page === undefined) {
        selectedCurrent.current = next
        setUncontrolledPage(next + 1)
      }
    }, delay)
    return () => {
      window.clearTimeout(timer)
      remaining.current = advanced ? 3000 : Math.max(0,delay - (performance.now()-start))
    }
  }, [rotationEnabled, reducedMotion, hovered, hidden, selected, page, onPageChange])
  useEffect(() => () => {
    window.cancelAnimationFrame(springFrame.current)
    pendingTabFocus.current = null
  }, [])
  // The carousel owns this small stage backdrop scene. It paints the same
  // token-backed solid and fine grid as the visible stage; no DOM capture or
  // third-party renderer participates in the optical surface.
  useLayoutEffect(() => {
    if (!stageOwner || !sceneCanvas || typeof ResizeObserver==='undefined' || typeof MutationObserver==='undefined') return
    let revision = 0
    let controller: AbortController | null = null
    let disposed = false
    const context = sceneCanvas.getContext('2d', { alpha: false })
    if (!context) { setStageScene(null); return }
    const publish = () => {
      if (disposed || !stageOwner.isConnected) return
      controller?.abort()
      const nextController = new AbortController()
      controller = nextController
      const bounds = sceneCanvas.getBoundingClientRect()
      if (bounds.width <= 0 || bounds.height <= 0) { activeScene.current = null; setStageScene(null); return }
      const scale = Math.min(2, Math.max(1, window.devicePixelRatio || 1))
      sceneCanvas.width = Math.max(1, Math.round(bounds.width * scale))
      sceneCanvas.height = Math.max(1, Math.round(bounds.height * scale))
      context.setTransform(scale, 0, 0, scale, 0, 0)
      const style = getComputedStyle(stageOwner)
      context.globalAlpha = 1
      context.fillStyle = style.backgroundColor || '#202124'
      context.fillRect(0, 0, bounds.width, bounds.height)
      context.globalAlpha = .1
      context.strokeStyle = style.color || '#ffffff'
      context.lineWidth = 1
      context.beginPath()
      for (let x = .5; x < bounds.width; x += 40) { context.moveTo(x, 0); context.lineTo(x, bounds.height) }
      for (let y = .5; y < bounds.height; y += 40) { context.moveTo(0, y); context.lineTo(bounds.width, y) }
      context.stroke()
      context.globalAlpha = 1
      let publication!: PrismOpticalScene
      publication = {
        source: sceneCanvas,
        bounds: { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height },
        revision: ++revision,
        signal: nextController.signal,
        isCurrent: () => {
          const now = sceneCanvas.getBoundingClientRect()
          return !disposed && !nextController.signal.aborted && activeScene.current === publication && stageOwner.isConnected &&
            now.left === bounds.left && now.top === bounds.top && now.width === bounds.width && now.height === bounds.height
        },
      }
      activeScene.current = publication
      setStageScene(publication)
    }
    const resize = new ResizeObserver(publish)
    resize.observe(stageOwner)
    resize.observe(sceneCanvas)
    const mutations = new MutationObserver(publish)
    mutations.observe(stageOwner, { attributes: true, attributeFilter: ['class', 'style', 'dir'] })
    mutations.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] })
    window.addEventListener('resize', publish)
    window.addEventListener('scroll', publish, true)
    publish()
    return () => {
      disposed = true
      controller?.abort()
      if (activeScene.current?.source === sceneCanvas) activeScene.current = null
      resize.disconnect(); mutations.disconnect()
      window.removeEventListener('resize', publish)
      window.removeEventListener('scroll', publish, true)
      setStageScene(current => current?.source === sceneCanvas ? null : current)
    }
  }, [stageOwner, sceneCanvas])
  const bendAllowed = Boolean(homeControls) && !reducedMotion && !hidden
  useLayoutEffect(() => {
    const viewport = currentRef.current, start = bendStartRef.current, end = bendEndRef.current
    if (!bendAllowed || !viewport || !start || !end || !homeControls || !backdrop) return
    const fallbackQuery = window.matchMedia('(forced-colors: active), (prefers-contrast: more), (prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (hover: none), (pointer: coarse)')
    const renderer = createCarouselBend({
      viewport,
      canvases: [start, end],
      reducedMotion: () => {
        const root = document.documentElement
        const tier = root.style.getPropertyValue('--material-homeControls-tier-effective').trim()
        const filter = root.style.getPropertyValue('--material-homeControls-filter-effective').trim()
        return !bendAllowed || backdrop.signal.aborted || !backdrop.isCurrent() || !homeControls.isCurrent() || (tier ? tier !== 'full' || filter === 'none' : root.dataset.materialTier !== 'full') ||
          root.dataset.materialStyle !== 'optical' || root.dataset.motion === 'reduce' || root.dataset.transparency === 'reduced' || root.dataset.mode === 'tv' ||
          fallbackQuery.matches
      },
      paintArt: paintStudyFace,
      faces: () => Array.from(viewport.querySelectorAll<HTMLElement>('.kp-carousel-side-before .kp-carousel-art, .kp-carousel-active-slide .kp-carousel-art, .kp-carousel-side-after .kp-carousel-art')),
    })
    bendRenderer.current = renderer
    const capabilityChanged = () => renderer.invalidate()
    backdrop.signal.addEventListener('abort',renderer.remove,{once:true})
    homeControls.signal.addEventListener('abort',renderer.remove,{once:true})
    fallbackQuery.addEventListener('change', capabilityChanged)
    return () => {
      backdrop.signal.removeEventListener('abort',renderer.remove)
      homeControls.signal.removeEventListener('abort',renderer.remove)
      fallbackQuery.removeEventListener('change',capabilityChanged)
      renderer.remove()
      if(bendRenderer.current===renderer)bendRenderer.current=null
    }
  }, [bendAllowed,backdrop,homeControls])
  useLayoutEffect(() => { bendRenderer.current?.invalidate() }, [selected])
  useEffect(() => {
    if (reducedMotion) resetTrack()
  }, [reducedMotion])
  // React wheel listeners are passive. The scoped native listener owns
  // horizontal trackpad gestures; vertical page scroll remains native.
  useEffect(() => {
    const panel = currentRef.current
    if (!panel) return
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || !event.cancelable) return
      const vertical = orientation === 'vertical'
      const result = carouselWheelStep(wheel.current, vertical ? event.deltaY : event.deltaX, vertical ? event.deltaX : event.deltaY, event.deltaMode,
        performance.now(), vertical ? panel.clientHeight : panel.clientWidth, vertical ? 'ltr' : carouselDirection(panel))
      wheel.current = result.state
      if (!result.horizontal) return
      event.preventDefault()
      if (result.delta) moveTo(selectedCurrent.current + result.delta)
    }
    panel.addEventListener('wheel', onWheel, { passive: false })
    return () => panel.removeEventListener('wheel', onWheel)
  }, [orientation])
  const returnTrackToCenter = (x: number, velocity: number) => {
    window.cancelAnimationFrame(springFrame.current)
    const track = trackRef.current
    if (!track) return
    const state = { x, v: velocity }
    if (reducedMotion || (!x && !velocity)) {
      track.style.removeProperty('--kp-carousel-drag-offset')
      return
    }
    let lastAt = performance.now()
    let ticket = 0
    const frame = (now: number) => {
      if (ticket !== springFrame.current || trackRef.current !== track || !track.isConnected) return
      const moving = stepNativeSpring(state, 0, { omega: 18.5, zeta: Math.abs(velocity) >= 500 ? .88 : 1 }, Math.max(0, (now - lastAt) / 1000))
      lastAt = now
      track.style.setProperty('--kp-carousel-drag-offset', `${state.x}px`)
      bendRenderer.current?.draw('spring')
      if (ticket !== springFrame.current) return
      if (moving && (Math.abs(state.x) > .05 || Math.abs(state.v) > .5)) ticket = springFrame.current = window.requestAnimationFrame(frame)
      else {
        track.style.removeProperty('--kp-carousel-drag-offset')
        springFrame.current = 0
      }
    }
    ticket = springFrame.current = window.requestAnimationFrame(frame)
  }
  const measuredSpacing = () => {
    const track = trackRef.current
    // Measure painted centres. A shared drag offset cancels in the
    // difference, even when a new pointer interrupts a moving spring.
    const before = track?.querySelector('.kp-carousel-side-before')?.getBoundingClientRect()
    const after = track?.querySelector('.kp-carousel-side-after')?.getBoundingClientRect()
    if (!before || !after) return 0
    return orientation === 'vertical'
      ? before.height && after.height ? Math.abs((after.top + after.bottom) - (before.top + before.bottom)) / 4 : 0
      : before.width && after.width ? Math.abs((after.left + after.right) - (before.left + before.right)) / 4 : 0
  }
  // A coordinate belongs to the original layout. A new column width or
  // direction must never turn a held drag into navigation on release.
  const validDragSpace = (panel: HTMLElement, gesture: NonNullable<typeof pointer.current>) => {
    const now = measuredSpacing()
    if (selectedCurrent.current !== gesture.selectedAtStart || carouselDirection(panel) !== gesture.direction || orientation !== gesture.orientation ||
        (gesture.measured ? !Number.isFinite(now) || Math.abs(now-gesture.pitch) > .25 : now > 0)) {
      resetTrack()
      return false
    }
    return true
  }
  const pointerKind = (event: PointerEvent<HTMLDivElement>) => ['mouse','touch','pen'].includes(event.pointerType) ? event.pointerType : 'other'
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    lastPrimaryRelease.current = null
    if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return
    const kind = pointerKind(event)
    const active = pointer.current
    if (active?.id === event.pointerId) return
    // A fresh primary occurrence can reuse an ID. Retire only tickets for
    // this type/ID, never the unrelated first owner's pending drag click.
    for (const tickets of [ignoredPrimary.current,suppressedOwners.current]) {
      tickets.delete(kind)
      for (const [type,id] of tickets) if (id === event.pointerId) tickets.delete(type)
    }
    if (active) {
      ignoredPrimary.current.set(kind,event.pointerId)
      return
    }
    window.cancelAnimationFrame(springFrame.current)
    springFrame.current = 0
    const track = trackRef.current
    const origin = parseFloat(track?.style.getPropertyValue('--kp-carousel-drag-offset') ?? '') || 0
    const activeSlide = track?.querySelector<HTMLElement>('.kp-carousel-active-slide')
    const width = orientation === 'vertical' ? activeSlide?.offsetHeight ?? 0 : activeSlide?.offsetWidth ?? 0
    const spacing = measuredSpacing()
    const measured = Number.isFinite(spacing) && spacing>0
    const pitch = measured ? spacing :
      width ? width + (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) : 0
    const now = event.nativeEvent.timeStamp
    // Both full and compact strips use the same contact distance.
    // Legacy narrow projected thumbnails retain their direct mapping.
    const takeup = measured && (compactMode || spacing > width) ? (kind==='mouse' ? 4 : 8) : 0
    pointer.current = { id:event.pointerId, selectedAtStart:selectedCurrent.current, kind, pitch, direction:carouselDirection(event.currentTarget), orientation,
      measured, origin, takeup, samples:[{at:now,x:orientation === 'vertical' ? event.clientY : event.clientX}],
      startX: event.clientX, startY: event.clientY, startAt: now, lastX: orientation === 'vertical' ? event.clientY : event.clientX,
      horizontalDrag: false, verticalGesture: false }
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = pointer.current
    if (!gesture || gesture.id !== event.pointerId || !validDragSpace(event.currentTarget, gesture)) return
    const dx = gesture.orientation === 'vertical' ? event.clientY - gesture.startY : event.clientX - gesture.startX
    const dy = gesture.orientation === 'vertical' ? event.clientX - gesture.startX : event.clientY - gesture.startY
    gesture.lastX = gesture.orientation === 'vertical' ? event.clientY : event.clientX
    const samples = event.nativeEvent.getCoalescedEvents?.()
    for (const point of samples?.length ? samples : [event.nativeEvent]) {
      if (point.timeStamp <= gesture.samples.at(-1)!.at) continue
      gesture.samples.push({at:point.timeStamp,x:gesture.orientation === 'vertical' ? point.clientY : point.clientX})
      if (gesture.samples.length > 20) gesture.samples.shift()
    }
    const slop = gesture.takeup || 10
    if (!gesture.horizontalDrag && Math.abs(dy) > slop && Math.abs(dy) >= Math.abs(dx)) gesture.verticalGesture = true
    if (!gesture.verticalGesture && (gesture.horizontalDrag || (Math.abs(dx) > slop && Math.abs(dx) > Math.abs(dy)))) {
      if (!gesture.horizontalDrag && typeof event.currentTarget.setPointerCapture === 'function') {
        try { event.currentTarget.setPointerCapture(event.pointerId) } catch { resetTrack(); return }
      }
      // Stop autoplay only after a primary-axis gesture commits.
      rotate(false)
      // Move the origin exactly once. Subsequent reversals follow the hand
      // immediately, without a second gap around the original press point.
      if (!gesture.horizontalDrag) gesture.origin -= Math.sign(dx)*gesture.takeup
      gesture.horizontalDrag = true
      event.preventDefault()
      const limit = gesture.pitch || 120
      trackRef.current?.style.setProperty('--kp-carousel-drag-offset', `${Math.max(-limit, Math.min(limit, gesture.origin + dx))}px`)
      bendRenderer.current?.draw('pointer')
    }
  }
  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = pointer.current
    const ignored = [...ignoredPrimary.current].find(([,id]) => id === event.pointerId)
    const suppressed = [...suppressedOwners.current.values()].includes(event.pointerId)
    if (event.type === 'pointerup') {
      // An untracked release must not masquerade as the preceding admitted
      // release when a legacy MouseEvent click lacks a native pointer ID.
      lastPrimaryRelease.current = gesture?.id === event.pointerId || ignored || suppressed ? event.pointerId : null
    } else if (ignored) {
      ignoredPrimary.current.delete(ignored[0])
      if (lastPrimaryRelease.current === event.pointerId) lastPrimaryRelease.current = null
    } else if (gesture?.id === event.pointerId && lastPrimaryRelease.current === event.pointerId) {
      lastPrimaryRelease.current = null
    }
    if (!gesture || gesture.id !== event.pointerId || !validDragSpace(event.currentTarget, gesture)) return
    pointer.current = null
    const canceled = event.type !== 'pointerup'
    const endX = canceled ? gesture.lastX : gesture.orientation === 'vertical' ? event.clientY : event.clientX
    const endY = gesture.orientation === 'vertical' ? event.clientX - gesture.startX : canceled ? 0 : event.clientY - gesture.startY
    const dx = endX - (gesture.orientation === 'vertical' ? gesture.startY : gesture.startX)
    const dy = endY
    const direction = gesture.direction
    const limit = gesture.pitch || 120
    const travel = gesture.horizontalDrag ? Math.max(-limit, Math.min(limit, gesture.origin + dx)) : gesture.origin
    const speed = canceled || !gesture.horizontalDrag ? 0 : carouselReleaseSpeed(gesture.samples, event.nativeEvent.timeStamp)
    const delta = canceled || gesture.verticalGesture ? 0 : gesture.pitch
      ? (gesture.horizontalDrag ? carouselDestination(travel, speed, gesture.pitch, gesture.orientation === 'vertical' ? 'ltr' : direction) : 0)
      : carouselSwipeDelta(dx, dy, dx / Math.max(1,event.nativeEvent.timeStamp-gesture.startAt), gesture.orientation === 'vertical' ? 'ltr' : direction)
    if (gesture.horizontalDrag || gesture.verticalGesture || delta || canceled) suppressedOwners.current.set(pointerKind(event),event.pointerId)
    if (delta) moveTo(selectedCurrent.current + delta)
    // Rebase the new centre under the same physical point on handoff.
    const offset = travel + delta * gesture.pitch * (gesture.orientation === 'vertical' || direction === 'ltr' ? 1 : -1)
    if (offset) trackRef.current?.style.setProperty('--kp-carousel-drag-offset', `${offset}px`)
    returnTrackToCenter(offset, offset ? speed * 1000 : 0)
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }
  const captureNeighborClick = (event: MouseEvent<HTMLDivElement>) => {
    if (event.detail === 0) return // Native keyboard/assistive activation is not a pointer receipt.
    const native = event.nativeEvent
    // Older event implementations expose click as MouseEvent; its preceding
    // admitted primary release still identifies this local click occurrence.
    const id = 'pointerId' in native && typeof native.pointerId === 'number' && native.pointerId >= 0
      ? native.pointerId : lastPrimaryRelease.current
    const released = id !== null && lastPrimaryRelease.current === id
    if (released) lastPrimaryRelease.current = null
    const foreign = [...ignoredPrimary.current].find(([,ignoredId]) => ignoredId === id)
    const ticket = [...suppressedOwners.current].find(([,ownerId]) => ownerId === id)
    if (foreign || pointer.current || ticket || !released) {
      if (foreign) ignoredPrimary.current.delete(foreign[0])
      // A click during an active gesture is not its eventual release.
      // A matching retired native ID (or exact preceding legacy release)
      // alone may consume its own ticket. Untracked and keyboard clicks
      // can never retire the admitted drag owner's fence.
      if (ticket && pointer.current?.id !== id) suppressedOwners.current.delete(ticket[0])
      event.preventDefault(); event.stopPropagation()
    }
  }
  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    let next: number | undefined
    const direction = carouselDirection(event.currentTarget)
    const delta = carouselTabDelta(event.key, direction, orientation)
    // A roving tab may still own focus after autoplay changed the selected slide.
    const focusedIndex = tabRefs.current.findIndex(node => node === event.target)
    if (focusedIndex < 0) return
    if (delta) next = focusedIndex + delta
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = BACKDROPS.length - 1
    if (next === undefined) return
    const origin = event.target instanceof HTMLElement ? event.target.closest<HTMLButtonElement>('button[role="tab"]') : null
    if (!origin || document.activeElement !== origin || !event.currentTarget.contains(origin)) return
    event.preventDefault()
    event.stopPropagation()
    moveTo(next, origin)
  }

  const onPanelKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const delta = carouselTabDelta(event.key, carouselDirection(event.currentTarget), orientation)
    const next = delta ? selectedCurrent.current + delta : event.key === 'Home' ? 0 :
      event.key === 'End' ? BACKDROPS.length - 1 : undefined
    if (next === undefined) return
    event.preventDefault()
    event.stopPropagation()
    moveTo(next)
  }
  const neighborCopy = <span aria-hidden="true" className="kp-carousel-copy"><strong>Watermelon</strong><span>Not just a fruit</span></span>
  const pageIndicators = <div id={tablistId} className="kp-carousel-tabs" data-playing={rotationEnabled||undefined} data-paused={(hovered||hidden)||undefined} role="tablist" aria-orientation={orientation} aria-label="Hero slides" onKeyDown={onTabKeyDown}>
    {BACKDROPS.map((_, index) => <button key={index} ref={node => { tabRefs.current[index] = node }} id={`${uid}-tab-${index}`} type="button" role="tab" aria-label={`Slide ${index + 1}`} aria-selected={selected === index} aria-controls={panelId} tabIndex={selected === index ? 0 : -1} onClick={() => moveTo(index)}>{rotationEnabled && selected===index && <span aria-hidden="true" className="kp-carousel-progress"/>}</button>)}
  </div>
  // The rotating disc transmits the scene below it. It is a separate
  // surface from the smoked pager. An explicit control treatment wins.
  const disc:ControlOptics = controlOptics ?? {
    material:'hybrid',profile:'carousel-disc-dark',frost:5,
    tint:[0,0,0],tintAmount:.35,
  }
  const playControl = <button type="button" className="kp-carousel-rotation-toggle" aria-pressed={rotationEnabled} disabled={reducedMotion}
    aria-label={reducedMotion ? 'Slide rotation disabled for reduced motion' : rotationEnabled ? 'Pause slide rotation' : 'Start slide rotation'}
    title={reducedMotion ? 'Automatic rotation is off for reduced motion' : undefined}
    onClick={()=>{if(!reducedMotion&&!hidden)rotate(!rotationCurrent.current)}}>
    {compactMode ? <span ref={symbolRef} key={rotationEnabled ? "pause" : "play"} className="kp-rotation-symbol" data-swapped={rotationChanged||undefined}>
      {rotationEnabled ?
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
        <rect x="4" y="4" width="6" height="16" rx="2.5" />
        <rect x="14" y="4" width="6" height="16" rx="2.5" />
      </svg> :
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
        {/* Three rounded turns around the play triangle's optical centre. */}
        <path d="M18.8906 12.846C18.5371 14.189 16.8667 15.138 13.5257 17.0361C10.296 18.8709 8.6812 19.7884 7.37983 19.4196C6.8418 19.2671 6.35159 18.9776 5.95624 18.5787C5 17.6139 5 15.7426 5 12C5 8.2574 5 6.3861 5.95624 5.42132C6.35159 5.02245 6.8418 4.73288 7.37983 4.58042C8.6812 4.21165 10.296 5.12907 13.5257 6.96393C16.8667 8.86197 18.5371 9.811 18.8906 11.154C19.0365 11.7084 19.0365 12.2916 18.8906 12.846Z" />
      </svg>}
    </span> : <Icon name={rotationEnabled ? 'pause' : 'playOutline'} size={18} stroke={1.5} />}
  </button>
  return <section className="kp-lab-carousel-comparison" data-sample="carousel" aria-label="Kinora Home carousel comparison study">
    {!compactMode && !stockFixture && <header className="kp-carousel-study-heading">
      <h2>Carousel · Kinora Home interaction</h2>
      <p>Same seven scenes and selected index as the reference. This Lab-only candidate starts stopped, with opt-in rotation, pointer and trackpad gestures, and native side preview controls. Additional Previous and Next buttons are Kinora-only; Home and Streaming are unchanged.</p>
    </header>}
    {controller && <div className="kp-carousel-controller-bridge" aria-hidden="true" inert>
      <Carousel controller={controller} page={selected + 1} orientation={orientation} loop={loop} onPageChange={(next, details) => {
        if (details.reason === 'imperative') moveTo(next - 1)
      }}>
        <CarouselViewport><CarouselContent>{BACKDROPS.map((_, index) => <CarouselItem key={index} aria-label={`Slide ${index + 1}`} />)}</CarouselContent></CarouselViewport>
      </Carousel>
    </div>}
    <div id={stageId} ref={setStageOwner} className="kp-carousel-reference-stage" data-orientation={orientation} data-compact={compactMode || undefined} data-stock-fixture={stockFixture} data-external-scene={scene ? "" : undefined} data-reference-stage="fine-grid" data-reduced-motion={reducedMotion || undefined}
      onMouseEnter={() => { hoveredCurrent.current = true; setHovered(true) }} onMouseLeave={() => { hoveredCurrent.current = false; setHovered(false) }}
      onFocusCapture={event => { if (!(event.target as Element).closest('.kp-carousel-rotation-toggle')) rotate(false) }}>
      {!scene && <canvas className="kp-carousel-background" ref={setSceneCanvas} aria-hidden="true" />}
      <div id={panelId} ref={currentRef} className="kp-carousel-current" role="tabpanel" tabIndex={0} aria-labelledby={`${uid}-tab-${selected}`} onKeyDown={onPanelKeyDown}
        onDragStart={event=>event.preventDefault()} onClickCapture={captureNeighborClick} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerLeave={event => { if (pointer.current && !pointer.current.horizontalDrag) onPointerEnd(event) }} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd} onLostPointerCapture={event => { if (event.target === event.currentTarget) onPointerEnd(event) }}>
        <div className="kp-carousel-track" ref={trackRef}>
          <button type="button" className="kp-carousel-side kp-carousel-side-before" aria-label="Previous slide preview" onClick={() => moveTo(selectedCurrent.current - 1)}><WatermelonScene index={(selected - 1 + BACKDROPS.length) % BACKDROPS.length} />{neighborCopy}</button>
          <article className="kp-carousel-active-slide" role="group" aria-roledescription="slide" aria-label={`${selected + 1} of ${BACKDROPS.length}`}>
            <WatermelonScene index={selected} />
            <div className="kp-carousel-copy"><strong>Watermelon</strong><span>Not just a fruit</span></div>
          </article>
          <button type="button" className="kp-carousel-side kp-carousel-side-after" aria-label="Next slide preview" onClick={() => moveTo(selectedCurrent.current + 1)}><WatermelonScene index={(selected + 1) % BACKDROPS.length} />{neighborCopy}</button>
        </div>
        <canvas ref={bendStartRef} className="kp-carousel-bend-plane" aria-hidden="true" hidden />
        <canvas ref={bendEndRef} className="kp-carousel-bend-plane" aria-hidden="true" hidden />
      </div>
      {stockFixture === 'horizontal' ? <div id={controlsId} className="kp-carousel-control-material material-surface kp-scene-host kp-carousel-stock-horizontal-controls" data-material-surface="homeControls" data-scene-host={backdrop ? '' : undefined} role="group" aria-label="Carousel controls">
        <PrismSceneDecoration options={{ scene: backdrop, role: 'homeControls', material: 'clear', edgeFamily: 'panel' } satisfies PrismSceneOptions} defaultRadius={999} defaultMaterial="clear" family="button" />
        <div className="kp-carousel-stock-horizontal-controls-content">
          <div className="kp-carousel-stock-play">{playControl}</div>
          <div className="kp-carousel-stock-pagination">{pageIndicators}</div>
        </div>
      </div> : stockFixture === 'vertical' ? <div id={controlsId} className="kp-carousel-stock-vertical-controls" role="group" aria-label="Carousel controls">
        <div className="kp-carousel-control-material material-surface kp-scene-host kp-carousel-stock-vertical-group kp-carousel-stock-vertical-playback" data-material-surface="homeControls" data-scene-host={backdrop ? '' : undefined} role="group" aria-label="Carousel playback and pages">
          <PrismSceneDecoration options={{ scene: backdrop, role: 'homeControls', material: 'clear', edgeFamily: 'panel' } satisfies PrismSceneOptions} defaultRadius={999} defaultMaterial="clear" family="button" />
          {playControl}
          {pageIndicators}
        </div>
        <div className="kp-carousel-control-material material-surface kp-scene-host kp-carousel-stock-vertical-group kp-carousel-stock-vertical-arrows" data-material-surface="homeControls" data-scene-host={backdrop ? '' : undefined} role="group" aria-label="Slide navigation">
          <PrismSceneDecoration options={{ scene: backdrop, role: 'homeControls', material: 'clear', edgeFamily: 'panel' } satisfies PrismSceneOptions} defaultRadius={999} defaultMaterial="clear" family="button" />
          <button type="button" className="kp-carousel-arrow" data-axis-direction="up" aria-label="Previous slide" onClick={() => moveTo(selectedCurrent.current - 1)}><Icon name="up" size={18} /></button>
          <button type="button" className="kp-carousel-arrow" data-axis-direction="down" aria-label="Next slide" onClick={() => moveTo(selectedCurrent.current + 1)}><Icon name="down" size={18} /></button>
        </div>
      </div> : compact ? <div id={controlsId} className="kp-carousel-compact-controls" role="group" aria-label="Carousel controls">
        <div className="kp-carousel-control-material kp-carousel-compact-play kp-scene-host" data-disc-light={controlOptics ? undefined : "scene"} data-material-surface="homeControls" data-scene-host={backdrop ? '' : undefined}>
          <PrismSceneDecoration options={{ scene: backdrop, role: 'homeControls', ...disc, edgeFamily: controlOptics ? 'panel' : 'button' } satisfies PrismSceneOptions} defaultRadius={999} defaultMaterial="clear" family="button" />
          {playControl}
        </div>
        <div className="kp-carousel-control-material kp-carousel-compact-pagination kp-scene-host" data-material-surface="homeControls" data-scene-host={backdrop ? '' : undefined}>
          <PrismSceneDecoration options={{ scene: backdrop, role: 'homeControls', material: 'clear', ...(paginationOptics ?? controlOptics ?? {frost:1.4,tint:[0,0,0] as const,tintAmount:.63}), edgeFamily: 'panel' } satisfies PrismSceneOptions} defaultRadius={999} defaultMaterial="clear" family="button" />
          {pageIndicators}
        </div>
      </div> : <div id={controlsId} className="kp-carousel-control-material material-surface kp-scene-host" data-material-surface="homeControls" data-scene-host={backdrop ? '' : undefined}>
        <PrismSceneDecoration options={{ scene: backdrop, role: 'homeControls', material: 'clear', edgeFamily: 'panel' } satisfies PrismSceneOptions} defaultRadius={999} defaultMaterial="clear" family="button" />
        <div className="kp-carousel-controls">
          <div className="kp-carousel-control-actions">
            <button type="button" className="kp-carousel-arrow" data-axis-direction={orientation === 'vertical' ? 'up' : undefined} aria-label="Previous slide" onClick={() => moveTo(selectedCurrent.current - 1)}><Icon name={orientation === 'vertical' ? 'up' : 'left'} size={18} className="kp-carousel-direction-icon" /></button>
            {playControl}
            <button type="button" className="kp-carousel-arrow" data-axis-direction={orientation === 'vertical' ? 'down' : undefined} aria-label="Next slide" onClick={() => moveTo(selectedCurrent.current + 1)}><Icon name={orientation === 'vertical' ? 'down' : 'right'} size={18} /></button>
          </div>
          {pageIndicators}
        </div>
      </div>}
      <p className="kp-carousel-state" aria-live={rotationEnabled ? 'off' : 'polite'}>Slide {selected + 1} of {BACKDROPS.length}</p>
    </div>
  </section>
}
