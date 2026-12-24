/**
 * Media Server Connection and Management Modal for Kinora.
 *
 * Provides connection controls, credential validation, and library
 * synchronization for Jellyfin, Emby, and Plex servers.
 *
 * Strictly adheres to the zero em-dash typography standard.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import { useToast } from './Toast'
import {
  classifyMediaServerLibraries,
  mediaServerManager,
  type MediaServerConfig,
  type MediaServerConnectionTest,
  type MediaServerSyncResult,
  type MediaServerSyncSkipReason,
  type MediaServerType,
  type TranscodeQualityPreset,
} from '../lib/mediaServer'
import './MediaServerModal.css'

function skippedSyncMessage(reason: MediaServerSyncSkipReason): string {
  switch (reason) {
    case 'no-libraries': return 'No libraries were found on this server.'
    case 'unsupported': return 'No movie or series libraries found. Kinora does not import music or other library types from media servers yet.'
    case 'disabled': return 'All movie and series libraries are disabled.'
    case 'source-changed': return 'This server was removed or changed. Its current connection was not updated.'
  }
}

function libraryCountLabel(count: number): string {
  return `${count} ${count === 1 ? 'library' : 'libraries'}`
}

function describeSyncResult(result: MediaServerSyncResult): string {
  if (result.status === 'skipped') return `Sync skipped. ${skippedSyncMessage(result.reason)}`

  const itemCount = result.items.length
  const synced = itemCount === 0
    ? 'Video libraries synced. No films or series were found.'
    : `Synced ${itemCount} video ${itemCount === 1 ? 'item' : 'items'} from ${libraryCountLabel(result.syncedLibraryCount)}.`
  const skipped = result.unsupportedLibraryCount > 0
    ? ` Skipped ${libraryCountLabel(result.unsupportedLibraryCount)} of unsupported types.`
    : ''
  return synced + skipped
}

function describeServerStatus(server: MediaServerConfig): string {
  if (server.requiresReauthentication) return 'Not connected. Reconnect with fresh credentials; the restored address remains until a secure connection is saved.'
  const scope = server.libraries && classifyMediaServerLibraries(server.libraries)
  if (scope?.skipReason) return skippedSyncMessage(scope.skipReason)
  if (!server.lastConnected) return 'Configuration saved; video libraries have not been synced yet.'

  const itemCount = mediaServerManager.getCachedItems(server.id).length
  const cached = `${itemCount} cached video ${itemCount === 1 ? 'item' : 'items'}`
  const unsupported = scope?.unsupportedLibraryCount
  const skipped = unsupported ? ` · ${libraryCountLabel(unsupported)} of unsupported types` : ''
  return `Last successful video sync: ${new Date(server.lastConnected).toLocaleDateString()} · ${cached}${skipped}`
}

export interface MediaServerModalProps {
  open: boolean
  onClose: () => void
  onServerUpdated?: () => void
}

export function MediaServerModal({ open, onClose, onServerUpdated }: MediaServerModalProps) {
  const toast = useToast()
  const toastRef = useRef(toast)
  toastRef.current = toast
  const [servers, setServers] = useState<MediaServerConfig[]>(() => mediaServerManager.loadServers())
  const [serverType, setServerType] = useState<MediaServerType>('jellyfin')
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [authToken, setAuthToken] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [transcodeQuality, setTranscodeQuality] = useState<TranscodeQualityPreset>('original')
  const [isTesting, setIsTesting] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const generation = useRef(0)
  const verifiedGeneration = useRef(-1)
  const savingRef = useRef(false)
  const [reconnectOwner, setReconnectOwner] = useState<MediaServerConfig | null>(null)
  const [saveNotice, setSaveNotice] = useState<{error: boolean; text: string} | null>(null)
  const reconnectHeading = useRef<HTMLHeadingElement>(null)
  const reconnectTrigger = useRef<HTMLButtonElement | null>(null)
  const [isSyncing, setIsSyncing] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    let current = true
    void mediaServerManager.hydrateCredentials().then(() => {
      if (current && mediaServerManager.credentialsAreSessionOnly()) {
        toastRef.current('Media-server credentials could not be secured on this device. They are available for this session only.')
      }
      if (current) setServers(mediaServerManager.loadServers())
    }).catch(() => { if (current) toastRef.current('Could not read encrypted media-server credentials.') })
    return () => { current = false }
  }, [open])
  const [testResult, setTestResult] = useState<MediaServerConnectionTest | null>(null)
  const invalidateTest = () => {
    generation.current += 1
    setTestResult(null)
    setIsTesting(false)
  }
  const resetDraft = () => {
    invalidateTest()
    setReconnectOwner(null)
    setName('')
    setUrl('')
    setAuthToken('')
    setUsername('')
    setPassword('')
    setServerType('jellyfin')
    setTranscodeQuality('original')
  }
  const beginReconnect = (server: MediaServerConfig, trigger: HTMLButtonElement) => {
    if (!server.requiresReauthentication || savingRef.current) return
    invalidateTest()
    reconnectTrigger.current = trigger
    setSaveNotice(null)
    setReconnectOwner(server)
    setServerType(server.serverType)
    setName(server.name)
    setUrl(server.url)
    setTranscodeQuality(server.transcodeQuality ?? 'original')
    setUsername('')
    setPassword('')
    setAuthToken('')
  }
  const cancelReconnect = () => {
    if (savingRef.current) return
    resetDraft()
    setSaveNotice(null)
    reconnectTrigger.current?.focus()
  }
  useLayoutEffect(() => {
    if (reconnectOwner) {
      reconnectHeading.current?.scrollIntoView({ block: 'nearest' })
      reconnectHeading.current?.focus({ preventScroll: true })
    }
  }, [reconnectOwner])
  const closeModal = () => {
    if (savingRef.current) return
    resetDraft()
    setSaveNotice(null)
    setAuthToken('')
    setPassword('')
    onClose()
  }
  useEffect(() => {
    if (!open) {
      generation.current += 1
      setTestResult(null)
      setIsTesting(false)
      setAuthToken('')
      setPassword('')
      setReconnectOwner(null)
      setSaveNotice(null)
    }
    return () => { generation.current += 1 }
  }, [open])

  if (!open) return null

  const handleTest = async () => {
    if (!url.trim()) {
      toast('Please enter a server address.')
      return
    }

    const request = ++generation.current
    setIsTesting(true)
    setTestResult(null)

    try {
      const result = await mediaServerManager.testConnection(
        serverType,
        url.trim(),
        authToken.trim() || undefined,
        username.trim() || undefined,
        password.trim() || undefined,
      )
      if (request !== generation.current) return
      verifiedGeneration.current = result.authenticated ? request : -1
      setTestResult(result)
      if (result.authenticated) {
        toast(`Connected to ${result.serverName} (${result.version})`)
      } else {
        toast(result.message || 'Connection could not be verified.')
      }
    } catch (e) {
      if (request !== generation.current) return
      setTestResult({
        success: false,
        serverName: 'Server',
        version: 'Unknown',
        message: 'Connection could not be verified.',
      })
      toast('Connection test failed.')
    } finally {
      if (request === generation.current) setIsTesting(false)
    }
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!url.trim() || !testResult?.authenticated || !testResult.accessToken || verifiedGeneration.current !== generation.current || savingRef.current || isTesting) return
    savingRef.current = true
    setIsSaving(true)
    setSaveNotice(null)
    const serverName = name.trim() || testResult?.serverName || `${serverType.toUpperCase()} Server`

    const effectiveToken = testResult.accessToken

    const newConfig = {
      serverType,
      name: serverName,
      url: url.trim(),
      authToken: effectiveToken,
      userId: testResult?.userId,
      username: username.trim() || undefined,
      transcodeQuality,
    }

    let saved: Awaited<ReturnType<typeof mediaServerManager.saveNewServer>>
    try {
      saved = await mediaServerManager.saveNewServer(newConfig, reconnectOwner ?? undefined)
    } catch (error) {
      const text = error instanceof Error ? error.message : 'Could not save media server configuration.'
      setSaveNotice({ error: true, text })
      toast(text)
      savingRef.current = false
      setIsSaving(false)
      return
    }
    const serverId = saved.id
    const text = saved.credentialPersistence === 'secure'
      ? `Saved ${serverName} with secure credentials.`
      : reconnectOwner
        ? 'Connected for this session only. The restored address remains until credentials can be secured on this device.'
        : 'Connected for this session only. Credentials are not stored securely on this device.'
    setSaveNotice({ error: false, text })
    toast(text)
    setServers(mediaServerManager.loadServers())
    resetDraft()
    savingRef.current = false
    setIsSaving(false)
    onServerUpdated?.()
    try {
      setIsSyncing(serverId)
      const result = await mediaServerManager.syncServer(serverId)
      toast(describeSyncResult(result))
    } catch {
      toast(`Could not sync libraries for ${serverName}. Retry Sync in Sources.`)
    } finally {
      setIsSyncing(null)
      setServers(mediaServerManager.loadServers())
      onServerUpdated?.()
    }
  }

  const handleManualSync = async (serverId: string) => {
    setIsSyncing(serverId)
    try {
      const result = await mediaServerManager.syncServer(serverId)
      toast(describeSyncResult(result))
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Sync failed.')
    } finally {
      setIsSyncing(null)
      setServers(mediaServerManager.loadServers())
      onServerUpdated?.()
    }
  }

  const handleRemove = async (serverId: string) => {
    try {
      await mediaServerManager.removeServer(serverId)
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not remove media-server configuration.')
      return
    }
    setServers(mediaServerManager.loadServers())
    toast('Media server removed.')
    onServerUpdated?.()
  }

  return (
    <Dialog
      open={open}
      onClose={closeModal}
      closeDisabled={isSaving}
      title="Personal Media Servers (Jellyfin / Emby / Plex)"
      footer={
        <button type="button" className="btn btn-secondary" onClick={closeModal} disabled={isSaving}>
          Close
        </button>
      }
    >
      <div className="ms-modal-container">
        {/* Connected Servers List */}
        {servers.length > 0 && (
          <div className="ms-section">
            <h4 className="ms-subheading">Saved Servers</h4>
            <div className="ms-list">
              {servers.map((srv) => (
                <div key={srv.id} className="ms-card">
                  <div className="ms-card-icon">
                    <Icon name="database" size={20} />
                  </div>
                  <div className="ms-card-content">
                    <div className="ms-card-header">
                      <strong>{srv.name}</strong>
                      <span className="ms-badge">{srv.serverType.toUpperCase()}</span>
                    </div>
                    <span className="ms-card-url tnum">{srv.url}</span>
                    <span className="ms-card-meta muted">
                      {describeServerStatus(srv)}
                    </span>
                    <div className="ms-playback-preference">
                      <label className="ms-card-meta muted" htmlFor={`ms-quality-${srv.id}`}>Playback:</label>
                      <select
                        id={`ms-quality-${srv.id}`}
                        className="input"
                        value={srv.transcodeQuality ?? 'original'}
                        onChange={async (e) => {
                          try {
                            await mediaServerManager.updateServerSettings(srv.id, {
                              transcodeQuality: e.target.value as TranscodeQualityPreset,
                            })
                            setServers(mediaServerManager.loadServers())
                            toast(`Updated playback profile for ${srv.name}`)
                            onServerUpdated?.()
                          } catch (error) {
                            toast(error instanceof Error ? error.message : 'Could not save media-server settings.')
                          }
                        }}
                      >
                        <option value="original">Direct Play / Auto</option>
                        <option value="1080p">HLS 1080p · 12 Mbps</option>
                        <option value="720p">HLS 720p · 4 Mbps</option>
                        <option value="480p">HLS 480p · 1.5 Mbps</option>
                      </select>
                    </div>
                  </div>
                  <div className="ms-card-actions">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => handleManualSync(srv.id)}
                      disabled={isSaving || isSyncing === srv.id || srv.requiresReauthentication}
                    >
                      <Icon name="refresh" size={14} />
                      {isSyncing === srv.id ? 'Syncing...' : 'Sync'}
                    </button>
                    {srv.requiresReauthentication && (
                      <button type="button" className="btn btn-ghost btn-sm" disabled={isSaving}
                        aria-label={`Reconnect ${srv.name}`} onClick={(e) => beginReconnect(srv, e.currentTarget)}>
                        Reconnect
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isSaving}
                      className="btn btn-ghost btn-sm text-danger"
                      onClick={() => handleRemove(srv.id)}
                    >
                      <Icon name="close" size={14} /> Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Add New Server Form */}
        <div className="ms-section">
          <h4 className="ms-subheading" ref={reconnectHeading} tabIndex={-1}>{reconnectOwner ? `Reconnect ${reconnectOwner.name}` : 'Connect Media Server'}</h4>
          {reconnectOwner && <p className="muted">This restored address has no credentials. Test a fresh sign-in before saving.</p>}
          {saveNotice && <div className={`ms-test-result ${saveNotice.error ? 'error' : 'discovered'}`} role={saveNotice.error ? 'alert' : 'status'}>{saveNotice.text}</div>}
          <form className="ms-form" onSubmit={handleSave}>
            <div className="ms-type-tabs">
              <button
                type="button"
                disabled={isSaving || !!reconnectOwner}
                className={`ms-type-tab ${serverType === 'jellyfin' ? 'active' : ''}`}
                onClick={() => {
                  invalidateTest()
                  setServerType('jellyfin')
                }}
              >
                Jellyfin
              </button>
              <button
                type="button"
                disabled={isSaving || !!reconnectOwner}
                className={`ms-type-tab ${serverType === 'emby' ? 'active' : ''}`}
                onClick={() => {
                  invalidateTest()
                  setServerType('emby')
                }}
              >
                Emby
              </button>
              <button
                type="button"
                disabled={isSaving || !!reconnectOwner}
                className={`ms-type-tab ${serverType === 'plex' ? 'active' : ''}`}
                onClick={() => {
                  invalidateTest()
                  setServerType('plex')
                }}
              >
                Plex
              </button>
            </div>

            <div className="ms-field-grid">
              <div className="ms-field">
                <label className="ms-label" htmlFor="ms-server-name">Server Name (Optional)</label>
                <input id="ms-server-name"
                  className="input"
                  placeholder={serverType === 'jellyfin' ? 'Home Jellyfin' : serverType === 'emby' ? 'Home Emby' : 'Home Plex'}
                  value={name}
                  disabled={isSaving}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>

              <div className="ms-field">
                <label className="ms-label" htmlFor="ms-server-url">Server Address URL</label>
                <input id="ms-server-url"
                  className="input"
                  placeholder={
                    serverType === 'plex'
                      ? 'http://192.168.1.100:32400'
                      : 'http://192.168.1.100:8096'
                  }
                  value={url}
                  readOnly={!!reconnectOwner}
                  disabled={isSaving}
                  onChange={(e) => { invalidateTest(); setUrl(e.target.value) }}
                  required
                />
              </div>
            </div>

            {serverType === 'plex' ? (
              <div className="ms-field">
                <label className="ms-label" htmlFor="ms-plex-token">Plex Access Token (X-Plex-Token)</label>
                <input id="ms-plex-token"
                  className="input"
                  type="password"
                  placeholder="Paste your Plex X-Plex-Token"
                  value={authToken}
                  disabled={isSaving}
                  onChange={(e) => { invalidateTest(); setAuthToken(e.target.value) }}
                  required
                />
              </div>
            ) : (
              <div className="ms-auth-fields">
                <div className="ms-field-grid">
                  <div className="ms-field">
                    <label className="ms-label" htmlFor="ms-username">Username</label>
                    <input id="ms-username"
                      className="input"
                      placeholder="Username"
                      value={username}
                  disabled={isSaving}
                      onChange={(e) => { invalidateTest(); setUsername(e.target.value) }}
                    />
                  </div>
                  <div className="ms-field">
                    <label className="ms-label" htmlFor="ms-password">Password</label>
                    <input id="ms-password"
                      className="input"
                      type="password"
                      placeholder="Password"
                      value={password}
                  disabled={isSaving}
                      onChange={(e) => { invalidateTest(); setPassword(e.target.value) }}
                    />
                  </div>
                </div>

                <div className="ms-field">
                  <label className="ms-label" htmlFor="ms-api-token">Or API Key / Access Token</label>
                  <input id="ms-api-token"
                    className="input"
                    type="password"
                    placeholder="API Token (optional if using username/password)"
                    value={authToken}
                  disabled={isSaving}
                    onChange={(e) => { invalidateTest(); setAuthToken(e.target.value) }}
                  />
                </div>
              </div>
            )}

            <div className="ms-field">
              <label className="ms-label" htmlFor="ms-transcode-quality">Default Playback / Transcoding Profile</label>
              <select
                id="ms-transcode-quality"
                className="input"
                value={transcodeQuality}
                  disabled={isSaving}
                onChange={(e) => setTranscodeQuality(e.target.value as TranscodeQualityPreset)}
              >
                <option value="original">Direct Play / Auto</option>
                <option value="1080p">HLS 1080p · 12 Mbps</option>
                <option value="720p">HLS 720p · 4 Mbps</option>
                <option value="480p">HLS 480p · 1.5 Mbps</option>
              </select>
            </div>

            {testResult && (
              <div className={`ms-test-result ${testResult.authenticated ? 'success' : testResult.success ? 'discovered' : 'error'}`} role={testResult.success ? 'status' : 'alert'}>
                <Icon name={testResult.authenticated ? 'check' : testResult.success ? 'info' : 'close'} size={16} />
                <span>{testResult.message}</span>
              </div>
            )}

            <div className="ms-form-actions">
              {reconnectOwner && <button type="button" className="btn btn-secondary" disabled={isSaving} onClick={cancelReconnect}>Cancel reconnect</button>}
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleTest}
                disabled={isTesting || isSaving || !url.trim()}
              >
                {isTesting ? 'Testing Connection...' : 'Test Connection'}
              </button>

              <button
                type="submit"
                className="btn btn-primary"
                disabled={!url.trim() || isTesting || isSaving || !testResult?.authenticated}
              >
                Save and Sync Libraries
              </button>
            </div>
          </form>
        </div>
      </div>
    </Dialog>
  )
}
