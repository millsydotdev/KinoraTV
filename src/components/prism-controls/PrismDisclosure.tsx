import type { ReactNode } from 'react'
import { ProgressBar } from '../design-system/Feedback'
import { Icon } from '../Icon'
import './prism-controls.css'

type DisclosureItem = {
  key: string
  label: string
  panel: ReactNode
}

/** Let the browser preserve disclosure and focus behavior without intercepting keys. */
export function PrismAccordion({ label, items, groupName }: {
  label: string
  items: readonly DisclosureItem[]
  /** Supply a group unique within the document for mutually exclusive sections. */
  groupName?: string
}) {
  return (
    <div className="kp-accordion" role="group" aria-label={label}>
      {items.map(item => (
        <details key={item.key} name={groupName}>
          <summary><span>{item.label}</span><Icon name="down" size={16} /></summary>
          <div className="kp-disclosure-content">{item.panel}</div>
        </details>
      ))}
    </div>
  )
}

export function PrismCounter({ label, formattedValue, announce = false }: {
  label: string
  /** The caller owns formatting and text fallback, including units and localization. */
  formattedValue: string
  announce?: boolean
}) {
  return <span className="kp-counter" aria-live={announce ? 'polite' : undefined}
    aria-atomic={announce || undefined}>{label} <span>{formattedValue}</span></span>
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
