import { subtitleCueBackground, subtitleCueEdges } from '../lib/subtitles'
// PersistentPlayerDock.tsx - Universal picture-in-picture player dock.
// Preserves stream playback across navigation with docked, minimized, and fullscreen modes.
// Strictly adheres to zero em-dash typography standard.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Icon } from './Icon'
import { Art, ChannelMark } from './ui'
import { useUniversalPlayback } from '../state/playbackContext'
import { useStore } from '../state/store'
import { useSubtitleAppearance } from '../state/useSubtitleAppearance'
import {
  nextWidgetCorner,
  snapCornerFromPoint,
  useOptionalUIState,
  type WidgetCorner,
  type WidgetSize,
} from '../state/uiState'
import { channelRef, resolve } from '../data/refs'
import { playbackText } from '../lib/playback'
import {
  clearMediaSessionPositionState,
  registerMediaSessionHandlers,
  updateMediaSessionMetadata,
  updateMediaSessionPlaybackState,
  updateMediaSessionPositionState,
} from '../lib/mediaSession'
import { isResolvedPlaybackRestrictedForKids } from '../lib/resolvedKidsMode'
import { EDUCATION_LESSON_REF, resolveEducationLesson } from '../lib/educationLessons'
import { computeVideoStyle, DEFAULT_PICTURE_SETTINGS } from '../lib/videoGeometry'
import './PersistentPlayerDock.css'

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export function PersistentPlayerDock() {
  const [touchControlsOpen, setTouchControlsOpen] = useState(false)
  const [localCorner, setLocalCorner] = useState<WidgetCorner>('bottom-right')
  const [cornerAnnouncement, setCornerAnnouncement] = useState('')
  const [localSize, setLocalSize] = useState<WidgetSize>('standard')
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number } | null>(null)
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; moved: boolean } | null>(null)
  const suppressClickRef = useRef(false)
  const dockMinimizeRef = useRef<HTMLButtonElement>(null)
  const dockRestoreRef = useRef<HTMLButtonElement>(null)
  const focusAfterModeChange = useRef<'minimized' | 'docked' | null>(null)
  const uiState = useOptionalUIState()

  let navigate: (to: string) => void = () => {}
  let pathname = ''
  try {
    navigate = useNavigate()
  } catch {
    // Graceful fallback when rendered outside a router context
  }

  try {
    pathname = useLocation().pathname
  } catch {
    if (typeof window !== 'undefined' && window.location) {
      pathname = window.location.pathname
    }
  }

  const {
    activeStream,
    playbackState,
    ready,
    isSeekable,
    seek,
    seekDelta,
    pipMode,
    muted,
    audioDelayMs,
    appliedAudioDelayMs,
    videoRef,
    aspectRatio,
    pictureSettings,
    playStream,
    togglePlay,
    toggleMute,
    stopPlayback,
    setPipMode,
    retry,
  } = useUniversalPlayback()

  useLayoutEffect(() => {
    if (focusAfterModeChange.current !== pipMode) return
    focusAfterModeChange.current = null
    // Only the user's activated, now removed control assigns the successor.
    const active = document.activeElement
    if (active && active !== document.body && active.isConnected) return
    const button = pipMode === 'minimized' ? dockRestoreRef.current : dockMinimizeRef.current
    button?.focus({ preventScroll: true })
  }, [pipMode])

  const store = useStore()
  const prefs = store?.prefs
  const {appearance:subtitleAppearance} = useSubtitleAppearance(store?.activeProfile?.id ?? '')
  // This persistent owner remains mounted when Settings replaces Player.
  // Publish the current admitted pair; Player's sample route does not own it.
  useLayoutEffect(() => {
    const root=document.documentElement.style
    const edges=subtitleCueEdges(true,subtitleAppearance.color)
    const values={'--cue-color':subtitleAppearance.color,'--cue-bg':subtitleCueBackground(subtitleAppearance.color,subtitleAppearance.backgroundOpacity),
      '--cue-text-shadow':edges.boxed,'--cue-soft-shadow':edges.shadow,'--cue-outline-shadow':edges.outline}
    for(const [key,value] of Object.entries(values))root.setProperty(key,value)
    return () => {
      for(const [key,value] of Object.entries(values))if(root.getPropertyValue(key)===value)root.removeProperty(key)
    }
  }, [subtitleAppearance.color,subtitleAppearance.backgroundOpacity])
  const corner: WidgetCorner = uiState?.layout.pipCorner ?? localCorner
  const size: WidgetSize = uiState?.layout.pipSize ?? localSize

  const handleCycleCorner = () => {
    const next = uiState ? uiState.cycleWidgetCorner('pip-player') : nextWidgetCorner(corner)
    if (!uiState) setLocalCorner(next)
    setCornerAnnouncement(`Player moved to ${next.replace('-', ' ')}.`)
  }

  const handleToggleSize = () => {
    if (uiState) {
      uiState.toggleWidgetSize('pip-player')
    } else {
      setLocalSize((prev) => (prev === 'compact' ? 'standard' : 'compact'))
    }
  }

  const handleSetCorner = (next: WidgetCorner) => {
    setCornerAnnouncement('')
    if (uiState) uiState.setWidgetCorner('pip-player', next)
    else setLocalCorner(next)
  }

  const isVisibleWidget = Boolean(activeStream) && pipMode !== 'hidden'
  const registerWidget = uiState?.registerWidget
  const unregisterWidget = uiState?.unregisterWidget
  useEffect(() => {
    if (!registerWidget || !unregisterWidget) return
    if (!isVisibleWidget) {
      unregisterWidget('pip-player')
      return
    }
    registerWidget({
      id: 'pip-player',
      kind: 'floating',
      visible: true,
      mode: pipMode === 'fullscreen' ? 'expanded' : pipMode,
      reservesLayout: false,
      width: pipMode === 'minimized' ? 280 : size === 'compact' ? 272 : 360,
      height: pipMode === 'minimized' ? 48 : size === 'compact' ? 153 : 202,
    })
    return () => unregisterWidget('pip-player')
  }, [registerWidget, unregisterWidget, isVisibleWidget, pipMode, size])

  const onWatchRoute = pathname.startsWith('/watch/')
  let hasStreamOnRoute = false
  let watchRouteInvalidOrRestricted = false

  if (onWatchRoute) {
    const rawRef = pathname.slice('/watch/'.length)
    const watchRef = safeDecode(rawRef)
    const resolved = watchRef.startsWith(EDUCATION_LESSON_REF)
      ? resolveEducationLesson(watchRef, store.mediaLibrary.mySources, store.isKidsMode)
      : resolve(
        watchRef,
        Date.now(),
        store.findChannel,
        store.programmeAt,
        store.demoTitles,
        store.findXtreamMovie,
        store.findXtreamSeries,
        store.findXtreamEpisode,
      )

    if (!resolved) {
      watchRouteInvalidOrRestricted = true
    } else {
      const restricted = Boolean(store?.isKidsMode && isResolvedPlaybackRestrictedForKids(resolved))
      if (restricted) {
        watchRouteInvalidOrRestricted = true
      } else if (resolved.kind === 'channel' && resolved.item.streamUrl) {
        hasStreamOnRoute = true
      } else if ('streamUrl' in resolved && resolved.streamUrl) {
        hasStreamOnRoute = true
      }
    }
  }

  const isPlaying = playbackState.status === 'playing'
  const isEnded = playbackState.status === 'ended'
  const isError = playbackState.status === 'error' || playbackState.status === 'unsupported'
  const isLoading = playbackState.status === 'loading' || playbackState.status === 'buffering'
  const transportLabel = isError
    ? playbackState.canRetry ? 'Retry stream' : 'Playback unavailable'
    : isEnded ? 'Replay' : isPlaying ? 'Pause' : 'Play'

  const handleExpand = () => {
    setTouchControlsOpen(false)
    if (activeStream?.ref) {
      navigate(`/watch/${encodeURIComponent(activeStream.ref)}`)
      setPipMode('fullscreen')
    } else if (activeStream?.channel) {
      navigate(`/watch/${encodeURIComponent(channelRef(activeStream.channel.id))}`)
      setPipMode('fullscreen')
    } else {
      setPipMode('fullscreen')
    }
  }

  const channels = activeStream?.isLive ? (store?.channels ?? []) : []
  const liveChannels = channels.filter((c) => Boolean(c.streamUrl))
  const currentChannelIdx = activeStream?.channel
    ? liveChannels.findIndex(
        (c) => c.id === activeStream.channel?.id || c.memberIds?.includes(activeStream.channel?.id ?? ''),
      )
    : -1
  const canStepChannels = Boolean(activeStream?.isLive && activeStream?.channel && liveChannels.length > 1 && currentChannelIdx >= 0)

  const stepDockedChannel = (delta: number) => {
    if (!canStepChannels) return
    const nextIdx = (currentChannelIdx + delta + liveChannels.length) % liveChannels.length
    const nextCh = liveChannels[nextIdx]
    if (!nextCh || !nextCh.streamUrl) return
    const prog = store?.programmeAt?.(nextCh, Date.now())
    playStream({
      ref: channelRef(nextCh.id),
      streamUrl: nextCh.streamUrl,
      title: nextCh.cleanName || nextCh.name,
      subtitle: prog?.title ?? nextCh.group,
      channel: nextCh,
      isLive: true,
      sourceId: nextCh.sourceId ?? undefined,
      streamOptions: nextCh.streamOptions,
    })
  }

  // The video element is persistent, but the full player only owns Media Session on its route.
  const ownsDockSession = !onWatchRoute && Boolean(activeStream) && !store?.mediaLibrary?.currentAudio
  const canSeekDockSession = ownsDockSession && Boolean(activeStream && !activeStream.isLive && isSeekable)
  const dockSessionTitle = activeStream?.isLive ? activeStream.subtitle || activeStream.title : activeStream?.title
  const dockSessionArtist = activeStream?.channel?.name ?? (activeStream?.isLive ? undefined : activeStream?.subtitle)
  const dockSessionAlbum = activeStream?.isLive ? 'Live TV' : 'Cinema'
  const dockSessionControls = useRef({ ready, stepDockedChannel })
  dockSessionControls.current = { ready, stepDockedChannel }

  useEffect(() => {
    if (!ownsDockSession) return
    return () => {
      updateMediaSessionMetadata(null)
      updateMediaSessionPlaybackState('none')
      clearMediaSessionPositionState()
    }
  }, [ownsDockSession])

  useEffect(() => {
    if (ownsDockSession && dockSessionTitle) {
      updateMediaSessionMetadata({ title: dockSessionTitle, artist: dockSessionArtist, album: dockSessionAlbum })
    }
  }, [ownsDockSession, dockSessionTitle, dockSessionArtist, dockSessionAlbum])

  useEffect(() => {
    if (!ownsDockSession) return
    const status = playbackState.status
    updateMediaSessionPlaybackState(status === 'playing' ? 'playing' : status === 'paused' ? 'paused' : 'none')
  }, [ownsDockSession, playbackState.status])

  useEffect(() => {
    if (!ownsDockSession) return
    const element = videoRef.current
    if (!canSeekDockSession || !element) {
      clearMediaSessionPositionState()
      return
    }
    const updatePosition = () => {
      updateMediaSessionPositionState(element.currentTime, element.duration, element.playbackRate)
    }
    const events = ['timeupdate', 'durationchange', 'ratechange']
    events.forEach((event) => element.addEventListener(event, updatePosition))
    updatePosition()
    return () => events.forEach((event) => element.removeEventListener(event, updatePosition))
  }, [ownsDockSession, canSeekDockSession, videoRef])

  useEffect(() => {
    if (!ownsDockSession) return
    let owned = true
    const requestPlayback = (shouldPlay: boolean) => {
      if (owned && dockSessionControls.current.ready && videoRef.current?.paused === shouldPlay) togglePlay()
    }
    const unregister = registerMediaSessionHandlers({
      onPlay: () => requestPlayback(true),
      onPause: () => requestPlayback(false),
      onStop: () => { if (owned) stopPlayback() },
      onSeekForward: canSeekDockSession ? (delta) => { if (owned) seekDelta(delta) } : undefined,
      onSeekBackward: canSeekDockSession ? (delta) => { if (owned) seekDelta(-delta) } : undefined,
      onSeekTo: canSeekDockSession ? (time) => { if (owned) seek(time) } : undefined,
      onPreviousTrack: canStepChannels ? () => { if (owned) dockSessionControls.current.stepDockedChannel(-1) } : undefined,
      onNextTrack: canStepChannels ? () => { if (owned) dockSessionControls.current.stepDockedChannel(1) } : undefined,
    })
    return () => {
      owned = false
      unregister()
    }
  }, [ownsDockSession, canSeekDockSession, canStepChannels, videoRef, togglePlay, stopPlayback, seek, seekDelta])

  if (!activeStream && !hasStreamOnRoute) {
    return null
  }

  return (
    <aside
      className={`pip-dock-container is-${pipMode}${touchControlsOpen ? ' is-controls-open' : ''}${dragOffset ? ' is-dragging' : ''}`}
      data-corner={corner}
      data-size={size}
      data-widget-id="pip-player"
      hidden={watchRouteInvalidOrRestricted}
      style={
        watchRouteInvalidOrRestricted
          ? { display: 'none' }
          : dragOffset
            ? { transform: `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0)` }
            : undefined
      }
      aria-label="Picture-in-picture player"
      onPointerDown={(e) => {
        if (pipMode !== 'docked' && pipMode !== 'minimized') return
        if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return
        dragRef.current = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, moved: false }
        try { e.currentTarget.setPointerCapture(e.pointerId) } catch {}
      }}
      onPointerMove={(e) => {
        const drag = dragRef.current
        if (!drag || drag.pointerId !== e.pointerId) return
        const dx = e.clientX - drag.startX
        const dy = e.clientY - drag.startY
        if (!drag.moved && Math.hypot(dx, dy) < 10) return
        drag.moved = true
        setDragOffset({ x: dx, y: dy })
      }}
      onPointerUp={(e) => {
        const drag = dragRef.current
        if (!drag || drag.pointerId !== e.pointerId) return
        dragRef.current = null
        try { e.currentTarget.releasePointerCapture(e.pointerId) } catch {}
        if (drag.moved) {
          suppressClickRef.current = true
          window.setTimeout(() => { suppressClickRef.current = false }, 80)
          handleSetCorner(snapCornerFromPoint(e.clientX, e.clientY, window.innerWidth, window.innerHeight))
          setDragOffset(null)
        }
      }}
      onPointerCancel={() => {
        dragRef.current = null
        setDragOffset(null)
      }}
      onClick={(e) => {
        if (suppressClickRef.current) return
        if (pipMode !== 'docked') return
        if ((e.target as HTMLElement).closest('button')) return
        setTouchControlsOpen((v) => !v)
      }}
      onDoubleClick={(e) => {
        if (pipMode !== 'docked') return
        if ((e.target as HTMLElement).closest('button')) return
        handleExpand()
      }}
    >
      <video
        ref={videoRef}
        className={`player-video pip-video-element cue-${prefs?.subtitleSize ?? 'medium'} cue-${prefs?.subtitleStyle ?? 'shadow'}`}
        playsInline
        aria-label={activeStream?.title ? `${activeStream.title} video` : 'Player video'}
        style={{
          ...computeVideoStyle(aspectRatio, pictureSettings || DEFAULT_PICTURE_SETTINGS),
        }}
      />

      {/* Persistent status overlay in docked mode so loading/error states never look like a dead black box */}
      <span className="sr-only" role="status" data-testid="dock-corner-status">{cornerAnnouncement}</span>
      {pipMode === 'docked' && (isLoading || isError || isEnded) && (
        <div className="pip-status-overlay" role="status" aria-live="polite">
          {activeStream?.channel && <ChannelMark channel={activeStream.channel} size={32} />}
          <span className={`pip-status-text${isError ? ' is-error' : ''}`}>
            {playbackText(playbackState)}
          </span>
          {isError && playbackState.canRetry && (
            <button
              type="button"
              className="pip-retry-pill"
              onClick={(e) => {
                e.stopPropagation()
                retry()
              }}
            >
              <Icon name="refresh" size={13} />
              <span>Retry</span>
            </button>
          )}
        </div>
      )}

      {pipMode === 'docked' && (
        <div className="pip-dock-overlay">
          <div className="pip-dock-top-bar">
            <div className="pip-title-badge">
              {activeStream?.isLive && <span className="pip-live-dot">LIVE</span>}
              <span className="pip-title-text" title={activeStream?.title}>
                {activeStream?.title || 'Live Stream'}
              </span>
            </div>
            <div className="pip-actions-cluster">
              <button
                type="button"
                className="pip-btn"
                title={size === 'compact' ? 'Use standard player size' : 'Use compact player size'}
                aria-label={size === 'compact' ? 'Use standard player size' : 'Use compact player size'}
                onClick={(e) => {
                  e.stopPropagation()
                  handleToggleSize()
                }}
              >
                <Icon name={size === 'compact' ? 'zoomIn' : 'zoomOut'} size={14} />
              </button>
              <button
                type="button"
                className="pip-btn"
                title="Move player corner"
                aria-label="Move player corner"
                onClick={(e) => {
                  e.stopPropagation()
                  handleCycleCorner()
                }}
              >
                <Icon name="layoutCompact" size={14} />
              </button>
              <button
                type="button"
                className="pip-btn"
                title="Minimize player"
                aria-label="Minimize player"
                ref={dockMinimizeRef}
                onClick={(e) => {
                  e.stopPropagation()
                  if (document.activeElement === e.currentTarget) focusAfterModeChange.current = 'minimized'
                  setTouchControlsOpen(false)
                  setPipMode('minimized')
                }}
              >
                <Icon name="minus" size={14} />
              </button>
              <button
                type="button"
                className="pip-btn"
                title="Expand to full player"
                aria-label="Expand to full player"
                onClick={(e) => {
                  e.stopPropagation()
                  handleExpand()
                }}
              >
                <Icon name="fullscreen" size={14} />
              </button>
              <button
                type="button"
                className="pip-btn"
                title="Close player"
                aria-label="Close player"
                onClick={(e) => {
                  e.stopPropagation()
                  setTouchControlsOpen(false)
                  stopPlayback()
                }}
              >
                <Icon name="x" size={14} />
              </button>
            </div>
          </div>

          {audioDelayMs > 0 && (
            <div role="status" aria-live="polite" data-testid="dock-calibration-status" className="pip-calibration-status">
              {appliedAudioDelayMs === null ? `Delay ${audioDelayMs} ms configured; graph unconfirmed`
                : `Delay ${audioDelayMs} ms configured; graph ${appliedAudioDelayMs} ms`}
            </div>
          )}

          <div className="pip-dock-bottom-bar">
            <div className="pip-dock-transport">
              <button
                type="button"
                className="pip-btn pip-btn-primary"
                title={transportLabel}
                aria-label={transportLabel}
                disabled={isError && !playbackState.canRetry}
                onClick={(e) => {
                  e.stopPropagation()
                  if (isError) {
                    if (playbackState.canRetry) retry()
                  } else togglePlay()
                }}
              >
                <Icon name={isError ? 'refresh' : isPlaying ? 'pause' : 'play'} size={15} />
              </button>
              <button
                type="button"
                className="pip-btn"
                title={muted ? 'Unmute' : 'Mute'}
                aria-label={muted ? 'Unmute' : 'Mute'}
                onClick={(e) => {
                  e.stopPropagation()
                  toggleMute()
                }}
              >
                <Icon name={muted ? 'mute' : 'volume'} size={14} />
              </button>
              {canStepChannels && (
                <>
                  <button
                    type="button"
                    className="pip-btn"
                    title="Previous channel"
                    aria-label="Previous channel"
                    onClick={(e) => {
                      e.stopPropagation()
                      stepDockedChannel(-1)
                    }}
                  >
                    <Icon name="left" size={14} />
                  </button>
                  <button
                    type="button"
                    className="pip-btn"
                    title="Next channel"
                    aria-label="Next channel"
                    onClick={(e) => {
                      e.stopPropagation()
                      stepDockedChannel(1)
                    }}
                  >
                    <Icon name="right" size={14} />
                  </button>
                </>
              )}
            </div>

            {activeStream?.subtitle && !isError && (
              <span className="pip-subtitle-text" title={activeStream.subtitle}>
                {activeStream.subtitle}
              </span>
            )}
          </div>
        </div>
      )}

      {pipMode === 'minimized' && (
        <div className="pip-minimized-content">
          <div className="pip-min-info">
            {activeStream?.channel ? (
              <ChannelMark channel={activeStream.channel} size={24} />
            ) : (activeStream?.art || activeStream?.programmeArt) ? (
              <div style={{ width: 24, height: 24, borderRadius: 4, overflow: 'hidden', flexShrink: 0 }}>
                <Art src={activeStream.art || activeStream.programmeArt || ''} alt={activeStream.title} contentId={activeStream.ref} fallbackIcon="film" />
              </div>
            ) : null}
            {activeStream?.isLive && <span className="pip-live-dot">LIVE</span>}
            <span className="pip-min-title" title={activeStream?.title}>
              {activeStream?.title || 'Media player'}
            </span>
            {(isError || isLoading || isEnded) && <span className="pip-min-status" role="status">
              {playbackText(playbackState)}
            </span>}
          </div>
          <div className="pip-actions-cluster">
            <button
              type="button"
              className="pip-btn"
              title="Move player corner"
              aria-label="Move player corner"
              onClick={handleCycleCorner}
            >
              <Icon name="layoutCompact" size={14} />
            </button>
            <button
              type="button"
              className="pip-btn"
              title={transportLabel}
              aria-label={transportLabel}
              disabled={isError ? !playbackState.canRetry : !ready}
              onClick={isError ? retry : togglePlay}
            >
              <Icon name={isError ? 'refresh' : isPlaying ? 'pause' : 'play'} size={14} />
            </button>
            <button
              type="button"
              className="pip-btn"
              title={muted ? 'Unmute' : 'Mute'}
              aria-label={muted ? 'Unmute' : 'Mute'}
              onClick={toggleMute}
            >
              <Icon name={muted ? 'mute' : 'volume'} size={14} />
            </button>
            <button
              type="button"
              className="pip-btn"
              title="Expand player"
              aria-label="Expand player"
              ref={dockRestoreRef}
              onClick={(event) => {
                if (document.activeElement === event.currentTarget) focusAfterModeChange.current = 'docked'
                setPipMode('docked')
              }}
            >
              <Icon name="fullscreen" size={14} />
            </button>
            <button
              type="button"
              className="pip-btn"
              title="Close player"
              aria-label="Close player"
              onClick={stopPlayback}
            >
              <Icon name="x" size={14} />
            </button>
          </div>
        </div>
      )}
    </aside>
  )
}
