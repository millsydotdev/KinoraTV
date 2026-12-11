import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { MediaCategoryPage } from '../components/MediaCategoryPage'
import { Icon } from '../components/Icon'
import { useStore } from '../state/store'
import { useToast } from '../components/Toast'
import { AudioVisualizer } from '../components/AudioVisualizer'
import { resolveMotion } from '../lib/motion'
import { filterKidSafeResources } from '../lib/kidsMode'
import { canLinkRadioStation, isRadioStationLinkId } from '../lib/radioStationLinks'

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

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
  const toast = useToast()
  const { currentAudio, isAudioPlaying, radioPlaybackConfirmed, radioAnalyser, recentlyPlayedStations, playAudio } = mediaLibrary
  const [systemReducedMotion, setSystemReducedMotion] = useState(() =>
    typeof window !== 'undefined' && Boolean(window.matchMedia?.(REDUCED_MOTION_QUERY).matches),
  )
  useEffect(() => {
    const query = window.matchMedia?.(REDUCED_MOTION_QUERY)
    if (!query) return
    const sync = () => setSystemReducedMotion(query.matches)
    sync()
    query.addEventListener?.('change', sync)
    return () => query.removeEventListener?.('change', sync)
  }, [])
  const { motion, reduceMotion, animatedTransitions } = store.prefs
  const spectrumReduced = resolveMotion(motion, { reduceMotion, animatedTransitions, systemReducedMotion }).reduced
  const showLiveSpectrum = radioPlaybackConfirmed && Boolean(radioAnalyser) && !spectrumReduced
  const spectrumStatus = spectrumReduced ? 'Spectrum hidden by reduced motion' : showLiveSpectrum ? 'Live audio spectrum' : 'Audio spectrum unavailable'
  const isRadioSelected = Boolean(currentAudio && (currentAudio.mediaType === 'radio' || !currentAudio.mediaType))
  const radioStatus = radioPlaybackConfirmed ? 'Now playing' : isAudioPlaying ? 'Tuning into' : 'Not playing'
  const [customOpen, setCustomOpen] = useState(false)
  const [customName, setCustomName] = useState('')
  const [customUrl, setCustomUrl] = useState('')

  const handlePlayCustomStation = (e: React.FormEvent) => {
    e.preventDefault()
    const url = customUrl.trim()
    let parsedUrl: URL
    try {
      parsedUrl = new URL(url)
    } catch {
      toast('Enter a valid http:// or https:// radio stream address.')
      return
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      toast('Enter a valid http:// or https:// radio stream address.')
      return
    }
    const name = customName.trim() || parsedUrl.hostname
    playAudio({
      id: `custom-radio-${Date.now()}`,
      name,
      provider: 'Custom Radio Stream',
      streamUrl: url,
      mediaType: 'radio',
      accentHue: 205,
    })
    setCustomName('')
    setCustomUrl('')
    setCustomOpen(false)
    toast(`Tuning into ${name}`)
  }

  const customHero = (
    <div className="media-hero-banner radio-hero">
      <div className="media-hero-content">
        {fromOnboarding && <Link className="btn btn-secondary btn-small" to="/setup">{store.setupStep === 'done' ? 'Return to setup review' : 'Return to setup'}</Link>}
        <span className="media-hero-kicker">LIVE AUDIO & BROADCAST</span>
        <h2 ref={heroHeading} tabIndex={-1} data-preserve-route-focus className="media-hero-title">Internet Radio & Broadcasters</h2>
        {hasStationLink && store.restored && !linkedStation && (
          <div>
            <p role="status">This station is not available in your current profile.</p>
            <button type="button" className="btn btn-secondary btn-small" onClick={closeStationLink}>Dismiss station link</button>
          </div>
        )}
        <p className="media-hero-subtitle">
          Browse station directories, broadcaster sources and community radio. Stream availability and supported formats depend on each source.
        </p>

        <div className="media-hero-stats">
          <span className="media-stat-item">
            <Icon name="radar" size={14} /> <strong>Station</strong> Directories
          </span>
          <span className="media-stat-separator" aria-hidden="true">·</span>
          <span className="media-stat-item">
            <Icon name="audio" size={14} /> <strong>Public & Independent</strong> Sources
          </span>
          <span className="media-stat-separator" aria-hidden="true">·</span>
          <span className="media-stat-item">
            <Icon name="check" size={14} /> <strong>Source</strong> Availability Varies
          </span>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 14 }}>
          <button
            type="button"
            className="btn btn-secondary btn-small"
            onClick={() => setCustomOpen((o) => !o)}
            data-tour="radio-custom"
          >
            <Icon name="plus" size={15} />
            <span>{customOpen ? 'Close Custom Stream' : 'Tune Custom Radio URL'}</span>
          </button>
        </div>

        {customOpen && (
          <form onSubmit={handlePlayCustomStation} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
            <input
              type="text"
              className="input"
              placeholder="Station name (optional)"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              style={{ width: 200 }}
            />
            <input
              type="url"
              className="input"
              placeholder="https://stream.example.org/radio.mp3"
              value={customUrl}
              onChange={(e) => setCustomUrl(e.target.value)}
              style={{ flex: 1, minWidth: 240 }}
              required
            />
            <button type="submit" className="btn btn-primary btn-small">
              <Icon name="play" size={14} />
              <span>Play Stream</span>
            </button>
          </form>
        )}

        {recentlyPlayedStations.length > 0 && (
          <div style={{ marginTop: 14, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span className="faint" style={{ fontSize: '0.8125rem', fontWeight: 600 }}>Recently played:</span>
            {recentlyPlayedStations.slice(0, 6).map((st) => (
              <button
                key={st.id}
                type="button"
                className="chip"
                onClick={() => playAudio(st)}
                title={`Play ${st.name}`}
              >
                <Icon name="radio" size={13} />
                <span>{st.name}</span>
              </button>
            ))}
          </div>
        )}

        {isRadioSelected && currentAudio && (
          <div
            className="radio-visualizer-stage"
            style={{
              marginTop: '1.25rem',
              padding: '1rem 1.25rem',
              background: 'var(--surface)',
              borderRadius: '12px',
              border: '1px solid var(--line)',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: '0.75rem',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span
                  style={{
                    width: '8px',
                    height: '8px',
                    borderRadius: '50%',
                    backgroundColor: radioPlaybackConfirmed ? 'var(--ok)' : 'var(--text-3)',
                    display: 'inline-block',
                  }}
                />
                <span role="status" style={{ fontSize: '0.875rem', fontWeight: 600, color: 'var(--text)' }}>
                  {radioStatus}: {currentAudio.name}
                </span>
              </div>
              {radioPlaybackConfirmed && <span style={{ fontSize: '0.75rem', opacity: 0.7 }}>{spectrumStatus}</span>}
            </div>
            {showLiveSpectrum && <AudioVisualizer analyserNode={radioAnalyser} isPlaying height={72} showControls defaultMode="bars" />}
          </div>
        )}
      </div>
    </div>
  )

  const featured = ['res-rad-radio-browser', 'res-rad-somafm-groovesalad', 'res-rad-bbc-world-service', 'res-rad-kexp', 'res-rad-somafm-dronezone', 'res-rad-fip']

  return <MediaCategoryPage categoryId="radio" customBannerHero={customHero} featuredIds={featured}
    linkedDetails={hasStationLink ? { resource: linkedStation ?? null, onClose: closeStationLink } : undefined} />
}
