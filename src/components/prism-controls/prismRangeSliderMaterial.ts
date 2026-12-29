import {localOpticalAllClear,presentLocalOpticalFrame} from './localOpticalFramebuffer'
import {readCalibratedLocalContent} from './localOpticalViewport'
import {opticalExteriorRim} from './prismOpticalSurfaceMath'
// First-party local range material. Paint the actual owned rail and fill
// before the capsule samples it; no arbitrary DOM capture or vendor engine.
export type RangeRgba = readonly [number,number,number,number]
export type RangePalette={rail:RangeRgba;fill:RangeRgba;cap:RangeRgba;edge:RangeRgba}
export type RangeRaster={width:number;height:number;data:Uint8ClampedArray}
export type RangeLens={x:number;y:number;width:number;height:number;hold:number;blur:number;opacity?:number;strength?:number;saturation?:number}
const clamp=(n:number,lo=0,hi=1)=>Math.max(lo,Math.min(hi,Number.isFinite(n)?n:lo))
const mix=(a:number,b:number,t:number)=>a+(b-a)*t
const smooth=(n:number)=>{const x=clamp(n);return x*x*(3-2*x)}
const rgba=(c:RangeRgba,alpha=1)=>`rgba(${c[0]},${c[1]},${c[2]},${clamp(c[3]/255*alpha)})`
export function rangeGeometry(trackHeight:number){
  return {track:trackHeight,restWidth:trackHeight*132/32,restHeight:trackHeight*68/32,
    heldWidth:trackHeight*245/32,heldHeight:trackHeight*120/32,margin:trackHeight*80/32,
    planeHeight:trackHeight*300/32}
}
/** Use the actual native range travel, not a second invisible input. */
export function rangeCenter(width:number,thumbWidth:number,fraction:number,rtl:boolean){
  const half=Math.min(width,thumbWidth)/2
  const position=rtl?1-clamp(fraction):clamp(fraction)
  return half+Math.max(0,width-2*half)*position
}
export function sampleRangeRaster(r:RangeRaster,x:number,y:number):RangeRgba{
  if(!Number.isFinite(x)||!Number.isFinite(y))return [0,0,0,0]
  const left=Math.floor(x),top=Math.floor(y),fx=x-left,fy=y-top
  let alpha=0,rr=0,g=0,b=0
  for(let j=0;j<2;j++)for(let i=0;i<2;i++){
    const px=left+i,py=top+j
    if(px<0||py<0||px>=r.width||py>=r.height)continue
    const k=(py*r.width+px)*4,a=(r.data[k+3]??0)/255*(i?fx:1-fx)*(j?fy:1-fy)
    alpha+=a;rr+=(r.data[k]??0)*a;g+=(r.data[k+1]??0)*a;b+=(r.data[k+2]??0)*a
  }
  return alpha?[rr/alpha,g/alpha,b/alpha,alpha*255]:[0,0,0,0]
}
function over(base:RangeRgba,top:RangeRgba):RangeRgba{
  const a=top[3]/255,b=base[3]/255*(1-a),t=a+b
  return t?[(top[0]*a+base[0]*b)/t,(top[1]*a+base[1]*b)/t,(top[2]*a+base[2]*b)/t,t*255]:[0,0,0,0]
}
function distance(x:number,y:number,lens:RangeLens){
  const rad=lens.height/2,axis=Math.max(0,(lens.width-lens.height)/2),dx=x-lens.x,dy=y-lens.y
  const nx=dx-clamp(dx,-axis,axis),len=Math.hypot(nx,dy)
  return {d:len-rad,nx:len?nx/len:0,ny:len?dy/len:0,rad}
}
export function rangeLensRay(x:number,y:number,lens:RangeLens){
  const d=distance(x,y,lens),edge=smooth(1+d.d/Math.max(1,d.rad*.6))
  const bend=d.d<=0?d.rad*.38*edge*clamp(lens.hold)*clamp(lens.strength??1):0
  return {...d,edge,x:x-d.nx*bend,y:y-d.ny*bend}
}
export function shadeRangeLensPixel(source:RangeRaster,px:number,py:number,scale:number,lens:RangeLens,palette:RangePalette):RangeRgba{
  const x=(px+.5)/scale,y=(py+.5)/scale,ray=rangeLensRay(x,y,lens)
  const base=sampleRangeRaster(source,px,py),coverage=clamp(.5-ray.d*scale)
  const shadowD=Math.max(0,distance(x,y-1.4,lens).d)
  const under=over(base,[0,0,0,255*.16*Math.exp(-shadowD*shadowD/5)])
  if(!coverage)return under
  const u=ray.x*scale-.5,v=ray.y*scale-.5,blur=clamp(lens.blur,0,10)*scale*.15*clamp(lens.hold)
  const points=[[u,v],[u+blur,v],[u-blur,v],[u,v+blur],[u,v-blur]]
  let a=0,r=0,g=0,b=0
  for(const [sx,sy] of points){
    const p=sampleRangeRaster(source,sx!,sy!),alpha=p[3]/255
    a+=alpha;r+=p[0]*alpha;g+=p[1]*alpha;b+=p[2]*alpha
  }
  const rgb=a?[r/a,g/a,b/a]:[0,0,0]
  const luminance=rgb[0]!* .2126+rgb[1]!* .7152+rgb[2]!* .0722
  const vivid=clamp(lens.saturation??1,.75,1.3)
  const sample:RangeRgba=[clamp(luminance+(rgb[0]!-luminance)*vivid,0,255),clamp(luminance+(rgb[1]!-luminance)*vivid,0,255),clamp(luminance+(rgb[2]!-luminance)*vivid,0,255),a/points.length*255]
  const hold=clamp(lens.hold),edge=ray.edge*ray.edge
  const pigment=mix(.985,.14+.14*clamp(lens.opacity??.5),hold)+hold*edge*.16
  const rim=opticalExteriorRim(Math.max(0,-ray.d),ray.nx,ray.ny,'slider')
  const face=palette.cap.map((n,i)=>i===3?255*clamp(pigment)*coverage:
    clamp(mix(mix(n,palette.edge[i]??n,edge*.45),n,Math.max(0,-ray.ny)*edge*.3)+rim*(palette.edge[i]??n)/255,0,255)) as unknown as RangeRgba
  return over(over(under,[sample[0],sample[1],sample[2],sample[3]*hold*.92*coverage]),face)
}
export function readRangePalette(owner:HTMLElement,probe:CanvasRenderingContext2D):RangePalette|null{
  const css=getComputedStyle(owner)
  const read=(name:string):RangeRgba|null=>{
    const color=css.getPropertyValue(name).trim()
    if(!color||typeof CSS==='undefined'||typeof CSS.supports!=='function'||!CSS.supports('color',color))return null
    probe.clearRect(0,0,1,1)
    const cleared=probe.getImageData(0,0,1,1).data
    if(cleared.length!==4||cleared.some(value=>value!==0)||probe.isContextLost?.())return null
    probe.fillStyle='#010203';probe.fillStyle=color;const first=probe.fillStyle
    probe.fillStyle='#a0b0c0';probe.fillStyle=color
    if(probe.fillStyle!==first)return null
    probe.fillRect(0,0,1,1);const p=probe.getImageData(0,0,1,1).data
    return p[3]?[p[0]!,p[1]!,p[2]!,p[3]!]:null
  }
  const rail=read('--kp-range-rail'),fill=read('--kp-range-fill'),cap=read('--kp-range-cap'),edge=read('--kp-range-cap-edge')
  return rail&&fill&&cap&&edge?{rail,fill,cap,edge}:null
}
export function drawRangeMaterial(ctx:CanvasRenderingContext2D,scale:number,rail:{x:number;y:number;width:number;height:number},
  palette:RangePalette,fraction:number,rtl:boolean,lens:RangeLens){
  const W=ctx.canvas.width,H=ctx.canvas.height
  if(!(W>0&&H>0&&scale>0&&rail.width>0&&rail.height>0)||W*H>220_000||typeof ctx.roundRect!=='function'||ctx.isContextLost?.())return false
  const clear=()=>{
    ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,W,H)
    const pixels=ctx.getImageData(0,0,W,H).data
    return localOpticalAllClear(pixels,W*H*4)&&!ctx.isContextLost?.()
  }
  if(!clear())return false
  ctx.setTransform(scale,0,0,scale,0,0)
  ctx.beginPath();ctx.roundRect(rail.x,rail.y,rail.width,rail.height,rail.height/2)
  ctx.fillStyle=rgba(palette.rail);ctx.fill();ctx.save();ctx.clip()
  const filled=rail.width*clamp(fraction)
  ctx.fillStyle=rgba(palette.fill)
  ctx.fillRect(rtl?rail.x+rail.width-filled:rail.x,rail.y,filled,rail.height)
  ctx.restore()
  const local=ctx.getImageData(0,0,W,H),raster={width:local.width,height:local.height,data:local.data}
  if(raster.width!==W||raster.height!==H||raster.data.length!==W*H*4||ctx.isContextLost?.())return false
  // Witness the actual rail/fill, not merely arbitrary nonzero alpha. A
  // dropped fill on a successfully cleared backing is also a failed frame.
  const matches=(left:number,length:number,color:RangeRgba)=>{
    if(length*scale<3)return true // insufficient interior pixels for this tiny segment
    const x=Math.floor((left+length/2)*scale),y=Math.floor((rail.y+rail.height/2)*scale),i=(y*W+x)*4
    return x>=0&&x<W&&y>=0&&y<H&&color[3]>0&&[0,1,2,3].every(c=>Math.abs((raster.data[i+c]??0)-(color[c]??0))<=(c===3?2:5))
  }
  const railCenter=(Math.floor((rail.y+rail.height/2)*scale)*W+Math.floor((rail.x+rail.width/2)*scale))*4
  if(!(raster.data[railCenter+3]!>0)||!matches(rtl?rail.x+rail.width-filled:rail.x,filled,over(palette.rail,palette.fill))||
    !matches(rtl?rail.x:rail.x+filled,rail.width-filled,palette.rail))return false
  const output=ctx.createImageData(W,H),pixels=output.data
  pixels.set(raster.data)
  const pad=6
  const x0=Math.max(0,Math.floor((lens.x-lens.width/2-pad)*scale)),x1=Math.min(W,Math.ceil((lens.x+lens.width/2+pad)*scale))
  const y0=Math.max(0,Math.floor((lens.y-lens.height/2-pad)*scale)),y1=Math.min(H,Math.ceil((lens.y+lens.height/2+pad)*scale))
  let witness=-1
  for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
    const i=(y*W+x)*4
    pixels.set(shadeRangeLensPixel(raster,x,y,scale,lens,palette),i)
    if(witness<0&&(pixels[i+3]??0)>64&&[0,1,2,3].some(c=>Math.abs((pixels[i+c]??0)-(raster.data[i+c]??0))>=8))witness=i
  }
  if(witness<0)return false
  if(!clear())return false
  return presentLocalOpticalFrame(ctx,output,witness,Math.floor(lens.x*scale),Math.floor(lens.y*scale),220_000)
}
export function readRangeOptics(root:HTMLElement,owner:HTMLElement=root):{blur:number;opacity:number;strength:number;saturation:number}|null{
  const role=readCalibratedLocalContent(root,owner)
  return role?{blur:clamp(role.blur*3.5/18,0,8),opacity:role.opacity,strength:.5+.5*role.edge,saturation:role.saturation}:null
}

/** A presented optical rail uses the full painted length. Constrain only
 * the lens at its end stops. CSS fallback keeps intrinsic thumb travel. */
export function opticalRangeCenter(width:number,inset:number,fraction:number,rtl:boolean){
  const stop=Math.min(inset,width/2)
  return clamp((rtl?1-fraction:fraction)*width,stop,width-stop)
}

export function rangeGrabStart(width:number,x:number,fraction:number,center:number,reach:number,rtl:boolean){
  if(Math.abs(x-center)<=reach)return fraction
  return clamp(rtl?1-x/width:x/width)
}

export function rangeGrabValue(start:number,delta:number,width:number,rtl:boolean,min:number,max:number,step:number){
  const position=clamp(start+(rtl?-delta:delta)/width)
  const steps=(max-min)/step
  const index=Math.min(Math.floor(steps+1e-9),Math.round(position*steps))
  return clamp(Number((min+step*index).toPrecision(15)),min,max)
}
