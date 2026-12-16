import { useEffect, useRef, useState } from 'react'
import { Icon } from './Icon'
import './OfflineBanner.css'

const RESTORED_NOTICE_MS = 3500

export function OfflineBanner() {
  const [isOffline, setIsOffline] = useState(() => (typeof navigator !== 'undefined' ? !navigator.onLine : false))
  const [justRestored, setJustRestored] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const restoreDismiss = useRef<HTMLButtonElement>(null)
  const expireOnBlur = useRef(false)
  const restoredTimer = useRef<number | null>(null)

  useEffect(() => {
    const clearRestoredTimer = () => {
      if (restoredTimer.current !== null) {
        window.clearTimeout(restoredTimer.current)
        restoredTimer.current = null
      }
    }

    const handleOffline = () => {
      clearRestoredTimer()
      expireOnBlur.current = false
      setIsOffline(true)
      setJustRestored(false)
      setDismissed(false)
    }

    const handleOnline = () => {
      clearRestoredTimer()
      expireOnBlur.current = false
      setIsOffline(false)
      setJustRestored(true)
      setDismissed(false)
      restoredTimer.current = window.setTimeout(() => {
        restoredTimer.current = null
        if (document.activeElement === restoreDismiss.current) {
          expireOnBlur.current = true
        } else {
          setJustRestored(false)
        }
      }, RESTORED_NOTICE_MS)
    }

    window.addEventListener('offline', handleOffline)
    window.addEventListener('online', handleOnline)
    return () => {
      clearRestoredTimer()
      window.removeEventListener('offline', handleOffline)
      window.removeEventListener('online', handleOnline)
    }
  }, [])

  if (dismissed) return null

  if (justRestored) {
    return (
      <div className="offline-banner is-online-restored" role="status">
        <div className="offline-banner-content">
          <Icon name="check" size={16} />
          <span>Back online. Sources and guides will refresh on their next update.</span>
        </div>
        <button
          type="button"
          className="offline-banner-dismiss"
          ref={restoreDismiss}
          onBlur={() => {
            if (!expireOnBlur.current) return
            expireOnBlur.current = false
            setJustRestored(false)
          }}
          onClick={() => setJustRestored(false)}
          aria-label="Dismiss banner"
        >
          <Icon name="close" size={14} />
        </button>
      </div>
    )
  }

  if (!isOffline) return null

  return (
    <div className="offline-banner" role="alert">
      <div className="offline-banner-content">
        <Icon name="warning" size={16} />
        <span>You are currently offline. Kinora is operating with cached schedules and saved library content.</span>
      </div>
      <button
        type="button"
        className="offline-banner-dismiss"
        onClick={() => setDismissed(true)}
        aria-label="Dismiss offline notice"
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  )
}
