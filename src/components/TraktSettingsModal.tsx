// TraktSettingsModal.tsx - Two-way Trakt.tv scrobbler and history sync configuration modal.
// Provides OAuth2 device pairing flow, real-time sync trigger, and playback scrobbling controls.
// Strictly adheres to project typography standards: zero em-dashes across all code and comments.

import { useCallback, useEffect, useLayoutEffect, useState, useRef } from 'react'
import { Icon } from './Icon'
import { useCheckedClipboardWrite } from '../lib/useCheckedClipboardWrite'
import {
  loadTraktConfig,
  saveTraktConfig,
  saveTraktPlaybackPreference,
  clearTraktTokens,
  requestDeviceCode,
  pollDeviceToken,
  fetchUserProfile,
  performTraktSync,
  collectTraktLocalWatched,
  hydrateTraktConfig,
  saveTraktCredentials,
  getTraktCredentialStatus,
  type TraktConfig,
  type TraktDeviceCode,
  type TraktSyncSummary,
} from '../lib/trakt'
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
  const [syncError, setSyncError] = useState<string | null>(null)
  const [disconnecting, setDisconnecting] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [customClientId, setCustomClientId] = useState('')
  const [customClientSecret, setCustomClientSecret] = useState('')

  const pollingRef = useRef<number | null>(null)
  const pairingDeadline = useRef<number | null>(null)
  const pairingAttempt = useRef<object | null>(null)
  const profileLoadRef = useRef(0)
  const syncAttempt = useRef<object | null>(null)
  const disconnectAttempt = useRef<object | null>(null)
  const currentOwner = useRef({ profileId, open })
  currentOwner.current = { profileId, open }
  const stopSync = useCallback(() => { syncAttempt.current = null }, [])
  const [pairingActive, setPairingActive] = useState(false)
  const [pairingCommitting, setPairingCommitting] = useState(false)
  const [loadedProfile, setLoadedProfile] = useState<string | null>(null)
  const { copy: copyCode, retire: retireCopy, status: clipboardStatus, available: copyAvailable } = useCheckedClipboardWrite({
    text: pairingCode?.userCode, scope: pairingCode, ownerHint: profileId,
    enabled: open && pairingActive && !pairingCommitting && loadedProfile === profileId,
  })
  const copied = clipboardStatus === 'copied'
  const copyFailed = clipboardStatus === 'denied'
  const copyPending = clipboardStatus === 'pending'
  const copyBlocked = clipboardStatus === 'blocked'

  const stopPairing = useCallback(() => {
    retireCopy()
    pairingAttempt.current = null
    if (pollingRef.current !== null) window.clearTimeout(pollingRef.current)
    if (pairingDeadline.current !== null) window.clearTimeout(pairingDeadline.current)
    pollingRef.current = null
    pairingDeadline.current = null
  }, [retireCopy])
  const closeModal = useCallback(() => {
    stopPairing()
    stopSync()
    disconnectAttempt.current = null
    onClose()
  }, [onClose, stopPairing, stopSync])

  useLayoutEffect(() => {
    if (open) {
      const request = ++profileLoadRef.current
      void hydrateTraktConfig(profileId).then((cfg) => {
        if (request !== profileLoadRef.current) return
        setConfig(cfg)
        setCustomClientId(cfg.clientId)
        setCustomClientSecret(cfg.clientSecret ?? '')
        setCredentialStatus(getTraktCredentialStatus(profileId))
        setLoadedProfile(profileId)
      })
      setPairingActive(false)
      setPairingCommitting(false)
      setLoadedProfile(null)
      setPairingCode(null)
      setPairingStatus(null)
      setPreferenceError(null)
      setSyncSummary(null)
      setSyncError(null)
      setSyncing(false)
      setDisconnecting(false)
    }
    return () => {
      profileLoadRef.current++
      stopPairing()
      stopSync()
      disconnectAttempt.current = null
    }
  }, [open, profileId, stopPairing, stopSync])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        closeModal()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [open, closeModal])

  if (!open) return null

  const handleStartPairing = async () => {
    if (pairingAttempt.current || loadedProfile !== profileId) return
    const attempt = {}
    pairingAttempt.current = attempt
    setPairingActive(true)
    const clientId = customClientId.trim() || undefined
    const clientSecret = customClientSecret.trim()
    const ownsAttempt = () => pairingAttempt.current === attempt
    const finish = (message: string | null) => {
      if (!ownsAttempt()) return
      stopPairing()
      setPairingActive(false)
      setPairingCommitting(false)
      setPairingCode(null)
      setPairingStatus(message)
    }

    setPairingStatus('Requesting device authorization...')
    try {
      const code = await requestDeviceCode(clientId, profileId)
      if (!ownsAttempt()) return
      const expiresAt = Date.now() + code.expiresIn * 1000
      if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
        finish('Device code has expired. Please try again.')
        return
      }
      pairingDeadline.current = window.setTimeout(() => finish('Device code has expired. Please try again.'), Math.max(0, expiresAt - Date.now()))
      setPairingCode(code)
      setPairingStatus('Waiting for authorization on Trakt...')
      let intervalMs = Math.max(Number(code.interval) || 5, 5) * 1000
      const schedulePoll = () => {
        const remaining = expiresAt - Date.now()
        if (remaining <= 0) {
          finish('Device code has expired. Please try again.')
          return
        }
        pollingRef.current = window.setTimeout(poll, Math.min(intervalMs, remaining))
      }
      const poll = async () => {
        pollingRef.current = null
        if (!ownsAttempt()) return
        if (Date.now() >= expiresAt) {
          finish('Device code has expired. Please try again.')
          return
        }
        try {
          const res = await pollDeviceToken(code.deviceCode, clientId, clientSecret || undefined, profileId)
          if (!ownsAttempt()) return
          if (Date.now() >= expiresAt) {
            finish('Device code has expired. Please try again.')
            return
          }
          if (res.status === 'pending' || res.status === 'slow_down') {
            if (res.status === 'slow_down') intervalMs += 5000
            schedulePoll()
            return
          }
          if (res.status === 'denied' || res.status === 'expired' || res.status === 'error') {
            finish(res.status === 'denied' ? 'Authorization request was declined.'
              : res.status === 'expired' ? 'Device code has expired. Please try again.'
              : 'Could not confirm Trakt authorization. Check the connection and try again.')
            return
          }
          if (pairingDeadline.current !== null) window.clearTimeout(pairingDeadline.current)
          pairingDeadline.current = null
          setPairingCommitting(true)
          setPairingCode(null)
          setPairingStatus('Saving authorized connection…')
          const saved = await saveTraktCredentials(profileId, {
            clientSecret,
            accessToken: res.accessToken,
            refreshToken: res.refreshToken,
            expiresAt: res.expiresAt,
          })
          if (!ownsAttempt()) return
          if (!saved) {
            setCredentialStatus('failed')
            finish('Kinora could not save the Trakt credentials securely. Check device storage and try again.')
            return
          }
          const user = await fetchUserProfile(res.accessToken, clientId, profileId)
          if (!ownsAttempt()) return
          const updated = saveTraktConfig({ enabled: true, clientId: clientId || config.clientId, user }, profileId)
          const status = getTraktCredentialStatus(profileId)
          setConfig(updated)
          setCredentialStatus(status)
          if (status === 'failed' || !updated.enabled || !updated.accessToken) {
            finish('Trakt credentials may have been saved, but Kinora could not save the connection settings. Reconnect after checking storage.')
            return
          }
          finish(status === 'session_only' ? 'Connected for this session. Kinora cannot save Trakt credentials securely in a browser.' : null)
        } catch {
          finish('Could not confirm Trakt authorization. Check the connection and try again.')
        }
      }
      schedulePoll()
    } catch {
      finish('Failed to start Trakt pairing. Check the connection and try again.')
    }
  }

  const handleCancelPairing = () => {
    stopPairing()
    setPairingActive(false)
    setPairingCode(null)
    setPairingStatus('Trakt pairing cancelled.')
  }

  const handleDisconnect = async () => {
    if (loadedProfile !== profileId || disconnectAttempt.current) return
    stopPairing()
    stopSync()
    setSyncing(false)
    setSyncSummary(null)
    setSyncError(null)
    const attempt = {}
    disconnectAttempt.current = attempt
    const ownsAttempt = () => disconnectAttempt.current === attempt &&
      currentOwner.current.open && currentOwner.current.profileId === profileId
    setDisconnecting(true)
    try {
      const cleared = await clearTraktTokens(profileId)
      if (!ownsAttempt()) return
      setConfig(cleared)
      setCredentialStatus('not_configured')
      setPairingStatus(null)
    } catch {
      if (!ownsAttempt()) return
      setConfig(loadTraktConfig(profileId))
      setCredentialStatus('failed')
      setSyncError('Kinora could not confirm complete removal of Trakt credentials and settings. Check storage and try again.')
    } finally {
      if (ownsAttempt()) {
        disconnectAttempt.current = null
        setDisconnecting(false)
      }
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
    if (syncAttempt.current || disconnectAttempt.current || loadedProfile !== profileId || !isConnected || authorizationExpired) return
    const attempt = {}
    syncAttempt.current = attempt
    const ownsAttempt = () => syncAttempt.current === attempt &&
      currentOwner.current.open && currentOwner.current.profileId === profileId
    // Empty checked imports are a no-write receipt for the current standalone profile.
    // Never send Sample or paired-server watched history to Trakt.
    const isCurrent = () => ownsAttempt() && store.importTraktWatchedChecked([], profileId)
    setSyncing(true)
    setSyncSummary(null)
    setSyncError(null)
    try {
      if (!isCurrent()) {
        setSyncError('Trakt history sync requires the current standalone personal library. No history was sent.')
        return
      }
      const {items: localItems, unmatchedLocal} = collectTraktLocalWatched(store.library?.watched ?? [], store.library?.history ?? [])

      const summary = await performTraktSync(() => {}, localItems, profileId, {
        isCurrent,
        unmatchedLocal,
        commitImports: (rows) => isCurrent() && store.importTraktWatchedChecked(rows, profileId),
      })
      if (!isCurrent()) return
      setSyncSummary(summary)
      setConfig(loadTraktConfig(profileId))
    } catch {
      if (!ownsAttempt()) return
      setSyncError('Trakt history sync did not complete. Some changes may have reached Trakt; previous sync time is unchanged. Retry after checking the connection.')
      setConfig(loadTraktConfig(profileId))
    } finally {
      if (ownsAttempt()) {
        syncAttempt.current = null
        setSyncing(false)
      }
    }
  }

  const handleCopyCode = () => { if (pairingAttempt.current) void copyCode() }

  const isConnected = loadedProfile === profileId && credentialStatus !== 'failed' && Boolean(config.enabled && config.accessToken)
  const authorizationExpired = Boolean(config.expiresAt && config.expiresAt <= Date.now())

  return (
    <div className="trakt-modal-backdrop" onClick={closeModal} role="dialog" aria-modal="true">
      <div className="trakt-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="trakt-modal-header">
          <div className="trakt-modal-title">
            <span className="trakt-brand-badge">TRAKT</span>
            <span>Trakt.tv Scrobbler & Sync</span>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon-only"
            onClick={closeModal}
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
          {isConnected && authorizationExpired && <p role="status">Trakt authorization has expired. Disconnect and connect again before syncing.</p>}
          {syncError && <p role="alert">{syncError}</p>}
          {isConnected ? (
            <>
              {config.user && <div className="trakt-account-card">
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
                <span className="faint">{authorizationExpired ? 'Authorization expired' : 'Authorization saved'}</span>
              </div>}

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
                <div className="trakt-sync-status" role="status">
                  {syncSummary.unmatchedMovies + syncSummary.unmatchedEpisodes + syncSummary.unmatchedLocal > 0 ? 'Matched history sync complete: ' : 'Sync complete: '}
                  {syncSummary.moviesImported} movies and {syncSummary.episodesImported} episodes synchronized
                  {(syncSummary.moviesExported > 0 || syncSummary.episodesExported > 0)
                    ? ` (${syncSummary.moviesExported} movies and ${syncSummary.episodesExported} episodes pushed)`
                    : ''}.
                  {(syncSummary.unmatchedMovies + syncSummary.unmatchedEpisodes + syncSummary.unmatchedLocal > 0) &&
                    <p>{syncSummary.unmatchedMovies} remote movies, {syncSummary.unmatchedEpisodes} remote episodes and {syncSummary.unmatchedLocal} local video entries remain unmatched; no identity was guessed.</p>}
                </div>
              )}

              {config.lastSyncAt && !syncSummary && (
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                  Last synchronized: {new Date(config.lastSyncAt).toLocaleString()}
                  {config.lastSyncUnmatched && config.lastSyncUnmatched.movies + config.lastSyncUnmatched.episodes + config.lastSyncUnmatched.local > 0 &&
                    <p>{config.lastSyncUnmatched.movies} remote movies, {config.lastSyncUnmatched.episodes} remote episodes and {config.lastSyncUnmatched.local} local video entries were unmatched.</p>}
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
                  disabled={!copyAvailable || copyPending || copyBlocked || pairingCommitting}
                  aria-busy={copyPending}
                >
                  <Icon name={copied ? 'checkCircle' : 'copy'} size={14} />
                  {copyBlocked ? 'Clipboard busy (wait)' : copyPending ? 'Copying…' : copied ? 'Copied' : 'Copy Code'}
                </button>
              </div>
              {!copyAvailable && !pairingCommitting && <div role="status">Copy unavailable until the active profile is confirmed.</div>}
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
                disabled={disconnecting}
              >
                {disconnecting ? 'Disconnecting…' : 'Disconnect'}
              </button>
              <button
                type="button"
                className="btn btn-primary btn-small"
                onClick={handleManualSync}
                disabled={syncing || disconnecting || authorizationExpired}
              >
                <Icon name="refresh" size={14} />
                {syncing ? 'Syncing...' : 'Sync History Now'}
              </button>
            </>
          ) : credentialStatus === 'failed' ? (
            <>
              <div />
              <button type="button" className="btn btn-primary btn-small" onClick={handleDisconnect} disabled={disconnecting || loadedProfile !== profileId}>
                {disconnecting ? 'Clearing…' : 'Retry clearing Trakt connection'}
              </button>
            </>
          ) : pairingActive ? (
            <>
              <div />
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={handleCancelPairing}
                disabled={pairingCommitting}
              >
                {pairingCommitting ? 'Saving connection…' : 'Cancel'}
              </button>
            </>
          ) : (
            <>
              <div />
              <button
                type="button"
                className="btn btn-primary btn-small"
                onClick={handleStartPairing}
                disabled={loadedProfile !== profileId}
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
