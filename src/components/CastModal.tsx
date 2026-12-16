import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Icon } from './Icon'
import { useCasting } from '../lib/casting/manager'
import type { CastMedia } from '../lib/casting/types'
import { receiverSource } from '../lib/playback'
import { inNativeShell } from '../lib/native'
import { getTopOverlay } from '../lib/overlayFocus'
import { usePlaybackTime, useUniversalPlayback } from '../state/playbackContext'
import './CastModal.css'

interface CastModalProps {
  open: boolean
  onClose: () => void
  media?: CastMedia | null
}

export function CastModal({ open, onClose, media }: CastModalProps) {
  const headingId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const [discoverySettled, setDiscoverySettled] = useState(false)
  const discoveryAvailable = inNativeShell()
  const { activeStream, playbackState, videoRef, pause: pauseLocal } = useUniversalPlayback()
  const { duration, currentTime } = usePlaybackTime()
  const {
    devices,
    session,
    isScanning,
    isConnected,
    error,
    startDiscovery,
    connect,
    disconnect,
    play,
    pause,
    setVolume,
    toggleMute,
    clearError,
  } = useCasting()

  const activeMedia: CastMedia | undefined =
    media ??
    (activeStream?.streamUrl
      ? {
          title: activeStream.title,
          subtitle: activeStream.subtitle,
          streamUrl: activeStream.streamUrl,
          artUrl: activeStream.art,
          duration: duration > 0 ? duration : undefined,
          position: currentTime > 0 ? currentTime : undefined,
          live: activeStream.isLive,
        }
      : undefined)

  useEffect(() => {
    if (!open) return
    let live = true
    clearError()
    setDiscoverySettled(false)
    if (discoveryAvailable) {
      void startDiscovery().then(() => {
        if (live) setDiscoverySettled(true)
      })
    }
    return () => { live = false }
  }, [open, discoveryAvailable])

  useLayoutEffect(() => {
    if (!open) return
    const panel = panelRef.current
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeRef.current?.focus({ preventScroll: true })
    return () => {
      if (opener?.isConnected && (panel?.contains(document.activeElement) || document.activeElement === document.body)) {
        opener.focus({ preventScroll: true })
      }
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      const panel = panelRef.current
      if (!panel || getTopOverlay() !== panel) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      } else if (e.key === 'Tab') {
        const items = [...panel.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])')]
          .filter((el) => !el.closest('[hidden], [inert]'))
        const first = items[0]
        const last = items.at(-1)
        if (!first || !last) return
        const active = document.activeElement
        if (!panel.contains(active) || (e.shiftKey ? active === first : active === last)) {
          e.preventDefault()
          ;(e.shiftKey ? last : first).focus()
        }
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, onClose])

  if (!open) return null
  const searching = discoveryAvailable && (isScanning || !discoverySettled)
  const availableSource = activeMedia && (playbackState.status === 'playing' || playbackState.status === 'paused')
    ? receiverSource(videoRef.current)
    : undefined

  return (
    <div className="cast-modal-backdrop" onClick={onClose}>
      <div ref={panelRef} className="cast-modal material-surface" data-material-surface="dialog" data-preserve-route-focus
        role="dialog" aria-modal="true" aria-labelledby={headingId} onClick={(e) => e.stopPropagation()}
      >
        <div className="cast-modal-header">
          <h2 className="cast-modal-title" id={headingId}>
            <Icon name="cast" size={20} />
            <span>Cast to Device</span>
          </h2>
          <button ref={closeRef} type="button" className="cast-close-btn" onClick={onClose} aria-label="Close casting menu">
            <Icon name="close" size={16} />
          </button>
        </div>

        <div className="cast-modal-body">
          {error && (
            <div className="cast-error-banner" role="alert">
              {error}
            </div>
          )}

          {activeMedia && (
            <div className="cast-ready-media">
              Selected media: <strong style={{ color: 'var(--text)' }}>{activeMedia.title}</strong>
            </div>
          )}

          {isConnected && session && (
            <div className="cast-connected-panel">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--accent-text)', fontWeight: 700, textTransform: 'uppercase' }}>
                    Active Casting Session
                  </div>
                  <strong style={{ fontSize: '1rem', color: 'var(--text)' }}>{session.device.name}</strong>
                  {session.media && (
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-3)' }}>
                      {session.state === 'paused' ? 'Paused' : session.state === 'buffering' ? 'Buffering' : 'Playing'}: {session.media.title}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  onClick={disconnect}
                >
                  Disconnect
                </button>
              </div>

              <div className="cast-transport-row">
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  onClick={session.state === 'playing' ? pause : play}
                  aria-label={session.state === 'playing' ? 'Pause cast playback' : 'Play cast playback'}
                >
                  <Icon name={session.state === 'playing' ? 'pause' : 'play'} size={14} />
                  <span>{session.state === 'playing' ? 'Pause' : 'Play'}</span>
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  onClick={disconnect}
                  aria-label="Stop cast playback"
                >
                  <Icon name="close" size={14} />
                  <span>Stop</span>
                </button>
              </div>

              <div className="cast-volume-slider">
                <button type="button" onClick={toggleMute} aria-label={session.isMuted ? 'Unmute' : 'Mute'}>
                  <Icon name={session.isMuted ? 'mute' : 'volume'} size={18} />
                </button>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={session.isMuted ? 0 : session.volume}
                  onChange={(e) => setVolume(Number(e.target.value))}
                  aria-label="Casting Volume"
                />
                <span className="tnum" style={{ fontSize: '0.75rem', width: '32px', color: 'var(--text-3)', textAlign: 'right' }}>
                  {session.isMuted ? '0%' : `${session.volume}%`}
                </span>
              </div>
            </div>
          )}

          {discoveryAvailable && <h3 className="cast-section-title">Available receivers</h3>}

          <div className="cast-device-list">
            {!discoveryAvailable && devices.length === 0 ? (
              <div className="cast-discovery-state">
                <h3>Casting is unavailable in this browser</h3>
                <p>Open the Kinora desktop app to look for receivers on your local network.</p>
              </div>
            ) : searching && devices.length === 0 ? (
              <div className="cast-discovery-state" role="status">
                <h3>Looking for receivers</h3>
                <p>Kinora is checking for devices on this local network.</p>
              </div>
            ) : devices.length === 0 ? (
              error ? null : (
                <div className="cast-discovery-state" role="status">
                  <h3>No cast receivers found</h3>
                  <p>Make sure your receiver is powered on and connected to the same local network, then scan again.</p>
                </div>
              )
            ) : (
              devices.map((device) => {
                const active = session?.device.id === device.id
                const isGoogleCast = device.protocol === 'chromecast'
                return (
                  <button
                    type="button"
                    key={device.id}
                    className={`cast-device-item ${active ? 'is-connected' : ''}`}
                    disabled={device.status === 'connecting' || (isGoogleCast && !active && !availableSource)}
                    onClick={() => {
                      if (active) disconnect()
                      else if (isGoogleCast && activeMedia && availableSource) {
                        void connect(device, {
                          title: activeMedia.title,
                          streamUrl: '',
                          live: activeMedia.live,
                          position: activeMedia.position,
                          receiverSource: availableSource,
                        }).then((ok) => {
                          if (ok && receiverSource(videoRef.current) === availableSource) pauseLocal()
                        })
                      } else if (!isGoogleCast) void connect(device, activeMedia)
                    }}
                    aria-label={`${active ? 'Disconnect from' : isGoogleCast ? 'Cast to' : 'Connect to'} ${device.name}${isGoogleCast ? ` (${device.ip})` : ''}`}
                  >
                    <div className="cast-device-info">
                      <span className="cast-device-name">{device.name}</span>
                      <span className="cast-device-sub">
                        <span className="cast-proto-badge">{isGoogleCast ? 'Google Cast' : device.protocol}</span>
                        <span>{isGoogleCast ? [device.model, device.ip].filter(Boolean).join(' · ') : device.location || device.model}</span>
                      </span>
                      {isGoogleCast && !active && !availableSource && <span className="cast-device-sub">Start HLS video to cast.</span>}
                    </div>
                    <div>
                      {active ? (
                        <span style={{ color: 'var(--accent-text)', fontSize: '0.8125rem', fontWeight: 600 }}>
                          Connected
                        </span>
                      ) : (
                        device.status === 'connecting' ? <span>Connecting…</span> : <Icon name="right" size={16} />
                      )}
                    </div>
                  </button>
                )
              })
            )}
          </div>
        </div>

        {discoveryAvailable && (
          <div className="cast-modal-footer">
            <button type="button" className="cast-scan-btn" onClick={startDiscovery} disabled={searching}>
              <Icon name="refresh" size={14} className={searching ? 'is-spinning' : ''} />
              <span>{searching ? 'Scanning…' : 'Scan for Devices'}</span>
            </button>
            <span className="cast-supported-receivers">Google Cast · DLNA / UPnP · Kinora TV</span>
          </div>
        )}
      </div>
    </div>
  )
}
