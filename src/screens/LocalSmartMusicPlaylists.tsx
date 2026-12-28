import { useId, useMemo, useState, type FormEvent } from 'react'
import { MAX_LOCAL_PLAYLISTS, MAX_PLAYLIST_NAME } from '../lib/localMusicPlaylists'
import {
  equalSmartMusic, MAX_SMART_MUSIC_RULE, readSmartMusic, resolveSmartMusic, saveSmartMusic, smartMusicDraft,
  type SmartMusicDraft, type SmartMusicField, type SmartMusicPlaylist, type SmartMusicSnapshot, type SmartMusicSort,
} from '../lib/localSmartMusicPlaylists'
import { kstreamOrigin, type LocalLibrary, type LocalMusicTrack } from '../lib/native'

const initialDraft: SmartMusicDraft = { name: '', field: 'artist', query: '', sort: 'title' }
const stale = 'Saved smart playlists changed. Reload them before saving or playing.'
const unreadable = 'Could not read saved smart playlists. The stored copy has not changed.'

export function LocalSmartMusicPlaylists({ tracks, libraries, profileId, ready, checking, onPlay, onQueue }: {
  tracks: readonly LocalMusicTrack[]
  libraries: readonly LocalLibrary[]
  profileId: string
  ready: boolean
  checking: boolean
  onPlay: (tracks: LocalMusicTrack[]) => void
  onQueue?: (tracks: LocalMusicTrack[]) => boolean
}) {
  const id = useId()
  const [snapshot, setSnapshot] = useState<SmartMusicSnapshot | null>(() => {
    try { return readSmartMusic(localStorage, profileId) } catch { return null }
  })
  const [selected, setSelected] = useState<string | null>(null)
  const [draft, setDraft] = useState(initialDraft)
  const [deleteArmed, setDeleteArmed] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const saved = snapshot?.lists.find(list => list.id === selected)
  const validated = useMemo(() => smartMusicDraft(draft), [draft])
  // A preview does not require the playlist name to be filled in yet.
  const canPreview = useMemo(() => smartMusicDraft({ ...draft, name: 'Preview' }), [draft])
  const knownFolders = useMemo(() => new Map(libraries
    .filter(library => library.mediaType === 'music').map(library => [library.id, library.name])), [libraries])
  const preview = useMemo(() => ready && canPreview
    ? resolveSmartMusic(canPreview, tracks, new Set(knownFolders.keys()), kstreamOrigin()) : null,
  [ready, canPreview, tracks, knownFolders])
  const hasSavedDraft = !!saved && !!validated && equalSmartMusic(saved, validated)

  const choose = (list: SmartMusicPlaylist | undefined) => {
    setSelected(list?.id ?? null)
    setDraft(list ? { name: list.name, field: list.field, query: list.query, sort: list.sort } : initialDraft)
    setDeleteArmed(false)
    setError('')
    setStatus('')
  }

  function updateDraft(next: SmartMusicDraft) {
    setDraft(next)
    setStatus('')
    setDeleteArmed(false)
  }

  function reload() {
    setDeleteArmed(false)
    try {
      const fresh = readSmartMusic(localStorage, profileId)
      setSnapshot(fresh)
      // Keep an unsaved draft on the screen. An explicit save after reload acts on fresh data.
      if (selected && !fresh.lists.some(list => list.id === selected)) {
        setError('The selected smart playlist is no longer saved. Choose a playlist or start a new one.')
        setStatus('')
        return
      }
      setError('')
      setStatus('Saved rules reloaded. Your draft is unchanged.')
    } catch { setError(unreadable); setStatus('') }
  }

  function commit(next: SmartMusicPlaylist[], message: string) {
    if (!snapshot) return false
    const result = saveSmartMusic(localStorage, profileId, snapshot, next)
    if (result.status !== 'saved') {
      setError(result.status === 'stale' ? stale : 'Could not save changes. Saved smart playlists have not changed.')
      setStatus('')
      return false
    }
    setSnapshot(result.snapshot)
    setError('')
    setStatus(message)
    return true
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!snapshot || !validated || (selected && !saved) ||
        (!saved && snapshot.lists.length >= MAX_LOCAL_PLAYLISTS)) return
    const next = { id: saved?.id ?? 'sp_' + crypto.randomUUID(), ...validated }
    const lists = saved ? snapshot.lists.map(item => item.id === saved.id ? next : item) : [...snapshot.lists, next]
    if (commit(lists, 'Smart playlist saved.')) {
      setSelected(next.id)
      setDraft(validated)
      setDeleteArmed(false)
    }
  }

  function play(enqueueOnly = false) {
    if (!snapshot || !saved || !hasSavedDraft || !ready) return
    try {
      if (readSmartMusic(localStorage, profileId).raw !== snapshot.raw) {
        setError(stale); setStatus(''); return
      }
    } catch { setError(unreadable); setStatus(''); return }
    const resolved = resolveSmartMusic(saved, tracks, new Set(knownFolders.keys()), kstreamOrigin())
    if (!resolved.tracks.length) return
    if (enqueueOnly) {
      if (onQueue?.(resolved.tracks)) {
        setError('')
        setStatus(`Added ${resolved.tracks.length} ${resolved.tracks.length === 1 ? 'track' : 'tracks'} to Up Next.`)
      } else {
        setError('Could not update Up Next. Check the audio queue status.')
      }
    } else {
      onPlay(resolved.tracks)
    }
  }

  return <section aria-label="Local smart playlists">
    <p>Smart playlists find tracks by a saved rule in your connected local music folders. Rules stay on this device and are not included in backups.</p>
    <p>Matching tracks play first. Other tracks already in Up Next are kept.</p>
    {(!snapshot || error) && <p role="alert">{error || unreadable}</p>}
    <p role="status" className="local-music-playlist-status">{status}</p>
    <button type="button" className="btn btn-secondary btn-small" onClick={reload}>Reload saved smart playlists</button>
    {snapshot && <>
      <div className="local-music-playlist-form">
        <div>
          <label htmlFor={id + '-saved'}>Saved smart playlists</label>
          <select id={id + '-saved'} className="input" value={selected ?? ''} onChange={event =>
            choose(snapshot.lists.find(list => list.id === event.target.value))}>
            <option value="">New smart playlist</option>
            {snapshot.lists.map(list => <option key={list.id} value={list.id}>{list.name}</option>)}
          </select>
        </div>
        <button type="button" className="btn btn-secondary btn-small" onClick={() => choose(undefined)}>Start new rule</button>
      </div>
      <form onSubmit={save}>
        <div className="local-music-playlist-form">
          <div>
            <label htmlFor={id + '-name'}>Smart playlist name</label>
            <input id={id + '-name'} className="input" value={draft.name} maxLength={MAX_PLAYLIST_NAME}
              onChange={event => updateDraft({ ...draft, name: event.target.value })} />
          </div>
          <div>
            <label htmlFor={id + '-field'}>Track field</label>
            <select id={id + '-field'} className="input" value={draft.field}
              onChange={event => updateDraft({ ...draft, field: event.target.value as SmartMusicField })}>
              <option value="any">Any tag (title, artist or album)</option>
              <option value="artist">Artist</option><option value="album">Album</option><option value="title">Track title</option>
            </select>
          </div>
          <div>
            <label htmlFor={id + '-query'}>Contains</label>
            <input id={id + '-query'} className="input" value={draft.query} maxLength={MAX_SMART_MUSIC_RULE}
              onChange={event => updateDraft({ ...draft, query: event.target.value })} />
          </div>
          <div>
            <label htmlFor={id + '-sort'}>Playback order</label>
            <select id={id + '-sort'} className="input" value={draft.sort}
              onChange={event => updateDraft({ ...draft, sort: event.target.value as SmartMusicSort })}>
              <option value="title">Track title</option><option value="album">Artist, album and track order</option>
            </select>
          </div>
        </div>
        <div className="local-music-browse">
          <button type="submit" className="btn btn-secondary btn-small" disabled={!validated || hasSavedDraft ||
            (selected !== null && !saved) || (!saved && snapshot.lists.length >= MAX_LOCAL_PLAYLISTS)}>Save smart playlist</button>
          <button type="button" className="btn btn-secondary btn-small" disabled={!hasSavedDraft || !preview?.tracks.length}
            onClick={() => play(false)}>Play smart playlist</button>
          {onQueue && <button type="button" className="btn btn-secondary btn-small" disabled={!hasSavedDraft || !preview?.tracks.length}
            onClick={() => play(true)}>Add to Up Next</button>}
          {saved && <button type="button" className="btn btn-secondary btn-small" onClick={() => setDeleteArmed(!deleteArmed)}>
            {deleteArmed ? 'Keep smart playlist' : 'Delete smart playlist'}
          </button>}
          {saved && deleteArmed && <button type="button" className="btn btn-secondary btn-small" onClick={() => {
            if (commit(snapshot.lists.filter(item => item.id !== saved.id), 'Smart playlist deleted.')) {
              setSelected(null); setDraft(initialDraft); setDeleteArmed(false)
            }
          }}>Confirm smart playlist deletion</button>}
        </div>
      </form>
      {saved && !hasSavedDraft && <p>Save changed rules before playing this preview.</p>}
      {!ready ? <p>{checking ? 'Checking connected music folders…' : 'Local music availability could not be verified. Refresh the catalogue before playing.'}</p> :
        !preview ? <p>Enter text to preview matching tracks.</p> : <>
          <p role="status">{preview.count} {preview.count === 1 ? 'matching track' : 'matching tracks'} in the checked index.</p>
          {preview.count > 0 && <p>Indexed files can still be offline. Kinora checks each file when opening it.</p>}
          {preview.count > preview.tracks.length && <p>Playback uses the first {preview.tracks.length} matches.</p>}
          {preview.tracks.length > 0 && <>
            <ol className="local-music-tracks" aria-label="Smart playlist preview">
              {preview.tracks.slice(0, 12).map(track => <li key={track.id}>
                <div className="local-music-track-copy">
                  <strong>{track.title}</strong>
                  <span>{[track.artist, track.album, knownFolders.get(track.libraryId)].filter(Boolean).join(' · ')}</span>
                </div>
              </li>)}
            </ol>
            {preview.tracks.length > 12 && <p>Showing the first 12 matches in playback order.</p>}
          </>}
        </>}
    </>}
  </section>
}
