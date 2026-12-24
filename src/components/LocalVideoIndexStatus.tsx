import { useRef } from 'react'
import type { LocalMediaState } from '../state/localMedia'
import './LocalVideoIndexStatus.css'

export function LocalVideoIndexStatus({ scope, status, hasIndexedVideo, refresh }: {
  scope: 'home' | 'library'
  status: LocalMediaState['catalogueStatus']
  hasIndexedVideo: boolean
  refresh: LocalMediaState['refreshCatalogue']
}) {
  const requested = useRef(false)
  const checking = status === 'checking'
  const message = checking
    ? hasIndexedVideo ? 'Refreshing local video titles…' : 'Checking local video titles…'
    : status === 'unavailable'
      ? hasIndexedVideo ? 'Could not check local video titles. Showing the last checked titles.' : 'Could not check local video titles.'
      : hasIndexedVideo ? 'Local video index' : 'No local video titles are indexed.'

  async function refreshOnce() {
    if (checking || requested.current) return
    requested.current = true
    try {
      await refresh()
    } finally {
      requested.current = false
    }
  }

  return (
    <div className="local-video-index-status" data-local-index-scope={scope} data-local-index-state={status}>
      <p className="faint" role="status">{message}</p>
      <button type="button" className="btn btn-secondary btn-small" aria-label="Refresh local video titles" aria-disabled={checking} onClick={() => { void refreshOnce() }}>
        Refresh
      </button>
    </div>
  )
}
