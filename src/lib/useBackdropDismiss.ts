import { useLayoutEffect, useRef, type HTMLAttributes } from 'react'
import { getTopOverlay } from './overlayFocus'
import { captureBackdropStackOwner, STACK_OWNER_ATTRIBUTES, type ResolveBackdropStackOwner } from './backdropStackOwner'

type BackdropOptions = {
  onDismiss: (stackOwner?:HTMLElement) => void
  enabled?: boolean
  nativeDialog?: boolean
  owner?: string | null
  /** Optional exact live DOM owner for surfaces whose stack owner is a child. */
  resolveBackdropOwner?: ResolveBackdropStackOwner
}
type BackdropHandlers<T extends HTMLElement> = Pick<HTMLAttributes<T>,
  'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel' | 'onMouseDown' | 'onMouseMove' | 'onMouseUp' | 'onClick'>

const RELEASE_LIMIT_MS=750
type GestureSample = {
  element: object
  occurrence: object
  pointerId: number
  pointerType: string
  trusted: boolean
  primary: boolean
  button: number
  x: number
  y: number
  now: number
  hit: boolean
}
type Press = GestureSample & { releasedAt:number|null; clickEvent:object|null }

// Pure ownership/gesture admission. The DOM adapter below supplies the
// browser's native event authority, never a caller-supplied trust switch.
export function createBackdropGesture() {
  let press:Press|null=null
  const reset=()=>{press=null}
  const match=(s:GestureSample)=> Boolean(press&&press.element===s.element&&press.occurrence===s.occurrence&&
    press.pointerId===s.pointerId&&press.pointerType===s.pointerType)
  const valid=(s:GestureSample,requirePrimary=true)=>s.trusted&&(!requirePrimary||s.primary)&&s.button===0&&Number.isSafeInteger(s.pointerId)&&
    s.pointerId>=0&&['mouse','touch','pen','legacy-mouse'].includes(s.pointerType)&&
    Number.isFinite(s.x)&&Number.isFinite(s.y)&&Number.isFinite(s.now)
  const within=(s:GestureSample)=>Boolean(press&&Math.hypot(s.x-press.x,s.y-press.y)<=12)
  return {
    reset,
    start(s:GestureSample){
      press=valid(s)&&s.hit?{...s,releasedAt:null,clickEvent:null}:null
    },
    move(s:GestureSample){
      if(!match(s)||!s.trusted||!within(s))reset()
    },
    finish(s:GestureSample){
      if(!press||press.releasedAt!==null||!match(s)||!valid(s)||!s.hit||!within(s)||s.now<press.now){reset();return}
      press={...press,releasedAt:s.now}
    },
    // Implicit capture loss after a genuine pointerup is normal, not a
    // cancellation. Before up or for any foreign pointer it retires.
    lostCapture(s:GestureSample){
      if(!press||!match(s)||!s.trusted||press.releasedAt===null)reset()
    },
    matches(s:GestureSample){return match(s)},
    admitClick(s:GestureSample,event:object){
      if(!press||!match(s)||!valid(s,false)||!s.hit||!within(s)||press.releasedAt===null||
        s.now<press.releasedAt||s.now-press.releasedAt>RELEASE_LIMIT_MS||press.clickEvent!==null){reset();return false}
      press={...press,clickEvent:event}
      return true
    },
    consume(s:GestureSample,event:object){
      const admitted=Boolean(press&&press.clickEvent===event&&match(s)&&valid(s,false)&&s.hit&&within(s)&&
        press.releasedAt!==null&&s.now>=press.releasedAt&&s.now-press.releasedAt<=RELEASE_LIMIT_MS)
      reset()
      return admitted
    },
    expire(event?:object){
      if(event===undefined||press?.clickEvent===event)reset()
    },
  }
}

/** Close only a completed, trusted and physically owned backdrop gesture. */
export function useBackdropDismiss<T extends HTMLElement = HTMLDivElement>({
  onDismiss, enabled = true, nativeDialog = false, owner = null, resolveBackdropOwner,
}: BackdropOptions): { handlers: BackdropHandlers<T>; reset: () => void } {
  const machine=useRef<ReturnType<typeof createBackdropGesture>|null>(null)
  if(!machine.current)machine.current=createBackdropGesture()
  const gesture=machine.current
  const committed=useRef<object|null>(null)
  const physical=useRef<T|null>(null)
  const expiry=useRef<ReturnType<typeof setTimeout>|undefined>(undefined)
  const clickExpiry=useRef<ReturnType<typeof setTimeout>|undefined>(undefined)
  const observation=useRef<{observer:MutationObserver;ancestry:Node[];stack:ReturnType<typeof captureBackdropStackOwner>}|null>(null)
  const reset=()=>{
    gesture.reset()
    observation.current?.observer.disconnect()
    observation.current=null
    physical.current=null
    clearTimeout(expiry.current)
    expiry.current=undefined
    clearTimeout(clickExpiry.current)
    clickExpiry.current=undefined
  }
  // Observe the exact admitted ancestry for the entire native gesture.
  // A same-object detach/reinsert is retirement, not successful readmission.
  const inspect=(records:MutationRecord[],ancestry:Node[])=>records.some(record=>
    [...record.removedNodes].some(node=>ancestry.includes(node)))
  const drain=()=>{
    const tracked=observation.current,element=physical.current
    if(!tracked||!element)return false
    const records=tracked.observer.takeRecords()
    if(!element.isConnected||inspect(records,tracked.ancestry)||(tracked.stack&&!tracked.stack.current(records))){
      reset();return false
    }
    let node:Node|null=element
    for(const expected of tracked.ancestry){
      if(node!==expected){reset();return false}
      node=node.parentNode
    }
    return true
  }
  const observe=(element:T)=>{
    if(typeof MutationObserver!=='function')return false
    const ancestry:Node[]=[]
    for(let node:Node|null=element;node;node=node.parentNode)ancestry.push(node)
    const stack=resolveBackdropOwner?captureBackdropStackOwner(element,resolveBackdropOwner):null
    if(resolveBackdropOwner&&!stack)return false
    const observer=new MutationObserver(records=>{
      if(observation.current?.observer===observer&&
        (inspect(records,ancestry)||(stack&&!stack.current(records))))reset()
    })
    observer.observe(element.ownerDocument,stack?{childList:true,subtree:true,attributes:true,attributeOldValue:true,
      attributeFilter:STACK_OWNER_ATTRIBUTES}:{childList:true,subtree:true})
    observation.current={observer,ancestry,stack}
    return drain()
  }
  const pointerSupported=()=>typeof window.PointerEvent==='function'
  const isBackdrop=(element:T,event:MouseEvent)=>{
    const {clientX:x,clientY:y}=event
    if(!element.isConnected||event.target!==element||!Number.isFinite(x)||!Number.isFinite(y))return false
    if(!nativeDialog){
      const document=element.ownerDocument
      return typeof document.elementFromPoint==='function'&&document.elementFromPoint(x,y)===element
    }
    // A native dialog's own padding is not backdrop, nor is a dialog
    // below an active child/top-layer owner. Unknown geometry fails closed.
    if(!(element instanceof HTMLDialogElement)||!element.open||getTopOverlay()!==element)return false
    try{
      // DOM order cannot identify showModal opening order. Refuse when
      // more than one native modal is present; explicit Close/Escape remain.
      const modals=element.ownerDocument.querySelectorAll(':modal')
      if(modals.length!==1||modals[0]!==element)return false
    }catch{return false}
    const rect=element.getBoundingClientRect()
    if(![rect.left,rect.top,rect.right,rect.bottom,rect.width,rect.height].every(Number.isFinite)||
      rect.width<=0||rect.height<=0||rect.right<=rect.left||rect.bottom<=rect.top)return false
    return x<rect.left||x>=rect.right||y<rect.top||y>=rect.bottom
  }
  const sample=(element:T,event:MouseEvent,occurrence:object):GestureSample=>{
    const pointer=event as PointerEvent
    const legacy=!pointerSupported()
    return {element,occurrence,pointerId:legacy?0:pointer.pointerId,
      pointerType:legacy?'legacy-mouse':pointer.pointerType,
      trusted:event.isTrusted,primary:legacy||pointer.isPrimary,button:event.button,
      x:event.clientX,y:event.clientY,now:performance.now(),hit:isBackdrop(element,event)}
  }

  useLayoutEffect(()=>{
    reset()
    if(!enabled){committed.current=null;return}
    const occurrence={}
    committed.current=occurrence
    // Document capture sees intervening foreign events even when the
    // backdrop's own React handler never receives them.
    const down=()=>reset()
    const checkForeign=(event:Event)=>{
      const element=physical.current
      if(!element)return
      if(!drain()||committed.current!==occurrence||!(event instanceof MouseEvent)||
        !event.isTrusted||event.target!==element||!gesture.matches(sample(element,event,occurrence)))reset()
    }
    const lost=(event:Event)=>{
      const element=physical.current
      if(!element)return
      if(!drain()||committed.current!==occurrence||!(event instanceof MouseEvent)||event.target!==element){reset();return}
      gesture.lostCapture(sample(element,event,occurrence))
    }
    const click=(event:Event)=>{
      const element=physical.current
      if(!element)return
      if(!drain()||committed.current!==occurrence||!(event instanceof MouseEvent)||event.detail<=0){reset();return}
      const currentSample=sample(element,event,occurrence)
      if(!drain()||!gesture.admitClick(currentSample,event)){reset();return}
      // Only this exact native click may consume the release in React.
      // Native dispatch can run microtasks between capture and bubble
      // listeners, so retire at the next task, not a microtask checkpoint.
      // A different native event can never consume this association.
      clearTimeout(clickExpiry.current)
      clickExpiry.current=setTimeout(()=>{
        if(committed.current===occurrence&&physical.current===element)gesture.expire(event)
      },0)
    }
    const prefix=pointerSupported()?'pointer':'mouse'
    const document=window.document
    document.addEventListener(prefix+'down',down,true)
    document.addEventListener(prefix+'move',checkForeign,true)
    document.addEventListener(prefix+'up',checkForeign,true)
    document.addEventListener('pointercancel',reset,true)
    document.addEventListener('lostpointercapture',lost,true)
    document.addEventListener('click',click,true)
    document.addEventListener('visibilitychange',reset)
    window.addEventListener('blur',reset)
    return ()=>{
      if(committed.current===occurrence){committed.current=null;reset()}
      document.removeEventListener(prefix+'down',down,true)
      document.removeEventListener(prefix+'move',checkForeign,true)
      document.removeEventListener(prefix+'up',checkForeign,true)
      document.removeEventListener('pointercancel',reset,true)
      document.removeEventListener('lostpointercapture',lost,true)
      document.removeEventListener('click',click,true)
      document.removeEventListener('visibilitychange',reset)
      window.removeEventListener('blur',reset)
    }
  },[enabled,nativeDialog,owner,resolveBackdropOwner])

  const start=(element:T,event:MouseEvent)=>{
    reset()
    const occurrence=committed.current
    if(!enabled||!occurrence||(resolveBackdropOwner&&!event.isTrusted))return
    physical.current=element
    if(!observe(element)){reset();return}
    const currentSample=sample(element,event,occurrence)
    if(!drain()){reset();return}
    gesture.start(currentSample)
  }
  const move=(element:T,event:MouseEvent)=>{
    const occurrence=committed.current
    if(!enabled||!occurrence||physical.current!==element||!drain()){reset();return}
    const currentSample=sample(element,event,occurrence)
    if(!drain())return
    gesture.move(currentSample)
  }
  const finish=(element:T,event:MouseEvent)=>{
    const occurrence=committed.current
    if(!enabled||!occurrence||physical.current!==element||!drain()){reset();return}
    const currentSample=sample(element,event,occurrence)
    if(!drain())return
    gesture.finish(currentSample)
    clearTimeout(expiry.current)
    expiry.current=setTimeout(()=>{
      if(committed.current===occurrence&&physical.current===element)reset()
    },RELEASE_LIMIT_MS)
  }
  return {
    reset,
    handlers:{
      onPointerDown:e=>start(e.currentTarget,e.nativeEvent),
      onPointerMove:e=>move(e.currentTarget,e.nativeEvent),
      onPointerUp:e=>finish(e.currentTarget,e.nativeEvent),
      onPointerCancel:reset,
      onMouseDown:e=>{if(!pointerSupported())start(e.currentTarget,e.nativeEvent)},
      onMouseMove:e=>{if(!pointerSupported())move(e.currentTarget,e.nativeEvent)},
      onMouseUp:e=>{if(!pointerSupported())finish(e.currentTarget,e.nativeEvent)},
      onClick:e=>{
        const occurrence=committed.current
        const currentSample=enabled&&occurrence&&physical.current===e.currentTarget&&e.detail>0&&drain()
          ?sample(e.currentTarget,e.nativeEvent,occurrence):null
        const accepted=currentSample&&drain()&&gesture.consume(currentSample,e.nativeEvent)
        const admittedOwner=observation.current?.stack?.owner
        reset()
        if(accepted){
          if(admittedOwner)onDismiss(admittedOwner)
          else onDismiss()
        }
      },
    },
  }
}
