import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { MediaCategoryPage } from '../components/MediaCategoryPage'
import { Icon } from '../components/Icon'
import { useStore } from '../state/store'
import { matchesPlaylistRadio, playlistRadioEntries, PLAYLIST_RADIO_ID_PREFIX } from '../state/playlists'
import { requestAudioNowPlaying } from '../lib/audioNowPlaying'
import { filterKidSafeResources } from '../lib/kidsMode'
import { canLinkRadioStation, isRadioStationLinkId } from '../lib/radioStationLinks'
import './RadioScreen.css'

export function RadioScreen() {
  const store = useStore()
  const { mediaLibrary } = store
  const [searchParams, setSearchParams] = useSearchParams()
  const fromOnboarding = searchParams.get('onboarding') === 'radio'
  const importedParams = searchParams.getAll('playlistStation')
  const hasImportedLink = importedParams.length > 0
  const stationParams = hasImportedLink ? [] : searchParams.getAll('station')
  const linkedStationId = stationParams.length === 1 ? stationParams[0] : null
  const linkedStation = store.restored && linkedStationId && isRadioStationLinkId(linkedStationId)
    ? filterKidSafeResources(mediaLibrary.allResources, store.isKidsMode).find((item) =>
      item.id === linkedStationId && canLinkRadioStation(item, mediaLibrary.isSourceEnabled))
    : undefined
  const heroHeading = useRef<HTMLHeadingElement>(null)
  const returnFromStation = useRef(false)
  const hasStationLink = stationParams.length > 0

  function closeStationLink() {
    returnFromStation.current = true
    const next = new URLSearchParams(searchParams)
    next.delete('station')
    setSearchParams(next, { replace: true })
  }

  useEffect(() => {
    if (hasStationLink || !returnFromStation.current) return
    returnFromStation.current = false
    heroHeading.current?.focus({ preventScroll: true })
  }, [hasStationLink])
  const { currentAudio, isAudioPlaying, radioPlaybackConfirmed, recentlyPlayedStations, playAudio } = mediaLibrary
  const radioEntries = useMemo(() => store.isKidsMode ? [] : (store.importedRadioEntries??playlistRadioEntries(store.playlists)), [store.isKidsMode, store.playlists,store.importedRadioEntries])
  const radioRegionLabel=radioEntries.some(entry=>entry.kind==='xtream')?'Radio from imported sources':'Radio from imported playlists'
  const PAGE_SIZE = 24
  const [radioFilter, setRadioFilter] = useState('')
  const filteredRadioEntries = useMemo(() => radioEntries.filter(entry => matchesPlaylistRadio(entry, radioFilter)), [radioEntries, radioFilter])
  const selectedImportedId = importedParams.length === 1 && !searchParams.has('station') ? importedParams[0] : null
  const exactImportedMatches = selectedImportedId ? radioEntries.filter(entry => entry.id === selectedImportedId) : []
  const selectedImported = exactImportedMatches.length === 1 ? exactImportedMatches[0] : undefined
  const [radioPage, setRadioPage] = useState(0)
  const selectedRow = useRef<HTMLLIElement>(null)
  const previousSelection = useRef<string | null>(null)
  const filteredRadios = selectedImported ? radioEntries : filteredRadioEntries
  const radioPageCount = Math.max(1, Math.ceil(filteredRadios.length / PAGE_SIZE))
  const selectedIndex = selectedImported ? filteredRadios.indexOf(selectedImported) : -1
  const currentRadioPage = selectedIndex >= 0 ? Math.floor(selectedIndex / PAGE_SIZE) : Math.min(radioPage, radioPageCount - 1)
  const clearImportedSelection = () => {
    const next = new URLSearchParams(searchParams)
    next.delete('playlistStation')
    setSearchParams(next, { replace: true })
  }
  const changeRadioPage = (page: number) => {
    setRadioPage(page)
    if (hasImportedLink) { setRadioFilter(''); clearImportedSelection() }
  }
  useEffect(() => setRadioPage(page => Math.min(page, radioPageCount - 1)), [radioPageCount])
  useLayoutEffect(() => {
    if (!hasImportedLink) { previousSelection.current = null; return }
    if (!selectedImportedId || !selectedImported || previousSelection.current === selectedImportedId) return
    previousSelection.current = selectedImportedId
    selectedRow.current?.focus()
  }, [hasImportedLink, selectedImportedId, selectedImported])
  const visibleRadios = filteredRadios.slice(currentRadioPage * PAGE_SIZE, (currentRadioPage + 1) * PAGE_SIZE)
  const playableRecents = recentlyPlayedStations.flatMap((recent) => {
    if (recent.id.startsWith(PLAYLIST_RADIO_ID_PREFIX)) {
      const entry = radioEntries.find(item => item.id === recent.id && item.channel.streamUrl === recent.streamUrl)
      return entry ? [recent] : []
    }
    // A one-off custom stream exists only in this profile's current session.
    if (recent.provider === 'Custom Radio Stream' && recent.id.startsWith('custom-radio-')) return [recent]
    const source = filterKidSafeResources(mediaLibrary.allResources, store.isKidsMode)
      .find((item) => item.id === recent.id)
    if (!source || !canLinkRadioStation(source, mediaLibrary.isSourceEnabled) ||
        source.playbackUrl !== recent.streamUrl) return []
    return [{
      ...recent, name: source.name, provider: source.provider,
      artworkUrl: source.artworkUrl, accentHue: source.accentHue,
    }]
  }).slice(0, 6)
  const isRadioSelected = Boolean(currentAudio && (currentAudio.mediaType === 'radio' || !currentAudio.mediaType))
  const stationStatus = radioPlaybackConfirmed ? 'Now playing' : isAudioPlaying ? 'Tuning into' : 'Not playing'
  const tuneFormId = useId()
  const customUrlInput = useRef<HTMLInputElement>(null)
  const [customUrlInvalid, setCustomUrlInvalid] = useState(false)
  const selectedStatusId = useId()
  const nowPlayingButton = useRef<HTMLButtonElement>(null)
  const tuneFocusRequest = useRef<{ id: string; url: string; opener: HTMLElement } | null>(null)
  const [customOpen, setCustomOpen] = useState(false)
  const [customName, setCustomName] = useState('')
  const [customUrl, setCustomUrl] = useState('')

  useLayoutEffect(() => {
    const request = tuneFocusRequest.current
    if (customOpen || !request) return
    tuneFocusRequest.current = null
    if (!currentAudio || request.id !== currentAudio.id || request.url !== currentAudio.streamUrl) return
    const active = document.activeElement
    if (active?.isConnected && active !== document.body && active !== request.opener) return
    nowPlayingButton.current?.focus({ preventScroll: true })
  }, [customOpen, currentAudio])

  const handlePlayCustomStation = (e: React.FormEvent) => {
    e.preventDefault()
    const url = customUrl.trim()
    let parsedUrl: URL
    try {
      parsedUrl = new URL(url)
    } catch {
      setCustomUrlInvalid(true)
      customUrlInput.current?.focus()
      return
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      setCustomUrlInvalid(true)
      customUrlInput.current?.focus()
      return
    }
    const name = customName.trim() || parsedUrl.hostname
    const id = `custom-radio-${Date.now()}`
    const opener = document.activeElement
    tuneFocusRequest.current = opener instanceof HTMLElement && e.currentTarget.contains(opener) ? { id, url, opener } : null
    playAudio({
      id,
      name,
      provider: 'Custom Radio Stream',
      streamUrl: url,
      mediaType: 'radio',
      accentHue: 205,
    })
    setCustomName('')
    setCustomUrl('')
    setCustomUrlInvalid(false)
    setCustomOpen(false)
  }

  const radioHeader = (
    <div className="radio-page-start">
      <header className="radio-browse">
        <div>
          {fromOnboarding && <Link className="btn btn-secondary btn-small" to="/setup">{store.setupStep === 'done' ? 'Return to setup review' : 'Return to setup'}</Link>}
          <h2 ref={heroHeading} tabIndex={-1} data-preserve-route-focus>Internet Radio &amp; Broadcasters</h2>
          <p>Find stations or play a direct stream. Availability and supported formats depend on the source.</p>
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-small"
          onClick={() => { setCustomUrlInvalid(false); setCustomOpen((open) => !open) }}
          aria-expanded={customOpen}
          aria-controls={customOpen ? tuneFormId : undefined}
          data-tour="radio-custom"
        >
          <Icon name={customOpen ? 'minus' : 'plus'} size={15} />
          <span>{customOpen ? 'Close Custom Stream' : 'Tune Custom Radio URL'}</span>
        </button>
      </header>

      {hasStationLink && store.restored && !linkedStation && (
        <div className="radio-unavailable-station">
          <p role="status">This station is not available in your current profile.</p>
          <button type="button" className="btn btn-secondary btn-small" onClick={closeStationLink}>Dismiss station link</button>
        </div>
      )}

      {customOpen && (
        <form id={tuneFormId} className="radio-custom-stream" aria-label="Tune a custom station" onSubmit={handlePlayCustomStation}>
          <label><span>Station name <span className="radio-field-optional">(optional)</span></span>
            <input type="text" className="input" placeholder="Station name (optional)" value={customName}
              onChange={(event) => setCustomName(event.target.value)} />
          </label>
          <label>Radio stream URL
            <input ref={customUrlInput} type="url" className="input" placeholder="https://stream.example.org/radio.mp3" value={customUrl}
              aria-invalid={customUrlInvalid || undefined} aria-describedby={customUrlInvalid ? tuneFormId + "-error" : undefined}
              onChange={(event) => { setCustomUrl(event.target.value); setCustomUrlInvalid(false) }} required />
          </label>
          {customUrlInvalid && <p id={tuneFormId + '-error'} role="alert" className="field-error">Enter a valid http:// or https:// radio stream address.</p>}
          <button type="submit" className="btn btn-primary btn-small">
            <Icon name="play" size={14} />
            <span>Play Stream</span>
          </button>
        </form>
      )}

      {isRadioSelected && currentAudio && (
        <section className="radio-listening" aria-label="Selected radio station">
          <div className="radio-station-identity">
            <div id={selectedStatusId} className="radio-playback-status" role="status">
              <span className="radio-state-label">
                <span aria-hidden="true" className="radio-status-mark" data-confirmed={radioPlaybackConfirmed} />
                <span>{stationStatus}<span className="sr-only">: </span></span>
              </span>
              <strong>{currentAudio.name}</strong>
            </div>
          </div>
          <button ref={nowPlayingButton} type="button" className="btn btn-secondary btn-small" aria-haspopup="dialog"
            aria-describedby={selectedStatusId} onClick={(event) => requestAudioNowPlaying(currentAudio.id, event.currentTarget)}>
            Open Now Playing
          </button>
        </section>
      )}

      {(radioEntries.length > 0 || hasImportedLink) && (
        <section className="radio-playlist-sources" aria-label={radioRegionLabel}>
          <h2>{radioRegionLabel}</h2>
          {hasImportedLink && <div className="radio-playlist-selection">
            <span role="status">{selectedImported
              ? `Selected ${selectedImported.channel.name} from ${selectedImported.source.name}. Choose Play to listen.`
              : !store.restored ? 'Checking imported station availability…' : 'This imported station is unavailable in the current profile or source catalogue.'}</span>
            <button type="button" className="btn btn-secondary btn-small" onClick={() => { setRadioFilter(''); setRadioPage(currentRadioPage); clearImportedSelection() }}>Clear station selection</button>
          </div>}
          {radioEntries.length > 0 && <label className="radio-playlist-filter">
            <span>Filter imported stations</span>
            <input type="search" value={selectedImported ? '' : radioFilter} onChange={event => {
              setRadioFilter(event.currentTarget.value); setRadioPage(0); if (hasImportedLink) clearImportedSelection()
            }} placeholder="Station or source name" />
          </label>}
          {radioEntries.length > 0 && filteredRadios.length === 0 && <p role="status">No imported stations match this filter.</p>}
          <ul className="radio-playlist-list">
            {visibleRadios.map(({ id, source, channel,kind,playable,unavailableLabel }) => {
              const address = channel.streamUrl
              const selected = id === selectedImported?.id
              return <li key={id} ref={selected ? selectedRow : undefined} tabIndex={selected ? -1 : undefined} data-selected={selected || undefined}>
                <div className="radio-playlist-station">
                  <strong>{channel.name}</strong>
                  <span className="faint">{source.name}</span>
                  {!playable && <span role="status">{unavailableLabel}</span>}
                </div>
                <button type="button" className="btn btn-secondary btn-small" disabled={!playable}
                  aria-label={`Play ${channel.name} from ${source.name}`}
                  onClick={() => {
                    if (!address || !playable) return
                    if(kind==='xtream')store.playXtreamRadio(source.id,channel)
                    else store.playPlaylistRadio(source.id, channel)
                  }}>
                  <Icon name="play" size={14} /> Play
                </button>
              </li>
            })}
          </ul>
          {radioPageCount > 1 && <nav className="radio-playlist-pagination" aria-label="Imported radio pages">
            <button type="button" className="btn btn-secondary btn-small" aria-label="Previous imported radio page"
              disabled={currentRadioPage === 0} onClick={() => changeRadioPage(currentRadioPage - 1)}>Previous</button>
            <span role="status">Page {currentRadioPage + 1} of {radioPageCount} · {filteredRadios.length} stations</span>
            <button type="button" className="btn btn-secondary btn-small" aria-label="Next imported radio page"
              disabled={currentRadioPage + 1 >= radioPageCount} onClick={() => changeRadioPage(currentRadioPage + 1)}>Next</button>
          </nav>}
        </section>
      )}

      {playableRecents.length > 0 && (
        <section className="radio-recents" aria-label="Recently played radio stations">
          <span className="radio-recents-label">Recently played</span>
          {playableRecents.map((station) => (
            <button key={station.id} type="button" className="chip" onClick={() => {
              if (station.id.startsWith(PLAYLIST_RADIO_ID_PREFIX)) {
                const entry = radioEntries.find(item => item.id === station.id && item.channel.streamUrl === station.streamUrl)
                if (entry?.kind==='xtream')store.playXtreamRadio(entry.source.id,entry.channel)
                else if (entry) store.playPlaylistRadio(entry.source.id, entry.channel)
              } else playAudio(station)
            }} title={`Play ${station.name}`}>
              <Icon name="radio" size={13} />
              <span>{station.name}</span>
            </button>
          ))}
        </section>
      )}
    </div>
  )

  const featured = ['res-rad-radio-browser', 'res-rad-somafm-groovesalad', 'res-rad-bbc-world-service', 'res-rad-kexp', 'res-rad-somafm-dronezone', 'res-rad-fip']

  return <MediaCategoryPage categoryId="radio" customBannerHero={radioHeader} featuredIds={featured}
    linkedDetails={hasStationLink ? { resource: linkedStation ?? null, onClose: closeStationLink } : undefined} />
}
