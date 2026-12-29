import { useId,useLayoutEffect,useMemo,useRef,useState,type KeyboardEvent,type PointerEvent,type ReactNode } from 'react'
import { PrismOpticalSurface,type PrismOpticalScene } from './PrismOpticalSurface'
import type { OpticalSettings } from './prismOpticalSurfaceMath'
import { drawSegmentMaterial,calibratedSegmentPalette,nextSegmentRect,readSegmentPalette,type SegmentRect } from './segmentedTabsMaterial'
import {freshLocalIntersection,readCalibratedLocalContent,localOpticalTheme,localOpticalViewport} from './localOpticalViewport'
import './prism-segmented-tabs.css'

type SegmentTab={key:string;label:string;panel:ReactNode;disabled?:boolean;icon?:ReactNode}
export interface PrismTabsProps {
  label:string;selected:string;tabs:readonly SegmentTab[];onSelectionChange:(key:string)=>void;
  orientation?:'horizontal'|'vertical';size?:'sm'|'md'|'lg';scene?:PrismOpticalScene|null;owner?:object
}
type Role={signal:AbortSignal;settings:OpticalSettings;strength:number;saturation:number;current:()=>boolean}
const hex=(v:string):[number,number,number]|null=>{
  const m=/^#([0-9a-f]{6})$/i.exec(v.trim())
  return m?.[1]?[parseInt(m[1].slice(0,2),16),parseInt(m[1].slice(2,4),16),parseInt(m[1].slice(4,6),16)]:null
}
export function readSegmentRole(root:HTMLElement,host:HTMLElement=root){
  const d=root.dataset,css=getComputedStyle(host),role=readCalibratedLocalContent(root,host)
  const light=localOpticalTheme(d.theme)
  if(!role||!light)return null
  const pigments=['--segmented-track-surface','--kp-segment-track','--setting-switch-track-off',
    '--surface-2','--segmented-lens-surface','--kp-segment-lens','--segmented-edge','--kp-segment-edge']
    .map(name=>css.getPropertyValue(name).trim())
  // Never replace an authored but unsupported pigment with a fallback tint.
  const tint=hex(pigments.slice(0,4).find(Boolean)??'')
  if(!tint)return null
  const strength=.4+.6*role.edge
  const calibratedSlate=calibratedSegmentPalette(root,css)
  const settings:OpticalSettings={material:calibratedSlate?'frosted':'hybrid',edgeFamily:'tabs',light,
    profile:calibratedSlate?'neutral-tabs-dark':undefined,
    tint:calibratedSlate?[45,46,49]:tint,strength,
    frost:Math.min(8,role.blur*.36),tintAmount:calibratedSlate?role.opacity*.8:Math.min(.5,role.opacity*.32)}
  return {settings,strength,saturation:role.saturation,key:JSON.stringify([settings,role,d.theme,d.materialTier,d.motion,d.mode,d.prismAppearanceChoice,pigments])}
}
function useSegmentRole(strip:HTMLDivElement|null){
  const [role,setRole]=useState<Role|null>(null)
  useLayoutEffect(()=>{
    if(!strip||typeof matchMedia!=='function'||typeof MutationObserver!=='function'){setRole(null);return}
    const root=strip.ownerDocument.documentElement,media=matchMedia('(forced-colors: active), (prefers-contrast: more), (prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (hover: none), (pointer: coarse)')
    const chain=new Set<Node>(),bind=()=>{chain.clear();for(let n:Node|null=strip;n;n=n.parentNode)chain.add(n)}
    bind()
    let live=true,controller:AbortController|null=null,queued=false
    const relevant=(records:MutationRecord[])=>records.some(r=>r.type==='attributes'?chain.has(r.target):Array.from(r.removedNodes).some(n=>chain.has(n)))
    const policy=()=>!media.matches&&strip.isConnected?readSegmentRole(root,strip):null
    const retire=()=>{controller?.abort();controller=null}
    const queue=()=>{if(live&&!queued){queued=true;queueMicrotask(()=>{queued=false;refresh()})}}
    const refresh=()=>{
      if(!live)return
      retire();bind()
      const value=policy()
      if(!value){setRole(null);return}
      const owner=new AbortController();controller=owner
      const current=()=>{
        if(!live||controller!==owner||owner.signal.aborted)return false
        if(relevant(observer.takeRecords())||policy()?.key!==value.key){retire();queue();return false}
        return true
      }
      setRole({signal:owner.signal,current,settings:value.settings,strength:value.strength,saturation:value.saturation})
    }
    const observer=new MutationObserver(records=>{if(relevant(records)){retire();queue()}})
    observer.observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['style','class','data-theme','data-prism-appearance-choice','data-material-tier','data-material-style',
      'data-material-capability','data-material-accessibility-fallback','data-transparency','data-prism-content-tier','data-motion','data-mode','dir']})
    const changed=()=>{retire();queue()}
    media.addEventListener('change',changed);refresh()
    return()=>{live=false;retire();observer.disconnect();media.removeEventListener('change',changed)}
  },[strip])
  return role
}
function useSegmentScene(strip:HTMLDivElement|null,scene:PrismOpticalScene|null|undefined,role:Role|null){
  const [lease,setLease]=useState<PrismOpticalScene|null>(null)
  const retired=useRef(new WeakSet<AbortSignal>())
  useLayoutEffect(()=>{
    const owner=strip?.closest<HTMLElement>('[data-kp-tabs-backdrop]'),source=scene?.source
    if(!strip||!owner||!scene||!role||!(source instanceof HTMLCanvasElement)||
      source.closest('[data-kp-tabs-backdrop]')!==owner||!owner.contains(source)||strip.contains(source)||
      !(scene.signal instanceof AbortSignal)||scene.signal.aborted||retired.current.has(scene.signal)||!role.current()){
      setLease(null);return
    }
    const controller=new AbortController(),ancestry=new Set<Node>()
    for(const item of [strip,source,owner])for(let node:Node|null=item;node;node=node.parentNode)ancestry.add(node)
    let live=true
    const retire=(sourceRetired=false)=>{
      if(sourceRetired)retired.current.add(scene.signal)
      controller.abort();if(live)setLease(null);return false
    }
    const removed=(records:MutationRecord[])=>records.some(record=>record.type==='childList'
      ?Array.from(record.removedNodes).some(node=>ancestry.has(node)):ancestry.has(record.target))
    const current=()=>{
      if(!live||controller.signal.aborted||!role.current())return false
      if(removed(observer.takeRecords())||!strip.isConnected||!source.isConnected||strip.closest('[data-kp-tabs-backdrop]')!==owner||
        source.closest('[data-kp-tabs-backdrop]')!==owner||scene.signal.aborted)return retire(true)
      try{if(!scene.isCurrent())return retire(true)}catch{return retire(true)}
      return true
    }
    const observer=new MutationObserver(records=>{if(removed(records))retire(true);else current()})
    observer.observe(owner.ownerDocument,{childList:true,subtree:true,attributes:true,attributeFilter:['data-kp-tabs-backdrop']})
    const roleLost=()=>retire(),sourceLost=()=>retire(true)
    role.signal.addEventListener('abort',roleLost);scene.signal.addEventListener('abort',sourceLost)
    const next={source,bounds:scene.bounds,revision:scene.revision,getBounds:scene.getBounds,signal:controller.signal,isCurrent:current}
    setLease(current()?next:null)
    return()=>{
      live=false;if(removed(observer.takeRecords()))retired.current.add(scene.signal)
      controller.abort();observer.disconnect();role.signal.removeEventListener('abort',roleLost);scene.signal.removeEventListener('abort',sourceLost)
    }
  },[strip,scene,role])
  return strip&&scene&&role?lease:null
}
const same=(a:SegmentRect,b:SegmentRect)=>a.left===b.left&&a.top===b.top&&a.width===b.width&&a.height===b.height
const close=(a:number,b:number)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=.25

function SegmentOpticalLayer({strip,selected,role,scene,requestedScene}:{
  strip:HTMLDivElement;selected:string|null;role:Role;scene:PrismOpticalScene|null;requestedScene:boolean
}){
  const outputRef=useRef<HTMLCanvasElement>(null),lost=useRef<HTMLCanvasElement|null>(null)
  const simulation=useRef<SegmentRect|null>(null)
  const [outerReady,setOuterReady]=useState(false)
  const clear=()=>{strip.removeAttribute('data-kp-segments-ready');strip.removeAttribute('data-kp-segments-source')}
  const outerChanged=(ready:boolean)=>{if(!ready){clear();outputRef.current?.removeAttribute('data-segment-presented')}setOuterReady(ready)}
  useLayoutEffect(()=>{
    const canvas=outputRef.current
    if(!canvas||typeof IntersectionObserver!=='function')return
    let disposed=false,intersection:IntersectionObserverEntry|null=null,frame=0,last=0
    let context:CanvasRenderingContext2D|null=null,palette:ReturnType<typeof readSegmentPalette>=null
    let sx=1,sy=1,w=0,h=0,radius=24,light=0
    const active=()=>{
      const matches=strip.querySelectorAll<HTMLButtonElement>('button[role="tab"][aria-selected="true"]:not([disabled])')
      const button=matches.length===1?matches[0]:null
      return button?.dataset.segmentKey===selected?button.querySelector<HTMLElement>('.kp-segment-visible'):null
    }
    const exactActive=active()
    const target=()=>{
      if(!exactActive||active()!==exactActive||!exactActive.isConnected)return null
      const rect=strip.getBoundingClientRect(),inner=exactActive.getBoundingClientRect(),c=canvas.getBoundingClientRect()
      if(!inner||!(rect.width>0&&rect.height>0&&inner.width>0&&inner.height>0&&c.width>0&&c.height>0)||
        !close(rect.left,c.left)||!close(rect.top,c.top)||!close(rect.width,c.width)||!close(rect.height,c.height)||
        inner.left<rect.left-.25||inner.top<rect.top-.25||inner.right>rect.right+.25||inner.bottom>rect.bottom+.25)return null
      return {left:inner.left-rect.left,top:inner.top-rect.top,width:inner.width,height:inner.height}
    }
    const allowed=()=>!disposed&&localOpticalViewport(strip,intersection)&&strip.isConnected&&canvas.parentElement===strip&&canvas.isConnected&&
      role.current()&&lost.current!==canvas&&!context?.isContextLost?.()&&(!requestedScene||!!(scene&&outerReady&&!scene.signal.aborted&&scene.isCurrent()))
    const stop=()=>{cancelAnimationFrame(frame);frame=0;clear();canvas.removeAttribute('data-segment-presented')}
    const draw=(now:number)=>{
      frame=0
      if(!allowed()||!context||!palette){stop();return}
      const rect=strip.getBoundingClientRect(),end=target()
      if(!end||!close(rect.width,w)||!close(rect.height,h)){stop();return}
      const elapsed=last?now-last:0;last=now
      const moving=simulation.current&&!same(simulation.current,end)
      const goal=palette.calibratedStockInset&&(moving||exactActive?.parentElement?.matches(':active'))?1:0
      light=goal+(light-goal)*Math.exp(-elapsed/(goal?55:145))
      if(Math.abs(light-goal)<.006)light=goal
      palette.travel=light
      simulation.current=simulation.current?nextSegmentRect(simulation.current,end,elapsed):end
      let external:ImageData|undefined
      if(requestedScene){
        const outer=strip.querySelector<HTMLCanvasElement>('canvas.kp-segment-outer-canvas[data-optical-ready]')
        const b=outer?.getBoundingClientRect()
        if(!outer||outer.parentElement!==strip||!b||!close(b.left,rect.left)||!close(b.top,rect.top)||!close(b.width,w)||!close(b.height,h)||
          outer.width!==canvas.width||outer.height!==canvas.height){stop();return}
        try{
          const ctx=outer.getContext('2d',{willReadFrequently:true})
          if(!ctx||ctx.isContextLost?.()){stop();return}
          external=ctx.getImageData(0,0,outer.width,outer.height)
        }catch{stop();return}
      }
      try{
        if(!drawSegmentMaterial(context,sx,sy,w,h,radius,palette,simulation.current,role.strength,external,role.saturation)||!allowed()||!target()){stop();return}
        canvas.setAttribute('data-segment-presented','')
        const css=getComputedStyle(canvas)
        if(css.display==='none'||css.visibility!=='visible'||css.opacity!==''&&Number(css.opacity)<=0){stop();return}
        strip.setAttribute('data-kp-segments-ready','')
        strip.setAttribute('data-kp-segments-source',external?'owned-scene':'local-track')
      }catch{stop();return}
      if(!same(simulation.current,end)||light!==goal||moving)frame=requestAnimationFrame(draw)
    }
    const wake=()=>{
      if(!frame&&palette?.calibratedStockInset&&allowed()){last=performance.now();frame=requestAnimationFrame(draw)}
    }
    const refresh=()=>{
      stop()
      if(!allowed()||!target())return
      try{
        const r=strip.getBoundingClientRect();w=r.width;h=r.height
        radius=parseFloat(getComputedStyle(strip).borderTopLeftRadius)||h/2
        let pw=Math.floor(w*Math.max(1,Math.min(2,window.devicePixelRatio||1))),ph=Math.floor(h*Math.max(1,Math.min(2,window.devicePixelRatio||1)))
        if(requestedScene){
          const outer=strip.querySelector<HTMLCanvasElement>('canvas.kp-segment-outer-canvas[data-optical-ready]')
          if(!outer||outer.parentElement!==strip)return
          pw=outer.width;ph=outer.height
        }
        if(pw<=0||ph<=0||pw*ph>180_000)return
        sx=pw/w;sy=ph/h
        if(canvas.width!==pw)canvas.width=pw;if(canvas.height!==ph)canvas.height=ph
        context=canvas.getContext('2d',{willReadFrequently:true})
        if(!context||context.canvas!==canvas)return
        if(context.isContextLost?.()){lost.current=canvas;return}
        const probe=document.createElement('canvas');probe.width=probe.height=1
        const p=probe.getContext('2d',{willReadFrequently:true})
        palette=p?readSegmentPalette(strip,p):null
        if(!palette)return
        last=performance.now();draw(last)
      }catch{stop()}
    }
    const invalidateGeometry=()=>{stop();intersection=null;if(!disposed&&strip.isConnected)io.restart()}
    const io=freshLocalIntersection(strip,entry=>{intersection=entry;refresh()})
    io.restart()
    const resize=typeof ResizeObserver==='function'?new ResizeObserver(invalidateGeometry):null
    resize?.observe(strip);if(exactActive)resize?.observe(exactActive)
    const ownerObserver=typeof MutationObserver==='function'?new MutationObserver(records=>{
      if(records.some(r=>Array.from(r.removedNodes).some(n=>n===canvas||n===exactActive||n instanceof Element&&!!exactActive&&n.contains(exactActive))))invalidateGeometry()
    }):null
    ownerObserver?.observe(strip,{childList:true,subtree:true})
    const onLost=()=>{lost.current=canvas;stop()}
    const onRestored=()=>{if(lost.current===canvas)lost.current=null;context=null;invalidateGeometry()}
    strip.addEventListener('pointerdown',wake)
    window.addEventListener('pointerup',wake,true)
    window.addEventListener('pointercancel',wake,true)
    role.signal.addEventListener('abort',stop);scene?.signal.addEventListener('abort',stop)
    canvas.addEventListener('contextlost',onLost);canvas.addEventListener('contextrestored',onRestored)
    window.addEventListener('resize',invalidateGeometry);document.addEventListener('scroll',invalidateGeometry,true)
    document.addEventListener('visibilitychange',invalidateGeometry);window.visualViewport?.addEventListener('resize',invalidateGeometry)
    window.visualViewport?.addEventListener('scroll',invalidateGeometry)
    return()=>{
      disposed=true;stop();io.dispose();resize?.disconnect();ownerObserver?.disconnect()
      strip.removeEventListener('pointerdown',wake)
      window.removeEventListener('pointerup',wake,true)
      window.removeEventListener('pointercancel',wake,true)
      role.signal.removeEventListener('abort',stop);scene?.signal.removeEventListener('abort',stop)
      canvas.removeEventListener('contextlost',onLost);canvas.removeEventListener('contextrestored',onRestored)
      window.removeEventListener('resize',invalidateGeometry);document.removeEventListener('scroll',invalidateGeometry,true)
      document.removeEventListener('visibilitychange',invalidateGeometry);window.visualViewport?.removeEventListener('resize',invalidateGeometry)
      window.visualViewport?.removeEventListener('scroll',invalidateGeometry)
    }
  },[strip,selected,role,scene,requestedScene,outerReady])
  return <>
    {scene&&<PrismOpticalSurface className="kp-segment-outer-canvas" scene={scene} radius={strip.closest('[data-orientation="vertical"]')?20:999} {...role.settings} onReadyChange={outerChanged}/>}
    <canvas ref={outputRef} className="kp-segment-lens-canvas" aria-hidden="true"/>
  </>
}

export type SegmentDragRequest={requested:string}
export function crossSegmentDrag(drag:SegmentDragRequest,key:string){
  if(drag.requested===key)return false
  drag.requested=key
  return true
}
type PointerFence={id:number;ended:boolean;startedAt?:number}
type SegmentDrag={id:number;owner:HTMLDivElement;x:number;y:number;requested:string;active:boolean;publication:object;startedAt:number}
/** A captured physical drag owns only the ensuing pointer click, not keyboard,
 * programmatic or another concurrently held pointer. */
export function suppressSegmentPointerClick(fence:PointerFence|null,detail:number,trusted:boolean,pointerId:number|undefined,eventTime?:number){
  return !!fence&&trusted&&detail>0&&(fence.startedAt===undefined||eventTime===undefined||eventTime>=fence.startedAt)&&(pointerId===undefined?fence.ended:pointerId===fence.id)
}
/** Exact committed parent occurrence; selection itself is deliberately not a
 * dependency, because controlled A→B→A remains one trusted drag. Callback or
 * caller-owner changes, however, revoke the captured occurrence immediately. */
export function useSegmentDragOwnership(strip:HTMLDivElement|null,signature:string,orientation:'horizontal'|'vertical',owner:object|undefined,onSelectionChange:(key:string)=>void){
  const publication=useMemo(()=>({}),[strip,signature,orientation,owner,onSelectionChange])
  const currentPublication=useRef<object|null>(null)
  const drag=useRef<SegmentDrag|null>(null),suppressClick=useRef<PointerFence|null>(null)
  const expiry=useRef<ReturnType<typeof setTimeout>|null>(null)
  const clearFence=()=>{if(expiry.current!==null){clearTimeout(expiry.current);expiry.current=null}suppressClick.current=null}
  const endFence=(fence:PointerFence)=>{
    if(suppressClick.current!==fence)return
    fence.ended=true
    if(expiry.current!==null)clearTimeout(expiry.current)
    // A pointerless click is attributable only during the release event's
    // task, never to an unrelated later trusted accessibility/mouse click.
    expiry.current=setTimeout(()=>{expiry.current=null;if(suppressClick.current===fence)suppressClick.current=null},0)
  }
  const retireDrag=(end=false)=>{
    const d=drag.current;drag.current=null
    if(!d?.active)return
    if(suppressClick.current?.id!==d.id||suppressClick.current.startedAt!==d.startedAt){clearFence();suppressClick.current={id:d.id,ended:false,startedAt:d.startedAt}}
    if(end&&suppressClick.current)endFence(suppressClick.current)
    try{if(d.owner.hasPointerCapture?.(d.id))d.owner.releasePointerCapture(d.id)}catch{/* exact capture already replaced */}
  }
  useLayoutEffect(()=>{
    currentPublication.current=publication
    return()=>{currentPublication.current=null;retireDrag()}
  },[publication])
  const endOwnedPointer=(event:Pick<globalThis.PointerEvent,'isTrusted'|'pointerId'|'timeStamp'|'type'|'target'>)=>{
    if(!event.isTrusted)return
    const d=drag.current
    // A press may leave the strip before horizontal capture; its eventual
    // release outside must not strand an inactive drag and block a new press.
    // Captured in-strip pointerup remains with the native component handler.
    if(d?.id===event.pointerId&&event.timeStamp>=d.startedAt&&(!d.active||event.type==='pointercancel'||
      !d.owner.isConnected||!(event.target instanceof Node)||!d.owner.contains(event.target)))retireDrag(true)
    const fence=suppressClick.current
    if(fence?.id===event.pointerId&&event.timeStamp>=(fence.startedAt??-Infinity))endFence(fence)
  }
  useLayoutEffect(()=>{
    const blur=()=>{retireDrag(true);if(suppressClick.current)endFence(suppressClick.current)}
    window.addEventListener('pointerup',endOwnedPointer,true);window.addEventListener('pointercancel',endOwnedPointer,true);window.addEventListener('blur',blur)
    return()=>{retireDrag(true);clearFence();window.removeEventListener('pointerup',endOwnedPointer,true);window.removeEventListener('pointercancel',endOwnedPointer,true);window.removeEventListener('blur',blur)}
  },[])
  return {publication,current:()=>currentPublication.current===publication,drag,suppressClick,clearFence,retireDrag,endFence,endOwnedPointer}
}
/** True tablist/panel semantics remain distinct from a form radio group. */
export function PrismSegmentedTabs({label,selected,tabs,onSelectionChange,orientation='horizontal',size='md',scene,owner}:PrismTabsProps){
  const id=useId(),refs=useRef(new Map<string,HTMLButtonElement>())
  const [strip,setStrip]=useState<HTMLDivElement|null>(null)
  const chosen=tabs.find(tab=>tab.key===selected&&!tab.disabled),allowed=tabs.filter(tab=>!tab.disabled)
  const tabStop=chosen??allowed[0]
  const role=useSegmentRole(strip),exactScene=useSegmentScene(strip,scene,role)
  const signature=JSON.stringify(tabs.map(tab=>[tab.key,Boolean(tab.disabled)]))
  const {publication,current,drag,suppressClick,clearFence,retireDrag}=useSegmentDragOwnership(strip,signature,orientation,owner,onSelectionChange)
  const move=(event:KeyboardEvent<HTMLButtonElement>,key:string)=>{
    if(!current()||event.defaultPrevented||event.nativeEvent.isComposing||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return
    const rtl=getComputedStyle(event.currentTarget).direction==='rtl'
    const prior=orientation==='vertical'?'ArrowUp':rtl?'ArrowRight':'ArrowLeft'
    const next=orientation==='vertical'?'ArrowDown':rtl?'ArrowLeft':'ArrowRight'
    const index=allowed.findIndex(tab=>tab.key===key)
    if(index<0)return
    let target:SegmentTab|undefined
    if(event.key===prior)target=allowed[(index+allowed.length-1)%allowed.length]
    if(event.key===next)target=allowed[(index+1)%allowed.length]
    if(event.key==='Home')target=allowed[0]
    if(event.key==='End')target=allowed.at(-1)
    if(!target)return
    event.preventDefault();refs.current.get(target.key)?.focus()
    if(current()&&selected!==target.key)onSelectionChange(target.key)
  }
  // The actual native buttons keep click and keyboard ownership. Only a
  // distinct trusted horizontal drag takes over, after movement intent.
  const press=(event:PointerEvent<HTMLDivElement>)=>{
    if(!current()||!event.isTrusted||!event.isPrimary||event.button!==0||drag.current)return
    const fence=suppressClick.current
    if(fence&&!fence.ended&&fence.id!==event.pointerId)return
    // A genuine new primary down, even with a reused pointer ID, is a new
    // occurrence; it cannot inherit the prior drag's click suppression.
    clearFence()
    if(orientation!=='horizontal')return
    const button=(event.target as Element).closest<HTMLButtonElement>('button[role=tab]')
    if(!button||button.disabled||button.parentElement!==event.currentTarget)return
    drag.current={id:event.pointerId,owner:event.currentTarget,x:event.clientX,y:event.clientY,requested:chosen?.key??button.dataset.segmentKey??'',active:false,publication,startedAt:event.timeStamp}
  }
  const pull=(event:PointerEvent<HTMLDivElement>)=>{
    const d=drag.current
    if(!d||!current()||d.publication!==publication||d.id!==event.pointerId||d.owner!==event.currentTarget||event.timeStamp<d.startedAt||!event.isTrusted)return
    if(!d.active){
      const dx=Math.abs(event.clientX-d.x),dy=Math.abs(event.clientY-d.y)
      if(dy>=6&&dy>dx){drag.current=null;return}
      if(dx<6||dx<=dy)return
      try{d.owner.setPointerCapture(event.pointerId);d.active=true;suppressClick.current={id:d.id,ended:false,startedAt:d.startedAt}}catch{drag.current=null;return}
    }
    if(!current()||drag.current!==d)return
    if(!d.owner.hasPointerCapture?.(d.id)){retireDrag();return}
    event.preventDefault()
    const physical=d.owner.ownerDocument.elementFromPoint?.(event.clientX,event.clientY)
    const hit=allowed.find(tab=>{
      const button=refs.current.get(tab.key),r=button?.getBoundingClientRect()
      return !!button&&button.isConnected&&button.parentElement===d.owner&&!button.disabled&&!!physical&&button.contains(physical)&&
        !!r&&r.width>0&&r.height>0&&event.clientX>=r.left&&event.clientX<r.right&&event.clientY>=r.top&&event.clientY<r.bottom
    })
    // The last physically crossed key, not a delayed controlled React prop,
    // owns this occurrence. A→B→A must emit B then A exactly once.
    if(hit&&current()&&drag.current===d&&crossSegmentDrag(d,hit.key))onSelectionChange(hit.key)
  }
  const finish=(event:PointerEvent<HTMLDivElement>,cancel=false)=>{
    const d=drag.current
    if(!d||!current()||d.publication!==publication||d.id!==event.pointerId||d.owner!==event.currentTarget||event.timeStamp<d.startedAt||!event.isTrusted)return
    retireDrag(event.type!=='lostpointercapture')
    if(d.active&&!cancel){
      const button=refs.current.get(d.requested)
      if(button?.isConnected&&button.parentElement===d.owner&&!button.disabled)button.focus({preventScroll:true})
    }
  }
  return <div className="kp-tabs kp-stock-tabs" data-orientation={orientation} data-segment-size={size}>
    <div ref={setStrip} className="kp-tabs-strip kp-stock-segments" role="tablist" aria-label={label} aria-orientation={orientation}
      onPointerDown={press} onPointerMove={pull} onPointerUp={event=>finish(event)} onPointerCancel={event=>finish(event,true)}
      onLostPointerCapture={event=>finish(event,true)} onClickCapture={event=>{
        const native=event.nativeEvent as MouseEvent&{pointerId?:number}
        if(suppressSegmentPointerClick(suppressClick.current,event.detail,event.isTrusted,native.pointerId,event.timeStamp)){
          clearFence();event.preventDefault();event.stopPropagation()
        }
      }}>
      {strip&&role&&chosen&&<SegmentOpticalLayer strip={strip} selected={chosen.key} role={role} scene={exactScene} requestedScene={!!scene}/>}
      {tabs.map((tab,index)=><button key={tab.key} type="button" role="tab" className="kp-stock-tab" data-segment-key={tab.key}
        id={`${id}-tab-${index}`} aria-selected={chosen?.key===tab.key} aria-controls={`${id}-panel-${index}`}
        tabIndex={tabStop?.key===tab.key?0:-1} disabled={tab.disabled}
        ref={element=>{if(element)refs.current.set(tab.key,element);else refs.current.delete(tab.key)}}
        onClick={()=>{if(current()&&!tab.disabled&&chosen?.key!==tab.key)onSelectionChange(tab.key)}} onKeyDown={event=>move(event,tab.key)}>
        <span className="kp-segment-visible">{tab.icon&&<span className="kp-segment-icon" aria-hidden="true">{tab.icon}</span>}<span>{tab.label}</span></span>
      </button>)}
    </div>
    {tabs.map((tab,index)=><div key={tab.key} role="tabpanel" id={`${id}-panel-${index}`} aria-labelledby={`${id}-tab-${index}`} tabIndex={0}
      hidden={chosen?.key!==tab.key}>{tab.panel}</div>)}
  </div>
}
