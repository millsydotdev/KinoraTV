import { useBackdropDismiss } from '../lib/useBackdropDismiss'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from './Icon'
import { Dialog } from './Dialog'
import { inNativeShell } from '../lib/native'
import './TrailerPlayerModal.css'

export interface TrailerPlayerModalProps {
  open: boolean
  onClose: () => void
  title: string
  trailerUrl?: string | null
  posterUrl?: string
  playFullUrl?: string
  sourcePreview?: boolean
}

type PreviewAddress =
  | { kind: 'direct'; url: string }
  | { kind: 'external'; url: string }
  | { kind: 'unavailable'; reason: 'missing' | 'unsupported' | 'desktop' }

/** An external provider URL is never embedded. Only exact known video paths
 * can offer a separately confirmed browser handoff. Drop unneeded parameters. */
export function classifyPreviewAddress(raw: string, native: boolean, origin: string): PreviewAddress {
  const trimmed = raw.trim()
  if (!trimmed) return { kind: 'unavailable', reason: 'missing' }
  // Backslashes and protocol-relative input can hide a different authority.
  if (/[\\\x00-\x20\x7f]/.test(trimmed) || trimmed.startsWith('//')) return { kind: 'unavailable', reason: 'unsupported' }
  let url: URL
  try { url = new URL(trimmed) } catch {
    try { url = new URL(trimmed, origin) } catch { return { kind: 'unavailable', reason: 'unsupported' } }
  }
  if (url.username || url.password) return { kind: 'unavailable', reason: 'unsupported' }

  if (url.protocol === 'https:' && !url.port) {
    const host = url.hostname
    let youTubeId: string | null = null
    if (['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(host)) {
      if (url.pathname === '/watch' && url.searchParams.getAll('v').length === 1) youTubeId = url.searchParams.get('v')
      else youTubeId = url.pathname.match(/^\/(?:embed|v|shorts)\/([A-Za-z0-9_-]{11})\/?$/)?.[1] ?? null
    } else if (host === 'youtu.be') {
      youTubeId = url.pathname.match(/^\/([A-Za-z0-9_-]{11})\/?$/)?.[1] ?? null
    } else if (['youtube-nocookie.com', 'www.youtube-nocookie.com'].includes(host)) {
      youTubeId = url.pathname.match(/^\/embed\/([A-Za-z0-9_-]{11})\/?$/)?.[1] ?? null
    }
    if (youTubeId && /^[A-Za-z0-9_-]{11}$/.test(youTubeId)) {
      return { kind: 'external', url: 'https://www.youtube.com/watch?v=' + youTubeId }
    }
    const vimeoId = ['vimeo.com', 'www.vimeo.com'].includes(host)
      ? url.pathname.match(/^\/(\d+)\/?$/)?.[1]
      : host === 'player.vimeo.com' ? url.pathname.match(/^\/video\/(\d+)\/?$/)?.[1] : undefined
    if (vimeoId) return { kind: 'external', url: 'https://vimeo.com/' + vimeoId }
    if (['archive.org', 'www.archive.org'].includes(host)) {
      const id = url.pathname.match(/^\/(?:details|embed)\/([A-Za-z0-9_-][A-Za-z0-9_.-]*)\/?$/)?.[1]
      if (id) return { kind: 'external', url: 'https://archive.org/details/' + id }
    }
  }

  // Native media CSP intentionally admits only the app-owned transport and blobs.
  const localTransport = !url.port && (
    (url.protocol === 'kstream:' && url.hostname === 'localhost') ||
    (url.protocol === 'http:' && url.hostname === 'kstream.localhost')
  )
  const ownBlob = url.protocol === 'blob:' && url.origin === origin && origin !== 'null'
  if (localTransport || ownBlob) return { kind: 'direct', url: url.href }
  const directWebVideo = (url.protocol === 'https:' || url.protocol === 'http:') &&
    /\.(mp4|webm|mkv|ogv)$/i.test(url.pathname)
  if (directWebVideo && !native) return { kind: 'direct', url: url.href }
  return { kind: 'unavailable', reason: native && directWebVideo ? 'desktop' : 'unsupported' }
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

export function TrailerPlayerModal({
  open,
  onClose,
  title,
  trailerUrl,
  posterUrl,
  playFullUrl,
  sourcePreview = false,
}: TrailerPlayerModalProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const externalOpener = useRef<HTMLButtonElement>(null)
  const closeConfirmation = () => {
    setConfirmExternalFor(null)
    window.requestAnimationFrame(() => externalOpener.current?.focus({ preventScroll: true }))
  }

  const [isPlaying, setIsPlaying] = useState(false)
  const [isMuted, setIsMuted] = useState(false)
  const [volume, setVolume] = useState(1)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [playbackError, setPlaybackError] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)

  const [confirmExternalFor, setConfirmExternalFor] = useState<string | null>(null)
  const [playBlocked, setPlayBlocked] = useState(false)
  const rawUrl = trailerUrl?.trim() || ''
  const native = inNativeShell()
  const address = classifyPreviewAddress(rawUrl, native, typeof window === 'undefined' ? '' : window.location.origin)
  const isDirect = address.kind === 'direct'
  const externalUrl = address.kind === 'external' ? address.url : null
  const confirmExternal = externalUrl !== null && confirmExternalFor === externalUrl
  const { handlers: backdrop } = useBackdropDismiss({
    enabled: open && !confirmExternal, owner: rawUrl,
    onDismiss: () => {
      if (videoRef.current) {
        videoRef.current.pause()
        videoRef.current.removeAttribute('src')
        videoRef.current.load()
      }
      onClose()
    },
  })

  // Reset state on open or URL change
  useEffect(() => {
    if (!open) return
    setPlaybackError(false)
    setCurrentTime(0)
    setDuration(0)
    setIsPlaying(false)
    setPlayBlocked(false)
    setConfirmExternalFor(null)
  }, [open, rawUrl])

  // Cleanup direct video element on close or unmount
  useEffect(() => {
    return () => {
      if (videoRef.current) {
        videoRef.current.pause()
        videoRef.current.removeAttribute('src')
        videoRef.current.load()
      }
    }
  }, [])

  // Keyboard shortcut listener: Escape, Space, M, F, Arrow keys
  useEffect(() => {
    if (!open || confirmExternal) return

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const isInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.tagName === 'SELECT'
      if (isInput) return

      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.key === ' ' && isDirect && videoRef.current) {
        e.preventDefault()
        if (videoRef.current.paused) {
          void videoRef.current.play().catch(() => setPlayBlocked(true))
        } else {
          videoRef.current.pause()
          setIsPlaying(false)
        }
      } else if ((e.key === 'm' || e.key === 'M') && isDirect && videoRef.current) {
        e.preventDefault()
        const nextMuted = !videoRef.current.muted
        videoRef.current.muted = nextMuted
        setIsMuted(nextMuted)
      } else if ((e.key === 'f' || e.key === 'F') && isDirect && containerRef.current) {
        e.preventDefault()
        if (!document.fullscreenElement) {
          void containerRef.current.requestFullscreen?.()
          setIsFullscreen(true)
        } else {
          void document.exitFullscreen?.().catch(() => {})
          setIsFullscreen(false)
        }
      } else if (e.key === 'ArrowLeft' && isDirect && videoRef.current) {
        e.preventDefault()
        videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - 5)
      } else if (e.key === 'ArrowRight' && isDirect && videoRef.current) {
        e.preventDefault()
        videoRef.current.currentTime = Math.min(
          videoRef.current.duration || 0,
          videoRef.current.currentTime + 5,
        )
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, onClose, isDirect, confirmExternal])

  if (!open) return null

  const togglePlay = () => {
    if (!videoRef.current) return
    if (videoRef.current.paused) {
      void videoRef.current.play().catch(() => setPlayBlocked(true))
    } else {
      videoRef.current.pause()
      setIsPlaying(false)
    }
  }

  const toggleMute = () => {
    if (!videoRef.current) return
    const nextMuted = !videoRef.current.muted
    videoRef.current.muted = nextMuted
    setIsMuted(nextMuted)
  }

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value)
    setVolume(val)
    if (videoRef.current) {
      videoRef.current.volume = val
      videoRef.current.muted = val === 0
      setIsMuted(val === 0)
    }
  }

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const time = Number(e.target.value)
    setCurrentTime(time)
    if (videoRef.current) {
      videoRef.current.currentTime = time
    }
  }

  const toggleFullscreen = () => {
    if (!containerRef.current) return
    if (!document.fullscreenElement) {
      void containerRef.current.requestFullscreen?.()
      setIsFullscreen(true)
    } else {
      void document.exitFullscreen?.()
      setIsFullscreen(false)
    }
  }

  const previewKind = sourcePreview ? 'Source preview' : 'Official Trailer'
  const mediaLabel = sourcePreview ? 'preview' : 'trailer'
  const hasPlayableSource = address.kind === 'direct' && !playbackError
  const fallbackText = externalUrl
    ? 'This preview is provided by an external service. Open it in your browser; Kinora cannot confirm playback here.'
    : playbackError ? 'The supplied preview could not be played. The address may be unavailable or the video format unsupported.'
      : address.kind === 'unavailable' && address.reason === 'desktop' ? 'This preview address is not available through the desktop player transport.'
        : address.kind === 'unavailable' && address.reason === 'missing' ? 'No preview address was supplied for this title.'
          : 'The supplied preview address is not a supported video or recognised provider link.'

  return (
    <>
    <div
      className="trailer-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${previewKind}: ${title}`}
      {...backdrop}
    >
      <div className="trailer-modal-stage" ref={containerRef} onClick={(e) => e.stopPropagation()}>
        {/* Header Bar */}
        <div className="trailer-modal-header">
          <div className="trailer-modal-header-meta">
            <span className="trailer-kicker-badge">{sourcePreview ? 'Source preview' : 'Official Preview'}</span>
            <h3 className="trailer-modal-title">{title}</h3>
          </div>
          <button
            type="button"
            className="trailer-modal-close-btn"
            onClick={() => {
              if (videoRef.current) {
                videoRef.current.pause()
                videoRef.current.removeAttribute('src')
                videoRef.current.load()
              }
              onClose()
            }}
            aria-label={`Close ${mediaLabel}`}
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        {/* Video Canvas Stage */}
        <div className={`trailer-video-canvas${hasPlayableSource ? '' : ' trailer-video-canvas-fallback'}`}>
          {hasPlayableSource && address.kind === 'direct' ? (
              <div className="trailer-direct-wrap">
                <video
                  ref={videoRef}
                  src={address.url}
                  poster={posterUrl}
                  autoPlay
                  playsInline
                  className="trailer-html5-video"
                  onClick={togglePlay}
                  onTimeUpdate={() => {
                    if (videoRef.current) {
                      setCurrentTime(videoRef.current.currentTime)
                    }
                  }}
                  onLoadedMetadata={() => {
                    if (videoRef.current) {
                      setDuration(videoRef.current.duration)
                    }
                  }}
                  onPlaying={() => { setIsPlaying(true); setPlayBlocked(false) }}
                  onPause={() => setIsPlaying(false)}
                  onEnded={() => setIsPlaying(false)}
                  onError={() => { setPlaybackError(true); setIsPlaying(false) }}
                />

                {playBlocked && <p className="trailer-playback-notice" role="status">Playback did not start. Press Play to retry.</p>}
                {/* Direct Transport Bar */}
                <div className="trailer-transport-bar">
                  <button
                    type="button"
                    className="trailer-control-btn"
                    onClick={togglePlay}
                    aria-label={`${isPlaying ? 'Pause' : 'Play'} ${mediaLabel}`}
                  >
                    <Icon name={isPlaying ? 'pause' : 'play'} size={18} />
                  </button>

                  <span className="trailer-time-text tnum">
                    {formatTime(currentTime)} / {formatTime(duration)}
                  </span>

                  <input
                    type="range"
                    min={0}
                    max={duration || 100}
                    step={0.1}
                    value={currentTime}
                    onChange={handleSeek}
                    className="trailer-scrub-slider"
                    aria-label={`Seek ${mediaLabel} time`}
                  />

                  <div className="trailer-volume-group">
                    <button
                      type="button"
                      className="trailer-control-btn"
                      onClick={toggleMute}
                      aria-label={`${isMuted ? 'Unmute' : 'Mute'} ${mediaLabel}`}
                    >
                      <Icon name={isMuted ? 'mute' : 'volume'} size={18} />
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={isMuted ? 0 : volume}
                      onChange={handleVolumeChange}
                      className="trailer-volume-slider"
                      aria-label={sourcePreview ? "Preview volume" : "Trailer volume"}
                    />
                  </div>

                  <button
                    type="button"
                    className="trailer-control-btn"
                    onClick={toggleFullscreen}
                    aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                  >
                    <Icon name="fullscreen" size={17} />
                  </button>
                </div>
              </div>
          ) : (
            <div className="trailer-fallback-stage">
              <span className="trailer-fallback-icon">
                <Icon name="film" size={36} />
              </span>
              <h4 className="trailer-fallback-title">{externalUrl ? 'External Preview' : sourcePreview ? 'Source Preview Unavailable' : 'Trailer Preview Unavailable'}</h4>
              <p className="trailer-fallback-text" role="status">{fallbackText}</p>
              <div className="trailer-fallback-actions">
                {externalUrl && <button type="button" className="btn btn-primary" ref={externalOpener} onClick={() => setConfirmExternalFor(externalUrl)}>Open Preview in Browser</button>}
                {playFullUrl && !sourcePreview && (
                  <Link
                    to={playFullUrl}
                    className="btn btn-primary trailer-watch-full-btn"
                    onClick={onClose}
                  >
                    <Icon name="play" size={16} />
                    <span>Watch Full Feature</span>
                  </Link>
                )}
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={onClose}
                >
                  Close Preview
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
    {confirmExternal && externalUrl && <Dialog open onClose={closeConfirmation} title="Open External Preview?" footer={<>
      <button type="button" className="btn btn-secondary" data-dialog-initial-focus onClick={closeConfirmation}>Cancel</button>
      <button type="button" className="btn btn-primary" onClick={() => {
        window.open(externalUrl, '_blank', 'noopener,noreferrer')
        closeConfirmation()
      }}>Open in Browser</button>
    </>}>
      <p>This opens the preview outside Kinora at <strong>{new URL(externalUrl).hostname}</strong>. The provider controls playback and access.</p>
    </Dialog>}
    </>
  )
}
