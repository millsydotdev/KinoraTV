import { forwardRef, useRef, type PointerEvent, type ButtonHTMLAttributes, type HTMLAttributes } from 'react'
import { Button, type ButtonProps } from '../design-system/Button'
import { Badge, type BadgeProps } from '../design-system/Badge'
import { Card, type CardProps } from '../design-system/Card'
import { Input, type InputProps } from '../design-system/Input'
import { Checkbox, type CheckboxProps } from '../design-system/Checkbox'
import './prism-controls.css'

export const PrismButton = forwardRef<HTMLButtonElement, ButtonProps>(function PrismButton({ className = '', ...props }, ref) {
  return <Button {...props} ref={ref} className={`kp-control kp-button ${className}`} />
})
export function PrismBadge({ className = '', ...props }: BadgeProps) {
  return <Badge {...props} className={`kp-badge ${className}`} />
}
export const PrismCard = forwardRef<HTMLDivElement, CardProps>(function PrismCard({ className = '', ...props }, ref) {
  return <Card {...props} ref={ref} className={`kp-card ${className}`} />
})
export const PrismInput = forwardRef<HTMLInputElement, InputProps>(function PrismInput({ className = '', ...props }, ref) {
  return <Input {...props} ref={ref} className={`kp-control kp-input ${className}`} />
})
export const PrismCheckbox = forwardRef<HTMLInputElement, CheckboxProps>(function PrismCheckbox({ className = '', ...props }, ref) {
  return <Checkbox {...props} ref={ref} className={`kp-checkbox ${className}`} />
})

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
  state: PrismActionState
  message: string
  onAction: () => void
}
export const PrismActionButton = forwardRef<HTMLButtonElement, PrismActionButtonProps>(function PrismActionButton(
  { state, message, onAction, disabled, children, ...props }, ref,
) {
  const pending = state === 'pending'
  return (
    <div className="kp-action" data-action-state={state}>
      <PrismButton {...props} type="button" ref={ref} disabled={disabled}
        aria-disabled={pending || disabled || undefined} aria-busy={pending || undefined}
        onClick={() => { if (!pending && !disabled) onAction() }}>{children}</PrismButton>
      <span role="status" aria-atomic="true">{message}</span>
    </div>
  )
})
