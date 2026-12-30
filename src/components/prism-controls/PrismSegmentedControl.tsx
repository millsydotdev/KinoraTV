import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import './prism-segmented-control.css'

export type PrismSegmentedOption<T extends string = string> = {
  value: T
  label: ReactNode
  icon?: ReactNode
  disabled?: boolean
  'aria-label'?: string
}

/** First-party form-capable segmented radio control. It is separate from
 * PrismTabs, whose tab/panel semantics remain appropriate for real tabs. */
export function PrismSegmentedControl<T extends string>({
  label, options, selected, onSelectionChange, name, orientation = 'horizontal', size = 'md', responsive = false,
}: {
  label: string
  options: readonly PrismSegmentedOption<T>[]
  selected: T | null
  onSelectionChange: (value: T) => void
  name?: string
  orientation?: 'horizontal' | 'vertical'
  size?: 'sm' | 'md' | 'lg'
  /** Large above 359 CSS px, compact below, matching the pinned range demo. */
  responsive?: boolean
}) {
  const group = useRef<HTMLDivElement>(null)
  const buttons = useRef(new Map<T, HTMLButtonElement>())
  const enabled = options.filter(option => !option.disabled)
  const selectedEnabled = enabled.some(option => option.value === selected)
  const tabStop = selectedEnabled ? selected : enabled[0]?.value

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, current: T) => {
    const rtl = orientation === 'horizontal' && group.current !== null &&
      group.current.ownerDocument.defaultView?.getComputedStyle(group.current).direction === 'rtl'
    const nextKey = orientation === 'vertical' ? 'ArrowDown' : rtl ? 'ArrowLeft' : 'ArrowRight'
    const previousKey = orientation === 'vertical' ? 'ArrowUp' : rtl ? 'ArrowRight' : 'ArrowLeft'
    const index = enabled.findIndex(option => option.value === current)
    if(event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||event.nativeEvent.isComposing)return
    let target: PrismSegmentedOption<T> | undefined
    if (event.key === nextKey && enabled.length) target = enabled[(index + 1) % enabled.length]
    else if (event.key === previousKey && enabled.length) target = enabled[(index + enabled.length - 1) % enabled.length]
    else if (event.key === 'Home') target = enabled[0]
    else if (event.key === 'End') target = enabled.at(-1)
    if (!target) return
    event.preventDefault()
    if(target.value!==selected)onSelectionChange(target.value)
    buttons.current.get(target.value)?.focus()
  }

  return <div ref={group} className="kp-segmented-control" role="radiogroup" aria-label={label}
    aria-orientation={orientation} data-orientation={orientation} data-size={size} data-responsive={responsive||undefined}>
    {options.map(option => <span className="kp-segmented-option" key={option.value}>
      {name && <input className="kp-segmented-native" type="radio" name={name} value={option.value}
        checked={selected === option.value} disabled={option.disabled} readOnly aria-hidden="true" tabIndex={-1}/>}
      <button ref={node => { if (node) buttons.current.set(option.value,node); else buttons.current.delete(option.value) }}
        type="button" role="radio" aria-checked={selected === option.value} aria-label={option['aria-label']}
        tabIndex={tabStop === option.value ? 0 : -1} disabled={option.disabled}
        className="kp-segmented-choice" onClick={() => !option.disabled&&option.value!==selected&&onSelectionChange(option.value)}
        onKeyDown={event => onKeyDown(event,option.value)}>
        {option.icon && <span className="kp-segmented-icon" aria-hidden="true">{option.icon}</span>}
        <span className="kp-segmented-label">{option.label}</span>
      </button>
    </span>)}
  </div>
}
