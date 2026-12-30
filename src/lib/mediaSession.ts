/**
 * Browser Media Session API adapter for the current playback owner.
 * A WebView may forward this state to system UI when supported; this module
 * does not register native OS media controls.
 */

export interface MediaSessionInfo {
  title: string
  artist?: string
  album?: string
  artwork?: Array<{ src: string; sizes?: string; type?: string }>
}

export interface MediaSessionCallbacks {
  onPlay?: () => void
  onPause?: () => void
  onSeekForward?: (deltaSec: number) => void
  onSeekBackward?: (deltaSec: number) => void
  onSeekTo?: (timeSec: number) => void
  seekForwardFallbackSec?: number
  seekBackwardFallbackSec?: number
  onPreviousTrack?: () => void
  onNextTrack?: () => void
  onStop?: () => void
}

const mediaSessionActions: MediaSessionAction[] = [
  'play',
  'pause',
  'seekforward',
  'seekbackward',
  'seekto',
  'previoustrack',
  'nexttrack',
  'stop',
]
const activeMediaSessionRegistrations = new WeakMap<MediaSession, symbol>()

/**
 * Updates browser Media Session metadata (title, artist, artwork).
 */
export function updateMediaSessionMetadata(info: MediaSessionInfo | null): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') {
    return
  }

  if (!info) {
    navigator.mediaSession.metadata = null
    return
  }

  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: info.title,
      artist: info.artist || 'Kinora',
      album: info.album || 'Kinora',
      artwork: info.artwork && info.artwork.length > 0 ? info.artwork : [],
    })
  } catch {
    // MediaMetadata instantiation safe guard
  }
}

/**
 * Updates browser Media Session playback state (playing, paused, none).
 */
export function updateMediaSessionPlaybackState(state: 'playing' | 'paused' | 'none'): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
    return
  }
  try {
    navigator.mediaSession.playbackState = state
  } catch {
    // Safe guard for unsupported environments
  }
}

/**
 * Updates browser Media Session position state (duration, playback rate, position).
 */
export function updateMediaSessionPositionState(position: number, duration: number, playbackRate = 1.0): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) {
    return
  }

  if (duration > 0 && isFinite(duration) && isFinite(position)) {
    try {
      navigator.mediaSession.setPositionState({
        duration: Math.max(0, duration),
        playbackRate: Math.max(0.1, playbackRate),
        position: Math.max(0, Math.min(position, duration)),
      })
    } catch {
      // Ignore browsers that enforce strict position bounds on live streams
    }
  }
}

export function clearMediaSessionPositionState(): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
  try {
    navigator.mediaSession.setPositionState?.()
  } catch {
    // Older media engines may not support resetting the timeline.
  }
}

/**
 * Registers supported browser Media Session transport callbacks for one owner.
 * Returns cleanup that only removes this registration if it remains current.
 */
export function registerMediaSessionHandlers(callbacks: MediaSessionCallbacks, onCleanup?: () => void): () => void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
    return () => {}
  }

  const ms = navigator.mediaSession
  if (!ms) return () => {}
  const registration = Symbol('media-session-registration')
  activeMediaSessionRegistrations.set(ms, registration)

  const cleanup = () => {
    if (activeMediaSessionRegistrations.get(ms) !== registration) return
    activeMediaSessionRegistrations.delete(ms)
    if (typeof ms.setActionHandler === 'function') {
      for (const action of mediaSessionActions) {
        try {
          ms.setActionHandler(action, null)
        } catch {
          // Unsupported actions in certain OS web engines
        }
      }
    }
    try {
      onCleanup?.()
    } catch {
      // Cleanup observers must not break Media Session action teardown.
    }
  }

  if (typeof ms.setActionHandler !== 'function') return cleanup

  const setHandler = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
    try {
      ms.setActionHandler(action, handler)
    } catch {
      // Unsupported actions in certain OS web engines
    }
  }

  const bind = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
    setHandler(action, handler && ((details) => {
      if (activeMediaSessionRegistrations.get(ms) === registration) handler(details)
    }))
  }

  // A new owner replaces the complete global action set. Missing callbacks
  // must not leave a prior Player or dock command active.
  for (const action of mediaSessionActions) bind(action, null)

  if (callbacks.onPlay) {
    bind('play', () => callbacks.onPlay?.())
  }
  if (callbacks.onPause) {
    bind('pause', () => callbacks.onPause?.())
  }
  if (callbacks.onSeekForward) {
    bind('seekforward', (details) => callbacks.onSeekForward?.(details.seekOffset ?? callbacks.seekForwardFallbackSec ?? 10))
  }
  if (callbacks.onSeekBackward) {
    bind('seekbackward', (details) => callbacks.onSeekBackward?.(details.seekOffset ?? callbacks.seekBackwardFallbackSec ?? 10))
  }
  if (callbacks.onSeekTo) {
    bind('seekto', (details) => {
      if (typeof details.seekTime === 'number') {
        callbacks.onSeekTo?.(details.seekTime)
      }
    })
  }
  if (callbacks.onPreviousTrack) {
    bind('previoustrack', () => callbacks.onPreviousTrack?.())
  }
  if (callbacks.onNextTrack) {
    bind('nexttrack', () => callbacks.onNextTrack?.())
  }
  if (callbacks.onStop) {
    bind('stop', () => callbacks.onStop?.())
  }

  return cleanup
}
