import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { MediaCategoryPage } from '../components/MediaCategoryPage'
import { useAudioTrackArtwork, useVisibleCover } from '../lib/audioTrackArtwork'
import { audioCatalogue, audioSearchCurrent, localMusicTrack, ownedLocalMusicTracks } from '../lib/audioCatalogue'
import { useStore } from '../state/store'
import { useLocalMedia } from '../state/localMedia'
import { useProfiles } from '../state/profiles'
import { groupLocalMusic, localAlbumArtworkRef, localArtistArtworkRef, localAlbumSourceLabels, orderAlbumTracks } from '../lib/localMusicBrowse'
import { localMusicFavouriteRef } from '../lib/localMusicFavourites'
import { inNativeShell, type LocalLibrary, type LocalMusicTrack } from '../lib/native'
import { parseMediaServerMusicStreamRef } from '../lib/mediaServer'
import { useMediaServers } from '../state/mediaServers'
import { LocalMusicPlaylists } from './LocalMusicPlaylists'
import { LocalSmartMusicPlaylists } from './LocalSmartMusicPlaylists'
import { MediaServerMusicPanel } from './MediaServerMusicPanel'
import { Icon } from '../components/Icon'
import { Art } from '../components/ui'
import { loadCustomArtworks } from '../state/customArtwork'
import './LocalMusic.css'

export function MusicScreen() {
  const store = useStore()
  const localMedia=useLocalMedia()
  const { catalogue, libraries = [], loading, catalogueStatus, catalogueLimitExceeded, catalogueHasReceipt, catalogueRevision, librariesRevision, isIndexReceiptCurrent, librariesStatus, scanning = {}, refreshCatalogue } = localMedia
  const profiles=useProfiles()
  const profileSnapshot=profiles.getProfileOwnershipSnapshot()
  const filterId = useId()
  const [searchParams, setSearchParams] = useSearchParams()
  const { state } = useLocation()
  const folderId = searchParams.get('folder')
  const folder = folderId ? libraries.find((entry) => entry.id === folderId && entry.mediaType === 'music') : null
  const ownedTracks=useMemo(()=>ownedLocalMusicTracks(catalogue.music,libraries),[catalogue.music,libraries])
  const tracks = store.isKidsMode ? [] : ownedTracks.filter((track) => !folderId || track.libraryId === folderId)
  const [smartPlaylistOwner, setSmartPlaylistOwner] = useState<string | null>(null)
  const showSmartPlaylists = !folderId && smartPlaylistOwner === store.activeProfile.id
  const smartChecking = librariesStatus === 'checking' || catalogueStatus === 'checking' ||
    libraries.some(library => library.mediaType === 'music' && scanning[library.id])
  const smartReady = !smartChecking && librariesStatus === 'ready' && catalogueStatus === 'ready'
  const openedTrackRequest = useRef<string | null>(null)
  const noticeOwner = JSON.stringify([store.activeProfile.id, profileSnapshot?.epoch, store.isKidsMode])
  const [missingTrackOwner, setMissingTrackOwner] = useState<string | null>(null)
  const [folderPlaybackNotice, setFolderPlaybackNotice] = useState<{ folderId: string; message: string } | null>(null)
  const requestedTrackId = searchParams.get('play')
  const requestedProfile=searchParams.get('musicProfile')
  const requestedEpoch=searchParams.get('musicEpoch')
  const hasOwnerBinding=requestedProfile!==null||requestedEpoch!==null
  const ownerBindingCurrent=()=>{
    if(!hasOwnerBinding)return true
    const now=profiles.getProfileOwnershipSnapshot()
    return requestedProfile!==null&&requestedEpoch!==null&&profileSnapshot?.profileId===requestedProfile&&
      String(profileSnapshot.epoch)===requestedEpoch&&now?.profileId===requestedProfile&&now.epoch===profileSnapshot.epoch&&
      store.activeProfile.id===requestedProfile&&profiles.isProfileOwnershipCurrent()
  }
  useEffect(() => {
    if (!requestedTrackId) {
      openedTrackRequest.current = null
      return
    }
    const request = JSON.stringify([folderId, requestedTrackId,requestedProfile,requestedEpoch])
    if (openedTrackRequest.current === request) return
    setMissingTrackOwner(null)
    const finish = () => {
      openedTrackRequest.current = request
      const next = new URLSearchParams(searchParams)
      next.delete('play')
      next.delete('searchAudio')
      next.delete('musicProfile');next.delete('musicEpoch')
      setSearchParams(next, { replace: true })
    }
    const retireBoundIntent=()=>{
      openedTrackRequest.current=request
      const next=new URLSearchParams(searchParams)
      next.delete('play');next.delete('searchAudio');next.delete('folder');next.delete('musicProfile');next.delete('musicEpoch')
      setSearchParams(next,{replace:true})
    }
    if (!audioSearchCurrent(searchParams, state, profiles.getProfileOwnershipSnapshot(), store.activeProfile.id)) {
      setMissingTrackOwner(noticeOwner)
      retireBoundIntent()
      return
    }
    if(hasOwnerBinding&&!ownerBindingCurrent()){
      retireBoundIntent()
      return
    }
    const localRequest=requestedTrackId.startsWith('la_')
    if ((folderId||localRequest) && (librariesStatus === 'checking' || catalogueStatus === 'checking')) return
    const selection = audioCatalogue(store.mediaLibrary.audioQueue, store.mediaLibrary.mySources, 'music', store.isKidsMode, ownedTracks)
      .find((entry) => entry.routeId === requestedTrackId)
    if (folderId||localRequest) {
      const receiptCurrent=catalogueHasReceipt&&catalogueRevision>0&&librariesRevision>0&&
        isIndexReceiptCurrent(catalogueRevision,librariesRevision)
      const checked = librariesStatus === 'ready' && catalogueStatus === 'ready'&&(!hasOwnerBinding||receiptCurrent)
      if (!checked || !selection?.localFile || (folderId&&(!folder||selection.localFile.libraryId!==folder.id))) {
        setFolderPlaybackNotice({ folderId:folderId??'', message: checked
          ? 'This track is not indexed in the selected music folder.'
          : 'Could not verify this track in the selected music folder.' })
        finish()
        return
      }
    }
    if (!selection) {
      // The current queue is authoritative. Adding a track later is not a Play request.
      setMissingTrackOwner(noticeOwner)
      finish()
      return
    }
    if(hasOwnerBinding&&!ownerBindingCurrent()){
      retireBoundIntent()
      return
    }
    setFolderPlaybackNotice(null)
    finish()
    if (selection.savedResource || selection.localFile) store.mediaLibrary.playAudio(selection.track)
    else store.mediaLibrary.promoteQueuedAudio(selection.track)
  }, [requestedTrackId, folderId, folder, requestedProfile,requestedEpoch,hasOwnerBinding,profileSnapshot?.profileId,profileSnapshot?.epoch,profiles,store.activeProfile.id,librariesStatus,catalogueStatus,catalogueHasReceipt,catalogueRevision,librariesRevision,isIndexReceiptCurrent,searchParams, setSearchParams, store.mediaLibrary, store.isKidsMode, ownedTracks, noticeOwner, state])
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
        {missingTrackOwner === noticeOwner && (
          <p role="status" data-testid="audio-play-unavailable">That track was unavailable. Select it again from Search to retry.</p>
        )}

      </div>
    </div>
    {inNativeShell() && !store.isKidsMode && (
      <section className="local-music-panel material-surface" aria-labelledby={`${filterId}-heading`}>
        <div className="local-music-header">
          <div>
            <h2 id={`${filterId}-heading`}>Local Music</h2>
            <p className="faint">Play indexed PCM WAV and FLAC files. Kinora uses embedded FLAC tags when available and falls back to file and folder names.</p>
          </div>
          <Link className="btn btn-secondary" to="/sources?section=local-folders&addFolder=1&mediaType=music">
            <Icon name="folder" size={16} /> Connect Music Folder
          </Link>
        </div>
        {folderId && <p>{folder ? `From ${folder.name}` : catalogueStatus === 'checking' ? 'Checking music folder details.' : 'Music folder details are unavailable.'} <Link to="/music">Show all local music</Link></p>}
        <div className="local-music-browse">
          <button type="button" className="btn btn-secondary btn-small" aria-disabled={catalogueStatus === 'checking'}
            onClick={() => { if (catalogueStatus !== 'checking') void refreshCatalogue() }}>
            Refresh music catalogue
          </button>
          {!folderId && <button type="button" className="btn btn-secondary btn-small" aria-expanded={showSmartPlaylists}
            aria-controls={showSmartPlaylists ? filterId + '-smart' : undefined}
            onClick={() => setSmartPlaylistOwner(showSmartPlaylists ? null : store.activeProfile.id)}>Smart playlists</button>}
        </div>
        {folderPlaybackNotice && folderPlaybackNotice.folderId === (folderId??'') && <p role="status">{folderPlaybackNotice.message}</p>}
        {catalogueStatus === 'checking' && <p role="status">Checking the music catalogue…</p>}
        {catalogueStatus === 'unavailable' && <p role="status">
          {catalogueLimitExceeded
            ? 'The combined local music catalogue exceeds 25,000 tracks. Remove an unneeded library or select smaller folders before refreshing. No tracks were silently truncated.'
            : 'Could not load the music catalogue.'}{tracks.length > 0 ? ' Showing the last checked tracks.' : ''} Use Refresh music catalogue to try again.
        </p>}
        {showSmartPlaylists ? <div id={filterId + '-smart'}>
          <LocalSmartMusicPlaylists key={store.activeProfile.id} profileId={store.activeProfile.id} tracks={tracks}
            libraries={libraries} ready={smartReady} checking={smartChecking}
            onPlay={sequence => store.mediaLibrary.playAudioSequence(sequence.map(localMusicTrack))}
            onQueue={sequence => store.mediaLibrary.addAllToQueue(sequence.map(localMusicTrack))} />
        </div> : (catalogueStatus === 'ready' || tracks.length > 0) && (tracks.length > 0 || !folderId ? (
          <LocalMusicBrowser key={JSON.stringify([store.activeProfile.id, folderId])} tracks={tracks} allFolders={!folderId}
            libraries={libraries} catalogueLoading={loading || catalogueStatus === 'checking'} catalogueUnavailable={catalogueStatus === 'unavailable'} manualPlaylistReady={smartReady} />
        ) : <p>No local music tracks indexed in this folder.</p>)}
      </section>
    )}
    {!folderId && !store.isKidsMode && <MediaServerMusicPanel />}
    {!folderId && !store.isKidsMode && <MusicListeningHistoryPanel ownedLocalTracks={ownedTracks} localReady={librariesStatus === 'ready' && catalogueStatus === 'ready'} />}
    </>
  )

  return <MediaCategoryPage categoryId="music" customBannerHero={customHero} cardVariant="compact" />
}

type BrowseMode = 'tracks' | 'artists' | 'albums' | 'playlists' | 'favourites'
const countLabel = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`
function LocalMusicArtwork({ artworkKey, role, saved }: { artworkKey: string; role: 'album-artwork' | 'artist-artwork'; saved: ReturnType<typeof loadCustomArtworks> }) {
  const ref = role === 'album-artwork' ? localAlbumArtworkRef(artworkKey) : localArtistArtworkRef(artworkKey)
  const artwork = saved[ref]
  const [failedImage, setFailedImage] = useState<string | null>(null)
  if (!artwork || artwork.contentId !== ref || artwork.artworkType !== role
    || !/^data:image\/(png|jpeg|webp|gif);base64,/.test(artwork.dataUrl) || failedImage === artwork.dataUrl) return null
  const src = artwork.dataUrl
  return <img className="local-music-album-cover" alt="" src={src} onError={() => setFailedImage(src)} />
}

const modeLabels: Record<BrowseMode, string> = { tracks: 'Tracks', artists: 'Artists', albums: 'Albums', playlists: 'Playlists', favourites: 'Favourites' }

function LocalMusicBrowser({ tracks, allFolders, libraries, catalogueLoading, catalogueUnavailable, manualPlaylistReady }: {
  tracks: readonly LocalMusicTrack[]
  allFolders: boolean
  libraries: readonly LocalLibrary[]
  catalogueLoading: boolean
  catalogueUnavailable: boolean
  manualPlaylistReady: boolean
}) {
  const { mediaLibrary, activeProfile } = useStore()
  const [customArtwork, setCustomArtwork] = useState(loadCustomArtworks)
  useEffect(() => {
    const refresh = () => setCustomArtwork({ ...loadCustomArtworks() })
    window.addEventListener('kinora:custom-artwork-changed', refresh)
    return () => window.removeEventListener('kinora:custom-artwork-changed', refresh)
  }, [])

  const filterId = useId()
  const [mode, setMode] = useState<BrowseMode>('tracks')
  const [allArtistTracks, setAllArtistTracks] = useState(false)
  const [artistKey, setArtistKey] = useState<string | null>(null)
  const [albumKey, setAlbumKey] = useState<string | null>(null)
  const [localFilter, setLocalFilter] = useState('')
  const [localLimit, setLocalLimit] = useState(50)
  const [favouriteError, setFavouriteError] = useState('')
  const [queueStatus, setQueueStatus] = useState('')
  const favouritesOpener = useRef<HTMLButtonElement>(null)
  const filterInput = useRef<HTMLInputElement>(null)
  const resultHeading = useRef<HTMLHeadingElement>(null)
  const artistButtons = useRef(new Map<string, HTMLButtonElement>())
  const artistBrowseOrigin = useRef<{ key: string; filter: string; limit: number } | null>(null)
  const restoreArtistKey = useRef<string | null>(null)
  const albumButtons = useRef(new Map<string, HTMLButtonElement>())
  const albumBrowseOrigin = useRef<{ key: string; filter: string; limit: number } | null>(null)
  const restoreAlbumKey = useRef<string | null>(null)
  const resetList = () => { setLocalLimit(50); setLocalFilter('') }
  const grouped = useMemo(() => groupLocalMusic(tracks), [tracks])
  const sourceLabels = useMemo(() => localAlbumSourceLabels(grouped.albums, libraries), [grouped.albums, libraries])
  const musicLibraryNames = useMemo(() => new Map(libraries.filter((library) => library.mediaType === 'music')
    .map((library) => [library.id, library.name])), [libraries])
  const duplicateTitles = useMemo(() => {
    const seen = new Set<string>()
    const duplicate = new Set<string>()
    for (const track of tracks) {
      if (seen.has(track.title)) duplicate.add(track.title)
      seen.add(track.title)
    }
    return duplicate
  }, [tracks])
  const favouriteTracks = useMemo(() => {
    const matches = new Map<string, LocalMusicTrack | null>()
    for (const track of tracks) {
      if (!musicLibraryNames.has(track.libraryId) || !mediaLibrary.localMusicFavourites.has(track.id)) continue
      matches.set(track.id, matches.has(track.id) ? null : track)
    }
    return [...matches.values()].filter((track): track is LocalMusicTrack => track !== null)
  }, [tracks, musicLibraryNames, mediaLibrary.localMusicFavourites])
  const unavailableFavourites = mediaLibrary.localMusicFavourites.size - favouriteTracks.length
  const favouritesMode = mode === 'favourites'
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
  const trackList = favouritesMode ? favouriteTracks : album ? orderAlbumTracks(album.tracks) : artist ? artist.tracks : tracks
  const visibleTracks = showTracks ? trackList.filter((track) => matches(track.title, track.artist, track.album)) : []
  const total = visibleArtists.length + visibleAlbums.length + visibleTracks.length
  const label = viewArtists ? 'artists' : viewAlbums ? 'albums' : 'tracks'

  useEffect(() => {
    if (restoreArtistKey.current) {
      const target = artistButtons.current.get(restoreArtistKey.current) ?? filterInput.current
      restoreArtistKey.current = null
      target?.focus()
    } else if (restoreAlbumKey.current) {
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
    } else if (artist) {
      const origin = artistBrowseOrigin.current
      restoreArtistKey.current = origin?.key ?? artist.key
      artistBrowseOrigin.current = null
      setLocalFilter(origin?.filter ?? '')
      setLocalLimit(origin?.limit ?? 50)
      setArtistKey(null)
      setAllArtistTracks(false)
    }
  }

  return <>
    <div className="local-music-browse" role="group" aria-label="Browse local music">
      {(Object.keys(modeLabels) as BrowseMode[]).filter((view) => allFolders || (view !== 'playlists' && view !== 'favourites')).map((view) => (
        <button type="button" key={view} ref={view === 'favourites' ? favouritesOpener : undefined}
          className="btn btn-secondary btn-small" aria-pressed={mode === view}
          onClick={() => { setMode(view); setAllArtistTracks(false); setArtistKey(null); setAlbumKey(null); setFavouriteError(''); setQueueStatus(''); resetList() }}>
          {modeLabels[view]}
        </button>
      ))}
      {showTracks && visibleTracks.length > 0 && mode !== 'playlists' && (
        <>
          <button type="button" className="btn btn-secondary btn-small"
            onClick={() => mediaLibrary.playAudioSequence(visibleTracks.map(localMusicTrack))}>
            <Icon name="play" size={15} /> Play all
          </button>
          <button type="button" className="btn btn-secondary btn-small"
            onClick={() => {
              const ok = mediaLibrary.addAllToQueue(visibleTracks.map(localMusicTrack))
              setQueueStatus(ok ? `Added ${countLabel(visibleTracks.length, 'track')} to Up Next.` : 'Could not update Up Next. Check the queue status in the player bar.')
            }}>
            <Icon name="queue" size={15} /> Add all to Up Next
          </button>
        </>
      )}
    </div>
    {favouriteError && <p role="alert">{favouriteError}</p>}
    {queueStatus && <p role="status" className="local-music-playlist-status">{queueStatus}</p>}
    {mode === 'playlists' ? <LocalMusicPlaylists tracks={tracks} profileId={activeProfile.id} ready={manualPlaylistReady}
      onPlay={(sequence) => mediaLibrary.playAudioSequence(sequence.map(localMusicTrack))}
      onQueue={(sequence) => mediaLibrary.addAllToQueue(sequence.map(localMusicTrack))} />
      : <>
      {(artist || album) && <div className="local-music-browse">
        <button type="button" className="btn btn-secondary btn-small"
          onClick={backFromDetails}>
          {album && artist ? 'Back to artist' : `Back to ${modeLabels[mode].toLowerCase()}`}
        </button>
        {album ? <LocalMusicArtwork key={album.key} artworkKey={album.key} role="album-artwork" saved={customArtwork} />
          : artist && <LocalMusicArtwork key={artist.key} artworkKey={artist.key} role="artist-artwork" saved={customArtwork} />}
        <h3 ref={resultHeading} tabIndex={-1}>{album?.name ?? artist?.name}</h3>
        {albumSource && <span className="faint local-music-source">From {albumSource}</span>}
        {album && <>
          <button type="button" className="btn btn-secondary btn-small"
            onClick={() => mediaLibrary.playAudioSequence(orderAlbumTracks(album.tracks).map(localMusicTrack))}>
            <Icon name="play" size={15} /> Play album
          </button>
          <button type="button" className="btn btn-secondary btn-small"
            onClick={() => {
              const ok = mediaLibrary.addAllToQueue(orderAlbumTracks(album.tracks).map(localMusicTrack))
              setQueueStatus(ok ? `Added ${album.name} to Up Next.` : 'Could not update Up Next. Check the queue status in the player bar.')
            }}>
            <Icon name="queue" size={15} /> Add album to Up Next
          </button>
        </>}
        {artist && !album && artistAlbums.length > 0 && <button type="button" className="btn btn-secondary btn-small"
          onClick={() => { setAllArtistTracks(!allArtistTracks); resetList(); filterInput.current?.focus() }}>
          {allArtistTracks ? 'Show artist albums' : 'Show all artist tracks'}
        </button>}
      </div>}
      {favouritesMode && !catalogueLoading && !catalogueUnavailable && unavailableFavourites > 0 && <p role="status" className="local-music-favourites-status">
        {countLabel(unavailableFavourites, 'saved track')} unavailable. Reconnect or rescan the original music folder to play {unavailableFavourites === 1 ? 'it' : 'them'}.
      </p>}
      {favouritesMode && catalogueLoading ? <p role="status">Checking connected music folders…</p>
        : favouritesMode && !favouriteTracks.length ? (!unavailableFavourites && !catalogueUnavailable && <p>No favourite tracks yet. Mark a track as a favourite to find it here.</p>)
        : tracks.length === 0 ? <p>No local music tracks indexed yet. Connect a music folder to get started.</p> : <>
        <label htmlFor={filterId}>{favouritesMode ? 'Filter favourite tracks' : `Filter local ${label}`}</label>
        <input ref={filterInput} id={filterId} className="input" type="search" value={localFilter}
          onChange={(event) => { setLocalFilter(event.target.value); setLocalLimit(50) }}
          placeholder={showTracks ? 'Search track, artist or album' : `Search ${label}`} />
        {total > 0 ? (
          <ul className="local-music-tracks">
            {visibleArtists.slice(0, localLimit).map((item) => (
              <li key={item.key}>
                <LocalMusicArtwork artworkKey={item.key} role="artist-artwork" saved={customArtwork} />
                <div className="local-music-track-copy"><strong>{item.name}</strong>
                  <span className="faint">{countLabel(item.tracks.length, 'track')} · {countLabel(item.albums, 'album')}</span>
                </div>
                <button type="button" className="btn btn-secondary btn-small" aria-label={`Browse artist ${item.name}`}
                  ref={(button) => {
                    if (button) artistButtons.current.set(item.key, button)
                    else artistButtons.current.delete(item.key)
                  }}
                  onClick={() => {
                    artistBrowseOrigin.current = { key: item.key, filter: localFilter, limit: localLimit }
                    setArtistKey(item.key)
                    resetList()
                  }}>Browse artist</button>
              </li>
            ))}
            {visibleAlbums.slice(0, localLimit).map((item) => {
              const source = sourceLabels.get(item.key)
              const label = `Browse album ${item.name}${item.artist ? ` by ${item.artist}` : ''}${source ? ` from ${source}` : ''}`
              return (
                <li key={item.key}>
                  <LocalMusicArtwork artworkKey={item.key} role="album-artwork" saved={customArtwork} />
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
              const source = duplicateTitles.has(track.title) ? musicLibraryNames.get(track.libraryId) : undefined
              const favourite = mediaLibrary.localMusicFavourites.has(track.id)
              const canSaveFavourite = musicLibraryNames.has(track.libraryId) && localMusicFavouriteRef(track.id)
              return (
                <li key={track.id}>
                  <div className="local-music-track-identity">
                    <LocalTrackCover track={track} />
                    <div className="local-music-track-copy">
                      <strong>{track.trackNumber ? `${track.trackNumber}. ` : ''}{track.title}</strong>
                      <span className="faint">{info || 'No artist or album'}</span>
                      {source && <span className="faint">From {source}</span>}
                    </div>
                  </div>
                  <div className="local-music-track-actions">
                    {canSaveFavourite && <button type="button" className="btn btn-secondary btn-small local-music-favourite"
                      aria-label={`Favourite ${track.title}${source ? ` from ${source}` : ''}`} aria-pressed={favourite}
                      onClick={() => {
                        if (!mediaLibrary.setLocalMusicFavourite(track.id, !favourite)) {
                          setFavouriteError('Could not update favourites. Check storage and try again.')
                          return
                        }
                        setFavouriteError('')
                        if (favouritesMode && favourite) favouritesOpener.current?.focus()
                      }}>
                      <Icon name="heart" size={16} /> <span>{favourite ? 'Favourited' : 'Favourite'}</span>
                    </button>}
                    <button type="button" className="btn btn-secondary btn-small" aria-label={`Add ${track.title} to Up Next`}
                      onClick={() => {
                        const ok = mediaLibrary.addToQueue(localMusicTrack(track))
                        setQueueStatus(ok ? `Added ${track.title} to Up Next.` : 'Could not update Up Next. Check the queue status in the player bar.')
                      }}>
                      <Icon name="queue" size={15} /> Up Next
                    </button>
                    <button type="button" className="btn btn-secondary btn-small" aria-label={`${active ? 'Pause' : 'Play'} ${track.title}`}
                      onClick={() => current ? mediaLibrary.toggleAudioPlay() : mediaLibrary.playAudio(localMusicTrack(track))}>
                      <Icon name={active ? 'pause' : 'play'} size={15} /> {active ? 'Pause' : 'Play'}
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        ) : <p role="status">{favouritesMode ? 'No favourite tracks match your search.' : needle ? `No local ${label} match your search.` : `No local ${label} indexed.`}</p>}
        {total > localLimit && <button type="button" className="btn btn-secondary" onClick={() => setLocalLimit((limit) => limit + 50)}>
          Show more {label} ({total - localLimit} remaining)
        </button>}
        </>}
    </>}
  </>
}


function LocalTrackCover({track}:{track:LocalMusicTrack}) {
  const {ref,visible,focused}=useVisibleCover()
  const artwork=useAudioTrackArtwork(localMusicTrack(track),visible,focused?'focus':'browse')
  return <span ref={ref} hidden={!artwork.src&&!track.embeddedCoverSha256} className={artwork.src || track.embeddedCoverSha256 ? 'local-music-track-art' : undefined} aria-hidden="true">
    {(artwork.src || track.embeddedCoverSha256) && <Art key={artwork.imageKey} src={artwork.src} candidateSrcs={artwork.candidateSrcs} fallbackIcon="music" />}
  </span>
}

function MusicListeningHistoryPanel({ ownedLocalTracks, localReady }: {
  ownedLocalTracks: readonly LocalMusicTrack[]
  localReady: boolean
}) {
  const { mediaLibrary } = useStore()
  const { servers } = useMediaServers()
  const headingId = useId()
  const [notice, setNotice] = useState('')
  const entries = mediaLibrary.musicHistory
  const ownedLocalSet = useMemo(() => new Set(ownedLocalTracks.map((track) => track.id)), [ownedLocalTracks])
  const serverLibrarySet = useMemo(() => {
    const owned = new Set<string>()
    for (const server of servers) {
      if (server.requiresReauthentication) continue
      for (const lib of server.libraries ?? []) {
        if (lib.kind === 'music' && lib.enabled !== false) {
          owned.add(JSON.stringify([server.id, lib.id]))
        }
      }
    }
    return owned
  }, [servers])

  if (entries.length === 0 && !mediaLibrary.musicHistoryUnavailable && !mediaLibrary.musicHistorySaveError) {
    return null
  }

  return (
    <section className="local-music-panel material-surface" aria-labelledby={headingId}>
      <div className="local-music-header">
        <div>
          <h2 id={headingId}>Listening History</h2>
          <p className="faint">Recently confirmed music tracks for this profile.</p>
        </div>
        {entries.length > 0 && (
          <button
            type="button"
            className="btn btn-secondary btn-small"
            onClick={() => {
              if (mediaLibrary.clearMusicHistory()) setNotice('Listening history cleared.')
              else setNotice('Could not clear listening history. Check storage and try again.')
            }}
          >
            Clear history
          </button>
        )}
      </div>

      {mediaLibrary.musicHistoryUnavailable && (
        <div className="local-music-error-row" role="alert">
          <span>Could not read saved listening history. The stored copy has not been changed.</span>
          <button type="button" className="btn btn-secondary btn-small" onClick={() => mediaLibrary.reloadMusicHistory()}>
            Reload history
          </button>
        </div>
      )}
      {mediaLibrary.musicHistorySaveError && (
        <p role="alert">Could not save listening history changes. Check browser storage and try again.</p>
      )}
      {notice && <p role="status" className="local-music-playlist-status">{notice}</p>}

      {entries.length > 0 && (
        <ul className="local-music-tracks">
          {entries.map((entry) => {
            const track = entry.track
            const isLocal = /^la_[A-Za-z0-9]{1,32}$/.test(track.id)
            const msRef = parseMediaServerMusicStreamRef(track.streamUrl)
            const unavailableReason = isLocal
              ? (!inNativeShell() ? 'Requires the Kinora desktop app'
                : localReady && !ownedLocalSet.has(track.id) ? 'Music folder unavailable' : null)
              : msRef
                ? (!serverLibrarySet.has(JSON.stringify([msRef.serverId, msRef.libraryId])) ? 'Media server library unavailable' : null)
                : null
            const current = mediaLibrary.currentAudio?.id === track.id && mediaLibrary.currentAudio.streamUrl === track.streamUrl
            const active = current && mediaLibrary.isAudioPlaying
            const playedLabel = new Date(entry.playedAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })
            const meta = [track.provider, `${entry.playCount} ${entry.playCount === 1 ? 'play' : 'plays'}`, playedLabel]
              .filter(Boolean)
              .join(' · ')
            return (
              <li key={`${track.id}:${track.streamUrl}`}>
                <div className="local-music-track-copy">
                  <strong>{track.name}</strong>
                  <span className="faint tnum">{meta}</span>
                  {unavailableReason && <span className="faint">{unavailableReason}</span>}
                </div>
                <div className="local-music-track-actions">
                  {!unavailableReason && (
                    <>
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        aria-label={`Add ${track.name} to Up Next`}
                        onClick={() => {
                          const ok = mediaLibrary.addToQueue(track)
                          setNotice(ok ? `Added ${track.name} to Up Next.` : 'Could not update Up Next. Check the queue status in the player bar.')
                        }}
                      >
                        <Icon name="queue" size={15} /> Up Next
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        aria-label={`${active ? 'Pause' : 'Play'} ${track.name}`}
                        onClick={() => current ? mediaLibrary.toggleAudioPlay() : mediaLibrary.playAudio(track)}
                      >
                        <Icon name={active ? 'pause' : 'play'} size={15} /> {active ? 'Pause' : 'Play'}
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="btn btn-secondary btn-small"
                    aria-label={`Remove ${track.name} from listening history`}
                    onClick={() => {
                      if (mediaLibrary.removeMusicHistoryEntry(track)) setNotice(`Removed ${track.name} from listening history.`)
                    }}
                  >
                    Remove
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
