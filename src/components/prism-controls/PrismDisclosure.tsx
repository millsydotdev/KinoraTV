import { useEffect, useId, useState, useLayoutEffect, useRef, type CSSProperties, type ReactNode, type SyntheticEvent } from 'react'
import { ProgressBar } from '../design-system/Feedback'
import { Icon } from '../Icon'
import { PrismSceneDecoration, type PrismSceneOptions } from './PrismSceneDecoration'
import { counterRollFrame, retargetCounterRoll, type CounterRoll, type CounterRollFrame } from './prismCounterMotion'
import './prism-controls.css'
import './prism-disclosure-optical.css'
import './prism-counter.css'

type DisclosureItem = {
  key: string
  label: string
  panel: ReactNode
  /** Keep the trigger discoverable while preventing changes to this item. */
  disabled?: boolean
}

/** Let the browser preserve disclosure and focus behavior without intercepting keys. */
export function PrismAccordion({ label, items, groupName, optical, tiles = false, defaultValue, multiple = false, value, onValueChange, collapsible = true, disabled = false }: {
  label: string
  items: readonly DisclosureItem[]
  /** Supply a group unique within the document for mutually exclusive sections. */
  groupName?: string
  /** Tile keys open on first mount, matching native uncontrolled disclosure state. */
  defaultValue?: readonly string[]
  /** Owner-controlled set of open tile keys. Omit to use native uncontrolled details state. */
  value?: readonly string[]
  /** Reports requested changes in controlled mode and changes made in native uncontrolled mode. */
  onValueChange?: (value: readonly string[]) => void
  /** Tile groups are single-open by default; opt into multiple open tiles explicitly. */
  multiple?: boolean
  /** Keep the open tile open until another tile replaces it. */
  collapsible?: boolean
  /** Disable changes while keeping triggers in the keyboard tab order. */
  disabled?: boolean
  /** Opt in to per-tile first-party optics over this explicitly registered scene. */
  optical?: PrismSceneOptions
  tiles?: boolean
}) {
  const id = useId()
  const radius = optical?.radius ?? 18
  // Owner-controlled value takes precedence. Otherwise the browser handles the
  // native disclosure and we mirror its open items to drive scene paint.
  const controlled = value !== undefined
  const [uncontrolledOpen, setUncontrolledOpen] = useState<ReadonlySet<string>>(() => new Set(defaultValue ?? []))
  const openKeys = controlled ? new Set(value) : uncontrolledOpen
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(value ?? defaultValue ?? []))
  const detailsName = tiles ? multiple ? undefined : groupName ?? `kp-accordion-${id}` : groupName
  const group = useRef<HTMLDivElement>(null)
  const syncPaint = () => {
    if (!tiles || !group.current) return
    const rows = group.current.querySelectorAll<HTMLDetailsElement>(':scope > details, :scope > .kp-disclosure-optical-shell > details')
    const next = new Set(items.filter((_, i) => rows[i]?.open).map(item => item.key))
    setExpanded(previous => previous.size === next.size && [...next].every(key => previous.has(key)) ? previous : next)
  }
  const requestOpenChange = (key: string, nextOpen: boolean) => {
    const current = new Set(openKeys)
    if (!nextOpen && !collapsible && current.has(key)) return
    const next = new Set(current)
    if (nextOpen) {
      if (!multiple && tiles) next.clear()
      next.add(key)
    } else {
      next.delete(key)
    }
    if (current.size === next.size && [...current].every(openKey => next.has(openKey))) return
    if (!controlled) setUncontrolledOpen(next)
    onValueChange?.([...next])
  }
  const handleToggle = (_event: SyntheticEvent<HTMLDetailsElement>) => {
    if (!controlled) {
      const rows = group.current?.querySelectorAll<HTMLDetailsElement>(':scope > details, :scope > .kp-disclosure-optical-shell > details')
      const next = new Set(items.filter((_, i) => rows?.[i]?.open).map(item => item.key))
      setUncontrolledOpen(previous => previous.size === next.size && [...next].every(key => previous.has(key)) ? previous : next)
      onValueChange?.([...next])
    }
    if (tiles) syncPaint()
  }
  useLayoutEffect(syncPaint, [items, tiles])
  return (
    <div ref={group} className="kp-accordion" role="group" aria-label={label} data-tiles={tiles || undefined} data-optical={optical ? '' : undefined} data-disabled={disabled || undefined}>
      {items.map((item, index) => {
        const closed = (i:number) => !!items[i] && !expanded.has(items[i]!.key)
        const above = tiles && closed(index) && closed(index-1)
        const below = tiles && closed(index) && closed(index+1)
        const seam = above ? below ? 'both' : 'top' : below ? 'bottom' : undefined
        const itemDisabled = disabled || item.disabled === true
        const itemOpen = openKeys.has(item.key)
        const triggerDisabled = itemDisabled || (!collapsible && itemOpen)
        const details = <details key={item.key} open={itemOpen || undefined} name={detailsName} data-seam={!optical?seam:undefined} onToggle={handleToggle} className={optical ? 'kp-disclosure-optical' : tiles?'kp-disclosure-tile':undefined}>
          <summary aria-disabled={triggerDisabled || undefined} data-disabled={triggerDisabled || undefined} tabIndex={triggerDisabled ? 0 : undefined} onClick={event => {
            const details = event.currentTarget.parentElement
            if (itemDisabled) {
              event.preventDefault()
              if (details instanceof HTMLDetailsElement) details.open = itemOpen
              return
            }
            if (controlled) {
              event.preventDefault()
              if (details instanceof HTMLDetailsElement) details.open = itemOpen
              requestOpenChange(item.key, !itemOpen)
              return
            }
            if (!collapsible && itemOpen) {
              event.preventDefault()
              if (details instanceof HTMLDetailsElement) details.open = true
            }
          }}><span>{item.label}</span><Icon name="down" size={16} /></summary>
          <div className="kp-disclosure-content">{item.panel}</div>
        </details>
        return optical ? <div key={item.key} className="kp-disclosure-optical-shell" data-seam={seam}
          style={{ '--kp-disclosure-optical-radius': `${radius}px` } as CSSProperties}>
          <PrismSceneDecoration options={tiles ? {...optical,joinedEdges:seam} : optical} defaultRadius={18} defaultMaterial="clear" family="card" />
          {details}
        </div> : details
      })}
    </div>
  )
}

function CounterDigit({ digit, digits, direction, reducedMotion, place, column }: { digit:string;digits:readonly string[];direction:'up'|'down';reducedMotion:boolean;place:string;column:number }) {
  const previous=useRef(digit),active=useRef<CounterRoll|null>(null)
  const changed=useRef({from:digit,to:digit})
  const [frame,setFrame]=useState<CounterRollFrame|null>(null)
  useLayoutEffect(()=>{
    if(reducedMotion){previous.current=digit;active.current=null;setFrame(null);return}
    if(previous.current===digit)return
    const from=digits.indexOf(previous.current),target=digits.indexOf(digit)
    changed.current={from:previous.current,to:digit}
    previous.current=digit
    if(from<0||target<0){active.current=null;setFrame(null);return}
    const startedAt=performance.now()
    const next=retargetCounterRoll(active.current,from,target,direction,column,startedAt)
    active.current=next
    if(!next){setFrame(null);return}
    setFrame(counterRollFrame(next,startedAt))
    let request=0
    const tick=(now:number)=>{
      if(active.current!==next)return
      const current=counterRollFrame(next,now)
      if(current.done){active.current=null;setFrame(null);return}
      setFrame(current)
      request=requestAnimationFrame(tick)
    }
    request=requestAnimationFrame(tick)
    return()=>cancelAnimationFrame(request)
  },[digit,digits,direction,reducedMotion,column])
  if(reducedMotion||!frame)
    return <span className="kp-counter-digit-static" data-counter-place={place}>{digit}</span>
  return <span className="kp-counter-digit" aria-hidden="true" data-counter-place={place} data-counter-from={changed.current.from} data-counter-to={changed.current.to} data-counter-direction={direction} data-counter-phase={frame.phase}>
    <span className={`kp-counter-wheel kp-counter-wheel-${direction}`} style={{transform:`translateY(${-frame.position*1.2+frame.liftEm}em) scale(${frame.scale})`} as CSSProperties}>
      {Array.from({length:40},(_,index)=><span key={index}>{digits[index%10]}</span>)}
    </span>
  </span>
}

function useCounterReducedMotion(){
  const read=()=>((typeof document!=='undefined'&&document.documentElement.dataset.motion==='reduce')||(typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches))
  const [reduced,setReduced]=useState(read)
  useEffect(()=>{
    const media=typeof matchMedia==='function'?matchMedia('(prefers-reduced-motion: reduce)'):null
    const update=()=>setReduced(read())
    media?.addEventListener?.('change',update)
    const observer=typeof MutationObserver==='function'?new MutationObserver(update):null
    observer?.observe(document.documentElement,{attributes:true,attributeFilter:['data-motion']})
    update()
    return()=>{media?.removeEventListener?.('change',update);observer?.disconnect()}
  },[])
  return reduced
}

function counterCharacters(value:string,digits:readonly string[],decimal:string){
  const chars=Array.from(value),decimalAt=decimal?value.lastIndexOf(decimal):-1
  const integerEnd=decimalAt>=0?Array.from(value.slice(0,decimalAt)).length:chars.length
  const integerDigitCount=chars.slice(0,integerEnd).filter(char=>digits.includes(char)).length
  let integerDigits=0,fractionDigits=0,column=0
  return chars.map((char,index)=>{
    if(digits.includes(char)){
      const fraction=decimalAt>=0&&index>decimalAt
      const place=fraction?`fraction-${fractionDigits++}`:`integer-${integerDigitCount-1-integerDigits++}`
      return {key:`digit-${place}`,char,digit:true,place,column:column++}
    }
    return {key:`text-${index}`,char,digit:false,place:`text-${index}`,column:-1}
  })
}

export function PrismCounter({ label, formattedValue, value, locales, format, follow = false, announce = false }: {
  label: string
  /** The caller owns formatting and text fallback, including units and localization. */
  formattedValue?: string
  /** Numeric mode formats its semantic value and rolls changed digit columns. */
  value?: number
  locales?: string | string[]
  format?: Intl.NumberFormatOptions
  /** Roll in the numeric direction. The default keeps turning forward, like the reference counter. */
  follow?: boolean
  announce?: boolean
}) {
  const numeric=typeof value==='number'&&Number.isFinite(value)
  const text=numeric?new Intl.NumberFormat(locales,format).format(value):formattedValue??''
  const reducedMotion=useCounterReducedMotion(),previous=useRef(value)
  const direction: 'up'|'down'=follow&&numeric&&previous.current!==undefined&&value<previous.current?'down':'up'
  useLayoutEffect(()=>{previous.current=value},[value])
  const digitFormatter=numeric?new Intl.NumberFormat(locales,{numberingSystem:format?.numberingSystem,useGrouping:false,maximumFractionDigits:0}):null
  const digits=digitFormatter?Array.from({length:10},(_,index)=>digitFormatter.format(index)):[]
  const decimal=numeric?new Intl.NumberFormat(locales,{numberingSystem:format?.numberingSystem,minimumFractionDigits:1,maximumFractionDigits:1}).formatToParts(0.1).find(part=>part.type==='decimal')?.value??'.':'.'
  const visual=numeric?counterCharacters(text,digits,decimal):null
  return <span className="kp-counter" aria-live={announce?'polite':undefined} aria-atomic={announce||undefined}>
    <span className="kp-counter-visible-label" aria-hidden="true">{label} </span>
    <span className="kp-counter-visual" aria-hidden="true">{visual
      ?visual.map(part=>part.digit?<CounterDigit key={part.key} digit={part.char} digits={digits} direction={direction} reducedMotion={reducedMotion} place={part.place} column={part.column}/>
        :<span className="kp-counter-static-part" key={part.key}>{part.char}</span>)
      :text}</span>
    <span className="kp-counter-sr">{label} {text}</span>
  </span>
}

export function PrismProgress({ label, percent }: { label: string; percent?: number }) {
  const known = typeof percent === 'number' && Number.isFinite(percent)
  const value = known ? Math.max(0, Math.min(100, percent)) : undefined
  return <div className="kp-progress">
    <div className="kp-progress-caption"><span>{label}</span>
      {value !== undefined && <span aria-hidden="true">{Math.round(value)}%</span>}
    </div>
    <ProgressBar label={label} progress={value} />
  </div>
}
