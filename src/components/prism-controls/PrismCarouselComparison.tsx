import { lazy, Suspense, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentType, type CSSProperties, type KeyboardEvent, type PointerEvent, type MouseEvent } from 'react'
import { Icon } from '../Icon'
import { useOpticalLayerSettings } from '../OpticalSearchLayer'
import type { GlassLayerProps } from '../../vendor/liquid-glass-source/glass-layer'
import { stepSpring } from '../../vendor/liquid-glass-source/engine'
import { carouselSwipeDelta, carouselTabDelta, carouselWheelStep, carouselDirection } from './carouselMotion'
import { createCarouselBend } from './CarouselBendCanvas'
import './prism-carousel-comparison.css'

const GlassLayer = lazy<ComponentType<GlassLayerProps>>(() => import('../../vendor/liquid-glass-source/glass-layer').then(module => ({ default: module.GlassLayer }), () => ({ default: () => null })))

// The drag return follows the pinned upstream's cited 18.5 rad/s UI SDK spring using Kinora's
// shared stepSpring. The separate Lab bend adapter retains its independently attributed source.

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

export function PrismCarouselComparison() {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  // Index 2 matches the official demo's defaultPage={2} for a same-content capture.
  const [selected, setSelected] = useState(2)
  const [reducedMotion, setReducedMotion] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'reduce')
  const [rotationEnabled, setRotationEnabled] = useState(false)
  const [hovered, setHovered] = useState(false)
  const hoveredCurrent = useRef(false)
  const [hidden, setHidden] = useState(() => document.visibilityState === 'hidden')
  const [stageOwner, setStageOwner] = useState<HTMLDivElement | null>(null)
  const glass = useOpticalLayerSettings('homeControls')
  const rotationCurrent = useRef(false)
  const selectedCurrent = useRef(selected)
  const pendingTabFocus = useRef<{ origin: HTMLButtonElement; next: number } | null>(null)
  const wheel = useRef({ distance: 0, lastAt: -Infinity, consumed: false })
  const suppressedOwners = useRef(new Map<string, number>())
  // isPrimary is per pointer type, not a global gesture lock. Keep at most one
  // ignored primary occurrence for each standard pointer type (plus unknown).
  const ignoredPrimary = useRef(new Map<string, number>())
  const lastPrimaryRelease = useRef<number|null>(null)
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])
  const pointer = useRef<{ id: number; startX: number; startY: number; startAt: number; lastX: number; lastAt: number; horizontalDrag: boolean; verticalGesture: boolean } | null>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const currentRef = useRef<HTMLDivElement>(null)
  const bendStartRef = useRef<HTMLCanvasElement>(null)
  const bendEndRef = useRef<HTMLCanvasElement>(null)
  const bendRenderer = useRef<ReturnType<typeof createCarouselBend> | null>(null)
  const springFrame = useRef(0)
  const tablistId = `${uid}-tabs`
  const panelId = `${uid}-panel`
  const stageId = `${uid}-stage`
  const controlsId = `${uid}-control-glass`
  const rotate = (enabled: boolean) => {
    rotationCurrent.current = enabled
    setRotationEnabled(enabled)
  }
  const moveTo = (index: number, focusFrom?: HTMLButtonElement) => {
    rotate(false)
    const next = ((index % BACKDROPS.length) + BACKDROPS.length) % BACKDROPS.length
    // This focus request belongs to the currently focused physical tab, not
    // to a future RAF. Even the same selected index cannot revive it.
    pendingTabFocus.current = focusFrom && next !== selectedCurrent.current ? { origin: focusFrom, next } : null
    selectedCurrent.current = next
    setSelected(next)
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
    const updateDirection = () => { stageOwner.dataset.carouselDirection = carouselDirection(stageOwner) }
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
        const gesture = pointer.current
        pointer.current = null
        const panel = currentRef.current
        if (gesture && panel?.hasPointerCapture?.(gesture.id)) panel.releasePointerCapture(gesture.id)
        window.cancelAnimationFrame(springFrame.current)
        springFrame.current = 0
        trackRef.current?.style.removeProperty('--kp-carousel-drag-offset')
      }
    }
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  useEffect(() => {
    if (!rotationEnabled || reducedMotion || hovered || hidden) return
    const timer = window.setInterval(() => {
      if (!rotationCurrent.current || hoveredCurrent.current || document.visibilityState === 'hidden') return
      const next = (selectedCurrent.current + 1) % BACKDROPS.length
      selectedCurrent.current = next
      setSelected(next)
    }, 3000)
    return () => window.clearInterval(timer)
  }, [rotationEnabled, reducedMotion, hovered, hidden])
  useEffect(() => () => {
    window.cancelAnimationFrame(springFrame.current)
    pendingTabFocus.current = null
  }, [])
  const bendAllowed = Boolean(glass) && !reducedMotion && !hidden
  useLayoutEffect(() => {
    const viewport = currentRef.current, start = bendStartRef.current, end = bendEndRef.current
    if (!bendAllowed || !viewport || !start || !end) return
    const fallbackQuery = window.matchMedia('(forced-colors: active), (prefers-contrast: more), (prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (hover: none), (pointer: coarse)')
    const renderer = createCarouselBend({
      viewport,
      canvases: [start, end],
      reducedMotion: () => {
        const root = document.documentElement
        const tier = root.style.getPropertyValue('--material-homeControls-tier-effective').trim()
        const filter = root.style.getPropertyValue('--material-homeControls-filter-effective').trim()
        return !bendAllowed || (tier ? tier !== 'full' || filter === 'none' : root.dataset.materialTier !== 'full') ||
          root.dataset.materialStyle !== 'optical' || root.dataset.motion === 'reduce' || root.dataset.transparency === 'reduced' || root.dataset.mode === 'tv' ||
          fallbackQuery.matches
      },
      faces: () => Array.from(viewport.querySelectorAll<HTMLElement>('.kp-carousel-side-before .kp-carousel-art, .kp-carousel-active-slide .kp-carousel-art, .kp-carousel-side-after .kp-carousel-art')),
    })
    bendRenderer.current = renderer
    const capabilityChanged = () => renderer.invalidate()
    fallbackQuery.addEventListener('change', capabilityChanged)
    return () => { fallbackQuery.removeEventListener('change', capabilityChanged); renderer.remove(); if (bendRenderer.current === renderer) bendRenderer.current = null }
  }, [bendAllowed])
  useLayoutEffect(() => { bendRenderer.current?.invalidate() }, [selected])
  useEffect(() => {
    if (!reducedMotion) return
    window.cancelAnimationFrame(springFrame.current)
    springFrame.current = 0
    trackRef.current?.style.removeProperty('--kp-carousel-drag-offset')
  }, [reducedMotion])
  // React wheel listeners are passive. The scoped native listener owns
  // horizontal trackpad gestures; vertical page scroll remains native.
  useEffect(() => {
    const panel = currentRef.current
    if (!panel) return
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || !event.cancelable) return
      const result = carouselWheelStep(wheel.current, event.deltaX, event.deltaY, event.deltaMode,
        performance.now(), panel.clientWidth, carouselDirection(panel))
      wheel.current = result.state
      if (!result.horizontal) return
      event.preventDefault()
      if (result.delta) moveTo(selectedCurrent.current + result.delta)
    }
    panel.addEventListener('wheel', onWheel, { passive: false })
    return () => panel.removeEventListener('wheel', onWheel)
  }, [])
  const returnTrackToCenter = (x: number, velocity: number) => {
    window.cancelAnimationFrame(springFrame.current)
    const track = trackRef.current
    if (!track) return
    const state = { x, v: velocity }
    if (reducedMotion) {
      track.style.removeProperty('--kp-carousel-drag-offset')
      return
    }
    let lastAt = performance.now()
    const frame = (now: number) => {
      const moving = stepSpring(state, 0, { omega: 18.5, zeta: 1 }, Math.max(0, (now - lastAt) / 1000))
      lastAt = now
      track.style.setProperty('--kp-carousel-drag-offset', `${state.x}px`)
      bendRenderer.current?.draw('spring')
      if (moving) springFrame.current = window.requestAnimationFrame(frame)
      else {
        track.style.removeProperty('--kp-carousel-drag-offset')
        springFrame.current = 0
      }
    }
    springFrame.current = window.requestAnimationFrame(frame)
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
    const now = performance.now()
    trackRef.current?.style.removeProperty('--kp-carousel-drag-offset')
    pointer.current = { id: event.pointerId, startX: event.clientX, startY: event.clientY, startAt: now, lastX: event.clientX, lastAt: now, horizontalDrag: false, verticalGesture: false }
    rotate(false)
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = pointer.current
    if (!gesture || gesture.id !== event.pointerId) return
    const dx = event.clientX - gesture.startX
    const dy = event.clientY - gesture.startY
    const now = performance.now()
    gesture.lastX = event.clientX
    gesture.lastAt = now
    if (!gesture.horizontalDrag && Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) gesture.verticalGesture = true
    if (!gesture.verticalGesture && (gesture.horizontalDrag || (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)))) {
      if (!gesture.horizontalDrag && typeof event.currentTarget.setPointerCapture === 'function') {
        try { event.currentTarget.setPointerCapture(event.pointerId) } catch { pointer.current = null; suppressedOwners.current.set(pointerKind(event),event.pointerId); return }
      }
      gesture.horizontalDrag = true
      event.preventDefault()
      trackRef.current?.style.setProperty('--kp-carousel-drag-offset', `${Math.max(-120, Math.min(120, dx))}px`)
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
    if (!gesture || gesture.id !== event.pointerId) return
    pointer.current = null
    const canceled = event.type !== 'pointerup'
    const endX = canceled ? gesture.lastX : event.clientX
    const endY = canceled ? gesture.startY : event.clientY
    const dx = endX - gesture.startX
    const dy = endY - gesture.startY
    const now = performance.now()
    const duration = Math.max(1, now - gesture.startAt)
    const averageVelocity = dx / duration
    const latestElapsed = Math.max(1, now - gesture.lastAt)
    const latestVelocity = (endX - gesture.lastX) / latestElapsed
    const direction = carouselDirection(event.currentTarget)
    const delta = !gesture.verticalGesture && event.type === 'pointerup' ? carouselSwipeDelta(dx, dy, averageVelocity, direction) : 0
    if (gesture.horizontalDrag || gesture.verticalGesture || Boolean(delta) || canceled) suppressedOwners.current.set(pointerKind(event),event.pointerId)
    if (delta) moveTo(selectedCurrent.current + delta)
    const offset = gesture.horizontalDrag || delta ? Math.max(-120, Math.min(120, dx)) : 0
    if (offset) trackRef.current?.style.setProperty('--kp-carousel-drag-offset', `${offset}px`)
    const releaseVelocity = !canceled && now - gesture.lastAt <= 80 && Math.abs(endX - gesture.lastX) > 0.5 ? latestVelocity : 0
    returnTrackToCenter(offset, offset ? Math.max(-2600, Math.min(2600, releaseVelocity * 1000)) : 0)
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
    const delta = carouselTabDelta(event.key, direction)
    if (delta) next = (selectedCurrent.current + delta + BACKDROPS.length) % BACKDROPS.length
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
    const delta = carouselTabDelta(event.key, carouselDirection(event.currentTarget))
    const next = delta ? selectedCurrent.current + delta : event.key === 'Home' ? 0 :
      event.key === 'End' ? BACKDROPS.length - 1 : undefined
    if (next === undefined) return
    event.preventDefault()
    event.stopPropagation()
    moveTo(next)
  }
  return <section className="kp-lab-carousel-comparison" data-sample="carousel" aria-label="Kinora Home carousel comparison study">
    <header className="kp-carousel-study-heading">
      <h2>Carousel · Kinora Home interaction</h2>
      <p>Same seven scenes and selected index as the reference. This Lab-only candidate starts stopped, with opt-in rotation, pointer and trackpad gestures, and native side preview controls. Additional Previous and Next buttons are Kinora-only; Home and Streaming are unchanged.</p>
    </header>
    <div id={stageId} ref={setStageOwner} className="kp-carousel-reference-stage" data-reference-stage="fine-grid" data-reduced-motion={reducedMotion || undefined}
      onMouseEnter={() => { hoveredCurrent.current = true; setHovered(true) }} onMouseLeave={() => { hoveredCurrent.current = false; setHovered(false) }}
      onFocusCapture={event => { if (!(event.target as Element).closest('.kp-carousel-rotation-toggle')) rotate(false) }}>
      <div id={panelId} ref={currentRef} className="kp-carousel-current" role="tabpanel" tabIndex={0} aria-labelledby={`${uid}-tab-${selected}`} onKeyDown={onPanelKeyDown}
        onClickCapture={captureNeighborClick} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerLeave={event => { if (pointer.current && !pointer.current.horizontalDrag) onPointerEnd(event) }} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd} onLostPointerCapture={event => { if (event.target === event.currentTarget) onPointerEnd(event) }}>
        <div className="kp-carousel-track" ref={trackRef}>
          <button type="button" className="kp-carousel-side kp-carousel-side-before" aria-label="Previous slide preview" onClick={() => moveTo(selectedCurrent.current - 1)}><WatermelonScene index={(selected - 1 + BACKDROPS.length) % BACKDROPS.length} /></button>
          <article className="kp-carousel-active-slide" role="group" aria-roledescription="slide" aria-label={`${selected + 1} of ${BACKDROPS.length}`}>
            <WatermelonScene index={selected} />
            <div className="kp-carousel-copy"><strong>Watermelon</strong><span>Not just a fruit</span></div>
          </article>
          <button type="button" className="kp-carousel-side kp-carousel-side-after" aria-label="Next slide preview" onClick={() => moveTo(selectedCurrent.current + 1)}><WatermelonScene index={(selected + 1) % BACKDROPS.length} /></button>
        </div>
        <canvas ref={bendStartRef} className="kp-carousel-bend-plane" aria-hidden="true" hidden />
        <canvas ref={bendEndRef} className="kp-carousel-bend-plane" aria-hidden="true" hidden />
      </div>
      <div id={controlsId} className="kp-carousel-control-material material-surface" data-material-surface="homeControls" data-glass-host={glass && stageOwner ? '' : undefined}>
        {glass && stageOwner && <Suspense fallback={null}><GlassLayer material="clear" surface="liquid" backdrop={`#${stageId}`} backdropElement={stageOwner} tint={glass.tint} blur={glass.blur} swell={false} pull={false} live={false} /></Suspense>}
        <div className="kp-carousel-controls">
          <div className="kp-carousel-control-actions">
            <button type="button" className="kp-carousel-arrow" aria-label="Previous slide" onClick={() => moveTo(selectedCurrent.current - 1)}><Icon name="left" size={18} className="kp-carousel-direction-icon" /></button>
            <button type="button" className="kp-carousel-rotation-toggle" aria-pressed={rotationEnabled} disabled={reducedMotion}
              aria-label={reducedMotion ? 'Slide rotation disabled for reduced motion' : rotationEnabled ? 'Pause slide rotation' : 'Start slide rotation'}
              title={reducedMotion ? 'Automatic rotation is off for reduced motion' : undefined}
              onClick={() => rotate(!rotationCurrent.current)}><Icon name={rotationEnabled ? 'pause' : 'play'} size={16} /></button>
            <button type="button" className="kp-carousel-arrow" aria-label="Next slide" onClick={() => moveTo(selectedCurrent.current + 1)}><Icon name="right" size={18} /></button>
          </div>
          <div id={tablistId} className="kp-carousel-tabs" role="tablist" aria-label="Hero slides" onKeyDown={onTabKeyDown}>
            {BACKDROPS.map((_, index) => <button key={index} ref={node => { tabRefs.current[index] = node }} id={`${uid}-tab-${index}`} type="button" role="tab" aria-label={`Slide ${index + 1}`} aria-selected={selected === index} aria-controls={panelId} tabIndex={selected === index ? 0 : -1} onClick={() => moveTo(index)} />)}
          </div>
        </div>
      </div>
      <p className="kp-carousel-state" aria-live={rotationEnabled ? 'off' : 'polite'}>Slide {selected + 1} of {BACKDROPS.length}</p>
    </div>
  </section>
}
