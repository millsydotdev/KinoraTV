import { lazy, Suspense, useEffect, useId, useState, type ComponentType, type ReactNode } from 'react'
import { Icon } from './Icon'
import { Art } from './ui'
import { LyricsViewer } from './LyricsViewer'
import { AudioVisualizer } from './AudioVisualizer'
import type { AudioTrackState } from '../state/mediaLibrary'
import { deriveAudioBadges } from '../lib/qualityBadges'
import { useAudioTrackArtwork } from '../lib/audioTrackArtwork'
import { useOpticalLayerSettings } from './OpticalSearchLayer'
import type { GlassCardOptions } from '../vendor/liquid-glass/glass-card'
import { AudiobookBookmarkPanel, type AudiobookBookmarkControls } from './AudiobookBookmarkPanel'
import './AudioNowPlayingModal.css'

const GlassCard = lazy<ComponentType<GlassCardOptions>>(() => import('../vendor/liquid-glass/glass-card').then(
  (module) => ({ default: module.GlassCard }),
  () => ({ default: (props) => <div className={props.className} data-material-surface="audioExpanded">{props.children}</div> }),
))
const METADATA_CLASS = 'anp-meta material-surface force-dark rounded-anp-card'
const CARD_OPTICS = { cursorLight: false }

function NowPlayingMetadata({ children }: { children: ReactNode }) {
  const optical = useOpticalLayerSettings('audioExpanded')
  const fallback = <div className={METADATA_CLASS} data-material-surface="audioExpanded">{children}</div>
  if (!optical) return fallback
  return (
    <Suspense fallback={fallback}>
      <GlassCard className={METADATA_CLASS} data-material-surface="audioExpanded" material="tinted" live={false} optics={CARD_OPTICS}>
        {children}
      </GlassCard>
    </Suspense>
  )
}

export interface AudioNowPlayingModalProps {
  isOpen: boolean
  onClose: () => void
  track: AudioTrackState
  isPlaying: boolean
  playbackStatus?: 'Connecting' | 'Buffering' | 'Playing' | 'Paused' | 'Unavailable'
  volume: number
  onTogglePlay: () => void
  onVolumeChange: (vol: number) => void
  onPlayNext?: () => void
  hasQueue?: boolean
  eqPreset?: EqualizerPreset
  onSelectEqPreset?: (preset: EqualizerPreset) => void
  analyserNode?: AnalyserNode | null
  sampleRate?: number | null
  currentTime?: number
  duration?: number
  onSeek?: (timeSec: number) => void
  onSkip?: (deltaSec: number) => void
  playbackRate?: number
  onCycleSpeed?: () => void
  onUpdateLyrics?: (lyrics: string) => void
  audiobookBookmarks?: AudiobookBookmarkControls
}

export type EqualizerPreset =
  | 'Flat'
  | 'Bass Boost'
  | 'Treble Boost'
  | 'Vocal'
  | 'Spoken Word'
  | 'Acoustic'
  | 'Club'

export const EQ_PRESETS: EqualizerPreset[] = [
  'Flat',
  'Bass Boost',
  'Treble Boost',
  'Vocal',
  'Spoken Word',
  'Acoustic',
  'Club',
]

export function AudioNowPlayingModal({
  isOpen,
  onClose,
  track,
  isPlaying,
  playbackStatus = isPlaying ? 'Playing' : 'Paused',
  volume,
  onTogglePlay,
  onVolumeChange,
  onPlayNext,
  hasQueue,
  eqPreset: externalEqPreset,
  onSelectEqPreset: onExternalSelectEqPreset,
  analyserNode,
  sampleRate,
  currentTime = 0,
  duration = 0,
  onSeek,
  onSkip,
  playbackRate = 1,
  onCycleSpeed,
  onUpdateLyrics,
  audiobookBookmarks,
}: AudioNowPlayingModalProps) {
  const [internalEqPreset, setInternalEqPreset] = useState<EqualizerPreset>('Flat')
  const [viewMode, setViewMode] = useState<'visualizer' | 'lyrics'>(() => (track.lyrics ? 'lyrics' : 'visualizer'))
  const eqPreset = externalEqPreset ?? internalEqPreset
  const setEqPreset = onExternalSelectEqPreset ?? setInternalEqPreset

  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [isOpen, onClose])

  const viewId = useId()
  const cover = useAudioTrackArtwork(isOpen ? track : null)
  if (!isOpen) return null

  const radio = track.mediaType === 'radio'
  const mediaLabel = radio ? 'Radio station' : track.mediaType === 'music' ? 'Music' : track.mediaType === 'podcast' ? 'Podcast' : track.mediaType === 'audiobook' ? 'Audiobook' : 'Audio'
  const mediaIcon = radio ? 'radio' : track.mediaType === 'podcast' ? 'podcast' : track.mediaType === 'audiobook' ? 'book' : 'music'
  const audioBadges = deriveAudioBadges(track, { sampleRate }).filter((tag) => tag !== 'Live Radio' && tag !== mediaLabel)
  const provider = track.provider.trim().toLowerCase() !== track.name.trim().toLowerCase() ? track.provider : ''

  return (
    <div
      className="audio-now-playing-overlay"
      data-audio-kind={radio ? 'radio' : 'on-demand'}
      style={{ '--track-hue': track.accentHue ?? 220 } as React.CSSProperties}
      role="dialog"
      aria-modal="true"
      aria-label={`Now Playing: ${track.name}`}
    >
      <header className="anp-header">
        <div className="anp-header-inner">
          <div className="anp-heading"><Icon name="music" size={18} /> Now Playing</div>
          <button
            type="button"
            className="anp-close-btn"
            onClick={onClose}
            aria-label="Close now playing overlay"
            title="Minimize player"
          >
            <Icon name="down" size={18} /> <span>Minimize</span>
          </button>
        </div>
      </header>

      <div className="anp-workspace">
        <div className="anp-scroll">
          <div className="anp-body">
            <NowPlayingMetadata>
              <div className={`anp-identity${cover.src ? ' has-art' : ''}`}>
                {cover.src ? (
                  <div className="anp-artwork">
                    <Art key={cover.imageKey} src={cover.src} candidateSrcs={cover.candidateSrcs} alt="" contentId={cover.contentId}
                      className="anp-art-img" fallbackIcon={mediaIcon} />
                  </div>
                ) : (
                  <div className="anp-identity-mark" aria-hidden="true"><Icon name={mediaIcon} size={24} /></div>
                )}
                <div className="anp-identity-copy">
                  <div className="anp-eyebrow">
                    <span className={radio ? 'anp-live-badge' : 'anp-media-badge'}>{mediaLabel}</span>
                    <span className="anp-play-state" role="status" data-playing={playbackStatus === 'Playing' || undefined}>{playbackStatus}</span>
                  </div>
                  <h2 className="anp-title">{track.name}</h2>
                  {provider && <p className="anp-provider">{provider}</p>}
                  {!!audioBadges.length && (
                    <div className="anp-format-tags" aria-label="Audio format">
                      {audioBadges.map((tag) => <span key={tag} className="anp-format-badge">{tag}</span>)}
                    </div>
                  )}
                </div>
              </div>
            </NowPlayingMetadata>

            <section className="anp-listening" aria-label="Listening tools">
              <section className="anp-listening-panel" aria-labelledby={`${viewId}-heading`}>
                <div className="anp-panel-heading">
                  <h3 id={`${viewId}-heading`}>Listening view</h3>
                  <div className="anp-view-mode-toggle" role="tablist" aria-label="Playback visualizer mode">
                    {(['visualizer', 'lyrics'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        role="tab"
                        id={`${viewId}-${mode}`}
                        aria-controls={`${viewId}-panel`}
                        aria-selected={viewMode === mode}
                        tabIndex={viewMode === mode ? 0 : -1}
                        onKeyDown={(event) => {
                          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
                          event.preventDefault()
                          const next = event.key === 'Home' ? 'visualizer' : event.key === 'End' ? 'lyrics' : mode === 'lyrics' ? 'visualizer' : 'lyrics'
                          setViewMode(next)
                          document.getElementById(`${viewId}-${next}`)?.focus()
                        }}
                        className={`anp-mode-btn${viewMode === mode ? ' is-active' : ''}`}
                        onClick={() => setViewMode(mode)}
                      >
                        {mode === 'visualizer' ? 'Visualizer' : 'Lyrics'}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="anp-listening-content" id={`${viewId}-panel`} role="tabpanel" aria-labelledby={`${viewId}-${viewMode}`}>
                  {viewMode === 'lyrics' ? (
                    <div className="anp-lyrics-wrapper">
                      <LyricsViewer currentTime={currentTime} duration={duration} lyricsText={track.lyrics} onSeek={onSeek} onLyricsLoaded={onUpdateLyrics} trackTitle={track.name} trackArtist={track.provider} />
                    </div>
                  ) : analyserNode ? (
                    <>
                      <span className="sr-only" role="status">Audio analysis active</span>
                      <AudioVisualizer analyserNode={analyserNode} isPlaying={playbackStatus === 'Playing'} height={100} showControls={true} />
                    </>
                  ) : (
                    <p className="anp-visualizer-unavailable" role="status">Audio analysis unavailable for this {radio ? 'stream' : 'track'}.</p>
                  )}
                </div>
              </section>

              {audiobookBookmarks && track.mediaType === 'audiobook' && (
                <AudiobookBookmarkPanel key={`${audiobookBookmarks.profileId}:${track.id}`} trackId={track.id} {...audiobookBookmarks} />
              )}

              <section className="anp-sound-panel" aria-labelledby={`${viewId}-sound`}>
                <div className="anp-panel-heading"><h3 id={`${viewId}-sound`}>Equalizer</h3></div>
                <div className="anp-eq-container" role="group" aria-label="Equalizer preset">
                  {EQ_PRESETS.map((p) => (
                    <button key={p} type="button" className={`anp-eq-btn${eqPreset === p ? ' is-active' : ''}`} onClick={() => setEqPreset(p)} aria-pressed={eqPreset === p}>{p}</button>
                  ))}
                </div>
              </section>
            </section>
          </div>
        </div>

        <footer className="anp-transport" aria-label="Audio transport">
          <div className="anp-transport-inner">
            {!radio && Number.isFinite(duration) && duration > 0 && onSeek && (
              <div className="anp-seek-row">
                <span className="anp-time tnum">{`${Math.floor(currentTime / 60)}:${String(Math.floor(currentTime % 60)).padStart(2, '0')}`}</span>
                <input type="range" min={0} max={duration} step={1} value={Math.min(currentTime, duration)}
                  onChange={(e) => onSeek(parseFloat(e.target.value))} aria-label="Seek audio position" className="anp-seek-slider" />
                <span className="anp-time tnum">{`${Math.floor(duration / 60)}:${String(Math.floor(duration % 60)).padStart(2, '0')}`}</span>
              </div>
            )}
            <div className="anp-transport-row">
              <div className="anp-controls" role="group" aria-label="Playback controls">
                {!radio && onSkip && <button type="button" className="anp-eq-btn" onClick={() => onSkip(-15)} aria-label="Rewind 15 seconds">-15s</button>}
                <button type="button" className="anp-btn-play" onClick={onTogglePlay} aria-label={isPlaying ? 'Pause' : 'Play'} title={isPlaying ? 'Pause' : 'Play'}>
                  <Icon name={isPlaying ? 'pause' : 'play'} size={24} />
                  {radio && <span>{isPlaying ? 'Pause' : 'Play'}</span>}
                </button>
                {!radio && onSkip && <button type="button" className="anp-eq-btn" onClick={() => onSkip(30)} aria-label="Skip forward 30 seconds">+30s</button>}
                {!radio && onCycleSpeed && (
                  <button type="button" className="anp-eq-btn" onClick={onCycleSpeed} aria-label={`Playback speed ${playbackRate}x`}>{playbackRate}x</button>
                )}
                {hasQueue && onPlayNext && (
                  <button type="button" className="anp-btn-skip" onClick={onPlayNext} aria-label="Skip to next track" title="Next track"><Icon name="skip" size={20} /></button>
                )}
              </div>
              <div className="anp-volume-wrap">
                <Icon name={volume === 0 ? 'mute' : 'volume'} size={18} />
                <input type="range" min={0} max={1} step={0.01} value={volume} onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
                  className="anp-volume-slider" aria-label="Master volume" />
                <span className="anp-volume-value">{Math.round(volume * 100)}%</span>
              </div>
            </div>
          </div>
        </footer>
      </div>
    </div>
  )
}
