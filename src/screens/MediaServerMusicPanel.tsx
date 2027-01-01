import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from '../components/Icon'
import { orderAlbumTracks } from '../lib/localMusicBrowse'
import { MAX_LOCAL_PLAYLISTS, MAX_PLAYLIST_TRACKS, playlistName } from '../lib/localMusicPlaylists'
import {
  makeMediaServerMusicTrackId,
  mediaServerManager,
  mediaServerMusicAudioTrack,
  type MediaServerConfig,
  type MediaServerLibrary,
  type MediaServerMusicCatalogue,
  type MediaServerMusicTrack,
} from '../lib/mediaServer'
import { resolveMediaServerSmartMusic } from '../lib/mediaServer/musicCatalogue'
import { readSmartMusic, type SmartMusicSnapshot } from '../lib/localSmartMusicPlaylists'
import {
  readServerMusicPlaylistSnapshot, resolveServerMusicPlaylist, sameServerMusicTrackRef, saveServerMusicPlaylistSnapshot,
  type ServerMusicPlaylist, type ServerMusicPlaylistSnapshot,
} from '../lib/mediaServer/localMusicPlaylists'
import { MediaServerCatalogueAccessError } from '../lib/mediaServer/transport'
import { isProfileStoreMutationAllowed, useProfiles } from '../state/profiles'
import { useMediaServers } from '../state/mediaServers'
import { useStore } from '../state/store'

type BrowseMode = 'tracks' | 'artists' | 'albums' | 'favourites' | 'smart' | 'playlists'

interface ServerMusicSource {
  server: MediaServerConfig
  library: MediaServerLibrary
  key: string
}

const compare = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare
const keyFor = (value: string) => value.normalize('NFC').trim().toLowerCase()
const countLabel = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`
const readProfileSmartMusic = (profileId:string,ownerEpoch:number|null):{profileId:string;ownerEpoch:number|null;snapshot:SmartMusicSnapshot|null;error:string}=>{
  try{return {profileId,ownerEpoch,snapshot:readSmartMusic(localStorage,profileId),error:''}}
  catch{return {profileId,ownerEpoch,snapshot:null,error:'Saved smart playlists are unavailable. Their stored copy has not changed.'}}
}
const readProfileServerPlaylists = (profileId:string,ownerEpoch:number|null):{profileId:string;ownerEpoch:number|null;snapshot:ServerMusicPlaylistSnapshot|null;error:string}=>{
  try{return {profileId,ownerEpoch,snapshot:readServerMusicPlaylistSnapshot(localStorage,profileId),error:''}}
  catch{return {profileId,ownerEpoch,snapshot:null,error:'Saved server music playlists are unavailable. Their stored copy has not changed.'}}
}

function formatDurationMs(durationMs: number | null): string | null {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs <= 0) return null
  const totalSeconds = Math.floor(durationMs / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

function describeServerMusicError(error: unknown, serverName: string): string {
  if (error instanceof MediaServerCatalogueAccessError) {
    return error.status === 401
      ? `Sign-in required for ${serverName}. Reconnect it in Sources before loading music.`
      : `Permission denied for this music library on ${serverName}. Check library permissions in Sources.`
  }
  if (error instanceof Error && (
    error.message.startsWith('Connect and enable') ||
    error.message.startsWith('Music source changed')
  )) {
    return error.message
  }
  return `Could not load music from ${serverName}. Check the server connection and try again.`
}

function groupServerMusic(tracks: readonly MediaServerMusicTrack[]) {
  const artists = new Map<string, { name: string; tracks: MediaServerMusicTrack[]; albums: number }>()
  const albums = new Map<string, {
    key: string
    name: string
    artist: string | null
    artistKey: string | null
    tracks: MediaServerMusicTrack[]
  }>()
  for (const track of tracks) {
    if (track.artist) {
      const artistKey = keyFor(track.artist)
      const artist = artists.get(artistKey) ?? { name: track.artist, tracks: [], albums: 0 }
      artist.tracks.push(track)
      artists.set(artistKey, artist)
    }
    if (track.album) {
      const artistKey = track.artist ? keyFor(track.artist) : null
      const key = JSON.stringify([artistKey, keyFor(track.album)])
      const album = albums.get(key) ?? {
        key,
        name: track.album,
        artist: track.artist,
        artistKey,
        tracks: [],
      }
      album.tracks.push(track)
      albums.set(key, album)
    }
  }
  for (const album of albums.values()) {
    const artist = album.artistKey && artists.get(album.artistKey)
    if (artist) artist.albums++
  }
  return {
    artists: [...artists].map(([key, item]) => ({ key, ...item })).sort((a, b) => compare(a.name, b.name)),
    albums: [...albums.values()].sort((a, b) => compare(a.name, b.name) || compare(a.artist ?? '', b.artist ?? '')),
  }
}

export function MediaServerMusicPanel() {
  const { mediaLibrary, activeProfile, isKidsMode } = useStore()
  const { getProfileOwnershipSnapshot, isProfileOwnershipCurrent } = useProfiles()
  const ownerSnapshot = getProfileOwnershipSnapshot()
  const ownerEpoch = ownerSnapshot?.epoch ?? null
  const { servers } = useMediaServers()
  const headingId = useId()
  const selectId = useId()
  const filterId = useId()

  const musicSources = useMemo<ServerMusicSource[]>(() => {
    const list: ServerMusicSource[] = []
    for (const server of servers) {
      for (const library of server.libraries ?? []) {
        if (library.kind === 'music' && library.enabled !== false) {
          list.push({ server, library, key: JSON.stringify([server.id, library.id]) })
        }
      }
    }
    return list
  }, [servers])

  const [selectedKey, setSelectedKey] = useState<string>(() => musicSources[0]?.key ?? '')
  const activeSource = useMemo(
    () => musicSources.find((entry) => entry.key === selectedKey) ?? musicSources[0] ?? null,
    [musicSources, selectedKey],
  )

  const [catalogueState, setCatalogueState] = useState<{
    key: string
    catalogue: MediaServerMusicCatalogue
  } | null>(null)
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [errorMsg, setErrorMsg] = useState('')
  const [queueNotice, setQueueNotice] = useState('')
  const [mode, setMode] = useState<BrowseMode>('tracks')
  const [smartRules, setSmartRules] = useState(() => readProfileSmartMusic(activeProfile.id, ownerEpoch))
  const [smartRuleId, setSmartRuleId] = useState<string | null>(null)
  const [smartRuleMessage, setSmartRuleMessage] = useState('')
  const [serverPlaylists, setServerPlaylists] = useState(() => readProfileServerPlaylists(activeProfile.id, ownerEpoch))
  const [serverPlaylistId, setServerPlaylistId] = useState<string | null>(null)
  const [serverPlaylistName, setServerPlaylistName] = useState('')
  const [serverPlaylistMessage, setServerPlaylistMessage] = useState('')
  const [serverPlaylistDeleteArmed, setServerPlaylistDeleteArmed] = useState(false)
  const [artistKey, setArtistKey] = useState<string | null>(null)
  const [albumKey, setAlbumKey] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  const [limit, setLimit] = useState(50)
  const loadEpoch = useRef(0)

  const currentCatalogue = useMemo(() => {
    if (!activeSource || !catalogueState || catalogueState.key !== activeSource.key) return null
    return mediaServerManager.isMusicCatalogueCurrent(catalogueState.catalogue) ? catalogueState.catalogue : null
  }, [activeSource, catalogueState])

  const loadSource = useCallback(async (source: ServerMusicSource | null) => {
    const epoch = ++loadEpoch.current
    setQueueNotice('')
    if (!source) {
      setCatalogueState(null)
      setStatus('idle')
      setErrorMsg('')
      return
    }
    if (source.server.requiresReauthentication) {
      setCatalogueState(null)
      setStatus('error')
      setErrorMsg(`Not connected to ${source.server.name}. Reconnect it in Sources before loading music.`)
      return
    }
    setStatus('loading')
    setErrorMsg('')
    try {
      const catalogue = await mediaServerManager.readMusicLibraryCatalogue(source.server.id, source.library.id)
      if (loadEpoch.current !== epoch || !mediaServerManager.isMusicCatalogueCurrent(catalogue)) return
      setCatalogueState({ key: source.key, catalogue })
      setStatus('ready')
      setErrorMsg('')
      setArtistKey(null)
      setAlbumKey(null)
      setLimit(50)
    } catch (error) {
      if (loadEpoch.current !== epoch) return
      setCatalogueState(null)
      setStatus('error')
      setErrorMsg(describeServerMusicError(error, source.server.name))
    }
  }, [])

  useEffect(() => {
    if (!activeSource || isKidsMode) {
      loadEpoch.current += 1
      setCatalogueState(null)
      setStatus('idle')
      setErrorMsg('')
      return
    }
    void loadSource(activeSource)
    return () => { loadEpoch.current += 1 }
  }, [activeSource?.key, activeSource?.server.requiresReauthentication, activeSource?.server.catalogueGeneration, isKidsMode, loadSource])

  useEffect(() => {
    setSmartRules(readProfileSmartMusic(activeProfile.id, ownerEpoch))
    setSmartRuleId(null)
    setSmartRuleMessage('')
    setServerPlaylists(readProfileServerPlaylists(activeProfile.id, ownerEpoch))
    setServerPlaylistId(null)
    setServerPlaylistName('')
    setServerPlaylistMessage('')
    setServerPlaylistDeleteArmed(false)
  }, [activeProfile.id, ownerEpoch])

  const tracks = currentCatalogue?.tracks ?? []
  const currentTrackById = useMemo(() => new Map(tracks.map((track) => [track.id, track])), [tracks])
  const grouped = useMemo(() => groupServerMusic(tracks), [tracks])
  const favouriteTracks = useMemo(
    () => tracks.filter((track) => mediaLibrary.serverMusicFavourites.has(makeMediaServerMusicTrackId(track))),
    [tracks, mediaLibrary.serverMusicFavourites],
  )
  const selectedSmartRule = smartRules.profileId === activeProfile.id && smartRules.ownerEpoch === ownerEpoch
    ? smartRules.snapshot?.lists.find((item) => item.id === smartRuleId) ?? null
    : null
  const selectedServerPlaylist = serverPlaylists.profileId === activeProfile.id && serverPlaylists.ownerEpoch === ownerEpoch
    ? serverPlaylists.snapshot?.lists.find((item) => item.id === serverPlaylistId) ?? null
    : null
  const resolvedServerPlaylist = selectedServerPlaylist && currentCatalogue
    ? resolveServerMusicPlaylist(selectedServerPlaylist, currentCatalogue) : { savedCount: 0, tracks: [] }
  const playlistTracks = resolvedServerPlaylist.tracks
  const smartMatches = useMemo(() => selectedSmartRule && currentCatalogue
    ? resolveMediaServerSmartMusic(selectedSmartRule, currentCatalogue) : null,
  [selectedSmartRule, currentCatalogue])

  if (isKidsMode || servers.length === 0) return null

  const ensureCurrentAuthority = (): ServerMusicSource | null => {
    if (!activeSource || !currentCatalogue || !mediaServerManager.isMusicCatalogueCurrent(currentCatalogue)) {
      setErrorMsg('Music source changed. Reload this library before playing or queueing.')
      setStatus('error')
      return null
    }
    return activeSource
  }

  const smartRuleIsCurrent = (): boolean => {
    const liveOwner = getProfileOwnershipSnapshot()
    if (!selectedSmartRule || smartRules.profileId !== activeProfile.id || smartRules.ownerEpoch !== ownerEpoch ||
      (liveOwner?.epoch ?? null) !== smartRules.ownerEpoch || !isProfileOwnershipCurrent() ||
      liveOwner !== null && liveOwner.profileId !== activeProfile.id || !isProfileStoreMutationAllowed() ||
      !smartRules.snapshot) {
      setSmartRuleMessage('Select a saved local smart rule before playing or queueing.')
      return false
    }
    try {
      const current = readSmartMusic(localStorage, activeProfile.id)
      const saved = current.lists.find((item) => item.id === selectedSmartRule.id)
      if (current.raw !== smartRules.snapshot.raw || !saved || saved.name !== selectedSmartRule.name ||
        saved.field !== selectedSmartRule.field || saved.query !== selectedSmartRule.query || saved.sort !== selectedSmartRule.sort) {
        setSmartRuleMessage('Saved smart playlists changed. Reload the rules before playing or queueing.')
        return false
      }
      setSmartRuleMessage('')
      return true
    } catch {
      setSmartRuleMessage(smartRules.error || 'Saved smart playlists are unavailable. Their stored copy has not changed.')
      return false
    }
  }

  const serverPlaylistIsCurrent = (report = true): boolean => {
    const owner = getProfileOwnershipSnapshot()
    if (!selectedServerPlaylist || serverPlaylists.profileId !== activeProfile.id || !serverPlaylists.snapshot ||
      serverPlaylists.ownerEpoch !== ownerEpoch || (owner?.epoch ?? null) !== serverPlaylists.ownerEpoch ||
      !isProfileOwnershipCurrent() || owner !== null && owner.profileId !== activeProfile.id || !isProfileStoreMutationAllowed()) {
      if (report) setServerPlaylistMessage('Select a saved server music playlist before playing or queueing.')
      return false
    }
    try {
      const current = readServerMusicPlaylistSnapshot(localStorage, activeProfile.id)
      const saved = current.lists.find((item) => item.id === selectedServerPlaylist.id)
      if (current.raw !== serverPlaylists.snapshot.raw || !saved || saved.name !== selectedServerPlaylist.name ||
        JSON.stringify(saved.tracks) !== JSON.stringify(selectedServerPlaylist.tracks)) {
        if (report) setServerPlaylistMessage('Saved server music playlists changed. Reload them before playing or queueing.')
        return false
      }
      return true
    } catch {
      if (report) setServerPlaylistMessage(serverPlaylists.error || 'Saved server music playlists are unavailable.')
      return false
    }
  }

  const saveServerPlaylistList = (next: ServerMusicPlaylist[], success: string): boolean => {
    if (serverPlaylists.profileId !== activeProfile.id || !serverPlaylists.snapshot) {
      setServerPlaylistMessage('Saved server music playlists changed. Reload them before editing.')
      return false
    }
    const owner = getProfileOwnershipSnapshot()
    if (serverPlaylists.ownerEpoch !== ownerEpoch || (owner?.epoch ?? null) !== serverPlaylists.ownerEpoch ||
      !isProfileOwnershipCurrent() || owner !== null && owner.profileId !== activeProfile.id || !isProfileStoreMutationAllowed()) {
      setServerPlaylistMessage('The playlist owner changed. Reload saved playlists before editing.')
      return false
    }
    const result = saveServerMusicPlaylistSnapshot(localStorage, activeProfile.id, serverPlaylists.snapshot, next,
      () => {
        const liveOwner = getProfileOwnershipSnapshot()
        return activeProfile.id === serverPlaylists.profileId && serverPlaylists.ownerEpoch === ownerEpoch &&
          (liveOwner?.epoch ?? null) === serverPlaylists.ownerEpoch && isProfileOwnershipCurrent() &&
          (liveOwner === null || liveOwner.profileId === activeProfile.id) && isProfileStoreMutationAllowed()
      })
    if (result.status !== 'saved') {
      setServerPlaylistMessage(result.status === 'stale'
        ? 'Saved server music playlists changed. Reload them before editing.'
        : result.status === 'retired'
          ? 'The playlist owner changed. Reload saved playlists before editing.'
          : result.status === 'invalid'
            ? 'Saved playlists exceed the supported size. The stored copy has not changed.'
            : result.status === 'unconfirmed'
              ? 'Save outcome could not be confirmed. Reload saved playlists before editing.'
              : 'Could not save this server music playlist. The stored copy has not changed.')
      return false
    }
    setServerPlaylists({ profileId: activeProfile.id, ownerEpoch, snapshot: result.snapshot, error: '' })
    setServerPlaylistMessage(success)
    return true
  }

  const addTrackToServerPlaylist = (track: MediaServerMusicTrack): void => {
    if (!ensureCurrentAuthority() || !serverPlaylistIsCurrent()) return
    const ref = { serverType: track.serverType, serverId: track.serverId, libraryId: track.libraryId, trackId: track.id }
    if (selectedServerPlaylist!.tracks.some((item) => sameServerMusicTrackRef(item, ref))) {
      setServerPlaylistMessage(`${track.title} is already in ${selectedServerPlaylist!.name}.`)
      return
    }
    if (selectedServerPlaylist!.tracks.length >= MAX_PLAYLIST_TRACKS) {
      setServerPlaylistMessage('This server music playlist is full. Remove a track before adding another.')
      return
    }
    saveServerPlaylistList(serverPlaylists.snapshot!.lists.map((item) => item.id === selectedServerPlaylist!.id
      ? { ...item, tracks: [...item.tracks, ref] } : item), `Added ${track.title} to ${selectedServerPlaylist!.name}.`)
  }

  const createServerPlaylist = (): void => {
    const name = playlistName(serverPlaylistName)
    if (!name || serverPlaylists.profileId !== activeProfile.id || !serverPlaylists.snapshot) return
    if (serverPlaylists.snapshot.lists.length >= MAX_LOCAL_PLAYLISTS) {
      setServerPlaylistMessage('Playlist limit reached. Select an existing playlist to edit it.')
      return
    }
    const id = `smp_${Array.from(crypto.getRandomValues(new Uint32Array(4)), (part) => part.toString(16).padStart(8, '0')).join('')}`
    if (saveServerPlaylistList([...serverPlaylists.snapshot.lists, { id, name, tracks: [] }], `Created ${name}.`)) {
      setServerPlaylistId(id)
      setServerPlaylistName(name)
      setServerPlaylistDeleteArmed(false)
    }
  }

  const removeServerPlaylistTrack = (index: number): void => {
    if (!serverPlaylistIsCurrent() || !selectedServerPlaylist || !serverPlaylists.snapshot) return
    saveServerPlaylistList(serverPlaylists.snapshot.lists.map((item) => item.id === selectedServerPlaylist.id
      ? { ...item, tracks: item.tracks.filter((_, at) => at !== index) } : item), 'Track removed from playlist.')
  }

  const moveServerPlaylistTrack = (index: number, delta: -1 | 1): void => {
    if (!serverPlaylistIsCurrent() || !selectedServerPlaylist || !serverPlaylists.snapshot) return
    const tracks = [...selectedServerPlaylist.tracks]
    const to = index + delta
    if (index < 0 || to < 0 || to >= tracks.length) return
    const moved = tracks[index]
    const target = tracks[to]
    if (!moved || !target) return
    tracks[index] = target
    tracks[to] = moved
    saveServerPlaylistList(serverPlaylists.snapshot.lists.map((item) => item.id === selectedServerPlaylist.id
      ? { ...item, tracks } : item), 'Playlist order saved.')
  }

  const playSingleTrack = (track: MediaServerMusicTrack) => {
    const owned = ensureCurrentAuthority()
    if (!owned || mode === 'smart' && !smartRuleIsCurrent() || mode === 'playlists' && !serverPlaylistIsCurrent()) return
    const audio = mediaServerMusicAudioTrack(track, owned.server.name)
    if (mediaLibrary.currentAudio?.id === audio.id && mediaLibrary.currentAudio.streamUrl === audio.streamUrl) {
      mediaLibrary.toggleAudioPlay()
    } else {
      mediaLibrary.playAudio(audio)
    }
  }

  const queueSingleTrack = (track: MediaServerMusicTrack) => {
    const owned = ensureCurrentAuthority()
    if (!owned || mode === 'smart' && !smartRuleIsCurrent() || mode === 'playlists' && !serverPlaylistIsCurrent()) return
    const ok = mediaLibrary.addToQueue(mediaServerMusicAudioTrack(track, owned.server.name))
    setQueueNotice(ok ? `Added ${track.title} to Up Next.` : 'Could not update Up Next. Check the queue status in the player bar.')
  }

  const playTrackList = (list: readonly MediaServerMusicTrack[]) => {
    const owned = ensureCurrentAuthority()
    if (!owned || list.length === 0 || mode === 'smart' && !smartRuleIsCurrent() || mode === 'playlists' && !serverPlaylistIsCurrent()) return
    mediaLibrary.playAudioSequence(list.map((track) => mediaServerMusicAudioTrack(track, owned.server.name)))
  }

  const queueTrackList = (list: readonly MediaServerMusicTrack[]) => {
    const owned = ensureCurrentAuthority()
    if (!owned || list.length === 0 || mode === 'smart' && !smartRuleIsCurrent() || mode === 'playlists' && !serverPlaylistIsCurrent()) return
    const ok = mediaLibrary.addAllToQueue(list.map((track) => mediaServerMusicAudioTrack(track, owned.server.name)))
    setQueueNotice(ok ? `Added ${countLabel(list.length, 'track')} to Up Next.` : 'Could not update Up Next. Check the queue status in the player bar.')
  }

  const artist = grouped.artists.find((item) => item.key === artistKey)
  const artistAlbums = grouped.albums.filter((item) => !artist || item.artistKey === artist.key)
  const album = artistAlbums.find((item) => item.key === albumKey)
  const needle = filter.trim().toLowerCase()
  const matches = (...values: (string | null)[]) => !needle || values.some((value) => value?.toLowerCase().includes(needle))
  const viewArtists = mode === 'artists' && !artist
  const viewAlbums = !album && (mode === 'albums' || (Boolean(artist) && artistAlbums.length > 0))
  const showTracks = !viewArtists && !viewAlbums
  const visibleArtists = viewArtists ? grouped.artists.filter((item) => matches(item.name)) : []
  const visibleAlbums = viewAlbums ? artistAlbums.filter((item) => matches(item.name, item.artist)) : []
  const trackPool = mode === 'smart'
    ? smartMatches?.tracks ?? []
    : mode === 'favourites'
    ? favouriteTracks
    : album
      ? orderAlbumTracks(album.tracks)
      : artist
        ? artist.tracks
        : tracks
  const visibleTracks = showTracks ? mode === 'smart' ? [...trackPool] : trackPool.filter((track) => matches(track.title, track.artist, track.album)) : []
  const total = mode === 'smart' ? visibleTracks.length : visibleArtists.length + visibleAlbums.length + visibleTracks.length
  const label = viewArtists ? 'artists' : viewAlbums ? 'albums' : 'tracks'

  return (
    <section className="local-music-panel material-surface" aria-labelledby={headingId}>
      <div className="local-music-header">
        <div>
          <h2 id={headingId}>Media Server Music</h2>
          <p className="faint">
            Browse and stream music libraries directly from your connected Jellyfin, Emby or Plex servers.
          </p>
        </div>
        <Link className="btn btn-secondary" to="/sources">
          <Icon name="database" size={16} /> Manage Media Servers
        </Link>
      </div>

      {musicSources.length === 0 ? (
        <p role="status">
          Connected media servers have no enabled music libraries. Enable a music library or sync libraries in{' '}
          <Link to="/sources">Sources</Link>.
        </p>
      ) : (
        <>
          <div className="local-music-playlist-form">
            <div>
              <label htmlFor={selectId}>Music library</label>
              <select
                id={selectId}
                className="input"
                value={activeSource?.key ?? ''}
                onChange={(event) => {
                  setSelectedKey(event.target.value)
                  setMode('tracks')
                  setArtistKey(null)
                  setAlbumKey(null)
                  setFilter('')
                  setLimit(50)
                  setQueueNotice('')
                }}
              >
                {musicSources.map((source) => (
                  <option key={source.key} value={source.key}>
                    {source.server.name} ({source.server.serverType.toUpperCase()}) - {source.library.name}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-small"
              disabled={status === 'loading'}
              onClick={() => void loadSource(activeSource)}
            >
              <Icon name="refresh" size={15} /> {status === 'loading' ? 'Loading…' : 'Refresh library'}
            </button>
          </div>

          {status === 'loading' && activeSource && (
            <p role="status">Loading music from {activeSource.server.name} ({activeSource.library.name})…</p>
          )}
          {status === 'error' && errorMsg && (
            <div className="local-music-error-row" role="alert">
              <span>{errorMsg}</span>
              {activeSource && !activeSource.server.requiresReauthentication && (
                <button type="button" className="btn btn-secondary btn-small" onClick={() => void loadSource(activeSource)}>
                  Retry
                </button>
              )}
            </div>
          )}
          {queueNotice && <p role="status" className="local-music-playlist-status">{queueNotice}</p>}

          {status === 'ready' && currentCatalogue && (
            <>
              <div className="local-music-browse" role="group" aria-label="Browse media-server music">
                {(['tracks', 'artists', 'albums', 'favourites', 'smart', 'playlists'] as const).map((view) => (
                  <button
                    key={view}
                    type="button"
                    className="btn btn-secondary btn-small"
                    aria-pressed={mode === view}
                    onClick={() => {
                      setMode(view)
                      setArtistKey(null)
                      setAlbumKey(null)
                      setFilter('')
                      setLimit(50)
                    }}
                  >
                    {view === 'tracks' ? 'Tracks' : view === 'artists' ? 'Artists' : view === 'albums' ? 'Albums' :
                      view === 'favourites' ? 'Favourites' : view === 'smart' ? 'Smart rules' : 'Playlists'}
                  </button>
                ))}
                {showTracks && mode !== 'playlists' && visibleTracks.length > 0 && (
                  <>
                    <button type="button" className="btn btn-secondary btn-small" onClick={() => playTrackList(visibleTracks)}>
                      <Icon name="play" size={15} /> Play all
                    </button>
                    <button type="button" className="btn btn-secondary btn-small" onClick={() => queueTrackList(visibleTracks)}>
                      <Icon name="queue" size={15} /> Add all to Up Next
                    </button>
                  </>
                )}
              </div>

              {mode === 'smart' && (
                <div className="local-music-playlist-form" aria-label="Local smart rule selection">
                  <div>
                    <label htmlFor={filterId + '-smart-rule'}>Saved local smart rule</label>
                    <select id={filterId + '-smart-rule'} className="input" value={smartRuleId ?? ''}
                      onChange={(event) => { setSmartRuleId(event.target.value || null); setSmartRuleMessage('') }}>
                      <option value="">Choose a saved rule</option>
                      {(smartRules.profileId === activeProfile.id ? smartRules.snapshot?.lists ?? [] : []).map((rule) => (
                        <option key={rule.id} value={rule.id}>{rule.name}</option>
                      ))}
                    </select>
                  </div>
                  <button type="button" className="btn btn-secondary btn-small" onClick={() => {
                    setSmartRules(readProfileSmartMusic(activeProfile.id, ownerEpoch))
                    setSmartRuleId(null)
                    setSmartRuleMessage('Saved rules reloaded for the active profile.')
                  }}>Reload saved rules</button>
                  <p className="faint">These rules stay on this device and profile. Kinora evaluates the selected rule against this checked server catalogue and adds matching tracks to its local queue; it does not create or edit a server playlist.</p>
                  {smartRules.error && <p role="alert">{smartRules.error}</p>}
                  {smartRuleMessage && <p role="status">{smartRuleMessage}</p>}
                  {smartRules.snapshot?.lists.length === 0 && !smartRules.error &&
                    <p>Create a smart rule in the local Music smart playlists section first.</p>}
                </div>
              )}

              {mode === 'playlists' && (
                <div className="local-music-playlist-form" aria-label="Device-local server music playlists">
                  <div>
                    <label htmlFor={filterId + '-server-playlist-name'}>New playlist name</label>
                    <input id={filterId + '-server-playlist-name'} className="input" maxLength={80}
                      value={serverPlaylistName} onChange={(event) => setServerPlaylistName(event.target.value)} />
                  </div>
                  <button type="button" className="btn btn-secondary btn-small" disabled={!playlistName(serverPlaylistName)}
                    onClick={createServerPlaylist}>Create playlist</button>
                  <div>
                    <label htmlFor={filterId + '-server-playlist-select'}>Saved server music playlist</label>
                    <select id={filterId + '-server-playlist-select'} className="input" value={serverPlaylistId ?? ''}
                      onChange={(event) => { setServerPlaylistId(event.target.value || null); setServerPlaylistDeleteArmed(false); setServerPlaylistMessage('') }}>
                      <option value="">Choose a saved playlist</option>
                      {(serverPlaylists.profileId === activeProfile.id ? serverPlaylists.snapshot?.lists ?? [] : []).map((item) => (
                        <option key={item.id} value={item.id}>{item.name}</option>
                      ))}
                    </select>
                  </div>
                  <button type="button" className="btn btn-secondary btn-small" onClick={() => {
                    setServerPlaylists(readProfileServerPlaylists(activeProfile.id, ownerEpoch))
                    setServerPlaylistId(null)
                    setServerPlaylistDeleteArmed(false)
                    setServerPlaylistMessage('Saved playlists reloaded for the active profile.')
                  }}>Reload saved playlists</button>
                  <p className="faint">These ordered lists stay on this device and profile and are not included in backups. Kinora resolves each exact server, library and track reference against the currently checked catalogue, then plays or queues through Kinora. It does not create or edit a provider playlist.</p>
                  {serverPlaylists.error && <p role="alert">{serverPlaylists.error}</p>}
                  {serverPlaylistMessage && <p role="status">{serverPlaylistMessage}</p>}
                  {serverPlaylists.snapshot?.lists.length === 0 && !serverPlaylists.error && <p>Create a playlist, then add tracks from this checked library.</p>}
                  {selectedServerPlaylist && (
                    <>
                      <div className="local-music-browse">
                        <h3>{selectedServerPlaylist.name}</h3>
                        <button type="button" className="btn btn-secondary btn-small" disabled={!playlistTracks.length}
                          onClick={() => playTrackList(playlistTracks)}><Icon name="play" size={15} /> Play playlist</button>
                        <button type="button" className="btn btn-secondary btn-small" disabled={!playlistTracks.length}
                          onClick={() => queueTrackList(playlistTracks)}><Icon name="queue" size={15} /> Add playlist to Up Next</button>
                        <button type="button" className="btn btn-secondary btn-small" onClick={() => setServerPlaylistDeleteArmed(!serverPlaylistDeleteArmed)}>
                          {serverPlaylistDeleteArmed ? 'Cancel deletion' : 'Delete playlist'}
                        </button>
                        {serverPlaylistDeleteArmed && <button type="button" className="btn btn-secondary btn-small" onClick={() => {
                          if (serverPlaylistIsCurrent() && serverPlaylists.snapshot && saveServerPlaylistList(
                            serverPlaylists.snapshot.lists.filter((item) => item.id !== selectedServerPlaylist.id),
                            `Deleted ${selectedServerPlaylist.name}.`)) {
                            setServerPlaylistId(null)
                            setServerPlaylistName('')
                            setServerPlaylistDeleteArmed(false)
                          }
                        }}>Confirm delete</button>}
                      </div>
                      <p>{selectedServerPlaylist.tracks.length} saved · {playlistTracks.length} available in this checked library.
                        {selectedServerPlaylist.tracks.length > playlistTracks.length && ' Unavailable tracks stay saved until removed.'}</p>
                      {selectedServerPlaylist.tracks.length > 0 && <ol className="local-music-tracks">
                        {selectedServerPlaylist.tracks.map((ref, index) => {
                          const track = ref.serverType === currentCatalogue.serverType && ref.serverId === currentCatalogue.serverId &&
                            ref.libraryId === currentCatalogue.libraryId ? currentTrackById.get(ref.trackId) : undefined
                          return <li key={`${ref.serverType}:${ref.serverId}:${ref.libraryId}:${ref.trackId}`}>
                            <div className="local-music-track-copy"><strong>{track?.title ?? 'Unavailable server track'}</strong>
                              <span className="faint">{track ? [track.artist, track.album].filter(Boolean).join(' · ') : `${ref.serverType} · ${ref.serverId} · ${ref.libraryId}`}</span></div>
                            <div className="local-music-playlist-actions">
                              <button type="button" className="btn btn-secondary btn-small" disabled={index === 0} aria-label={`Move server playlist track ${index + 1} up`}
                                onClick={() => moveServerPlaylistTrack(index, -1)}>Up</button>
                              <button type="button" className="btn btn-secondary btn-small" disabled={index === selectedServerPlaylist.tracks.length - 1} aria-label={`Move server playlist track ${index + 1} down`}
                                onClick={() => moveServerPlaylistTrack(index, 1)}>Down</button>
                              <button type="button" className="btn btn-secondary btn-small" aria-label={`Remove server playlist track ${index + 1}`}
                                onClick={() => removeServerPlaylistTrack(index)}>Remove</button>
                            </div>
                          </li>
                        })}
                      </ol>}
                    </>
                  )}
                </div>
              )}

              {(artist || album) && (
                <div className="local-music-browse">
                  <button
                    type="button"
                    className="btn btn-secondary btn-small"
                    onClick={() => {
                      if (album) setAlbumKey(null)
                      else setArtistKey(null)
                      setFilter('')
                      setLimit(50)
                    }}
                  >
                    {album && artist ? 'Back to artist' : `Back to ${mode}`}
                  </button>
                  <h3>{album?.name ?? artist?.name}</h3>
                  {album && (
                    <>
                      <button type="button" className="btn btn-secondary btn-small" onClick={() => playTrackList(orderAlbumTracks(album.tracks))}>
                        <Icon name="play" size={15} /> Play album
                      </button>
                      <button type="button" className="btn btn-secondary btn-small" onClick={() => queueTrackList(orderAlbumTracks(album.tracks))}>
                        <Icon name="queue" size={15} /> Add album to Up Next
                      </button>
                    </>
                  )}
                </div>
              )}

              {mode === 'smart' && !selectedSmartRule ? (
                <p>Choose a saved local smart rule to find matching tracks in this server library.</p>
              ) : tracks.length === 0 ? (
                <p>No tracks found in {activeSource?.library.name}.</p>
              ) : mode === 'favourites' && favouriteTracks.length === 0 ? (
                <p>No favourite media-server tracks in {activeSource?.library.name} for {activeProfile.name}.</p>
              ) : (
                <>
                  {mode === 'smart' && smartMatches && <p role="status">
                    {smartMatches.count} {smartMatches.count === 1 ? 'matching track' : 'matching tracks'} in the saved rule.
                    {smartMatches.count > smartMatches.tracks.length && ` Playback and queueing use the first ${smartMatches.tracks.length} matches.`}
                  </p>}
                  {mode !== 'smart' && <>
                    <label htmlFor={filterId}>{`Filter media-server ${label}`}</label>
                    <input
                      id={filterId}
                      className="input"
                      type="search"
                      value={filter}
                      onChange={(event) => { setFilter(event.target.value); setLimit(50) }}
                      placeholder={showTracks ? 'Search track, artist or album' : `Search ${label}`}
                    />
                  </>}
                  {total > 0 ? (
                    <ul className="local-music-tracks">
                      {visibleArtists.slice(0, limit).map((item) => (
                        <li key={item.key}>
                          <div className="local-music-track-copy">
                            <strong>{item.name}</strong>
                            <span className="faint">{countLabel(item.tracks.length, 'track')} · {countLabel(item.albums, 'album')}</span>
                          </div>
                          <button
                            type="button"
                            className="btn btn-secondary btn-small"
                            onClick={() => { setArtistKey(item.key); setFilter(''); setLimit(50) }}
                          >
                            Browse artist
                          </button>
                        </li>
                      ))}
                      {visibleAlbums.slice(0, limit).map((item) => (
                        <li key={item.key}>
                          <div className="local-music-track-copy">
                            <strong>{item.name}</strong>
                            <span className="faint">{item.artist ?? 'Unknown artist'} · {countLabel(item.tracks.length, 'track')}</span>
                          </div>
                          <button
                            type="button"
                            className="btn btn-secondary btn-small"
                            onClick={() => { setAlbumKey(item.key); setFilter(''); setLimit(50) }}
                          >
                            Browse album
                          </button>
                        </li>
                      ))}
                      {visibleTracks.slice(0, limit).map((track) => {
                        const trackId = makeMediaServerMusicTrackId(track)
                        const audio = mediaServerMusicAudioTrack(track, activeSource?.server.name)
                        const current = mediaLibrary.currentAudio?.id === audio.id && mediaLibrary.currentAudio.streamUrl === audio.streamUrl
                        const active = current && mediaLibrary.isAudioPlaying
                        const fav = mediaLibrary.serverMusicFavourites.has(trackId)
                        const duration = formatDurationMs(track.durationMs)
                        const info = [track.artist, track.album, duration].filter(Boolean).join(' · ')
                        return (
                          <li key={track.id}>
                            <div className="local-music-track-copy">
                              <strong>{track.trackNumber ? `${track.trackNumber}. ` : ''}{track.title}</strong>
                              <span className="faint tnum">{info || 'No artist or album'}</span>
                            </div>
                            <div className="local-music-track-actions">
                              {mode === 'playlists' && <button type="button" className="btn btn-secondary btn-small"
                                aria-label={`Add ${track.title} to saved server playlist`} disabled={!selectedServerPlaylist}
                                onClick={() => addTrackToServerPlaylist(track)}>
                                <Icon name="plus" size={15} /> Add to playlist
                              </button>}
                              <button
                                type="button"
                                className="btn btn-secondary btn-small local-music-favourite"
                                aria-label={`Favourite ${track.title}`}
                                aria-pressed={fav}
                                onClick={() => mediaLibrary.setServerMusicFavourite(trackId, !fav)}
                              >
                                <Icon name="heart" size={16} /> <span>{fav ? 'Favourited' : 'Favourite'}</span>
                              </button>
                              <button
                                type="button"
                                className="btn btn-secondary btn-small"
                                aria-label={`Add ${track.title} to Up Next`}
                                onClick={() => queueSingleTrack(track)}
                              >
                                <Icon name="queue" size={15} /> Up Next
                              </button>
                              <button
                                type="button"
                                className="btn btn-secondary btn-small"
                                aria-label={`${active ? 'Pause' : 'Play'} ${track.title}`}
                                onClick={() => playSingleTrack(track)}
                              >
                                <Icon name={active ? 'pause' : 'play'} size={15} /> {active ? 'Pause' : 'Play'}
                              </button>
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                  ) : (
                    <p role="status">{`No media-server ${label} match your search.`}</p>
                  )}
                  {total > limit && (
                    <button type="button" className="btn btn-secondary" onClick={() => setLimit((value) => value + 50)}>
                      Show more {label} ({total - limit} remaining)
                    </button>
                  )}
                </>
              )}
            </>
          )}
        </>
      )}
    </section>
  )
}
