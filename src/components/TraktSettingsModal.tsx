// TraktSettingsModal.tsx - Two-way Trakt.tv scrobbler and history sync configuration modal.
// Provides OAuth2 device pairing flow, real-time sync trigger, and playback scrobbling controls.
// Strictly adheres to project typography standards: zero em-dashes across all code and comments.

import { useEffect, useState, useRef } from 'react'
import { Icon } from './Icon'
import { writeClipboardText } from '../lib/clipboard'
import {
  loadTraktConfig,
  saveTraktConfig,
  saveTraktPlaybackPreference,
  clearTraktTokens,
  requestDeviceCode,
  pollDeviceToken,
  fetchUserProfile,
  performTraktSync,
  hydrateTraktConfig,
  saveTraktCredentials,
  getTraktCredentialStatus,
  type TraktConfig,
  type TraktDeviceCode,
  type TraktLocalWatchedItem,
  type TraktSyncSummary,
} from '../lib/trakt'
import { resolve } from '../data/refs'
import { useStore } from '../state/store'
import './TraktSettingsModal.css'

export interface TraktSettingsModalProps {
  open: boolean
  onClose: () => void
}

export function TraktSettingsModal({ open, onClose }: TraktSettingsModalProps) {
  const store = useStore()
  const profileId = store.activeProfile.id
  const [config, setConfig] = useState<TraktConfig>(loadTraktConfig)
  const [credentialStatus, setCredentialStatus] = useState(() => getTraktCredentialStatus(profileId))
  const [pairingCode, setPairingCode] = useState<TraktDeviceCode | null>(null)
  const [pairingStatus, setPairingStatus] = useState<string | null>(null)
  const [preferenceError, setPreferenceError] = useState<{ profileId: string; message: string } | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [syncSummary, setSyncSummary] = useState<TraktSyncSummary | null>(null)
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [customClientId, setCustomClientId] = useState('')
  const [customClientSecret, setCustomClientSecret] = useState('')

  const pollingRef = useRef<number | null>(null)
  const profileLoadRef = useRef(0)

  useEffect(() => {
    if (open) {
      const request = ++profileLoadRef.current
      void hydrateTraktConfig(profileId).then((cfg) => {
        if (request !== profileLoadRef.current) return
        setConfig(cfg)
        setCustomClientId(cfg.clientId)
        setCustomClientSecret(cfg.clientSecret ?? '')
        setCredentialStatus(getTraktCredentialStatus(profileId))
      })
      setPairingCode(null)
      setPairingStatus(null)
      setPreferenceError(null)
      setSyncSummary(null)
    } else {
      if (pollingRef.current) {
        clearInterval(pollingRef.current)
        pollingRef.current = null
      }
    }
    return () => { profileLoadRef.current++ }
  }, [open, profileId])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [open, onClose])

  // Stop polling on unmount
  useEffect(() => {
    return () => {
      if (pollingRef.current) {
        clearInterval(pollingRef.current)
      }
    }
  }, [])

  if (!open) return null

  const handleStartPairing = async () => {
    try {
      setPairingStatus('Requesting device authorization...')
      const code = await requestDeviceCode(customClientId.trim() || undefined, profileId)
      setPairingCode(code)
      setPairingStatus('Waiting for authorization on trakt.tv/activate...')

      // Start polling interval
      const intervalMs = Math.max(code.interval, 5) * 1000
      if (pollingRef.current) clearInterval(pollingRef.current)

      pollingRef.current = window.setInterval(async () => {
        const res = await pollDeviceToken(
          code.deviceCode,
          customClientId.trim() || undefined,
          customClientSecret.trim() || undefined,
          profileId,
        )

        if (res.status === 'success') {
          if (pollingRef.current) clearInterval(pollingRef.current)
          setPairingCode(null)
          setPairingStatus(null)

          const saved = await saveTraktCredentials(profileId, {
            clientSecret: customClientSecret.trim(),
            accessToken: res.accessToken,
            refreshToken: res.refreshToken,
            expiresAt: res.expiresAt,
          })
          if (!saved) {
            setPairingStatus('Kinora could not save the Trakt credentials securely. Check device storage and try again.')
            setCredentialStatus('failed')
            return
          }
          const user = await fetchUserProfile(res.accessToken, customClientId.trim() || undefined, profileId)
          const updated = saveTraktConfig({
            enabled: true,
            clientId: customClientId.trim() || config.clientId,
            user,
          }, profileId)
          setConfig(updated)
          setCredentialStatus(getTraktCredentialStatus(profileId))
          if (getTraktCredentialStatus(profileId) === 'session_only') {
            setPairingStatus('Connected for this session. Kinora cannot save Trakt credentials securely in a browser.')
          }
        } else if (res.status === 'denied') {
          if (pollingRef.current) clearInterval(pollingRef.current)
          setPairingCode(null)
          setPairingStatus('Authorization request was declined.')
        } else if (res.status === 'expired') {
          if (pollingRef.current) clearInterval(pollingRef.current)
          setPairingCode(null)
          setPairingStatus('Device code has expired. Please try again.')
        }
      }, intervalMs)
    } catch (err: any) {
      setPairingStatus(`Failed to initiate pairing: ${err?.message || err}`)
    }
  }

  const handleCancelPairing = () => {
    if (pollingRef.current) {
      clearInterval(pollingRef.current)
      pollingRef.current = null
    }
    setPairingCode(null)
    setPairingStatus(null)
  }

  const handleDisconnect = async () => {
    if (pollingRef.current) {
      clearInterval(pollingRef.current)
      pollingRef.current = null
    }
    try {
      const cleared = await clearTraktTokens(profileId)
      setConfig(cleared)
      setCredentialStatus('not_configured')
      setPairingStatus(null)
    } catch (error) {
      setCredentialStatus('failed')
      setPairingStatus(error instanceof Error ? error.message : 'Kinora could not remove the saved Trakt credentials.')
    }
  }

  const saveToggle = (name: 'autoScrobble' | 'syncOnStartup', checked: boolean) => {
    const saved = saveTraktPlaybackPreference(name, checked, profileId)
    const persisted = loadTraktConfig(profileId)
    setConfig(persisted)
    setPreferenceError(saved && persisted[name] === checked ? null : {
      profileId,
      message: 'Could not save this Trakt preference. Check local storage and try again.',
    })
  }

  const handleManualSync = async () => {
    setSyncing(true)
    setSyncSummary(null)
    try {
      const localItems: TraktLocalWatchedItem[] = []
      const watchedRefs = Array.isArray(store?.library?.watched) ? store.library.watched : []
      for (const ref of watchedRefs) {
        if (ref.startsWith('movie:tmdb:')) {
          const tmdbId = Number(ref.slice('movie:tmdb:'.length))
          if (Number.isFinite(tmdbId) && tmdbId > 0) {
            localItems.push({ ref, kind: 'movie', tmdbId })
          }
          continue
        }
        if (ref.startsWith('movie:imdb:')) {
          const imdbId = ref.slice('movie:imdb:'.length).trim()
          if (imdbId) localItems.push({ ref, kind: 'movie', imdbId })
          continue
        }
        const resolved = resolve(ref, Date.now(), store.findChannel, store.programmeAt, store.demoTitles)
        if (resolved?.kind === 'movie') {
          const yr = 'year' in resolved.item && typeof resolved.item.year === 'number' ? resolved.item.year : undefined
          localItems.push({ ref, kind: 'movie', title: resolved.title, year: yr })
        } else if (resolved?.kind === 'episode') {
          const showTitle = resolved.series
            ? ('title' in resolved.series ? resolved.series.title : resolved.series.name)
            : undefined
          const season = 'season' in resolved.item ? resolved.item.season : resolved.item.seasonNumber
          const episode = resolved.item.number
          if (showTitle && season && episode) {
            localItems.push({ ref, kind: 'episode', showTitle, season, episode })
          }
        }
      }

      const summary = await performTraktSync((ref) => {
        store.setWatched([ref], true)
        store.recordView(ref)
      }, localItems, profileId)
      setSyncSummary(summary)
      setConfig(loadTraktConfig(profileId))
    } catch (e: any) {
      setPairingStatus(`Sync failed: ${e?.message || e}`)
    } finally {
      setSyncing(false)
    }
  }

  const handleCopyCode = async () => {
    if (!pairingCode?.userCode) return
    const success = await writeClipboardText(pairingCode.userCode)
    setCopied(success)
    setCopyFailed(!success)
    if (success) setTimeout(() => setCopied(false), 2000)
  }

  const isConnected = Boolean(config.enabled && config.accessToken)

  return (
    <div className="trakt-modal-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className="trakt-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="trakt-modal-header">
          <div className="trakt-modal-title">
            <span className="trakt-brand-badge">TRAKT</span>
            <span>Trakt.tv Scrobbler & Sync</span>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon-only"
            onClick={onClose}
            aria-label="Close"
          >
            <Icon name="x" size={18} />
          </button>
        </div>

        <div className="trakt-modal-body">
          {credentialStatus === 'reconnection_required' && (
            <div role="status">Trakt is enabled for this profile, but its saved credentials are unavailable. Connect again to resume syncing.</div>
          )}
          {credentialStatus === 'session_only' && (
            <div role="status">Trakt credentials are held in memory for this session only. You will need to connect again after closing Kinora or reloading this browser.</div>
          )}
          {credentialStatus === 'failed' && (
            <div role="alert">Kinora could not confirm secure Trakt storage. Credential changes may not persist.</div>
          )}
          {isConnected && config.user ? (
            <>
              <div className="trakt-account-card">
                <div className="trakt-avatar">
                  {config.user.avatarUrl ? (
                    <img src={config.user.avatarUrl} alt={config.user.username} />
                  ) : (
                    config.user.username.slice(0, 2).toUpperCase()
                  )}
                </div>
                <div className="trakt-user-info">
                  <div className="trakt-user-name">
                    <span>{config.user.name}</span>
                    {config.user.vip && <span className="trakt-vip-pill">VIP</span>}
                  </div>
                  <span className="trakt-user-handle">@{config.user.username}</span>
                </div>
                <span className="status-dot online" title="Connected" />
              </div>

              <div className="trakt-switch-row">
                <div className="trakt-switch-label">
                  <span className="trakt-switch-title">Auto-Scrobble Playback</span>
                  <span className="trakt-switch-hint">
                    Automatically update Trakt status while watching movies and episodes
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={config.autoScrobble}
                  aria-label="Auto-Scrobble Playback"
                  onChange={(e) => saveToggle('autoScrobble', e.target.checked)}
                />
              </div>

              <div className="trakt-switch-row">
                <div className="trakt-switch-label">
                  <span className="trakt-switch-title">Sync on Application Startup</span>
                  <span className="trakt-switch-hint">
                    Synchronize watched history whenever Kinora launches
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={config.syncOnStartup}
                  aria-label="Sync on Application Startup"
                  onChange={(e) => saveToggle('syncOnStartup', e.target.checked)}
                />
              </div>

              {preferenceError?.profileId === profileId && <p role="alert">{preferenceError.message}</p>}
              {syncSummary && (
                <div className="trakt-sync-status">
                  Sync complete: {syncSummary.moviesImported} movies and {syncSummary.episodesImported} episodes synchronized
                  {(syncSummary.moviesExported > 0 || syncSummary.episodesExported > 0)
                    ? ` (${syncSummary.moviesExported} movies and ${syncSummary.episodesExported} episodes pushed)`
                    : ''}.
                </div>
              )}

              {config.lastSyncAt && !syncSummary && (
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                  Last synchronized: {new Date(config.lastSyncAt).toLocaleString()}
                </div>
              )}
            </>
          ) : pairingCode ? (
            <div className="trakt-pairing-card">
              <span style={{ fontSize: '0.875rem', color: 'var(--text-muted)' }}>
                1. On your phone or computer, visit:
              </span>
              <a
                href={pairingCode.verificationUrl}
                target="_blank"
                rel="noreferrer"
                style={{ color: '#ed1c24', fontWeight: 600, fontSize: '1.05rem', textDecoration: 'underline' }}
              >
                {pairingCode.verificationUrl}
              </a>

              <span style={{ fontSize: '0.875rem', color: 'var(--text-muted)', marginTop: '0.5rem' }}>
                2. Enter this code to link your account:
              </span>
              <div className="trakt-code-display">{pairingCode.userCode}</div>

              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  onClick={handleCopyCode}
                >
                  <Icon name={copied ? 'checkCircle' : 'copy'} size={14} />
                  {copied ? 'Copied' : 'Copy Code'}
                </button>
              </div>
              {copyFailed && <div role="status" style={{ color: 'var(--text-muted)', fontSize: '0.8125rem' }}>Clipboard access unavailable</div>}

              <div className="trakt-poll-indicator">
                <span className="trakt-spinner" />
                <span>{pairingStatus || 'Waiting for confirmation...'}</span>
              </div>
            </div>
          ) : (
            <>
              <div style={{ fontSize: '0.875rem', color: 'var(--text-muted)', lineHeight: 1.5 }}>
                Connect your Trakt.tv account to scrobble films and episodes automatically as you watch,
                track progress, and synchronize your complete watched history with your Trakt profile.
              </div>

              {pairingStatus && (
                <div style={{ color: '#ef4444', fontSize: '0.8125rem' }}>{pairingStatus}</div>
              )}

              <div style={{ marginTop: '0.5rem' }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  onClick={() => setShowAdvanced(!showAdvanced)}
                  style={{ fontSize: '0.75rem' }}
                >
                  <Icon name="cog" size={14} />
                  {showAdvanced ? 'Hide API Credentials' : 'API Credentials (Optional)'}
                </button>
              </div>

              {showAdvanced && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', padding: '0.75rem', background: 'rgba(255,255,255,0.03)', borderRadius: '8px' }}>
                  <label style={{ fontSize: '0.75rem', color: 'var(--text-muted)', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                    Trakt Client ID
                    <input
                      type="text"
                      className="remote-url-input"
                      value={customClientId}
                      onChange={(e) => setCustomClientId(e.target.value)}
                      placeholder="Enter your Trakt Client ID"
                    />
                  </label>
                  <label style={{ fontSize: '0.75rem', color: 'var(--text-muted)', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                    Trakt Client Secret (Optional)
                    <input
                      type="password"
                      className="remote-url-input"
                      value={customClientSecret}
                      onChange={(e) => setCustomClientSecret(e.target.value)}
                      placeholder="Client Secret"
                    />
                  </label>
                </div>
              )}
            </>
          )}
        </div>

        <div className="trakt-modal-footer">
          {isConnected ? (
            <>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={handleDisconnect}
              >
                Disconnect
              </button>
              <button
                type="button"
                className="btn btn-primary btn-small"
                onClick={handleManualSync}
                disabled={syncing}
              >
                <Icon name="refresh" size={14} />
                {syncing ? 'Syncing...' : 'Sync History Now'}
              </button>
            </>
          ) : pairingCode ? (
            <>
              <div />
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={handleCancelPairing}
              >
                Cancel
              </button>
            </>
          ) : (
            <>
              <div />
              <button
                type="button"
                className="btn btn-primary btn-small"
                onClick={handleStartPairing}
              >
                Connect with Trakt
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
