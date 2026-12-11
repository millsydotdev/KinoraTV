import { useEffect, useId, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { MediaCategoryPage } from '../components/MediaCategoryPage'
import { audioCatalogue, localMusicTrack } from '../lib/audioCatalogue'
import { useStore } from '../state/store'
import { useLocalMedia } from '../state/localMedia'
import { inNativeShell } from '../lib/native'
import { Icon } from '../components/Icon'
import './LocalMusic.css'

export function MusicScreen() {
  const store = useStore()
  const { catalogue, libraries } = useLocalMedia()
  const [localFilter, setLocalFilter] = useState('')
  const [localLimit, setLocalLimit] = useState(50)
  const filterId = useId()
  const [searchParams, setSearchParams] = useSearchParams()
  const folderId = searchParams.get('folder')
  const folder = folderId ? libraries.find((entry) => entry.id === folderId && entry.mediaType === 'music') : null
  const tracks = store.isKidsMode ? [] : (catalogue.music ?? []).filter((track) => !folderId || track.libraryId === folderId)
  const needle = localFilter.trim().toLowerCase()
  const filteredLocal = tracks.filter((track) => [track.title, track.artist, track.album].some((value) => value?.toLowerCase().includes(needle)))
  const openedTrackId = useRef<string | null>(null)
  const requestedTrackId = searchParams.get('play')
  useEffect(() => {
    if (!requestedTrackId) {
      openedTrackId.current = null
      return
    }
    if (openedTrackId.current === requestedTrackId) return
    const track = audioCatalogue(store.mediaLibrary.audioQueue, store.mediaLibrary.mySources, 'music', store.isKidsMode, catalogue.music)
      .find((entry) => entry.routeId === requestedTrackId)?.track
    if (!track) return
    openedTrackId.current = requestedTrackId
    store.mediaLibrary.playAudio(track)
    const next = new URLSearchParams(searchParams)
    next.delete('play')
    setSearchParams(next, { replace: true })
  }, [requestedTrackId, searchParams, setSearchParams, store.mediaLibrary, store.isKidsMode, catalogue.music])
  const fromOnboarding = searchParams.get('onboarding') === 'music'
  const customHero = (
    <>
    <div className="media-hero-banner music-hero">
      <div className="media-hero-content">
        {fromOnboarding && <Link className="btn btn-secondary btn-small" to="/setup">{store.setupCompletedSteps.includes('music') ? 'Return to setup review' : 'Return to setup'}</Link>}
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
        {tracks.length > 0 ? (
          <>
            <label htmlFor={filterId}>Filter local tracks</label>
            <input id={filterId} className="input" type="search" value={localFilter} onChange={(event) => { setLocalFilter(event.target.value); setLocalLimit(50) }}
              placeholder="Search track, artist or album" />
            {filteredLocal.length > 0 ? (
              <ul className="local-music-tracks">
                {filteredLocal.slice(0, localLimit).map((track) => {
                  const current = store.mediaLibrary.currentAudio?.id === track.id
                  const active = current && store.mediaLibrary.isAudioPlaying
                  const info = [track.artist, track.album].filter(Boolean).join(' · ')
                  return (
                    <li key={track.id}>
                      <div className="local-music-track-copy">
                        <strong>{track.trackNumber ? `${track.trackNumber}. ` : ''}{track.title}</strong>
                        <span className="faint">{info || 'No artist or album folder'}</span>
                      </div>
                      <button type="button" className="btn btn-secondary btn-small" aria-label={`${active ? 'Pause' : 'Play'} ${track.title}`}
                        onClick={() => current ? store.mediaLibrary.toggleAudioPlay() : store.mediaLibrary.playAudio(localMusicTrack(track))}>
                        <Icon name={active ? 'pause' : 'play'} size={15} /> {active ? 'Pause' : 'Play'}
                      </button>
                    </li>
                  )
                })}
              </ul>
            ) : <p role="status">No local tracks match your search.</p>}
            {filteredLocal.length > localLimit && <button type="button" className="btn btn-secondary" onClick={() => setLocalLimit((limit) => limit + 50)}>
              Show more tracks ({filteredLocal.length - localLimit} remaining)
            </button>}
          </>
        ) : <p>{folderId ? 'No local music tracks indexed in this folder.' : 'No local music tracks indexed yet. Connect a music folder to get started.'}</p>}
      </section>
    )}
    </>
  )

  return <MediaCategoryPage categoryId="music" customBannerHero={customHero} cardVariant="compact" />
}
