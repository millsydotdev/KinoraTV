import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useStore } from '../state/store'

/** Optional inline learning: never interrupts, focuses or marks anything automatically. */
export function ContextualTip({ children, beforeHelp }: { children: ReactNode; beforeHelp?: () => boolean }) {
  const { prefs } = useStore()
  if (prefs.contextualGuidance === false) return null
  return (
    <aside className="contextual-tip muted" aria-label="Optional tip">
      <span>{children}</span>{' '}<Link to="/help" onClick={(event) => { if (beforeHelp && !beforeHelp()) event.preventDefault() }}>Help &amp; Learning</Link>
    </aside>
  )
}
