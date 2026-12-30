import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import './prism-setting-switch.css'

// Geometry and lens target proportions adapted from Liquid Glass Switch, MIT,
// Copyright (c) 2026 Bilal Abdullah Gürşen. See LICENSE.switch-upstream.
// No upstream UI SDK or rendering code is imported by this semantic host.
const heights = { sm: 22, md: 28, lg: 36 } as const
type Size = keyof typeof heights
export interface SettingSwitchLensState {
  pressed: boolean
  dragging: boolean
  position: number
  width: number
  height: number
  trackWidth: number
  trackHeight: number
  lensWidth: number
  lensHeight: number
}
interface SettingSwitchProps {
  checked: boolean
  onCheckedChange: (next: boolean) => void
  label: string
  description?: string
  size?: Size
  labelSide?: 'left' | 'right'
  disabled?: boolean
  name?: string
  /** Optional independently admitted shared renderer; it alone may set glass readiness. */
  renderLens?: (state: SettingSwitchLensState) => ReactNode
}
type Gesture = { id: number; x: number; y: number; from: boolean; travel: number; dragging: boolean; position:number; samples: {x: number; t: number}[] }
const clamp = (n: number) => Math.max(0, Math.min(1, n))
const FLICK = { speed: .11, window: 80 } as const

/** Apply the pinned Switch's flick threshold and time window to the retained
 * movement trail. A null result means settle by the dragged position. */
export function settingSwitchFlickTarget(samples: readonly {x:number;t:number}[], releaseX:number, releaseTime:number): boolean|null {
  const first=samples[0]
  if(!first||![first.x,first.t,releaseX,releaseTime].every(Number.isFinite))return null
  const span=releaseTime-first.t
  if(span<=0||span>FLICK.window*2)return null
  const velocity=(releaseX-first.x)/span
  return Math.abs(velocity)>=FLICK.speed?velocity>0:null
}
/** Keep all physical pointer samples from the pinned recent trail, with the
 * same two-sample floor used while old samples age out. */
export function retainSettingSwitchTrail(samples: readonly {x:number;t:number}[], next:{x:number;t:number}) {
  const trail=[...samples,next]
  while(trail.length>2&&next.t-trail[0]!.t>FLICK.window)trail.shift()
  return trail
}
export function settingSwitchDragSettlesOn(position:number){return Number.isFinite(position)&&position>.5}

/** Controlled setting presentation; existing compact PrismSwitch stays unchanged. */
export function PrismSettingSwitch({checked, onCheckedChange, label, description, size = 'md', labelSide = 'right', disabled = false, name, renderLens}: SettingSwitchProps) {
  const id = useId()
  const button = useRef<HTMLButtonElement>(null)
  const gesture = useRef<Gesture | null>(null)
  const suppressPointerClick = useRef(false)
  const [pressed, setPressed] = useState(false)
  const [dragPosition, setDragPosition] = useState<number | null>(null)
  const height = heights[size]
  const width = 137 * height / 60
  const knobWidth = 81 * height / 60
  const knobHeight = 51 * height / 60
  const pad = (height - knobHeight) / 2
  const travel = width - knobWidth - 2 * pad
  const position = dragPosition ?? Number(checked)
  const clear = (cancelClick: boolean) => {
    const old = gesture.current
    gesture.current = null
    if (old && cancelClick) suppressPointerClick.current = true
    setPressed(false)
    setDragPosition(null)
    if (old && button.current?.hasPointerCapture?.(old.id)) button.current.releasePointerCapture(old.id)
  }
  // A new owner state or disabled control invalidates all in-flight visual/gesture state.
  useLayoutEffect(() => {
    if (gesture.current) clear(true)
  }, [checked, disabled])
  const pointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (disabled || !event.isPrimary || event.button !== 0 || gesture.current) return
    suppressPointerClick.current = false
    gesture.current = {id:event.pointerId,x:event.clientX-event.currentTarget.getBoundingClientRect().left,y:event.clientY,from:checked,
      travel,dragging:false,position:Number(checked),samples:[{x:event.clientX-event.currentTarget.getBoundingClientRect().left,t:event.timeStamp}]}
    setPressed(true)
    // Capture only after horizontal intent; native vertical scrolling remains possible.
  }
  const pointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const g = gesture.current
    if (!g || g.id !== event.pointerId) return
    const local=event.clientX-event.currentTarget.getBoundingClientRect().left
    g.samples=retainSettingSwitchTrail(g.samples,{x:local,t:event.timeStamp})
    const dx = local-g.x, dy = event.clientY-g.y
    if (!g.dragging) {
      if (Math.abs(dy) >= 6 && Math.abs(dy) > Math.abs(dx)) { clear(true); return }
      if (Math.abs(dx) < 3 || Math.abs(dx) <= Math.abs(dy)) return
      g.dragging = true
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    g.position=clamp(Number(g.from)+dx/g.travel)
    setDragPosition(g.position)
  }
  const pointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    const g = gesture.current
    if (!g || g.id !== event.pointerId) return
    if (!g.dragging) { clear(false); return } // ordinary press activates through native click
    let next = settingSwitchDragSettlesOn(g.position)
    // Use physical button-relative samples, as the pinned Switch does. The
    // shared threshold/window helper only decides a fast release; cancellation
    // and stale pointer ownership are checked above.
    if(event.isTrusted){
      const local=event.clientX-event.currentTarget.getBoundingClientRect().left
      const flick=settingSwitchFlickTarget(g.samples,local,event.timeStamp)
      if(flick!==null)next=flick
    }
    clear(true)
    if (!disabled && checked===g.from && next!==checked) onCheckedChange(next)
  }
  const cancel = (event: PointerEvent<HTMLButtonElement>) => {
    if (gesture.current?.id===event.pointerId) clear(true)
  }
  const style = {
    '--ks-width':width+'px','--ks-height':height+'px',
    '--ks-knob-width':knobWidth+'px','--ks-knob-height':knobHeight+'px',
    '--ks-pad':pad+'px','--ks-offset':(position*travel)+'px',
  } as CSSProperties
  return (
    <div className="kp-setting-switch" data-label-side={labelSide} data-disabled={disabled || undefined}>
      <button ref={button} id={id} type="button" role="switch" aria-labelledby={id+'-label'}
        aria-describedby={description ? id+'-description' : undefined} aria-checked={checked} disabled={disabled}
        data-glass-host={renderLens && !disabled ? '' : undefined}
        className="kp-setting-switch-button" style={style}
        data-held={pressed || undefined} data-dragging={dragPosition!==null || undefined}
        onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp}
        onPointerCancel={cancel} onLostPointerCapture={cancel}
        onPointerLeave={e => { if (!gesture.current?.dragging) cancel(e) }}
        onKeyDown={e => {
          if (!e.repeat && (e.key === ' ' || e.key === 'Enter')) setPressed(true)
        }}
        onKeyUp={e => {
          if (e.key === ' ' || e.key === 'Enter') setPressed(false)
        }}
        onBlur={() => { if (gesture.current) clear(true); else setPressed(false) }}
        onClick={e => {
          if (e.detail>0 && suppressPointerClick.current) { suppressPointerClick.current=false; return }
          if (!disabled && !gesture.current) onCheckedChange(!checked)
        }}>
        <span className="kp-setting-switch-track" aria-hidden="true">
          {!disabled && renderLens?.({pressed,dragging:dragPosition!==null,position,width:knobWidth,height:knobHeight,
            trackWidth:width,trackHeight:height,lensWidth:knobWidth*1.55,lensHeight:knobHeight*1.55})}
          <span className="kp-setting-switch-thumb">
          </span>
        </span>
      </button>
      <label className="kp-setting-switch-label" htmlFor={id} onClick={() => { suppressPointerClick.current=false }}>
        <span id={id+'-label'}>{label}</span>
        {description && <span id={id+'-description'}>{description}</span>}
      </label>
      {name && checked && !disabled && <input type="hidden" name={name} value="on" />}
    </div>
  )
}
