import {localOpticalAllClear,presentLocalOpticalFrame} from './localOpticalFramebuffer'
import {opticalEdge,opticalExteriorProfiles,opticalExteriorRim} from './prismOpticalSurfaceMath'
// First-party moving segmented lens. Its source is either this actually
// painted local track or the exact current first-party outer surface.
export type SegmentRect={left:number;top:number;width:number;height:number}
export type SegmentColor=readonly [number,number,number,number]
type Raster={width:number;height:number;data:Uint8ClampedArray}
export type SegmentPalette={track:SegmentColor;lens:SegmentColor;edge:SegmentColor;selectedInset?:boolean;calibratedStockInset?:boolean;travel?:number}
const clamp=(n:number,lo=0,hi=1)=>Math.max(lo,Math.min(hi,Number.isFinite(n)?n:lo))
const smooth=(n:number)=>{const x=clamp(n);return x*x*(3-2*x)}
const color=(c:SegmentColor,a=1)=>`rgba(${c[0]},${c[1]},${c[2]},${clamp(c[3]/255*a)})`
const luma=(c:SegmentColor)=>c[0]*.2126+c[1]*.7152+c[2]*.0722
/** Classify the selected appearance from its resolved role colors, never from
 * a theme or preset name. A distinctly darker selected role is an inset well;
 * a lighter/equal role remains raised or neutral as the owner specified. */
export function isInsetSegmentRole(track:SegmentColor,lens:SegmentColor){
  const amount=clamp(lens[3]/255)
  const selected:SegmentColor=[
    lens[0]*amount+track[0]*(1-amount),
    lens[1]*amount+track[1]*(1-amount),
    lens[2]*amount+track[2]*(1-amount),
    255,
  ]
  return luma(track)-luma(selected)>=Math.max(4,luma(track)*.08)
}
/** Restrict the measured dark well to the calibrated stock slate Appearance. */
export function isSpatialGlassSlate(root:Pick<HTMLElement,'dataset'>){
  return root.dataset.prismAppearanceChoice==='spatial-glass'&&root.dataset.theme==='slate'
}
// This is the measured palette of the dark reference Appearance. Any
// local override leaves the track and the lens under their own roles.
export function calibratedSegmentPalette(root:HTMLElement, css:CSSStyleDeclaration) {
  const read=(name:string)=>css.getPropertyValue(name).replace(/\s+/g,'').toLowerCase()
  return isSpatialGlassSlate(root) &&
    !read('--segmented-track-surface') && !read('--segmented-lens-surface') && !read('--segmented-edge') &&
    read('--setting-switch-track-off')==='#1d202d' &&
    read('--surface-2')==='#25293a' && read('--kp-segment-track')==='#25293a' &&
    read('--kp-segment-edge')==='#f2f5f9' &&
    read('--kp-segment-lens')==='color-mix(insrgb,#25293a66%,rgba(0,0,0,.65)34%)'
}
export function nextSegmentRect(from:SegmentRect,to:SegmentRect,elapsed:number):SegmentRect{
  const decay=Math.exp(-clamp(elapsed,0,64)/48)
  const step=(a:number,b:number)=>{const x=b+(a-b)*decay;return Math.abs(x-b)<.15?b:x}
  return {left:step(from.left,to.left),top:step(from.top,to.top),width:step(from.width,to.width),height:step(from.height,to.height)}
}
export function sampleSegmentPixel(r:Raster,x:number,y:number):SegmentColor{
  if(!Number.isFinite(x)||!Number.isFinite(y))return [0,0,0,0]
  const left=Math.floor(x),top=Math.floor(y),fx=x-left,fy=y-top
  let a=0,red=0,g=0,b=0
  for(let j=0;j<2;j++)for(let i=0;i<2;i++){
    const px=left+i,py=top+j
    if(px<0||py<0||px>=r.width||py>=r.height)continue
    const k=(py*r.width+px)*4,alpha=(r.data[k+3]??0)/255*(i?fx:1-fx)*(j?fy:1-fy)
    a+=alpha;red+=(r.data[k]??0)*alpha;g+=(r.data[k+1]??0)*alpha;b+=(r.data[k+2]??0)*alpha
  }
  return a?[red/a,g/a,b/a,a*255]:[0,0,0,0]
}
function capsule(x:number,y:number,lens:SegmentRect){
  const r=lens.height/2,axis=Math.max(0,(lens.width-lens.height)/2)
  const dx=x-lens.left-lens.width/2,dy=y-lens.top-r
  const sx=dx-clamp(dx,-axis,axis),length=Math.hypot(sx,dy)
  return {distance:length-r,nx:length?sx/length:0,ny:length?dy/length:0,r}
}
export function segmentLensRay(x:number,y:number,lens:SegmentRect,strength:number){
  const d=capsule(x,y,lens),edge=smooth(1+d.distance/Math.max(1,d.r*.5))
  const bend=d.distance<=0?d.r*.16*edge*clamp(strength):0
  return {...d,edge,x:x-d.nx*bend,y:y-d.ny*bend}
}
function over(base:SegmentColor,top:SegmentColor):SegmentColor{
  const a=top[3]/255,b=base[3]/255*(1-a),sum=a+b
  return sum?[(top[0]*a+base[0]*b)/sum,(top[1]*a+base[1]*b)/sum,(top[2]*a+base[2]*b)/sum,sum*255]:[0,0,0,0]
}
export function shadeSegmentPixel(source:Raster,px:number,py:number,sx:number,sy:number,lens:SegmentRect,palette:SegmentPalette,
  strength:number,external:boolean,saturation=1):SegmentColor{
  const ray=segmentLensRay((px+.5)/sx,(py+.5)/sy,lens,strength)
  const coverage=clamp(.5-ray.distance*Math.min(sx,sy))
  const base:SegmentColor=external?[0,0,0,0]:sampleSegmentPixel(source,px,py)
  if(!coverage)return base
  const raw=sampleSegmentPixel(source,ray.x*sx-.5,ray.y*sy-.5)
  const l=raw[0]*.2126+raw[1]*.7152+raw[2]*.0722,vivid=clamp(saturation,.75,1.3)
  const sample:SegmentColor=[clamp(l+(raw[0]-l)*vivid,0,255),clamp(l+(raw[1]-l)*vivid,0,255),clamp(l+(raw[2]-l)*vivid,0,255),raw[3]]
  // Selection pigment follows the user's role. Real displaced track pixels
  // transmit through it; the subtle directional shoulder is local geometry.
  const pigment=palette.calibratedStockInset ? .92:clamp(palette.lens[3]/255,.2,.92)
  const edge=ray.edge*ray.edge
  // The resolved Appearance lens is authoritative. Do not cap its channels
  // against the track: that erased intentional custom tint from dark wells.
  // A caller can explicitly request an inset with a lighter fallback pigment.
  // Lower luminance as a unit in this case, preserving its hue.
  const scale=palette.selectedInset&&luma(palette.lens)>=luma(palette.track)
    ? .66*luma(palette.track)/Math.max(1,luma(palette.lens)):1
  const lensColor:SegmentColor=palette.calibratedStockInset?[24,25,27,255]:scale===1?palette.lens:
    [palette.lens[0]*scale,palette.lens[1]*scale,palette.lens[2]*scale,palette.lens[3]]
  // As the lens travels the selection pigment thins, exposing the
  // refracted track. A custom lens keeps its authored density.
  const travel=palette.calibratedStockInset?clamp(palette.travel??0):0
  // During travel the lower arc catches light while the top contact
  // remains inset. A uniformly cross-faded well disappears against the
  // track at intermediate opacity and cannot present a verified lens.
  const exposure=travel*(1-.9*edge*Math.max(0,-ray.ny))
  const lit=(channel:number)=>{
    const transmission=1-pigment*(1-exposure)
    const tone=sample[channel]!*transmission+lensColor[channel]!*(1-transmission)
    return tone+(palette.edge[channel]!-tone)*exposure*(.12+.09*edge)
  }
  const face:SegmentColor=[
    lit(0),
    lit(1),
    lit(2),
    Math.max(sample[3],lensColor[3])*coverage,
  ]
  const rim:SegmentColor=palette.selectedInset?[0,0,0,255*coverage*edge*.08]:
    [palette.edge[0],palette.edge[1],palette.edge[2],palette.edge[3]*coverage*edge*(.12+.14*Math.max(0,-ray.ny))]
  return over(over(base,face),rim)
}
export function readSegmentPalette(owner:HTMLElement,probe:CanvasRenderingContext2D):SegmentPalette|null{
  const css=getComputedStyle(owner)
  const read=(name:string):SegmentColor|null=>{
    const value=css.getPropertyValue(name).trim()
    if(!value||typeof CSS==='undefined'||typeof CSS.supports!=='function'||!CSS.supports('color',value))return null
    probe.clearRect(0,0,1,1)
    if(probe.getImageData(0,0,1,1).data.some(v=>v!==0))return null
    probe.fillStyle='#010203';probe.fillStyle=value;const first=probe.fillStyle
    probe.fillStyle='#a0b0c0';probe.fillStyle=value
    if(probe.fillStyle!==first)return null
    probe.fillRect(0,0,1,1);const p=probe.getImageData(0,0,1,1).data
    return p[3]?[p[0]!,p[1]!,p[2]!,p[3]!]:null
  }
  const track=read('--kp-segment-track'),lens=read('--kp-segment-lens'),edge=read('--kp-segment-edge')
  if(!track||!lens||!edge)return null
  const stockInset=calibratedSegmentPalette(owner.ownerDocument.documentElement,css)
  // A native fallback can resolve a light selected token. Keep the measured
  // stock well dark; custom Appearance continues to use its own role colors.
  const selectedInset=stockInset||isInsetSegmentRole(track,lens)
  return {track,lens,edge,selectedInset,calibratedStockInset:stockInset}
}
export function drawSegmentMaterial(ctx:CanvasRenderingContext2D,sx:number,sy:number,w:number,h:number,radius:number,
  palette:SegmentPalette,lens:SegmentRect,strength:number,external?:ImageData,saturation=1){
  const W=ctx.canvas.width,H=ctx.canvas.height
  if(!(sx>0&&sy>0&&W>0&&H>0&&w>0&&h>0)||W*H>180_000||ctx.isContextLost?.()||typeof ctx.roundRect!=='function')return false
  // Retire previous pixels before reading the local rail or publishing an
  // external face. A no-op clear must not qualify a stale exact frame.
  const clear=()=>{
    ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,W,H)
    const pixels=ctx.getImageData(0,0,W,H).data
    return localOpticalAllClear(pixels,W*H*4)&&!ctx.isContextLost?.()
  }
  if(!clear())return false
  ctx.setTransform(sx,0,0,sy,0,0)
  let source:Raster
  if(external){
    if(external.width!==W||external.height!==H)return false
    if((external.data[(Math.floor((lens.top+lens.height/2)*sy)*W+Math.floor((lens.left+lens.width/2)*sx))*4+3]??0)<250)return false
    source={width:external.width,height:external.height,data:external.data}
  }else{
    ctx.beginPath();ctx.roundRect(.5,.5,w-1,h-1,Math.min(radius,w/2,h/2));ctx.fillStyle=color(palette.track);ctx.fill()
    ctx.lineWidth=1;ctx.strokeStyle=color(palette.edge,.23);ctx.stroke()
    const local=ctx.getImageData(0,0,W,H)
    source={width:local.width,height:local.height,data:local.data}
    const center=(Math.floor(H/2)*W+Math.floor(W/2))*4
    if(!(source.data[center+3]!>0))return false
  }
  if(source.width!==W||source.height!==H||source.data.length!==W*H*4)return false
  const output=ctx.createImageData(W,H),pixels=output.data
  if(!external)pixels.set(source.data)
  const x0=Math.max(0,Math.floor(lens.left*sx-1)),y0=Math.max(0,Math.floor(lens.top*sy-1))
  const x1=Math.min(W,Math.ceil((lens.left+lens.width)*sx+1)),y1=Math.min(H,Math.ceil((lens.top+lens.height)*sy+1))
  let witness=-1
  for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
    const i=(y*W+x)*4
    pixels.set(shadeSegmentPixel(source,x,y,sx,sy,lens,palette,strength,!!external,saturation),i)
    if(witness<0&&(pixels[i+3]??0)>64&&(external?[0,1,2]:[0,1,2,3]).some(c=>Math.abs((pixels[i+c]??0)-(source.data[i+c]??0))>=8))witness=i
  }
  if(!external){
    // Paint the bar's exterior contour independently of the moving selection.
    // The role is directional and only affects its measured narrow outer band.
    const outer=opticalExteriorProfiles.tabs
    for(let y=0;y<H;y++)for(let x=0;x<W;x++){
      const point=opticalEdge((x+.5)/sx,(y+.5)/sy,w,h,radius)
      if(point.distance>0||-point.distance>outer.width*3)continue
      const light=opticalExteriorRim(Math.max(0,-point.distance),point.nx,point.ny,'tabs')
      const i=(y*W+x)*4,base:SegmentColor=[pixels[i]!,pixels[i+1]!,pixels[i+2]!,pixels[i+3]!]
      const top:SegmentColor=[palette.edge[0],palette.edge[1],palette.edge[2],light*palette.edge[3]/255]
      pixels.set(over(base,top),i)
    }
  }
  if(witness<0)return false
  if(!clear())return false
  return presentLocalOpticalFrame(ctx,output,witness,Math.floor((lens.left+lens.width/2)*sx),Math.floor((lens.top+lens.height/2)*sy),180_000)
}
