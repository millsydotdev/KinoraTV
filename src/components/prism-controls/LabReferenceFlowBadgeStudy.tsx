import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { PrismFlowBadge, type FlowBadgeTone, type PrismFlowBadgeProps } from './PrismFlowBadge'
import type { BadgeSceneLease } from './flowBadgeScene'
import './lab-reference-flow-badge.css'

export type ReferenceBadgeFamily = 'new' | 'card' | 'colors' | 'palette' | 'product' | 'dock' | 'inline' | 'tint'
export type ReferenceBadgeTheme = 'light' | 'dark'
type StudyProps = {
  family?: ReferenceBadgeFamily | 'all'
  theme?: ReferenceBadgeTheme
  /** Supplied by the matched reference operator; never changes production Appearance. */
  backdrop?: string
  monthLabel?: string
  /** Explicit static specimen; actual media reduced-motion is independently handled by the badge. */
  still?: boolean
}
const families: ReferenceBadgeFamily[] = ['new', 'card', 'colors', 'palette', 'product', 'dock', 'inline', 'tint']
const orange600 = 'oklch(.646 .222 41.116)'
const orange500 = 'oklch(.705 .213 47.604)'
const amber400 = 'oklch(.828 .189 84.429)'
const darkGrid = '#343941'
const lightGrid = '#d8dce3'

type PaintedShape = { x: number; y: number; w: number; h: number; radius: number; fill: string; stroke: string;
  clip?: { x: number; y: number; w: number; h: number; radius: number } }
type SceneFrame = { left: number; top: number; width: number; height: number; shapes: PaintedShape[] }
type Publication = { lease: BadgeSceneLease; controller: AbortController; signature: string }
const near = (a: number, b: number) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= .25

/** Reference screenshot grid: 36px cells, centered horizontally, top-aligned vertically. */
export function referenceBadgeGridLines(width: number, height: number) {
  if (!(Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 && width <= 2048 && height <= 2048))
    return { x: [], y: [] }
  const x: number[] = [], y: number[] = []
  for (let p = (width % 36) / 2; p < width; p += 36) x.push(p)
  for (let p = 0; p < height; p += 36) y.push(p)
  return { x, y }
}
function rectIn(element: Element, origin: DOMRect, radius: number) {
  const b = element.getBoundingClientRect()
  return { x: b.left - origin.left, y: b.top - origin.top, w: b.width, h: b.height, radius }
}
function inside(r: { x: number; y: number; w: number; h: number }, w: number, h: number) {
  return [r.x, r.y, r.w, r.h].every(Number.isFinite) && r.w > 0 && r.h > 0 &&
    r.x >= -.25 && r.y >= -.25 && r.x + r.w <= w + .25 && r.y + r.h <= h + .25
}
function sceneFrame(owner: HTMLElement, canvas: HTMLCanvasElement): SceneFrame | null {
  if (!owner.isConnected || canvas.parentElement !== owner || !canvas.isConnected) return null
  const b = canvas.getBoundingClientRect(), ownerBox = owner.getBoundingClientRect()
  if (!(b.width > 0 && b.height > 0 && b.width <= 2048 && b.height <= 2048) ||
    !near(b.width, ownerBox.width) || !near(b.height, ownerBox.height) ||
    !near(b.left, ownerBox.left) || !near(b.top, ownerBox.top)) return null
  const shapes: PaintedShape[] = []
  const nodes = owner.querySelectorAll<HTMLElement>('[data-ref-flow-paint]')
  if (nodes.length > 32) return null
  for (const node of nodes) {
    if (node.closest('[data-kp-flow-badge-scene]') !== owner) return null
    const radius = Number(node.dataset.refFlowRadius ?? 0)
    const shape = rectIn(node, b, radius)
    if (!inside(shape, b.width, b.height) || !Number.isFinite(radius) || radius < 0) return null
    const clipNode = node.closest<HTMLElement>('[data-ref-flow-band-clip]')
    const clip = clipNode && clipNode !== node ? rectIn(clipNode, b, 32) : undefined
    if (clip && !inside(clip, b.width, b.height)) return null
    shapes.push({ ...shape, fill: node.dataset.refFlowPaint ?? '', stroke: node.dataset.refFlowStroke ?? '', clip })
  }
  return { left: b.left, top: b.top, width: b.width, height: b.height, shapes }
}
function validColor(ctx: CanvasRenderingContext2D, value: string) {
  if (!value || !CSS.supports('color', value)) return false
  ctx.fillStyle = '#010203'; ctx.fillStyle = value; const first = ctx.fillStyle
  ctx.fillStyle = '#a0b0c0'; ctx.fillStyle = value
  return ctx.fillStyle === first
}
/** Paint only authored static shapes from actual mounted geometry, never a DOM screenshot. */
function paintReferenceScene(ctx: CanvasRenderingContext2D, frame: SceneFrame, background: string, grid: boolean, theme: ReferenceBadgeTheme) {
  const { width, height, shapes } = frame
  const W = ctx.canvas.width, H = ctx.canvas.height
  if (!W || !H || W * H > 1_200_000 || typeof ctx.roundRect !== 'function' || ctx.isContextLost?.()) return false
  ctx.setTransform(W / width, 0, 0, H / height, 0, 0)
  ctx.clearRect(0, 0, width, height)
  if (!validColor(ctx, background)) return false
  ctx.fillStyle = background; ctx.fillRect(0, 0, width, height)
  if (grid) {
    ctx.fillStyle = theme === 'dark' ? darkGrid : lightGrid
    const lines = referenceBadgeGridLines(width, height)
    for (const x of lines.x) ctx.fillRect(x, 0, 1, height)
    for (const y of lines.y) ctx.fillRect(0, y, width, 1)
  }
  const rounded = (x: number, y: number, w: number, h: number, r: number) => {
    ctx.beginPath(); ctx.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)))
  }
  for (const s of shapes) {
    ctx.save()
    if (s.clip) { rounded(s.clip.x, s.clip.y, s.clip.w, s.clip.h, s.clip.radius); ctx.clip() }
    if (!validColor(ctx, s.fill)) { ctx.restore(); return false }
    ctx.fillStyle = s.fill
    rounded(s.x, s.y, s.w, s.h, s.radius); ctx.fill()
    if (s.stroke) {
      if (!validColor(ctx, s.stroke) || s.w <= 1 || s.h <= 1) { ctx.restore(); return false }
      ctx.strokeStyle = s.stroke; ctx.lineWidth = 1
      rounded(s.x + .5, s.y + .5, s.w - 1, s.h - 1, Math.max(0, s.radius - .5)); ctx.stroke()
    }
    ctx.restore()
  }
  // An actual opaque current source is required. Never publish a blank,
  // transparent, tainted, unavailable or partially painted scene.
  const pixels = ctx.getImageData(0, 0, W, H).data
  return !ctx.isContextLost?.() && pixels.length === W * H * 4 &&
    pixels.every((value, index) => index % 4 !== 3 || value === 255)
}

function ReferenceStage({ family, theme, background, grid = false, sceneKey = '', children }: {
  family: ReferenceBadgeFamily; theme: ReferenceBadgeTheme; background: string; grid?: boolean;
  sceneKey?: string; children: (lease: BadgeSceneLease | undefined) => ReactNode
}) {
  const ownerRef = useRef<HTMLDivElement>(null), canvasRef = useRef<HTMLCanvasElement>(null)
  const publication = useRef<Publication | null>(null), revision = useRef(0)
  const lostCanvas = useRef<HTMLCanvasElement | null>(null)
  const [lease, setLease] = useState<BadgeSceneLease>()
  useLayoutEffect(() => {
    const owner = ownerRef.current, canvas = canvasRef.current
    if (!owner || !canvas || typeof matchMedia !== 'function') return
    let disposed = false
    let scrollTimer: ReturnType<typeof setTimeout> | undefined
    const forced = matchMedia('(forced-colors: active)')
    const abort = (update = true) => {
      const prior = publication.current
      publication.current = null
      prior?.controller.abort() // synchronous, before touching any registered backing/geometry
      if (update) setLease(undefined)
    }
    const currentBounds = (frame: SceneFrame) => ({ left: frame.left, top: frame.top, width: frame.width, height: frame.height })
    const refresh = (force = false) => {
      if (disposed || scrollTimer !== undefined || forced.matches || lostCanvas.current === canvas || !owner.isConnected ||
        !owner.hasAttribute('data-kp-flow-badge-scene') || canvas.parentElement !== owner) { abort(); return }
      const frame = sceneFrame(owner, canvas)
      if (!frame) { abort(); return }
      const ratio = Math.max(1, Math.min(2, window.devicePixelRatio || 1))
      const w = Math.round(frame.width * ratio), h = Math.round(frame.height * ratio)
      if (!w || !h || w * h > 1_200_000) { abort(); return }
      const signature = JSON.stringify([theme, background, grid, sceneKey, frame, w, h])
      if (!force && publication.current?.signature === signature && !publication.current.controller.signal.aborted) return
      abort() // do not reuse a scene revision, including same-object repaint
      try {
        if (canvas.width !== w) canvas.width = w
        if (canvas.height !== h) canvas.height = h
        const context = canvas.getContext('2d', { willReadFrequently: true })
        if (!context || context.canvas !== canvas) return
        if (context.isContextLost?.()) { lostCanvas.current = canvas; return }
        if (!paintReferenceScene(context, frame, background, grid, theme)) return
        const controller = new AbortController(), id = ++revision.current
        const bounds = currentBounds(frame)
        const registered: BadgeSceneLease = {
          owner, source: canvas, revision: id, signal: controller.signal, bounds,
          isCurrent: (candidateOwner, candidateSource, candidateRevision) => {
            const p = publication.current, actual = canvas.getBoundingClientRect()
            return !disposed && p?.lease === registered && candidateOwner === owner && candidateSource === canvas &&
              candidateRevision === id && !controller.signal.aborted && owner.isConnected && canvas.parentElement === owner &&
              owner.hasAttribute('data-kp-flow-badge-scene') && canvas.width === w && canvas.height === h &&
              near(actual.left, bounds.left) && near(actual.top, bounds.top) && near(actual.width, bounds.width) && near(actual.height, bounds.height)
          },
        }
        publication.current = { lease: registered, controller, signature }
        setLease(registered)
      } catch { abort() }
    }
    const onWindowResize = () => refresh()
    // Scroll changes the lease's actual viewport registration; retire during
    // motion and measure a new revision once the scene settles, not 60
    // revisions per second. Canvas pixels themselves are static.
    const scroll = () => {
      abort(); clearTimeout(scrollTimer)
      scrollTimer = setTimeout(() => { scrollTimer = undefined; refresh() }, 90)
    }
    const geometry = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
      if (scrollTimer !== undefined) return
      refresh()
    }) : null
    geometry?.observe(owner)
    const paintTargets = () => Array.from(owner.querySelectorAll<HTMLElement>('[data-ref-flow-paint]'))
    for (const element of paintTargets()) geometry?.observe(element)
    const registrationNodes: HTMLElement[] = [canvas]
    for (let node: HTMLElement | null = owner; node; node = node.parentElement) registrationNodes.push(node)
    const registration = new MutationObserver(records => {
      if (records.some(record => record.type === 'attributes' ||
        Array.from(record.removedNodes).some(node => registrationNodes.some(exact => exact === node)))) refresh(true)
    })
    for (const element of registrationNodes) registration.observe(element, {
      childList: true, attributes: true, attributeFilter: ['class', 'style', 'dir', 'data-theme', 'data-kp-flow-badge-scene'],
    })
    const shapeObserver = new MutationObserver(records => {
      const changed = records.some(record => record.type === 'attributes' || [...record.addedNodes, ...record.removedNodes].some(node =>
        node instanceof Element && (node.matches('[data-ref-flow-paint]') || node.querySelector('[data-ref-flow-paint]'))))
      if (changed) { for (const element of paintTargets()) geometry?.observe(element); refresh(true) }
    })
    shapeObserver.observe(owner, { subtree: true, childList: true, attributes: true,
      attributeFilter: ['data-ref-flow-paint', 'data-ref-flow-radius', 'data-ref-flow-stroke', 'data-ref-flow-band-clip'] })
    const fontsChanged = () => refresh(true)
    document.fonts?.addEventListener('loadingdone', fontsChanged)
    document.fonts?.addEventListener('loadingerror', fontsChanged)
    const preference = () => refresh(true)
    forced.addEventListener('change', preference)
    window.addEventListener('resize', onWindowResize)
    window.addEventListener('scroll', scroll, true)
    const lost = () => { lostCanvas.current = canvas; abort() }
    const restored = () => { if (lostCanvas.current === canvas) lostCanvas.current = null; refresh(true) }
    canvas.addEventListener('contextlost', lost)
    canvas.addEventListener('contextrestored', restored)
    refresh(true)
    return () => {
      disposed = true; abort(false); clearTimeout(scrollTimer)
      geometry?.disconnect(); registration.disconnect(); shapeObserver.disconnect()
      forced.removeEventListener('change', preference)
      document.fonts?.removeEventListener('loadingdone', fontsChanged)
      document.fonts?.removeEventListener('loadingerror', fontsChanged)
      window.removeEventListener('resize', onWindowResize); window.removeEventListener('scroll', scroll, true)
      canvas.removeEventListener('contextlost', lost); canvas.removeEventListener('contextrestored', restored)
    }
  }, [family, theme, background, grid, sceneKey])
  const ready = Boolean(lease && !lease.signal.aborted)
  const style = { '--ref-flow-background': background, '--ref-flow-grid': theme === 'dark' ? darkGrid : lightGrid } as CSSProperties
  return <div className="ref-flow-stage" ref={ownerRef} data-kp-flow-badge-scene=""
    data-reference-family={family} data-reference-flow-theme={theme} data-reference-scene-ready={ready || undefined}
    data-reference-scene-grid={grid || undefined} style={style}>
    <canvas ref={canvasRef} className="ref-flow-scene" aria-hidden="true" />
    <div className="ref-flow-content">{children(ready ? lease : undefined)}</div>
  </div>
}

function painted(fill: string, radius: number, stroke = '') {
  return { 'data-ref-flow-paint': fill, 'data-ref-flow-radius': radius, 'data-ref-flow-stroke': stroke,
    style: { '--ref-flow-fill': fill, '--ref-flow-radius': radius + 'px', '--ref-flow-stroke': stroke || 'transparent' } as CSSProperties }
}
function SpecBadge({ lease, still, ...props }: PrismFlowBadgeProps & { lease?: BadgeSceneLease; still: boolean }) {
  return <PrismFlowBadge {...props} speed={still ? 0 : props.speed} sceneLease={lease} />
}
const palette: { label: string; tone: FlowBadgeTone; token: string }[] = [
  { label: 'Open', tone: 'emerald', token: 'bg-emerald-600' }, { label: 'Sale', tone: 'rose', token: 'bg-rose-600' },
  { label: 'Soon', tone: 'amber', token: 'bg-amber-400' }, { label: 'Beta', tone: 'sky', token: 'bg-sky-500' },
  { label: 'Pro', tone: 'violet', token: 'bg-violet-600' }, { label: 'New', tone: 'neutral', token: 'bg-neutral-900' },
]
const tiles = [
  { name: 'Notes', color: '#ffd60a', label: 'Beta', paint: '#171717', ink: '#fff', separator: '#ffd60a' },
  { name: 'Radio', color: '#ff375f', label: 'Live', paint: '#fff', ink: '#171717', separator: '#ff375f' },
  { name: 'Studio', color: '#0a84ff', label: 'Pro', paint: amber400, ink: '#171717', separator: '#fff' },
]
const plans = [
  { name: 'Starter', price: '$0', note: 'One project, community support' },
  { name: 'Team', price: '$24', note: 'Unlimited projects, shared library' },
  { name: 'Scale', price: '$96', note: 'Audit log, SSO and priority support' },
]
// Own simple line icons; no reference UI runtime or copied icon source.
function DockIcon({ name }: { name: string }) {
  return <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {name === 'Home' ? <><path d="M3 10.5 12 3l9 7.5V21h-6v-7H9v7H3z" /></>
      : name === 'Search' ? <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 5 5" /></>
      : name === 'Library' ? <><path d="M4 4h4v16H4zM10 4h4v16h-4zM16 5l4-1 3 15-4 1z" /></>
      : <><path d="M4 8h16l1 13H3z" /><path d="M8 9V6a4 4 0 0 1 8 0v3" /></>}
  </svg>
}
function Family({ family, theme, background, monthLabel, still }: { family: ReferenceBadgeFamily; theme: ReferenceBadgeTheme; background: string; monthLabel: string; still: boolean }) {
  const [selected, setSelected] = useState('Home')
  const surface = theme === 'dark' ? '#262626' : '#fff'
  const accentInk = theme === 'dark' ? '#171717' : '#fff'
  const accentFill = theme === 'dark' ? '#fff' : '#171717'
  const spec = (lease: BadgeSceneLease | undefined, props: PrismFlowBadgeProps) => <SpecBadge {...props} lease={lease} still={still} />
  return <ReferenceStage family={family} theme={theme} background={background} grid={family === 'new'} sceneKey={family === 'dock' ? selected : ''}>
    {lease => {
      switch (family) {
        case 'new': return <div className="ref-flow-new-parent" data-reference-hover="new">
          {spec(lease, { label: 'New', paint: orange600, ink: '#fff', separator: '#fff' })}
        </div>
        case 'card': return <article className="ref-flow-card ref-flow-position" {...painted('transparent', 28, theme === 'dark' ? '#ffffff33' : '#0a0a0a26')} data-reference-hover="card">
          <p className="ref-flow-month">{monthLabel}</p><p className="ref-flow-card-copy">Sliders, switches and checkboxes, now in liquid glass.</p>
          {spec(lease, { label: 'New', className: 'ref-flow-corner', paint: orange600, ink: '#fff' })}
        </article>
        case 'colors': return <div className="ref-flow-tiles">{tiles.map(tile => <div className="ref-flow-tile-wrap" key={tile.name}>
          <div className="ref-flow-tile ref-flow-position" {...painted(tile.color, 30)} data-reference-hover={tile.name}>
            {spec(lease, { label: tile.label, className: 'ref-flow-tile-corner', paint: tile.paint, ink: tile.ink, separator: tile.separator })}
          </div><span>{tile.name}</span>
        </div>)}</div>
        case 'palette': return <div className="ref-flow-palette">{palette.map(item => <div className="ref-flow-palette-cell ref-flow-position" key={item.tone}
          {...painted(surface, 24)} data-reference-hover={item.tone}>
          {spec(lease, { label: item.label, tone: item.tone })}
          <code>{item.token}</code>
        </div>)}</div>
        case 'product': return <article className="ref-flow-product ref-flow-position" data-reference-hover="product">
          <div className="ref-flow-record-cover" {...painted('#ffd60a', 28)}>
            <span className="ref-flow-record" {...painted('#171717', 999)} aria-hidden="true">
              <span className="ref-flow-record-inner" {...painted('#ff375f', 999)}><span className="ref-flow-record-core" {...painted('#ffd60a', 999)} /></span>
            </span>
          </div>
          <div className="ref-flow-product-meta"><span>Night Drive LP</span><span><s>$26</s> $18</span></div>
          {spec(lease, { label: 'Sale', tone: 'rose', separator: '#ffd60a', className: 'ref-flow-corner' })}
        </article>
        case 'dock': return <nav aria-label="Reference dock" className="ref-flow-dock" {...painted(surface, 999)}>
          {['Home', 'Search', 'Library', 'Store'].map(name => <button key={name} type="button"
            aria-label={name} aria-pressed={selected === name} onClick={() => setSelected(name)}
            className="ref-flow-dock-button ref-flow-position" data-reference-hover={name}
            {...painted(selected === name ? accentFill : 'transparent', 999)}>
            <span style={{ color: selected === name ? accentInk : theme === 'dark' ? '#a3a3a3' : '#737373' }}><DockIcon name={name} /></span>
            {name === 'Store' && spec(lease, { label: 'New', paint: orange500, ink: '#fff', separator: '#fff7ed', className: 'ref-flow-dock-badge' })}
          </button>)}
        </nav>
        case 'inline': return <ul className="ref-flow-plans">{plans.map(plan => <li className="ref-flow-plan ref-flow-position" key={plan.name}
          {...painted(surface, 16)} data-reference-hover={plan.name}>
          <div className="ref-flow-plan-copy"><div className="ref-flow-plan-heading"><span>{plan.name}</span>
            {plan.name === 'Team' && spec(lease, { label: 'Popular', width: 72, tone: 'violet', separator: '#c4b5fd' })}
          </div><p>{plan.note}</p></div><span className="ref-flow-plan-price">{plan.price}</span>
        </li>)}</ul>
        case 'tint': return <article className="ref-flow-band-cover ref-flow-position" data-reference-hover="tint">
          <div className="ref-flow-bands" data-ref-flow-band-clip="" aria-hidden="true">
            {['#0a84ff', '#ff375f', '#ffd60a', '#30d158'].map(color => <span key={color} {...painted(color, 0)} />)}
          </div>
          <p className="ref-flow-band-title">Colour Fields</p><p className="ref-flow-band-copy">Tonight, 21:00 · Hall B</p>
          {spec(lease, { label: 'Sold out', width: 96, tint: .35, speed: .25, paint: '#000', ink: '#fff', separator: '#ffd60a', className: 'ref-flow-band-badge' })}
        </article>
      }
    }}
  </ReferenceStage>
}

/** Independent normalized QA adapter. Mount with the real full optical Appearance gate. */
export function LabReferenceFlowBadgeStudy({ family = 'new', theme = 'dark', backdrop,
  monthLabel = 'Aralık', still = false }: StudyProps) {
  const background = backdrop ?? (theme === 'dark' ? '#25282e' : '#f4f4f5')
  return <section className="ref-flow-study" data-reference-flow-study="" aria-label="Promotional badge reference study">
    {(family === 'all' ? families : [family]).map(item =>
      <Family key={item} family={item} theme={theme} background={background} monthLabel={monthLabel} still={still} />)}
  </section>
}
