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
type Gesture = { id: number; x: number; y: number; from: boolean; sign: number; travel: number; dragging: boolean; samples: {x: number; t: number}[] }
const clamp = (n: number) => Math.max(0, Math.min(1, n))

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
    gesture.current = {id:event.pointerId,x:event.clientX,y:event.clientY,from:checked,
      sign:getComputedStyle(event.currentTarget).direction === 'rtl' ? -1 : 1,
      travel,dragging:false,samples:[{x:0,t:event.timeStamp}]}
    setPressed(true)
    // Capture only after horizontal intent; native vertical scrolling remains possible.
  }
  const pointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const g = gesture.current
    if (!g || g.id !== event.pointerId) return
    const dx = (event.clientX-g.x)*g.sign, dy = event.clientY-g.y
    if (!g.dragging) {
      if (Math.abs(dy) >= 6 && Math.abs(dy) > Math.abs(dx)) { clear(true); return }
      if (Math.abs(dx) < 6 || Math.abs(dx) <= Math.abs(dy)) return
      g.dragging = true
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    const previous = g.samples.at(-1)
    if (previous && Math.abs(dx-previous.x) >= .5) {
      // Retain real movement samples only; release cannot manufacture velocity.
      const prior = g.samples.at(-2)
      if (prior && Math.sign(dx-previous.x) !== Math.sign(previous.x-prior.x)) g.samples = [previous]
      g.samples.push({x:dx,t:event.timeStamp})
      g.samples = g.samples.filter(s => event.timeStamp-s.t <= 80).slice(-8)
    }
    setDragPosition(clamp(Number(g.from)+dx/g.travel))
  }
  const pointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    const g = gesture.current
    if (!g || g.id !== event.pointerId) return
    const dx = (event.clientX-g.x)*g.sign
    if (!g.dragging) { clear(false); return } // ordinary press activates through native click
    let next = clamp(Number(g.from)+dx/g.travel) >= .5
    const end = g.samples.at(-1)
    const start = end && g.samples.find(s => end.t-s.t >= 6 && end.t-s.t <= 80)
    // Trusted pointer movement, short recent trail, no click or stale release replay.
    if (event.isTrusted && end && start && event.timeStamp>=end.t && event.timeStamp-end.t<=55) {
      const velocity = (end.x-start.x)/(end.t-start.t)
      if (Math.abs(velocity)>=.15 && Math.abs(end.x-start.x)>=3 && Math.abs(dx)>=6
        && Math.sign(velocity)*(dx-end.x)>=-.5) next=velocity>0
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
