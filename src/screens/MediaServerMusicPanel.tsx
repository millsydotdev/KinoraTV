import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from '../components/Icon'
import { orderAlbumTracks } from '../lib/localMusicBrowse'
import {
  makeMediaServerMusicTrackId,
  mediaServerManager,
  mediaServerMusicAudioTrack,
  type MediaServerConfig,
  type MediaServerLibrary,
  type MediaServerMusicCatalogue,
  type MediaServerMusicTrack,
} from '../lib/mediaServer'
import { MediaServerCatalogueAccessError } from '../lib/mediaServer/transport'
import { useMediaServers } from '../state/mediaServers'
import { useStore } from '../state/store'

type BrowseMode = 'tracks' | 'artists' | 'albums' | 'favourites'

interface ServerMusicSource {
  server: MediaServerConfig
  library: MediaServerLibrary
  key: string
}

const compare = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare
const keyFor = (value: string) => value.normalize('NFC').trim().toLowerCase()
const countLabel = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`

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

  const tracks = currentCatalogue?.tracks ?? []
  const grouped = useMemo(() => groupServerMusic(tracks), [tracks])
  const favouriteTracks = useMemo(
    () => tracks.filter((track) => mediaLibrary.serverMusicFavourites.has(makeMediaServerMusicTrackId(track))),
    [tracks, mediaLibrary.serverMusicFavourites],
  )

  if (isKidsMode || servers.length === 0) return null

  const ensureCurrentAuthority = (): ServerMusicSource | null => {
    if (!activeSource || !currentCatalogue || !mediaServerManager.isMusicCatalogueCurrent(currentCatalogue)) {
      setErrorMsg('Music source changed. Reload this library before playing or queueing.')
      setStatus('error')
      return null
    }
    return activeSource
  }

  const playSingleTrack = (track: MediaServerMusicTrack) => {
    const owned = ensureCurrentAuthority()
    if (!owned) return
    const audio = mediaServerMusicAudioTrack(track, owned.server.name)
    if (mediaLibrary.currentAudio?.id === audio.id && mediaLibrary.currentAudio.streamUrl === audio.streamUrl) {
      mediaLibrary.toggleAudioPlay()
    } else {
      mediaLibrary.playAudio(audio)
    }
  }

  const queueSingleTrack = (track: MediaServerMusicTrack) => {
    const owned = ensureCurrentAuthority()
    if (!owned) return
    const ok = mediaLibrary.addToQueue(mediaServerMusicAudioTrack(track, owned.server.name))
    setQueueNotice(ok ? `Added ${track.title} to Up Next.` : 'Could not update Up Next. Check the queue status in the player bar.')
  }

  const playTrackList = (list: readonly MediaServerMusicTrack[]) => {
    const owned = ensureCurrentAuthority()
    if (!owned || list.length === 0) return
    mediaLibrary.playAudioSequence(list.map((track) => mediaServerMusicAudioTrack(track, owned.server.name)))
  }

  const queueTrackList = (list: readonly MediaServerMusicTrack[]) => {
    const owned = ensureCurrentAuthority()
    if (!owned || list.length === 0) return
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
  const trackPool = mode === 'favourites'
    ? favouriteTracks
    : album
      ? orderAlbumTracks(album.tracks)
      : artist
        ? artist.tracks
        : tracks
  const visibleTracks = showTracks ? trackPool.filter((track) => matches(track.title, track.artist, track.album)) : []
  const total = visibleArtists.length + visibleAlbums.length + visibleTracks.length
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
                {(['tracks', 'artists', 'albums', 'favourites'] as const).map((view) => (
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
                    {view === 'tracks' ? 'Tracks' : view === 'artists' ? 'Artists' : view === 'albums' ? 'Albums' : 'Favourites'}
                  </button>
                ))}
                {showTracks && visibleTracks.length > 0 && (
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

              {tracks.length === 0 ? (
                <p>No tracks found in {activeSource?.library.name}.</p>
              ) : mode === 'favourites' && favouriteTracks.length === 0 ? (
                <p>No favourite media-server tracks in {activeSource?.library.name} for {activeProfile.name}.</p>
              ) : (
                <>
                  <label htmlFor={filterId}>{`Filter media-server ${label}`}</label>
                  <input
                    id={filterId}
                    className="input"
                    type="search"
                    value={filter}
                    onChange={(event) => { setFilter(event.target.value); setLimit(50) }}
                    placeholder={showTracks ? 'Search track, artist or album' : `Search ${label}`}
                  />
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
