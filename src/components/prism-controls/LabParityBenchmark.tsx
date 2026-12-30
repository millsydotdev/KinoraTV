import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { PrismCard, PrismButton } from './PrismControls'
import { PrismSlideToConfirm } from './PrismSlideToConfirm'
import { PrismSettingSwitch } from './PrismSettingSwitch'
import { LabParitySwitchLens } from './LabParitySwitchLens'
import { GlassCardWidgetGlyph } from './GlassCardWidgetGlyph'
import { LabDateReelParityFixture } from './LabDateReelParityFixture'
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

const cardPillStride = 108
const cardPillHalfWidth = cardPillStride * 6
export const glassCardMarqueeRows = [
  { shift: 0, seconds: 40, reverse: false },
  { shift: 3, seconds: 48, reverse: true },
] as const
export function cardMarqueeOffset(elapsedMs: number, seconds: number, reverse: boolean) {
  const phase = ((elapsedMs / (seconds * 1000)) * cardPillHalfWidth) % cardPillHalfWidth
  return reverse ? (cardPillHalfWidth - phase) % cardPillHalfWidth : phase
}

export const glassCardBatteryLevels = [
  { name: 'Phone', level: 82 },
  { name: 'Earbuds', level: 64 },
  { name: 'Watch', level: 18 },
] as const
export function glassCardBatteryColour(level: number) {
  return level > 20 ? '#30d158' : '#ff375f'
}
export function cardWallpaperVector(width: number, height: number, degrees = 155) {
  const angle = degrees * Math.PI / 180
  const dx = Math.sin(angle), dy = -Math.cos(angle)
  const length = Math.abs(width * dx) + Math.abs(height * dy)
  return {
    startX: width / 2 - dx * length / 2,
    startY: height / 2 - dy * length / 2,
    endX: width / 2 + dx * length / 2,
    endY: height / 2 + dy * length / 2,
  }
}
export function cardParityScenePattern(basic: boolean, battery: boolean, widgets: boolean, requestedScene?: string | null) {
  return basic ? 'card-pills' : battery || widgets ? 'card-batteries' : requestedScene === 'stripes' ? 'stripes' : 'grid'
}

/** This canvas IS the visible authored scene, not a recreation of unrelated
 * artwork. The same registered pixels feed the first-party optical draw. */
function useOwnedScene(pattern: string, light: boolean, motion: boolean, solidBackground?: string) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const owner = useRef<{ source: HTMLCanvasElement; revision: number; controller: AbortController } | null>(null)
  const [scene, setScene] = useState<PrismOpticalScene | null>(null)
  useLayoutEffect(() => {
    const source = canvas.current
    const context = source?.getContext('2d')
    const marqueeCanvas = pattern === 'card-pills' ? document.createElement('canvas') : null
    const marqueeContext = marqueeCanvas?.getContext('2d') ?? null
    if (!source || !context || typeof ResizeObserver === 'undefined') return
    let live = true, frame = 0, revision = 0, lastMotionDraw = -Infinity
    const getBounds = () => sceneBounds(source)
    const motionStartedAt = performance.now()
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
      context.fillStyle = solidBackground ?? (light ? '#e7e9ed' : '#25282e')
      context.fillRect(0, 0, width, height)
      if (pattern === 'card-pills') {
        // The authored Card specimen uses two CSS marquee rows. Draw their
        // original first-party scene geometry into this owned canvas so the
        // optical layer samples the same pixels that are actually visible.
        const palette = ['#0a84ff', '#ff6b3d', '#30d158', '#ff375f', '#ffd60a', '#bf5af2']
        const elapsed = Math.max(0, time - motionStartedAt)
        const rowY = (height - 108) / 2
        const drawRow = (y: number, shift: number, seconds: number, reverse: boolean) => {
          if (!marqueeCanvas || !marqueeContext) return
          if (marqueeCanvas.width !== w || marqueeCanvas.height !== h) { marqueeCanvas.width = w; marqueeCanvas.height = h }
          marqueeContext.setTransform(w / width, 0, 0, h / height, 0, 0)
          marqueeContext.clearRect(0, 0, width, height)
          marqueeContext.globalCompositeOperation = 'source-over'
          const offset = cardMarqueeOffset(elapsed, seconds, reverse)
          for (let segment = -1; segment <= Math.ceil(width / cardPillHalfWidth) + 1; segment++) {
            for (let item = 0; item < 6; item++) {
              const x = segment * cardPillHalfWidth + item * cardPillStride - offset
              marqueeContext.fillStyle = palette[(item + shift) % palette.length]!
              marqueeContext.beginPath()
              marqueeContext.roundRect(x, y, 96, 48, 24)
              marqueeContext.fill()
            }
          }
          marqueeContext.globalCompositeOperation = 'destination-in'
          const mask = marqueeContext.createLinearGradient(0, 0, width, 0)
          mask.addColorStop(0, 'rgba(0,0,0,0)')
          mask.addColorStop(.1, 'rgba(0,0,0,1)')
          mask.addColorStop(.9, 'rgba(0,0,0,1)')
          mask.addColorStop(1, 'rgba(0,0,0,0)')
          marqueeContext.fillStyle = mask
          marqueeContext.fillRect(0, 0, width, height)
          marqueeContext.globalCompositeOperation = 'source-over'
          context.drawImage(marqueeCanvas, 0, 0, width, height)
        }
        drawRow(rowY, glassCardMarqueeRows[0].shift, glassCardMarqueeRows[0].seconds, glassCardMarqueeRows[0].reverse)
        drawRow(rowY + 60, glassCardMarqueeRows[1].shift, glassCardMarqueeRows[1].seconds, glassCardMarqueeRows[1].reverse)
      } else if (pattern === 'card-batteries') {
        // Static, first-party canvas scene matching the source widget demo's
        // authored wallpaper and three hard-edged discs. Battery rows remain
        // semantic HTML above the owned canvas.
        const vector = cardWallpaperVector(width, height)
        const gradient = context.createLinearGradient(vector.startX, vector.startY, vector.endX, vector.endY)
        for (const [stop, color] of [[0, '#0a84ff'], [.24, '#0a84ff'], [.24, '#5e5ce6'], [.46, '#5e5ce6'], [.46, '#bf5af2'], [.66, '#bf5af2'], [.66, '#ff375f'], [.84, '#ff375f'], [.84, '#ff9f0a'], [1, '#ff9f0a']] as const) {
          gradient.addColorStop(stop, color)
        }
        context.fillStyle = gradient
        context.fillRect(0, 0, width, height)
        context.fillStyle = '#ffd60a'
        context.beginPath(); context.arc(width * .08 + 80, -40 + 80, 80, 0, Math.PI * 2); context.fill()
        context.fillStyle = '#30d158'
        context.beginPath(); context.arc(width * .94 - 112, height * .38 + 112, 112, 0, Math.PI * 2); context.fill()
        context.fillStyle = '#ffffff'
        context.beginPath(); context.arc(width * .22 + 96, height + 32, 96, 0, Math.PI * 2); context.fill()
      } else if (pattern === 'stripes') {
        const shift = motion ? (time / 25) % 144 : 0
        const colors = ['#3291ff','#fbbf24','#cc3483','#21bd9b']
        for (let i = -1; i < Math.ceil(width / 36) + 1; i++) {
          context.fillStyle = colors[(i + 4) % 4]!
          context.fillRect(i * 36 + shift, 0, 18, height)
        }
      } else if (pattern === 'solid') {
        // The pinned Button props demo sits on the site page surface; unlike
        // the Press demo it has no grid or authored stage artwork behind it.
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
      const minFrameInterval = pattern === 'card-pills' ? 1000 / 30 : 1000 / 12
      if (time - lastMotionDraw >= minFrameInterval) { lastMotionDraw = time; draw(time) }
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
  }, [pattern, light, motion, solidBackground])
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
  const requestedFamily = params.get('family')
  const dateReelRoute = requestedFamily === 'date-reel'
  const family = requestedFamily === 'button' || dateReelRoute ? 'button' : requestedFamily === 'switch' ? 'switch' : 'card'
  const light = params.get('theme') === 'light'
  const tierValue = params.get('tier') as MaterialTier
  const tier = tiers.includes(tierValue) ? tierValue : 'full'
  const reduced = params.get('reduce-transparency') === '1'
  const requestedSpecimen = params.get('specimen')
  const specimen = requestedSpecimen ?? (family === 'card' ? 'glass-card-basic' : null)
  const buttonProps = family === 'button' && specimen === 'glass-button-props'
  const slideToConfirm = family === 'button' && specimen === 'glass-slide-to-confirm-compact'
  const dateReel = (family === 'button' || dateReelRoute) && specimen === 'glass-date-reel-basic'
  const buttonPropsDisabled = params.get('state') === 'disabled'
  const basicCard = family === 'card' && specimen === 'glass-card-basic'
  const batteryCard = family === 'card' && specimen === 'glass-card-batteries'
  const widgetsCard = family === 'card' && specimen === 'glass-card-widgets'
  const pattern = buttonProps || dateReel || slideToConfirm ? 'solid' : cardParityScenePattern(basicCard, batteryCard, widgetsCard, params.get('scene'))
  const motion = basicCard || (pattern === 'stripes' && params.get('motion') === '1')
  const [fixtureOwner,setFixtureOwner] = useState<HTMLElement | null>(null)
  const [checked, setChecked] = useState(params.get('checked') !== '0')
  const [actions, setActions] = useState(0)
  const [dateReelState, setDateReelState] = useState('default')
  const { canvas, scene } = useOwnedScene(pattern, light, motion,
    buttonProps || dateReel || slideToConfirm ? (light ? '#fbfbfc' : '#08090a') : undefined)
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
  const optical = { benchmarkFixture: true, benchmarkCoarse: params.get('coarse-optics') === '1', scene: params.get('fallback') === '1' || (motion && !basicCard) ? null : scene, material, tint,
    tintAmount: tintAmount !== undefined && Number.isFinite(tintAmount) ? tintAmount : undefined, light: light ? 'light' as const : 'dark' as const }
  const slideOptical = { ...optical, material: 'hybrid' as const, tint: [50, 145, 255] as const, edgeFamily: 'slider' as const, profile: 'slide-thumb-dark' as const, role: 'content' as const }
  const confirmSlide = useCallback(() => new Promise<void>(resolve => { window.setTimeout(resolve, 1400) }), [])
  const size = params.get('size') === 'small' ? 'small' : params.get('size') === 'medium' ? 'medium' : 'large'
  const icon = params.get('icon')
  const disabled = params.get('disabled') === '1'
  const cardToday = new Date()
  return <main ref={setFixtureOwner} data-card-parity-benchmark="" data-parity-route={fixtureRoute} data-parity-accent={accent} data-parity-qualification={slideToConfirm ? 'first-party-interactive-candidate' : dateReel ? params.get('fallback') === '1' ? "fallback-diagnostic-no-optics" : "source-operator-candidate" : basicCard || widgetsCard || buttonProps ? "live-owned-scene-candidate" : motion ? "motion-diagnostic-no-optics" : "static-comparison-candidate"} data-parity-family={dateReel ? 'date-reel' : family} data-parity-component-family={slideToConfirm ? 'slide-to-confirm' : dateReel ? 'date-reel' : undefined} data-parity-theme={light ? 'light' : 'dark'} data-parity-actions={actions} data-parity-state={dateReel ? dateReelState : buttonProps ? (buttonPropsDisabled ? 'disabled' : 'default') : undefined} data-parity-specimen={slideToConfirm ? 'glass-slide-to-confirm-compact' : dateReel ? 'glass-date-reel-basic' : buttonProps ? 'glass-button-props' : basicCard ? 'glass-card-basic' : batteryCard ? 'glass-card-batteries' : widgetsCard ? 'glass-card-widgets' : undefined} data-parity-reference={basicCard || widgetsCard || buttonProps || dateReel || slideToConfirm ? '38ed8b9b2792e80cc6878230f395318a9c1d4d61' : undefined} data-parity-art-source={slideToConfirm || dateReel || buttonProps ? 'pinned-demo-specification' : basicCard || widgetsCard ? 'pinned-mit-demo-source' : 'kinora-diagnostic'} data-parity-scene-source={dateReel || slideToConfirm ? 'owned-solid-reference-page-background' : undefined}>
    <canvas ref={canvas} className="kp-parity-owned-backdrop" aria-hidden="true" />
    <div className="kp-parity-specimen">
      {basicCard && <div className="kp-parity-card-basic-stage">
        <PrismCard padding="none" optical={optical} className="kp-parity-glass-card-weather" data-card-role="weather">
          <div className="kp-parity-weather-top">
            <p className="kp-parity-weather-place">Istanbul<svg aria-hidden="true" focusable="false" width="10" height="10" viewBox="0 0 24 24" fill="none" className="kp-parity-navigation-icon size-2.5 fill-current"><path d="M15.8353 4.29256L8.34527 7.32048C4.79302 8.75652 3.0169 9.47453 3.00021 10.459C2.99809 10.5846 3.01186 10.7098 3.04121 10.8319C3.2714 11.7893 5.16111 12.1042 8.94051 12.7341C9.85191 12.886 10.3076 12.962 10.6276 13.2454C10.6725 13.2852 10.715 13.3277 10.7548 13.3726C11.0382 13.6925 11.1141 14.1482 11.266 15.0597C11.8959 18.8389 12.2109 20.7286 13.1682 20.9588C13.2902 20.9881 13.4156 21.0019 13.5411 20.9998C14.5256 20.9831 15.2435 19.207 16.6795 15.6549L19.7074 8.16477C20.8293 5.38967 21.3902 4.00211 20.6941 3.30595C19.9979 2.60978 18.6104 3.17071 15.8353 4.29256Z" stroke="currentColor" strokeLinejoin="round" strokeWidth="1.5" /></svg></p>
            <p>16°</p>
          </div>
          <div className="kp-parity-weather-bottom">
            <svg aria-hidden="true" focusable="false" width="16" height="16" viewBox="0 0 24 24" fill="none" className="kp-parity-cloud-icon mb-1 size-4 fill-current"><path d="M17.4776 10.0001C17.485 10 17.4925 10 17.5 10C19.9853 10 22 12.0147 22 14.5C22 16.9853 19.9853 19 17.5 19H7C4.23858 19 2 16.7614 2 14C2 11.4003 3.98398 9.26407 6.52042 9.0227M17.4776 10.0001C17.4924 9.83536 17.5 9.66856 17.5 9.5C17.5 6.46243 15.0376 4 12 4C9.12324 4 6.76233 6.20862 6.52042 9.0227M17.4776 10.0001C17.3753 11.1345 16.9286 12.1696 16.2428 13M6.52042 9.0227C6.67826 9.00768 6.83823 9 7 9C8.12582 9 9.16474 9.37209 10.0005 10" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" /></svg>
            <p>Cloudy</p>
            <p>H:19° L:15°</p>
          </div>
        </PrismCard>
        <PrismCard padding="none" optical={optical} className="kp-parity-glass-card-events" data-card-role="events">
          <div className="kp-parity-events-heading">
            <p>{cardToday.toLocaleDateString(undefined, { weekday: 'long' })}</p>
            <p>{cardToday.getDate()}</p>
          </div>
          <ul className="kp-parity-events-list">
            <li style={{ '--event-colour': '#0a84ff' } as CSSProperties}>
              <span aria-hidden="true" /><span><strong>Design review</strong><small>10:00 · Studio</small></span>
            </li>
            <li style={{ '--event-colour': '#ff6b3d' } as CSSProperties}>
              <span aria-hidden="true" /><span><strong>Team standup</strong><small>14:30 · Room 4</small></span>
            </li>
          </ul>
        </PrismCard>
      </div>}
      {batteryCard && <div className="kp-parity-card-battery-stage"><PrismCard padding="none" optical={optical} className="kp-parity-glass-card-batteries" data-card-role="batteries">
        {glassCardBatteryLevels.map(({ name, level }) => <div className="kp-parity-battery-row" key={name}>
          <p><span>{name}</span><span data-battery-level>{level}%</span></p>
          <span className="kp-parity-battery-track" data-battery-track aria-hidden="true">
            <span className="kp-parity-battery-fill" style={{ width: `${level}%`, backgroundColor: glassCardBatteryColour(level) }} />
          </span>
        </div>)}
      </PrismCard></div>}
      {widgetsCard && <div className="kp-parity-card-widgets-stage">
        <PrismCard padding="none" optical={optical} className="kp-parity-widget-card kp-parity-widget-activity" data-card-role="activity">
          <span className="kp-parity-activity-ring" data-activity-ring role="img" aria-label="Activity 420 of 600 kcal"><GlassCardWidgetGlyph name="flame" size={16} className="kp-parity-activity-flame" /></span>
          <div><p className="kp-parity-activity-count">420<span>/600</span></p><p className="kp-parity-activity-label">Move · kcal</p></div>
        </PrismCard>
        <PrismCard padding="none" optical={optical} className="kp-parity-widget-card kp-parity-widget-batteries" data-card-role="batteries">
          {glassCardBatteryLevels.map(({ name, level }) => <div className="kp-parity-battery-row" key={name}>
            <p><GlassCardWidgetGlyph name={name === 'Phone' ? 'smartphone' : name === 'Earbuds' ? 'headphones' : 'smartwatch'} size={14} /><span>{name}</span><span data-battery-level>{level}%</span></p>
            <span className="kp-parity-battery-track" data-battery-track aria-hidden="true"><span className="kp-parity-battery-fill" style={{ width: `${level}%`, backgroundColor: glassCardBatteryColour(level) }} /></span>
          </div>)}
        </PrismCard>
        <PrismCard padding="none" optical={optical} className="kp-parity-widget-card kp-parity-widget-now-playing" data-card-role="now-playing">
          <span aria-hidden="true" className="kp-parity-track-cover" />
          <div className="kp-parity-track-copy">
            <p className="kp-parity-track-eyebrow">Now playing</p><p className="kp-parity-track-title">Slow Liquid</p><p className="kp-parity-track-artist">Glasswork</p>
            <span className="kp-parity-track-progress" aria-hidden="true"><span /></span>
            <p className="kp-parity-track-times"><span>1:12</span><span>-2:04</span></p>
            <span data-track-progress role="img" aria-label="Track progress 38%" className="kp-parity-sr-only" />
          </div>
        </PrismCard>
      </div>}
      {dateReel && <LabDateReelParityFixture optical={{ ...optical, role: 'content' }} onStateChange={value => { setDateReelState(value); setActions(count => count + 1) }} />}
      {slideToConfirm && <section className="kp-parity-slide-to-confirm" aria-label="First-party Slide to Confirm specimen">
        <span id="kp-slide-to-confirm-parity-hint" hidden>Drag to confirm. Press Enter twice to confirm or Escape to cancel.</span>
        <PrismSlideToConfirm hintId="kp-slide-to-confirm-parity-hint" label="Send" confirmLabel="Confirm send" slideLabel="Send" releaseLabel="Release"
          pendingLabel="Sending" successLabel="Sent" optical={slideOptical} onConfirm={confirmSlide} />
      </section>}
      {buttonProps && <section className="kp-parity-button-props" aria-label="Glass Button material specimen">
        <span className="kp-parity-button-props-label">material</span>
        <div className="kp-parity-button-props-actions">
          <PrismButton data-parity-button="clear" size="large" variant="secondary" optical={optical}
            disabled={buttonPropsDisabled} onClick={() => setActions(value => value + 1)}>Clear</PrismButton>
          <PrismButton data-parity-button="save" size="large" variant="accent" optical={optical}
            style={{ backgroundColor: '#155dfc', color: '#fff', borderColor: 'transparent' }}
            disabled={buttonPropsDisabled} onClick={() => setActions(value => value + 1)}>Save</PrismButton>
          <PrismButton data-parity-button="delete" size="large" variant="accent" optical={optical}
            style={{ backgroundColor: '#e11d48', color: '#fff', borderColor: 'transparent' }}
            disabled={buttonPropsDisabled} onClick={() => setActions(value => value + 1)}>Delete</PrismButton>
          <PrismButton data-parity-button="share" size="large" variant="accent" optical={optical}
            style={{ backgroundColor: '#fff', color: '#171717', border: '1px solid rgb(0 0 0 / .15)' }}
            disabled={buttonPropsDisabled} onClick={() => setActions(value => value + 1)}>Share</PrismButton>
        </div>
      </section>}
      {family === 'card' && !basicCard && <PrismCard padding="large" optical={optical} className="kp-parity-card">
        <div className="kp-parity-card-copy"><strong>Playback</strong><span>Current programme</span></div>
      </PrismCard>}
      {family === 'button' && !buttonProps && !dateReel && <PrismButton optical={optical} size={size} disabled={disabled}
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
