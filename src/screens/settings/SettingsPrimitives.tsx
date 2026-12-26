import { useId, type ReactNode } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { CollapsibleSection } from '../../components/CollapsibleSection'

const PENDING = 'Applies to films and series'

export function Row({
  title,
  hint,
  pending,
  badge,
  children,
  htmlFor,
  id,
  recordKind,
}: {
  title: string
  hint?: string
  pending?: boolean
  badge?: ReactNode
  children: ReactNode
  htmlFor?: string
  id?: string
  recordKind?: 'saved-look' | 'household-profile' | 'available-update'
}) {
  const titleId = useId()
  const rowId = id ?? `set-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`
  return (
    <div className="set-row" id={rowId} data-setting-record-kind={recordKind} tabIndex={-1} role="group" aria-labelledby={titleId} data-preserve-route-focus>
      <div className="set-text">
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
          {htmlFor ? <label id={titleId} htmlFor={htmlFor} className="set-title">{title}</label> : <span id={titleId} className="set-title">{title}</span>}
          {badge}
        </div>
        {hint && <span className="faint">{hint}</span>}
        {pending && <span className="pending-tag">{PENDING}</span>}
      </div>
      <div className="set-control">{children}</div>
    </div>
  )
}

export function Group({ title, children, defaultOpen = true, deferredRevealIds }: { title: string; children: ReactNode; defaultOpen?: boolean; deferredRevealIds?: readonly string[] }) {
  const [params] = useSearchParams()
  const location = useLocation()
  const highlight = params.get('highlight')
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-')
  return (
    <CollapsibleSection
      id={`settings-group-${slug}`}
      title={title}
      defaultOpen={defaultOpen}
      inertWhenCollapsed
      revealTarget={highlight ? { id: highlight, request: location.key, deferredOwner: deferredRevealIds?.includes(highlight) } : undefined}
      persistKey={`kinora.settings.group.${slug}`}
      className="set-group"
    >
      {children}
    </CollapsibleSection>
  )
}
