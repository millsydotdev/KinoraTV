import * as ReactKit from 'react'
import {useState,useId} from 'react'
import {PrismButton} from './PrismControls'
import {PrismSceneDecoration, type PrismSceneOptions} from './PrismSceneDecoration'
import './PrismSlideToConfirm.css'
interface SlideProps {
 onConfirm:()=>void|Promise<unknown>
 onConfirmError?:(error:unknown)=>void
 pendingLabel?:string
 successLabel?:string
 errorLabel?:string
 /** Stable throughout one operation even if its callback changes. */
 occurrenceAuthority?:string|number|object
 hintId:string
 label:string
 confirmLabel:string
 slideLabel:string
 releaseLabel:string
 disabled?:boolean
 /** Only the caller's operation can publish a pending or successful result. */
 outcome?:{state:'pending'|'success';label:string}
 optical?:PrismSceneOptions
}
export function PrismSlideToConfirm({onConfirm,onConfirmError,pendingLabel,successLabel,errorLabel,hintId,label,confirmLabel,slideLabel,releaseLabel,disabled=false,optical,outcome,occurrenceAuthority}:SlideProps){
 const owner=occurrenceAuthority??onConfirm
 const sceneOptical=!!optical&&!disabled
 const inline=sceneOptical&&!!optical.scene
 const [managedOutcome,setManagedOutcome]=useState<'pending'|'success'|'error'|null>(null)
 const phase=outcome?.state??managedOutcome
 const locked=disabled||!!outcome||managedOutcome==='pending'||managedOutcome==='success'
 const lifecycle=ReactKit.useRef(0)
 const drag=ReactKit.useRef<{id:number,x:number,y:number,span:number;rtl:boolean;target:HTMLButtonElement}|null>(null)
 const [progress,setProgress]=useState(0)
 const [armed,arm]=useState(false)
 const committed=ReactKit.useRef(false)
 function retirePointer(){
   const active=drag.current;drag.current=null
   if(active&&active.target.hasPointerCapture?.(active.id)){
     try{active.target.releasePointerCapture(active.id)}catch{}
   }
 }
 function reset(){
   retirePointer()
   setProgress(0);arm(false)
 }
 function fail(error:unknown,attempt:number){
   if(lifecycle.current!==attempt)return
   setManagedOutcome('error');committed.current=false
   try{onConfirmError?.(error)}catch{}
 }
 function commit(){
   if(locked||committed.current)return
   committed.current=true;reset();setManagedOutcome(null)
   const attempt=++lifecycle.current
   try{
     const result=onConfirm()
     if(result&&typeof (result as Promise<unknown>).then==='function'){
       setManagedOutcome('pending')
       void Promise.resolve(result).then(
         ()=>{if(lifecycle.current===attempt)setManagedOutcome('success')},
         error=>fail(error,attempt)
       )
     }
   }catch(error){fail(error,attempt)}
 }
 ReactKit.useLayoutEffect(()=>{
   reset()
   setManagedOutcome(null)
   window.addEventListener('blur',reset)
   return ()=>{lifecycle.current++;window.removeEventListener('blur',reset);retirePointer()}
 },[owner,hintId,disabled,!!outcome])
 ReactKit.useEffect(()=>{
   const timer=armed?window.setTimeout(reset,5000):undefined
   return ()=>clearTimeout(timer)
 },[armed])
 function move(e:ReactKit.PointerEvent<HTMLButtonElement>){
   const d=drag.current
   if(locked||!d||d.id!==e.pointerId)return false
   const f=(e.clientX-d.x)*(d.rtl?-1:1)/d.span
   if(Math.abs(e.clientY-d.y)>24||f>1.15){reset();return false}
   setProgress(Math.max(0,Math.min(1,f)))
   return f>=.95
 }
 const statusLabel=outcome?.label??(phase==='pending'?pendingLabel:phase==='success'?successLabel:phase==='error'?errorLabel:undefined)
 const displayLabel=statusLabel??slideLabel
 const travel=phase==='pending'||phase==='success'?1:progress
 const stock=optical?.profile==='slide-thumb-dark'&&optical.edgeFamily==='slider'&&optical.light!=='light'&&
   optical.material==='hybrid'&&!!optical.tint
 const thumb=stock?{...optical,
    tint:phase==='pending'?[255,255,255] as const:optical.tint,
    tintAmount:phase==='success'?1:travel>0?.8:0}:optical
 return <div className="kitTrack" data-stock-thumb={stock?'':undefined} data-outcome={phase==='error'||phase===null?undefined:phase} data-inline-confirm={inline ? '' : undefined} data-progress={travel>0?'active':undefined} style={{"--sweep":"calc(24px + "+travel+" * (100% - 48px))"} as ReactKit.CSSProperties}>
 <button className={`kp-control kitHandle${sceneOptical?' kp-scene-host':''}`} aria-label={statusLabel??(armed?confirmLabel:label)}
 aria-disabled={locked||undefined} aria-busy={phase==='pending'||undefined} data-armed={armed?'true':undefined} aria-describedby={hintId} disabled={disabled}
 style={{insetInlineStart:'calc(2px + '+travel+' * (100% - 48px))'}}
 onPointerDown={e=>{
   if(locked||drag.current||!e.isPrimary||e.button!==0)return
   const span=e.currentTarget.parentElement!.clientWidth-48
   if(span<=0)return
   reset();committed.current=false;drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,span,rtl:getComputedStyle(e.currentTarget).direction==='rtl',target:e.currentTarget}
   try{e.currentTarget.setPointerCapture(e.pointerId)}catch{reset()}
 }}
 onPointerMove={move} onPointerCancel={e=>{if(drag.current?.id===e.pointerId)reset()}} onLostPointerCapture={e=>{if(drag.current?.id===e.pointerId)reset()}}
 onPointerUp={e=>{if(drag.current?.id!==e.pointerId)return;if(move(e))commit();else reset()}}
 onBlur={reset}
 onKeyDown={e=>{if(e.key==='Escape')reset();if((e.repeat||drag.current)&&(e.key==='Enter'||e.key===' '))e.preventDefault()}}
 onClick={e=>{if(!locked&&e.detail===0&&!drag.current){if(armed)commit();else {committed.current=false;arm(true)}}}}
 >
 {sceneOptical&&thumb&&<PrismSceneDecoration options={thumb} defaultRadius={22} defaultMaterial="hybrid" family="button" />}
 {phase==='pending'?<span className="kp-action-spinner" aria-hidden="true"/>:<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
 <path d={stock&&phase==='success'?'M5.4 12.3 11 17.8 18.7 5.4':armed||phase==='success'?'M5 12l5 5 9-10' :inline?'M9.5 5.5L16 12L9.5 18.5':'M4 12h16M13 5l7 7-7 7'}/>
 </svg>}</button>
 <span aria-hidden={phase?undefined:true} role={phase?'status':undefined}>{phase?displayLabel:(armed?confirmLabel:progress>=.95?releaseLabel:slideLabel)}</span></div>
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
