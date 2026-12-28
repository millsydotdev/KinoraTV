import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Icon } from '../components/Icon'
import {
  MAX_LOCAL_PLAYLISTS, MAX_PLAYLIST_NAME, MAX_PLAYLIST_TRACKS, playlistName,
  readLocalMusicPlaylistSnapshot, reorderPlaylistTracks, saveLocalMusicPlaylistSnapshot, localMusicPlaylistStorageKey, type LocalMusicPlaylist, type LocalMusicPlaylistSnapshot,
} from '../lib/localMusicPlaylists'
import { kstreamOrigin, type LocalMusicTrack } from '../lib/native'
import { useProfileFeedbackOwner } from '../lib/useProfileFeedbackOwner'
import { getProfileRestoreGeneration, isProfileStoreMutationAllowed, useProfiles } from '../state/profiles'

const loadError = 'Could not read saved playlists. The stored copy has not been changed.'
const staleError='Saved playlists changed. Reload them before editing or playing.'
const retiredError='The playlist owner changed. Reload saved playlists before editing or playing.'

export function LocalMusicPlaylists({ tracks, profileId, ready, onPlay, onQueue }: {
  tracks: readonly LocalMusicTrack[]
  profileId: string
  ready: boolean
  onPlay: (tracks: LocalMusicTrack[]) => void
  onQueue?: (tracks: LocalMusicTrack[]) => boolean
}) {
  const prefix = useId()
  const {activeProfile,getProfileOwnershipSnapshot}=useProfiles()
  const epoch=getProfileOwnershipSnapshot()?.epoch??null
  const restoreGeneration=getProfileRestoreGeneration()
  const captureOwner=useProfileFeedbackOwner()
  const view=useMemo(()=>({ownerCurrent:captureOwner(),profileId,createdAt:activeProfile.createdAt,epoch,restoreGeneration}),[captureOwner,profileId,activeProfile.createdAt,epoch,restoreGeneration])
  // Rendered draft and raw bytes keep their original authority across an
  // A→B→A epoch or observed restore, even if the final profile/key is equal.
  // Only an explicit reload can admit a new authority in this same view.
  const snapshotAuthority=useRef(view)
  const viewCurrent=()=>{
    if(activeProfile.id!==view.profileId||!view.ownerCurrent())return false
    // ownerCurrent performs storage-bearing checks. Re-read the live epoch
    // afterwards, not merely the already-rendered activeProfile object.
    const live=getProfileOwnershipSnapshot()
    return (live===null?view.epoch===null:live.profileId===view.profileId&&live.epoch===view.epoch)&&
      getProfileRestoreGeneration()===view.restoreGeneration&&isProfileStoreMutationAllowed()
  }
  const current=()=>snapshotAuthority.current===view&&liveSnapshot.current===snapshot&&viewCurrent()&&snapshotAuthority.current===view&&liveSnapshot.current===snapshot
  const authorityRetired=snapshotAuthority.current!==view
  const [snapshot,setSnapshot]=useState<LocalMusicPlaylistSnapshot|null>(()=>{
    try{return readLocalMusicPlaylistSnapshot(localStorage,profileId)}catch{return null}
  })
  // Publish an accepted snapshot identity synchronously so an escaped old
  // callback cannot act on same-byte data after a deliberate reload.
  const liveSnapshot=useRef(snapshot)
  const lists=snapshot?.lists??null
  const [blocked,setBlocked]=useState(false)
  const catalogue=useMemo(()=>({tracks,ready}),[tracks,ready])
  const liveCatalogue=useRef(catalogue)
  useLayoutEffect(()=>{liveCatalogue.current=catalogue},[catalogue])
  const canUseCatalogue=()=>current()&&liveCatalogue.current===catalogue&&ready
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
  const byId = useMemo(()=>{
    const rows=new Map<string,LocalMusicTrack|null>()
    for(const track of tracks)rows.set(track.id,rows.has(track.id)||track.streamUrl!==kstreamOrigin()+'/local/'+track.id+'/stream'||(track.format!=='wav'&&track.format!=='flac')?null:track)
    return rows
  },[tracks])
  const members = playlist?.trackIds.map((id) => ({ id, track: byId.get(id) })) ?? []
  const playable = members.flatMap(({ track }) => track ? [track] : [])
  const memberIds = new Set(playlist?.trackIds)
  const needle = query.trim().toLowerCase()
  const matching = tracks.filter((track) => byId.get(track.id)===track && !memberIds.has(track.id) &&
    [track.title, track.artist, track.album].some((value) => value?.toLowerCase().includes(needle)))
  const options = matching.slice(0, 50)

  useEffect(() => {
    if (selected) heading.current?.focus()
  }, [selected])

  // Observed peer replacement/deletion remains disputed even if bytes later
  // return to the old snapshot. Only deliberate reload admits current bytes.
  const blockedRef=useRef(false)
  function refuse(message:string){
    blockedRef.current=true;setBlocked(true);setError(message);setStatus('')
  }
  useLayoutEffect(()=>{
    const key=localMusicPlaylistStorageKey(profileId)
    const changed=(event:StorageEvent)=>{
      if((event.key===key||event.key===null)&&event.storageArea===localStorage&&snapshotAuthority.current===view&&viewCurrent())refuse(staleError)
    }
    const retired=()=>refuse(retiredError)
    window.addEventListener('storage',changed)
    window.addEventListener('kinora-profile-restore-boundary',retired)
    return ()=>{
      window.removeEventListener('storage',changed)
      window.removeEventListener('kinora-profile-restore-boundary',retired)
    }
  },[profileId,view])
  useLayoutEffect(()=>{
    if(authorityRetired)refuse(retiredError)
  },[authorityRetired,view])
  function reload(){
    if(!viewCurrent())return
    const previous=liveSnapshot.current
    try{
      const fresh=readLocalMusicPlaylistSnapshot(localStorage,profileId)
      if(!viewCurrent()||liveSnapshot.current!==previous)return
      snapshotAuthority.current=view
      liveSnapshot.current=fresh
      setSnapshot(fresh);blockedRef.current=false;setBlocked(false)
      const choice=fresh.lists.find(item=>item.id===selected)
      setSelected(choice?.id??null);setTitle(choice?.name??'')
      setQuery('');setCandidate('');setDeleteArmed(false);setError('');setStatus('Saved playlists reloaded.')
    }catch{if(viewCurrent())refuse(loadError)}
  }
  function commit(next: LocalMusicPlaylist[], message: string, requiresCatalogue=false) {
    if(!snapshot||blockedRef.current||!current()||(requiresCatalogue&&!canUseCatalogue()))return false
    const result=saveLocalMusicPlaylistSnapshot(localStorage,profileId,snapshot,next,()=>current()&&!blockedRef.current,()=>!requiresCatalogue||(liveCatalogue.current===catalogue&&ready))
    if(!current()||result.status==='retired')return false
    if(result.status==='saved'){
      liveSnapshot.current=result.snapshot
      setSnapshot(result.snapshot);setError('');setStatus(message);return true
    }
    refuse(result.status==='stale'?staleError:result.status==='unconfirmed'
      ?'Could not confirm your playlist changes. Reload saved playlists before editing or playing.'
      :'Could not read saved playlists before saving. No changes were submitted.')
    return false
  }
  function play(enqueueOnly = false){
    if(!snapshot||!playlist||blockedRef.current||!canUseCatalogue()||!playable.length)return
    try{
      if(localStorage.getItem(localMusicPlaylistStorageKey(profileId))!==snapshot.raw){if(current())refuse(staleError);return}
      if(!canUseCatalogue()||blockedRef.current)return
      // Profile checks can themselves reenter storage; check the saved raw
      // again then revalidate exact ownership before handing off to playback.
      if(localStorage.getItem(localMusicPlaylistStorageKey(profileId))!==snapshot.raw){if(current())refuse(staleError);return}
      if(canUseCatalogue()&&!blockedRef.current){
        if(enqueueOnly){
          if(onQueue?.(playable))setStatus(`Added ${playable.length} ${playable.length===1?'track':'tracks'} to Up Next.`)
          else setError('Could not update Up Next. Check the audio queue status.')
        }else{
          onPlay(playable)
        }
      }
    }catch{if(current())refuse(loadError)}
  }

  const actionsBlocked=blocked||authorityRetired
  if(!lists)return <><p role="alert">{error||loadError}</p><button type="button" className="btn btn-secondary btn-small" onClick={reload}>Reload saved playlists</button></>

  function editPlaylist(next: LocalMusicPlaylist, message: string, requiresCatalogue=false) {
    return lists ? commit(lists.map((item) => item.id === next.id ? next : item), message,requiresCatalogue) : false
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
    <button type="button" className="btn btn-secondary btn-small" onClick={reload}>Reload saved playlists</button>
    {!ready&&<p role="status">Local music availability could not be verified. Refresh the catalogue before playing or adding tracks.</p>}
    <form className="local-music-playlist-form" onSubmit={playlist ? (event) => {
      event.preventDefault()
      const name = playlistName(title)
      if (name && name !== playlist.name) editPlaylist({ ...playlist, name }, `Renamed to ${name}.`)
    } : create}>
      <div>
        <label htmlFor={`${prefix}-name`}>{playlist ? 'Playlist name' : 'New playlist name'}</label>
        <input id={`${prefix}-name`} className="input" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={MAX_PLAYLIST_NAME} />
      </div>
      <button className="btn btn-secondary btn-small" type="submit" disabled={actionsBlocked||!playlistName(title) ||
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
        <button type="button" className="btn btn-secondary btn-small" disabled={actionsBlocked||!ready||!playable.length} onClick={() => play(false)}>
          <Icon name="play" size={15} /> Play playlist
        </button>
        {onQueue && (
          <button type="button" className="btn btn-secondary btn-small" disabled={actionsBlocked||!ready||!playable.length} onClick={() => play(true)}>
            <Icon name="queue" size={15} /> Add to Up Next
          </button>
        )}
        <button type="button" className="btn btn-secondary btn-small" disabled={actionsBlocked} onClick={() => setDeleteArmed(!deleteArmed)}>
          {deleteArmed ? 'Cancel deletion' : 'Delete playlist'}
        </button>
        {deleteArmed && <button type="button" className="btn btn-secondary btn-small" disabled={actionsBlocked} onClick={() => {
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
              <button type="button" className="btn btn-secondary btn-small" disabled={actionsBlocked||index === 0} aria-label={`Move track ${index + 1} up`}
                onClick={() => editPlaylist({ ...playlist, trackIds: reorderPlaylistTracks(playlist.trackIds, index, -1) }, 'Playlist order saved.')}>Up</button>
              <button type="button" className="btn btn-secondary btn-small" disabled={actionsBlocked||index === members.length - 1} aria-label={`Move track ${index + 1} down`}
                onClick={() => editPlaylist({ ...playlist, trackIds: reorderPlaylistTracks(playlist.trackIds, index, 1) }, 'Playlist order saved.')}>Down</button>
              <button type="button" className="btn btn-secondary btn-small" aria-label={`Remove track ${index + 1}`} disabled={actionsBlocked}
                onClick={() => editPlaylist({ ...playlist, trackIds: playlist.trackIds.filter((ref) => ref !== id) }, 'Track removed.')}>Remove</button>
            </div>
          </li>
        ))}
      </ol>}
      {playlist.trackIds.length >= MAX_PLAYLIST_TRACKS ? <p>Playlist is full. Remove a track to add another.</p> :
        <form className="local-music-playlist-form" onSubmit={(event) => {
          event.preventDefault()
          if (!canUseCatalogue()||!options.some((item) => item.id === candidate)) return
          if (editPlaylist({ ...playlist, trackIds: [...playlist.trackIds, candidate] }, 'Track added.',true)) setCandidate('')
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
          <button className="btn btn-secondary btn-small" type="submit" disabled={actionsBlocked||!ready||!candidate}>Add track</button>
        </form>}
    </>}
  </>
}
