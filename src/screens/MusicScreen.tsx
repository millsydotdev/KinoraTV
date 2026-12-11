import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { MediaCategoryPage } from '../components/MediaCategoryPage'
import { audioCatalogue, localMusicTrack } from '../lib/audioCatalogue'
import { useStore } from '../state/store'
import { useLocalMedia } from '../state/localMedia'
import { groupLocalMusic, localAlbumSourceLabels, orderAlbumTracks } from '../lib/localMusicBrowse'
import { inNativeShell, type LocalLibrary, type LocalMusicTrack } from '../lib/native'
import { LocalMusicPlaylists } from './LocalMusicPlaylists'
import { Icon } from '../components/Icon'
import './LocalMusic.css'

export function MusicScreen() {
  const store = useStore()
  const { catalogue, libraries } = useLocalMedia()
  const filterId = useId()
  const [searchParams, setSearchParams] = useSearchParams()
  const folderId = searchParams.get('folder')
  const folder = folderId ? libraries.find((entry) => entry.id === folderId && entry.mediaType === 'music') : null
  const tracks = store.isKidsMode ? [] : (catalogue.music ?? []).filter((track) => !folderId || track.libraryId === folderId)
  const openedTrackId = useRef<string | null>(null)
  const requestedTrackId = searchParams.get('play')
  useEffect(() => {
    if (!requestedTrackId) {
      openedTrackId.current = null
      return
    }
    if (openedTrackId.current === requestedTrackId) return
    const selection = audioCatalogue(store.mediaLibrary.audioQueue, store.mediaLibrary.mySources, 'music', store.isKidsMode, catalogue.music)
      .find((entry) => entry.routeId === requestedTrackId)
    if (!selection) return
    openedTrackId.current = requestedTrackId
    if (selection.savedResource || selection.localFile) store.mediaLibrary.playAudio(selection.track)
    else store.mediaLibrary.promoteQueuedAudio(selection.track)
    const next = new URLSearchParams(searchParams)
    next.delete('play')
    setSearchParams(next, { replace: true })
  }, [requestedTrackId, searchParams, setSearchParams, store.mediaLibrary, store.isKidsMode, catalogue.music])
  const fromOnboarding = searchParams.get('onboarding') === 'music'
  const customHero = (
    <>
    <div className="media-hero-banner music-hero">
      <div className="media-hero-content">
        {fromOnboarding && <Link className="btn btn-secondary btn-small" to="/setup">{store.setupStep === 'done' ? 'Return to setup review' : 'Return to setup'}</Link>}
        <span className="media-hero-kicker">MUSIC CATALOGUES & ARCHIVES</span>
        <h2 className="media-hero-title">Music Discovery & Archives</h2>
        <p className="media-hero-subtitle">
          Browse music catalogues, audio archives and sources that list Creative Commons material. Playback support and usage terms depend on each source.
        </p>

      </div>
    </div>
    {inNativeShell() && !store.isKidsMode && (
      <section className="local-music-panel material-surface" aria-labelledby={`${filterId}-heading`}>
        <div className="local-music-header">
          <div>
            <h2 id={`${filterId}-heading`}>Local Music</h2>
            <p className="faint">Play indexed PCM WAV and FLAC files. Kinora uses embedded FLAC tags when available and falls back to file and folder names.</p>
          </div>
          <Link className="btn btn-secondary" to="/library?tab=local&addFolder=1&mediaType=music">
            <Icon name="folder" size={16} /> Connect Music Folder
          </Link>
        </div>
        {folderId && <p>{folder ? `From ${folder.name}` : 'This music folder is not connected.'} <Link to="/music">Show all local music</Link></p>}
        {tracks.length > 0 || !folderId ? (
          <LocalMusicBrowser key={JSON.stringify([store.activeProfile.id, folderId])} tracks={tracks} allFolders={!folderId} libraries={libraries} />
        ) : <p>No local music tracks indexed in this folder.</p>}
      </section>
    )}
    </>
  )

  return <MediaCategoryPage categoryId="music" customBannerHero={customHero} cardVariant="compact" />
}

type BrowseMode = 'tracks' | 'artists' | 'albums' | 'playlists'
const countLabel = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`
const modeLabels: Record<BrowseMode, string> = { tracks: 'Tracks', artists: 'Artists', albums: 'Albums', playlists: 'Playlists' }

function LocalMusicBrowser({ tracks, allFolders, libraries }: {
  tracks: readonly LocalMusicTrack[]
  allFolders: boolean
  libraries: readonly LocalLibrary[]
}) {
  const { mediaLibrary, activeProfile } = useStore()
  const filterId = useId()
  const [mode, setMode] = useState<BrowseMode>('tracks')
  const [allArtistTracks, setAllArtistTracks] = useState(false)
  const [artistKey, setArtistKey] = useState<string | null>(null)
  const [albumKey, setAlbumKey] = useState<string | null>(null)
  const [localFilter, setLocalFilter] = useState('')
  const [localLimit, setLocalLimit] = useState(50)
  const filterInput = useRef<HTMLInputElement>(null)
  const resultHeading = useRef<HTMLHeadingElement>(null)
  const albumButtons = useRef(new Map<string, HTMLButtonElement>())
  const albumBrowseOrigin = useRef<{ key: string; filter: string; limit: number } | null>(null)
  const restoreAlbumKey = useRef<string | null>(null)
  const resetList = () => { setLocalLimit(50); setLocalFilter('') }
  const grouped = useMemo(() => groupLocalMusic(tracks), [tracks])
  const sourceLabels = useMemo(() => localAlbumSourceLabels(grouped.albums, libraries), [grouped.albums, libraries])
  const artist = grouped.artists.find((artist) => artist.key === artistKey)
  const artistAlbums = grouped.albums.filter((album) => !artist || album.artistKey === artist.key)
  const album = artistAlbums.find((album) => album.key === albumKey)
  const albumSource = album ? sourceLabels.get(album.key) : undefined
  const needle = localFilter.trim().toLowerCase()
  const matches = (...values: (string | null)[]) => values.some((value) => value?.toLowerCase().includes(needle))
  const viewArtists = mode === 'artists' && !artist
  const viewAlbums = !album && (mode === 'albums' || (Boolean(artist) && !allArtistTracks && artistAlbums.length > 0))
  const showTracks = !viewArtists && !viewAlbums
  const visibleArtists = viewArtists ? grouped.artists.filter((item) => matches(item.name)) : []
  const visibleAlbums = viewAlbums ? artistAlbums.filter((item) => matches(item.name, item.artist, sourceLabels.get(item.key) ?? null)) : []
  const trackList = album ? orderAlbumTracks(album.tracks) : artist ? artist.tracks : tracks
  const visibleTracks = showTracks ? trackList.filter((track) => matches(track.title, track.artist, track.album)) : []
  const total = visibleArtists.length + visibleAlbums.length + visibleTracks.length
  const label = viewArtists ? 'artists' : viewAlbums ? 'albums' : 'tracks'

  useEffect(() => {
    if (restoreAlbumKey.current) {
      const target = albumButtons.current.get(restoreAlbumKey.current) ?? filterInput.current
      restoreAlbumKey.current = null
      target?.focus()
    } else if (artistKey || albumKey) {
      resultHeading.current?.focus()
    }
  }, [artistKey, albumKey])

  function backFromDetails() {
    if (album) {
      const origin = albumBrowseOrigin.current
      restoreAlbumKey.current = origin?.key ?? album.key
      albumBrowseOrigin.current = null
      setLocalFilter(origin?.filter ?? '')
      setLocalLimit(origin?.limit ?? 50)
      setAlbumKey(null)
    } else {
      setArtistKey(null)
      setAllArtistTracks(false)
      resetList()
      filterInput.current?.focus()
    }
  }

  return <>
    <div className="local-music-browse" role="group" aria-label="Browse local music">
      {(Object.keys(modeLabels) as BrowseMode[]).filter((view) => allFolders || view !== 'playlists').map((view) => (
        <button type="button" key={view} className="btn btn-secondary btn-small" aria-pressed={mode === view}
          onClick={() => { setMode(view); setAllArtistTracks(false); setArtistKey(null); setAlbumKey(null); resetList() }}>
          {modeLabels[view]}
        </button>
      ))}
    </div>
    {mode === 'playlists' ? <LocalMusicPlaylists tracks={tracks} profileId={activeProfile.id}
      onPlay={(sequence) => mediaLibrary.playAudioSequence(sequence.map(localMusicTrack))} />
      : <>
      {(artist || album) && <div className="local-music-browse">
        <button type="button" className="btn btn-secondary btn-small"
          onClick={backFromDetails}>
          {album && artist ? 'Back to artist' : `Back to ${modeLabels[mode].toLowerCase()}`}
        </button>
        <h3 ref={resultHeading} tabIndex={-1}>{album?.name ?? artist?.name}</h3>
        {albumSource && <span className="faint local-music-source">From {albumSource}</span>}
        {album && <button type="button" className="btn btn-secondary btn-small"
          onClick={() => mediaLibrary.playAudioSequence(orderAlbumTracks(album.tracks).map(localMusicTrack))}>
          <Icon name="play" size={15} /> Play album
        </button>}
        {artist && !album && artistAlbums.length > 0 && <button type="button" className="btn btn-secondary btn-small"
          onClick={() => { setAllArtistTracks(!allArtistTracks); resetList(); filterInput.current?.focus() }}>
          {allArtistTracks ? 'Show artist albums' : 'Show all artist tracks'}
        </button>}
      </div>}
      {tracks.length === 0 ? <p>No local music tracks indexed yet. Connect a music folder to get started.</p> : <>
        <label htmlFor={filterId}>Filter local {label}</label>
        <input ref={filterInput} id={filterId} className="input" type="search" value={localFilter}
          onChange={(event) => { setLocalFilter(event.target.value); setLocalLimit(50) }}
          placeholder={showTracks ? 'Search track, artist or album' : `Search ${label}`} />
        {total > 0 ? (
          <ul className="local-music-tracks">
            {visibleArtists.slice(0, localLimit).map((item) => (
              <li key={item.key}>
                <div className="local-music-track-copy"><strong>{item.name}</strong>
                  <span className="faint">{countLabel(item.tracks.length, 'track')} · {countLabel(item.albums, 'album')}</span>
                </div>
                <button type="button" className="btn btn-secondary btn-small" aria-label={`Browse artist ${item.name}`}
                  onClick={() => { setArtistKey(item.key); resetList() }}>Browse artist</button>
              </li>
            ))}
            {visibleAlbums.slice(0, localLimit).map((item) => {
              const source = sourceLabels.get(item.key)
              const label = `Browse album ${item.name}${item.artist ? ` by ${item.artist}` : ''}${source ? ` from ${source}` : ''}`
              return (
                <li key={item.key}>
                  <div className="local-music-track-copy"><strong>{item.name}</strong>
                    <span className="faint">{item.artist ?? 'Unknown artist'} · {countLabel(item.tracks.length, 'track')}</span>
                    {source && <span className="faint">From {source}</span>}
                  </div>
                  <button type="button" className="btn btn-secondary btn-small" aria-label={label}
                    ref={(button) => {
                      if (button) albumButtons.current.set(item.key, button)
                      else albumButtons.current.delete(item.key)
                    }}
                    onClick={() => {
                      albumBrowseOrigin.current = { key: item.key, filter: localFilter, limit: localLimit }
                      setAlbumKey(item.key)
                      resetList()
                    }}>Browse album</button>
                </li>
              )
            })}
            {visibleTracks.slice(0, localLimit).map((track) => {
              const current = mediaLibrary.currentAudio?.id === track.id
              const active = current && mediaLibrary.isAudioPlaying
              const info = [track.artist, track.album].filter(Boolean).join(' · ')
              return (
                <li key={track.id}>
                  <div className="local-music-track-copy">
                    <strong>{track.trackNumber ? `${track.trackNumber}. ` : ''}{track.title}</strong>
                    <span className="faint">{info || 'No artist or album'}</span>
                  </div>
                  <button type="button" className="btn btn-secondary btn-small" aria-label={`${active ? 'Pause' : 'Play'} ${track.title}`}
                    onClick={() => current ? mediaLibrary.toggleAudioPlay() : mediaLibrary.playAudio(localMusicTrack(track))}>
                    <Icon name={active ? 'pause' : 'play'} size={15} /> {active ? 'Pause' : 'Play'}
                  </button>
                </li>
              )
            })}
          </ul>
        ) : <p role="status">{needle ? `No local ${label} match your search.` : `No local ${label} indexed.`}</p>}
        {total > localLimit && <button type="button" className="btn btn-secondary" onClick={() => setLocalLimit((limit) => limit + 50)}>
          Show more {label} ({total - localLimit} remaining)
        </button>}
        </>}
    </>}
  </>
}
