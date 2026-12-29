import { useLayoutEffect, useRef, useState } from 'react'
import { PrismCard, PrismButton } from './PrismControls'
import { PrismSettingSwitch } from './PrismSettingSwitch'
import { LabParitySwitchLens } from './LabParitySwitchLens'
import { labCustomDefaults, resolveLabAppearance } from './labAppearance'
import { parityRouteIdentity, usePrismSceneRole } from './PrismSceneDecoration'
import type { PrismOpticalScene } from './PrismOpticalSurface'
import type { OpticalMaterial, OpticalColor } from './prismOpticalSurfaceMath'
import type { MaterialTier } from '../../lib/material'
import '../../card-parity-benchmark.css'

const sceneBounds = (canvas: HTMLCanvasElement) => {
  const { left, top, width, height } = canvas.getBoundingClientRect()
  return { left, top, width, height }
}

/** This canvas IS the visible authored scene, not a recreation of unrelated
 * artwork. The same registered pixels feed the first-party optical draw. */
function useOwnedScene(pattern: string, light: boolean, motion: boolean) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const owner = useRef<{ source: HTMLCanvasElement; revision: number; controller: AbortController } | null>(null)
  const [scene, setScene] = useState<PrismOpticalScene | null>(null)
  useLayoutEffect(() => {
    const source = canvas.current
    const context = source?.getContext('2d')
    if (!source || !context || typeof ResizeObserver === 'undefined') return
    let live = true, frame = 0, revision = 0, lastMotionDraw = -Infinity
    const getBounds = () => sceneBounds(source)
    const draw = (time: number) => {
      if (!live) return
      // Retire the previous registered pixels before changing the same canvas.
      owner.current?.controller.abort()
      owner.current = null
      const bounds = getBounds()
      if (bounds.width <= 0 || bounds.height <= 0) return
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const scale = Math.min(dpr, 2048 / Math.max(bounds.width, bounds.height))
      const w = Math.max(1, Math.round(bounds.width * scale)), h = Math.max(1, Math.round(bounds.height * scale))
      if (source.width !== w || source.height !== h) { source.width = w; source.height = h }
      context.setTransform(w / bounds.width, 0, 0, h / bounds.height, 0, 0)
      const { width, height } = bounds
      context.fillStyle = light ? '#e7e9ed' : '#25282e'
      context.fillRect(0, 0, width, height)
      if (pattern === 'stripes') {
        const shift = motion ? (time / 25) % 144 : 0
        const colors = ['#3291ff','#fbbf24','#cc3483','#21bd9b']
        for (let i = -1; i < Math.ceil(width / 36) + 1; i++) {
          context.fillStyle = colors[(i + 4) % 4]!
          context.fillRect(i * 36 + shift, 0, 18, height)
        }
      } else {
        context.strokeStyle = light ? '#c5c9d0' : '#343941'
        context.lineWidth = 1
        context.beginPath()
        for (let x = .5; x < width; x += 36) { context.moveTo(x, 0); context.lineTo(x, height) }
        for (let y = .5; y < height; y += 36) { context.moveTo(0, y); context.lineTo(width, y) }
        context.stroke()
      }
      const lease = { source, revision: ++revision, controller: new AbortController() }
      owner.current = lease
      setScene({ source, revision: lease.revision, signal: lease.controller.signal, bounds, getBounds,
        isCurrent: () => live && !lease.controller.signal.aborted && owner.current === lease && canvas.current === source && source.isConnected })
    }
    const refresh = () => draw(performance.now())
    const media = matchMedia('(prefers-reduced-motion: reduce)')
    const tick = (time: number) => {
      frame = 0
      if (!live || !motion || media.matches || document.hidden) return
      // The moving background is an explicit non-optical diagnostic;
      // do not claim live optical qualification from these changes.
      if (time - lastMotionDraw >= 1000 / 12) { lastMotionDraw = time; draw(time) }
      frame = requestAnimationFrame(tick)
    }
    const schedule = () => {
      if (frame) cancelAnimationFrame(frame)
      frame = 0
      refresh()
      if (motion && !media.matches && !document.hidden) frame = requestAnimationFrame(tick)
    }
    const resize = new ResizeObserver(refresh)
    resize.observe(source)
    media.addEventListener('change', schedule)
    document.addEventListener('visibilitychange', schedule)
    schedule()
    return () => {
      live = false
      if (owner.current?.source === source) { owner.current.controller.abort(); owner.current = null }
      if (frame) cancelAnimationFrame(frame)
      resize.disconnect()
      media.removeEventListener('change',schedule)
      document.removeEventListener('visibilitychange',schedule)
    }
  }, [pattern, light, motion])
  return { canvas, scene }
}

const materials = ['clear','frosted','hybrid'] as const
const tiers = ['full','balanced','lightweight','solid'] as const
const accents: Record<string,string> = { blue: '#3291ff', green: '#34c759', orange: '#ff9500', pink: '#ff2d55' }
const tints: Record<string, OpticalColor> = { blue: [50,145,255], rose: [255,45,85], white: [255,255,255], green: [52,199,89], violet: [175,82,222] }

/** Explicit DEV-only fixture route. No user preferences or ordinary Lab state
 * are modified. Screenshot operators interact with actual semantic components. */
export function LabParityBenchmark() {
  const [fixtureRoute] = useState(parityRouteIdentity)
  const params = new URL(fixtureRoute,window.location.origin).searchParams
  const accent = accents[params.get('accent') ?? 'blue'] ?? accents.blue!
  const family = params.get('family') === 'button' ? 'button' : params.get('family') === 'switch' ? 'switch' : 'card'
  const light = params.get('theme') === 'light'
  const tierValue = params.get('tier') as MaterialTier
  const tier = tiers.includes(tierValue) ? tierValue : 'full'
  const reduced = params.get('reduce-transparency') === '1'
  const pattern = params.get('scene') === 'stripes' ? 'stripes' : 'grid'
  const motion = pattern === 'stripes' && params.get('motion') === '1'
  const [fixtureOwner,setFixtureOwner] = useState<HTMLElement | null>(null)
  const [checked, setChecked] = useState(params.get('checked') !== '0')
  const [actions, setActions] = useState(0)
  const { canvas, scene } = useOwnedScene(pattern, light, motion)
  // Keep the global upstream capability gate unchanged. Explicit parity
  // fixtures may admit coarse pointer optics only from this owned scene and
  // only while the effective material/accessibility role is valid.
  const switchRole = usePrismSceneRole('playbackControls', family === 'switch' && !motion, family === 'switch' && params.get('coarse-optics') === '1', fixtureOwner, 'switch', true)
  useLayoutEffect(() => {
    const root=document.documentElement, previousMode=root.dataset.mode
    const ownsMode=import.meta.env.DEV&&window.location.pathname==='/prism-controls-lab.html'
    if(ownsMode)root.dataset.mode='desktop'
    const update = () => resolveLabAppearance(root, light ? 'light' : 'dim-charcoal', tier, reduced, labCustomDefaults, true, accent)
    update()
    const queries = ['(prefers-reduced-transparency: reduce)', '(forced-colors: active)', '(prefers-contrast: more)', '(prefers-reduced-motion: reduce)'].map(query => matchMedia(query))
    for (const media of queries) media.addEventListener('change',update)
    return () => { for (const media of queries) media.removeEventListener('change',update)
      if(ownsMode&&root.dataset.mode==='desktop'){if(previousMode===undefined)delete root.dataset.mode;else root.dataset.mode=previousMode} }
  }, [light, tier, reduced, accent])
  const materialValue = params.get('material') as OpticalMaterial
  const material = materials.includes(materialValue) ? materialValue : family === 'card' ? 'frosted' : 'hybrid'
  const tint = tints[params.get('tint') ?? '']
  const tintText = params.get('tint-amount')
  const tintAmount = tintText !== null ? Number(tintText) : undefined
  const optical = { benchmarkFixture: true, benchmarkCoarse: params.get('coarse-optics') === '1', scene: params.get('fallback') === '1' || motion ? null : scene, material, tint,
    tintAmount: tintAmount !== undefined && Number.isFinite(tintAmount) ? tintAmount : undefined, light: light ? 'light' as const : 'dark' as const }
  const size = params.get('size') === 'small' ? 'small' : params.get('size') === 'medium' ? 'medium' : 'large'
  const icon = params.get('icon')
  const disabled = params.get('disabled') === '1'
  return <main ref={setFixtureOwner} data-card-parity-benchmark="" data-parity-route={fixtureRoute} data-parity-accent={accent} data-parity-qualification={motion ? "motion-diagnostic-no-optics" : "static-comparison-candidate"} data-parity-family={family} data-parity-theme={light ? 'light' : 'dark'} data-parity-actions={actions}>
    <canvas ref={canvas} className="kp-parity-owned-backdrop" aria-hidden="true" />
    <div className="kp-parity-specimen">
      {family === 'card' && <PrismCard padding="large" optical={optical} className="kp-parity-card">
        <div className="kp-parity-card-copy"><strong>Playback</strong><span>Current programme</span></div>
      </PrismCard>}
      {family === 'button' && <PrismButton optical={optical} size={size} disabled={disabled}
        aria-label={icon === 'only' ? 'Open' : undefined}
        icon={icon === 'start' || icon === 'both' || icon === 'only' ? 'check' : undefined}
        iconRight={icon === 'end' || icon === 'both' ? 'check' : undefined}
        onClick={() => setActions(value => value + 1)}>{icon === 'only' ? undefined : 'Open'}</PrismButton>}
      {family === 'switch' && <PrismSettingSwitch label="Subtitles" description="Captions and audio descriptions"
        checked={checked} onCheckedChange={value => { setChecked(value); setActions(count => count + 1) }}
        disabled={disabled} size={size === 'small' ? 'sm' : size === 'medium' ? 'md' : params.has('size') ? 'lg' : 'md'}
        renderLens={switchRole && params.get('fallback') !== '1' ? state => <LabParitySwitchLens role={switchRole} state={state} /> : undefined} />}
    </div>
  </main>
}
