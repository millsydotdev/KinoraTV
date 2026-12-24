import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { MediaCategoryPage } from '../components/MediaCategoryPage'
import { Icon } from '../components/Icon'
import { useStore } from '../state/store'
import { requestAudioNowPlaying } from '../lib/audioNowPlaying'
import { filterKidSafeResources } from '../lib/kidsMode'
import { canLinkRadioStation, isRadioStationLinkId } from '../lib/radioStationLinks'
import './RadioScreen.css'

export function RadioScreen() {
  const store = useStore()
  const { mediaLibrary } = store
  const [searchParams, setSearchParams] = useSearchParams()
  const fromOnboarding = searchParams.get('onboarding') === 'radio'
  const stationParams = searchParams.getAll('station')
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
  const playableRecents = recentlyPlayedStations.flatMap((recent) => {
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

      {playableRecents.length > 0 && (
        <section className="radio-recents" aria-label="Recently played radio stations">
          <span className="radio-recents-label">Recently played</span>
          {playableRecents.map((station) => (
            <button key={station.id} type="button" className="chip" onClick={() => playAudio(station)} title={`Play ${station.name}`}>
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
