import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { PrismOpticalSurface, type PrismOpticalScene } from './PrismOpticalSurface'
import { isOpticalEdgeFamily, type OpticalEdgeFamily, type OpticalMaterial, type OpticalSettings } from './prismOpticalSurfaceMath'
import {useNeutralOpticalProfile} from './PrismNeutralOpticalProfile'
import './prism-neutral-optical-profile.css'

export type PrismSceneOptions = OpticalSettings & {
  scene: PrismOpticalScene | null
  /** Caller-supplied uniform host radius if different from the Prism default. */
  radius?: number
  role?: 'content' | 'playbackControls' | 'homeControls' | 'search' | 'notification'
  /** Interactive coarse rendering requires the explicit development parity fixture. */
  benchmarkCoarse?: boolean
  benchmarkFixture?: boolean
  /** The explicitly marked Lab route whose admission is being tested. */
  benchmarkFamily?: 'dialog'
}

type SceneRole = NonNullable<PrismSceneOptions['role']>
export function resolvePrismSceneEdgeFamily(options: PrismSceneOptions, family: 'button' | 'card'): OpticalEdgeFamily {
  return isOpticalEdgeFamily(options.edgeFamily) ? options.edgeFamily : family
}

/** A scene renderer is first-party and not the existing DOM-capture engine.
 * Its explicit role still must pass the real effective Appearance policy. */
export function readPrismSceneRole(root: HTMLElement, role: SceneRole) {
  const tier = root.style.getPropertyValue(`--material-${role}-tier-effective`).trim()
  const filter = root.style.getPropertyValue(`--material-${role}-filter-effective`).trim()
  if (tier !== 'full' || !filter || filter === 'none' ||
      root.dataset.materialStyle !== 'optical' || root.dataset.materialCapability !== 'backdrop' ||
      root.dataset.materialAccessibilityFallback !== 'inactive' || root.dataset.transparency !== 'full' ||
      root.dataset.motion === 'reduce' || root.dataset.mode === 'tv') return null
  const opacity = Number.parseFloat(root.style.getPropertyValue(`--material-${role}-opacity-effective`))
  const blur = Number.parseFloat(root.style.getPropertyValue(`--material-${role}-blur-effective`))
  if (!Number.isFinite(opacity) || !Number.isFinite(blur) || blur <= 0) return null
  return { opacity, blur }
}

type BenchmarkFamily = 'card' | 'button' | 'switch' | 'dialog'
export type SceneRoleAdmission = { opacity: number; blur: number; signal: AbortSignal; revision: number; isCurrent: () => boolean }

export const parityRouteIdentity = () => window.location.pathname + window.location.search + window.location.hash
const LAB_PATH = '/prism-controls-lab.html'

function verifiedFixtureMarker(owner: HTMLElement | null, family: BenchmarkFamily | undefined) {
  if (!import.meta.env.DEV || !owner?.isConnected || !family) return null
  const marker = owner.closest<HTMLElement>('[data-card-parity-benchmark][data-parity-family][data-parity-route]')
  const labRoot = document.getElementById('controls-lab')
  if (!marker?.isConnected || !labRoot || marker.parentElement !== labRoot || marker.dataset.parityFamily !== family) return null
  try {
    const route = new URL(marker.dataset.parityRoute ?? '', window.location.origin)
    return route.origin === window.location.origin && route.pathname === LAB_PATH ? marker : null
  } catch { return null }
}

function exactFixture(owner: HTMLElement | null, family: BenchmarkFamily | undefined) {
  if (window.location.pathname !== LAB_PATH) return null
  const params = new URLSearchParams(window.location.search)
  const routeFamily = params.get('family')
  const current: BenchmarkFamily = routeFamily === 'button' || routeFamily === 'switch' || routeFamily === 'dialog' ? routeFamily : 'card'
  if (params.get('study') !== 'component-parity' || current !== family ||
      (params.get('scene') === 'stripes' && params.get('motion') === '1')) return null
  const marker = verifiedFixtureMarker(owner,family)
  return marker?.dataset.parityRoute === parityRouteIdentity() ? marker : null
}

// The DEV comparison page has no router. Listen to actual same-document
// history writes while an exact fixture is mounted, not a synthetic popstate.
// Restore only our own wrappers and never touch ordinary application history.
const historyListeners = new Set<() => void>()
let restoreHistory: (() => void) | null = null
function subscribeFixtureHistory(listener: () => void) {
  if (!import.meta.env.DEV) return () => {}
  historyListeners.add(listener)
  if (!restoreHistory) {
    const history = window.history
    const push = history.pushState, replace = history.replaceState
    const wrap = (original: History['pushState']): History['pushState'] => function(this: History, ...args) {
      const before = parityRouteIdentity()
      Reflect.apply(original, this, args)
      if (parityRouteIdentity() !== before) for (const callback of [...historyListeners]) callback()
    }
    const wrappedPush = wrap(push), wrappedReplace = wrap(replace)
    history.pushState = wrappedPush
    history.replaceState = wrappedReplace
    restoreHistory = () => {
      if (history.pushState === wrappedPush) history.pushState = push
      if (history.replaceState === wrappedReplace) history.replaceState = replace
      restoreHistory = null
    }
  }
  return () => {
    historyListeners.delete(listener)
    if (!historyListeners.size) restoreHistory?.()
  }
}

export function usePrismSceneRole(role: SceneRole, enabled = true, allowCoarseFixture = false,
  fixtureOwner: HTMLElement | null = null, family?: BenchmarkFamily, fixtureRequired = allowCoarseFixture,
  passiveNotice = false,
) {
  const [resolved, setResolved] = useState<SceneRoleAdmission | null>(null)
  const nextRevision = useRef(0)
  const active = useRef<{ value: SceneRoleAdmission; controller: AbortController; marker: HTMLElement | null } | null>(null)
  useLayoutEffect(() => {
    if (!enabled || typeof matchMedia !== 'function' || typeof MutationObserver === 'undefined') {
      active.current?.controller.abort()
      active.current = null
      setResolved(null)
      return
    }
    const root = document.documentElement
    const fallback = matchMedia('(forced-colors: active), (prefers-contrast: more), (prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce)')
    const coarse = matchMedia('(hover: none), (pointer: coarse)')
    const denseDialog = family === 'dialog' ? matchMedia('(resolution > 2dppx)') : null
    // Only an explicitly registered, paint-only notice can take this path.
    // Require positive low-density evidence. It never substitutes for a
    // requested benchmark lease or changes any interactive surface policy.
    const noticeDensity = passiveNotice && role === 'notification' && family === 'card' &&
      !fixtureRequired && !allowCoarseFixture ? matchMedia('(max-resolution: 2dppx)') : null
    const policy = () => {
      const marker = fixtureRequired ? exactFixture(fixtureOwner, family) : null
      const coarseAdmitted = allowCoarseFixture && !denseDialog?.matches && !!marker && new URLSearchParams(window.location.search).get('coarse-optics') === '1'
      const staticNotice = noticeDensity?.matches && root.dataset.mode === 'desktop' &&
        root.dataset.materialTier === 'full' && ['full','refined','minimal'].includes(root.dataset.motion ?? '')
      const value = fallback.matches || (fixtureRequired && !marker) ||
        (coarse.matches && !coarseAdmitted && !staticNotice) ? null : readPrismSceneRole(root, role)
      return { value, marker }
    }
    let unsubscribeHistory: (() => void) | null = null
    const syncHistory = () => {
      const connectedMarker = fixtureRequired && verifiedFixtureMarker(fixtureOwner,family)
      // Initial installation is permitted only on the actual Lab document.
      // Retain an existing subscription across a same-document URL departure
      // solely until its verified Lab owner is removed.
      if (connectedMarker && window.location.pathname === LAB_PATH && !unsubscribeHistory) unsubscribeHistory = subscribeFixtureHistory(routeChanged)
      else if (!connectedMarker && unsubscribeHistory) { unsubscribeHistory(); unsubscribeHistory = null }
    }
    const update = (sync = false, forceRetire = false) => {
      syncHistory()
      const { value, marker } = policy()
      const old = active.current
      if (!forceRetire && old?.value.opacity === value?.opacity && old?.value.blur === value?.blur && (old?.marker ?? null) === marker) return
      // Revoke immediately before publishing any replacement or committing a
      // missing layer. The renderer's composed lease observes this abort.
      old?.controller.abort()
      active.current = null
      let next: SceneRoleAdmission | null = null
      if (value) {
        const controller = new AbortController()
        next = { ...value, revision: ++nextRevision.current, signal: controller.signal, isCurrent: () => {
          const now = policy()
          return !controller.signal.aborted && active.current?.controller === controller &&
            now.marker === marker && now.value?.opacity === value.opacity && now.value?.blur === value.blur
        } }
        active.current = { value: next, controller, marker }
      }
      if (sync) flushSync(() => setResolved(next))
      else setResolved(next)
    }
    const observedStyle = ['tier','filter','opacity','blur'].map(property => {
      const name = `--material-${role}-${property}-effective`
      return { name, declaration: new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]*)`) }
    })
    const observer = new MutationObserver(records => {
      // Intermediate withdrawn policy is meaningful even if root attributes
      // return to the original values before the observer batch is delivered.
      const retired = records.some(record => {
        if (record.attributeName !== 'style') return record.oldValue !== root.getAttribute(record.attributeName!)
        const old = record.oldValue ?? ''
        return observedStyle.some(({name,declaration}) => (old.match(declaration)?.[1]?.trim() ?? '') !== root.style.getPropertyValue(name).trim())
      })
      update(true, retired)
    })
    observer.observe(root, { attributes: true, attributeOldValue: true, attributeFilter: ['style','data-material-tier','data-material-style','data-material-capability','data-material-accessibility-fallback','data-mode','data-transparency','data-motion'] })
    // Observe only the exact fixture owner and its ancestor chain. A sibling
    // marker cannot admit it; removal, reparenting or marker loss revoke it.
    const chain = new Set<Node>()
    const bindOwnership = () => {
      ownership.disconnect()
      chain.clear()
      if (fixtureOwner && fixtureRequired) for (let node: HTMLElement | null = fixtureOwner; node; node = node.parentElement) {
        chain.add(node)
        ownership.observe(node, { childList: true, attributes: true, attributeFilter: ['data-card-parity-benchmark','data-parity-family','data-parity-route'] })
      }
    }
    const ownership = new MutationObserver(records => {
      // Retire even marker ABA or same-owner reparenting within one batch.
      const changedOwner = records.some(record => record.type === 'attributes' ||
        Array.from(record.removedNodes).some(node => chain.has(node)))
      update(true, changedOwner)
      bindOwnership()
    })
    bindOwnership()
    const changed = () => update(true)
    const routeChanged = () => { active.current?.controller.abort(); update(true, true) }
    fallback.addEventListener('change',changed)
    coarse.addEventListener('change',changed)
    denseDialog?.addEventListener('change',changed)
    noticeDensity?.addEventListener('change',changed)
    if (fixtureRequired) { window.addEventListener('popstate',routeChanged); window.addEventListener('hashchange',routeChanged) }
    update()
    return () => {
      active.current?.controller.abort()
      active.current = null
      observer.disconnect(); ownership.disconnect(); fallback.removeEventListener('change',changed); coarse.removeEventListener('change',changed)
      denseDialog?.removeEventListener('change',changed)
      noticeDensity?.removeEventListener('change',changed)
      unsubscribeHistory?.(); window.removeEventListener('popstate',routeChanged); window.removeEventListener('hashchange',routeChanged)
    }
  }, [role, enabled, allowCoarseFixture, fixtureOwner, family, fixtureRequired, passiveNotice])
  return enabled && resolved?.isCurrent() ? resolved : null
}

export function PrismSceneDecoration({ options, defaultRadius, defaultMaterial, family, passiveNotice = false }: {
  passiveNotice?: boolean
  options: PrismSceneOptions; defaultRadius: number; defaultMaterial: OpticalMaterial; family: 'button' | 'card'
}) {
  const [face, setFace] = useState<HTMLSpanElement | null>(null)
  const material = usePrismSceneRole(options.role ?? 'content', !!options.scene, options.benchmarkCoarse === true, face, options.benchmarkFamily ?? family, options.benchmarkFixture === true || options.benchmarkCoarse === true,
    passiveNotice && options.profile === 'smoke-panel-dark' && options.edgeFamily === 'panel' &&
    (options.material ?? defaultMaterial) === 'frosted')
  const source = options.scene
  const edgeFamily = resolvePrismSceneEdgeFamily(options, family)
  const neutral = useNeutralOpticalProfile(face,family,options.material??defaultMaterial,options,!!material&&!!source)
  // A redraw of the same owned backdrop is a new publication, not a
  // different interaction owner. Keep the combined lease stable until one
  // of its three authorities changes. Each publication still closes over
  // the latest frame and its exact current-owner checks.
  const materialSignal=material?.signal, sourceSignal=source?.signal, neutralSignal=neutral?.signal
  const signal = useMemo(() => {
    if (!materialSignal || !sourceSignal || typeof AbortSignal.any !== 'function') return null
    return AbortSignal.any([materialSignal,sourceSignal,...(neutralSignal?[neutralSignal]:[])])
  }, [materialSignal,sourceSignal,neutralSignal])
  const scene = useMemo(() => {
    if (!material || !source || !signal) return null
    return { ...source, signal, isCurrent: () => !signal.aborted && material.isCurrent() && source.isCurrent() && (!neutral||neutral.isCurrent()) }
  }, [material, source, neutral, signal])
  return <span ref={setFace} className="kp-scene-face" data-neutral-optics={neutral?.profile} aria-hidden="true">
    {material && scene && <PrismOpticalSurface scene={scene} joinedEdges={options.joinedEdges} radius={options.radius ?? defaultRadius}
    material={options.material ?? defaultMaterial} profile={neutral?.profile ??
      ((options.role==='homeControls'&&edgeFamily==='button'&&options.profile==='carousel-disc-dark') ||
       ((options.role==='notification'||options.role==='homeControls') && options.profile==='smoke-panel-dark') ||
       (options.role==='search'&&options.profile==='neutral-input-dark'&&edgeFamily==='input') ||
       (options.role==='playbackControls'&&options.profile==='neutral-button-dark'&&edgeFamily==='button') || options.profile==='smoke-tile-dark' || options.profile==='action-tint-dark' || options.profile==='slide-thumb-dark' ? options.profile : undefined)} edgeFamily={edgeFamily} strength={options.strength}
    frost={options.frost ?? Math.min(10, material.blur)} tint={options.tint}
    tintAmount={options.tintAmount ?? Math.min(.8, Math.max(0, material.opacity / 100 * .12))}
    light={options.light} className="kp-scene-optical-canvas" />}
  </span>
}
