import { useState, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { Icon, type IconName } from './Icon'
import './CollapsibleSection.css'

interface CollapsibleSectionProps {
  id: string
  title: ReactNode
  icon?: IconName
  badge?: string | number
  defaultOpen?: boolean
  persistKey?: string
  className?: string
  headerRight?: ReactNode
  revealTarget?: { id: string; request: string; deferredOwner?: boolean }
  inertWhenCollapsed?: boolean
  children: ReactNode
}

export function CollapsibleSection({
  id,
  title,
  icon,
  badge,
  defaultOpen = true,
  persistKey,
  className = '',
  headerRight,
  revealTarget,
  inertWhenCollapsed = false,
  children,
}: CollapsibleSectionProps) {
  const contentRef = useRef<HTMLDivElement>(null)
  const revealId = revealTarget?.id
  const revealRequest = revealTarget?.request
  const deferredOwner = revealTarget?.deferredOwner === true
  const revealState = useRef<{ id: string; request?: string; retired: boolean; cancelled?: boolean } | null>(null)
  const [isOpen, setIsOpen] = useState<boolean>(() => {
    if (persistKey && typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
      try {
        const saved = localStorage.getItem(persistKey)
        if (saved !== null) {
          return Boolean(JSON.parse(saved))
        }
      } catch {
        // Fall back to default
      }
    }
    return defaultOpen
  })

  useEffect(() => {
    if (persistKey && typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(persistKey, JSON.stringify(isOpen))
      } catch {
        // Storage access may fail in restricted environments
      }
    }
  }, [isOpen, persistKey])

  useLayoutEffect(() => {
    const content = contentRef.current
    if (!content || !revealId) { revealState.current = null; return }
    let admission = revealState.current
    if (!admission || admission.id !== revealId || admission.request !== revealRequest) {
      admission = { id: revealId, request: revealRequest, retired: false }
      revealState.current = admission
    }
    if (admission.retired) return
    const target = content.ownerDocument.getElementById(revealId)
    if (target && content.contains(target)) {
      admission.retired = true // one reveal per exact route request
      setIsOpen(true)
      return
    }
    if (!deferredOwner) {
      admission.retired = true
      return
    }
    // Only the declared owning disclosure can wait for an async target.
    // Its layout effect observes new children before the page's next frame
    // focus attempt. A later deliberate interaction cancels the reveal.
    const exactAdmission = admission
    // Programmatic/native focus restoration can emit trusted focusin. Only
    // actual input intent (or the explicit disclosure toggle) retires this reveal.
    // Include trusted activation (including click-only accessibility input).
    const intentEvents = ['pointerdown','keydown','wheel','touchstart','click'] as const
    const doc = content.ownerDocument
    const retire = (event: Event) => {
      if (!event.isTrusted || revealState.current !== exactAdmission) return
      exactAdmission.retired = true
      exactAdmission.cancelled = true
    }
    for (const type of intentEvents) doc.addEventListener(type, retire, {capture:true,passive:true})
    return () => {
      for (const type of intentEvents) doc.removeEventListener(type, retire, true)
    }
  }, [revealId, revealRequest, deferredOwner, children])

  const toggle = () => {
    if (revealState.current) { revealState.current.retired = true; revealState.current.cancelled = true }
    setIsOpen((prev) => !prev)
  }

  return (
    <div className={`collapsible-section ${className}`.trim()} id={`collapsible-${id}`} data-deferred-reveal-cancelled={deferredOwner && revealState.current?.cancelled && revealState.current.id === revealId && revealState.current.request === revealRequest ? revealId : undefined}>
      <button
        type="button"
        className="collapsible-trigger"
        onClick={toggle}
        aria-expanded={isOpen}
        aria-controls={`collapsible-content-${id}`}
      >
        <span className="collapsible-title-wrap">
          {icon && <Icon name={icon} size={16} />}
          <span className="collapsible-title">{title}</span>
          {badge !== undefined && badge !== null && (
            <span className="collapsible-badge">{badge}</span>
          )}
        </span>
        <span className="collapsible-trailing">
          {headerRight}
          <Icon
            name="down"
            size={14}
            className={`collapsible-chevron ${isOpen ? 'is-open' : ''}`}
          />
        </span>
      </button>

      <div
        ref={contentRef}
        inert={inertWhenCollapsed && !isOpen ? true : undefined}
        id={`collapsible-content-${id}`}
        className={`collapsible-body-grid ${isOpen ? 'is-open' : ''}`}
        role="region"
        aria-label={typeof title === 'string' ? title : undefined}
      >
        <div className="collapsible-body-content">{children}</div>
      </div>
    </div>
  )
}
