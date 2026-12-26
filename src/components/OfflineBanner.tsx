import { useEffect, useRef, useState, type CSSProperties, type FocusEvent } from 'react'
import { Icon } from './Icon'
import './OfflineBanner.css'
import type { SkipFocusLane } from './SkipToContent'

const RESTORED_NOTICE_MS = 3500

export function OfflineBanner({ skipFocusLane = null }: { skipFocusLane?: SkipFocusLane | null } = {}) {
  const [isOffline, setIsOffline] = useState(() => (typeof navigator !== 'undefined' ? !navigator.onLine : false))
  const [justRestored, setJustRestored] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const noticeOwner = useRef<HTMLDivElement>(null)
  const [noticeFocused, setNoticeFocused] = useState(false)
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
        if (noticeOwner.current?.contains(document.activeElement)) {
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

  const offsetClass = skipFocusLane ? ` is-player-visual-lane${skipFocusLane.skipFocused ? ' is-skip-focus-offset' : ''}` : ''
  const offsetStyle = skipFocusLane ? ({ '--offline-skip-focus-top': `${skipFocusLane.noticeTop}px`,
    '--offline-skip-viewport-bottom': `${skipFocusLane.viewportBottom}px`,
    '--offline-visual-left': `${skipFocusLane.viewportLeft}px`, '--offline-visual-width': `${skipFocusLane.viewportWidth}px` } as CSSProperties) : undefined

  // Any special visual lane is an explicitly keyboard-scrollable region.
  // Actual wrapped text or horizontal overflow can occur even at >=44px
  // lane height. Do not guess from the lane height or insert an ordinary
  // extra stop; retain an already-focused physical notice until it blurs.
  const noticeTabIndex = skipFocusLane || (noticeFocused && noticeOwner.current === document.activeElement) ? 0 : undefined
  const onNoticeFocus = (event: FocusEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) setNoticeFocused(true)
  }
  const onNoticeBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) setNoticeFocused(false)
    if (justRestored && expireOnBlur.current && !event.currentTarget.contains(event.relatedTarget)) {
      expireOnBlur.current = false
      setJustRestored(false)
    }
  }

  if (dismissed) return null

  if (justRestored) {
    return (
      <div ref={noticeOwner} className={`offline-banner is-online-restored${offsetClass}`} style={offsetStyle} tabIndex={noticeTabIndex} onFocus={onNoticeFocus} onBlur={onNoticeBlur} role="status">
        <div className="offline-banner-content">
          <Icon name="check" size={16} />
          <span>Back online. Sources and guides will refresh on their next update.</span>
        </div>
        <button
          type="button"
          className="offline-banner-dismiss"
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
    <div ref={noticeOwner} className={`offline-banner${offsetClass}`} style={offsetStyle} tabIndex={noticeTabIndex} onFocus={onNoticeFocus} onBlur={onNoticeBlur} role="alert">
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
