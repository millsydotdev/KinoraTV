import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { getGuidedTour, GUIDED_TOURS, HELP_ARTICLES, isGuidedTourTerminal, loadGuidedTourProgress, saveGuidedTourProgress, type GuidedTour, type GuidedTourTerminal } from '../lib/onboardingLearning'
import { useStore } from '../state/store'
import type { OnboardingInterest } from '../lib/onboarding'
import { getTopOverlay } from '../lib/overlayFocus'
import { calculateSpatialScore, getFocusableCandidates, type NavDirection } from '../lib/remoteNav'
import './GuidedTourHost.css'

type TargetRect = { left: number; top: number; right: number; bottom: number; width: number; height: number; radius: number }
type Position = { left: number; top: number; arrowOffset: number; sideWidth?: number; maxHeight?: number; safeWidth?: number; placement: 'right' | 'left' | 'above' | 'below' | 'center' }

const rectOf = (element: HTMLElement): TargetRect => {
  // Keep the whole Source type picker clear while keyboard focus follows its checked radio.
  const spotlight = element.closest<HTMLElement>('[data-tour="source-type"] .type-picker') ?? element
  const rect = spotlight.getBoundingClientRect()
  const radius = Math.min(rect.width / 2, rect.height / 2, Number.parseFloat(window.getComputedStyle(spotlight).borderTopLeftRadius) || 0)
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height, radius }
}
// A target below a drawer's own scrollport can still be inside the viewport.
const revealTourTarget = (element: HTMLElement, reduceMotion: boolean) => {
  const rect = element.getBoundingClientRect()
  const drawerScrollport = element.closest<HTMLElement>('[role="dialog"][aria-modal="true"] .sidebar-scrollable')
  if (drawerScrollport) {
    const bounds = drawerScrollport.getBoundingClientRect()
    if (rect.top < bounds.top || rect.bottom > bounds.bottom) {
      // Keep the page behind the modal fixed while locating nested destinations.
      drawerScrollport.scrollTop += rect.top + rect.height / 2 - (bounds.top + bounds.height / 2)
    }
    return
  }
  if (rect.top < 0 || rect.bottom > window.innerHeight) {
    element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' })
  }
}

const sameRect = (left: TargetRect | null, right: TargetRect) => Boolean(left && left.left === right.left && left.top === right.top && left.right === right.right && left.bottom === right.bottom && left.width === right.width && left.height === right.height && left.radius === right.radius)

const LAB_PREVIEW_ID = 'material-lab-spotlight-preview'
const LAB_PREVIEW_ROUTE = '/dev/material-lab'
const LAB_PREVIEW_EVENT = 'kinora:preview-material-lab-tour'
const labPreview: GuidedTour | undefined = import.meta.env.DEV ? {
  id: LAB_PREVIEW_ID,
  title: 'Material Lab spotlight preview',
  steps: [{
    id: 'resolver-constraints',
    interaction: 'explore',
    title: 'Explore the resolver constraints',
    description: 'Try the highlighted control to show or hide the effective resolver constraints.',
    route: LAB_PREVIEW_ROUTE,
    targets: ['[data-lab-tour-target]'],
  }],
} : undefined

const writeTourProgress: typeof saveGuidedTourProgress = (...args) => {
  if (args[1] !== LAB_PREVIEW_ID) return saveGuidedTourProgress(...args)
}

export function GuidedTourHost() {
  const store = useStore()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [tourId, setTourId] = useState<string | null>(null)
  const [tourStep, setTourStep] = useState(0)
  const [ownerProfileId, setOwnerProfileId] = useState('default')
  const [tourInterests, setTourInterests] = useState<OnboardingInterest[]>([])
  const [tourContext, setTourContext] = useState<string | undefined>()
  const [replayOf, setReplayOf] = useState<GuidedTourTerminal>()
  const sessionGeneration = useRef(0)
  const [target, setTarget] = useState<HTMLElement | null>(null)
  const [targetRect, setTargetRect] = useState<TargetRect | null>(null)
  const [targetResolved, setTargetResolved] = useState(false)
  const [viewport, setViewport] = useState(() => ({ width: typeof window === 'undefined' ? 1440 : window.innerWidth, height: typeof window === 'undefined' ? 900 : window.innerHeight }))
  const [calloutSize, setCalloutSize] = useState({ width: 360, height: 220 })
  const [position, setPosition] = useState<Position>({ left: 12, top: 12, arrowOffset: 0, placement: 'center' })
  const calloutRef = useRef<HTMLElement>(null)
  const targetRef = useRef<HTMLElement | null>(null)
  const refreshTargetRef = useRef<(() => void) | null>(null)
  const restoreFocusRef = useRef<HTMLElement | null>(null)
  const pendingRouteRef = useRef<string | null>(null)
  const savedTour = useMemo(() => tourId && tourId !== LAB_PREVIEW_ID ? getGuidedTour(tourId, tourInterests) : undefined, [tourId, tourInterests])
  const tour = tourId === LAB_PREVIEW_ID
    ? (pathname === LAB_PREVIEW_ROUTE && ownerProfileId === store.activeProfile.id ? labPreview : undefined)
    : savedTour
  const currentStep = tour?.steps[tourStep]

  useEffect(() => {
    const start = (event: Event) => {
      const detail = (event as CustomEvent<{ tourId?: unknown; profileId?: unknown }>).detail
      if (typeof detail?.tourId !== 'string' || !GUIDED_TOURS.some((item) => item.id === detail.tourId)) return
      const profileId = typeof detail.profileId === 'string' && detail.profileId === store.activeProfile.id ? detail.profileId : store.activeProfile.id
      const interests = store.setupInterests
      const selected = getGuidedTour(detail.tourId, interests)
      if (!selected) return
      const context = selected.id === 'first-run' ? interests.join(',') : undefined
      const stepIds = selected.steps.map((step) => step.id ?? '')
      const saved = loadGuidedTourProgress(profileId, selected.id, context, stepIds)
      sessionGeneration.current += 1
      pendingRouteRef.current = null
      restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      setOwnerProfileId(profileId)
      setTourInterests(interests)
      setTourContext(context)
      const resumable = saved && !isGuidedTourTerminal(saved.status) ? saved : null
      const replay = resumable?.replayOf ?? (saved && isGuidedTourTerminal(saved.status) ? saved.status : undefined)
      const startStep = resumable ? Math.min(resumable.step, selected.steps.length - 1) : 0
      setReplayOf(replay)
      writeTourProgress(profileId, selected.id, { step: startStep, stepId: selected.steps[startStep]?.id, status: 'in_progress', context, replayOf: replay })
      setTourStep(startStep)
      setTourId(selected.id)
    }
    window.addEventListener('kinora:start-tour', start)
    return () => window.removeEventListener('kinora:start-tour', start)
  }, [store.activeProfile.id, store.setupDone])

  useEffect(() => {
    if (!labPreview || pathname !== LAB_PREVIEW_ROUTE) return
    const start = () => {
      if (tourId && tourId !== LAB_PREVIEW_ID) return
      sessionGeneration.current += 1
      pendingRouteRef.current = null
      restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      setOwnerProfileId(store.activeProfile.id)
      setTourContext(undefined)
      setReplayOf(undefined)
      setTourStep(0)
      setTourId(LAB_PREVIEW_ID)
    }
    window.addEventListener(LAB_PREVIEW_EVENT, start)
    return () => window.removeEventListener(LAB_PREVIEW_EVENT, start)
  }, [pathname, store.activeProfile.id, tourId])

  useLayoutEffect(() => {
    if (tourId !== LAB_PREVIEW_ID || pathname === LAB_PREVIEW_ROUTE) return
    sessionGeneration.current += 1
    pendingRouteRef.current = null
    restoreFocusRef.current = null
    setTourId(null)
    setTarget(null)
  }, [tourId, pathname])

  useEffect(() => {
    if (currentStep && pathname !== currentStep.route && pendingRouteRef.current !== pathname && pendingRouteRef.current !== '__finish__') navigate(currentStep.route)
  }, [currentStep, navigate, pathname])

  useEffect(() => {
    if (!currentStep?.nextRoute || pendingRouteRef.current !== currentStep.nextRoute || pathname !== currentStep.nextRoute) return
    pendingRouteRef.current = null
    const next = tourStep + 1
    writeTourProgress(ownerProfileId, tourId!, { step: next, stepId: tour?.steps[next]?.id, status: 'in_progress', context: tourContext, replayOf })
    setTourStep(next)
  }, [currentStep, ownerProfileId, pathname, replayOf, tourContext, tourId, tourStep])

  useEffect(() => {
    targetRef.current = null
    setTarget(null)
    setTargetRect(null)
    setTargetResolved(false)
    if (!currentStep || pathname !== currentStep.route) return

    const reduceMotion = () => store.prefs.reduceMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let focusFrame = 0
    const findTarget = () => {
      const element = currentStep.targets
        .map((selector) => {
          try { return document.querySelector<HTMLElement>(selector) } catch { return null }
        })
        .find((candidate) => {
          if (!candidate || candidate.getClientRects().length === 0) return false
          if (candidate.closest('[inert], [aria-hidden="true"]')) return false
          if (candidate.closest('details:not([open]) > :not(summary)')) return false
          const rect = candidate.getBoundingClientRect()
          const style = window.getComputedStyle(candidate)
          return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.left < window.innerWidth
        }) ?? null

      if (!element) {
        targetRef.current = null
        setTarget(null)
        setTargetRect(null)
        setTargetResolved(true)
        return
      }

      const changed = targetRef.current !== element
      targetRef.current = element
      setTarget(element)
      setTargetResolved(true)
      if (changed) {
        revealTourTarget(element, reduceMotion())
        cancelAnimationFrame(focusFrame)
        focusFrame = requestAnimationFrame(() => {
          if (targetRef.current === element && element.isConnected && !element.closest('[inert], [aria-hidden="true"]')) {
            element.focus({ preventScroll: true })
          }
        })
      }
      const rect = rectOf(element)
      setTargetRect((previous) => sameRect(previous, rect) ? previous : rect)
    }

    refreshTargetRef.current = findTarget
    findTarget()
    let frame = 0
    const scheduleFindTarget = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(findTarget)
    }
    const observer = new MutationObserver(scheduleFindTarget)
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-expanded', 'aria-hidden', 'aria-modal', 'aria-checked', 'hidden', 'inert', 'open'] })
    const measure = (reveal = false) => {
      setViewport({ width: window.innerWidth, height: window.innerHeight })
      if (targetRef.current) {
        if (reveal) revealTourTarget(targetRef.current, reduceMotion())
        const rect = rectOf(targetRef.current)
        setTargetRect((previous) => sameRect(previous, rect) ? previous : rect)
      }
      else findTarget()
    }
    const resize = () => measure(true)
    const scroll = () => measure()
    const drawerSettled = (event: TransitionEvent) => {
      if (event.propertyName === 'transform' && event.target instanceof HTMLElement && event.target.matches('.sidebar[role="dialog"]')) {
        // The first check runs as the drawer is sliding on screen. Resolve again
        // once its transformed coordinates are usable, rather than polling.
        scheduleFindTarget()
      }
    }
    document.addEventListener('transitionend', drawerSettled)
    const visual = window.visualViewport
    visual?.addEventListener('resize', resize)
    visual?.addEventListener('scroll', scroll)
    window.addEventListener('resize', resize)
    window.addEventListener('scroll', scroll, true)
    return () => {
      refreshTargetRef.current = null
      cancelAnimationFrame(frame)
      cancelAnimationFrame(focusFrame)
      observer.disconnect()
      document.removeEventListener('transitionend', drawerSettled)
      visual?.removeEventListener('resize', resize)
      visual?.removeEventListener('scroll', scroll)
      window.removeEventListener('resize', resize)
      window.removeEventListener('scroll', scroll, true)
    }
  }, [currentStep, pathname, store.prefs.reduceMotion])

  useEffect(() => {
    if (!target || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      const rect = rectOf(target)
      setTargetRect((previous) => sameRect(previous, rect) ? previous : rect)
      setViewport({ width: window.innerWidth, height: window.innerHeight })
      if (calloutRef.current) {
        const callout = calloutRef.current.getBoundingClientRect()
        setCalloutSize({ width: callout.width, height: callout.height })
      }
    })
    observer.observe(target)
    if (calloutRef.current) observer.observe(calloutRef.current)
    return () => observer.disconnect()
  }, [target, tourStep])

  useEffect(() => {
    if (!target || !currentStep) return
    const activate = () => {
      if (currentStep.interaction === 'navigate' && currentStep.nextRoute) pendingRouteRef.current = currentStep.nextRoute
      requestAnimationFrame(() => refreshTargetRef.current?.())
      if (currentStep.interaction === 'activate') {
        pendingRouteRef.current = '__finish__'
        const generation = sessionGeneration.current
        window.setTimeout(() => {
          if (generation === sessionGeneration.current) finish()
        }, 0)
      }
    }
    target.addEventListener('click', activate)
    return () => target.removeEventListener('click', activate)
  }, [currentStep, target, ownerProfileId, replayOf, tourContext, tourId, tourStep])

  useLayoutEffect(() => {
    if (!tourId || !calloutRef.current) return
    const place = (next: Position) => setPosition((previous) =>
      previous.left === next.left && previous.top === next.top && previous.arrowOffset === next.arrowOffset &&
      previous.placement === next.placement && previous.sideWidth === next.sideWidth &&
      previous.maxHeight === next.maxHeight && previous.safeWidth === next.safeWidth
        ? previous : next)
    const visual = window.visualViewport
    const currentStyle = window.getComputedStyle(calloutRef.current)
    const inset = (edge: string) => Math.max(0, parseFloat(currentStyle.getPropertyValue('--guided-tour-safe-' + edge)) || 0)
    const tv = store.prefs.viewMode === 'tv' || store.prefs.layoutMode === 'tv'
    const edge = tv ? 28 : 12
    const viewLeft = (visual?.offsetLeft ?? 0) + edge + inset('left')
    const viewTop = (visual?.offsetTop ?? 0) + edge + inset('top')
    const viewRight = (visual?.offsetLeft ?? 0) + (visual?.width ?? window.innerWidth) - edge - inset('right')
    const viewBottom = (visual?.offsetTop ?? 0) + (visual?.height ?? window.innerHeight) - edge - inset('bottom')
    const safeWidth = Math.max(1, viewRight - viewLeft)
    const safeHeight = Math.max(1, viewBottom - viewTop)
    const width = window.innerWidth <= 600 ? safeWidth : Math.min(tv ? 520 : 380, safeWidth)
    const sideWidth = Math.min(tv ? 440 : 320, safeWidth)
    const calloutRect = calloutRef.current.getBoundingClientRect()
    const body = calloutRef.current.firstElementChild
    const height = body ? calloutRect.height - body.clientHeight + body.scrollHeight : calloutRect.height || 220
    const visibleHeight = Math.min(height, safeHeight)
    const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, Math.max(min, max)))
    if (!targetRect || targetRect.bottom <= viewTop || targetRect.top >= viewBottom || targetRect.right <= viewLeft || targetRect.left >= viewRight) {
      place({ left: viewLeft + (safeWidth - width) / 2, top: viewTop + (safeHeight - visibleHeight) / 2,
        safeWidth: width, maxHeight: safeHeight, arrowOffset: 0, placement: 'center' })
      return
    }
    const rightSpace = viewRight - targetRect.right - 16
    const leftSpace = targetRect.left - viewLeft - 16
    const belowSpace = viewBottom - targetRect.bottom - 14
    const aboveSpace = targetRect.top - viewTop - 14
    const verticalTop = clamp(targetRect.top + (targetRect.height - visibleHeight) / 2, viewTop, viewBottom - visibleHeight)
    const minimumSideWidth = Math.max(aboveSpace, belowSpace) < height ? Math.min(tv ? 380 : 256, sideWidth) : sideWidth
    const sideArrow = clamp(targetRect.top + targetRect.height / 2 - verticalTop, 18, visibleHeight - 18)
    if (targetRect.left < viewLeft + safeWidth * 0.42 && rightSpace >= minimumSideWidth) {
      place({ left: targetRect.right + 16, top: verticalTop, arrowOffset: sideArrow, sideWidth: Math.min(sideWidth, rightSpace), maxHeight: safeHeight, placement: 'right' })
    } else if (targetRect.right > viewLeft + safeWidth * 0.58 && leftSpace >= minimumSideWidth) {
      const available = Math.min(sideWidth, leftSpace)
      place({ left: targetRect.left - available - 16, top: verticalTop, arrowOffset: sideArrow, sideWidth: available, maxHeight: safeHeight, placement: 'left' })
    } else {
      const below = belowSpace >= height || (aboveSpace < height && belowSpace >= aboveSpace)
      const maxHeight = Math.min(safeHeight, Math.max(64, below ? belowSpace : aboveSpace))
      const top = below ? targetRect.bottom + 14 : targetRect.top - Math.min(height, maxHeight) - 14
      const left = clamp(targetRect.left + (targetRect.width - width) / 2, viewLeft, viewRight - width)
      place({ left, top: clamp(top, viewTop, viewBottom - Math.min(height, maxHeight)),
        safeWidth: width, arrowOffset: clamp(targetRect.left + targetRect.width / 2 - left, 18, width - 18), maxHeight, placement: below ? 'below' : 'above' })
    }
  }, [targetRect, target, tourId, tourStep, viewport, calloutSize, store.prefs.viewMode, store.prefs.layoutMode])

  useEffect(() => {
    if (!tourId) return
    const onKeyDown = (event: KeyboardEvent) => {
      // The active overlay gets first refusal, just as it does for mapped
      // remote Back. Otherwise capture cancels the native dialog dismissal.
      if (event.key !== 'Escape' || event.defaultPrevented || getTopOverlay()) return
      event.preventDefault()
      pause()
    }
    const onDirectional = (event: Event) => {
      if (event.defaultPrevented || !calloutRef.current || getTopOverlay()) return
      const { action, source } = (event as CustomEvent<{ action?: string; source?: string }>).detail ?? {}
      if (source !== 'remote' && source !== 'gamepad' && store.prefs.viewMode !== 'tv' && store.prefs.layoutMode !== 'tv') return
      if (action === 'back') {
        event.preventDefault()
        pause()
        return
      }
      const active = document.activeElement
      const callout = calloutRef.current
      const target = targetRef.current
      if (action === 'select' && active instanceof HTMLElement && callout.contains(active)) {
        if (source !== 'keyboard') {
          event.preventDefault()
          active.click()
        }
        return
      }
      if (action !== 'left' && action !== 'right' && action !== 'up' && action !== 'down') return
      if (active?.matches('input, textarea, select, [contenteditable="true"]')) return
      const actions = getFocusableCandidates(callout)
      const choices = target && target.tabIndex >= 0 && target.isConnected ? [target, ...actions] : actions
      if (!choices.length) return
      const from = active instanceof HTMLElement && choices.includes(active) ? active : null
      const direction: NavDirection = action
      const directional = from && choices.filter((candidate) => candidate !== from)
        .map((candidate) => ({ candidate, score: calculateSpatialScore(from.getBoundingClientRect(), candidate.getBoundingClientRect(), direction) }))
        .filter((item) => item.score !== null)
        .sort((left, right) => (left.score ?? Infinity) - (right.score ?? Infinity))[0]
      const next = directional ? directional.candidate : from === target || !from ? actions[0] : null
      event.preventDefault()
      if (next) {
        next.focus({ preventScroll: true })
        next.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('kinora:input-action', onDirectional)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('kinora:input-action', onDirectional)
    }
  }, [tourId, tourStep, ownerProfileId, replayOf, store.prefs.viewMode, store.prefs.layoutMode])

  useEffect(() => {
    if (!tourId || ownerProfileId === store.activeProfile.id) return
    writeTourProgress(ownerProfileId, tourId, { step: tourStep, stepId: currentStep?.id, status: 'paused', context: tourContext, replayOf })
    close()
  }, [ownerProfileId, replayOf, store.activeProfile.id, tourContext, tourId, tourStep])

  const close = () => {
    sessionGeneration.current += 1
    pendingRouteRef.current = null
    if (tourId && tourId !== LAB_PREVIEW_ID) window.dispatchEvent(new CustomEvent('kinora:guided-tour-progress-changed', { detail: { profileId: ownerProfileId } }))
    setTourId(null)
    setTarget(null)
    requestAnimationFrame(() => {
      if (restoreFocusRef.current?.isConnected) restoreFocusRef.current.focus()
      else document.getElementById('main')?.focus()
      restoreFocusRef.current = null
    })
  }
  const pause = () => {
    if (tourId) writeTourProgress(ownerProfileId, tourId, { step: tourStep, stepId: currentStep?.id, status: 'paused', context: tourContext, replayOf })
    close()
  }
  const defer = () => {
    if (tourId) writeTourProgress(ownerProfileId, tourId, { step: tourStep, stepId: currentStep?.id, status: 'deferred', context: tourContext, replayOf })
    close()
  }
  const dismiss = () => {
    if (tourId) writeTourProgress(ownerProfileId, tourId, { step: tourStep, stepId: currentStep?.id, status: 'dismissed', context: tourContext, replayOf })
    close()
  }
  const finish = (status: 'completed' | 'skipped' = 'completed') => {
    if (tourId) writeTourProgress(ownerProfileId, tourId, { step: tourStep, stepId: currentStep?.id, status, context: tourContext, replayOf })
    close()
  }
  const move = (next: number) => {
    if (!tour) return
    pendingRouteRef.current = null
    if (next >= tour.steps.length) return finish()
    const bounded = Math.max(0, next)
    writeTourProgress(ownerProfileId, tour.id, { step: bounded, stepId: tour.steps[bounded]?.id, status: 'in_progress', context: tourContext, replayOf })
    setTourStep(bounded)
  }

  if (!tour || !currentStep || typeof document === 'undefined') return null
  const isLastStep = tourStep === tour.steps.length - 1
  const primarySkipsStep = currentStep.interaction === 'activate' || (currentStep.interaction === 'navigate' && Boolean(target))
  const skipStep = () => {
    if (isLastStep) finish('skipped')
    else move(tourStep + 1)
  }
  const callout = (
    <aside
      ref={calloutRef}
      className={`guided-tour-callout material-surface${store.prefs.reduceMotion ? ' is-reduced-motion' : ''}`}
      data-material-surface="tourGuidance"
      role="region"
      aria-label="Guided tour"
      aria-labelledby="guided-tour-title"
      data-interaction={currentStep.interaction}
      data-placement={position.placement}
      data-target-missing={targetResolved && !target ? 'true' : undefined}
      style={{ left: position.left, top: position.top, '--guided-tour-arrow-offset': `${position.arrowOffset}px`, '--guided-tour-safe-width': position.safeWidth ? `${position.safeWidth}px` : undefined, '--guided-tour-side-width': position.sideWidth ? `${position.sideWidth}px` : undefined, '--guided-tour-max-height': position.maxHeight ? `${position.maxHeight}px` : undefined } as CSSProperties}
    >
      <div className="guided-tour-callout-body">
        <div className="guided-tour-topline">
          <span>{replayOf ? 'Replay: ' : ''}{tour.title}</span>
          <span>Step {tourStep + 1} of {tour.steps.length}</span>
        </div>
        <div className="guided-tour-progress" role="progressbar" aria-label="Tour progress" aria-valuemin={1} aria-valuemax={tour.steps.length} aria-valuenow={tourStep + 1}>
          <span style={{ width: `${((tourStep + 1) / tour.steps.length) * 100}%` }} />
        </div>
        <h2 id="guided-tour-title">{currentStep.title}</h2>
        <p className="guided-tour-description" aria-live="polite">{targetResolved && !target ? currentStep.fallbackDescription ?? 'This control is unavailable in the current layout. Use Next to continue, Skip this step to move on, or End tour to leave.' : currentStep.description}</p>
        {target && <p className="guided-tour-cue">{currentStep.interaction === 'activate' ? 'Choose the highlighted control to perform this action.' : currentStep.interaction === 'navigate' ? 'Choose the highlighted control to open the next area, or skip this step.' : currentStep.interaction === 'explore' ? 'Try the highlighted control, then use Next when you are ready.' : 'Take a look around this area, then continue when you are ready.'}</p>}
        <div className="guided-tour-actions">
          <button type="button" className="btn btn-ghost" onClick={() => move(tourStep - 1)} disabled={tourStep === 0}>Back</button>
          <button type="button" className="btn btn-primary" onClick={() => {
            if (currentStep.interaction === 'activate' && tourStep === tour.steps.length - 1) finish('skipped')
            else move(tourStep + 1)
          }}>
            {currentStep.interaction === 'activate'
              ? (tourStep === tour.steps.length - 1 ? 'Finish without trying' : 'Skip this step')
              : currentStep.interaction === 'navigate' && target
                ? 'Skip this step'
                : tourStep === tour.steps.length - 1 ? 'Finish tour' : 'Next'}
          </button>
        </div>
        <div className="guided-tour-secondary-actions" role="group" aria-label="Other tour actions">
          {!primarySkipsStep && (
            <button type="button" className="btn btn-ghost" onClick={skipStep}>
              {isLastStep ? 'Skip final step' : 'Skip this step'}
            </button>
          )}
          {tourId !== LAB_PREVIEW_ID && <>
            <button type="button" className="btn btn-ghost" onClick={pause}>Pause tour</button>
            <button type="button" className="btn btn-ghost" onClick={defer}>Continue later</button>
          </>}
          <button type="button" className="btn btn-ghost" onClick={dismiss}>End tour</button>
        </div>
        {HELP_ARTICLES.some((article) => article.action === 'tour' && article.tourId === tourId) && (
          <p className="guided-tour-resume-note">Find saved tours in Help &amp; Learning.</p>
        )}
      </div>
    </aside>
  )

  return createPortal(
    <>
      {targetRect && <svg className={`guided-tour-spotlight${store.prefs.reduceMotion ? ' is-still' : ''}`} viewBox={`0 0 ${viewport.width} ${viewport.height}`} preserveAspectRatio="none" aria-hidden="true" data-tour-spotlight>
        <defs><mask id="guided-tour-cutout" maskUnits="userSpaceOnUse" x="0" y="0" width={viewport.width} height={viewport.height}>
          <rect width={viewport.width} height={viewport.height} fill="white" />
          <rect x={Math.max(0, targetRect.left - 10)} y={Math.max(0, targetRect.top - 10)} width={targetRect.width + 20} height={targetRect.height + 20} rx={targetRect.radius + 10} fill="black" />
        </mask></defs>
        <rect className="guided-tour-shade" width={viewport.width} height={viewport.height} mask="url(#guided-tour-cutout)" />
        <rect className="guided-tour-focus-wash" x={Math.max(0, targetRect.left - 10)} y={Math.max(0, targetRect.top - 10)} width={targetRect.width + 20} height={targetRect.height + 20} rx={targetRect.radius + 10} />
        <rect className={`guided-tour-ring${store.prefs.reduceMotion ? ' is-still' : ''}`} x={Math.max(0, targetRect.left - 10)} y={Math.max(0, targetRect.top - 10)} width={targetRect.width + 20} height={targetRect.height + 20} rx={targetRect.radius + 10} />
      </svg>}
      {callout}
    </>,
    document.body,
  )
}
