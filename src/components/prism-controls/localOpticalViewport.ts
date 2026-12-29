import {defaultSpatialMaterial,defaultMaterialEnvironment,resolveMaterial} from '../../lib/material'
/** Static local optical paint must have a current fully visible geometry
 * witness. A partial/older IntersectionObserver entry cannot authorize it. */
export function latestLocalIntersection(entries:readonly IntersectionObserverEntry[],target:Element){
  let latest:IntersectionObserverEntry|null=null
  for(const entry of entries)if(entry.target===target&&Number.isFinite(entry.time)&&(!latest||entry.time>=latest.time))latest=entry
  return latest
}
type LocalObserver=Pick<IntersectionObserver,'observe'|'disconnect'>
/** A fresh observer occurrence fences queued callbacks after a reposition or
 * owner change. Reusing the same observer cannot establish a fresh witness. */
export function freshLocalIntersection(target:Element,onEntry:(entry:IntersectionObserverEntry)=>void,
  make:(callback:(entries:IntersectionObserverEntry[])=>void)=>LocalObserver=callback=>new IntersectionObserver(callback,{threshold:[0,1]})){
  let active:LocalObserver|null=null,epoch=0,live=true
  const restart=()=>{
    if(!live)return
    const generation=++epoch;active?.disconnect()
    let time=-Infinity
    active=make(entries=>{
      if(!live||generation!==epoch)return
      const latest=latestLocalIntersection(entries,target)
      if(!latest||latest.time<time)return
      time=latest.time;onEntry(latest)
    })
    active.observe(target)
  }
  const dispose=()=>{live=false;epoch++;active?.disconnect();active=null}
  return {restart,dispose}
}
const same=(a:DOMRectReadOnly,b:DOMRectReadOnly)=>[a.left-b.left,a.top-b.top,a.width-b.width,a.height-b.height].every(v=>Number.isFinite(v)&&Math.abs(v)<=.25)
export function localOpticalViewport(owner:HTMLElement,entry:IntersectionObserverEntry|null,allowOwnUnpainted=false){
  const rect=owner.getBoundingClientRect()
  if(!owner.isConnected||!entry||entry.target!==owner||!entry.isIntersecting||entry.intersectionRatio!==1||!same(rect,entry.boundingClientRect)||!same(rect,entry.intersectionRect)||
    !(rect.width>0&&rect.height>0)||owner.ownerDocument.visibilityState==='hidden')return false
  const view=owner.ownerDocument.defaultView
  if(!view)return false
  const viewport=view.visualViewport,left=viewport?.offsetLeft??0,top=viewport?.offsetTop??0
  const right=left+(viewport?.width??view.innerWidth),bottom=top+(viewport?.height??view.innerHeight)
  if(![left,top,right,bottom,rect.left,rect.top,rect.right,rect.bottom].every(Number.isFinite)||rect.left<left||rect.top<top||rect.right>right||rect.bottom>bottom)return false
  for(let n:HTMLElement|null=owner;n;n=n.parentElement){
    const css=getComputedStyle(n)
    if(css.display==='none'||css.visibility==='hidden'||css.visibility==='collapse'||css.contentVisibility==='hidden'||
      !(allowOwnUnpainted&&n===owner)&&css.opacity!==''&&Number(css.opacity)<=0||n.inert||n.hidden||css.clipPath&&css.clipPath!=='none'||css.maskImage&&css.maskImage!=='none'||
      css.filter&&css.filter!=='none'||css.perspective&&css.perspective!=='none'||css.scale&&css.scale!=='none'&&css.scale!=='1'||
      css.rotate&&css.rotate!=='none'&&css.rotate!=='0deg')return false
    if(css.transform&&css.transform!=='none'){
      try{const m=new DOMMatrixReadOnly(css.transform);if(!m.is2D||m.a!==1||m.d!==1||m.b!==0||m.c!==0)return false}catch{return false}
    }
    if(n===owner)continue
    const clipX=!!css.overflowX&&css.overflowX!=='visible',clipY=!!css.overflowY&&css.overflowY!=='visible'
    if(!clipX&&!clipY)continue
    const b=n.getBoundingClientRect(),x=b.left+n.clientLeft,y=b.top+n.clientTop
    if(clipX&&(rect.left<x||rect.right>x+n.clientWidth)||clipY&&(rect.top<y||rect.bottom>y+n.clientHeight))return false
  }
  return true
}
export function localOpticalTheme(theme:string|undefined):'dark'|'light'|null{
  return theme==='light'?'light':['dark','midnight','dim','slate','oled'].includes(theme??'')?'dark':null
}
export function localOpticalPolicy(root:HTMLElement){
  const d=root.dataset
  return d.mode==='desktop'&&d.materialTier==='full'&&['full','refined','minimal'].includes(d.motion??'')&&localOpticalTheme(d.theme)!==null&&
    d.materialStyle==='optical'&&d.materialCapability==='backdrop'&&d.materialAccessibilityFallback==='inactive'&&
    d.transparency==='full'&&d.prismContentTier==='full'
}

// The only current calibration is the actual Spatial Full 8px content study
// published by labMaterialForChoice. Dense stock and other/custom material
// parameters must retain native paint rather than receive stock-looking optics.
const calibrated=resolveMaterial({...defaultSpatialMaterial,surfaces:{...defaultSpatialMaterial.surfaces,content:{tier:'full',blur:8}}},defaultMaterialEnvironment)
const contentKeys=['tier','filter','opacity','blur','saturation','tint','edge','highlight','reflection','shadow','elevation','depth','ambient']
  .map(name=>'--material-content-'+name+'-effective')
const normalize=(value:string)=>value.trim().replace(/\s+/g,' ')
export function readCalibratedLocalContent(root:HTMLElement,owner:HTMLElement=root){
  if(!root.isConnected||!owner.isConnected||!root.contains(owner)||!localOpticalPolicy(root))return null
  const css=getComputedStyle(owner)
  if(contentKeys.some(key=>!calibrated.tokens[key]||normalize(css.getPropertyValue(key))!==normalize(calibrated.tokens[key]!)))return null
  return {...calibrated.surfaces.content.effective}
}
