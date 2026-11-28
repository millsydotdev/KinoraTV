// PersistentPlayerDock.tsx - Universal picture-in-picture player dock.
// Preserves stream playback across navigation with docked, minimized, and fullscreen modes.
// Strictly adheres to zero em-dash typography standard.

import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Icon } from './Icon'
import { Art, ChannelMark } from './ui'
import { useUniversalPlayback } from '../state/playbackContext'
import { useStore } from '../state/store'
import { channelRef, resolve } from '../data/refs'
import { playbackText } from '../lib/playback'
import { isChannelKidSafe, isTitleKidSafe } from '../lib/kidsMode'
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
    pipMode,
    muted,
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

  const store = useStore()
  const prefs = store?.prefs

  const onWatchRoute = pathname.startsWith('/watch/')
  let hasStreamOnRoute = false
  let watchRouteInvalidOrRestricted = false

  if (onWatchRoute) {
    const rawRef = pathname.slice('/watch/'.length)
    const watchRef = safeDecode(rawRef)
    const resolved = store
      ? resolve(
          watchRef,
          Date.now(),
          store.findChannel,
          store.programmeAt,
          store.demoTitles,
          store.findXtreamMovie,
          store.findXtreamSeries,
          store.findXtreamEpisode,
        )
      : null

    if (!resolved) {
      watchRouteInvalidOrRestricted = true
    } else {
      const restricted = Boolean(
        store?.isKidsMode &&
          (resolved.kind === 'channel'
            ? !isChannelKidSafe(resolved.item)
            : resolved.kind === 'movie' && 'certificate' in resolved.item
              ? !isTitleKidSafe(resolved.item)
              : resolved.kind === 'episode' &&
                  'series' in resolved &&
                  resolved.series &&
                  'certificate' in resolved.series
                ? !isTitleKidSafe(resolved.series)
                : false),
      )
      if (restricted) {
        watchRouteInvalidOrRestricted = true
      } else if (resolved.kind === 'channel' && resolved.item.streamUrl) {
        hasStreamOnRoute = true
      } else if ('streamUrl' in resolved && resolved.streamUrl) {
        hasStreamOnRoute = true
      }
    }
  }

  // Never cover invalid or Kids-Mode-restricted /watch/ screens with a black fullscreen video frame
  if (watchRouteInvalidOrRestricted) {
    return null
  }

  if (!activeStream && !hasStreamOnRoute) {
    return null
  }

  const isPlaying = playbackState.status === 'playing'
  const isError = playbackState.status === 'error' || playbackState.status === 'unsupported'
  const isLoading = playbackState.status === 'loading' || playbackState.status === 'buffering'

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

  const channels = store?.channels ?? []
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

  return (
    <aside
      className={`pip-dock-container is-${pipMode}${touchControlsOpen ? ' is-controls-open' : ''}`}
      aria-label="Picture-in-picture player"
      onClick={(e) => {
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
      {pipMode === 'docked' && (isLoading || isError) && (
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
                title="Minimize player"
                aria-label="Minimize player"
                onClick={(e) => {
                  e.stopPropagation()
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

          <div className="pip-dock-bottom-bar">
            <div className="pip-dock-transport">
              <button
                type="button"
                className="pip-btn pip-btn-primary"
                title={isError ? 'Retry stream' : isPlaying ? 'Pause' : 'Play'}
                aria-label={isError ? 'Retry stream' : isPlaying ? 'Pause' : 'Play'}
                onClick={(e) => {
                  e.stopPropagation()
                  if (isError) retry()
                  else togglePlay()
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
              {activeStream?.title || 'Playing Audio'}
            </span>
          </div>
          <div className="pip-actions-cluster">
            <button
              type="button"
              className="pip-btn"
              title={isPlaying ? 'Pause' : 'Play'}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              onClick={togglePlay}
            >
              <Icon name={isPlaying ? 'pause' : 'play'} size={14} />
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
              onClick={() => setPipMode('docked')}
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
