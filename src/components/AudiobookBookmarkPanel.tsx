import { useId, useRef, useState } from 'react'
import {
  MAX_AUDIOBOOK_BOOKMARK_LABEL, readAudiobookBookmarks, removeAudiobookBookmark, saveAudiobookBookmark,
  type AudiobookBookmark,
} from '../lib/audiobookBookmarks'
import './AudiobookBookmarkPanel.css'

export interface AudiobookBookmarkControls {
  profileId: string
  readPosition: () => number | null
  jumpTo: (seconds: number) => boolean
}

const clock = (milliseconds: number) => {
  const seconds = Math.floor(milliseconds / 1000)
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  const remainder = String(seconds % 60).padStart(2, '0')
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${remainder}` : `${minutes}:${remainder}`
}

export function AudiobookBookmarkPanel({ profileId, trackId, readPosition, jumpTo }: AudiobookBookmarkControls & { trackId: string }) {
  const inputId = useId()
  const summary = useRef<HTMLElement>(null)
  const [items, setItems] = useState<AudiobookBookmark[] | null>(() => {
    try { return readAudiobookBookmarks(localStorage, profileId) } catch { return null }
  })
  const [label, setLabel] = useState('')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const visible = items?.filter((item) => item.trackId === trackId).sort((a, b) => a.positionMs - b.positionMs) ?? []

  const update = (action: () => AudiobookBookmark[], message: string) => {
    try {
      setItems(action())
      setStatus(message)
      setError('')
      return true
    } catch (failure) {
      setStatus('')
      setError(failure instanceof Error ? failure.message : 'Could not change your audiobook bookmarks.')
      return false
    }
  }

  return <details className="audiobook-bookmarks">
    <summary ref={summary}>Bookmarks for this recording ({visible.length})</summary>
    {items === null ? <p role="alert">Saved audiobook bookmarks could not be read. They have not been changed.</p> : <>
      <form className="audiobook-bookmark-actions" onSubmit={(event) => {
        event.preventDefault()
        const positionMs = readPosition()
        if (positionMs === null) {
          setError('This recording does not have a seekable position yet.')
          setStatus('')
          return
        }
        const bookmarkLabel = label.trim() || `At ${clock(positionMs)}`
        if (update(() => saveAudiobookBookmark(localStorage, profileId, {
          id: crypto.randomUUID(), trackId, label: bookmarkLabel, positionMs,
        }), 'Bookmark saved.')) setLabel('')
      }}>
        <div>
          <label htmlFor={inputId}>Bookmark name (optional)</label>
          <input id={inputId} className="input" maxLength={MAX_AUDIOBOOK_BOOKMARK_LABEL} value={label}
            onChange={(event) => setLabel(event.target.value)} />
        </div>
        <button type="submit" className="btn btn-secondary btn-small">Bookmark current position</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
      {visible.length === 0 ? <p className="faint">No bookmarks yet for this recording.</p> : <ul className="audiobook-bookmark-list">
        {visible.map((mark) => <li key={mark.id}>
          <span>{mark.label} <span className="faint">{clock(mark.positionMs)}</span></span>
          <div className="audiobook-bookmark-actions">
            <button className="btn btn-secondary btn-small" type="button" aria-label={`Jump to ${mark.label}`} onClick={() => {
              if (!jumpTo(mark.positionMs / 1000)) {
                setError('That bookmark is not seekable in the current stream.')
                setStatus('')
              } else {
                setError('')
                setStatus(`Jumped to ${mark.label}.`)
              }
            }}>Jump to</button>
            <button className="btn btn-secondary btn-small" type="button" aria-label={`Remove bookmark ${mark.label}`}
              onClick={() => {
                if (update(() => removeAudiobookBookmark(localStorage, profileId, trackId, mark.id), 'Bookmark removed.')) summary.current?.focus()
              }}>
              Remove
            </button>
          </div>
        </li>)}
      </ul>}
    </>}
  </details>
}
