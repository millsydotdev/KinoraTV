import { useState, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { ProgressBar } from '../design-system/Feedback'
import { Icon } from '../Icon'
import { PrismSceneDecoration, type PrismSceneOptions } from './PrismSceneDecoration'
import './prism-controls.css'
import './prism-disclosure-optical.css'

type DisclosureItem = {
  key: string
  label: string
  panel: ReactNode
}

/** Let the browser preserve disclosure and focus behavior without intercepting keys. */
export function PrismAccordion({ label, items, groupName, optical, tiles = false }: {
  label: string
  items: readonly DisclosureItem[]
  /** Supply a group unique within the document for mutually exclusive sections. */
  groupName?: string
  /** Opt in to per-tile first-party optics over this explicitly registered scene. */
  optical?: PrismSceneOptions
  tiles?: boolean
}) {
  const radius = optical?.radius ?? 18
  // Mirror the browser's disclosure state for the paint geometry only.
  // The browser still owns toggling, keyboard activation and name grouping.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const clustered = tiles && !!optical
  const group = useRef<HTMLDivElement>(null)
  const syncPaint = () => {
    if (!clustered || !group.current) return
    const rows = group.current.querySelectorAll<HTMLDetailsElement>(':scope > .kp-disclosure-optical-shell > details')
    const next = new Set(items.filter((_, i) => rows[i]?.open).map(item => item.key))
    setExpanded(previous => previous.size === next.size && [...next].every(key => previous.has(key)) ? previous : next)
  }
  useLayoutEffect(syncPaint, [items, clustered])
  return (
    <div ref={group} className="kp-accordion" role="group" aria-label={label} data-tiles={clustered || undefined} data-optical={optical ? '' : undefined}>
      {items.map((item, index) => {
        const closed = (i:number) => !!items[i] && !expanded.has(items[i]!.key)
        const above = clustered && closed(index) && closed(index-1)
        const below = clustered && closed(index) && closed(index+1)
        const seam = above ? below ? 'both' : 'top' : below ? 'bottom' : undefined
        const details = <details key={item.key} name={groupName} onToggle={clustered ? syncPaint : undefined} className={optical ? 'kp-disclosure-optical' : undefined}>
          <summary><span>{item.label}</span><Icon name="down" size={16} /></summary>
          <div className="kp-disclosure-content">{item.panel}</div>
        </details>
        return optical ? <div key={item.key} className="kp-disclosure-optical-shell" data-seam={seam}
          style={{ '--kp-disclosure-optical-radius': `${radius}px` } as CSSProperties}>
          <PrismSceneDecoration options={clustered ? {...optical,joinedEdges:seam} : optical} defaultRadius={18} defaultMaterial="clear" family="card" />
          {details}
        </div> : details
      })}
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
