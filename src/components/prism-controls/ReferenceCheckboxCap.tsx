import { controlFallbackMedia } from './opticalControlMedia'
import { useLayoutEffect,useRef,type CSSProperties } from 'react'
import { capGeometry,paintReferenceCheckbox,type CapColor,type CapPalette } from './referenceCheckboxMaterial'
import {defaultSpatialMaterial,defaultMaterialEnvironment,resolveMaterial} from '../../lib/material'

export const referenceCheckboxSizes = { small: 18, medium: 22, large: 28 } as const
export type ReferenceCheckboxSize = keyof typeof referenceCheckboxSizes
export type ReferenceCheckboxShape = 'rounded' | 'circle'
export type ReferenceCheckboxPigment = 'blue' | 'green' | 'orange' | 'pink'
export interface ReferenceCheckboxAppearance {
  size: ReferenceCheckboxSize
  shape: ReferenceCheckboxShape
  study: boolean
  pigment?: ReferenceCheckboxPigment
  optical: boolean
}
type Role={key:string;palette:CapPalette;depth:number;edge:number;opacity:number}
// The local cap is calibrated to the actual existing Full spatial content
// study (including the 8px effective study override). Do not advertise
// support for arbitrary pigment/lighting/blur vectors this renderer has
// not mapped. The native checkbox still follows all custom action colors.
const calibrated=resolveMaterial({...defaultSpatialMaterial,values:{...defaultSpatialMaterial.values,tier:'full'},
  surfaces:{...defaultSpatialMaterial.surfaces,content:{...defaultSpatialMaterial.surfaces.content,tier:'full',blur:8}}},defaultMaterialEnvironment)
export const referenceCheckboxStockVector=Object.freeze(Object.fromEntries(Object.entries(calibrated.tokens)
  .filter(([key])=>key.startsWith('--material-content-')&&key.endsWith('-effective'))))
const hex=(value:string):CapColor|null=>{
  // The comparison pigment declares its opaque white ink as #fff.
  const raw=/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value)?.[1]
  const s=raw?.length===3?raw.split('').map(channel=>channel+channel).join(''):raw
  return s?[parseInt(s.slice(0,2),16),parseInt(s.slice(2,4),16),parseInt(s.slice(4,6),16),255]:null
}
export function readReferenceCheckboxRole(root:HTMLElement,owner:HTMLElement):Role|null{
  const d=root.dataset
  if(d.mode!=='desktop'||d.materialStyle!=='optical'||d.materialCapability!=='backdrop'||d.transparency!=='full'||
    d.materialAccessibilityFallback!=='inactive'||d.prismContentTier!=='full'||!['full','refined','minimal'].includes(d.motion??''))return null
  if(!['dark','midnight','dim','slate','oled','light'].includes(d.theme??''))return null
  const css=getComputedStyle(owner),get=(name:string)=>css.getPropertyValue(name).trim()
  if(!Object.entries(referenceCheckboxStockVector).every(([name,value])=>get(name)===value))return null
  const depth=Number(referenceCheckboxStockVector['--material-content-depth-effective']),
    edge=Number(referenceCheckboxStockVector['--material-content-edge-effective']),
    opacity=Number.parseFloat(referenceCheckboxStockVector['--material-content-opacity-effective']!)
  const fill=hex(get('--role-primary-action')),ink=hex(get('--role-primary-action-ink')),surface=hex(get('--surface-input')),highlight=hex(get('--text-primary'))
  if(!fill||!ink||!surface||!highlight)return null
  const surfaceLuma=surface[0]*.2126+surface[1]*.7152+surface[2]*.0722
  // The stock dark glass well is neutral over its surroundings. Derive its
  // level from the active surface role, while custom Appearance keeps its
  // original tinted well and the action pigment/ink remain untouched.
  const stockDarkGlass=d.prismAppearanceChoice==='spatial-glass'&&d.theme==='slate'&&
    get('--surface-input').toLowerCase()==='#25293a'&&get('--text-primary').toLowerCase()==='#f2f5f9'
  const well:CapColor=stockDarkGlass
    ? [Math.round(surfaceLuma),Math.round(surfaceLuma),Math.round(surfaceLuma),255]
    : [Math.round(surface[0]*.94+highlight[0]*.06),Math.round(surface[1]*.94+highlight[1]*.06),Math.round(surface[2]*.94+highlight[2]*.06),255]
  const palette={fill,ink,surface,edge:highlight,well}
  return {key:JSON.stringify([palette,d.theme,referenceCheckboxStockVector]),palette,depth,edge,opacity}
}
const close=(a:number,b:number)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=.35
const sameBounds=(a:DOMRectReadOnly,b:DOMRectReadOnly)=>[a.left-b.left,a.top-b.top,a.width-b.width,a.height-b.height].every(v=>Number.isFinite(v)&&Math.abs(v)<=.25)
/** Demand the entire visible paint plane including the overhanging cap, not
 * only the native 22px box. Viewport and every clipping ancestor must admit it. */
export function referenceCapFullyVisible(host:HTMLElement,rect:DOMRectReadOnly,intersection:IntersectionObserverEntry|null){
  if(!intersection?.isIntersecting||intersection.target!==host||!sameBounds(rect,intersection.boundingClientRect)||!sameBounds(rect,intersection.intersectionRect)||
    !(rect.width>0&&rect.height>0)||document.visibilityState==='hidden')return false
  const viewport=window.visualViewport
  const left=viewport?.offsetLeft??0,top=viewport?.offsetTop??0,right=left+(viewport?.width??window.innerWidth),bottom=top+(viewport?.height??window.innerHeight)
  if(![left,top,right,bottom,rect.left,rect.top,rect.right,rect.bottom].every(Number.isFinite)||
    rect.left<left||rect.top<top||rect.right>right||rect.bottom>bottom)return false
  for(let element:HTMLElement|null=host;element;element=element.parentElement){
    const css=getComputedStyle(element)
    if(css.display==='none'||css.visibility==='hidden'||css.visibility==='collapse'||css.contentVisibility==='hidden'||
      css.opacity!==''&&Number(css.opacity)<=0||element.inert||element.hidden||
      css.clipPath&&css.clipPath!=='none'||css.maskImage&&css.maskImage!=='none'||
      css.perspective&&css.perspective!=='none')return false
    if(css.filter&&css.filter!=='none')return false
    if(element===host)continue // host has the measured centering translation
    if(css.scale&&css.scale!=='none'&&css.scale!=='1'||css.rotate&&css.rotate!=='none'&&css.rotate!=='0deg')return false
    if(css.transform&&css.transform!=='none'){
      try{const m=new DOMMatrixReadOnly(css.transform);if(!m.is2D||m.a!==1||m.d!==1||m.b!==0||m.c!==0)return false}catch{return false}
    }
    const clipX=!!css.overflowX&&css.overflowX!=='visible',clipY=!!css.overflowY&&css.overflowY!=='visible'
    if(!clipX&&!clipY)continue
    const outer=element.getBoundingClientRect(),x=outer.left+element.clientLeft,y=outer.top+element.clientTop
    if(clipX&&(rect.left<x||rect.right>x+element.clientWidth)||clipY&&(rect.top<y||rect.bottom>y+element.clientHeight))return false
  }
  return true
}

/** Independent observation occurrence, with newest timestamp and last tie.
 * A queued callback from a disconnected observer has no publication right. */
type CapObserver=Pick<IntersectionObserver,'observe'|'disconnect'>
export function freshReferenceCapObserver(target:HTMLElement,onEntry:(entry:IntersectionObserverEntry)=>void,
  make:(callback:(entries:IntersectionObserverEntry[])=>void)=>CapObserver=callback=>new IntersectionObserver(callback,{threshold:[0,1]})){
  let live=true,epoch=0,observer:CapObserver|null=null
  const restart=()=>{
    if(!live)return
    const current=++epoch;observer?.disconnect()
    let last=-Infinity
    observer=make(entries=>{
      if(!live||epoch!==current)return
      let newest:IntersectionObserverEntry|null=null
      for(const entry of entries)if(entry.target===target&&Number.isFinite(entry.time)&&(!newest||entry.time>=newest.time))newest=entry
      if(!newest||newest.time<last)return
      last=newest.time;onEntry(newest)
    })
    observer.observe(target)
  }
  const dispose=()=>{live=false;epoch++;observer?.disconnect();observer=null}
  return {restart,dispose}
}

/** Own local source, local backing box and real mark pixels. Native checkbox
 * remains visible until a current actual canvas and glyph witness is read back. */
export function ReferenceCheckboxCap({appearance,held,checked,mixed}:{appearance:ReferenceCheckboxAppearance;held:boolean;checked:boolean;mixed:boolean}){
  const plane=useRef<HTMLSpanElement>(null),output=useRef<HTMLCanvasElement>(null),lost=useRef<HTMLCanvasElement|null>(null),progress=useRef(held?1:0)
  // Reserve a little extra paint plane for the tapered side rim and contact
  // relief; the native box and its hit target remain unchanged.
  const box=referenceCheckboxSizes[appearance.size],width=box*1.8,height=box*2.6,circle=appearance.shape==='circle'
  useLayoutEffect(()=>{
    const host=plane.current,canvas=output.current,face=host?.parentElement
    if(!host||!canvas||!face||!face.classList.contains('ds-checkbox-box')||!appearance.optical||
      typeof IntersectionObserver!=='function'||typeof MutationObserver!=='function'||typeof matchMedia!=='function')return
    const root=host.ownerDocument.documentElement,chain=new Set<Node>()
    const bindChain=()=>{chain.clear();for(let n:Node|null=host;n;n=n.parentNode)chain.add(n)}
    bindChain()
    const media=matchMedia(controlFallbackMedia(appearance.study))
    const backing=document.createElement('canvas')
    let live=true,intersection:IntersectionObserverEntry|null=null,frame=0,epoch=0,last=0
    const hide=()=>{face.removeAttribute('data-reference-cap-ready');host.dataset.referenceOptical='fallback';canvas.removeAttribute('data-reference-cap-painted')}
    const stop=()=>{epoch++;if(frame)cancelAnimationFrame(frame);frame=0;hide()}
    const current=()=>live&&!media.matches&&lost.current!==canvas&&host.isConnected&&canvas.isConnected&&canvas.parentElement===host&&
      host.parentElement===face&&face.classList.contains('ds-checkbox-box')&&referenceCapFullyVisible(host,host.getBoundingClientRect(),intersection)
    const relevant=(records:MutationRecord[])=>records.some(record=>record.type==='attributes'?chain.has(record.target):
      Array.from(record.removedNodes).some(node=>chain.has(node)||node===canvas))
    const draw=(now:number,owner:number)=>{
      frame=0
      if(relevant(observer.takeRecords())){invalidateGeometry();return}
      if(owner!==epoch||!current()){stop();return}
      const role=readReferenceCheckboxRole(root,face)
      const b=face.getBoundingClientRect(),p=host.getBoundingClientRect(),c=canvas.getBoundingClientRect()
      if(!role||!close(b.width,box)||!close(b.height,box)||!close(p.width,width)||!close(p.height,height)||
        !close(p.left,b.left-(width-box)/2)||!close(p.top,b.top-box*.4)||
        !close(c.left,p.left)||!close(c.top,p.top)||!close(c.width,p.width)||!close(c.height,p.height)){stop();return}
      const target=held?1:0,dt=Math.min(50,Math.max(0,now-last));last=now
      progress.current=target+(progress.current-target)*Math.exp(-dt/42)
      if(Math.abs(progress.current-target)<.008)progress.current=target
      const dpr=Math.max(1,Math.min(2,window.devicePixelRatio||1)),w=Math.max(1,Math.round(width*dpr)),h=Math.max(1,Math.round(height*dpr))
      try{
        const ctx=canvas.getContext('2d',{willReadFrequently:true}),source=backing.getContext('2d',{willReadFrequently:true})
        if(!ctx||!source||ctx.canvas!==canvas||source.canvas!==backing){stop();return}
        if(ctx.isContextLost?.()){lost.current=canvas;stop();return}
        if(canvas.width!==w)canvas.width=w;if(canvas.height!==h)canvas.height=h
        if(backing.width!==w)backing.width=w;if(backing.height!==h)backing.height=h
        const geometry=capGeometry(box,progress.current,circle,.72+.28*role.depth,role.edge,role.opacity/100)
        if(!paintReferenceCheckbox(ctx,source,geometry,role.palette,checked||mixed,mixed,circle,dpr,dpr)||
          owner!==epoch||!current()||readReferenceCheckboxRole(root,face)?.key!==role.key){stop();return}
        if(relevant(observer.takeRecords())){invalidateGeometry();return}
        canvas.setAttribute('data-reference-cap-painted','')
        const css=getComputedStyle(canvas)
        if(!current()||css.display==='none'||css.visibility!=='visible'||css.opacity!==''&&Number(css.opacity)<=0){stop();return}
        host.dataset.referenceOptical='presented';face.setAttribute('data-reference-cap-ready','')
      }catch{stop();return}
      if(progress.current!==target)frame=requestAnimationFrame(t=>draw(t,owner))
    }
    const refresh=()=>{
      stop()
      if(!current())return
      const owner=epoch;last=performance.now();frame=requestAnimationFrame(now=>draw(now,owner))
    }
    const invalidateGeometry=()=>{stop();intersection=null;bindChain();if(live&&host.isConnected)io.restart()}
    const observer=new MutationObserver(records=>{if(relevant(records))invalidateGeometry()})
    observer.observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['style','class','data-theme','data-prism-appearance-choice','data-mode','data-material-tier',
      'data-material-style','data-material-capability','data-material-accessibility-fallback','data-prism-content-tier','data-transparency','data-motion','data-reference-pigment']})
    const io=freshReferenceCapObserver(host,entry=>{intersection=entry;refresh()});io.restart()
    const resize=typeof ResizeObserver==='function'?new ResizeObserver(invalidateGeometry):null;resize?.observe(face);resize?.observe(host)
    const contextLost=()=>{lost.current=canvas;stop()}
    const contextRestored=()=>{if(lost.current===canvas)lost.current=null;invalidateGeometry()}
    canvas.addEventListener('contextlost',contextLost);canvas.addEventListener('contextrestored',contextRestored)
    media.addEventListener('change',invalidateGeometry);window.addEventListener('resize',invalidateGeometry)
    document.addEventListener('scroll',invalidateGeometry,true);document.addEventListener('visibilitychange',invalidateGeometry)
    window.visualViewport?.addEventListener('resize',invalidateGeometry);window.visualViewport?.addEventListener('scroll',invalidateGeometry)
    return()=>{live=false;stop();observer.disconnect();io.dispose();resize?.disconnect();canvas.removeEventListener('contextlost',contextLost)
      canvas.removeEventListener('contextrestored',contextRestored);media.removeEventListener('change',invalidateGeometry);window.removeEventListener('resize',invalidateGeometry)
      document.removeEventListener('scroll',invalidateGeometry,true);document.removeEventListener('visibilitychange',invalidateGeometry)
      window.visualViewport?.removeEventListener('resize',invalidateGeometry);window.visualViewport?.removeEventListener('scroll',invalidateGeometry)}
  },[appearance.optical,appearance.study,box,width,height,circle,held,checked,mixed])
  const style={'--kp-ref-checkbox-cap':width+'px','--kp-ref-checkbox-plane-height':height+'px','--kp-ref-checkbox-plane-top':(-box*.4)+'px'} as CSSProperties
  return <span ref={plane} className="kp-reference-checkbox-cap" aria-hidden="true" style={style}
    data-reference-held={held||undefined} data-reference-optical="fallback">
    <canvas ref={output} className="kp-reference-checkbox-canvas" aria-hidden="true"/>
  </span>
}
