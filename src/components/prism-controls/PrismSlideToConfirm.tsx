import * as ReactKit from 'react'
import {useState,useId} from 'react'
import {PrismButton} from './PrismControls'
import './PrismSlideToConfirm.css'
export function PrismSlideToConfirm({onConfirm,hintId,label,confirmLabel,slideLabel,releaseLabel,disabled=false}:{onConfirm:()=>void;hintId:string;label:string;confirmLabel:string;slideLabel:string;releaseLabel:string;disabled?:boolean}){
 const drag=ReactKit.useRef<{id:number,x:number,y:number,span:number;rtl:boolean}|null>(null)
 const [progress,setProgress]=useState(0)
 const [armed,arm]=useState(false)
 const committed=ReactKit.useRef(false)
 function reset(){drag.current=null;setProgress(0);arm(false)}
 function commit(){if(!committed.current){committed.current=true;reset();onConfirm()}}
 ReactKit.useEffect(()=>{
   if(disabled)reset()
   window.addEventListener('blur',reset)
   const timer=armed?window.setTimeout(reset,5000):undefined
   return ()=>{clearTimeout(timer);window.removeEventListener('blur',reset)}
 },[armed,disabled])
 function move(e:ReactKit.PointerEvent<HTMLButtonElement>){
   const d=drag.current
   if(!d||d.id!==e.pointerId)return false
   const f=(e.clientX-d.x)*(d.rtl?-1:1)/d.span
   if(Math.abs(e.clientY-d.y)>24||f>1.15){reset();return false}
   setProgress(Math.max(0,Math.min(1,f)))
   return f>=.95
 }
 return <div className="kitTrack" style={{"--sweep":"calc(24px + "+progress+" * (100% - 48px))"} as ReactKit.CSSProperties}>
 <button className="kp-control kitHandle" aria-label={armed?confirmLabel:label} data-armed={armed?'true':undefined} aria-describedby={hintId} disabled={disabled}
 style={{insetInlineStart:'calc(2px + '+progress+' * (100% - 48px))'}}
 onPointerDown={e=>{
   if(disabled||!e.isPrimary||e.button!==0)return
   const span=e.currentTarget.parentElement!.clientWidth-48
   if(span<=0)return
   reset();committed.current=false;drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,span,rtl:getComputedStyle(e.currentTarget).direction==='rtl'}
   e.currentTarget.setPointerCapture(e.pointerId)
 }}
 onPointerMove={move} onPointerCancel={reset} onLostPointerCapture={()=>{if(drag.current)reset()}}
 onPointerUp={e=>{if(move(e))commit();else reset()}}
 onBlur={reset}
 onKeyDown={e=>{if(e.key==='Escape')reset();if((e.repeat||drag.current)&&(e.key==='Enter'||e.key===' '))e.preventDefault()}}
 onClick={e=>{if(!disabled&&e.detail===0&&!drag.current){if(armed)commit();else {committed.current=false;arm(true)}}}}
 >
 <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
 <path d={armed?'M5 12l5 5 9-10':'M4 12h16M13 5l7 7-7 7'}/>
 </svg></button>
 <span aria-hidden="true">{armed?confirmLabel:progress>=.95?releaseLabel:slideLabel}</span></div>
}
export function PrismSlideToConfirmStudy(){
 const hintId=useId()
 const [count,inc]=useState(0),[done,setDone]=useState(false)
 const host=ReactKit.useRef<HTMLElement>(null)
 const keyboard=ReactKit.useRef(false)
 ReactKit.useLayoutEffect(()=>{
   if(keyboard.current && document.activeElement===document.body)
     host.current?.querySelector('button')?.focus({preventScroll:true})
   keyboard.current=false
 },[done])
 function reveal(e:ReactKit.FocusEvent<HTMLElement>){
   const card=e.currentTarget
   if(!e.target.matches(':focus-visible'))return
   requestAnimationFrame(()=>{
     if(!card.contains(document.activeElement)||!document.activeElement?.matches(':focus-visible'))return
     const r=card.getBoundingClientRect()
     if(r.height<=window.innerHeight&&(r.top<0||r.bottom>window.innerHeight))
       card.scrollIntoView({block:'nearest',behavior:'instant'})
   })
 }
 return <section ref={host} onFocus={reveal} onClickCapture={e=>{keyboard.current=e.detail===0}} onPointerDownCapture={()=>{keyboard.current=false}} className="kp-card kitStudy" data-count={count}>
 <strong>Reading list draft</strong>
 <p id={hintId} className="kitSlideHint">Drag the arrow to the end or press Enter twice. Escape cancels.</p>
 {done?<div className="kitUndo"><PrismButton id="undoArchive" onClick={()=>setDone(false)}>Undo archive</PrismButton></div>:<PrismSlideToConfirm hintId={hintId} label="Archive draft" confirmLabel="Confirm archive" slideLabel="Slide to archive" releaseLabel="Release" onConfirm={()=>{setDone(true);inc(n=>n+1)}}/>}
 <p role="status">{done?'Draft archived':'Draft in reading list'}</p></section>
}
