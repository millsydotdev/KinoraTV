import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Channel } from '../data/types'
import { cleanChannelTitle } from '../state/playlists'
import { Dialog } from './Dialog'
import './ChannelFavouritesDialog.css'

const PAGE = 36

export function ChannelFavouritesDialog({ channels, favourites, owner, isHeld, onSet, onClose }: {
  channels: readonly Channel[]
  favourites: ReadonlySet<string>
  owner: 'profile' | 'sample' | 'server'
  isHeld?: (id: string) => boolean
  onSet: (id: string, checked: boolean) => 'saved' | 'storage' | 'paired'
  onClose: () => void
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const retainChannel = (event: Event) => {
      const action = (event as CustomEvent<{ action?: string }>).detail?.action
      if ((action === 'channelUp' || action === 'channelDown' || action === 'recall') &&
          hostRef.current?.closest('dialog')?.open) {
        event.preventDefault()
      }
    }
    // Keep local keyboard/remote navigation inside this editor, without
    // changing separate paired-server command handling.
    window.addEventListener('kinora:input-action', retainChannel)
    return () => window.removeEventListener('kinora:input-action', retainChannel)
  }, [])

  const searchId = useId()
  const descriptionId = useId()
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [writeError, setWriteError] = useState('')
  const nextFocus = useRef<string | null>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const results = useMemo(() => {
    const value = query.trim().toLocaleLowerCase()
    if (!value) return channels
    return channels.filter(c =>
      cleanChannelTitle(c.name).toLocaleLowerCase().includes(value) ||
      c.name.toLocaleLowerCase().includes(value) ||
      String(c.number) === value ||
      c.group?.toLocaleLowerCase().includes(value),
    )
  }, [channels, query])

  useLayoutEffect(() => {
    const id = nextFocus.current
    if (!id) return
    nextFocus.current = null
    listRef.current?.querySelector<HTMLInputElement>(`input[data-favourite-choice="${CSS.escape(id)}"]`)?.focus()
  }, [limit, results])

  return (
    <Dialog open onClose={onClose} title="Edit favourite channels" describedBy={descriptionId}
      footer={<button type="button" className="btn btn-primary" onClick={onClose}>Done</button>}>
      <div ref={hostRef} className="live-favourites-editor">
        <p className="faint" id={descriptionId}>{owner === 'server'
          ? 'Your paired Kinora Server manages this list. Change favourites on that server.'
          : owner === 'sample' ? 'Choose sample favourites, separate from your profile’s channels.'
            : 'Choose channels for this profile without starting playback.'}</p>
        {writeError && <p role="alert">{writeError}</p>}
        <label htmlFor={searchId}>Find a channel</label>
        <input id={searchId} className="input" type="search" value={query}
          onChange={event => { setQuery(event.target.value); setLimit(PAGE) }} />
        <p className="faint" role="status">{results.length ? `Showing ${Math.min(limit, results.length)} of ${results.length} channels` : 'No visible channels match this search.'}</p>
        <ul ref={listRef} className="live-favourites-choices" aria-label="Matching channels">
          {results.slice(0, limit).map(channel => (
            <li key={channel.id}>
              <label className="live-favourites-choice">
                <input type="checkbox" data-favourite-choice={channel.id}
                  checked={favourites.has(channel.id)} disabled={owner === 'server' || isHeld?.(channel.id) === true} onChange={event => {
                    if (isHeld?.(channel.id)) return
                    const result = onSet(channel.id, event.currentTarget.checked)
                    setWriteError(result === 'saved' ? '' : result === 'paired'
                      ? 'Your paired Kinora Server manages these favourites.'
                      : 'Could not save this change. Your favourites are unchanged. Try again.')
                  }} />
                <span>
                  <strong>{channel.number} {cleanChannelTitle(channel.name)}</strong>
                  {channel.group && <span className="faint">{channel.group}</span>}
                  {isHeld?.(channel.id) && <span className="faint">Favourite belongs to another or multiple channel sources. This combined row cannot safely change it.</span>}
                </span>
              </label>
            </li>
          ))}
        </ul>
        {results.length > limit && (
          <button type="button" className="btn btn-ghost live-favourites-more" onClick={() => {
            nextFocus.current = results[limit]?.id ?? null
            setLimit(n => n + PAGE)
          }}>Show more channels</button>
        )}
      </div>
    </Dialog>
  )
}
