import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { getGuidedTour, GUIDED_TOURS, HELP_ARTICLES, isGuidedTourTerminal, loadGuidedTourProgress, saveGuidedTourProgress, type GuidedTour, type GuidedTourTerminal } from '../lib/onboardingLearning'
import { useStore } from '../state/store'
import { useProfileFeedbackOwner } from '../lib/useProfileFeedbackOwner'
import type { OnboardingInterest } from '../lib/onboarding'
import { getTopOverlay } from '../lib/overlayFocus'
import { calculateSpatialScore, getFocusableCandidates, type NavDirection } from '../lib/remoteNav'
import { placeDetachedTourDock, placePackedTourDock, placeTourCallout, placeTourOverview, tourPositionConstraints, playbackSafeTourBottom, rectOf, resolveTourTarget, revealTourTarget, sameRect, readTourViewport, visibleTourRect, tourModalAllows, type TargetRect, type TourPosition } from '../lib/guidedTourLayout'
import { GuidedTourSpotlight } from './GuidedTourSpotlight'
import { RestoreTourDemonstration } from './RestoreTourDemonstration'
import './GuidedTourHost.css'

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
  const captureProfileOwner = useProfileFeedbackOwner()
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
  const [audioDockRect, setAudioDockRect] = useState<TargetRect | null>(null)
  const [targetResolved, setTargetResolved] = useState(false)
  const [viewport, setViewport] = useState(readTourViewport)
  const [calloutSize, setCalloutSize] = useState({ width: 360, height: 220, actionGeometry: '', protectedGeometry: '' })
  const [position, setPosition] = useState<TourPosition>({ left: 12, top: 12, arrowOffset: 0, placement: 'center' })
  const calloutRef = useRef<HTMLElement>(null)
  const targetRef = useRef<HTMLElement | null>(null)
  const refreshTargetRef = useRef<(() => void) | null>(null)
  const restoreFocusRef = useRef<HTMLElement | null>(null)
  const restoreFocusOwnerRef = useRef<(() => boolean) | null>(null)
  const pendingRouteRef = useRef<string | null>(null)
  const savedTour = useMemo(() => tourId && tourId !== LAB_PREVIEW_ID ? getGuidedTour(tourId, tourInterests) : undefined, [tourId, tourInterests])
  const tour = tourId === LAB_PREVIEW_ID
    ? (pathname === LAB_PREVIEW_ROUTE && ownerProfileId === store.activeProfile.id ? labPreview : undefined)
    : savedTour
  const currentStep = tour?.steps[tourStep]
  const targetFlyout = target?.closest<HTMLElement>('.sidebar-flyout') ?? null
  // Both coordinated appearance choices stay reachable, including before
  // playback starts and while a real narrow visual viewport is restored.
  const presetGroup = target?.closest<HTMLElement>('[data-tour-protect="appearance-presets"]') ?? null
  // A route can reserve actual space when overlaying the surface would
  // obstruct its content. Keep each presentation tied to its own route.
  const inlinePresentation = pathname === '/setup' && currentStep?.id === 'setup-devices' ? 'inline'
    : pathname === '/' && currentStep?.presentation === 'cinematic' ? 'cinematic' : null
  const [stageSlot, setStageSlot] = useState<{ mode: 'inline' | 'cinematic'; node: HTMLElement } | null>(null)
  const inlineSlot = stageSlot && stageSlot.mode === inlinePresentation ? stageSlot.node : null
  const hasCinematicStage = inlinePresentation === 'cinematic' && inlineSlot !== null

  useLayoutEffect(() => {
    if (!inlinePresentation) {
      setStageSlot(null)
      return
    }
    const marker = inlinePresentation === 'cinematic' ? 'home-cinematic-guide' : 'setup-devices-guide'
    const locate = () => {
      const node = document.querySelector<HTMLElement>(`[data-tour="${marker}"]`)
      setStageSlot(previous => previous && node === previous.node && inlinePresentation === previous.mode
        ? previous : node ? { mode: inlinePresentation, node } : null)
    }
    locate()
    const observer = new MutationObserver(locate)
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [inlinePresentation])

  const opensBook = tourId === 'books-basics' && currentStep?.id === 'open-local-book' && pathname === '/books'
  const [readerPortal, setReaderPortal] = useState<HTMLElement | null>(null)
  const readerSurface = opensBook ? readerPortal : null

  useLayoutEffect(() => {
    if (!opensBook) {
      setReaderPortal(null)
      return
    }
    const inspect = () => setReaderPortal(document.querySelector<HTMLElement>('dialog.book-reader-overlay[open] .book-reader-surface'))
    inspect()
    const observer = new MutationObserver(inspect)
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] })
    return () => observer.disconnect()
  }, [opensBook])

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
      restoreFocusOwnerRef.current = captureProfileOwner()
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
  }, [store.activeProfile.id, store.setupDone, captureProfileOwner])

  useEffect(() => {
    if (!labPreview || pathname !== LAB_PREVIEW_ROUTE) return
    const start = () => {
      if (tourId && tourId !== LAB_PREVIEW_ID) return
      sessionGeneration.current += 1
      pendingRouteRef.current = null
      restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      restoreFocusOwnerRef.current = captureProfileOwner()
      setOwnerProfileId(store.activeProfile.id)
      setTourContext(undefined)
      setReplayOf(undefined)
      setTourStep(0)
      setTourId(LAB_PREVIEW_ID)
    }
    window.addEventListener(LAB_PREVIEW_EVENT, start)
    return () => window.removeEventListener(LAB_PREVIEW_EVENT, start)
  }, [pathname, store.activeProfile.id, tourId, captureProfileOwner])

  useLayoutEffect(() => {
    if (tourId !== LAB_PREVIEW_ID || pathname === LAB_PREVIEW_ROUTE) return
    sessionGeneration.current += 1
    pendingRouteRef.current = null
    restoreFocusRef.current = null
    restoreFocusOwnerRef.current = null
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
    if (currentStep.presentation === 'overview' || hasCinematicStage) {
      const frame = requestAnimationFrame(() => {
        if (getTopOverlay()) return
        const heading = calloutRef.current?.querySelector<HTMLElement>('h2')
        if (!heading || heading.closest('[inert]') || !tourModalAllows(heading)) return
        heading.focus({ preventScroll: true })
        if (hasCinematicStage && heading.isConnected && tourModalAllows(heading)) {
          heading.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        }
      })
      return () => cancelAnimationFrame(frame)
    }

    const isTvHome = pathname === '/' && (store.prefs.viewMode === 'tv' || store.prefs.layoutMode === 'tv')
    const selectors = isTvHome && currentStep.interaction === 'navigate'
      ? [...currentStep.targets.map((selector) => selector.replace('[data-tour=', '[data-tour-ribbon-target=')), ...currentStep.targets]
      : currentStep.targets
    const reduceMotion = () => store.prefs.reduceMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let focusFrame = 0
    const findTarget = () => {
      const element = readerSurface
        ? resolveTourTarget(['[data-tour="reader-find"]', '[data-tour="reader-contents"]'], readerSurface)
        : resolveTourTarget(selectors)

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
        if (tourModalAllows(element)) revealTourTarget(element, reduceMotion())
        cancelAnimationFrame(focusFrame)
        focusFrame = requestAnimationFrame(() => {
          if (targetRef.current === element && tourModalAllows(element) && visibleTourRect(element)) {
            // Spotlighting a text field is not consent to open a touch keyboard.
            const opensKeyboard = element.matches('textarea, [contenteditable="true"], input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="password"], input[type="url"], input[type="tel"], input[type="number"]')
            if (!(opensKeyboard && window.matchMedia('(pointer: coarse)').matches)) {
              element.focus({ preventScroll: true })
            }
          }
        })
      }
      const measured=readTourViewport()
      setViewport(previous => Object.keys(measured).every(key=>measured[key as keyof typeof measured]===previous[key as keyof typeof measured]) ? previous : measured)
      const rect = visibleTourRect(element,measured)
      setTargetRect((previous) => previous === rect || (rect && sameRect(previous, rect)) ? previous : rect)
    }

    refreshTargetRef.current = findTarget
    findTarget()
    let frame = 0
    const scheduleFindTarget = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(findTarget)
    }
    const observer = new MutationObserver((records) => {
      // CSS/class changes may hide a geometrically unchanged target, including
      // an inherited visibility change. Ignore our own presentation mutations.
      if (records.some(({target:node}) => !(node instanceof Element && node.closest('.guided-tour-callout, [data-tour-spotlight]')))) scheduleFindTarget()
    })
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-expanded', 'aria-hidden', 'aria-modal', 'aria-checked', 'hidden', 'inert', 'open', 'style', 'class'] })
    const measure = (reveal = false) => {
      const measured=readTourViewport()
      setViewport(measured)
      if (targetRef.current) {
        if (reveal && tourModalAllows(targetRef.current)) revealTourTarget(targetRef.current, reduceMotion())
        const rect = visibleTourRect(targetRef.current,measured)
        setTargetRect((previous) => previous === rect || (rect && sameRect(previous, rect)) ? previous : rect)
      }
      else findTarget()
    }
    const resize = () => measure(true)
    const scroll = () => measure()
    const coveringSurfaceSettled = (event: Event) => {
      if (!(event.target instanceof Element) || event.target.closest('.guided-tour-callout, [data-tour-spotlight]')) return
      // Animation/transition completion or cancellation can retire a covering
      // layer without any DOM mutation. Coalesce to one frame, never poll.
      scheduleFindTarget()
    }
    const motionEvents = ['transitionend', 'transitioncancel', 'animationend', 'animationcancel'] as const
    for (const event of motionEvents) document.addEventListener(event, coveringSurfaceSettled, true)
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
      for (const event of motionEvents) document.removeEventListener(event, coveringSurfaceSettled, true)
      visual?.removeEventListener('resize', resize)
      visual?.removeEventListener('scroll', scroll)
      window.removeEventListener('resize', resize)
      window.removeEventListener('scroll', scroll, true)
    }
  }, [currentStep, pathname, hasCinematicStage, inlineSlot, readerSurface, store.prefs.layoutMode, store.prefs.reduceMotion, store.prefs.viewMode])

  useEffect(() => {
    if ((!target && currentStep?.presentation !== 'overview') || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      const measured = readTourViewport()
      if (target) {
        const rect = visibleTourRect(target,measured)
        setTargetRect((previous) => previous === rect || (rect && sameRect(previous, rect)) ? previous : rect)
      }
      setViewport((previous) => !targetFlyout && Object.keys(measured).every(key=>measured[key as keyof typeof measured]===previous[key as keyof typeof measured]) ? previous : measured)
      if (calloutRef.current) {
        const callout = calloutRef.current.getBoundingClientRect()
        const actionGeometry = presetGroup
          ? [...calloutRef.current.querySelectorAll('button')].map(button => button.getBoundingClientRect().height).join(',')
          : ''
        const protectedRect = presetGroup?.isConnected ? presetGroup.getBoundingClientRect() : null
        const protectedGeometry = protectedRect ? [protectedRect.left, protectedRect.top, protectedRect.right, protectedRect.bottom].join(',') : ''
        setCalloutSize((previous) => previous.width === callout.width && previous.height === callout.height && previous.actionGeometry === actionGeometry && previous.protectedGeometry === protectedGeometry
          ? previous : { width: callout.width, height: callout.height, actionGeometry, protectedGeometry })
      }
    })
    if (target) observer.observe(target)
    if (targetFlyout) observer.observe(targetFlyout)
    if (presetGroup) observer.observe(presetGroup)
    if (calloutRef.current) {
      observer.observe(calloutRef.current)
      // A capped outer scroll body may not resize when an enabled label
      // wraps. Observe actual protected-step actions as well.
      if (presetGroup) {
        for (const button of calloutRef.current.querySelectorAll('button')) observer.observe(button)
      }
    }
    return () => observer.disconnect()
  }, [target, targetFlyout, presetGroup, tourStep, currentStep?.presentation, readerSurface])

  useEffect(() => {
    if (currentStep?.presentation !== 'overview') return
    const visual = window.visualViewport
    const update = () => setViewport(readTourViewport())
    update()
    window.addEventListener('resize', update)
    visual?.addEventListener('resize', update)
    visual?.addEventListener('scroll', update)
    return () => {
      window.removeEventListener('resize', update)
      visual?.removeEventListener('resize', update)
      visual?.removeEventListener('scroll', update)
    }
  }, [currentStep?.presentation])

  useEffect(() => {
    if (!target || !currentStep) return
    const activate = () => {
      if (targetRef.current !== target || !visibleTourRect(target)) return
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
    if (!tourId) return
    let audioDock: HTMLElement | null = null
    let frame = 0
    const measure = () => {
      const current = document.querySelector<HTMLElement>('aside.audio-player-bar')
      if (current !== audioDock) {
        if (audioDock) resize?.unobserve(audioDock)
        audioDock = current
        if (current) resize?.observe(current)
      }
      const rect = current && current.getClientRects().length && !current.closest('[inert], [aria-hidden="true"]')
        ? rectOf(current) : null
      setAudioDockRect(previous => (previous === rect || (rect !== null && sameRect(previous, rect))) ? previous : rect)
    }
    const schedule = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(measure)
    }
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
    const mutations = new MutationObserver(schedule)
    mutations.observe(document.body, { childList: true, subtree: true })
    window.addEventListener('resize', schedule)
    window.visualViewport?.addEventListener('resize', schedule)
    measure()
    return () => {
      cancelAnimationFrame(frame)
      resize?.disconnect()
      mutations.disconnect()
      window.removeEventListener('resize', schedule)
      window.visualViewport?.removeEventListener('resize', schedule)
    }
  }, [tourId, pathname])

  useLayoutEffect(() => {
    if (!tourId || !calloutRef.current || inlineSlot) return
    const place = (next: TourPosition) => setPosition((previous) =>
      previous.left === next.left && previous.top === next.top && previous.arrowOffset === next.arrowOffset &&
      previous.placement === next.placement && previous.sideWidth === next.sideWidth &&
      previous.maxHeight === next.maxHeight && previous.safeWidth === next.safeWidth
        ? previous : next)
    const currentStyle = window.getComputedStyle(calloutRef.current)
    const inset = (edge: string) => Math.max(0, parseFloat(currentStyle.getPropertyValue('--guided-tour-safe-' + edge)) || 0)
    const tv = store.prefs.viewMode === 'tv' || store.prefs.layoutMode === 'tv'
    const edge = tv ? 28 : 12
    const viewLeft = viewport.left + edge + inset('left')
    const viewTop = viewport.top + edge + inset('top')
    const viewRight = Math.max(viewLeft+1,viewport.right-edge-inset('right'))
    const viewportBottom = Math.max(viewTop+1,viewport.bottom-edge-inset('bottom'))
    const viewBottom = playbackSafeTourBottom({ viewLeft, viewTop, viewRight, viewBottom: viewportBottom }, audioDockRect)
    const safeWidth = Math.max(1, viewRight - viewLeft)
    const safeHeight = Math.max(1, viewBottom - viewTop)
    const width = viewport.right-viewport.left <= 600 ? safeWidth : Math.min(tv ? 520 : 380, safeWidth)
    const sideWidth = Math.min(tv ? 440 : 320, safeWidth)
    const calloutRect = calloutRef.current.getBoundingClientRect()
    const body = calloutRef.current.firstElementChild
    const height = body ? calloutRect.height - body.clientHeight + body.scrollHeight : calloutRect.height || 220
    const bounds = { viewLeft, viewTop, viewRight, viewBottom, safeWidth, safeHeight, width, height }
    const compactOverview = !tv && ((viewport.right-viewport.left) <= 600 ||
      ((viewport.bottom-viewport.top) <= 560 && window.matchMedia('(pointer: coarse)').matches))
    const protectedRect = targetFlyout ? rectOf(targetFlyout) : presetGroup?.isConnected ? rectOf(presetGroup) : undefined
    let minimumDockHeight: number | null = null
    if (presetGroup?.isConnected && body) {
      // A compact dock may scroll its prose, but at least one complete action
      // must fit the visible body at a time. Measure the largest enabled
      // actual action, so every action can be scrolled fully into view. This
      // includes TV geometry, custom text size and labels that wrap.
      const heights = [...body.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
        .filter(button => {
          const style = window.getComputedStyle(button)
          return button.getClientRects().length > 0 && style.display !== 'none' && style.visibility === 'visible'
        })
        .map(button => Math.max(button.getBoundingClientRect().height, parseFloat(window.getComputedStyle(button).minHeight) || 0))
      const bodyStyle = window.getComputedStyle(body)
      const verticalPadding = (style: CSSStyleDeclaration) => parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
      const cssReserve = parseFloat(currentStyle.getPropertyValue('--guided-tour-body-reserve'))
      const shell = Math.max(calloutRect.height - body.clientHeight, verticalPadding(currentStyle) + cssReserve)
      const needed = shell + verticalPadding(bodyStyle) + Math.max(...heights)
      if (heights.length && heights.every(height => Number.isFinite(height) && height > 0) && Number.isFinite(needed) && needed > 0) minimumDockHeight = Math.ceil(needed)
    }
    // Once both presets are below the usable viewport, keep the detached
    // guide clear of the preview actions the user has scrolled back to.
    const draftActions = presetGroup?.isConnected && protectedRect && protectedRect.top >= viewBottom
      ? document.querySelector<HTMLElement>('.appearance-draft-bar.is-dirty .appearance-draft-actions') : null
    const draftRect = draftActions?.getClientRects().length ? rectOf(draftActions) : null
    const dock = draftRect && draftRect.top < viewBottom && draftRect.bottom > viewTop
      ? placeDetachedTourDock({ ...bounds, sideWidth, minimumDockHeight, tv }, draftRect)
      : presetGroup?.isConnected && protectedRect ? placePackedTourDock({ ...bounds, sideWidth, minimumDockHeight }, protectedRect) : undefined
    place(currentStep?.presentation === 'overview'
      ? placeTourOverview({ ...bounds, sheet: compactOverview })
      : dock ?? placeTourCallout({ ...bounds, targetRect, protectedRect, sideWidth, tv, minimumDockHeight: presetGroup ? minimumDockHeight : undefined }))
  }, [currentStep?.presentation, inlineSlot, readerSurface, targetRect, target, targetFlyout, presetGroup, tourId, tourStep, viewport, calloutSize, audioDockRect, store.prefs.viewMode, store.prefs.layoutMode])

  useEffect(() => {
    if (!tourId) return
    const onKeyDown = (event: KeyboardEvent) => {
      // The active overlay gets first refusal, just as it does for mapped
      // remote Back. Otherwise capture cancels the native dialog dismissal.
      if (event.key !== 'Escape' || event.defaultPrevented || readerSurface?.isConnected || getTopOverlay()) return
      // The compact sidebar's flyout is not a modal overlay. Its own Escape
      // handler closes it and returns focus without dismissing the tour.
      if (document.activeElement?.closest('.sidebar-flyout, [aria-controls^="sidebar-flyout-"][aria-expanded="true"]')) return
      event.preventDefault()
      pause()
    }
    const onDirectional = (event: Event) => {
      if (event.defaultPrevented || readerSurface?.isConnected || !calloutRef.current || !tourModalAllows(calloutRef.current) || getTopOverlay()) return
      const { action, source } = (event as CustomEvent<{ action?: string; source?: string }>).detail ?? {}
      if (source !== 'remote' && source !== 'gamepad' && store.prefs.viewMode !== 'tv' && store.prefs.layoutMode !== 'tv') return
      if (action === 'back') {
        if ((source === 'remote' || source === 'gamepad') &&
          document.activeElement?.closest('.sidebar-flyout, [aria-controls^="sidebar-flyout-"][aria-expanded="true"]')) return
        event.preventDefault()
        pause()
        return
      }
      const active = document.activeElement
      const callout = calloutRef.current
      const target = targetRef.current
      if (action === 'select' && active instanceof HTMLElement && callout.contains(active) && tourModalAllows(active)) {
        if (source !== 'keyboard') {
          event.preventDefault()
          active.click()
        }
        return
      }
      if (action !== 'left' && action !== 'right' && action !== 'up' && action !== 'down') return
      if (active?.matches('input, textarea, select, [contenteditable="true"]')) return
      // Ribbon links remain a real directional navigation surface, even when
      // one is highlighted as the guided target.
      if (active?.closest('.home-quick-jump-track')) return
      const actions = getFocusableCandidates(callout).filter(tourModalAllows)
      const reachableTarget = target && target.tabIndex >= 0 && visibleTourRect(target) ? target : null
      const choices = reachableTarget ? [reachableTarget, ...actions] : actions
      if (!choices.length) return
      const from = active instanceof HTMLElement && choices.includes(active) ? active : null
      const direction: NavDirection = action
      const directional = from && choices.filter((candidate) => candidate !== from)
        .map((candidate) => ({ candidate, score: calculateSpatialScore(from.getBoundingClientRect(), candidate.getBoundingClientRect(), direction) }))
        .filter((item) => item.score !== null)
        .sort((left, right) => (left.score ?? Infinity) - (right.score ?? Infinity))[0]
      const next = directional ? directional.candidate : from === target || !from ? actions[0] : null
      event.preventDefault()
      if (next && tourModalAllows(next) && (next !== target || visibleTourRect(next))) {
        next.focus({ preventScroll: true })
        // Focus can synchronously open another modal or retire the target.
        if (next.isConnected && tourModalAllows(next) && (next !== target || visibleTourRect(next))) {
          next.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        }
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('kinora:input-action', onDirectional)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('kinora:input-action', onDirectional)
    }
  }, [tourId, tourStep, ownerProfileId, replayOf, readerSurface, store.prefs.viewMode, store.prefs.layoutMode])

  useEffect(() => {
    if (!tourId?.startsWith('setup-step-') || ownerProfileId !== store.activeProfile.id) return
    const settleSetupTour = (event: Event) => {
      const disposition = (event as CustomEvent<unknown>).detail
      if (disposition === 'paused' || (disposition === 'step-changed' && pendingRouteRef.current !== '__finish__')) pause()
      if (disposition === 'dismissed') dismiss()
    }
    window.addEventListener('kinora:setup-tour-exit', settleSetupTour)
    return () => window.removeEventListener('kinora:setup-tour-exit', settleSetupTour)
  }, [tourId, ownerProfileId, store.activeProfile.id, tourStep, currentStep, tourContext, replayOf])

  useEffect(() => {
    if (!tourId || ownerProfileId === store.activeProfile.id) return
    writeTourProgress(ownerProfileId, tourId, { step: tourStep, stepId: currentStep?.id, status: 'paused', context: tourContext, replayOf })
    close()
  }, [ownerProfileId, replayOf, store.activeProfile.id, tourContext, tourId, tourStep])

  const close = () => {
    const generation = ++sessionGeneration.current
    const opener = restoreFocusRef.current
    const openedOwner = restoreFocusOwnerRef.current
    const closingOwner = captureProfileOwner()
    restoreFocusRef.current = null
    restoreFocusOwnerRef.current = null
    pendingRouteRef.current = null
    if (tourId && tourId !== LAB_PREVIEW_ID) window.dispatchEvent(new CustomEvent('kinora:guided-tour-progress-changed', { detail: { profileId: ownerProfileId } }))
    setTourId(null)
    setTarget(null)
    requestAnimationFrame(() => {
      if (generation !== sessionGeneration.current || ownerProfileId !== store.activeProfile.id ||
          !openedOwner?.() || !closingOwner() || generation !== sessionGeneration.current) return
      const target = opener?.isConnected ? opener : document.getElementById('main')
      if (target?.isConnected && !target.closest('[inert], [hidden], [aria-hidden="true"]') && tourModalAllows(target)) {
        target.focus({ preventScroll: true })
      }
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
  const targetObscured = Boolean(targetResolved && target && !targetRect && !inlineSlot)
  const readerFind = target?.dataset.tour === 'reader-find'
  const readerGuide = readerSurface
    ? targetObscured ? 'The reader control is outside the visible area or covered by another surface. Scroll, close the covering surface, or dismiss the keyboard to reveal it, or close the reader when ready to continue.' : readerFind
      ? 'Type in the highlighted field to find text. Close the reader when you are ready to continue the Books tour.'
      : target
        ? 'Use the highlighted control to open navigation for this book. Close the reader when you are ready to continue the Books tour.'
        : 'This book has no available navigation control to highlight. Close the reader when you are ready to continue the Books tour.'
    : null
  const callout = (
    <aside
      ref={calloutRef}
      className={`guided-tour-callout material-surface${store.prefs.reduceMotion ? ' is-reduced-motion' : ''}`}
      data-material-surface="tourGuidance"
      role="region"
      aria-label="Guided tour"
      aria-labelledby="guided-tour-title"
      data-interaction={currentStep.interaction}
      data-placement={inlineSlot ? inlinePresentation : position.placement}
      data-target-context={target?.matches('[data-tour^="nav-group-"]') && !targetFlyout ? 'sidebar-group' : undefined}
      data-target-missing={targetResolved && !target ? 'true' : undefined}
      data-target-obscured={targetObscured ? 'true' : undefined}
      style={inlineSlot ? undefined : { left: position.left, top: position.top, ...tourPositionConstraints(position), '--guided-tour-arrow-offset': `${position.arrowOffset}px`, '--guided-tour-safe-width': position.safeWidth ? `${position.safeWidth}px` : undefined, '--guided-tour-side-width': position.sideWidth ? `${position.sideWidth}px` : undefined, '--guided-tour-max-height': position.maxHeight ? `${position.maxHeight}px` : undefined } as CSSProperties}
    >
      <div className="guided-tour-callout-body">
        <div className="guided-tour-topline">
          <span>{replayOf ? 'Replay: ' : ''}{tour.title}</span>
          <span>Step {tourStep + 1} of {tour.steps.length}</span>
        </div>
        <div className="guided-tour-progress" role="progressbar" aria-label="Tour progress" aria-valuemin={1} aria-valuemax={tour.steps.length} aria-valuenow={tourStep + 1}>
          <span style={{ width: `${((tourStep + 1) / tour.steps.length) * 100}%` }} />
        </div>
        <h2 id="guided-tour-title" tabIndex={currentStep.presentation === 'overview' || hasCinematicStage ? -1 : undefined}>{readerSurface ? 'Find your place in the reader' : currentStep.title}</h2>
        <p className="guided-tour-description" aria-live="polite">{readerGuide ?? (targetObscured ? 'This control is outside the visible area or covered by another surface. Scroll, close the covering surface, or dismiss the keyboard to reveal it. You can also skip this step or end the tour.' : targetResolved && !target ? currentStep.fallbackDescription ?? 'This control is unavailable in the current layout. Use Next to continue, Skip this step to move on, or End tour to leave.' : currentStep.description)}</p>
        {target && !targetObscured && !readerSurface && <p className="guided-tour-cue">{currentStep.interaction === 'activate' ? 'Choose the highlighted control to perform this action.' : currentStep.interaction === 'navigate' ? 'Choose the highlighted control to open the next area, or skip this step.' : currentStep.interaction === 'explore' ? 'Try the highlighted control, then use Next when you are ready.' : 'Take a look around this area, then continue when you are ready.'}</p>}
        {!readerSurface && target && !targetObscured && currentStep.demonstration === 'restore-review' && <RestoreTourDemonstration key={currentStep.id} />}
        {!readerSurface && <div className="guided-tour-actions">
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
        </div>}
        <div className="guided-tour-secondary-actions" role="group" aria-label="Other tour actions">
          {!readerSurface && !primarySkipsStep && (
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
      {targetRect && !inlineSlot && <GuidedTourSpotlight target={targetRect} viewport={viewport} reduceMotion={store.prefs.reduceMotion} />}
      {callout}
    </>,
    readerSurface ?? inlineSlot ?? document.body,
  )
}
