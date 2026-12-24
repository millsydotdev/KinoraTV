import { forwardRef, useId, useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { Select, type SelectProps } from '../design-system/Select'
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
  onValueChange: (value: number) => void
}

export function PrismSlider({ label, value, min, max, step = 1, valueText, disabled, onValueChange }: PrismSliderProps) {
  const id = useId()
  const valid = Number.isFinite(min) && Number.isFinite(max) && min < max && Number.isFinite(step) && step > 0
  const bounded = valid ? Math.max(min, Math.min(max, Number.isFinite(value) ? value : min)) : 0
  const fill = valid ? (bounded - min) / (max - min) * 100 : 0
  return (
    <div className="kp-slider" style={{'--kp-slider-fill': `${fill}%`} as CSSProperties}>
      <div className="kp-slider-heading"><label htmlFor={id}>{label}</label>
        <span aria-hidden="true">{valid ? valueText ?? bounded : 'Unavailable'}</span>
      </div>
      <input id={id} type="range" min={valid ? min : 0} max={valid ? max : 1} step={valid ? step : 1}
        value={bounded} aria-valuetext={valid ? valueText : undefined} disabled={!valid || disabled}
        onChange={event => {
          const next = event.currentTarget.valueAsNumber
          if (valid && Number.isFinite(next) && next >= min && next <= max) onValueChange(next)
        }} />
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
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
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
