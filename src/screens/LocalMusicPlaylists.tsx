import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { Icon } from '../components/Icon'
import {
  MAX_LOCAL_PLAYLISTS, MAX_PLAYLIST_NAME, MAX_PLAYLIST_TRACKS, playlistName,
  readLocalMusicPlaylists, reorderPlaylistTracks, writeLocalMusicPlaylists, type LocalMusicPlaylist,
} from '../lib/localMusicPlaylists'
import type { LocalMusicTrack } from '../lib/native'

const loadError = 'Could not read saved playlists. The stored copy has not been changed.'

export function LocalMusicPlaylists({ tracks, profileId, onPlay }: {
  tracks: readonly LocalMusicTrack[]
  profileId: string
  onPlay: (tracks: LocalMusicTrack[]) => void
}) {
  const prefix = useId()
  const [lists, setLists] = useState<LocalMusicPlaylist[] | null>(() => {
    try { return readLocalMusicPlaylists(localStorage, profileId) } catch { return null }
  })
  const [selected, setSelected] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [query, setQuery] = useState('')
  const [candidate, setCandidate] = useState('')
  const [deleteArmed, setDeleteArmed] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const select = useRef<HTMLSelectElement>(null)
  const playlist = lists?.find((item) => item.id === selected)
  const byId = useMemo(() => new Map(tracks.map((track) => [track.id, track])), [tracks])
  const members = playlist?.trackIds.map((id) => ({ id, track: byId.get(id) })) ?? []
  const playable = members.flatMap(({ track }) => track ? [track] : [])
  const memberIds = new Set(playlist?.trackIds)
  const needle = query.trim().toLowerCase()
  const matching = tracks.filter((track) => !memberIds.has(track.id) &&
    [track.title, track.artist, track.album].some((value) => value?.toLowerCase().includes(needle)))
  const options = matching.slice(0, 50)

  useEffect(() => {
    if (selected) heading.current?.focus()
  }, [selected])

  if (!lists) return <p role="alert">{loadError}</p>

  function commit(next: LocalMusicPlaylist[], message: string) {
    try {
      writeLocalMusicPlaylists(localStorage, profileId, next)
      setLists(next)
      setError('')
      setStatus(message)
      return true
    } catch {
      setError('Could not save your changes. Your playlists have not changed.')
      setStatus('')
      return false
    }
  }

  function editPlaylist(next: LocalMusicPlaylist, message: string) {
    return lists ? commit(lists.map((item) => item.id === next.id ? next : item), message) : false
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const name = playlistName(title)
    if (!name || !lists || lists.length >= MAX_LOCAL_PLAYLISTS) return
    const id = `lp_${Array.from(crypto.getRandomValues(new Uint32Array(4)), (part) => part.toString(16).padStart(8, '0')).join('')}`
    if (commit([...lists, { id, name, trackIds: [] }], `Created ${name}.`)) {
      setSelected(id)
      setTitle(name)
      setQuery('')
      setCandidate('')
      setDeleteArmed(false)
    }
  }

  return <>
    <form className="local-music-playlist-form" onSubmit={playlist ? (event) => {
      event.preventDefault()
      const name = playlistName(title)
      if (name && name !== playlist.name) editPlaylist({ ...playlist, name }, `Renamed to ${name}.`)
    } : create}>
      <div>
        <label htmlFor={`${prefix}-name`}>{playlist ? 'Playlist name' : 'New playlist name'}</label>
        <input id={`${prefix}-name`} className="input" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={MAX_PLAYLIST_NAME} />
      </div>
      <button className="btn btn-secondary btn-small" type="submit" disabled={!playlistName(title) ||
        (playlist ? playlistName(title) === playlist.name : lists.length >= MAX_LOCAL_PLAYLISTS)}>
        {playlist ? 'Save name' : 'Create playlist'}
      </button>
    </form>
    <label htmlFor={`${prefix}-browse`}>Your local playlists</label>
    <select ref={select} id={`${prefix}-browse`} className="input" value={selected ?? ''} onChange={(event) => {
      const next = lists.find((item) => item.id === event.target.value)
      setSelected(next?.id ?? null)
      setTitle(next?.name ?? '')
      setCandidate('')
      setQuery('')
      setDeleteArmed(false)
    }}>
      <option value="">{lists.length ? 'Create a new playlist' : 'No playlists yet'}</option>
      {lists.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
    {error && <p role="alert">{error}</p>}
    <p role="status" className="local-music-playlist-status">{status}</p>
    {!playlist && lists.length >= MAX_LOCAL_PLAYLISTS && <p>Playlist limit reached. Select an existing playlist to edit it.</p>}
    {playlist && <>
      <div className="local-music-browse">
        <h3 ref={heading} tabIndex={-1}>{playlist.name}</h3>
        <button type="button" className="btn btn-secondary btn-small" disabled={!playable.length} onClick={() => onPlay(playable)}>
          <Icon name="play" size={15} /> Play playlist
        </button>
        <button type="button" className="btn btn-secondary btn-small" onClick={() => setDeleteArmed(!deleteArmed)}>
          {deleteArmed ? 'Cancel deletion' : 'Delete playlist'}
        </button>
        {deleteArmed && <button type="button" className="btn btn-secondary btn-small" onClick={() => {
          if (commit(lists.filter((item) => item.id !== playlist.id), `Deleted ${playlist.name}.`)) {
            setSelected(null)
            setTitle('')
            setDeleteArmed(false)
            select.current?.focus()
          }
        }}>Confirm delete</button>}
      </div>
      {!members.length && <p>No tracks yet. Add tracks from your indexed music folders.</p>}
      {playable.length < members.length && <p>{members.length - playable.length} unavailable. Playback skips them; the playlist keeps them until you remove them.</p>}
      {members.length > 0 && <ol className="local-music-tracks">
        {members.map(({ id, track }, index) => (
          <li key={id}>
            <div className="local-music-track-copy">
              <strong>{index + 1}. {track?.title ?? 'Unavailable track'}</strong>
              {track && <span className="faint">{[track.artist, track.album].filter(Boolean).join(' · ')}</span>}
            </div>
            <div className="local-music-playlist-actions">
              <button type="button" className="btn btn-secondary btn-small" disabled={index === 0} aria-label={`Move track ${index + 1} up`}
                onClick={() => editPlaylist({ ...playlist, trackIds: reorderPlaylistTracks(playlist.trackIds, index, -1) }, 'Playlist order saved.')}>Up</button>
              <button type="button" className="btn btn-secondary btn-small" disabled={index === members.length - 1} aria-label={`Move track ${index + 1} down`}
                onClick={() => editPlaylist({ ...playlist, trackIds: reorderPlaylistTracks(playlist.trackIds, index, 1) }, 'Playlist order saved.')}>Down</button>
              <button type="button" className="btn btn-secondary btn-small" aria-label={`Remove track ${index + 1}`}
                onClick={() => editPlaylist({ ...playlist, trackIds: playlist.trackIds.filter((ref) => ref !== id) }, 'Track removed.')}>Remove</button>
            </div>
          </li>
        ))}
      </ol>}
      {playlist.trackIds.length >= MAX_PLAYLIST_TRACKS ? <p>Playlist is full. Remove a track to add another.</p> :
        <form className="local-music-playlist-form" onSubmit={(event) => {
          event.preventDefault()
          if (!options.some((item) => item.id === candidate)) return
          if (editPlaylist({ ...playlist, trackIds: [...playlist.trackIds, candidate] }, 'Track added.')) setCandidate('')
        }}>
          <div>
            <label htmlFor={`${prefix}-find`}>Find tracks to add</label>
            <input id={`${prefix}-find`} type="search" className="input" placeholder="Search track, artist or album"
              value={query} onChange={(event) => { setQuery(event.target.value); setCandidate('') }} />
            <label htmlFor={`${prefix}-track`}>Track to add</label>
            <select id={`${prefix}-track`} className="input" value={candidate} onChange={(event) => setCandidate(event.target.value)}>
              <option value="">{options.length > 0 ? 'Choose a track' : 'No available matches'}</option>
              {options.map((item) => <option key={item.id} value={item.id}>
                {[item.title, item.artist, item.album].filter(Boolean).join(' · ')}
              </option>)}
            </select>
            {matching.length > options.length && <small>Showing the first 50 matches. Narrow your search to find another track.</small>}
          </div>
          <button className="btn btn-secondary btn-small" type="submit" disabled={!candidate}>Add track</button>
        </form>}
    </>}
  </>
}
