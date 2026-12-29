import { useLayoutEffect, useRef, type CSSProperties } from 'react'
import { advanceBadgeFrame, badgeOpticalPolicy, paintFlowBadge, type BadgeFrame, type BadgeOpticsWorkspace } from './flowBadgeMaterial'
import { badgeSceneRetiredBy, captureBadgeScene, resolveBadgeScene, sameBadgeScene, sceneAncestry, type BadgeSceneLease, type CapturedBadgeScene } from './flowBadgeScene'
import './prism-flow-badge.css'

export type FlowBadgeTone = 'default' | 'emerald' | 'rose' | 'amber' | 'sky' | 'violet' | 'neutral'
export type PrismFlowBadgeProps = {
  label: string
  tone?: FlowBadgeTone
  width?: number
  tint?: number
  speed?: number
  paint?: string
  ink?: string
  separator?: string
  className?: string
  /**
   * Explicit current scene registration. Its publisher must abort before
   * owner/source/size/revision retirement, and publish a fresh revision
   * after measuring the new actual bounds. Both surfaces share the owner.
   * Never capture arbitrary DOM, user media or external page screenshots.
   */
  sceneLease?: BadgeSceneLease
}
const finite = (n: number, fallback: number, min: number, max: number) =>
  Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback

/** A separate promotional family. Do not use for Live/REC/ratings/technical status. */
export function PrismFlowBadge({ label, tone = 'default', width = 64, tint = .82, speed = .4,
  paint, ink, separator, className = '', sceneLease }: PrismFlowBadgeProps) {
  const hostRef = useRef<HTMLSpanElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stripRef = useRef<HTMLSpanElement>(null)
  const lostCanvas = useRef<HTMLCanvasElement | null>(null)
  const previousScene = useRef<CapturedBadgeScene | null>(null)
  const retiredRevisions = useRef(new WeakMap<HTMLElement, Set<string | number>>())
  const blockedOwners = useRef(new WeakSet<HTMLElement>())
  const clock = useRef({ phase: 0, rate: 1 })
  const badgeWidth = finite(width, 64, 32, 256)
  const opacity = finite(tint, .82, 0, 1)
  const loops = finite(speed, .4, 0, 2)

  useLayoutEffect(() => {
    const host = hostRef.current, canvas = canvasRef.current, strip = stripRef.current
    const parent = host?.parentElement
    if (!host || !canvas || !strip || !parent || typeof matchMedia !== 'function') return
    const root = document.documentElement
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    const forced = matchMedia('(forced-colors: active)')
    const transparency = matchMedia('(prefers-reduced-transparency: reduce)')
    let frame = 0, last = 0, firstDrawTime: number | null = null, disposed = false, visible = false, hovered = false
    let failed = false, period = 0, current: BadgeFrame | null = null
    let out: CanvasRenderingContext2D | null = null
    let source: CanvasRenderingContext2D | null = null
    let quarter: CanvasRenderingContext2D | null = null
    const backing = document.createElement('canvas'), small = document.createElement('canvas'), exactCrop = document.createElement('canvas')
    let crop: CanvasRenderingContext2D | null = null
    const optics: BadgeOpticsWorkspace = {}
    let lease: CapturedBadgeScene | null = null
    try { if (sceneLease) lease = captureBadgeScene(sceneLease) } catch { /* malformed registration stays fallback */ }
    const retireRevision = (owned: CapturedBadgeScene) => {
      const set = retiredRevisions.current.get(owned.owner) ?? new Set<string | number>()
      if (set.size >= 64) blockedOwners.current.add(owned.owner)
      else { set.add(owned.revision); retiredRevisions.current.set(owned.owner, set) }
    }
    const prior = previousScene.current
    if (prior && (!lease || !sameBadgeScene(prior, lease))) retireRevision(prior)
    previousScene.current = lease
    const retired = () => lease && (!(lease.signal instanceof AbortSignal) || blockedOwners.current.has(lease.owner) ||
      retiredRevisions.current.get(lease.owner)?.has(lease.revision) || lease.signal.aborted)
    const ancestry = lease ? sceneAncestry(host, lease.source, lease.owner) : []
    let sceneObserver: MutationObserver | null = null
    const hoverParent = host.offsetParent instanceof HTMLElement && host.offsetParent !== root && host.offsetParent !== document.body &&
      host.offsetParent.contains(host) ? host.offsetParent : parent

    const owns = () => !disposed && host.isConnected && parent.isConnected && host.parentElement === parent &&
      canvas.parentElement === host && strip.closest('.kp-flow-badge') === host
    const still = () => reduced.matches || forced.matches || transparency.matches || root.dataset.motion === 'reduce' ||
      root.dataset.transparency === 'reduced' || root.dataset.materialAccessibilityFallback === 'active' || loops === 0
    const admitted = () => owns() && !forced.matches && !transparency.matches && badgeOpticalPolicy(root.dataset) &&
      lostCanvas.current !== canvas && !out?.isContextLost?.() && !retired()
    const ready = (value: boolean, kind?: 'ink' | 'owned-scene') => {
      const active = value && admitted() && Boolean(current)
      host.toggleAttribute('data-flow-ready', active)
      if (active && kind) host.setAttribute('data-flow-source', kind)
      else {
        host.removeAttribute('data-flow-source')
        if (import.meta.env.DEV) { delete host.dataset.flowPhase; delete host.dataset.flowRate; delete host.dataset.flowFrameTime; delete host.dataset.flowFirstFrameTime }
      }
    }
    const stop = () => { cancelAnimationFrame(frame); frame = 0; last = 0; firstDrawTime = null; ready(false); host.removeAttribute('data-flow-active'); host.removeAttribute('data-flow-still') }

    const scene = (box: DOMRect, padX: number, padTop: number, padBottom: number): BadgeFrame['scene'] | null => {
      if (!sceneLease) return undefined
      if (!lease) return null
      // Mutation records can be pending in this task, including same-owner
      // detach/reinsert ABA. Drain before any new admission/presentation.
      if (sceneObserver && badgeSceneRetiredBy(sceneObserver.takeRecords(), ancestry)) retireRevision(lease)
      if (retired()) return null
      const exact = resolveBadgeScene(lease, sceneLease, host, canvas, box, padX, padTop, padBottom)
      if (!exact) retireRevision(lease)
      return exact
    }
    const measured = () => {
      if (!owns() || !label.trim()) return null
      const b = host.getBoundingClientRect()
      if (!(b.width > 0 && b.height > 0 && b.width <= 256.25 && b.height <= 44)) return null
      const padX = 6, padTop = 8, padBottom = Math.round(b.height * .9 + 6)
      const w = b.width + 2 * padX, h = b.height + padTop + padBottom
      canvas.style.width = w + 'px'
      canvas.style.height = h + 'px'
      const c = canvas.getBoundingClientRect()
      const close = (a: number, d: number) => Number.isFinite(a) && Number.isFinite(d) && Math.abs(a - d) <= .25
      if (!(c.width > 0 && c.height > 0 && close(c.width, w) && close(c.height, h) &&
        close(c.left, b.left - padX) && close(c.top, b.top - padTop))) return null
      const css = getComputedStyle(host)
      const font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`
      if (document.fonts && !document.fonts.check(font, label)) return null
      const backdrop = scene(b, padX, padTop, padBottom)
      if (backdrop === null || (opacity <= .6 && !backdrop)) return null
      const paint = css.getPropertyValue('--kp-flow-paint').trim()
      const ink = css.color
      const dot = css.getPropertyValue('--kp-flow-dot').trim()
      if (!paint || !ink || !dot) return null
      return { width: b.width, height: b.height, padX, padTop, scale: Math.max(1, Math.min(2, window.devicePixelRatio || 1)),
        label, paint, ink, separator: dot.toLowerCase() === 'currentcolor' ? ink : dot,
        font, tracking: css.letterSpacing, tint: opacity, phase: clock.current.phase,
        still: still(), direction: css.direction === 'rtl' ? 'rtl' as const : 'ltr' as const, scene: backdrop,
      }
    }

    const prepare = () => {
      ready(false)
      current = null
      failed = false
      // Measure fallback's actual loaded font/period while it is visible.
      host.toggleAttribute('data-flow-active', !still() && visible)
      period = strip.firstElementChild?.getBoundingClientRect().width ?? 0
      if (!(period > 0)) host.removeAttribute('data-flow-active')
      if (!visible || !admitted()) return
      try {
        current = measured()
        if (!current) return
        const w = Math.ceil((current.width + 2 * current.padX) * current.scale)
        const h = Math.ceil((current.height + current.padTop + Math.round(current.height * .9 + 6)) * current.scale)
        if (w * h > 180_000) { current = null; return }
        if (canvas.width !== w) canvas.width = w
        if (canvas.height !== h) canvas.height = h
        if (backing.width !== w) backing.width = w
        if (backing.height !== h) backing.height = h
        const sw = Math.max(1, Math.round(w / 4)), sh = Math.max(1, Math.round(h / 4))
        if (small.width !== sw) small.width = sw
        if (small.height !== sh) small.height = sh
        out = canvas.getContext('2d', { willReadFrequently: true })
        source = backing.getContext('2d', { willReadFrequently: true })
        quarter = small.getContext('2d', { willReadFrequently: true })
        crop = exactCrop.getContext('2d', { willReadFrequently: true })
        if (out?.isContextLost?.()) lostCanvas.current = canvas
        if (!out || out.canvas !== canvas || !source || !quarter || (current.scene && !crop) || !admitted()) failed = true
      } catch { failed = true; ready(false) }
    }
    const draw = (now: number) => {
      frame = 0
      if (!owns() || !visible || document.visibilityState === 'hidden') { stop(); return }
      const isStill = still()
      host.toggleAttribute('data-flow-still', isStill)
      // The reference engine's first visible step is 1/60s, and subsequent
      // steps are capped at 1/30s. Clock integration uses the same rule.
      const elapsed = last ? (now - last) / 1000 : 1 / 60
      last = now
      clock.current = advanceBadgeFrame(clock.current, elapsed, loops, hovered, isStill)
      let rendered = false
      if (current && out && source && quarter && !failed && admitted()) {
        try {
          // Keep authored scene ownership/coordinates current across scrolling.
          const box = host.getBoundingClientRect()
          const input = scene(box, current.padX, current.padTop, Math.round(current.height * .9 + 6))
          const actual = canvas.getBoundingClientRect()
          const padBottom = Math.round(current.height * .9 + 6)
          const close = (a: number, b: number) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= .25
          if (input === null || (opacity <= .6 && !input) || !close(box.width, current.width) || !close(box.height, current.height) ||
            !close(actual.left, box.left - current.padX) || !close(actual.top, box.top - current.padTop) ||
            !close(actual.width, box.width + 2 * current.padX) || !close(actual.height, box.height + current.padTop + padBottom)) failed = true
          else rendered = paintFlowBadge(out, source, quarter, {
            ...current, scene: input, phase: clock.current.phase, still: isStill,
          }, crop ?? undefined, optics)
          if (!rendered) failed = true
        } catch { failed = true }
      }
      ready(rendered, current?.scene ? 'owned-scene' : 'ink')
      // DEV benchmark observes the measured live painted phase and rate.
      // The operator may match this against a reference's actual glyph offset;
      // never set the clock or freeze animation merely to align a screenshot.
      if (import.meta.env.DEV && rendered && host.hasAttribute('data-flow-ready')) {
        firstDrawTime ??= now
        host.dataset.flowPhase = clock.current.phase.toFixed(6)
        host.dataset.flowRate = clock.current.rate.toFixed(6)
        host.dataset.flowFrameTime = now.toFixed(3)
        host.dataset.flowFirstFrameTime = (performance.timeOrigin + firstDrawTime).toFixed(3)
      }
      const moving = !isStill && period > 0
      host.toggleAttribute('data-flow-active', moving)
      if (!rendered && moving) strip.style.transform = `translateX(${-clock.current.phase * period}px)`
      if (moving || (!isStill && current && !failed && admitted())) frame = requestAnimationFrame(draw)
    }
    const refresh = () => {
      stop()
      if (!owns() || !visible || document.visibilityState === 'hidden') { hovered = false; clock.current.rate = 1; return }
      prepare()
      // Match the reference engine: the first painted frame follows a RAF
      // step rather than an eager setup paint.
      frame = requestAnimationFrame(draw)
    }
    const intersection = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
      const entry = entries.find(item => item.target === host)
      if (!entry) return
      visible = entry.isIntersecting
      if (!visible) { hovered = false; clock.current.rate = 1 }
      refresh()
    }) : null
    // Without visibility authority keep the truthful static fallback, not
    // an unbounded offscreen animation loop.
    intersection?.observe(host)
    const geometry = typeof ResizeObserver === 'function' ? new ResizeObserver(refresh) : null
    geometry?.observe(host)
    geometry?.observe(canvas)
    if (lease) geometry?.observe(lease.source)
    const appearance = new MutationObserver(refresh)
    appearance.observe(host, { childList: true, attributes: true, attributeFilter: ['class', 'style', 'dir'] })
    for (let node: HTMLElement | null = parent; node; node = node.parentElement) appearance.observe(node, {
      childList: true, attributes: true, attributeFilter: ['class', 'style', 'dir', 'data-theme', 'data-motion',
        'data-transparency', 'data-material-accessibility-fallback', 'data-material-tier', 'data-material-style',
        'data-material-capability', 'data-prism-content-tier'],
    })
    // Exact source lease retirement remains active even for a static badge
    // with no RAF. The publisher's AbortSignal is synchronous; DOM record
    // retirement is drained before paint and observed even on same-node ABA.
    const retiredScene = () => {
      if (!lease) return
      retireRevision(lease); current = null; failed = true; ready(false); refresh()
    }
    if (lease && lease.signal instanceof AbortSignal) {
      sceneObserver = new MutationObserver(records => {
        if (badgeSceneRetiredBy(records, ancestry)) retiredScene()
      })
      for (const node of ancestry) sceneObserver.observe(node, {
        childList: true, attributes: true, attributeOldValue: true,
        attributeFilter: ['data-kp-flow-badge-scene', 'class', 'style', 'dir', 'width', 'height'],
      })
      lease.signal.addEventListener('abort', retiredScene, { once: true })
      if (lease.signal.aborted) retiredScene()
    }
    const enter = (event: PointerEvent) => { if (event.isTrusted && event.pointerType === 'mouse' && owns()) hovered = true }
    const leave = (event: PointerEvent) => { if (event.isTrusted && event.pointerType === 'mouse') hovered = false }
    hoverParent.addEventListener('pointerenter', enter)
    hoverParent.addEventListener('pointerleave', leave)
    for (const preference of [reduced, forced, transparency]) preference.addEventListener('change', refresh)
    window.addEventListener('resize', refresh)
    document.addEventListener('visibilitychange', refresh)
    document.fonts?.addEventListener('loadingdone', refresh)
    document.fonts?.addEventListener('loadingerror', refresh)
    const lost = () => { lostCanvas.current = canvas; ready(false); failed = true } // Canvas2D default recovery stays allowed
    const restored = () => { if (lostCanvas.current === canvas) lostCanvas.current = null; out = null; refresh() }
    canvas.addEventListener('contextlost', lost)
    canvas.addEventListener('contextrestored', restored)
    return () => {
      disposed = true; stop()
      intersection?.disconnect(); geometry?.disconnect(); appearance.disconnect()
      if (lease && sceneObserver && badgeSceneRetiredBy(sceneObserver.takeRecords(), ancestry)) retireRevision(lease)
      sceneObserver?.disconnect()
      if (lease?.signal instanceof AbortSignal) lease.signal.removeEventListener('abort', retiredScene)
      hoverParent.removeEventListener('pointerenter', enter)
      hoverParent.removeEventListener('pointerleave', leave)
      for (const preference of [reduced, forced, transparency]) preference.removeEventListener('change', refresh)
      window.removeEventListener('resize', refresh)
      document.removeEventListener('visibilitychange', refresh)
      document.fonts?.removeEventListener('loadingdone', refresh)
      document.fonts?.removeEventListener('loadingerror', refresh)
      canvas.removeEventListener('contextlost', lost)
      canvas.removeEventListener('contextrestored', restored)
      canvas.width = canvas.height = backing.width = backing.height = small.width = small.height = exactCrop.width = exactCrop.height = 0
      strip.style.removeProperty('transform')
    }
  }, [label, tone, badgeWidth, opacity, loops, paint, ink, separator, sceneLease])

  const style = {
    '--kp-flow-width': badgeWidth + 'px', '--kp-flow-tint': opacity * 100 + '%',
    ...(paint ? { '--kp-flow-paint': paint } : {}), ...(ink ? { '--kp-flow-ink': ink } : {}),
    ...(separator ? { '--kp-flow-dot': separator } : {}),
  } as CSSProperties
  return <span ref={hostRef} className={`kp-flow-badge ${className}`} data-tone={tone} style={style}>
    <span className="kp-flow-badge-name">{label}</span>
    <canvas ref={canvasRef} className="kp-flow-badge-canvas" aria-hidden="true" />
    <span className="kp-flow-badge-fallback" aria-hidden="true">
      <span className="kp-flow-badge-still" dir="auto">{label}</span>
      <span className="kp-flow-badge-window">
        <span ref={stripRef} className="kp-flow-badge-strip">
          {Array.from({ length: 24 }, (_, index) => <span className="kp-flow-badge-repeat" key={index}>
            <span className="kp-flow-badge-word" dir="auto">{label}</span><span className="kp-flow-badge-square" />
          </span>)}
        </span>
      </span>
    </span>
  </span>
}
