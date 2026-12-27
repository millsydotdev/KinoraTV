import { forwardRef, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { Select, type SelectProps } from '../design-system/Select'
import { OpticalSliderLayer } from '../OpticalSliderLayer'
import { Icon, type IconName } from '../Icon'
import './prism-controls.css'

export const PrismSelect = forwardRef<HTMLSelectElement, SelectProps>(function PrismSelect({ className = '', ...props }, ref) {
  return <Select {...props} ref={ref} className={`kp-select ${className}`} />
})

interface PrismSliderProps {
  label: string
  value: number
  min: number
  max: number
  step?: number
  valueText?: string
  disabled?: boolean
  startIcon?: IconName
  endIcon?: IconName
  onValueChange: (value: number) => void
}

export function PrismSlider({ label, value, min, max, step = 1, valueText, disabled, startIcon, endIcon, onValueChange }: PrismSliderProps) {
  const id = useId()
  const [pressed, setPressed] = useState(false)
  const pressedPointerId = useRef<number | null>(null)
  const pressedKeys = useRef(new Set<string>())
  const valid = Number.isFinite(min) && Number.isFinite(max) && min < max && Number.isFinite(step) && step > 0
  const bounded = valid ? Math.max(min, Math.min(max, Number.isFinite(value) ? value : min)) : 0
  const stepCount = valid ? Math.floor((max - min) / step + 1e-9) : 0
  const snapped = valid
    ? Math.max(min, Math.min(min + stepCount * step, min + Math.round((bounded - min) / step) * step))
    : 0
  const ratio = valid ? (snapped - min) / (max - min) : 0
  const fill = ratio * 100
  const releasePointer = (pointerId: number) => {
    if (pressedPointerId.current !== pointerId) return
    pressedPointerId.current = null
    setPressed(pressedKeys.current.size > 0)
  }
  const pressKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ', 'Enter'].includes(event.key)) return
    pressedKeys.current.add(event.code || event.key)
    setPressed(true)
  }
  const releaseKey = (event: KeyboardEvent<HTMLInputElement>) => {
    pressedKeys.current.delete(event.code || event.key)
    if (pressedKeys.current.size === 0 && pressedPointerId.current === null) setPressed(false)
  }
  return (
    <div className="kp-slider" style={{'--kp-slider-fill': `${fill}%`} as CSSProperties}>
      <div className="kp-slider-heading"><label htmlFor={id}>{label}</label>
        <span aria-hidden="true">{valid ? valueText ?? snapped : 'Unavailable'}</span>
      </div>
      <div className={startIcon || endIcon ? 'kp-slider-range-row' : undefined}>
        {startIcon && <Icon name={startIcon} size={16} className="kp-slider-extent-icon" aria-hidden="true" />}
        <div className="kp-slider-control" data-pressed={pressed || undefined} data-disabled={!valid || disabled || undefined}>
          <OpticalSliderLayer value={snapped} min={valid ? min : 0} max={valid ? max : 1} disabled={!valid || disabled} pressed={pressed} />
          <input id={id} type="range" min={valid ? min : 0} max={valid ? max : 1} step={valid ? step : 1}
          value={snapped} aria-valuetext={valid ? valueText : undefined} disabled={!valid || disabled}
          onPointerDown={event => {
            if (!event.isPrimary || event.button !== 0) return
            pressedPointerId.current = event.pointerId
            setPressed(true)
          }}
          onPointerUp={event => releasePointer(event.pointerId)}
          onPointerCancel={event => releasePointer(event.pointerId)}
          onLostPointerCapture={event => releasePointer(event.pointerId)}
          onKeyDown={pressKey}
          onKeyUp={releaseKey}
          onBlur={() => { pressedPointerId.current = null; pressedKeys.current.clear(); setPressed(false) }}
          onChange={event => {
            const next = event.currentTarget.valueAsNumber
            if (valid && Number.isFinite(next) && next >= min && next <= max) onValueChange(next)
          }} />
        </div>
        {endIcon && <Icon name={endIcon} size={16} className="kp-slider-extent-icon" aria-hidden="true" />}
      </div>
    </div>
  )
}

interface PrismTab {
  key: string
  label: string
  panel: ReactNode
  disabled?: boolean
}
interface PrismTabsProps {
  label: string
  selected: string
  tabs: readonly PrismTab[]
  onSelectionChange: (key: string) => void
  orientation?: 'horizontal' | 'vertical'
}
export function PrismTabs({ label, selected, tabs, onSelectionChange, orientation = 'horizontal' }: PrismTabsProps) {
  const id = useId()
  const refs = useRef(new Map<string, HTMLButtonElement>())
  const chosen = tabs.find(tab => tab.key === selected && !tab.disabled)
  const allowed = tabs.filter(tab => !tab.disabled)
  const tabStop = chosen ?? allowed[0]
  const move = (event: KeyboardEvent<HTMLButtonElement>, key: string) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl'
    const prior = orientation === 'vertical' ? 'ArrowUp' : rtl ? 'ArrowRight' : 'ArrowLeft'
    const next = orientation === 'vertical' ? 'ArrowDown' : rtl ? 'ArrowLeft' : 'ArrowRight'
    const index = allowed.findIndex(tab => tab.key === key)
    if (index < 0) return
    let target: PrismTab | undefined
    if (event.key === prior) target = allowed[(index + allowed.length - 1) % allowed.length]
    if (event.key === next) target = allowed[(index + 1) % allowed.length]
    if (event.key === 'Home') target = allowed[0]
    if (event.key === 'End') target = allowed.at(-1)
    if (!target) return
    event.preventDefault()
    refs.current.get(target.key)?.focus()
    if (selected !== target.key) onSelectionChange(target.key)
  }
  return (
    <div className="kp-tabs" data-orientation={orientation}>
      <div className="kp-tabs-strip" role="tablist" aria-label={label} aria-orientation={orientation}>
        {tabs.map((tab, index) => (
          <button key={tab.key} type="button" role="tab" id={`${id}-tab-${index}`}
            aria-selected={chosen?.key === tab.key} aria-controls={`${id}-panel-${index}`}
            tabIndex={tabStop?.key === tab.key ? 0 : -1} disabled={tab.disabled}
            ref={element => {
              if (element) refs.current.set(tab.key, element)
              else refs.current.delete(tab.key)
            }}
            onClick={() => { if (chosen?.key !== tab.key) onSelectionChange(tab.key) }}
            onKeyDown={event => move(event, tab.key)}>{tab.label}</button>
        ))}
      </div>
      {tabs.map((tab, index) => (
        <div key={tab.key} role="tabpanel" id={`${id}-panel-${index}`}
          aria-labelledby={`${id}-tab-${index}`} tabIndex={0}
          hidden={chosen?.key !== tab.key}>{tab.panel}</div>
      ))}
    </div>
  )
}
