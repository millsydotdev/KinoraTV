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

  useEffect(() => {
    if (!open) return

    // Focus the default action only when the prompt opens.
    primaryBtnRef.current?.focus()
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
