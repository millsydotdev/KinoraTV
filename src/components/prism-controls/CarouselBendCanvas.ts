import {presentLocalOpticalFrame} from './localOpticalFramebuffer'
import {carouselBendBacking, carouselBendHasInk, type CarouselBendChange} from './carouselBendPolicy'

type Frame = {
  viewport: HTMLElement
  faces: () => HTMLElement[]
  canvases: readonly [HTMLCanvasElement, HTMLCanvasElement]
  reducedMotion: () => boolean
  /** The caller paints only its own artwork. No document, image URL or cross-origin capture. */
  paintArt?: (ctx: CanvasRenderingContext2D, face: HTMLElement) => boolean
}

type Sheet = { face: HTMLElement; source: ImageData; width: number; height: number; ratio: number }

// This first-party bounded polynomial is fitted to Kinora's paired neighbor
// crops. The file retains the MIT attribution for the earlier adaptation; this
// replacement is not represented as a clean-room implementation.
// See bilalgursen/liquid-glass GlassCarousel at
// 38ed8b9b2792e80cc6878230f395318a9c1d4d61 (MIT notice retained in
// src/vendor/liquid-glass-source/LICENSE.upstream).
function edgeWeight(distance: number, depth: number) {
  if (distance < 0 || depth <= 0 || distance >= depth) return 0
  const t = Math.max(0, Math.min(1, 1 - distance / depth))
  return t * t * t + .72 * t * t * (1 - t) * (1 - t)
}

// Sample toward the centre of the viewport through the curved ends of the
// lens. Geometry is bounded by the space beside the active card. The slope
// remains positive, including at the outermost column.
export function projectColumn(x: number, viewportWidth: number, cardWidth: number) {
  const room = Math.max(0, (viewportWidth - cardWidth) / 2)
  if (room < 1 || cardWidth <= 0 || viewportWidth <= 0) return { sample: x, scale: 1 }
  // Keep the lens inside the available neighbor width. This local profile is
  // strongest at the viewport edge and eases to zero before the central card.
  const depth = Math.max(0, Math.round(Math.min(room, cardWidth * .26)))
  const reach = depth * .32
  // Keep the direct per-column raster map strictly ordered at the edge.
  const push = reach * .94
  const swell = .095
  const swellReach = depth * .47
  if (!depth) return { sample:x, scale:1 }
  // A quadratic footprint keeps near-edge derivatives ordered for
  // fractional CSS widths. Taper both rays to zero before the gap.
  const projected = (distance:number) => Math.max(0, 1-distance/(depth*.84)) ** 2
  const left = projected(x)
  const right = projected(viewportWidth - x)
  const middle = viewportWidth / 2
  const yn = Math.max(-1, Math.min(1, (x - middle) / (middle * 1.3)))
  const horizontal = push * (1 + .31 * (1 - yn * yn)) * (left - right)
  const vertical = 1 + swell * (edgeWeight(x, swellReach) + edgeWeight(viewportWidth - x, swellReach))
  return { sample: x + horizontal, scale: vertical }
}

function hasInk(ctx: CanvasRenderingContext2D) {
  const {width, height} = ctx.canvas
  if (ctx.isContextLost?.()) return false
  const image = ctx.getImageData(0, 0, width, height)
  return carouselBendHasInk(new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength),width,height)
}

/** The source art has an opaque face on these interior scanlines. Requiring
 * each destination column there rejects empty or truncated backing writes. */
export function carouselBendHasCoverage(bytes: Uint8Array, width: number, height: number, center = (height-1)/2, extent = height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 4 || bytes.length !== width * height * 4) return false
  // Measure through the artwork, not the full plane. The expanded
  // layout centres 114px previews inside a 353px tall viewport.
  if (!Number.isFinite(center) || !Number.isFinite(extent) || extent < 4) return false
  for (const fraction of [-.25, 0, .25]) {
    const y = Math.round(center + (extent-1) * fraction)
    if (y < 0 || y >= height) return false
    for (let x = 0; x < width; x++) if (bytes[(y * width + x) * 4 + 3] === 0) return false
  }
  return true
}

export function carouselBendIsClear(bytes: Uint8Array, width: number, height: number) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || bytes.length !== width * height * 4) return false
  for (const value of bytes) if (value !== 0) return false
  return true
}

/** Two bounded planes replace the side artwork as an atomic pair.
 * Native side buttons, focus rings and the central slide stay in the DOM. */
/** Return a displacement between this ray and the edge of the artwork
 * facing it. Near a sliver the projected ray can cross the item's boundary
 * before the ordinary viewport taper takes effect. Ease that excess into
 * the remaining support, symmetrically and without a flat repeated texel. */
export function supportedDisplacement(inward:number,room:number,extent:number) {
  const offset=Math.abs(inward)*Math.min(1,room/Math.max(1,extent*.24))

  if (offset <= room*.5) return Math.sign(inward)*offset
  return Math.sign(inward)*room*(1-.25*room/offset)
}

// A fully exited neighbour contributes nothing. Distinguish that
// case from an invalid or partially visible box, which must still pass
// the complete framebuffer contract before its native art disappears.
export function classifyCarouselFace(box: DOMRect, view: DOMRect) {
  if (![box.left,box.right,box.top,box.bottom,view.left,view.right,view.top,view.bottom].every(Number.isFinite) ||
      !(box.width>0 && box.height>0 && view.width>0 && view.height>0) ||
      box.bottom<=view.top || box.top>=view.bottom) return 'invalid'
  if (box.right<=view.left || box.left>=view.right) return 'outside'
  return 'intersecting'
}

export function createCarouselBend(frame: Frame) {
  const {viewport,canvases,paintArt} = frame
  let dead=false, ticket=0, sequence=0, pending=0
  let cache: Sheet[]=[]
  const unavailable=new Set<EventTarget>()
  const withdraw=()=>{
    delete viewport.dataset.bentNeighbors
    delete viewport.dataset.bentSide
    for (const plane of canvases) {
      delete plane.dataset.glassReady
      plane.hidden=true
    }
  }
  const valid=()=>!dead && !unavailable.size && viewport.isConnected &&
    document.visibilityState!=='hidden' && !frame.reducedMotion() &&
    canvases.every(c=>c.parentElement===viewport)
  function art(face: HTMLElement, box: DOMRect, ratio: number): Sheet|null {
    const {width,height}=box
    const existing=cache.find(x=>x.face===face&&x.width===width&&x.height===height&&x.ratio===ratio)
    if(existing)return existing
    const size=carouselBendBacking(width,height,ratio)
    if(!size||!paintArt)return null
    const source=document.createElement('canvas')
    source.width=size.width; source.height=size.height
    const ctx=source.getContext('2d',{willReadFrequently:true})
    if(!ctx)return null
    ctx.scale(size.width/width,size.height/height)
    if(!paintArt(ctx,face)||!hasInk(ctx))return null
    const image=ctx.getImageData(0,0,size.width,size.height)
    if(!carouselBendHasCoverage(new Uint8Array(image.data.buffer),size.width,size.height))return null
    return {face,source:image,width,height,ratio}
  }
  function drawSide(plane:HTMLCanvasElement, sheet:Sheet, box:DOMRect, view:DOMRect){
    const {source,ratio}=sheet
    const start=Math.max(0,box.left-view.left)
    const end=Math.min(view.width,box.right-view.left)
    const extent=end-start
    if(extent<1)return false
    const size=carouselBendBacking(extent,view.height,ratio)
    if(!size)return false
    const alpha=Number(getComputedStyle(sheet.face.parentElement!).opacity)
    if(!(alpha>0&&alpha<=1))return false
    plane.style.left=start+'px';plane.style.top='0px'
    plane.style.width=extent+'px';plane.style.height=view.height+'px'
    if(plane.width!==size.width)plane.width=size.width
    if(plane.height!==size.height)plane.height=size.height
    const ctx=plane.getContext('2d',{willReadFrequently:true})
    if(!ctx||ctx.isContextLost?.())return false
    ctx.resetTransform()
    ctx.clearRect(0,0,size.width,size.height)
    // A stale prior plane must be fully retired before any replacement pixels
    // can be admitted. A partial clear leaves the native DOM face visible.
    const cleared=ctx.getImageData(0,0,size.width,size.height)
    if(!carouselBendIsClear(new Uint8Array(cleared.data.buffer,cleared.data.byteOffset,cleared.data.byteLength),size.width,size.height))return false
    // Compute the intended frame from immutable source pixels before touching
    // the display. A sparse draw or a neighbouring frame must not qualify.
    const intended=ctx.createImageData(size.width,size.height)
    const sxScale=source.width/box.width
    const syScale=size.height/view.height
    const center=(box.top-view.top+box.height/2)*syScale
    const raw=source.data, output=intended.data
    for(let x=0;x<size.width;x++){
      const screenX=start+(x+.5)*extent/size.width
      const ray=projectColumn(screenX,view.width,box.width/.9)
      // Pin the edge of the visible face so rays never sample the gap
      // separating this neighbour from the centre card.
      const inward=ray.sample-screenX
      const room=inward>0 ? end-screenX : screenX-start
      const shift=supportedDisplacement(inward,room,extent)
      const column=(screenX+shift+view.left-box.left)*sxScale-.5
      if(column< -1||column>source.width)return false
      const spread=shift*sxScale*1.255
      const h=box.height*syScale*ray.scale
      const yScale=source.height/h
      for(let y=Math.max(0,Math.floor(center-h/2));y<Math.min(size.height,center+h/2);y++){
        const sy=Math.min(source.height-1,Math.max(0,(y+.5-center)*yScale+source.height/2-.5))
        const row=Math.floor(sy),fy=sy-row
        const nextRow=Math.min(row+1,source.height-1)
        const dest=(y*size.width+x)*4
        // Use the green ray to own coverage, keeping dispersion within
        // the silhouette rather than leaking outside the rounded corners.
        for(let ch=3;ch>=0;ch--){
          const split=column+(ch===3?0:(1-ch)*spread)
          const pos=Math.max(0,Math.min(source.width-1,split<0||split>source.width-1?column:split))
          const col=Math.floor(pos),fx=pos-col
          const a=(row*source.width+col)*4+ch,b=(nextRow*source.width+col)*4+ch
          const step=col===source.width-1?0:4
          const value=(1-fy)*((1-fx)*raw[a]!+fx*raw[a+step]!)+fy*((1-fx)*raw[b]!+fx*raw[b+step]!)
          output[dest+ch]=value*(ch===3?alpha:1)
          if(ch===3&&!output[dest+3])break
        }
      }
    }
    if(!carouselBendHasCoverage(new Uint8Array(output.buffer),size.width,size.height,center,box.height*syScale))return false
    const cy=Math.floor(center),cx=Math.floor(size.width/2)
    if(!presentLocalOpticalFrame(ctx,intended,cy*size.width*4,cx,cy,1_048_576))return false
    // Give a withdrawn plane its layout box while it is still visibility:hidden.
    // Only the atomic visible-plane commit below publishes its readiness.
    plane.hidden=false
    const current=plane.getBoundingClientRect(), now=viewport.getBoundingClientRect(), faceNow=sheet.face.getBoundingClientRect()
    const near=(a:number,b:number)=>Math.abs(a-b)<=.5
    if(!sheet.face.isConnected||!viewport.contains(sheet.face)||
       !near(current.left,now.left+start)||!near(current.top,now.top)||!near(current.width,extent)||!near(current.height,view.height)||
       !near(faceNow.left,box.left)||!near(faceNow.top,box.top)||!near(faceNow.width,box.width)||!near(faceNow.height,box.height)||
       !near(now.left,view.left)||!near(now.top,view.top)||!near(now.width,view.width)||!near(now.height,view.height))return false
    return !ctx.isContextLost?.()
  }
  function publish(owner:number) {
    if(owner!==ticket||dead)return
    pending=0
    try{
      if(!valid())return withdraw()
      const faces=frame.faces(),view=viewport.getBoundingClientRect()
      if(faces.length!==3||view.width<80||view.height<80||!faces.every(f=>viewport.contains(f)))return withdraw()
      const ratio=Math.min(window.devicePixelRatio||1,2)
      const sides=[faces[0]!,faces[2]!]
      const pair:Sheet[]=[]
      const painted = new Set<HTMLCanvasElement>()
      const boxes = sides.map(face=>face.getBoundingClientRect())
      for(const [index,face] of sides.entries()){
        const box=boxes[index]!
        const exposure=classifyCarouselFace(box,view)
        const plane=canvases[index]!
        if(exposure==='invalid')return withdraw()
        if(exposure==='outside'){
          delete plane.dataset.glassReady
          plane.hidden=true
          continue
        }
        const sheet=art(face,box,ratio)
        if(!sheet||!drawSide(plane,sheet,box,view))return withdraw()
        painted.add(plane)
        pair.push(sheet)
      }
      if(!valid()||owner!==ticket||!faces.every(f=>viewport.contains(f)))return withdraw()
      // A second paint (or a synchronous owner change during readback)
      // cannot leave the previously checked neighbour at a stale position.
      const currentFaces=frame.faces(), currentView=viewport.getBoundingClientRect()
      const sameBox=(a:DOMRect,b:DOMRect)=>a.left===b.left && a.top===b.top && a.right===b.right && a.bottom===b.bottom
      if(!valid()||owner!==ticket||!painted.size || !sameBox(view,currentView) || currentFaces.length!==faces.length ||
        faces.some((f,i)=>f!==currentFaces[i]) || sides.some((face,i)=>!sameBox(boxes[i]!,face.getBoundingClientRect())))return withdraw()
      cache=pair
      const revision=String(++sequence)
      for(const plane of painted){
        plane.hidden=false
        plane.dataset.glassReady=revision
      }
      if([...painted].some(plane=>{
        const css=getComputedStyle(plane)
        const actual=plane.getBoundingClientRect()
        return css.display==='none'||css.visibility!=='visible'||Number(css.opacity)<=0||
          Math.abs(actual.left-view.left-parseFloat(plane.style.left))>.5||
          Math.abs(actual.top-view.top)>.5||Math.abs(actual.height-view.height)>.5||
          Math.abs(actual.width-parseFloat(plane.style.width))>.5
      }))return withdraw()
      if(painted.size===2)delete viewport.dataset.bentSide
      else viewport.dataset.bentSide=painted.has(canvases[0])?'before':'after'
      viewport.dataset.bentNeighbors=revision
    }catch{cache=[];withdraw()}
  }
  function cancel(){
    ticket++
    if(pending)cancelAnimationFrame(pending)
    pending=0
    withdraw()
  }
  function schedule(){
    if(dead||pending)return
    const owner=++ticket
    pending=requestAnimationFrame(()=>publish(owner))
  }
  function invalidate(){
    if(dead)return
    cache=[]
    cancel()
    schedule()
  }
  function draw(change:CarouselBendChange='pointer'){
    if(change!=='pointer'&&change!=='spring')return invalidate()
    if(dead)return
    try{
      if(!valid())return cancel()
      if(change==='spring'){
        if(pending)cancelAnimationFrame(pending)
        publish(++ticket)
      }else schedule()
    }catch{cancel()}
  }
  const lost=(e:Event)=>{
    if(e.currentTarget)unavailable.add(e.currentTarget)
    cache=[]
    cancel()
  }
  const restored=(e:Event)=>{
    if(e.currentTarget)unavailable.delete(e.currentTarget)
    invalidate()
  }
  const resize=typeof ResizeObserver==='function'?new ResizeObserver(invalidate):null
  const theme=typeof MutationObserver==='function'?new MutationObserver(invalidate):null
  const attributes=['class','style','dir','hidden','data-theme','data-prism-appearance-choice','data-material-tier',
    'data-material-style','data-material-accessibility-fallback','data-transparency','data-motion','data-mode','data-geometry-preset']
  for(let parent:HTMLElement|null=viewport;parent;parent=parent.parentElement){
    theme?.observe(parent,{attributes:true,attributeFilter:attributes})
  }
  for(const face of frame.faces()){
    resize?.observe(face)
    theme?.observe(face,{subtree:true,childList:true,attributes:true,attributeFilter:attributes})
  }
  resize?.observe(viewport)
  window.addEventListener('resize',invalidate)
  document.addEventListener('visibilitychange',invalidate)
  for(const plane of canvases){
    plane.addEventListener('contextlost',lost)
    plane.addEventListener('contextrestored',restored)
  }
  invalidate()
  return {invalidate,draw,remove(){
    dead=true
    cancel()
    cache=[]
    resize?.disconnect();theme?.disconnect()
    window.removeEventListener('resize',invalidate)
    document.removeEventListener('visibilitychange',invalidate)
    for(const plane of canvases){
      plane.removeEventListener('contextlost',lost)
      plane.removeEventListener('contextrestored',restored)
    }
  }}
}
