import { useBackdropDismiss } from '../lib/useBackdropDismiss'
import { catalogueTrackPublisherLabel } from '../data/cataloguePublisher'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FocusEvent, type ReactNode, type RefObject } from 'react'
import { Icon } from './Icon'
import { Art } from './ui'
import { LyricsViewer } from './LyricsViewer'
import { AudioVisualizer } from './AudioVisualizer'
import type { AudioTrackState } from '../state/mediaLibrary'
import { deriveAudioBadges } from '../lib/qualityBadges'
import { useAudioTrackArtwork } from '../lib/audioTrackArtwork'
import { AudiobookBookmarkPanel, type AudiobookBookmarkControls } from './AudiobookBookmarkPanel'
import './AudioNowPlayingModal.css'

const getReducedMotion = () => typeof document !== 'undefined' && document.documentElement.dataset.motion === 'reduce'
const reduceMotionServerSnapshot = () => false
function observeReducedMotion(onChange: () => void) {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] })
  return () => observer.disconnect()
}

const METADATA_CLASS = 'anp-meta material-surface force-dark rounded-anp-card'
function NowPlayingMetadata({ children }: { children: ReactNode }) {
  return <div className={METADATA_CLASS} data-material-surface="audioExpanded">{children}</div>
}

export interface AudioNowPlayingModalProps {
  isOpen: boolean
  onClose: () => void
  track: AudioTrackState
  isPlaying: boolean
  seekFeedback?: { notice: string; action?: { label: string; run: () => void } }
  playbackStatus?: 'Connecting' | 'Buffering' | 'Resolving' | 'Playing' | 'Paused' | 'Ended' | 'Unavailable'
  playbackError?: string | null
  onRetryPlayback?: () => void
  onDismissError?: () => void
  volume: number
  onTogglePlay: () => void
  onVolumeChange: (vol: number) => void
  onPlayNext?: () => void
  hasQueue?: boolean
  eqPreset?: EqualizerPreset
  onSelectEqPreset?: (preset: EqualizerPreset) => void
  analyserNode?: AnalyserNode | null
  focusDesktopClose?: boolean
  mixerSampleRate?: number | null
  currentTime?: number
  seekPreviewTime?: number
  duration?: number
  onSeek?: (timeSec: number) => void
  onSkip?: (deltaSec: number) => void
  playbackRate?: number
  onCycleSpeed?: () => void
  onUpdateLyrics?: (lyrics: string) => void
  audiobookBookmarks?: AudiobookBookmarkControls
  phone?: boolean
  phonePane?: 'queue' | 'timer' | null
  phonePaneContent?: ReactNode
  spokenQueue?: ReactNode
  onToggleSpokenQueue?: (open: boolean) => void
  queueCount?: number
  phoneTimerRemaining?: number | null
  phoneSeekable?: boolean
  canSetPhoneTimer?: boolean
  onOpenPhonePane?: (pane: 'queue' | 'timer', opener: HTMLButtonElement) => void
  phoneReturnActionRef?: RefObject<HTMLButtonElement | null>
  onPhoneStop?: () => void
  onToggleShuffle?: () => void
  shuffle?: boolean
  onCycleRepeatMode?: () => void
  repeatMode?: 'off' | 'one' | 'all'
  onPrevious?: () => void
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
  seekFeedback,
  playbackStatus = isPlaying ? 'Playing' : 'Paused',
  playbackError,
  onRetryPlayback,
  onDismissError,
  volume,
  onTogglePlay,
  onVolumeChange,
  onPlayNext,
  hasQueue,
  eqPreset: externalEqPreset,
  onSelectEqPreset: onExternalSelectEqPreset,
  analyserNode,
  focusDesktopClose,
  mixerSampleRate,
  currentTime = 0,
  seekPreviewTime,
  duration = 0,
  onSeek,
  onSkip,
  playbackRate = 1,
  onCycleSpeed,
  onUpdateLyrics,
  audiobookBookmarks,
  phone = false,
  phonePane,
  phonePaneContent,
  spokenQueue,
  onToggleSpokenQueue,
  queueCount,
  phoneTimerRemaining,
  phoneSeekable,
  canSetPhoneTimer,
  onOpenPhonePane,
  phoneReturnActionRef,
  onPhoneStop,
  onToggleShuffle,
  shuffle,
  onCycleRepeatMode,
  repeatMode,
  onPrevious,
}: AudioNowPlayingModalProps) {
  const { handlers: backdrop, reset: resetBackdrop } = useBackdropDismiss<HTMLDialogElement>({
    onDismiss: onClose, enabled: isOpen && phone, nativeDialog: true,
    owner: JSON.stringify([track.id, track.streamUrl, phonePane ?? null]),
  })
  const [internalEqPreset, setInternalEqPreset] = useState<EqualizerPreset>('Flat')
  const supportsLyrics = track.mediaType === 'music'
  const [selectedViewMode, setViewMode] = useState<'visualizer' | 'lyrics'>(() => (
    supportsLyrics && track.lyrics ? 'lyrics' : 'visualizer'
  ))
  const viewMode = supportsLyrics ? selectedViewMode : 'visualizer'
  const listeningHeadingRef = useRef<HTMLHeadingElement>(null)
  const musicControlFocusRef = useRef<HTMLElement | null>(null)
  // An asynchronous lyrics import belongs only to the Music listener who opened it.
  const lyricsOwner = useMemo(() => isOpen && supportsLyrics ? {} : null, [isOpen, supportsLyrics, track.id, track.streamUrl])
  const activeLyricsOwnerRef = useRef(lyricsOwner)
  useLayoutEffect(() => {
    activeLyricsOwnerRef.current = lyricsOwner
    if (!supportsLyrics) {
      const lostControl = musicControlFocusRef.current
      musicControlFocusRef.current = null
      const focused = document.activeElement
      if (lostControl && !lostControl.isConnected && (!focused?.isConnected || focused === document.body)) {
        listeningHeadingRef.current?.focus({ preventScroll: true })
      }
    }
    return () => { activeLyricsOwnerRef.current = null }
  }, [lyricsOwner, supportsLyrics])
  const rememberMusicControlFocus = (event: FocusEvent<HTMLElement>) => {
    if (event.target instanceof HTMLElement) musicControlFocusRef.current = event.target
  }
  const clearMusicControlFocus = (event: FocusEvent<HTMLElement>) => {
    if (event.relatedTarget instanceof HTMLElement && !event.currentTarget.contains(event.relatedTarget)) {
      musicControlFocusRef.current = null
    }
  }
  const eqPreset = externalEqPreset ?? internalEqPreset
  const setEqPreset = onExternalSelectEqPreset ?? setInternalEqPreset

  const dialogRef = useRef<HTMLDialogElement>(null)
  const phoneCloseRef = useRef<HTMLButtonElement>(null)
  const desktopCloseRef = useRef<HTMLButtonElement>(null)
  const focusedSeekActionRef = useRef<HTMLButtonElement | null>(null)
  useLayoutEffect(() => {
    const previous = focusedSeekActionRef.current
    if (!previous || previous.isConnected) return
    focusedSeekActionRef.current = null
    // A decoder may acknowledge after timeout. Restore only focus actually
    // lost by removing this action; do not move someone already browsing.
    if (!isOpen || (document.activeElement?.isConnected && document.activeElement !== document.body)) return
    const close = phone ? phoneCloseRef.current : desktopCloseRef.current
    const sheet = close?.closest('.audio-phone-sheet, .audio-now-playing-overlay')
    const target = sheet?.querySelector<HTMLElement>('[aria-label="Seek audio position"]') ?? close
    target?.focus({ preventScroll: true })
  }, [isOpen, phone, phonePane, seekFeedback?.action?.label])
  const reducedMotion = useSyncExternalStore(observeReducedMotion, getReducedMotion, reduceMotionServerSnapshot)
  useLayoutEffect(() => {
    if (isOpen && !phone && focusDesktopClose) desktopCloseRef.current?.focus({ preventScroll: true })
  }, [isOpen, phone, focusDesktopClose])
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!isOpen || !phone || !dialog || typeof dialog.showModal !== 'function') return
    dialog.showModal()
    phoneCloseRef.current?.focus({ preventScroll: true })
    return () => { if (dialog.open) dialog.close() }
  }, [isOpen, phone])
  useLayoutEffect(() => {
    if (!isOpen || !phone) return
    if (phonePane) phoneCloseRef.current?.focus({ preventScroll: true })
    else if (phoneReturnActionRef?.current) {
      const action = phoneReturnActionRef.current.dataset.audioReturnAction
      phoneReturnActionRef.current = null
      if (action === 'queue' || action === 'timer') {
        dialogRef.current?.querySelector<HTMLButtonElement>(`[data-audio-return-action="${action}"]`)?.focus({ preventScroll: true })
      }
    }
  }, [isOpen, phone, phonePane, phoneReturnActionRef])
  useEffect(() => {
    if (!isOpen || !phone) return
    const back = (event: KeyboardEvent) => {
      // Guard the app's window Back mapping before it can leave the underlying route.
      if (!['Escape', 'BrowserBack', 'GoBack'].includes(event.key) || !dialogRef.current?.open) return
      event.preventDefault()
      event.stopImmediatePropagation()
      closeRef.current()
    }
    window.addEventListener('keydown', back, true)
    return () => window.removeEventListener('keydown', back, true)
  }, [isOpen, phone])
  useEffect(() => {
    if (!isOpen || phone) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [isOpen, onClose, phone])

  const viewId = useId()
  const cover = useAudioTrackArtwork(isOpen ? track : null)
  if (!isOpen) return null

  const radio = track.mediaType === 'radio'
  const spoken = track.mediaType === 'podcast' || track.mediaType === 'audiobook'
  const collectionTitle = track.collectionTitle?.trim()
  const publisherLabel = catalogueTrackPublisherLabel(track)
  const subtitle = spoken ? collectionTitle || publisherLabel : publisherLabel
  const mediaLabel = radio ? 'Radio station' : track.mediaType === 'music' ? 'Music' : track.mediaType === 'podcast' ? 'Podcast' : track.mediaType === 'audiobook' ? 'Audiobook' : 'Audio'
  const mediaIcon = radio ? 'radio' : track.mediaType === 'podcast' ? 'podcast' : track.mediaType === 'audiobook' ? 'book' : 'music'
  const audioBadges = deriveAudioBadges(track, { mixerSampleRate }).filter((tag) => tag !== 'Live Radio' && tag !== mediaLabel)
  const audioEvidence = [...audioBadges, 'Source format not reported', 'Hardware output not verified']
  const provider = subtitle.trim().toLowerCase() !== track.name.trim().toLowerCase() ? subtitle : ''
  const creditedPublisher = spoken && collectionTitle && publisherLabel && !['rss feed', collectionTitle.toLowerCase()].includes(publisherLabel.trim().toLowerCase())
    ? (track.mediaType === 'podcast' && track.podcastCreditSource === 'catalogue' ? 'Source: ' + publisherLabel : publisherLabel) : ''
  const bookmarks = audiobookBookmarks && track.mediaType === 'audiobook' ? (
    <AudiobookBookmarkPanel key={`${audiobookBookmarks.profileId}:${track.id}`} trackId={track.id} {...audiobookBookmarks} />
  ) : null

  const identity = (
            <NowPlayingMetadata>
              <div className={`anp-identity${cover.src ? ' has-art' : ''}`}>
                {cover.src ? (
                  <div className="anp-artwork">
                    <Art key={cover.imageKey} src={cover.src} candidateSrcs={cover.candidateSrcs} alt="" contentId={cover.contentId}
                      className="anp-art-img" fallbackIcon={mediaIcon} fitMode={track.mediaType === 'audiobook' ? 'contain' : undefined} />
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
                  {creditedPublisher && <p className="anp-publisher">{creditedPublisher}</p>}
                  <div className="anp-format-tags" role="group" aria-label="Audio format evidence">
                    {audioEvidence.map((tag) => <span key={tag} className="anp-format-badge">{tag}</span>)}
                  </div>
                </div>
              </div>
            </NowPlayingMetadata>
  )
  const listening = (
            <section className="anp-listening" aria-label="Listening tools">
              <section className="anp-listening-panel" aria-labelledby={`${viewId}-heading`}>
                <div className="anp-panel-heading">
                  <h3 ref={listeningHeadingRef} tabIndex={-1} id={`${viewId}-heading`}>Listening view</h3>
                  {supportsLyrics && <div className="anp-view-mode-toggle" role="tablist" aria-label="Playback visualizer mode"
                    onFocusCapture={rememberMusicControlFocus} onBlurCapture={clearMusicControlFocus}>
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
                  </div>}
                </div>
                <div className="anp-listening-content" id={`${viewId}-panel`}
                  role={supportsLyrics ? 'tabpanel' : undefined}
                  aria-labelledby={supportsLyrics ? `${viewId}-${viewMode}` : undefined}>
                  {viewMode === 'lyrics' ? (
                    <div className="anp-lyrics-wrapper" onFocusCapture={rememberMusicControlFocus} onBlurCapture={clearMusicControlFocus}>
                      <LyricsViewer key={JSON.stringify([track.id, track.streamUrl])}
                        currentTime={currentTime} duration={duration} lyricsText={track.lyrics} onSeek={onSeek}
                        onLyricsLoaded={onUpdateLyrics ? (lyrics) => {
                          if (lyricsOwner && activeLyricsOwnerRef.current === lyricsOwner) onUpdateLyrics(lyrics)
                        } : undefined}
                        trackTitle={track.name} trackArtist={publisherLabel} />
                    </div>
                  ) : radio && reducedMotion ? (
                    <p className="anp-visualizer-unavailable" role="status">Spectrum hidden by reduced motion.</p>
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



              <section className="anp-sound-panel" aria-labelledby={`${viewId}-sound`}>
                <div className="anp-panel-heading"><h3 id={`${viewId}-sound`}>Equalizer</h3></div>
                <div className="anp-eq-container" role="group" aria-label="Equalizer preset">
                  {EQ_PRESETS.map((p) => (
                    <button key={p} type="button" className={`anp-eq-btn${eqPreset === p ? ' is-active' : ''}`} onClick={() => setEqPreset(p)} aria-pressed={eqPreset === p}>{p}</button>
                  ))}
                </div>
              </section>
            </section>
  )
  const volumeControls = (
              <div className="anp-volume-wrap">
                <Icon name={volume === 0 ? 'mute' : 'volume'} size={18} />
                <input type="range" min={0} max={1} step={0.01} value={volume} onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
                  className="anp-volume-slider" aria-label="Master volume" />
                <span className="anp-volume-value">{Math.round(volume * 100)}%</span>
              </div>
  )
  const errorFeedbackNode = playbackError ? (
    <div className="anp-error-feedback">
      <span role="alert">{playbackError}</span>
      <div className="anp-error-actions">
        {onRetryPlayback && (
          <button type="button" className="anp-seek-feedback-action" onClick={onRetryPlayback}>
            Retry
          </button>
        )}
        {onDismissError && (
          <button type="button" className="anp-seek-feedback-action" onClick={onDismissError} aria-label="Dismiss audio playback error">
            Dismiss
          </button>
        )}
      </div>
    </div>
  ) : null
  const seekFeedbackNode = seekFeedback ? (
    <div className="anp-seek-feedback">
      <span role="status">{seekFeedback.notice}</span>
      {seekFeedback.action && (
        <button type="button" className="anp-seek-feedback-action"
          onFocus={(event) => { focusedSeekActionRef.current = event.currentTarget }}
          onBlur={(event) => {
            if (event.relatedTarget && event.relatedTarget !== document.body) focusedSeekActionRef.current = null
          }}
          onClick={(event) => {
          // A retry can immediately remove this button. Preserve the user's
          // keyboard/remote focus in this exact sheet, not behind the overlay.
          const sheet = event.currentTarget.closest('.audio-phone-sheet, .audio-now-playing-overlay')
          const close = phone ? phoneCloseRef.current : desktopCloseRef.current
          // Reload removes the slider until the new decoder is ready. Use a
          // stable close control rather than focusing an element about to vanish.
          const returnTarget = seekFeedback.action?.label === 'Reload audio' ? close :
            sheet?.querySelector<HTMLElement>('[aria-label="Seek audio position"]') ?? close
          focusedSeekActionRef.current = null
          returnTarget?.focus({ preventScroll: true })
          seekFeedback.action?.run()
        }}>{seekFeedback.action.label}</button>
      )}
    </div>
  ) : null
  if (phone) {
    const paneTitle = phonePane === 'queue' ? 'Up Next' : phonePane === 'timer' ? 'Sleep timer' : 'Now Playing'
    const statusLabel = radio && playbackStatus === 'Playing' ? 'Live radio' : playbackStatus
    return (
      <dialog ref={dialogRef} className="audio-phone-sheet material-surface"
        data-material-surface="audioExpanded" data-spoken-kind={spoken ? track.mediaType : undefined} aria-labelledby={`${viewId}-phone-title`}
        onCancel={(event) => { resetBackdrop(); event.preventDefault(); onClose() }}
        {...backdrop}>
        <div className="audio-phone-sheet-inner">
          <header className="audio-phone-sheet-header">
            <h2 id={`${viewId}-phone-title`}>{paneTitle}</h2>
            <button type="button" ref={phoneCloseRef} aria-label={phonePane ? `Close ${paneTitle}` : 'Minimize Now Playing'}
              className="audio-phone-sheet-close" onClick={onClose}>
              <Icon name={phonePane ? 'back' : 'down'} size={22} />
            </button>
          </header>
          <div className="audio-phone-sheet-scroll" key={phonePane ?? 'player'}>
            {phonePane ? <>{seekFeedbackNode}{phonePaneContent}</> : <>
              <section className="audio-phone-track" aria-label="Track details">
                <div className="audio-phone-cover">
                  {cover.src ? <Art key={cover.imageKey} src={cover.src} candidateSrcs={cover.candidateSrcs} alt=""
                    contentId={cover.contentId} className="anp-art-img" fallbackIcon={mediaIcon} fitMode={track.mediaType === 'audiobook' ? 'contain' : undefined} />
                    : <Icon name={mediaIcon} size={42} />}
                </div>
                <h3>{track.name}</h3>
                {provider && <p className="audio-phone-provider">{provider}</p>}
                {creditedPublisher && <p className="audio-phone-publisher">{creditedPublisher}</p>}
                <p className="audio-phone-play-state" role="status" data-playing={playbackStatus === 'Playing' || undefined}>{statusLabel}</p>
              </section>
              {phoneSeekable && Number.isFinite(duration) && duration > 0 && onSeek && (
                <div className="anp-seek-row audio-phone-seek">
                  <span className="anp-time tnum">{`${Math.floor(currentTime / 60)}:${String(Math.floor(currentTime % 60)).padStart(2, '0')}`}</span>
                  <input type="range" min={0} max={duration} step={1} value={Math.min(seekPreviewTime ?? currentTime, duration)}
                    aria-valuetext={seekPreviewTime === undefined ? undefined : `Requested ${seekPreviewTime} seconds, awaiting confirmation`}
                    onChange={(e) => onSeek(parseFloat(e.target.value))} aria-label="Seek audio position" className="anp-seek-slider" />
                  <span className="anp-time tnum">{`${Math.floor(duration / 60)}:${String(Math.floor(duration % 60)).padStart(2, '0')}`}</span>
                </div>
              )}
              {errorFeedbackNode}
              {seekFeedbackNode}
              <div className="audio-phone-transport" role="group" aria-label="Playback controls">
                {phoneSeekable && onSkip && <button type="button" className="audio-phone-minor-btn" onClick={() => onSkip(-15)} aria-label="Rewind 15 seconds">−15s</button>}
                <button type="button" className="audio-phone-main-btn" onClick={onTogglePlay} aria-label={isPlaying ? 'Pause audio' : 'Play audio'}>
                  <Icon name={isPlaying ? 'pause' : 'play'} size={28} />
                </button>
                {phoneSeekable && onSkip && <button type="button" className="audio-phone-minor-btn" onClick={() => onSkip(30)} aria-label="Skip forward 30 seconds">+30s</button>}
                {radio && hasQueue && onPlayNext && <button type="button" className="audio-phone-minor-btn" onClick={onPlayNext} aria-label="Skip to next track"><Icon name="skip" size={23} /></button>}
              </div>
              <div className="audio-phone-actions">
                <button type="button" data-audio-return-action="queue" onClick={(event) => onOpenPhonePane?.('queue', event.currentTarget)}>
                  <Icon name="queue" size={20} /><span>Up Next</span><Icon name="right" size={18} />
                </button>
                {canSetPhoneTimer && <button type="button" data-audio-return-action="timer" onClick={(event) => onOpenPhonePane?.('timer', event.currentTarget)}>
                  <Icon name="moon" size={20} /><span>Sleep timer{phoneTimerRemaining != null && <small> · {Math.ceil(phoneTimerRemaining / 60)} min</small>}</span><Icon name="right" size={18} />
                </button>}
                <button type="button" className="audio-phone-stop" onClick={onPhoneStop}>
                  <span className="audio-stop-mark" aria-hidden="true" /><span>Stop playback</span>
                </button>
              </div>
              {bookmarks && <div className="audio-phone-bookmarks">{bookmarks}</div>}
              <details className="audio-phone-tools">
                <summary>Listening tools</summary>
                <div className="audio-phone-extra-transport">
                  {onPrevious && <button type="button" className="audio-phone-minor-btn" onClick={onPrevious}>Previous track or restart</button>}
                  {!radio && hasQueue && onPlayNext && <button type="button" className="audio-phone-minor-btn" onClick={onPlayNext}>Next track</button>}
                  {onToggleShuffle && <button type="button" className="audio-phone-minor-btn" onClick={onToggleShuffle} aria-pressed={shuffle}>Shuffle</button>}
                  {onCycleRepeatMode && <button type="button" className="audio-phone-minor-btn" onClick={onCycleRepeatMode}>Repeat: {repeatMode}</button>}
                  {!radio && onCycleSpeed && <button type="button" className="audio-phone-minor-btn" onClick={onCycleSpeed}>Playback speed: {playbackRate}×</button>}
                  <p className="audio-phone-format" role="group" aria-label="Audio format evidence">
                    {audioEvidence.join(' · ')}
                  </p>
                </div>
                {volumeControls}
                {listening}
              </details>
            </>}
          </div>
        </div>
      </dialog>
    )
  }

  const TransportRegion = spoken ? 'div' : 'footer'
  const transport = (
    <TransportRegion className="anp-transport" role={spoken ? 'group' : undefined} aria-label="Audio transport">
      <div className="anp-transport-inner">
        {!radio && Number.isFinite(duration) && duration > 0 && onSeek && (
          <div className="anp-seek-row">
            <span className="anp-time tnum">{`${Math.floor(currentTime / 60)}:${String(Math.floor(currentTime % 60)).padStart(2, '0')}`}</span>
            <input type="range" min={0} max={duration} step={1} value={Math.min(seekPreviewTime ?? currentTime, duration)}
              aria-valuetext={seekPreviewTime === undefined ? undefined : `Requested ${seekPreviewTime} seconds, awaiting confirmation`}
              onChange={(e) => onSeek(parseFloat(e.target.value))} aria-label="Seek audio position" className="anp-seek-slider" />
            <span className="anp-time tnum">{`${Math.floor(duration / 60)}:${String(Math.floor(duration % 60)).padStart(2, '0')}`}</span>
          </div>
        )}
        {errorFeedbackNode}
        {seekFeedbackNode}
        <div className="anp-transport-row">
          <div className="anp-controls" role="group" aria-label="Playback controls">
            {onToggleShuffle && (
              <button
                type="button"
                className={`anp-eq-btn${shuffle ? ' is-active' : ''}`}
                onClick={onToggleShuffle}
                aria-label={shuffle ? 'Disable shuffle' : 'Enable shuffle'}
                aria-pressed={shuffle}
                title={shuffle ? 'Shuffle On' : 'Shuffle Off'}
              >
                <Icon name="swap" size={16} />
              </button>
            )}
            {onPrevious && (
              <button
                type="button"
                className="anp-btn-skip"
                onClick={onPrevious}
                aria-label="Previous track or restart"
                title="Previous track"
              >
                <Icon name="left" size={18} />
              </button>
            )}
            {!radio && Number.isFinite(duration) && duration > 0 && onSeek && onSkip && <button type="button" className="anp-eq-btn" onClick={() => onSkip(-15)} aria-label="Rewind 15 seconds">-15s</button>}
            <button type="button" className="anp-btn-play" onClick={onTogglePlay} aria-label={isPlaying ? 'Pause' : 'Play'} title={isPlaying ? 'Pause' : 'Play'}>
              <Icon name={isPlaying ? 'pause' : 'play'} size={24} />
              {radio && <span>{isPlaying ? 'Pause' : 'Play'}</span>}
            </button>
            {!radio && Number.isFinite(duration) && duration > 0 && onSeek && onSkip && <button type="button" className="anp-eq-btn" onClick={() => onSkip(30)} aria-label="Skip forward 30 seconds">+30s</button>}
            {!radio && onCycleSpeed && (
              <button type="button" className="anp-eq-btn" onClick={onCycleSpeed} aria-label={`Playback speed ${playbackRate}x`}>{playbackRate}x</button>
            )}
            {hasQueue && onPlayNext && (
              <button type="button" className="anp-btn-skip" onClick={onPlayNext} aria-label="Skip to next track" title="Next track"><Icon name="skip" size={20} /></button>
            )}
            {onCycleRepeatMode && (
              <button
                type="button"
                className={`anp-eq-btn${repeatMode && repeatMode !== 'off' ? ' is-active' : ''}`}
                onClick={onCycleRepeatMode}
                aria-label={`Repeat mode: ${repeatMode ?? 'off'}`}
                aria-pressed={Boolean(repeatMode && repeatMode !== 'off')}
                title={repeatMode === 'one' ? 'Repeat One' : repeatMode === 'all' ? 'Repeat All' : 'Repeat Off'}
              >
                <Icon name="refresh" size={16} />
                {repeatMode === 'one' && <span className="anp-repeat-one">1</span>}
              </button>
            )}
          </div>
          {volumeControls}
        </div>
      </div>
    </TransportRegion>
  )

  return (
    <div
      className="audio-now-playing-overlay"
      data-audio-kind={radio ? 'radio' : 'on-demand'}
      data-spoken-kind={spoken ? track.mediaType : undefined}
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
            ref={desktopCloseRef}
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
            {identity}

            {spoken ? <>
              {transport}
              {bookmarks}
              {spokenQueue && (
                <details className="anp-spoken-queue" onToggle={(event) => onToggleSpokenQueue?.(event.currentTarget.open)}>
                  <summary>{queueCount ? `Up Next (${queueCount})` : 'Up Next'}</summary>
                  {spokenQueue}
                </details>
              )}
              <details className="anp-spoken-tools">
                <summary>Listening tools</summary>
                {listening}
              </details>
            </> : listening}
          </div>
        </div>

        {!spoken && transport}
      </div>
    </div>
  )
}
