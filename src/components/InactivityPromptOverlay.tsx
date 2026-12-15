import { useEffect, useRef } from 'react'
import { Icon } from './Icon'
import { getTopOverlay } from '../lib/overlayFocus'
import './InactivityPromptOverlay.css'

export interface InactivityPromptOverlayProps {
  open: boolean
  countdownSecs: number
  onConfirmStillWatching: () => void
  onStopPlayback: () => void
}

export function InactivityPromptOverlay({
  open,
  countdownSecs,
  onConfirmStillWatching,
  onStopPlayback,
}: InactivityPromptOverlayProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const primaryBtnRef = useRef<HTMLButtonElement | null>(null)
  const stopBtnRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (!open) return
    const dialog = dialogRef.current
    const keep = primaryBtnRef.current
    const stop = stopBtnRef.current
    if (!dialog || !keep || !stop) return

    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (getTopOverlay() === dialog) keep.focus({ preventScroll: true })
    const handleTab = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || getTopOverlay() !== dialog) return
      e.preventDefault()
      e.stopPropagation()
      const active = document.activeElement
      const next = active === keep ? stop : active === stop ? keep : e.shiftKey ? stop : keep
      next.focus({ preventScroll: true })
    }

    // Let the top prompt own Tab before a lower overlay can handle it.
    window.addEventListener('keydown', handleTab, true)
    return () => {
      window.removeEventListener('keydown', handleTab, true)
      const focus = document.activeElement
      if (previous?.isConnected && previous !== document.body && (focus === document.body || dialog.contains(focus))) {
        const top = getTopOverlay()
        if (!top || top === dialog || top.contains(previous)) previous.focus({ preventScroll: true })
      }
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (e: KeyboardEvent) => {
      // Enter and Space activate whichever native button has focus.
      const dialog = dialogRef.current
      if (e.key !== 'Escape' || e.defaultPrevented || !dialog || getTopOverlay() !== dialog) return
      e.preventDefault()
      onConfirmStillWatching()
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [open, onConfirmStillWatching])

  if (!open) {
    return null
  }

  return (
    <div
      ref={dialogRef}
      className="inactivity-overlay-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="inactivity-title"
      aria-describedby="inactivity-desc"
    >
      <div className="inactivity-prompt-card">
        <div className="inactivity-prompt-icon" aria-hidden="true">
          <Icon name="clock" size={28} />
        </div>
        <h2 id="inactivity-title" className="inactivity-prompt-title">
          Are you still watching?
        </h2>
        <p id="inactivity-desc" className="inactivity-prompt-desc">
          Playback will pause automatically to save bandwidth and connection limits.
        </p>
        <div className="inactivity-countdown-badge" aria-live="polite">
          {countdownSecs}s
        </div>
        <div className="inactivity-prompt-actions">
          <button
            ref={primaryBtnRef}
            type="button"
            className="inactivity-btn-primary"
            onClick={onConfirmStillWatching}
            aria-label="Confirm still watching and continue playback"
          >
            I'm Still Watching
          </button>
          <button
            ref={stopBtnRef}
            type="button"
            className="inactivity-btn-secondary"
            onClick={onStopPlayback}
            aria-label="Stop playback"
          >
            Stop Playback
          </button>
        </div>
      </div>
    </div>
  )
}
