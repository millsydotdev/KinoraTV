import {useEffect, useLayoutEffect, useId, useRef, useState, useSyncExternalStore, type ComponentProps, type CSSProperties} from 'react'
import {DateInput, type DateMatchers} from '@ui-sdk/react/date-input'
import {TimeInput} from '@ui-sdk/react/time-input'
import {softMotionBoundary, stepNativeSpring, type NativeSpring} from './prismNativeMotion'
import './PrismDateTimeReel.css'

/** Gregorian local civil time. Never convert to an instant or infer a time zone. */
type Props = {
  mode?: 'datetime'|'date'|'time'
  value?: string | null
  defaultValue?: string | null
  onChange?: (iso: string | null) => void
  initial?: string
  locale: string
  label: string
  disabled?: boolean
  readOnly?: boolean
  required?: boolean
  name?: string
  form?: string
  hourCycle?: 12|24
  unavailable?: DateMatchers
  controller?: PrismDateTimeReelController
  /** Explicit identity for a reusable picker editing successive records. */
  occurrence?: string|number
  /** Embedded required-value picker with form chrome supplied by its host. */
  variant?: 'field'|'inline'
  minuteStep?: 1|5|10|15|30
  min?: string
  max?: string
}
export interface PrismDateTimeReelController {
  getValue(): string|null
  getMode?(): 'datetime'|'date'|'time'
  setValue(value: string|null): boolean
  subscribe?(listener:()=>void):()=>void
}
export function createPrismDateTimeReelController(initialValue:string|null=null,mode:'datetime'|'date'|'time'='datetime'):PrismDateTimeReelController {
  let value=initialValue!==null&&parseModeValue(initialValue,mode)?initialValue:null
  const listeners=new Set<()=>void>()
  return {
    getValue:()=>value,
    getMode:()=>mode,
    setValue(next){if(next!==null&&!parseModeValue(next,mode))return false;if(value===next)return true;value=next;for(const listener of listeners)listener();return true},
    subscribe(listener){listeners.add(listener);return()=>listeners.delete(listener)},
  }
}
type Part = 'month'|'day'|'year'|'hour'|'minute'|'dayPeriod'
// Wheel geometry follows the pinned reference's visible drum proportions,
// while the row is enlarged to Kinora's 44px minimum interactive target.
const REEL_ANGLE = 20 * Math.PI / 180
const REEL_RADIUS = 3.36
const REEL_DEPTH = 4
const REEL_FADE = 1.5
const REEL_SIDE = 5
const REEL_STRETCH = 3
const REEL_ROW = 44
const REEL_SOURCE_ROW = 36
const REEL_WHEEL_PIXELS = 60
const REEL_FRICTION = 3
const REEL_SPRING = {omega: 17.5, zeta: 1.04}
const pad=(n:number)=>String(n).padStart(2,'0')
export const daysInMonth=(y:number,m:number)=>new Date(Date.UTC(y,m,0)).getUTCDate()
export function parseDateTimeValue(s:string){
  if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(s))return null
  const [year,month,day,hour,minute]=s.split(/[-T:]/).map(Number) as [number,number,number,number,number]
  if(year<1900||year>2100||month<1||month>12||day<1||day>daysInMonth(year,month)||hour>23||minute>59)return null
  return {year,month,day,hour,minute}
}
function parseModeValue(s:string,mode:'datetime'|'date'|'time'){
  if(mode==='date')return /^\d{4}-\d\d-\d\d$/.test(s)?parseDateTimeValue(s+'T00:00'):null
  if(mode==='time')return /^\d\d:\d\d$/.test(s)?parseDateTimeValue('2000-01-01T'+s):null
  return parseDateTimeValue(s)
}
function nowForMode(mode:'datetime'|'date'|'time',step:number){
  const d=new Date();d.setMinutes(Math.round(d.getMinutes()/step)*step,0,0)
  const date=d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())
  const time=pad(d.getHours())+':'+pad(d.getMinutes())
  return mode==='date'?date:mode==='time'?time:date+'T'+time
}
function unavailableDate(date:string,matchers:DateMatchers|undefined):boolean{
  if(!matchers)return false
  if(Array.isArray(matchers))return matchers.some(m=>unavailableDate(date,m))
  if(typeof matchers==='function')return matchers(date)
  if(typeof matchers==='string')return date===matchers
  if('from'in matchers&&'to'in matchers)return date>=matchers.from&&date<=matchers.to
  if('before'in matchers)return date<matchers.before
  if('after'in matchers)return date>matchers.after
  if(!('weekday'in matchers))return false
  const [y,m,d]=date.split('-').map(Number) as [number,number,number]
  return matchers.weekday.includes(new Date(Date.UTC(y,m-1,d)).getUTCDay())
}
const fallbackFields:Record<Part,string>={year:'Year',month:'Month',day:'Day',hour:'Hour',minute:'Minute',dayPeriod:'AM or PM'}
type ColumnProps={
  lease:string, record:string, part:Part, label:string, low:number, high:number, step:number, current:number,
  show:(n:number)=>string, select:(n:number)=>void, disabled:boolean, readOnly:boolean, rtl:boolean
}
function Column({record,lease,part,label,low,high,step,current,show,select,disabled,readOnly,rtl}:ColumnProps){
  const node=useRef<HTMLDivElement>(null)
  const indexOf=(n:number)=>Math.max(0,Math.min((high-low)/step,Math.round((n-low)/step)))
  const cyclic=part!=='year'&&part!=='dayPeriod'
  const count=(high-low)/step+1
  const position=useRef<NativeSpring>({x:0,v:0})
  const previous=useRef({current,low,high,step,lease})
  const generation=useRef(0)
  const committed=useRef(select)
  const landing=useRef<number | null>(null)
  useLayoutEffect(()=>{committed.current=select})
  const [renderPosition,setRenderPosition]=useState(0)
  const motionFrame=useRef(0)
  const drag=useRef<{id:number,y:number,lastY:number,lastAt:number,velocity:number}|undefined>(undefined)
  const typed=useRef({digits:'',at:0})
  const wheelState=useRef({sum:0,last:0})
  const move=(delta:number)=>{
    const at=indexOf(current)+delta
    const index=cyclic?((at%count)+count)%count:Math.max(0,Math.min(count-1,at))
    return low+index*step
  }
  function release(el:HTMLElement|null){
    const active=drag.current
    drag.current=undefined
    if(!el)return
    delete el.dataset.dragging
    if(active&&el.hasPointerCapture(active.id))el.releasePointerCapture(active.id)
  }
  function retire(el:HTMLElement|null,paint=true){
    generation.current++
    cancelAnimationFrame(motionFrame.current)
    motionFrame.current=0
    position.current={x:0,v:0}
    release(el)
    if(paint)setRenderPosition(0)
  }
  function settle(offset:number){
    const target=move(Math.round(offset))
    retire(node.current)
    if(target===current)return
    // Recenter even when a controlled parent rejects the requested value.
    landing.current=target
    committed.current(target)
    queueMicrotask(()=>{landing.current=null})
  }
  const valueAt=(index:number)=>{
    const next=cyclic?((index%count)+count)%count:Math.max(0,Math.min(count-1,index))
    return low+next*step
  }
  useLayoutEffect(()=>{
    const old=previous.current
    previous.current={current,low,high,step,lease}
    setRenderPosition(0)
    if(old.lease!==lease){
      typed.current.digits=''
      wheelState.current.sum=0
    }
    if(disabled||old.lease!==lease||current===landing.current)return
    if(old.current===current&&old.low===low&&old.high===high&&old.step===step)return
    let delta=indexOf(current)-indexOf(old.current)
    if(cyclic&&old.low===low&&old.high===high&&old.step===step){
      if(delta>count/2)delta-=count
      if(delta< -count/2)delta+=count
    }
    // The displayed offset is relative to the newly controlled value. Start at
    // the old wheel position, then use the reference spring to settle at zero.
    const id=generation.current
    position.current={x:-delta,v:0}
    setRenderPosition(-delta)
    const target=0
    const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
      document.documentElement.dataset.motion==='reduce'
    if(reduced){position.current={x:target,v:0};setRenderPosition(target);return}
    let last=performance.now()
    const tick=(now:number)=>{
      if(generation.current!==id)return
      const dt=Math.min(.05,Math.max(.001,(now-last)/1000));last=now
      if(!stepNativeSpring(position.current,target,REEL_SPRING,dt)){
        setRenderPosition(position.current.x);return
      }
      setRenderPosition(position.current.x)
      motionFrame.current=requestAnimationFrame(tick)
    }
    motionFrame.current=requestAnimationFrame(tick)
  },[current,low,high,step,cyclic,count,lease,record,disabled])
  // A glide may exist even if no controlled-value spring ever started.
  useLayoutEffect(()=>{
    const el=node.current
    return ()=>retire(el,false)
  },[lease,record])
  useLayoutEffect(()=>{
    const el=node.current
      if(!el||disabled||readOnly)return
    const w=wheelState.current
    function wheel(e:WheelEvent){
      if(e.ctrlKey||!e.deltaY||Math.abs(e.deltaX)>Math.abs(e.deltaY))return
      e.preventDefault()
      retire(el)
      if(e.timeStamp-w.last>350||Math.sign(w.sum)!==Math.sign(e.deltaY))w.sum=0
      w.last=e.timeStamp
      w.sum+=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?132:1)
      const turns=Math.trunc(w.sum/REEL_WHEEL_PIXELS)
      if(turns){w.sum-=turns*REEL_WHEEL_PIXELS;select(move(turns))}
    }
    el.addEventListener('wheel',wheel,{passive:false})
    return ()=>el.removeEventListener('wheel',wheel)
  },[disabled,readOnly,low,high,step,current,select])
  return <div ref={node} role="spinbutton" className="kr-column" data-field={part}
    tabIndex={disabled?-1:0} aria-disabled={disabled||undefined} aria-readonly={readOnly||undefined} aria-label={label}
    aria-valuenow={current} aria-valuemin={low} aria-valuemax={high} aria-valuetext={show(current)}
    onBlur={()=>{typed.current.digits='';retire(node.current)}}
    onKeyDown={e=>{
      if(disabled||readOnly||e.altKey||e.ctrlKey||e.metaKey)return
      const key=e.key
      if(drag.current||motionFrame.current)retire(node.current)
      if(key==='ArrowRight'||key==='ArrowLeft'){
        const all=Array.from(e.currentTarget.closest('.kr-wheels')!.querySelectorAll<HTMLElement>('[role=spinbutton]'))
        e.preventDefault()
        all[all.indexOf(e.currentTarget)+(key==='ArrowRight'?(rtl?-1:1):(rtl?1:-1))]?.focus()
        return
      }
      if(key==='Escape'){
        typed.current.digits=''
        return
      }
      if(key==='ArrowUp'||key==='ArrowDown'){e.preventDefault();select(move(key==='ArrowUp'?1:-1))}
      else if(key==='PageUp'||key==='PageDown'){e.preventDefault();select(move((key==='PageUp'?1:-1)*(part==='year'?5:3)))}
      else if(key==='Home'||key==='End'){e.preventDefault();select(key==='Home'?low:high)}
      else if(part==='dayPeriod'&&/^[ap]$/i.test(key)){e.preventDefault();select(key.toLowerCase()==='a'?0:1)}
      else if(/^\d$/.test(key)&&part!=='dayPeriod'){
        e.preventDefault()
        const t=typed.current
        if(e.timeStamp-t.at>1300)t.digits=''
        t.at=e.timeStamp
        t.digits+=key
        const n=Number(t.digits)
        if(n>=low&&n<=high&&(n-low)%step===0)select(n)
        if(t.digits.length===(part==='year'?4:2))t.digits=''
        return
      }
      typed.current.digits=''
    }}
    onPointerDown={e=>{
      if(disabled){e.preventDefault();return}
      if(!e.isPrimary||e.button!==0||drag.current)return
      retire(e.currentTarget)
      const id=generation.current
      e.currentTarget.focus({preventScroll:true})
      if(generation.current!==id||!e.currentTarget.isConnected)return
      if(readOnly)return
      e.currentTarget.setPointerCapture(e.pointerId)
      e.currentTarget.dataset.dragging='true'
      drag.current={id:e.pointerId,y:e.clientY,lastY:e.clientY,lastAt:e.timeStamp,velocity:0}
    }}
    onPointerMove={e=>{
      if(drag.current?.id!==e.pointerId||disabled)return
      const active=drag.current
      const raw=(active.y-e.clientY)/REEL_ROW
      const now=e.timeStamp
      if(now>active.lastAt){active.velocity=(active.lastY-e.clientY)/((now-active.lastAt)||1);active.lastAt=now;active.lastY=e.clientY}
      const candidate=indexOf(current)+raw
      position.current.x=cyclic?raw:candidate<0?softMotionBoundary(candidate,REEL_STRETCH)-indexOf(current):candidate>count-1?count-1+softMotionBoundary(candidate-(count-1),REEL_STRETCH)-indexOf(current):raw
      setRenderPosition(position.current.x)
    }}
    onPointerCancel={e=>{if(drag.current?.id===e.pointerId)retire(e.currentTarget)}}
    onLostPointerCapture={e=>{if(drag.current?.id===e.pointerId)retire(e.currentTarget)}}
    onPointerUp={e=>{
      const start=drag.current
      if(disabled||readOnly||!start||start.id!==e.pointerId)return
      const id=generation.current
      release(e.currentTarget)
      if(id!==generation.current)return
      const distance=start.y-e.clientY
      const tapped=Math.abs(distance)<=6
      const rect=e.currentTarget.getBoundingClientRect()
      const fraction=(e.clientY-rect.top-rect.height/2)/(REEL_RADIUS*REEL_SOURCE_ROW)
      if(tapped&&(!rect.height||Math.abs(fraction)>1)){retire(e.currentTarget);return}
      const delta=tapped?Math.asin(fraction)/REEL_ANGLE:distance/REEL_ROW
      const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion==='reduce'
      const velocity=e.timeStamp-start.lastAt>100?0:start.velocity*1000/REEL_ROW
      if(!tapped&&!reduced&&Math.abs(velocity)>.28){
        let last=performance.now();let elapsed=0
        const origin=position.current.x
        const glide=(now:number)=>{
          if(id!==generation.current||!node.current?.isConnected)return
          const dt=Math.min(.05,Math.max(.001,(now-last)/1000));last=now;elapsed+=dt
          const travel=velocity*(1-Math.exp(-REEL_FRICTION*elapsed))/REEL_FRICTION
          const raw=origin+travel
          const absolute=indexOf(current)+raw
          const display=cyclic?raw:absolute<0?softMotionBoundary(absolute,REEL_STRETCH,.5)-indexOf(current):absolute>count-1?count-1+softMotionBoundary(absolute-(count-1),REEL_STRETCH,.5)-indexOf(current):raw
          position.current.x=display;setRenderPosition(display)
          if(elapsed<1.2&&Math.abs(velocity*Math.exp(-REEL_FRICTION*elapsed))>.06){motionFrame.current=requestAnimationFrame(glide);return}
          settle(display)
        }
        motionFrame.current=requestAnimationFrame(glide)
      } else settle(delta)
    }}>
    {Array.from({length:REEL_SIDE*2+1},(_,slot)=>slot-REEL_SIDE).map(i=>{
      const theta=(i-(renderPosition-Math.round(renderPosition)))*REEL_ANGLE
      const cosine=Math.cos(theta)
      const radius=REEL_RADIUS*REEL_SOURCE_ROW
      const perspective=REEL_DEPTH*radius
      const scale=perspective/(perspective+radius*(1-cosine))
      const visible=cosine>0
      const style={
        '--wheel-y':`${(radius*Math.sin(theta)).toFixed(2)}px`,
        '--wheel-scale-x':scale.toFixed(4),
        '--wheel-scale-y':(scale*cosine).toFixed(4),
        '--wheel-opacity':visible?Math.pow(cosine,REEL_FADE).toFixed(3):'0',
      } as CSSProperties
      const itemIndex=indexOf(current)+Math.round(renderPosition)+i
      const inRange=cyclic||(itemIndex>=0&&itemIndex<count)
      return <span aria-hidden="true" key={i} data-step={i} style={style}>
        {visible&&inRange?show(valueAt(itemIndex)):''}
      </span>
    })}
  </div>
}
type SdkDateController=NonNullable<ComponentProps<typeof DateInput>['controller']>
type SdkTimeController=NonNullable<ComponentProps<typeof TimeInput>['controller']>
const SDK_CONTROLLER_ATTACH=Symbol.for('ui-sdk.controller.attach')
function isSdkController(controller:PrismDateTimeReelController|undefined){
  return !!controller&&typeof (controller as unknown as Record<PropertyKey,unknown>)[SDK_CONTROLLER_ATTACH]==='function'
}
function ControllerBridge({controller,mode,onValueChange}:{controller:PrismDateTimeReelController;mode:'datetime'|'date'|'time';onValueChange:(value:string|null)=>void}){
  return <div hidden aria-hidden="true" data-date-reel-controller-bridge>
    {mode==='time'
      ? <TimeInput controller={controller as unknown as SdkTimeController} onValueChange={onValueChange}/>
      : <DateInput controller={controller as unknown as SdkDateController} granularity={mode==='date'?'day':'minute'} onValueChange={onValueChange}/>}
  </div>
}
const noSubscribe=()=>()=>{}
const noValue=()=>null
export function DateTimeReel({variant='field',occurrence,mode='datetime',value,defaultValue,onChange,initial,locale,label,disabled=false,readOnly=false,required=false,name,form,hourCycle,unavailable,controller,minuteStep=1,min,max}:Props){
  const [boundaryMessage,setBoundaryMessage]=useState('')
  const id=useId()
  const de=locale.toLowerCase().startsWith('de')
  const root=useRef<HTMLElement>(null)
  const restore=useRef(false)
  const [,setControllerRevision]=useState(0)
  const implicitDefault=useRef<{mode:'datetime'|'date'|'time';value:string|null}|null>(null)
  if(!implicitDefault.current||implicitDefault.current.mode!==mode)
    implicitDefault.current={mode,value:nowForMode(mode,minuteStep)}
  const defaultForMode=defaultValue!==undefined?defaultValue:initial??implicitDefault.current.value
  const [internalValue,setInternalValue]=useState<string|null>(defaultForMode)
  const previousMode=useRef(mode)
  useLayoutEffect(()=>{
    if(previousMode.current===mode)return
    previousMode.current=mode
    if(value===undefined&&!controller)setInternalValue(defaultForMode)
  },[mode,value,controller,defaultForMode])
  const controllerBinding=useRef<{controller:PrismDateTimeReelController|undefined;mode:'datetime'|'date'|'time';mismatch:boolean}>({controller,mode,mismatch:false})
  if(controllerBinding.current.controller!==controller)controllerBinding.current={controller,mode,mismatch:false}
  else if(controller&&controllerBinding.current.mode!==mode){controllerBinding.current.mode=mode;controllerBinding.current.mismatch=true}
  const controllerValue=useSyncExternalStore(
    controller?.subscribe?.bind(controller)??noSubscribe,
    controller?.getValue.bind(controller)??noValue,
    controller?.getValue.bind(controller)??noValue,
  )
  const sdkController=isSdkController(controller)
  const controllerMode=controller?.getMode?.()
  const controllerModeMismatch=!!controllerMode&&controllerMode!==mode||controllerBinding.current.mismatch
  const currentValue=value!==undefined?value:controller?controllerValue:internalValue
  const minValue=min??(mode==='date'?'1900-01-01':mode==='time'?'00:00':'1900-01-01T00:00')
  const maxValue=max??(mode==='date'?'2100-12-31':mode==='time'?'23:59':'2100-12-31T23:59')
  function commit(next:string|null){
    if(disabled||readOnly)return
    if(controller){
      if(controllerModeMismatch||!controller.setValue(next))return
      if(!controller.subscribe&&!sdkController)setControllerRevision(revision=>revision+1)
    }
    if(value===undefined&&!controller)setInternalValue(next)
    if(!sdkController)onChange?.(next)
  }
  useEffect(()=>{
    if(value===undefined&&controller&&!controllerModeMismatch&&controller.getValue()===null&&defaultForMode!==null){
      controller.setValue(defaultForMode)
      if(!controller.subscribe&&!sdkController)setControllerRevision(revision=>revision+1)
    }
  },[value,controller,controllerModeMismatch,defaultForMode,sdkController])
  useEffect(()=>{
    const target=form?document.getElementById(form):root.current?.closest('form')
    if(!target)return
    const reset=()=>{
      if(value!==undefined)return
      if(controller){if(!controllerModeMismatch){controller.setValue(defaultForMode);if(!controller.subscribe&&!sdkController)setControllerRevision(revision=>revision+1)}}
      else setInternalValue(defaultForMode)
      if(!controllerModeMismatch&&!sdkController)onChange?.(defaultForMode)
    }
    target.addEventListener('reset',reset)
    return()=>target.removeEventListener('reset',reset)
  },[form,value,controller,controllerModeMismatch,defaultForMode,onChange,sdkController])
  useLayoutEffect(()=>{
    if(restore.current&&currentValue&&!disabled&&document.activeElement===document.body)
      root.current?.querySelector<HTMLElement>('[role=spinbutton]')?.focus({preventScroll:true})
    restore.current=false
  },[currentValue,disabled])
  const lower=parseModeValue(minValue,mode)
  const validBounds=!!lower&&!!parseModeValue(maxValue,mode)&&minValue<=maxValue&&[1,5,10,15,30].includes(minuteStep)
  const minuteOffset=lower&&validBounds?lower.minute%minuteStep:0
  const d=currentValue?parseModeValue(currentValue,mode):null
  const unavailableCurrent=!!d&&mode!=='time'&&unavailableDate(pad(d.year)+'-'+pad(d.month)+'-'+pad(d.day),unavailable)
  const invalidCurrent=!!currentValue&&(!d||!validBounds||currentValue<minValue||currentValue>maxValue||d.minute%minuteStep!==minuteOffset||unavailableCurrent)
  useEffect(()=>{
    if(!required)return
    const target=form?document.getElementById(form):root.current?.closest('form')
    if(!target)return
    const submit=(event:Event)=>{
      if(currentValue&&!invalidCurrent)return
      event.preventDefault()
      setBoundaryMessage(de?'Bitte einen Wert auswählen':'A value is required')
      root.current?.querySelector<HTMLElement>('[role=spinbutton],.kr-empty,button')?.focus({preventScroll:true})
    }
    target.addEventListener('submit',submit)
    return()=>target.removeEventListener('submit',submit)
  },[form,required,currentValue,invalidCurrent,de])
  const controllerBridge=sdkController&&controller?<ControllerBridge controller={controller} mode={mode} onValueChange={next=>{setControllerRevision(revision=>revision+1);onChange?.(next)}}/>:null
  if(controllerModeMismatch)return <section className="kr-reel" role="group" aria-labelledby={id} aria-invalid="true">
    <strong id={id}>{label}</strong>
    <p role="alert">{`Date reel controller is for ${controllerMode} mode. Create a new controller for ${mode} mode.`}</p>
  </section>
  if(invalidCurrent&&!unavailableCurrent)return <section className="kr-reel" role="group" aria-labelledby={id} aria-required={required||undefined} aria-readonly={readOnly||undefined} aria-invalid="true">
    {controllerBridge}
    <strong id={id}>{label}</strong>
    <p role="alert">{unavailableCurrent?(de?'Datum nicht verfügbar':'Unavailable date'):(de?'Ungültiges Datum oder ungültige Uhrzeit':'Invalid date or time')}</p>
    {!readOnly&&<button type="button" disabled={disabled} onClick={()=>commit(null)}>{de?'Löschen':'Clear'}</button>}
  </section>
  const {year,month,day,hour,minute}=d??{year:2000,month:1,day:1,hour:0,minute:0}
  const wall=new Date(Date.UTC(year,month-1,day,hour,minute))
  const format=(options:Intl.DateTimeFormatOptions)=>new Intl.DateTimeFormat(locale,{calendar:'gregory',timeZone:'UTC',...options})
  const dateOptions:Intl.DateTimeFormatOptions=mode==='time'?{}:{year:'numeric',month:'short',day:'numeric'}
  const timeOptions:Intl.DateTimeFormatOptions=mode==='date'?{}:{hour:'numeric',minute:'2-digit'}
  const formatter=format({...dateOptions,...timeOptions,...(hourCycle?{hourCycle:hourCycle===12?'h12':'h23'}:{})})
  const cycle=formatter.resolvedOptions().hourCycle
  const twelve=cycle==='h12'||cycle==='h11'
  const dateParts=['year','month','day']
  const timeParts=['hour','minute','dayPeriod']
  const shownParts=mode==='date'?dateParts:mode==='time'?timeParts:[...dateParts,...timeParts]
  const order=formatter.formatToParts(wall).filter(p=>shownParts.includes(p.type)&&Object.hasOwn(fallbackFields,p.type)).map(p=>p.type as Part)
  const displayNames=typeof Intl.DisplayNames==='function'?new Intl.DisplayNames(locale,{type:'dateTimeField'}):null
  const labels=Object.fromEntries((Object.keys(fallbackFields) as Part[]).map(part=>[
    part,displayNames?.of(part)??fallbackFields[part],
  ])) as Record<Part,string>
  const direction=typeof Intl.Locale==='function'?(new Intl.Locale(locale) as Intl.Locale & {textInfo?:{direction?:string}}).textInfo?.direction:undefined
  const rtl=direction==='rtl'||(!direction&&/^(ar|fa|he|ur)(-|$)/i.test(locale))
  const period=Number(hour>=12)
  const minHour=cycle==='h12'||cycle==='h24'?1:0
  const maxHour=minHour+(twelve?11:23)
  const limits:Record<Part,[number,number,number,number]>={
    year:[1900,2100,1,year],month:[1,12,1,month],day:[1,daysInMonth(year,month),1,day],
    hour:[minHour,maxHour,1,twelve?(hour%12||(minHour?12:0)):(hour||(minHour?24:0))],
    minute:[minuteOffset,minuteOffset+Math.floor((59-minuteOffset)/minuteStep)*minuteStep,minuteStep,minute],dayPeriod:[0,1,1,period]
  }
  function change(part:Part,n:number){
    if(disabled||readOnly||!Number.isInteger(n))return
    const next={year,month,day,hour,minute}
    if(part==='dayPeriod')next.hour=hour%12+12*n
    else if(part==='hour')next.hour=twelve?n%12+12*period:n%24
    else next[part]=n
    next.day=Math.min(next.day,daysInMonth(next.year,next.month))
    const dateValue=next.year+'-'+pad(next.month)+'-'+pad(next.day)
    const timeValue=pad(next.hour)+':'+pad(next.minute)
    const iso=mode==='date'?dateValue:mode==='time'?timeValue:dateValue+'T'+timeValue
    if(iso<minValue||iso>maxValue||mode!=='time'&&unavailableDate(dateValue,unavailable)){setBoundaryMessage(mode!=='time'&&unavailableDate(dateValue,unavailable)?(de?'Datum nicht verfügbar':'Unavailable date'):(de?'Außerhalb des zulässigen Zeitraums':'Outside the allowed date range'));return}
    setBoundaryMessage('')
    if(currentValue!==iso)commit(iso)
  }
  function column(part:Part){
    const [low,high,step,current]=limits[part]
    const show=(n:number)=>{
      if(part==='month')return format({month:'short'}).format(new Date(Date.UTC(year,n-1,1)))
      if(part==='dayPeriod')return formatter.formatToParts(new Date(Date.UTC(year,month-1,day,n*12))).find(p=>p.type==='dayPeriod')!.value
      return new Intl.NumberFormat(locale,{minimumIntegerDigits:part==='minute'||part==='hour'&&!twelve?2:1,useGrouping:false}).format(n)
    }
    const lease=JSON.stringify([occurrence,name,form,locale,variant,minValue,maxValue,minuteStep,disabled,readOnly,mode])
    return <Column key={part} record={currentValue??''} lease={lease} {...{part,low,high,step,current,disabled,readOnly,show,rtl}} label={labels[part]} select={n=>change(part,n)}/>
  }
  const date=order.filter(k=>dateParts.includes(k))
  const time=order.filter(k=>timeParts.includes(k))
  return <section ref={root} className="kr-reel" data-variant={variant} role="group" aria-labelledby={id} aria-required={required||undefined} aria-readonly={readOnly||undefined} aria-invalid={invalidCurrent||required&&!currentValue||undefined} lang={locale} dir={rtl?'rtl':'ltr'} data-disabled={disabled}>
    {controllerBridge}
    <div className="kr-head"><strong id={id}>{label}</strong></div>
    <input type="hidden" name={name} form={form} value={currentValue??''} disabled={disabled}/>
    {currentValue?<div className="kr-wheels">
        {date.length>0&&<div className="kr-track">{date.map(column)}</div>}
        {time.length>0&&<div className="kr-track">{time.map(column)}</div>}
      </div>:<button className="kr-empty" type="button" disabled={disabled||readOnly} onClick={()=>{restore.current=true;commit(defaultForMode)}}>
        {de?(mode==='time'?'Uhrzeit wählen':'Datum wählen'):(mode==='time'?'Select time':'Select date')} · {formatter.format(wall)}
      </button>}
    <p className="kr-boundary" role="status">{unavailableCurrent?(de?'Datum nicht verfügbar':'Unavailable date'):boundaryMessage}</p>
    {variant!=='inline'&&<div className="kr-foot"><output>{currentValue?formatter.format(wall):de?'Keine Auswahl':'No date selected'}</output>
      {!readOnly&&<button type="button" disabled={disabled||!currentValue} onClick={()=>{if(currentValue)commit(null)}}>{de?'Löschen':'Clear'}</button>}
    </div>}
  </section>
}
