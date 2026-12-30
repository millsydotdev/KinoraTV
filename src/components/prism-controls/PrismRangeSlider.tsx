import { useCallback,useId,useLayoutEffect,useRef,useState,type CSSProperties,type KeyboardEvent,type PointerEvent,type RefObject } from 'react'
import { Icon,type IconName } from '../Icon'
import { drawRangeMaterial,opticalRangeCenter,rangeGrabStart,rangeGrabValue,rangeGeometry,readRangeOptics,readRangePalette } from './prismRangeSliderMaterial'
import {freshLocalIntersection,localOpticalViewport} from './localOpticalViewport'
import './prism-range-slider.css'

const trackSizes={sm:8,md:12,lg:18,xl:26} as const
type RangeSize=keyof typeof trackSizes
export interface PrismSliderProps {
  label?:string;value?:number;min?:number;max?:number;step?:number;valueText?:string;showValue?:boolean;disabled?:boolean;name?:string
  /** Stable semantic occurrence identity. Changing it retires an in-flight pointer grab. */
  occurrenceAuthority?:unknown
  startIcon?:IconName;endIcon?:IconName;size?:RangeSize
  onValueChange?:(value:number)=>void
  /** Pinned Glass RangeSlider callback. If both callback names are supplied, `onChange` takes precedence. */
  onChange?:(value:number)=>void
}
const bound=(v:number)=>Math.max(0,Math.min(1,Number.isFinite(v)?v:0))
const approach=(from:number,to:number,elapsed:number,rate:number)=>{
  const next=to+(from-to)*Math.exp(-elapsed/rate)
  return Math.abs(next-to)<.002?to:next
}
type PaintedThumb={current:(field:HTMLInputElement)=>boolean;center:number;reach:number;width:number;rtl:boolean}
type Grab={current:PaintedThumb["current"];field:HTMLInputElement;id:number;start:number;origin:number;width:number;rtl:boolean;initial:number;moved:boolean;authority:{present:boolean;token:unknown}}
export function rangeOccurrenceCurrent(captured:{present:boolean;token:unknown},current:unknown){
  const present=current!==undefined
  return captured.present===present&&(!present||Object.is(captured.token,current))
}
/** Old values expose removal/restoration even if both operations occur
 * before an observer callback. Re-publishing an unchanged marker is safe. */
export function rangeWitnessRetired(records:MutationRecord[],plane:HTMLElement,control:HTMLElement){
  return records.some(r=>{
    if(r.target!==plane&&r.target!==control)return false
    if(r.attributeName==='data-kp-range-ready')return r.oldValue===null||!(r.target as Element).hasAttribute(r.attributeName)
    return r.target===plane&&r.attributeName==='data-kp-range-source'&&
      (r.oldValue!=='local-rail'||plane.dataset.kpRangeSource!=='local-rail')
  })
}
export function rangePaintedWitness(plane:HTMLElement,control:HTMLElement){
  return plane.hasAttribute('data-kp-range-ready')&&control.hasAttribute('data-kp-range-ready')&&plane.dataset.kpRangeSource==='local-rail'
}
/** A retired publication may be freshly painted by the same live owner. */
export function rangeWitnessRestored(records:MutationRecord[],plane:HTMLElement,control:HTMLElement){
  return rangeWitnessRetired(records,plane,control)&&rangePaintedWitness(plane,control)
}
function RangeOpticalPlane({fraction,pressed,track,thumb,retire}: {retire:()=>void;fraction:number;pressed:boolean;track:number;thumb:RefObject<PaintedThumb|null>}){
  const canvasRef=useRef<HTMLCanvasElement>(null),planeRef=useRef<HTMLSpanElement>(null)
  const lost=useRef<HTMLCanvasElement|null>(null)
  const sim=useRef({fraction:bound(fraction),hold:pressed?1:0})
  const g=rangeGeometry(track)
  // Control updates move a single live lens. They are not new publications
  // of the physical rail and must not cancel an active pointer capture.
  const targetState=useRef({fraction,pressed})
  const requestPaint=useRef<(()=>void)|null>(null)
  useLayoutEffect(()=>{
    targetState.current={fraction,pressed}
    requestPaint.current?.()
  },[fraction,pressed])
  useLayoutEffect(()=>{
    const canvas=canvasRef.current,plane=planeRef.current
    const control=plane?.parentElement,owner=control?.closest<HTMLElement>('.kp-stock-slider')
    const input=control?.querySelector<HTMLInputElement>('input[type=range]')
    if(!canvas||!plane||!control||!owner||!input||typeof MutationObserver!=='function'||typeof matchMedia!=='function'||typeof IntersectionObserver!=='function')return
    const root=document.documentElement
    const fallback=matchMedia('(forced-colors: active), (prefers-contrast: more), (prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (hover: none), (pointer: coarse)')
    let intersection:IntersectionObserverEntry|null=null,disposed=false,frame=0,restartFrame=0,last=0
    let refresh:()=>void=()=>{}
    let ctx:CanvasRenderingContext2D|null=null,palette:ReturnType<typeof readRangePalette>=null
    let width=0,scale=1,rtl=false,blur=0,opacity=.5,strength=1,saturation=1,paletteKey=''
    const paletteSignature=()=>{const css=getComputedStyle(owner);return ['--kp-range-rail','--kp-range-fill','--kp-range-cap','--kp-range-cap-edge'].map(name=>css.getPropertyValue(name).trim()).join('|')}
    const materialCurrent=()=>{const role=readRangeOptics(root,owner);return !!role&&role.blur===blur&&role.opacity===opacity&&role.strength===strength&&role.saturation===saturation&&paletteSignature()===paletteKey}
    const owned=()=>!disposed&&canvas.isConnected&&plane.isConnected&&owner.isConnected&&plane.parentElement===control&&canvas.parentElement===plane&&control.closest('.kp-stock-slider')===owner&&
      input.isConnected&&input.parentElement===control&&!input.disabled&&control.querySelectorAll('input[type=range]').length===1&&control.querySelector('input[type=range]')===input
    const allowed=()=>owned()&&localOpticalViewport(plane,intersection,true)&&!fallback.matches&&lost.current!==canvas&&readRangeOptics(root,owner)!==null&&!ctx?.isContextLost?.()
    const geometry=()=>{
      const r=control.getBoundingClientRect(),p=plane.getBoundingClientRect(),c=canvas.getBoundingClientRect()
      const near=(a:number,b:number)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=.25
      return r.width>0&&r.height>0&&c.width>0&&c.height>0&&near(p.left,r.left-g.margin)&&
        near(p.top,r.top+r.height/2-g.margin)&&near(p.width,r.width+2*g.margin)&&near(p.height,g.planeHeight)&&
        near(c.left,p.left)&&near(c.top,p.top)&&near(c.width,p.width)&&near(c.height,p.height)?r.width:0
    }
    const readiness=(ready:boolean)=>{
      let admitted=ready&&allowed()&&geometry()>0
      plane.toggleAttribute('data-kp-range-ready',admitted)
      if(admitted){
        const css=getComputedStyle(canvas)
        admitted=localOpticalViewport(plane,intersection)&&css.display!=='none'&&css.visibility==='visible'&&
          (css.opacity===''||Number(css.opacity)>0)
      }
      plane.toggleAttribute('data-kp-range-ready',admitted);control.toggleAttribute('data-kp-range-ready',admitted)
      if(admitted)plane.setAttribute('data-kp-range-source','local-rail')
      else plane.removeAttribute('data-kp-range-source')
    }
    const stop=()=>{
      thumb.current=null
      cancelAnimationFrame(frame);frame=0;readiness(false)
      retire()
    }
    const retireWitness=(records:MutationRecord[])=>{
      const source=plane.dataset.kpRangeSource
      const repaint=rangeWitnessRestored(records,plane,control)||source===undefined||source==='local-rail'
      stop()
      // A same-owner publication that disappeared and returned in one turn
      // retires the old paint lease, but the live owner can acquire a new
      // frame. Defer admission so it cannot reuse the old gesture/lease.
      if(repaint&&!disposed&&!restartFrame)restartFrame=requestAnimationFrame(()=>{
        restartFrame=0
        // A genuinely missing ready bit requires a complete repaint. A
        // foreign source that arrived in the interim may not be replaced.
        if(!disposed&&!thumb.current&&plane.dataset.kpRangeSource===undefined)refresh()
      })
    }
    const current=(field:HTMLInputElement)=>{
      if(disposed||field!==input||thumb.current?.current!==current)return false
      if(relevant(appearance.takeRecords())){invalidateGeometry();return false}
      const records=witness.takeRecords()
      if(rangeWitnessRetired(records,plane,control)){
        retireWitness(records)
        return false
      }
      return rangePaintedWitness(plane,control)&&allowed()&&materialCurrent()&&
        localOpticalViewport(plane,intersection)&&Math.abs(geometry()-width)<=.25&&
        getComputedStyle(canvas).visibility==='visible'&&getComputedStyle(canvas).display!=='none'&&
        Number(getComputedStyle(canvas).opacity)>0&&input.type==='range'&&!input.matches(':disabled')&&
        !input.closest('[hidden],[inert]')&&input.getClientRects().length>0&&
        getComputedStyle(input).visibility==='visible'&&getComputedStyle(input).pointerEvents!=='none'
    }
    const draw=(now:number)=>{
      frame=0
      if(relevant(appearance.takeRecords())){invalidateGeometry();return}
      if(!allowed()||!ctx||!palette||Math.abs(geometry()-width)>.25){stop();return}
      if(!materialCurrent()){invalidateGeometry();return}
      const dt=Math.max(0,Math.min(64,last?now-last:0));last=now
      const state=sim.current,old=state.fraction,target=bound(targetState.current.fraction),hold=targetState.current.pressed?1:0
      state.fraction=approach(state.fraction,target,dt,38);state.hold=approach(state.hold,hold,dt,46)
      const velocity=dt?(state.fraction-old)/dt*width:0
      const stretch=Math.min(.04,Math.abs(velocity)*.025)
      const w=(g.restWidth+(g.heldWidth-g.restWidth)*state.hold)*(1+stretch)
      const h=(g.restHeight+(g.heldHeight-g.restHeight)*state.hold)*(1-stretch*.45)
      const inset=Math.min(width/2,w/2*(1-.44*state.hold))
      const center=opticalRangeCenter(width,inset,state.fraction-track*22/32*state.hold/width,rtl)
      try{
        const ok=drawRangeMaterial(ctx,scale,{x:g.margin,y:g.margin-track/2,width,height:track},palette,
          state.fraction,rtl,{x:g.margin+center,y:g.margin,width:w,height:h,hold:state.hold,blur,opacity,strength,saturation})
        if(!ok){stop();return}
        const firstPaint=!thumb.current
        if(!firstPaint){
          const records=witness.takeRecords()
          if(rangeWitnessRetired(records,plane,control)){
            retireWitness(records)
            return
          }
        }
        if(!materialCurrent()||relevant(appearance.takeRecords())){invalidateGeometry();return}readiness(true)
        // Initial admission itself creates the markers. No grab exists yet.
        if(firstPaint)witness.takeRecords()
        thumb.current=plane.hasAttribute('data-kp-range-ready')?{current,center,reach:w/2+track/4,width,rtl}:null
        if(!thumb.current){stop();return}
      }catch{stop();return}
      if(state.fraction!==target||state.hold!==hold)frame=requestAnimationFrame(draw)
    }
    requestPaint.current=()=>{
      if(!frame&&thumb.current?.current===current)frame=requestAnimationFrame(draw)
    }
    refresh=()=>{
      stop()
      if(!allowed())return
      width=geometry()
      const material=readRangeOptics(root,owner)
      if(!width||material===null)return
      try{
        ({blur,opacity,strength,saturation}=material);scale=Math.max(1,Math.min(2,window.devicePixelRatio||1))
        const w=Math.ceil((width+2*g.margin)*scale),h=Math.ceil(g.planeHeight*scale)
        if(w*h>220_000)return
        if(canvas.width!==w)canvas.width=w
        if(canvas.height!==h)canvas.height=h
        ctx=canvas.getContext('2d',{willReadFrequently:true})
        if(!ctx||ctx.canvas!==canvas)return
        if(ctx.isContextLost?.()){lost.current=canvas;return}
        const probe=document.createElement('canvas');probe.width=probe.height=1
        const pc=probe.getContext('2d',{willReadFrequently:true})
        palette=pc?readRangePalette(owner,pc):null
        paletteKey=paletteSignature()
        if(!palette)return
        rtl=getComputedStyle(control).direction==='rtl'
        last=performance.now();draw(last)
      }catch{stop()}
    }
    const chain=new Set<Node>(),bind=()=>{chain.clear();chain.add(input);for(let n:Node|null=canvas;n;n=n.parentNode)chain.add(n)}
    bind()
    // Only the fallback track percentage is driven by controlled values.
    // Observe the rest of every style mutation, including same-turn ABA.
    const withoutFill=(s:string|null)=>(s??'').replace(/--kp-slider-fill:\s*[.\d]+%;?/g,'').trim()
    const relevant=(records:MutationRecord[])=>records.some(r=>{
      if(r.type!=='attributes')return Array.from(r.removedNodes).some(n=>chain.has(n))
      if(!chain.has(r.target))return false
      if(r.target===input&&r.attributeName==='type'&&r.oldValue==='range'&&input.type==='range')return false
      if(r.target===owner&&r.attributeName==='style'&&withoutFill(r.oldValue)===withoutFill(owner.getAttribute('style')))return false
      return true
    })
    const invalidateGeometry=()=>{stop();intersection=null;bind();if(!disposed&&plane.isConnected)io.restart()}
    const appearance=new MutationObserver(records=>{if(relevant(records))invalidateGeometry()})
    appearance.observe(root,{subtree:true,childList:true,attributes:true,attributeOldValue:true,attributeFilter:['inert','hidden','type','data-prism-appearance-choice','style','class','dir','disabled','data-theme','data-material-tier','data-material-style',
      'data-material-capability','data-material-accessibility-fallback','data-transparency','data-prism-content-tier','data-motion','data-mode']})
    const witness=new MutationObserver(records=>{
      if(thumb.current&&rangeWitnessRetired(records,plane,control)){
        retireWitness(records)
        return
      }
      if(thumb.current&&!current(input))stop()
    })
    for(const node of [plane,control])witness.observe(node,{attributes:true,attributeOldValue:true,attributeFilter:['data-kp-range-ready','data-kp-range-source']})
    const io=freshLocalIntersection(plane,entry=>{intersection=entry;refresh()})
    io.restart()
    const resize=typeof ResizeObserver==='function'?new ResizeObserver(invalidateGeometry):null
    resize?.observe(control);resize?.observe(plane)
    const onLost=()=>{lost.current=canvas;stop()}
    const onRestored=()=>{if(lost.current===canvas)lost.current=null;ctx=null;invalidateGeometry()}
    canvas.addEventListener('contextlost',onLost);canvas.addEventListener('contextrestored',onRestored)
    fallback.addEventListener('change',invalidateGeometry);window.addEventListener('resize',invalidateGeometry)
    document.addEventListener('scroll',invalidateGeometry,true);document.addEventListener('visibilitychange',invalidateGeometry)
    window.visualViewport?.addEventListener('resize',invalidateGeometry);window.visualViewport?.addEventListener('scroll',invalidateGeometry)
    return()=>{
      disposed=true;requestPaint.current=null;if(restartFrame)cancelAnimationFrame(restartFrame);restartFrame=0;witness.disconnect();stop();appearance.disconnect();resize?.disconnect();io.dispose()
      canvas.removeEventListener('contextlost',onLost);canvas.removeEventListener('contextrestored',onRestored)
      fallback.removeEventListener('change',invalidateGeometry);window.removeEventListener('resize',invalidateGeometry)
      document.removeEventListener('scroll',invalidateGeometry,true);document.removeEventListener('visibilitychange',invalidateGeometry)
      window.visualViewport?.removeEventListener('resize',invalidateGeometry);window.visualViewport?.removeEventListener('scroll',invalidateGeometry)
    }
  },[track,thumb,retire,g.margin,g.planeHeight,g.restWidth,g.restHeight,g.heldWidth,g.heldHeight])
  return <span ref={planeRef} className="kp-range-plane" aria-hidden="true" style={{left:-g.margin,top:`calc(50% - ${g.margin}px)`,width:`calc(100% + ${2*g.margin}px)`,height:g.planeHeight}}>
    <canvas ref={canvasRef} className="kp-range-canvas" aria-hidden="true"/>
  </span>
}

export function PrismRangeSlider({label='Volume',value,min=0,max=100,step=1,valueText,showValue=true,disabled,name,occurrenceAuthority,startIcon,endIcon,size='md',onValueChange,onChange}:PrismSliderProps){
  const [uncontrolledValue,setUncontrolledValue]=useState(value??50)
  const currentValue=value??uncontrolledValue
  const id=useId(),[pressed,setPressed]=useState(false)
  const thumb=useRef<PaintedThumb|null>(null),grab=useRef<Grab|null>(null)
  const pressedPointerId=useRef<number|null>(null),pressedKeys=useRef(new Set<string>())
  const valid=Number.isFinite(min)&&Number.isFinite(max)&&min<max&&Number.isFinite(step)&&step>0
  const bounded=valid?Math.max(min,Math.min(max,Number.isFinite(currentValue)?currentValue:min)):0
  const stepCount=valid?Math.floor((max-min)/step+1e-9):0
  const snapped=valid?Math.max(min,Math.min(min+stepCount*step,min+Math.round((bounded-min)/step)*step)):0
  const fraction=valid?(snapped-min)/(max-min):0
  const g=rangeGeometry(trackSizes[size])
  const clear=useCallback(()=>{
    const drag=grab.current
    grab.current=null
    pressedPointerId.current=null
    pressedKeys.current.clear()
    setPressed(false)
    if(drag?.field.hasPointerCapture(drag.id))drag.field.releasePointerCapture(drag.id)
  },[])
  const retire=useCallback(()=>{if(grab.current)clear()},[clear])
  const commitValue=useCallback((next:number)=>{
    if(value===undefined)setUncontrolledValue(next)
    ;(onChange??onValueChange)?.(next)
  },[value,onChange,onValueChange])
  const committed=useRef(commitValue)
  useLayoutEffect(()=>{committed.current=commitValue},[commitValue])
  useLayoutEffect(()=>{if(value!==undefined)setUncontrolledValue(value)},[value])
  const authority=useRef(occurrenceAuthority)
  useLayoutEffect(()=>{
    if(Object.is(authority.current,occurrenceAuthority))return
    authority.current=occurrenceAuthority
    // Only the caller's semantic token retires an occurrence. Callback
    // replacement alone is a routine same-owner rerender and remains live.
    clear()
  },[occurrenceAuthority,clear])
  useLayoutEffect(()=>{
    clear()
    window.addEventListener('blur',clear)
    return ()=>{window.removeEventListener('blur',clear);retire()}
  },[valid,disabled,min,max,step,size,clear,retire])

  const active=(drag:Grab,field:HTMLInputElement)=>{
    if(!rangeOccurrenceCurrent(drag.authority,authority.current)){retire();return false}
    if(grab.current!==drag||field!==drag.field||!field.hasPointerCapture(drag.id)||!drag.current(field))return false
    const rect=field.getBoundingClientRect()
    return Math.abs(rect.width-drag.width)<=.25&&(getComputedStyle(field).direction==='rtl')===drag.rtl
  }
  // Keep keyboard, accessibility and non-optical interaction on the native
  // field. Only own a primary drag if the matching painted rail is live.
  const beginPointer=(event:PointerEvent<HTMLInputElement>)=>{
    const field=event.currentTarget
    if(!valid||disabled||field.disabled||!event.isPrimary||event.button!==0||pressedPointerId.current!==null)return
    pressedPointerId.current=event.pointerId
    setPressed(true)
    const painted=thumb.current
    if(!painted||!painted.current(field)||!event.isTrusted||!event.cancelable||!field.parentElement?.hasAttribute('data-kp-range-ready'))return
    const bounds=field.getBoundingClientRect()
    if(!bounds.width||Math.abs(bounds.width-painted.width)>.25||!field.setPointerCapture)return
    try{field.setPointerCapture(event.pointerId)}catch{return}
    if(!field.hasPointerCapture(event.pointerId))return
    event.preventDefault()
    const origin=event.clientX-bounds.left
    const start=rangeGrabStart(bounds.width,origin,fraction,painted.center,painted.reach,painted.rtl)
    const drag={current:painted.current,id:event.pointerId,field,origin,start,width:bounds.width,rtl:painted.rtl,initial:snapped,moved:false,
      authority:{present:authority.current!==undefined,token:authority.current}}
    grab.current=drag
    field.focus({preventScroll:true})
    if(!active(drag,field)){retire();return}
    const next=rangeGrabValue(start,0,drag.width,drag.rtl,min,max,step)
    if(next!==snapped)committed.current(next)
  }
  const movePointer=(event:PointerEvent<HTMLInputElement>)=>{
    const drag=grab.current
    if(!drag||drag.id!==event.pointerId||!event.isTrusted)return
    const field=event.currentTarget,rect=field.getBoundingClientRect()
    if(!active(drag,field)){retire();return}
    const dx=event.clientX-rect.left-drag.origin
    if(Math.abs(dx)>3)drag.moved=true
    const next=rangeGrabValue(drag.start,dx,drag.width,drag.rtl,min,max,step)
    if(next!==snapped)committed.current(next)
  }
  const releasePointer=(event:PointerEvent<HTMLInputElement>)=>{
    if(pressedPointerId.current!==event.pointerId)return
    const drag=grab.current
    const rollback=event.isTrusted&&event.type==='pointercancel'&&drag&&!drag.moved&&
      drag.initial!==snapped&&active(drag,event.currentTarget)
    grab.current=null
    pressedPointerId.current=null
    setPressed(pressedKeys.current.size>0)
    if(drag?.field.hasPointerCapture(drag.id))drag.field.releasePointerCapture(drag.id)
    if(rollback&&drag)committed.current(drag.initial)
  }
  const pressKey=(event:KeyboardEvent<HTMLInputElement>)=>{
    if(!valid||disabled||event.currentTarget.disabled||event.repeat||event.altKey||event.ctrlKey||event.metaKey)return
    if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' ','Enter'].includes(event.key))return
    pressedKeys.current.add(event.code||event.key);setPressed(true)
  }
  const releaseKey=(event:KeyboardEvent<HTMLInputElement>)=>{
    pressedKeys.current.delete(event.code||event.key)
    if(pressedKeys.current.size===0&&pressedPointerId.current===null)setPressed(false)
  }
  const style={'--kp-slider-fill':`${fraction*100}%`,'--kp-range-track-h':g.track+'px','--kp-range-thumb-w':g.restWidth+'px',
    '--kp-range-thumb-h':g.restHeight+'px','--kp-range-area':g.restHeight+8+'px',
    '--kp-range-hit-h':Math.max(44,g.restHeight+8)+'px'} as CSSProperties
  return <div className="kp-slider kp-stock-slider" data-range-size={size} style={style}>
    <div className="kp-slider-heading"><label htmlFor={id}>{label}</label>
      {showValue&&<span aria-hidden="true">{valid?valueText??snapped:'Unavailable'}</span>}</div>
    <div className={startIcon||endIcon?'kp-slider-range-row':undefined}>
      {startIcon&&<Icon name={startIcon} size={Math.max(14,g.track+4)} className="kp-slider-extent-icon" aria-hidden="true"/>}
      <div className="kp-slider-control" data-pressed={pressed||undefined} data-disabled={!valid||disabled||undefined}>
        {valid&&!disabled&&<RangeOpticalPlane retire={retire} thumb={thumb} fraction={fraction} pressed={pressed} track={g.track}/>}
        <input id={id} type="range" name={name} min={valid?min:0} max={valid?max:1} step={valid?step:1} value={snapped}
          aria-valuetext={valid?valueText:undefined} disabled={!valid||disabled}
          onPointerDown={beginPointer} onPointerMove={movePointer}
          onPointerUp={releasePointer} onPointerCancel={releasePointer}
          onLostPointerCapture={releasePointer} onKeyDown={pressKey} onKeyUp={releaseKey}
          onBlur={clear} onChange={event=>{
            const next=event.currentTarget.valueAsNumber
            if(valid&&!disabled&&!event.currentTarget.disabled&&Number.isFinite(next)&&next>=min&&next<=max)committed.current(next)
          }}/>
      </div>
      {endIcon&&<Icon name={endIcon} size={Math.max(14,g.track+4)} className="kp-slider-extent-icon" aria-hidden="true"/>}
    </div>
  </div>
}
