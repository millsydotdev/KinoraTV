import { useCallback, useLayoutEffect, useRef } from 'react'
import type { AudioQueueSaveStatus } from '../state/mediaLibrary'

export function AudioQueuePersistenceNotice({ status, onRetry }: { status: AudioQueueSaveStatus; onRetry?: () => void }) {
  const actionRef = useRef<HTMLButtonElement | null>(null)
  const statusRef = useRef<HTMLSpanElement | null>(null)
  const restoreActionFocus = useRef(false)
  const bindAction = useCallback((node: HTMLButtonElement | null) => {
    // React detaches the old host ref before removing it from the DOM. Only
    // remember a disappearing action that actually owns focus at that moment.
    if (!node && actionRef.current && actionRef.current === document.activeElement) restoreActionFocus.current = true
    actionRef.current = node
  }, [])
  useLayoutEffect(() => {
    if (!restoreActionFocus.current) return
    restoreActionFocus.current = false
    const active = document.activeElement
    const target = statusRef.current
    if (target?.isConnected && (!active || active === document.body || active === document.documentElement)) {
      target.focus({ preventScroll: true })
    }
  })
  if (!status || status === 'idle') return null
  const text = status === 'saving' ? 'Saving audio queue…'
    : status === 'saved' ? 'Audio queue saved.'
      : status === 'session-only' ? 'Podcast queue changes are for this session only in the browser preview. Use the installed app to save them.'
        : status === 'unavailable' ? 'Saved audio queue is unavailable. No queue changes were saved.'
          : status === 'retired-legacy-reviewed' ? 'Current queue reviewed. Add, remove, move or clear a queue item to save it. Automatic progression waits until the first explicit edit.'
          : status === 'retired-legacy' ? 'Previously retired podcast entries are excluded. Review the current queue before editing; a later queue change will replace the retained legacy queue record.'
          : status === 'conflict' ? 'The saved queue changed. Reload the saved queue before editing it again; unsaved session changes will be discarded.'
          : status === 'order-unavailable' ? 'Available queue items loaded, but their previous mixed order could not be confirmed.'
          : 'Audio queue changes are available this session. Saving the queue could not be confirmed.'
  return <div className="audio-queue-persistence" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBlock: 8, minWidth: 0 }}>
    <span ref={statusRef} role="status" tabIndex={-1} className="muted" style={{ flex: '1 1 12rem', minWidth: 0, overflowWrap: 'anywhere' }}>{text}</span>
    {(status === 'unconfirmed' || status === 'unavailable' || status === 'order-unavailable' || status === 'conflict' || status === 'retired-legacy') && onRetry &&
      <button ref={bindAction} type="button" className="btn btn-secondary btn-small" style={{ minHeight: 52, minWidth: 52, maxWidth: '100%', whiteSpace: 'normal', overflowWrap: 'anywhere' }} onClick={onRetry}>{status==='retired-legacy' ? 'Use current audio queue' : status==='conflict' ? 'Reload saved audio queue' : status === 'unavailable' || status === 'order-unavailable' ? 'Retry audio queue access' : 'Retry saving audio queue'}</button>}
  </div>
}
