// First-party recessed checkbox backing and inverse cap ray. The source
// is the actual authored local box/mark raster, never an arbitrary DOM capture.
import { opticalExteriorRim } from './prismOpticalSurfaceMath'
export type CapColor=readonly [number,number,number,number]
export type CapRaster={width:number;height:number;data:Uint8ClampedArray}
export type CapPalette={fill:CapColor;ink:CapColor;well:CapColor;surface:CapColor;edge:CapColor}
export type CapGeometry={box:number;centerX:number;centerY:number;size:number;radius:number;strength:number;rim:number;opacity:number}
const clamp=(n:number,lo=0,hi=1)=>Math.max(lo,Math.min(hi,Number.isFinite(n)?n:lo))
const smooth=(x:number)=>{const t=clamp(x);return t*t*(3-2*t)}
const mix=(a:number,b:number,t:number)=>a+(b-a)*t
const color=(c:CapColor)=>`rgba(${c[0]},${c[1]},${c[2]},${c[3]/255})`
export function sampleCap(source:CapRaster,x:number,y:number):CapColor{
  const left=Math.floor(x),top=Math.floor(y),fx=x-left,fy=y-top
  let alpha=0,r=0,g=0,b=0
  for(let i=0;i<2;i++)for(let j=0;j<2;j++){
    const sx=left+i,sy=top+j
    if(sx<0||sy<0||sx>=source.width||sy>=source.height)continue
    const k=(sy*source.width+sx)*4,a=(source.data[k+3]??0)/255*(i?fx:1-fx)*(j?fy:1-fy)
    alpha+=a;r+=(source.data[k]??0)*a;g+=(source.data[k+1]??0)*a;b+=(source.data[k+2]??0)*a
  }
  return alpha?[r/alpha,g/alpha,b/alpha,alpha*255]:[0,0,0,0]
}
export function capRay(x:number,y:number,g:CapGeometry){
  const half=g.size/2,r=clamp(g.radius,0,half),dx=x-g.centerX,dy=y-g.centerY
  const qx=Math.abs(dx)-half+r,qy=Math.abs(dy)-half+r
  const ox=Math.max(0,qx),oy=Math.max(0,qy),len=Math.hypot(ox,oy)
  const distance=len+Math.min(Math.max(qx,qy),0)-r
  const nx=len?Math.sign(dx)*ox/len:qx>qy?Math.sign(dx):0
  const ny=len?Math.sign(dy)*oy/len:qy>qx?Math.sign(dy):0
  const depth=Math.max(0,-distance),edge=smooth(1-depth/Math.max(1,g.box*.22))
  // Keep a modest rest bend, then let the measured 18% press swell expose
  // more of the fixed well. Both states share one spatial response.
  const press=clamp((g.size/(g.box*1.2)-1)/.18)
  const convergence=g.box*(.24+.196*press)*edge*clamp(g.strength)
  return {distance,nx,ny,depth,x:x-nx*convergence,y:y-ny*convergence}
}
export function shadeCap(source:CapRaster,x:number,y:number,sx:number,sy:number,g:CapGeometry,p:CapPalette,on:boolean):CapColor{
  const ray=capRay((x+.5)/sx,(y+.5)/sy,g)
  // Project the pixel footprint onto the normal. A diagonal edge spans a
  // larger fraction of a pixel than a straight side. Keep the checked
  // contour continuous through that turn and leave the recessed well alone.
  const footprint=Math.abs(ray.nx)/sx+Math.abs(ray.ny)/sy
  const coverage=on ? smooth(.5-.5*ray.distance/(footprint || 1))
    : clamp(.5-ray.distance*Math.min(sx,sy))
  if(!coverage){
    // Soft contact shadow extends only a small distance beyond the cap.
    const shadow=ray.distance<g.box*.11?16*Math.exp(-ray.distance/Math.max(.3,g.box*.035)):0
    return [0,0,0,shadow]
  }
  const sampled=sampleCap(source,ray.x*sx-.5,ray.y*sy-.5)
  // sampleCap returns straight RGB plus fractional alpha. Composite that
  // antialiased source mark over the authored checked fill before shading;
  // treating any nonzero alpha as a fully opaque white pixel makes the
  // refracted check visibly harder/thicker than the source raster.
  const backing=on?p.fill:p.well, sourceAlpha=clamp(sampled[3]/255)
  const base:CapColor=sourceAlpha>0
    ? [mix(backing[0],sampled[0],sourceAlpha),mix(backing[1],sampled[1],sourceAlpha),
      mix(backing[2],sampled[2],sourceAlpha),255]
    : backing
  const shoulder=Math.exp(-(((ray.depth-g.box*.115)/Math.max(.5,g.box*.075))**2))
  const rim=opticalExteriorRim(ray.depth,ray.nx,ray.ny,'checkbox')
  const lightDirection=Math.max(0,ray.nx*.94-ray.ny*.34)
  const innerLip=8.5*Math.exp(-(((ray.depth-g.box*.095)/Math.max(.7,g.box*.065))**2))*(.28+.72*lightDirection)
  const shoulderFalloff=Math.exp(-(((ray.depth-g.box*.095)/Math.max(.7,g.box*.065))**2))
  // Project the checked cap's reflected lobe onto the physical pixel grid.
  // Measure normal distance in that grid so neither a denser backing store
  // nor a pressed, larger well smears the crest onto the contact edge.
  const normalScale=1/(Math.hypot(ray.nx/sx,ray.ny/sy) || 1)
  const spread=(ray.depth*normalScale-1.95)/1.65
  const band=Math.max(0,1-spread*spread)**2
  const height=((y+.5)/sy-g.centerY)/(g.size*.25)
  const aperture=Math.exp(-height*height)
  const facing=on?Math.max(0,ray.nx)**2:0
  // Replace the generic rim on the illuminated side. Adding both at once
  // would turn the narrow reflection into a pale, continuous contour.
  const diffuse=rim+innerLip+(on?10*shoulderFalloff*(.24+.76*lightDirection):0)
  const reflection=mix(diffuse,128*band*aperture,facing)
  const oppositeSideDirection=Math.max(0,-ray.nx)**3
  const selectedLeftShoulder=on?20*shoulderFalloff*oppositeSideDirection:0
  const insetTrough=2.6*Math.exp(-(((ray.depth-g.box*.22)/Math.max(1,g.box*.11))**2))
  // Grazing rays at the lit right and lower lip travel back into the
  // surrounding well. Keep the glint under the exterior, off the silhouette.
  const contact=.05*Math.exp(-ray.depth/Math.max(.2,g.box*.025))
  const distance=(a:CapColor,b:CapColor)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2])
  const markInfluence=on?clamp(distance(base,p.fill)/Math.max(1,distance(p.ink,p.fill))):0
  const elevation=clamp(((y+.5)/sy-g.centerY)*2/g.size,-1,1)
  // Return a neutral core to the mark without shifting white toward the
  // dominant wavelength of the backing. Preserve fractional pixel coverage.
  const opacity=on?.90+g.opacity*.04+markInfluence*.055+.046*elevation:.82+g.opacity*.04
  // Upper grazing light returns through the coloured well. Preserve the
  // dominant wavelength rather than adding a second neutral line. The
  // bottom reflection follows the cap size, including its pressed swell.
  const upperReturn=on?Math.max(0,-ray.ny)**2*clamp(1-markInfluence):0
  const underLight=on?32*Math.max(0,ray.ny)**2*Math.exp(-(((ray.depth-g.size/14.4)/(g.size/24))**2)):0
  const dominant=Math.max(p.fill[0],p.fill[1],p.fill[2])
  const shade=(c:number,i:number)=>{
    const tint=dominant>0?mix(1,p.fill[i]!/dominant,upperReturn):1
    const reflected=reflection*tint+underLight+selectedLeftShoulder-insetTrough
    return clamp(mix(c,p.surface[i]!,on&&p.fill[i]===dominant?.025+.017*markInfluence:.055)*(opacity-.035*shoulder-contact)+
      reflected*g.rim*p.edge[i]!/255,0,255)
  }
  return [shade(base[0],0),shade(base[1],1),shade(base[2],2),255*coverage]
}
export function capGeometry(box:number,held:number,circle:boolean,strength:number,edge=.22,opacity=.94):CapGeometry{
  const size=box*1.2*(1+.18*clamp(held))
  return {box,centerX:box*.9,centerY:box*.9,size,radius:size*(circle?.5:.3),strength,rim:clamp(.75+edge),opacity:clamp(opacity)}
}
/** A new publication must prove that old pixels were actually removed
 * before any write. A no-op clear cannot borrow a previous exact frame. */
export function clearedCapRaster(ctx:CanvasRenderingContext2D){
  const {width,height}=ctx.canvas
  if(!(width>0&&height>0)||width*height>20_000||ctx.isContextLost?.())return false
  ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,width,height)
  const pixels=ctx.getImageData(0,0,width,height).data
  return pixels.length===width*height*4&&pixels.every(value=>value===0)&&!ctx.isContextLost?.()
}
function paintBacking(ctx:CanvasRenderingContext2D,g:CapGeometry,p:CapPalette,on:boolean,mixed:boolean,circle:boolean,sx:number,sy:number){
  if(!clearedCapRaster(ctx))return null
  ctx.setTransform(sx,0,0,sy,0,0)
  const b=g.box,cx=g.centerX,cy=g.centerY
  ctx.beginPath();ctx.roundRect(cx-b/2,cy-b/2,b,b,b*(circle?.5:.3));ctx.fillStyle=color(on?p.fill:p.well);ctx.fill()
  const blank=ctx.getImageData(0,0,ctx.canvas.width,ctx.canvas.height)
  const middle=(Math.floor(cy*sy)*blank.width+Math.floor(cx*sx))*4,expected=on?p.fill:p.well
  if(blank.data[middle+3]!==255||[0,1,2].some(i=>Math.abs(blank.data[middle+i]!-expected[i]!)>4))return null
  if(on){
    ctx.strokeStyle=color(p.ink);ctx.lineWidth=b*.13;ctx.lineCap='round';ctx.lineJoin='round';ctx.beginPath()
    if(mixed){ctx.moveTo(cx-b*.25,cy);ctx.lineTo(cx+b*.25,cy)}
    else{ctx.moveTo(cx-b*.27,cy+b*.02);ctx.lineTo(cx-b*.08,cy+b*.2);ctx.lineTo(cx+b*.29,cy-b*.2)}
    ctx.stroke()
  }
  return {blank,source:ctx.getImageData(0,0,ctx.canvas.width,ctx.canvas.height)}
}
/** A checked cap cannot qualify from its fill alone: prove a real source
 * glyph changed the refracted output, then read back the actual final pixels. */
export function paintReferenceCheckbox(ctx:CanvasRenderingContext2D,backing:CanvasRenderingContext2D,g:CapGeometry,p:CapPalette,on:boolean,mixed:boolean,circle:boolean,sx:number,sy:number){
  const w=ctx.canvas.width,h=ctx.canvas.height
  if(!(w>0&&h>0&&sx>0&&sy>0)||w*h>20_000||backing.canvas.width!==w||backing.canvas.height!==h||
    ctx.isContextLost?.()||backing.isContextLost?.()||typeof backing.roundRect!=='function')return false
  const painted=paintBacking(backing,g,p,on,mixed,circle,sx,sy)
  if(!painted)return false
  const {blank,source}=painted,out=ctx.createImageData(w,h)
  let glyph=-1,body=-1
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=(y*w+x)*4,pixel=shadeCap(source,x,y,sx,sy,g,p,on)
    out.data.set(pixel,i)
    if(pixel[3]>245&&body<0&&Math.hypot((x+.5)/sx-g.centerX,(y+.5)/sy-g.centerY)<g.box*.28)body=i
    if(on&&pixel[3]>245&&glyph<0){
      const base=shadeCap(blank,x,y,sx,sy,g,p,on)
      // Real mark witness, not a white rim or solid checked pigment.
      if(Math.max(...[0,1,2].map(c=>Math.abs(pixel[c]!-base[c]!)))>=80)glyph=i
    }
  }
  if(body<0||on&&glyph<0)return false
  if(!clearedCapRaster(ctx))return false
  ctx.putImageData(out,0,0)
  const actual=ctx.getImageData(0,0,w,h).data
  // Quantized premultiplication makes RGB unreliable at low alpha; require
  // the exact full alpha footprint and all near-opaque RGB, not just two
  // selected witness points. This also rejects partial/no-op frame writes.
  if(ctx.isContextLost?.()||actual.length!==out.data.length)return false
  for(let i=0;i<actual.length;i+=4){
    const alpha=out.data[i+3]!
    if(Math.abs(actual[i+3]!-alpha)>1)return false
    if(alpha>245&&[0,1,2].some(c=>Math.abs(actual[i+c]!-out.data[i+c]!)>4))return false
  }
  return actual[body+3]!>245&&(!on||actual[glyph+3]!>245)
}
