import { forwardRef, useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ButtonHTMLAttributes, type HTMLAttributes } from 'react'
import { Button, type ButtonProps } from '../design-system/Button'
import { Badge, type BadgeProps } from '../design-system/Badge'
import { Card, type CardProps } from '../design-system/Card'
import { Input, type InputProps } from '../design-system/Input'
import { Icon } from '../Icon'
import { PrismSceneDecoration, type PrismSceneOptions } from './PrismSceneDecoration'
import './prism-controls.css'

type OpticalButtonProps = ButtonProps & { optical?: PrismSceneOptions }
const opticalButtonGeometry = { small: { radius: 16, icon: 14 }, medium: { radius: 20, icon: 16 }, large: { radius: 24, icon: 18 } } as const

/** A caller may explicitly register its own actual background. Other callers
 * continue to use their native Appearance material, without sampling the DOM. */
export const PrismButton = forwardRef<HTMLButtonElement, OpticalButtonProps>(function PrismButton(
  { className = '', optical, decoration, size = 'medium', variant = 'secondary', iconSize, style, ...props }, ref,
) {
  const geometry = opticalButtonGeometry[size]
  const useScene = !!optical && (variant === 'secondary' || variant === 'accent') && !decoration
  return <Button {...props} size={size} variant={variant} ref={ref}
    iconSize={iconSize ?? (useScene ? geometry.icon : 18)}
    decorationLayout={useScene}
    style={useScene && optical && optical.radius !== undefined ? { ...style, borderRadius: optical.radius } : style}
    decoration={useScene && optical ? <PrismSceneDecoration options={optical} defaultRadius={geometry.radius} defaultMaterial="hybrid" family="button" /> : decoration}
    className={`kp-control kp-button ${useScene ? 'kp-scene-host kp-scene-button' : ''} ${className}`} />
})
export function PrismBadge({ className = '', ...props }: BadgeProps) {
  return <Badge {...props} className={`kp-badge ${className}`} />
}
export const PrismCard = forwardRef<HTMLDivElement, CardProps & { optical?: PrismSceneOptions }>(function PrismCard(
  { className = '', optical, decoration, variant = 'default', style, ...props }, ref,
) {
  const useScene = !!optical && (variant === 'default' || variant === 'surface') && !decoration && !props.onClick
  return <Card {...props} variant={variant} ref={ref}
    style={useScene && optical && optical.radius !== undefined ? { ...style, borderRadius: optical.radius } : style}
    decoration={useScene && optical ? <PrismSceneDecoration options={optical} defaultRadius={28} defaultMaterial="frosted" family="card" /> : decoration}
    className={`kp-card ${useScene ? 'kp-scene-host kp-scene-card' : ''} ${className}`} />
})
export const PrismInput = forwardRef<HTMLInputElement, InputProps>(function PrismInput({ className = '', clearable = true, ...props }, ref) {
  return <Input {...props} clearable={clearable} ref={ref} className={`kp-control kp-input ${className}`} />
})
export { PrismCheckbox } from './PrismCheckbox'

type PrismSwitchProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'onClick' | 'type' | 'role' | 'aria-checked' | 'aria-label'> & {
  label: string
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  directionalGesture?: boolean
}
export const PrismSwitch = forwardRef<HTMLButtonElement, PrismSwitchProps>(function PrismSwitch(
  { label, checked, onCheckedChange, className = '', directionalGesture = false, ...props }, ref,
) {
  const pointer = useRef<{ id: number; x: number; y: number; travel: number; sign: number; from: number; dragging: boolean; samples: { x: number; time: number }[]; direction: number } | null>(null)
  const suppressPointerClick = useRef(false)
  const release = (event: PointerEvent<HTMLButtonElement>, commit: boolean) => {
    const drag = pointer.current
    if (!drag || drag.id !== event.pointerId) return
    pointer.current = null
    const control = event.currentTarget
    control.removeAttribute('data-switch-dragging')
    control.style.removeProperty('--kp-switch-drag-x')
    if (control.hasPointerCapture?.(drag.id)) control.releasePointerCapture(drag.id)
    if (!commit || drag.dragging) suppressPointerClick.current = true
    // An external controlled change owns the state and invalidates this gesture.
    if (!commit || !drag.dragging || Number(checked) !== drag.from || control.disabled) return
    const logical = (event.clientX - drag.x) * drag.sign
    let next = drag.from + logical / drag.travel >= 0.5
    // Only an explicit lab-directional touch drag can use a velocity decision.
    // A pointer-up without new movement never refreshes the sampled motion.
    if (next === checked && event.pointerType === 'touch' && event.isTrusted) {
      const end = drag.samples.at(-1)
      const targetSign = checked ? -1 : 1
      const start = end && drag.samples.find(sample => end.time - sample.time >= 6 && end.time - sample.time <= 80)
      if (end && start && event.timeStamp >= end.time && event.timeStamp - end.time <= 55
        && targetSign * logical >= 6 && targetSign * (logical - end.x) >= -.5) {
        const motion = targetSign * (end.x - start.x)
        if (motion >= 3 && motion / (end.time - start.time) >= .15) next = !checked
      }
    }
    if (next !== checked) onCheckedChange(next)
  }
  return (
    <button {...props} ref={ref} type="button" role="switch" aria-checked={checked}
      data-switch-gestures={directionalGesture || undefined}
      className={`kp-control kp-switch ${className}`}
      onPointerDown={(event) => {
        props.onPointerDown?.(event)
        if (!directionalGesture || event.defaultPrevented || !event.isPrimary || event.button !== 0 || pointer.current || event.currentTarget.disabled) return
        suppressPointerClick.current = false
        const track = (event.target as Element).closest('.kp-switch-track')
        const thumb = track?.firstElementChild
        if (!track || !thumb) return
        const style = getComputedStyle(track)
        const px = (value: string) => Number.parseFloat(value) || 0
        const travel = track.getBoundingClientRect().width - thumb.getBoundingClientRect().width
          - px(style.borderLeftWidth) - px(style.borderRightWidth) - px(style.paddingLeft) - px(style.paddingRight)
        if (travel < 1) return
        pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY, travel,
          sign: style.direction === 'rtl' ? -1 : 1, from: Number(checked), dragging: false, samples: [{x:0,time:event.timeStamp}], direction:0 }
      }}
      onPointerMove={(event) => {
        props.onPointerMove?.(event)
        const drag = pointer.current
        if (!drag || drag.id !== event.pointerId || event.defaultPrevented) return
        const dx = event.clientX - drag.x, dy = event.clientY - drag.y
        if (event.pointerType === 'touch' && event.isTrusted) {
          const x = dx * drag.sign, prior = drag.samples.at(-1)
          if (prior && Math.abs(x - prior.x) >= .5) {
            const direction = Math.sign(x-prior.x)
            if (drag.direction && drag.direction !== direction) drag.samples = [prior]
            drag.direction = direction
            drag.samples.push({x,time:event.timeStamp})
            drag.samples = drag.samples.filter(sample=>event.timeStamp-sample.time<=80).slice(-8)
          }
        }
        if (!drag.dragging) {
          if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) >= 6) { release(event, false); return }
          if (Math.abs(dx) < 6 || Math.abs(dx) <= Math.abs(dy)) return
          drag.dragging = true
          event.currentTarget.setPointerCapture(event.pointerId)
          event.currentTarget.dataset.switchDragging = 'true'
        }
        const position = Math.min(1, Math.max(0, drag.from + dx * drag.sign / drag.travel))
        event.currentTarget.style.setProperty('--kp-switch-drag-x', `${(position - drag.from) * drag.travel * drag.sign}px`)
      }}
      onPointerUp={(event) => {
        props.onPointerUp?.(event)
        release(event, !event.defaultPrevented)
      }}
      onPointerCancel={(event) => { props.onPointerCancel?.(event); release(event, false) }}
      onLostPointerCapture={(event) => {
        props.onLostPointerCapture?.(event)
        // Implicit touch capture can move from the thumb to this button during axis lock.
        if (event.target === event.currentTarget) release(event, false)
      }}
      onPointerLeave={(event) => {
        props.onPointerLeave?.(event)
        if (pointer.current && !pointer.current.dragging) release(event, false)
      }}
      onClick={(event) => {
        if (directionalGesture && event.detail > 0 && suppressPointerClick.current) {
          suppressPointerClick.current = false
          return
        }
        onCheckedChange(!checked)
      }}>
      <span>{label}</span>
      <span className="kp-switch-track" aria-hidden="true"><span /></span>
    </button>
  )
})

export function PrismButtonGroup({ className = '', ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} role="group" className={`kp-button-group ${className}`} />
}

export type PrismActionState = 'ready' | 'pending' | 'success' | 'error'
interface PrismActionButtonProps extends Omit<ButtonProps, 'loading' | 'success' | 'onClick' | 'onKeyDown' | 'type' | 'aria-disabled' | 'aria-busy'> {
  /** Optional owned scene for the two independent resting capsules. */
  restingOptics?: PrismSceneOptions
  /** Keep one registered tinted surface as a plain text action resolves. */
  feedbackOptics?: boolean
  state: PrismActionState
  message: string
  onAction: () => void
  pendingLabel?: string
  successLabel?: string
  errorLabel?: string
  /** An async one-shot owner may retain the successful state until explicit reset. */
  completed?: boolean
}
export const PrismActionButton = forwardRef<HTMLButtonElement, PrismActionButtonProps>(function PrismActionButton(
  { state, message, onAction, disabled, children, restingOptics, pendingLabel, successLabel, errorLabel,
    completed=false, feedbackOptics=false, icon='right', iconRight, iconSize=18, className='', variant='primary', ...props }, ref,
) {
  const pending = state === 'pending'
  const tinted = restingOptics?.profile === 'action-tint-dark' &&
    !!restingOptics.tint && restingOptics.edgeFamily === 'button' && restingOptics.light !== 'light' &&
    (restingOptics.material ?? 'hybrid') === 'hybrid'
  const feedback = feedbackOptics && tinted && typeof children === 'string' && !iconRight &&
    (pending || state === 'success')
  const painted = (feedback || (state === 'ready' && !completed)) && !disabled && !props.decoration && restingOptics?.scene
  const layer = painted && restingOptics
    ? <PrismSceneDecoration options={restingOptics} family="button" defaultMaterial="hybrid" defaultRadius={24} />
    : null
  const combined = !!layer && tinted
  const merged = combined && feedback
  const blocked = pending || completed || disabled
  const label=state==='pending'?pendingLabel??children:state==='success'?successLabel??children:state==='error'?errorLabel??children:children
  return (
    <div className="kp-action" data-action-state={state} data-rest-optics={layer ? "requested" : undefined}>
      <PrismButton {...props} variant={variant} className={`kp-action-button ${combined?'kp-action-joined ':''}${className}`}
        data-action-feedback={merged ? state : undefined}
        decoration={combined ? layer : props.decoration} type="button" ref={ref} disabled={disabled}
        aria-disabled={blocked || undefined} aria-busy={pending || undefined}
        onClick={() => { if (!blocked) onAction() }}>
        {merged ? <>
          <span className="kp-action-reserve" aria-hidden="true">{children}</span>
          <span className="kp-action-response">
            <span className="kp-action-face"><span key={state}>{label}</span></span>
            <span className="kp-action-glyph" aria-hidden="true">
              <svg width={iconSize} height={iconSize} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {pending ? <circle className="kp-action-progress" cx="10" cy="10" r="7.5" pathLength="100" strokeDasharray="80 20"/>
                  : <path d="M3.6 10.3 8.8 15.5 16.6 4.6"/>}
              </svg>
            </span>
          </span>
        </> : <>
        <span className="kp-action-face">{!combined&&layer}<span>{label}</span>{iconRight&&<Icon name={iconRight} size={iconSize}/>}</span>
        <span className="kp-action-glyph" aria-hidden="true">{!combined&&layer}
          {pending?<span className="kp-action-spinner"/>:combined && icon==='forwardArrow'
            ? <svg className="kp-action-forward" aria-hidden="true" width={iconSize} height={iconSize} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M2.9 9H14M8.7 3.6 14.1 9l-5.4 5.4"/>
              </svg>
            : <Icon name={state==='success'?'check':state==='error'?'rotateCw':icon} size={iconSize}/>}
        </span>
        </>}
      </PrismButton>
      <span role="status" aria-atomic="true">{message}</span>
    </div>
  )
})

interface PrismAsyncActionButtonProps extends Omit<PrismActionButtonProps,'state'|'message'|'onAction'|'completed'> {
  onAction:()=>Promise<unknown>
  pendingMessage:string
  successMessage:string
  errorMessage:string
  onActionError?:(error:unknown)=>void
  resetKey?: string|number
  resetAfter?: number
}

/** Independent actual promise owner. The visual state follows resolution, not
 * an animation timer. A retired reset/unmounted promise cannot publish. */
export const PrismAsyncActionButton=forwardRef<HTMLButtonElement,PrismAsyncActionButtonProps>(function PrismAsyncActionButton(
  {onAction,pendingMessage,successMessage,errorMessage,onActionError,resetKey,resetAfter,disabled,...props},ref,
){
  const [state,setState]=useState<PrismActionState>('ready')
  const generation=useRef(0),admitted=useRef(false)
  useLayoutEffect(()=>{
    generation.current++;admitted.current=false;setState('ready')
    return ()=>{generation.current++;admitted.current=false}
  },[resetKey])
  useEffect(()=>{
    if(state!=='success'||!Number.isFinite(resetAfter)||!resetAfter||resetAfter<0)return
    const exact=generation.current
    const timer=window.setTimeout(()=>{if(generation.current===exact){admitted.current=false;setState('ready')}},Math.min(resetAfter,60000))
    return ()=>window.clearTimeout(timer)
  },[state,resetAfter])
  const run=()=>{
    if(admitted.current||disabled||state==='success')return
    admitted.current=true
    const exact=++generation.current
    setState('pending')
    void (async()=>{
      try{
        const result=onAction()
        if(!result||typeof result.then!=='function')throw new Error('Action did not return a promise')
        await result
        if(generation.current===exact)setState('success')
      }catch(error){
        if(generation.current!==exact)return
        admitted.current=false;setState('error')
        try{onActionError?.(error)}catch{/* A reporting callback cannot change the actual rejected state. */}
      }
    })()
  }
  const message=state==='pending'?pendingMessage:state==='success'?successMessage:state==='error'?errorMessage:''
  return <PrismActionButton {...props} ref={ref} disabled={disabled} state={state} completed={state==='success'} message={message} onAction={run}/>
})
