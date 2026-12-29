import { exposeDisc, observeDisc } from './carouselDisc'
import {localOpticalAllClear, presentLocalOpticalFrame} from './localOpticalFramebuffer'
import {MAX_OPTICAL_PIXELS} from './prismOpticalSurfaceMath'
import { useLayoutEffect, useRef } from 'react'
import {
  actionResponseBox, actionPaintBox, advanceCapPressure, buttonPaintBox, illuminateButton, opticalRasterSize, opticalSamplePlan, renderOpticalPixels, resolveOpticalSettings,
  type OpticalBounds, type OpticalSettings, type OpticalWorkspace,
} from './prismOpticalSurfaceMath'

export type PrismOwnedFrameSample = {
  /** Physical source-pixel coordinates, not viewport CSS coordinates. */
  sourceRect: OpticalBounds
  rasterWidth:number
  rasterHeight:number
}
export type PrismOwnedOpticalFrame = {
  /** Fast exact-owner/geometry guard only; never adequate for ready alone. */
  isCurrent:()=>boolean
  /** Read from the owner's private, verified immutable publication. The
   * renderer must NOT draw the mutable displayed source for this contract. */
  readSample:(request:PrismOwnedFrameSample)=>ImageData|null
}
export type PrismOpticalScene = {
  /** Explicit origin-readable and fully composited owner scene. No DOM capture. */
  source: CanvasImageSource
  /** Viewport CSS coordinates for the complete source. */
  bounds: OpticalBounds
  revision: string | number
  getBounds?: () => OpticalBounds
  /** Exact publication lease: abort synchronously when retired, replaced or no longer registered.
   * isCurrent must refer to this exact source/revision, not generic owner existence. */
  signal: AbortSignal
  isCurrent: () => boolean
  /** Optional exact frame contract. Full isCurrent remains mandatory once
   * immediately before publication; fast checks only during synchronous
   * private-frame sampling/presentation. Ordinary scenes are unchanged. */
  ownedFrame?:PrismOwnedOpticalFrame
}
export type PrismOpticalSurfaceProps = OpticalSettings & {
  scene?: PrismOpticalScene | null
  /** Uniform local CSS corner radius; scaled to the verified viewport geometry. */
  radius: number
  className?: string
  onReadyChange?: (ready: boolean) => void
}

function sourceSize(source: CanvasImageSource) {
  if (typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement) {
    return source.complete ? { width: source.naturalWidth, height: source.naturalHeight } : null
  }
  if (typeof HTMLVideoElement !== 'undefined' && source instanceof HTMLVideoElement) {
    return source.readyState >= 2 ? { width: source.videoWidth, height: source.videoHeight } : null
  }
  if ('displayWidth' in source && 'displayHeight' in source) {
    return { width: source.displayWidth, height: source.displayHeight }
  }
  if ('width' in source && 'height' in source && typeof source.width === 'number' && typeof source.height === 'number') {
    return { width: source.width, height: source.height }
  }
  return null
}

const sameRect = (a: OpticalBounds, b: OpticalBounds) =>
  a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height

function uniformScale(element: Element, ignoreOwnVisibility = false): number | null {
  let scale = 1
  for (let node: Element | null = element; node; node = node.parentElement) {
    const css = getComputedStyle(node)
    if (css.display === 'none' || (!(ignoreOwnVisibility && node === element) && (css.visibility === 'hidden' || css.visibility === 'collapse')) ||
        css.contentVisibility === 'hidden' || (css.opacity !== '' && Number(css.opacity) === 0)) return null
    if ((css.clipPath && css.clipPath !== 'none') || (css.maskImage && css.maskImage !== 'none') ||
        (css.perspective && css.perspective !== 'none') ||
        (css.rotate && css.rotate !== 'none' && css.rotate !== '0deg') ||
        (css.scale && css.scale !== 'none' && css.scale !== '1') ||
        (css.zoom && css.zoom !== '1' && css.zoom !== 'normal')) return null
    if (css.transform && css.transform !== 'none') {
      if (typeof DOMMatrixReadOnly === 'undefined') return null
      try {
        const m = new DOMMatrixReadOnly(css.transform)
        if (!m.is2D || m.b !== 0 || m.c !== 0 || m.a <= 0 || m.a !== m.d) return null
        scale *= m.a
      } catch { return null }
    }
  }
  return Number.isFinite(scale) && scale > 0 ? scale : null
}

function clippingAncestorsContain(canvas: HTMLCanvasElement, rect: DOMRect) {
  for (let node = canvas.parentElement; node; node = node.parentElement) {
    const css = getComputedStyle(node)
    const clipsX = !!css.overflowX && css.overflowX !== 'visible'
    const clipsY = !!css.overflowY && css.overflowY !== 'visible'
    if (!clipsX && !clipsY) continue
    const scale = uniformScale(node)
    if (scale == null) return false
    const outer = node.getBoundingClientRect()
    const left = outer.left + node.clientLeft * scale, top = outer.top + node.clientTop * scale
    if ((clipsX && (rect.left < left || rect.right > left + node.clientWidth * scale)) ||
        (clipsY && (rect.top < top || rect.bottom > top + node.clientHeight * scale))) return false
  }
  return true
}

function viewportContains(rect: DOMRect) {
  const vv = window.visualViewport
  const left = vv?.offsetLeft ?? 0, top = vv?.offsetTop ?? 0
  const width = vv?.width ?? window.innerWidth, height = vv?.height ?? window.innerHeight
  return rect.width >= 1 && rect.height >= 1 && rect.left >= left && rect.top >= top &&
    rect.right <= left + width && rect.bottom <= top + height
}

/** Source DOM geometry must be current and directly represent its source pixels. */
function sourceRegistered(source: CanvasImageSource, bounds: OpticalBounds, target: HTMLCanvasElement) {
  if (source === target) return false
  if (typeof Element !== 'undefined' && source instanceof Element) {
    if (!source.isConnected || !sameRect(source.getBoundingClientRect(), bounds) || uniformScale(source) == null) return false
    const css = getComputedStyle(source)
    if ((css.objectFit && css.objectFit !== 'fill') || (css.filter && css.filter !== 'none') ||
      (css.opacity && Number(css.opacity) !== 1) ||
      [css.borderTopWidth, css.borderRightWidth, css.borderBottomWidth, css.borderLeftWidth,
        css.paddingTop, css.paddingRight, css.paddingBottom, css.paddingLeft].some(v => Number.parseFloat(v) > 0)) return false
    for (let node = source.parentElement; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      if ((style.filter && style.filter !== 'none') || (style.opacity && Number(style.opacity) !== 1)) return false
    }
  }
  return true
}

function leaseCurrent(scene: PrismOpticalScene, duringOwnedFrame = false) {
  try { return !scene.signal.aborted && (duringOwnedFrame && scene.ownedFrame ? scene.ownedFrame.isCurrent() : scene.isCurrent()) === true } catch { return false }
}

function samePublication(a: PrismOpticalSurfaceProps | undefined, b: PrismOpticalSurfaceProps) {
  if (!a) return false
  const x = a.scene, y = b.scene
  const sameScene = !x && !y || !!x && !!y && x.source === y.source && x.signal === y.signal &&
    x.revision === y.revision && sameRect(x.bounds, y.bounds)
  return sameScene && a.radius === b.radius && a.joinedEdges === b.joinedEdges && a.material === b.material && a.edgeFamily === b.edgeFamily && a.strength === b.strength &&
    a.frost === b.frost && a.tintAmount === b.tintAmount && a.light === b.light && a.profile === b.profile &&
    a.tint?.[0] === b.tint?.[0] && a.tint?.[1] === b.tint?.[1] && a.tint?.[2] === b.tint?.[2]
}

const contextOkay = (ctx: CanvasRenderingContext2D) =>
  typeof ctx.isContextLost !== 'function' || !ctx.isContextLost()

/** Require actual changed framebuffer values, not successful method return alone. */
function verifyFrame(ctx: CanvasRenderingContext2D, frame: ImageData, translucentDialog=false) {
  if (translucentDialog) {
    // A translucent face has no opaque center witnesses. Check every
    // cleared byte and the complete premultiplied framebuffer instead.
    const {width:w,height:h}=frame
    const cy=Math.floor(h/2)
    ctx.clearRect(0,0,w,h)
    if(!localOpticalAllClear(ctx.getImageData(0,0,w,h).data,w*h*4))return false
    return presentLocalOpticalFrame(ctx,frame,4*(cy*w+Math.floor(w/4)),Math.floor(w/2),cy,MAX_OPTICAL_PIXELS)
  }
  const points = [
    [Math.floor(frame.width / 2), Math.floor(frame.height / 2)],
    [Math.floor(frame.width / 4), Math.floor(frame.height / 2)],
    [Math.floor(frame.width * .75), Math.floor(frame.height / 2)],
  ].filter(([x, y]) => frame.data[(y! * frame.width + x!) * 4 + 3] === 255)
  if (!points.length || !contextOkay(ctx)) return false
  ctx.clearRect(0, 0, frame.width, frame.height)
  for (const [x, y] of points) if (ctx.getImageData(x!, y!, 1, 1).data[3] !== 0) return false
  ctx.putImageData(frame, 0, 0)
  if (!contextOkay(ctx)) return false
  for (const [x, y] of points) {
    const data = ctx.getImageData(x!, y!, 1, 1).data
    const start = (y! * frame.width + x!) * 4
    for (let c = 0; c < 4; c++) if (data[c] !== frame.data[start + c]) return false
  }
  return contextOkay(ctx)
}

/**
 * First-party material renderer. The positioned host paints its honest CSS fallback
 * beneath the canvas and its content/focus layers above it. Every publication is
 * admitted by explicit owner lease; no ambient DOM is sampled.
 */
export function PrismOpticalSurface(props: PrismOpticalSurfaceProps) {
  const ref = useRef<HTMLCanvasElement>(null)
  const diagnosticEdgeFamily = import.meta.env.DEV ? resolveOpticalSettings(props).edgeFamily : undefined
  const latest = useRef<PrismOpticalSurfaceProps | undefined>(undefined)
  const update = useRef<(() => void) | undefined>(undefined)
  const currentReady = useRef(false)

  useLayoutEffect(() => {
    const previous = latest.current
    latest.current = props
    if ((props.profile==='carousel-disc-dark' && previous?.scene !== props.scene) ||
        previous?.scene?.ownedFrame !== props.scene?.ownedFrame || !samePublication(previous, props) ||
        (props.scene && !leaseCurrent(props.scene))) update.current?.()
  })

  useLayoutEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    let live = true, pending = 0, contextLost = false
    let intersection: IntersectionObserverEntry | undefined
    let observer: IntersectionObserver | null = null
    let intersectionEpoch = 0
    let registered: PrismOpticalScene | null | undefined
    let retiredSignal: AbortSignal | undefined
    let lastPaint: DOMRect | undefined
    let finalFrame: ImageData | undefined
    let unbindSource = () => {}
    const workspace: OpticalWorkspace = {}
    const scratch = document.createElement('canvas')
    const media = typeof matchMedia === 'function' ? [
      matchMedia('(forced-colors: active)'), matchMedia('(prefers-contrast: more)'),
      matchMedia('(prefers-reduced-transparency: reduce)'), matchMedia('(prefers-reduced-motion: reduce)'),
    ] : []
    const ready = (value: boolean) => {
      if (currentReady.current === value) return
      currentReady.current = value
      latest.current?.onReadyChange?.(value)
    }
    // DEV-only enum: lets the exact Lab operator identify the real rejected
    // boundary without exposing scene pixels or inventing readiness.
    const diagnostic = (reason: string) => {
      if (import.meta.env.DEV && canvas.dataset.opticalDiagnostic !== reason) canvas.dataset.opticalDiagnostic = reason
    }
    let disc:ReturnType<typeof observeDisc>
    const hide = () => {
      disc?.reset()
      canvas.style.visibility = 'hidden'
      canvas.removeAttribute('data-optical-ready')
      canvas.removeAttribute('data-optical-neighbourhood')
      lastPaint = undefined
      ready(false)
    }
    const cancel = () => {
      stopMotion()
      if (pending) cancelAnimationFrame(pending)
      pending = 0
      hide()
    }
    const eligibilityFailure = (rect: DOMRect): string | null => {
      if (contextLost || !canvas.isConnected) return 'context-or-owner-unavailable'
      if (document.visibilityState === 'hidden' || media.some(query => query.matches)) return 'visibility-or-accessibility'
      if (!viewportContains(rect)) return 'viewport-coverage'
      if (!intersection) return observer ? 'intersection-pending' : 'intersection-unavailable'
      if (!sameRect(intersection.boundingClientRect, rect)) return 'intersection-stale'
      if (!intersection.isIntersecting || !sameRect(intersection.intersectionRect, rect)) return 'intersection-clipped'
      // Canvas itself is hidden while preparing. Check ancestors, then its actual visible state after the write.
      if (!canvas.parentElement || uniformScale(canvas, true) === null) return 'nonuniform-or-hidden-geometry'
      if (!clippingAncestorsContain(canvas, rect)) return 'ancestor-clipping'
      return null
    }
    const eligible = (rect: DOMRect) => eligibilityFailure(rect) === null

    /** A threshold-1 IntersectionObserver can retain its old full rectangle
     * when a fully visible intrinsic-size button changes size or position.
     * A fresh observation occurrence is mandatory; never infer visibility
     * from the current DOMRect or accept a partially clipped intersection. */
    const refreshIntersection = (stale = false) => {
      observer?.disconnect()
      observer = null
      intersection = undefined
      const epoch = ++intersectionEpoch
      if (typeof IntersectionObserver === 'undefined') { diagnostic('intersection-unavailable'); return }
      diagnostic(stale ? 'intersection-stale-reobserve' : 'intersection-pending')
      observer = new IntersectionObserver(entries => {
        if (!live || epoch !== intersectionEpoch) return
        // A delivery may include several observations of this same target.
        // The latest timestamp is authoritative (last occurrence on a tie);
        // an earlier full rectangle must never overrule a later clipped one.
        let entry: IntersectionObserverEntry | undefined
        for (const item of entries) {
          if (item.target !== canvas) continue
          if (!Number.isFinite(item.time)) {
            intersection = undefined; cancel(); diagnostic('intersection-invalid-time'); return
          }
          if (!entry || item.time >= entry.time) entry = item
        }
        if (entry) { intersection = entry; schedule() }
      }, { threshold: [0, 1] })
      observer.observe(canvas)
    }

    // Listen without capturing the pointer or dispatching synthetic actions.
    // A gesture only owns light on this native button, never a replacement.
    const button=canvas.closest<HTMLButtonElement>('button.kp-scene-button.ds-btn-secondary,button.kp-action-button')
    let heldPointer:number|null=null, heldKey='', lastTick=0, hovering=false
    const tintedAction=()=>latest.current?.profile==='action-tint-dark'&&button?.classList.contains('kp-action-button')===true
    let contact={level:0,velocity:0}, pressure={level:0,velocity:0}, lightX=.5, lightY=.5
    const activeCap=()=>!!button&&button.isConnected&&button.contains(canvas)&&!button.matches(':disabled')&&
      (latest.current?.profile==='neutral-button-dark'||tintedAction())&&!media.some(q=>q.matches)
    let response: {phase:'pending'|'success'; start:number; initial:number; target:number}|undefined
    let responseMoving=false
    const stopMotion=()=>{
      response=undefined
      workspace.actionBase=undefined
      responseMoving=false
      lastTick=0
      hovering=false
      heldKey=''
      heldPointer=null
      pressure={level:0,velocity:0}
      contact={level:0,velocity:0}
    }
    // A scene revision withdraws the stale frame, not the user's gesture.
    // Both invalidation and animation use this one cancelable frame slot.
    const requestPaint=()=>{
      if(!live||pending||contextLost||!latest.current?.scene)return
      const id=requestAnimationFrame(now=>{
        if(id!==pending||!live)return
        pending=0
        if(!activeCap())stopMotion()
        if(button?.hasAttribute('data-action-feedback')){heldPointer=null;heldKey=''}
        const held=heldPointer!==null||!!heldKey||hovering
        const pressing=tintedAction()&&(heldPointer!==null||!!heldKey)
        if(held||pressure.level||pressure.velocity||contact.level||contact.velocity){
          contact=advanceCapPressure(contact.level,contact.velocity,pressing,now-lastTick)
          pressure=advanceCapPressure(pressure.level,pressure.velocity,held,now-lastTick)
          lastTick=now
        }
        lastPaint=undefined
        draw(now)
        // A reentrant publication owns its own fresh frame. Never cancel it
        // or expose an invalidated framebuffer after the current attempt.
        if(!lastPaint||!canvas.hasAttribute('data-optical-ready')){
          if(!pending)stopMotion()
          hide()
          return
        }
        if(responseMoving||pressure.level!==Number(held)||pressure.velocity!==0||
            contact.level!==Number(pressing)||contact.velocity!==0)requestPaint()
        else lastTick=0
      })
      pending=id
    }
    const animate=()=>{
      if(!lastTick)lastTick=performance.now()
      requestPaint()
    }
    const locate=(event:PointerEvent)=>{
      if(!button||event.pointerId!==heldPointer)return
      const rect=button.getBoundingClientRect()
      if(rect.width<=0||rect.height<=0)return
      lightX=Math.min(1,Math.max(0,(event.clientX-rect.left)/rect.width))
      lightY=Math.min(1,Math.max(0,(event.clientY-rect.top)/rect.height))
      animate()
    }
    // The painted plane swells independently of the native hit area.
    const enter=(event:PointerEvent)=>{
      if(button?.getAttribute('aria-disabled')==='true')return
      if(event.pointerType==='mouse'&&tintedAction()&&activeCap()&&currentReady.current){hovering=true;animate()}
    }
    const leave=()=>{if(hovering){hovering=false;animate()}}
    const press=(event:PointerEvent)=>{
      if(button?.getAttribute('aria-disabled')==='true'||!activeCap()||!currentReady.current||event.button!==0||!event.isPrimary||heldPointer!==null)return
      heldPointer=event.pointerId;locate(event)
    }
    const release=(event:PointerEvent)=>{
      if(event.pointerId===heldPointer){heldPointer=null;animate()}
    }
    const keyDown=(event:KeyboardEvent)=>{
      if(button?.getAttribute('aria-disabled')!=='true'&&!event.repeat&&(event.key===' '||event.key==='Enter')&&activeCap()&&currentReady.current){
        heldKey=event.key;lightX=lightY=.5;animate()
      }
    }
    const keyUp=(event:KeyboardEvent)=>{if(event.key===heldKey){heldKey='';animate()}}
    const interrupt=()=>{leave();if(heldKey||heldPointer!==null){heldKey='';heldPointer=null;animate()}}
    const draw = (frameTime:number) => {
      const current = latest.current, scene = current?.scene
      if (!live || !scene || !current || retiredSignal === scene.signal || !leaseCurrent(scene, true) || !Number.isFinite(current.radius) || current.radius < 0) { diagnostic('publication-unavailable'); return }
      const rect = canvas.getBoundingClientRect()
      const failure = eligibilityFailure(rect)
      if (failure) { diagnostic(failure); if (failure === 'intersection-stale') refreshIntersection(true); return }
      try {
        const registeredBounds = scene.getBounds?.() ?? scene.bounds
        const bounds = { left: registeredBounds.left, top: registeredBounds.top, width: registeredBounds.width, height: registeredBounds.height }
        const source = scene.source
        if (!sourceRegistered(source, bounds, canvas)) { diagnostic('source-registration'); return }
        const scale = uniformScale(canvas, true)
        if (scale == null) { diagnostic('nonuniform-or-hidden-geometry'); return }
        const canvasCSS = getComputedStyle(canvas)
        const localWidth = Number.parseFloat(canvasCSS.width), localHeight = Number.parseFloat(canvasCSS.height)
        // Compare actual viewport dimensions with the uniform transform; reject nonuniform canvas sizing.
        if (!Number.isFinite(localWidth) || !Number.isFinite(localHeight) ||
            Math.abs(localWidth * scale - rect.width) > .25 || Math.abs(localHeight * scale - rect.height) > .25) { diagnostic('local-size-mismatch'); return }
        const aperture = current.profile==='carousel-disc-dark' ? disc?.sample(frameTime) : undefined
        const padded=current.profile==='carousel-disc-dark'||current.profile==='neutral-button-dark'||current.profile==='action-tint-dark'
        const amount=activeCap()?pressure.level*(hovering&&!heldKey&&heldPointer===null?.88:1):0
        const joined=tintedAction()&&button?.classList.contains('kp-action-joined')
        const margin=(current.profile==='action-tint-dark'?14:8)*scale
        const press=activeCap()?contact.level:0
        const hover=activeCap()?pressure.level:0
        const glyph=joined?button?.querySelector<HTMLElement>('.kp-action-glyph'):null
        const face=joined?button?.querySelector<HTMLElement>('.kp-action-face'):null
        const glyphRect=glyph?.getBoundingClientRect(),faceRect=face?.getBoundingClientRect()
        const feedback=joined && button?.dataset.actionFeedback
        const label=feedback && button?.querySelector<HTMLElement>('.kp-action-response')
        let result:ReturnType<typeof actionResponseBox>=null
        responseMoving=!!aperture?.moving
        if(feedback==='pending'||feedback==='success'){
          if(!label){diagnostic('missing-response');return}
          const target=label.getBoundingClientRect().width
          const now=performance.now()
          if(response?.phase!==feedback)response={phase:feedback,start:now,initial:response?.target??rect.width-2*margin,target}
          response.target=target
          result=actionResponseBox(rect,margin,target,feedback,now-response.start,hover,response.initial)
          if(!result){diagnostic('response-layout');return}
          responseMoving=result.active
        }else response=undefined
        const diameter=(rect.height-2*margin)*(1+(aperture?.growth??0))
        const lens=current.profile==='carousel-disc-dark' ? {
          width:diameter,height:diameter,left:rect.left+(rect.width-diameter)/2,top:rect.top+(rect.height-diameter)/2
        } : null
        const paint=lens??result?.bounds??(joined?actionPaintBox(rect,margin,hover,press):
          padded?buttonPaintBox(rect,margin,amount,tintedAction()):rect)
        if(!paint){diagnostic('button-paint-bounds');return}
        const radius = Math.min(current.radius*scale*(padded?paint.height/(rect.height-2*margin):1),paint.width/2,paint.height/2)
        const dpr=window.devicePixelRatio||1
        const backing=opticalRasterSize(rect.width,rect.height,dpr)
        const size=padded?opticalRasterSize(paint.width,paint.height,dpr):backing
        if (!size||!backing||size.width>backing.width||size.height>backing.height) { diagnostic('raster-size'); return }
        const settings = resolveOpticalSettings(current)
        const plan = opticalSamplePlan(bounds, paint, size, settings), dims = sourceSize(source)
        if (!plan || !dims || dims.width < 1 || dims.height < 1 ||
            !Number.isFinite(dims.width) || !Number.isFinite(dims.height)) { diagnostic('sample-plan-or-source-dimensions'); return }
        const sourceRect={left:(plan.left-bounds.left)/bounds.width*dims.width,top:(plan.top-bounds.top)/bounds.height*dims.height,
          width:plan.width/bounds.width*dims.width,height:plan.height/bounds.height*dims.height}
        let sample:ImageData|null
        if(scene.ownedFrame){
          sample=scene.ownedFrame.readSample({sourceRect,rasterWidth:plan.rasterWidth,rasterHeight:plan.rasterHeight})
          if(!sample){diagnostic('owned-frame-sample');return}
        }else{
          if (scratch.width !== plan.rasterWidth) scratch.width = plan.rasterWidth
          if (scratch.height !== plan.rasterHeight) scratch.height = plan.rasterHeight
          const sampleContext = scratch.getContext('2d', { willReadFrequently: true })
          if (!sampleContext || !contextOkay(sampleContext)) { diagnostic('sample-context'); return }
          sampleContext.clearRect(0, 0, scratch.width, scratch.height)
          sampleContext.drawImage(source,sourceRect.left,sourceRect.top,sourceRect.width,sourceRect.height,0,0,plan.rasterWidth,plan.rasterHeight)
          sample=sampleContext.getImageData(0,0,plan.rasterWidth,plan.rasterHeight)
          if (!contextOkay(sampleContext)) { diagnostic('sample-context'); return }
        }
        const cap=glyphRect?.width??0
        const gap=result?0:rect.width-2*margin-cap-(faceRect?.width??0)
        const contentCurrent=()=>!joined||!!(button&&glyph&&face&&glyphRect&&faceRect&&
          button.contains(glyph)&&button.contains(face)&&faceRect.width>0&&glyphRect.height>0&&faceRect.height>0&&
          button.dataset.actionFeedback===feedback&&(!label||button.contains(label))&&
          sameRect(glyphRect,glyph.getBoundingClientRect())&&sameRect(faceRect,face.getBoundingClientRect()))
        if(joined && (!glyph||!face||cap<=0||gap<-.25||cap+gap>=paint.width||settings.profile!=='action-tint-dark')){
          diagnostic('action-layout');return
        }
        const shape=joined?{cap,gap:Math.max(0,gap),hover,press:result?0:press,merged:!!result,radiance:result?.glow,rtl:canvasCSS.direction==='rtl',x:lightX,y:lightY}:undefined
        const pixels = renderOpticalPixels(sample, plan, paint, size, radius, settings, workspace, shape)
        const stillCurrent = () => live && latest.current?.scene === scene && retiredSignal !== scene.signal && leaseCurrent(scene, true) &&
          eligible(rect) && sameRect(rect, canvas.getBoundingClientRect()) &&
          sameRect(bounds, scene.getBounds?.() ?? scene.bounds) && sourceRegistered(source, bounds, canvas) && contentCurrent()
        if (!pixels) { diagnostic('sample-pixels'); return }
        if (!stillCurrent()) { diagnostic('registration-retired-before-write'); return }
        // Physical context loss must survive revision changes. Never resize a lost backing store to mask that state.
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) { diagnostic('target-context'); return }
        if (!contextOkay(ctx)) { contextLost = true; diagnostic('target-context-lost'); return }
        if (canvas.width !== backing.width) canvas.width = backing.width
        if (canvas.height !== backing.height) canvas.height = backing.height
        if (!contextOkay(ctx)) { contextLost = true; diagnostic('target-context-lost'); return }
        if (!finalFrame || finalFrame.width !== backing.width || finalFrame.height !== backing.height) {
          finalFrame = ctx.createImageData(backing.width, backing.height)
        }
        if(padded){
          if(aperture)exposeDisc(pixels,size.width,size.height,aperture)
          else if(!joined)illuminateButton(pixels,size.width,size.height,amount*(tintedAction()?.10:1),lightX,lightY)
          finalFrame.data.fill(0)
          const x=joined ? Math.round((paint.left-rect.left)*backing.xScale) : Math.floor((backing.width-size.width)/2)
          const y=Math.floor((backing.height-size.height)/2)
          if(x<0||x+size.width>backing.width){diagnostic('cap-overflow');return}
          for(let row=0;row<size.height;row++)finalFrame.data.set(
            pixels.subarray(row*size.width*4,(row+1)*size.width*4),((row+y)*backing.width+x)*4)
        }else finalFrame.data.set(pixels)
        if (!verifyFrame(ctx, finalFrame,current.profile==='smoke-dialog-dark')) {
          if (!contextOkay(ctx)) contextLost = true
          diagnostic('framebuffer-verification'); return
        }
        if (!stillCurrent()) { diagnostic('registration-retired-after-write'); return }
        canvas.style.visibility = 'visible'
        const css = getComputedStyle(canvas)
        if (!stillCurrent() || css.display === 'none' || css.visibility !== 'visible' ||
            (css.opacity !== '' && Number(css.opacity) === 0)) { hide(); diagnostic('post-write-visibility'); return }
        // All supplied owner/geometry callbacks and actual visibility checks
        // are complete. The single full displayed-frame witness is the LAST
        // reentrant check before readiness; never call getBounds, fast
        // admission, CSS measurement or another supplied callback after it.
        const signal=scene.signal
        if(scene.ownedFrame&&!leaseCurrent(scene)){hide();diagnostic('owned-frame-retired-before-ready');return}
        if(!live||latest.current?.scene!==scene||retiredSignal===signal||signal.aborted||contextLost||!canvas.isConnected||
          (joined&&(!button?.contains(face??null)||!button.contains(glyph??null)||button.dataset.actionFeedback!==feedback))){
          hide();diagnostic('registration-retired-before-ready');return
        }
        lastPaint = rect
        if (import.meta.env.DEV) canvas.setAttribute('data-optical-neighbourhood', plan.neighbourhood ? 'sampled' : 'unavailable')
        if(!disc||!canvas.hasAttribute('data-optical-ready'))canvas.setAttribute('data-optical-ready', '')
        diagnostic('ready'); ready(true)
      } catch {
        // Tainted scratch canvases cannot be reused until backing storage is reset.
        scratch.width = 1; scratch.height = 1
        hide(); diagnostic('sample-or-presentation-exception')
      }
    }
    // Coalesce changes to the latest committed publication. Retained pixels never claim stale readiness.
    const schedule = () => {
      if(document.visibilityState==='hidden'||media.some(q=>q.matches)){cancel();return}
      hide()
      requestPaint()
    }
    // A native rotation button may survive a profile or scene replacement.
    // Its old pulse belongs to that publication, even with the same signal.
    const bindDisc = () => {
      disc?.dispose()
      disc = undefined
      const scene = registered
      if (!scene || !latest.current || resolveOpticalSettings(latest.current).profile !== 'carousel-disc-dark') return
      disc = observeDisc(canvas, requestPaint, () =>
        live && registered === scene && latest.current?.scene === scene &&
        latest.current.profile === 'carousel-disc-dark' && currentReady.current &&
        !media.some(q => q.matches) && leaseCurrent(scene))
    }
    const bind = () => {
      const next = latest.current?.scene
      if (registered !== next) {
        if(registered?.signal!==next?.signal||registered?.source!==next?.source)stopMotion()
        unbindSource()
        registered = next
        if (next) {
          const source = next.source
          const eventSource = source instanceof EventTarget ? source : null
          const events = ['load', 'loadeddata', 'emptied', 'error', 'contextlost', 'contextrestored']
          for (const event of events) eventSource?.addEventListener(event, schedule)
          next.signal.addEventListener('abort', cancel)
          const sourceChain = new Set<Node>()
          if (source instanceof Element) for (let node: Element | null = source; node; node = node.parentElement) sourceChain.add(node)
          const sourceObserver = typeof MutationObserver !== 'undefined' && source instanceof Element ?
            new MutationObserver(records => {
              if (records.some(record => Array.from(record.removedNodes).some(node => sourceChain.has(node)))) {
                retiredSignal = next.signal
                cancel(); diagnostic('source-owner-retired')
              } else schedule()
            }) : null
          if (sourceObserver && source instanceof Element) {
            for (let node: Element | null = source; node; node = node.parentElement) {
              sourceObserver.observe(node, { childList: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'width', 'height'] })
            }
          }
          const sourceResize = typeof ResizeObserver !== 'undefined' && source instanceof Element ? new ResizeObserver(schedule) : null
          if (sourceResize && source instanceof Element) sourceResize.observe(source)
          unbindSource = () => {
            next.signal.removeEventListener('abort', cancel)
            for (const event of events) eventSource?.removeEventListener(event, schedule)
            sourceObserver?.disconnect(); sourceResize?.disconnect()
          }
        } else unbindSource = () => {}
      }
      bindDisc()
      schedule()
    }
    if(button){
      button.addEventListener('pointerenter',enter)
      button.addEventListener('pointerleave',leave)
      button.addEventListener('pointerdown',press)
      button.addEventListener('keydown',keyDown)
      button.addEventListener('blur',interrupt)
      window.addEventListener('pointermove',locate,true)
      window.addEventListener('pointerup',release,true)
      window.addEventListener('pointercancel',release,true)
      window.addEventListener('keyup',keyUp,true)
      window.addEventListener('blur',interrupt)
    }
    update.current = bind
    const onContextLost = () => { contextLost = true; cancel(); diagnostic('target-context-lost') }
    const onContextRestored = () => { contextLost = false; schedule() }
    const resize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null
    resize?.observe(canvas)
    refreshIntersection()
    // Content edits and font swaps can resize the label independently of
    // the stable button. Withdraw the old shape before publishing another.
    const lobes = typeof ResizeObserver!=='undefined' && button ? new ResizeObserver(()=>{
      if (tintedAction()) schedule()
    }):null
    const watchContent=()=>{
      lobes?.disconnect()
      if(button&&tintedAction())for(const el of button.querySelectorAll('.kp-action-face,.kp-action-glyph,.kp-action-response'))lobes?.observe(el)
    }
    watchContent()
    const contentChanges=typeof MutationObserver!=='undefined'&&button?.classList.contains('kp-action-button')
      ?new MutationObserver(()=>{watchContent();schedule()}):null
    if(button)contentChanges?.observe(button,{subtree:true,childList:true,characterData:true})
    // Keep policy observations current after a same-size wrapper move.
    const watched:Element[]=[]
    const watchParents=()=>{
      if(watched.length && watched[0]===canvas.parentElement &&
        watched.every((node,i)=>node.parentElement===(watched[i+1]??null)))return
      ancestors?.disconnect()
      watched.length=0
      for(let node=canvas.parentElement;node;node=node.parentElement){
        watched.push(node)
        ancestors?.observe(node,{childList:true,attributes:true,attributeFilter:['class','style','hidden','disabled','data-action-feedback','data-disc-light']})
      }
    }
    const ancestors = typeof MutationObserver !== 'undefined' ? new MutationObserver(records => {
      if(records.some(record=>record.type==='childList'))watchParents()
      const rect = canvas.getBoundingClientRect()
      const failure = eligibilityFailure(rect)
      const rotationOwner = canvas.closest('.kp-carousel-compact-play')
      const discChanged = latest.current?.profile === 'carousel-disc-dark' && records.some(record =>
        record.attributeName === 'data-disc-light' ||
        ((record.target === disc?.host || record.target === rotationOwner) && (record.attributeName === 'class' ||
          [...record.removedNodes,...record.addedNodes].some(node => node instanceof HTMLButtonElement))))
      if (discChanged) bindDisc()
      if (failure) { cancel(); diagnostic(failure); if (failure === 'intersection-stale') refreshIntersection(true) }
      else if (discChanged) schedule()
      else if (tintedAction()&&records.some(r=>r.attributeName==='data-action-feedback'))schedule()
      else if (button?.matches(':disabled')&&(pressure.level||heldKey||heldPointer!==null)){stopMotion();schedule()}
      else if (!lastPaint || !sameRect(lastPaint, rect)) schedule()
    }) : null
    watchParents()
    // A stationary notification fades from zero opacity. Its box can
    // remain identical throughout, so neither resize nor intersection
    // necessarily delivers another sample once it becomes visible.
    const notice=canvas.closest<HTMLElement>('.kinora-glass-notice')
    const settleNotice=(event:Event)=>{
      if(live && event.target===notice && !currentReady.current &&
         notice?.contains(canvas) && registered && !registered.signal.aborted) schedule()
    }
    notice?.addEventListener('animationend',settleNotice)
    notice?.addEventListener('animationcancel',settleNotice)
    const vv = window.visualViewport
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, true)
    vv?.addEventListener('resize', schedule)
    vv?.addEventListener('scroll', schedule)
    document.addEventListener('visibilitychange', schedule)
    canvas.addEventListener('contextlost', onContextLost)
    canvas.addEventListener('contextrestored', onContextRestored)
    for (const query of media) query.addEventListener('change', schedule)
    bind()
    return () => {
      live = false
      stopMotion()
      if(button){
        button.removeEventListener('pointerenter',enter)
        button.removeEventListener('pointerleave',leave)
        button.removeEventListener('pointerdown',press)
        button.removeEventListener('keydown',keyDown)
        button.removeEventListener('blur',interrupt)
        window.removeEventListener('pointermove',locate,true)
        window.removeEventListener('pointerup',release,true)
        window.removeEventListener('pointercancel',release,true)
        window.removeEventListener('keyup',keyUp,true)
        window.removeEventListener('blur',interrupt)
      }
      update.current = undefined
      cancel()
      notice?.removeEventListener('animationend',settleNotice)
      notice?.removeEventListener('animationcancel',settleNotice)
      lobes?.disconnect(); contentChanges?.disconnect()
      resize?.disconnect(); observer?.disconnect(); ++intersectionEpoch; ancestors?.disconnect()
      unbindSource()
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
      vv?.removeEventListener('resize', schedule)
      vv?.removeEventListener('scroll', schedule)
      document.removeEventListener('visibilitychange', schedule)
      canvas.removeEventListener('contextlost', onContextLost)
      canvas.removeEventListener('contextrestored', onContextRestored)
      for (const query of media) query.removeEventListener('change', schedule)
      disc?.dispose()
      canvas.width = 1; canvas.height = 1
      scratch.width = 1; scratch.height = 1
    }
  }, [])
  const padded=props.profile==='carousel-disc-dark'||props.profile==='neutral-button-dark'||props.profile==='action-tint-dark'
  const inset=padded?(props.profile==='action-tint-dark'?14:8):0
  const extent=padded?`calc(100% + ${inset*2}px)`:'100%'
  return <canvas ref={ref} aria-hidden="true" className={props.className} data-optical-edge-family={diagnosticEdgeFamily}
    style={{ position: 'absolute', inset:-inset,width:extent,height:extent,maxWidth:'none',pointerEvents:'none', visibility: 'hidden' }} />
}
