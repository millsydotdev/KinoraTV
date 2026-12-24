import { useLayoutEffect, useRef } from 'react'
import { useStore } from '../state/store'
import { Icon } from './Icon'
import './LibraryAccessNotice.css'

/** Profile-owned read failure is not an empty library, and retry never erases it. */
export function LibraryAccessNotice({ inLibrary = false }: { inLibrary?: boolean }) {
  const { activeProfile, libraryAccess, retryLibraryAccess } = useStore()
  const requested = useRef<string | null>(null)
  const unavailable = libraryAccess === 'unavailable'
  const profileId = activeProfile?.id ?? 'default'
  useLayoutEffect(() => {
    if (requested.current !== profileId) { requested.current = null; return }
    if (unavailable) return
    requested.current = null
    const fallback = inLibrary
      ? document.querySelector<HTMLElement>('.library-section-tabs [aria-selected="true"]')
      : document.getElementById('main')
    fallback?.focus({ preventScroll: true })
  }, [profileId, unavailable, inLibrary])
  if (!unavailable) return null
  return (
    <aside className="library-access-notice" aria-label="Library access">
      <Icon name="warning" size={20} />
      <div role="status" aria-live="polite">
        <strong>Library unavailable for {activeProfile?.name ?? 'this profile'}</strong>
        <p>Saved library data could not be read or verified. Kinora will not automatically reset this library. Library changes are blocked until this profile can be read again.</p>
      </div>
      <button type="button" className="btn btn-secondary" onClick={() => {
        requested.current = profileId
        retryLibraryAccess()
      }}>Retry library access</button>
    </aside>
  )
}
