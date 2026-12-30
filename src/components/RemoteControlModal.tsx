// RemoteControlModal.tsx - Wireless mobile remote control and trusted device management hub.
// Shows the pairing PIN, QR code, local Wi-Fi URL, connected devices, and audit log.
// Strictly adheres to project typography standards: zero em-dashes across all code and comments.

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useFocusTrap } from '../lib/useFocusTrap'
import { Icon } from './Icon'
import { useCheckedClipboardWrite } from '../lib/useCheckedClipboardWrite'
import {
  bindClientSyncDeviceProfile,
  bootstrapClientSyncProfileAuthority,
  getClientSyncDeviceProfileBindings,
  getClientSyncProfileAuthority,
  migrateClientSyncLegacyLibrary,
  getRemoteServerStatus,
  inNativeShell,
  startRemoteServer,
  stopRemoteServer,
  getTrustedDevices,
  revokeTrustedDevice,
  renameTrustedDevice,
  refreshClientSyncOwnerProfiles,
  getAuditLog,
  type ClientSyncDeviceProfileBinding,
  type ClientSyncHostProfile,
  type ClientSyncProfileAuthorityStatus,
  type RemoteServerStatus,
  type TrustedDevice,
  type AuditedAction,
} from '../lib/native'
import { useProfiles } from '../state/profiles'
import { generateQrMatrix, qrMatrixToSvgPath } from '../lib/qrCode'
import './RemoteControlModal.css'

type RemoteRead<T> =
  | { status: 'pending' | 'unavailable' }
  | { status: 'ready'; value: T[] }

export interface RemoteControlModalProps {
  open: boolean
  onClose: () => void
}

export function RemoteControlModal({ open, onClose }: RemoteControlModalProps) {
  return open ? <RemoteControlPanel onClose={onClose} /> : null
}

function RemoteControlPanel({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const nativeAvailable = inNativeShell()
  const { profiles, activeProfile } = useProfiles()
  const profileSnapshot = useMemo<ClientSyncHostProfile[]>(() => profiles.map(profile => ({
    id: profile.id, createdAt: profile.createdAt,
  })), [profiles])
  useFocusTrap(dialogRef, true)
  const [status, setStatus] = useState<RemoteServerStatus | null>(null)
  const [checkingStatus, setCheckingStatus] = useState(nativeAvailable)
  const readGeneration = useRef(0)
  const deviceReadGeneration = useRef(0)
  const auditReadGeneration = useRef(0)
  // Do not expose an old actionable device card after a failed or pending read.
  const [deviceRead, setDeviceRead] = useState<RemoteRead<TrustedDevice>>({ status: 'pending' })
  const [auditRead, setAuditRead] = useState<RemoteRead<AuditedAction>>({ status: 'pending' })
  const [profileAuthorityRead, setProfileAuthorityRead] = useState<
    | {status:'pending'}
    | {status:'unavailable'}
    | {status:'ready';authority:ClientSyncProfileAuthorityStatus;bindings:ClientSyncDeviceProfileBinding[]}
  >({status:'pending'})
  const [ownerPin, setOwnerPin] = useState('')
  const [ownerPinConfirm, setOwnerPinConfirm] = useState('')
  const [ownerConsent, setOwnerConsent] = useState(false)
  const [legacyMigrationConsent, setLegacyMigrationConsent] = useState(false)
  const [legacyMigrationProfileId, setLegacyMigrationProfileId] = useState('')
  const [bindingSelection, setBindingSelection] = useState<Record<string,string>>({})
  const devices = deviceRead.status === 'ready' ? deviceRead.value : []
  const auditLog = auditRead.status === 'ready' ? auditRead.value : []
  const profileAuthorityMatches = profileAuthorityRead.status === 'ready' &&
    profileAuthorityRead.authority.profiles.length === profileSnapshot.length &&
    profileAuthorityRead.authority.profiles.every((saved, index) =>
      saved.id === profileSnapshot[index]?.id && saved.createdAt === profileSnapshot[index]?.createdAt)
  const mutationOwner = useRef(false)
  const [deviceMutationPending, setDeviceMutationPending] = useState(false)
  const [activeTab, setActiveTab] = useState<'pairing' | 'devices' | 'audit'>('pairing')
  const [operationError, setOperationError] = useState('')
  const [loading, setLoading] = useState(false)
  const [editingDeviceId, setEditingDeviceId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState('')
  const urlCopy = useCheckedClipboardWrite({
    text: status?.serverUrl, scope: status, enabled: nativeAvailable && !!status?.running && activeTab === 'pairing' && !checkingStatus && !loading,
  })
  const { copy: copyUrl, retire: retireCopy, status: clipboardStatus, available: copyAvailable } = urlCopy
  const copied = clipboardStatus === 'copied'
  const copyFailed = clipboardStatus === 'denied'
  const copyPending = clipboardStatus === 'pending'
  const copyBlocked = clipboardStatus === 'blocked'
  const closeModal = () => { retireCopy(); onClose() }


  const readDevices = useCallback(async (generation: number) => {
    const operation = ++deviceReadGeneration.current
    const current = () => generation === readGeneration.current && operation === deviceReadGeneration.current
    setDeviceRead({ status: 'pending' })
    // A fresh list could have changed trust; require a new selection after it arrives.
    setEditingDeviceId(null)
    setEditingName('')
    try {
      const value = await getTrustedDevices(true)
      if (current()) setDeviceRead({ status: 'ready', value })
    } catch {
      if (current()) setDeviceRead({ status: 'unavailable' })
    }
  }, [])

  const readAudit = useCallback(async (generation: number) => {
    const operation = ++auditReadGeneration.current
    const current = () => generation === readGeneration.current && operation === auditReadGeneration.current
    setAuditRead({ status: 'pending' })
    try {
      const value = await getAuditLog(true)
      if (current()) setAuditRead({ status: 'ready', value })
    } catch {
      if (current()) setAuditRead({ status: 'unavailable' })
    }
  }, [])

  const readProfileAuthority = useCallback(async (generation: number) => {
    setProfileAuthorityRead({status:'pending'})
    try {
      const [authority, bindings] = await Promise.all([
        getClientSyncProfileAuthority(), getClientSyncDeviceProfileBindings(),
      ])
      if (generation !== readGeneration.current || !authority) return
      setProfileAuthorityRead({status:'ready', authority, bindings})
    } catch {
      if (generation === readGeneration.current) setProfileAuthorityRead({status:'unavailable'})
    }
  }, [])

  // Each stream is independently settled; a refused audit must not hide a
  // successful device read, and old responses cannot replace a newer read.
  useEffect(() => {
    if (!nativeAvailable) return
    const generation = ++readGeneration.current
    void readDevices(generation)
    void readAudit(generation)
    void readProfileAuthority(generation)
    void getRemoteServerStatus().catch(() => null).then((res) => {
      if (generation !== readGeneration.current) return
      setStatus(res)
      setOperationError(res ? '' : 'Could not read remote server status.')
      setCheckingStatus(false)
    })
    return () => {
      readGeneration.current++
      deviceReadGeneration.current++
      auditReadGeneration.current++
    }
  }, [nativeAvailable, readDevices, readAudit, readProfileAuthority])

  const refreshProfileAuthority = async () => {
    const generation = readGeneration.current
    if (profileAuthorityRead.status !== 'ready' || !profileAuthorityRead.authority.available) {
      setOperationError('Native profile protection is unavailable. The profile list was not changed.')
      return
    }
    setDeviceMutationPending(true)
    setOperationError('')
    try {
      if (profileAuthorityRead.status !== 'ready') throw new Error('profile authority unavailable')
      const authority = await refreshClientSyncOwnerProfiles(profileSnapshot, profileAuthorityRead.authority.generation, ownerPin)
      const bindings = await getClientSyncDeviceProfileBindings()
      if (generation === readGeneration.current) {
        setProfileAuthorityRead({status:'ready', authority, bindings})
        setOwnerPin('')
        setOperationError('')
      }
    } catch {
      if (generation === readGeneration.current) setOperationError('Could not confirm the current household profile list. Check the owner PIN and try again.')
    } finally {
      if (generation === readGeneration.current) setDeviceMutationPending(false)
    }
  }

  const bootstrapProfileAuthority = async () => {
    const generation = readGeneration.current
    if (!ownerConsent || profileAuthorityRead.status !== 'ready' || !profileAuthorityRead.authority.available || profileAuthorityRead.authority.configured) return
    setDeviceMutationPending(true)
    setOperationError('')
    try {
      const authority = await bootstrapClientSyncProfileAuthority(profileSnapshot, ownerPin, ownerPinConfirm)
      if (generation === readGeneration.current) {
        setProfileAuthorityRead({status:'ready', authority, bindings:[]})
        setOwnerPin('')
        setOwnerPinConfirm('')
        setOwnerConsent(false)
        setOperationError('')
      }
    } catch {
      if (generation === readGeneration.current) setOperationError('Could not set up native profile protection. Confirm the new owner PIN and try again.')
    } finally {
      if (generation === readGeneration.current) setDeviceMutationPending(false)
    }
  }

  const bindDeviceProfile = async (deviceId: string) => {
    const generation = readGeneration.current
    if (profileAuthorityRead.status !== 'ready' || !profileAuthorityRead.authority.available) {
      setOperationError('Native profile protection is unavailable. No device binding was changed.')
      return
    }
    const profileId = bindingSelection[deviceId] ?? activeProfile.id
    const prior = profileAuthorityRead.status === 'ready'
      ? profileAuthorityRead.bindings.find(binding => binding.deviceId === deviceId) : undefined
    setDeviceMutationPending(true)
    setOperationError('')
    try {
      await bindClientSyncDeviceProfile(
        profileSnapshot, deviceId, profileId,
        profileAuthorityRead.authority.generation, prior?.epoch ?? null, ownerPin,
      )
      const [authority, bindings] = await Promise.all([
        getClientSyncProfileAuthority(), getClientSyncDeviceProfileBindings(),
      ])
      if (generation === readGeneration.current && authority) {
        setProfileAuthorityRead({status:'ready', authority, bindings})
        setOwnerPin('')
        setOperationError('')
      }
    } catch {
      if (generation === readGeneration.current) setOperationError('Could not bind this device. Check the owner PIN, device status, and current profile list.')
    } finally {
      if (generation === readGeneration.current) setDeviceMutationPending(false)
    }
  }

  const migrateLegacyLibrary = async () => {
    const generation = readGeneration.current
    const profileId = legacyMigrationProfileId || activeProfile.id
    if (profileAuthorityRead.status !== 'ready' || !profileAuthorityRead.authority.available) {
      setOperationError('Native profile protection is unavailable. Retained data was not copied.')
      return
    }
    const selectedProfile = profileSnapshot.find(profile => profile.id === profileId)
    if (!selectedProfile) {
      setOperationError('The selected profile is no longer available. Retained data was not copied.')
      return
    }
    setDeviceMutationPending(true)
    setOperationError('')
    try {
      const authority = await migrateClientSyncLegacyLibrary(
        ownerPin, selectedProfile.id, selectedProfile.createdAt, profileAuthorityRead.authority.generation,
      )
      const bindings = await getClientSyncDeviceProfileBindings()
      if (generation === readGeneration.current) {
        setProfileAuthorityRead({status:'ready', authority, bindings})
        setOwnerPin('')
        setLegacyMigrationConsent(false)
      }
    } catch {
      if (generation === readGeneration.current) setOperationError('Could not copy the retained data. Confirm the owner PIN and selected profile; existing data will remain unchanged on failure.')
    } finally {
      if (generation === readGeneration.current) setDeviceMutationPending(false)
    }
  }

  // Generate QR code SVG
  const qrSvgData = useMemo(() => {
    if (!status || !status.serverUrl) return null
    try {
      const payload = new URLSearchParams({
        server: status.serverUrl,
        fingerprint: status.tlsFingerprint,
        pin: status.pairingPin,
      })
      const matrix = generateQrMatrix(`kinora://pair?${payload.toString()}`)
      const cellSize = 6
      const path = qrMatrixToSvgPath(matrix, cellSize)
      const totalSize = matrix.size * cellSize
      return { path, totalSize }
    } catch (e) {
      console.error('Failed to generate QR code:', e)
      return null
    }
  }, [status?.serverUrl, status?.tlsFingerprint, status?.pairingPin])

  const handleToggleRunning = async () => {
    if (!status) return
    retireCopy()
    setLoading(true)
    setOperationError('')
    try {
      if (status.running) {
        if (await stopRemoteServer()) setStatus({ ...status, running: false, connectedClients: 0 })
        else setOperationError('Could not stop the remote server.')
      } else {
        const next = await startRemoteServer(status.port, status.pairingPin)
        if (next?.running) setStatus(next)
        else setOperationError('Could not start the remote server.')
      }
    } finally {
      setLoading(false)
    }
  }

  const handleRegeneratePin = async () => {
    if (!status) return
    retireCopy()
    setLoading(true)
    setOperationError('')
    try {
      const newPin = Math.floor(100000 + Math.random() * 900000).toString()
      if (!(await stopRemoteServer())) {
        setOperationError('Could not stop the remote server to change its PIN.')
        return
      }
      setStatus({ ...status, running: false, connectedClients: 0 })
      const next = await startRemoteServer(status.port, newPin)
      if (next?.running) setStatus(next)
      else setOperationError('Could not restart the remote server with the new PIN.')
    } finally {
      setLoading(false)
    }
  }

  const handleRefreshData = async () => {
    if (loading || checkingStatus || mutationOwner.current) return
    const generation = ++readGeneration.current
    // Pairing details require a current status receipt, not a previously known PIN or address.
    setCheckingStatus(true)
    setStatus(null)
    setOperationError('')
    retireCopy()
    void readDevices(generation)
    void readAudit(generation)
    const res = await getRemoteServerStatus().catch(() => null)
    if (generation !== readGeneration.current) return
    setStatus(res)
    setOperationError(res ? '' : 'Could not read remote server status.')
    setCheckingStatus(false)
  }

  const handleCopyUrl = () => { void copyUrl() }

  const handleRevokeDevice = async (deviceId: string) => {
    if (mutationOwner.current || deviceRead.status !== 'ready' || !devices.some((d) => d.id === deviceId && !d.revoked)) return
    mutationOwner.current = true
    setDeviceMutationPending(true)
    const generation = readGeneration.current
    try {
      const ok = await revokeTrustedDevice(deviceId)
      if (generation !== readGeneration.current) return
      if (ok) {
        setDeviceRead((current) => current.status === 'ready' ? { status: 'ready', value: current.value.map((d) => d.id === deviceId ? { ...d, revoked: true } : d) } : current)
        void readAudit(generation)
      }
    } finally {
      mutationOwner.current = false
      if (generation === readGeneration.current) setDeviceMutationPending(false)
    }
  }

  const handleStartRename = (dev: TrustedDevice) => {
    setEditingDeviceId(dev.id)
    setEditingName(dev.name)
  }

  const handleSaveRename = async (deviceId: string) => {
    const trimmed = editingName.trim()
    if (!trimmed || mutationOwner.current || deviceRead.status !== 'ready' || !devices.some((d) => d.id === deviceId && !d.revoked)) return
    mutationOwner.current = true
    setDeviceMutationPending(true)
    const generation = readGeneration.current
    try {
      const ok = await renameTrustedDevice(deviceId, trimmed)
      if (generation !== readGeneration.current) return
      if (ok) {
        setDeviceRead((current) => current.status === 'ready' ? { status: 'ready', value: current.value.map((d) => d.id === deviceId ? { ...d, name: trimmed } : d) } : current)
      }
      setEditingDeviceId(null)
      setEditingName('')
    } finally {
      mutationOwner.current = false
      if (generation === readGeneration.current) setDeviceMutationPending(false)
    }
  }

  const isRunning = status?.running ?? false
  const activeDevices = devices.filter((d) => !d.revoked)
  const clientCount = status?.connectedClients
  const statusLabel = checkingStatus ? 'Checking remote server status…' : !status ? 'Server status unavailable' : isRunning ? 'Server Online' : 'Server Stopped'

  return (
    <div className="remote-modal-backdrop" ref={dialogRef} onClick={closeModal} role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className="remote-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="remote-modal-header">
          <div className="remote-modal-title">
            <Icon name="remote" size={20} />
            <span id={titleId}>Wireless Remote Control & Connected Devices</span>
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

        {!nativeAvailable ? (
          <div className="remote-modal-body">
            <div className="remote-status-banner" role="status">Desktop app required</div>
            <p>Open the Kinora desktop app to start a remote server or manage paired devices. This browser can still play and browse media.</p>
          </div>
        ) : (
          <>
        <nav className="remote-tab-bar" aria-label="Remote control sections">
          <button
            type="button"
            className={`remote-tab-btn ${activeTab === 'pairing' ? 'active' : ''}`}
            aria-pressed={activeTab === 'pairing'}
            onClick={() => { retireCopy(); setActiveTab('pairing') }}
          >
            Pairing & QR Code
          </button>
          <button
            type="button"
            className={`remote-tab-btn ${activeTab === 'devices' ? 'active' : ''}`}
            aria-pressed={activeTab === 'devices'}
            onClick={() => { retireCopy(); setActiveTab('devices') }}
          >
            Trusted Devices{deviceRead.status === 'ready' ? ` (${activeDevices.length})` : ''}
          </button>
          <button
            type="button"
            className={`remote-tab-btn ${activeTab === 'audit' ? 'active' : ''}`}
            aria-pressed={activeTab === 'audit'}
            onClick={() => { retireCopy(); setActiveTab('audit') }}
          >
            Audit Log
          </button>
        </nav>

        <div className="remote-modal-body">
          <div className="remote-status-banner" role="status">
            <div className="remote-status-indicator">
              <span className={`status-dot ${isRunning ? 'online' : ''}`} />
              <span>{statusLabel}</span>
              {isRunning && status && (
                <span style={{ color: 'var(--text-muted)' }}>: port {status.port}</span>
              )}
            </div>
            {clientCount !== undefined && (
              <div className="remote-clients-badge">
                {clientCount === 1 ? '1 client connected' : `${clientCount} clients connected`}
              </div>
            )}
          </div>
          {operationError && <div role="alert">{operationError}</div>}

          {activeTab === 'pairing' ? (
            <>
              {isRunning && status ? (
                <div className="remote-pairing-section">
                  <div className="remote-qr-container" title="Scan with Kinora Remote to pair">
                    {qrSvgData ? (
                      <svg
                        viewBox={`0 0 ${qrSvgData.totalSize} ${qrSvgData.totalSize}`}
                        shapeRendering="crispEdges"
                      >
                        <path d={qrSvgData.path} fill="#0d0f14" />
                      </svg>
                    ) : (
                      <Icon name="radar" size={48} />
                    )}
                  </div>

                  <div className="remote-details-column">
                    <div className="remote-pin-block">
                      <span className="remote-pin-label">Pairing PIN</span>
                      <span className="remote-pin-display">{status.pairingPin}</span>
                    </div>

                    <div className="remote-url-block">
                      <span className="remote-pin-label">Browser Address</span>
                      <div className="remote-url-input-wrap">
                        <input
                          type="text"
                          className="remote-url-input"
                          aria-label="Browser address"
                          value={status.serverUrl}
                          readOnly
                        />
                        <button
                          type="button"
                          className="btn btn-ghost btn-small"
                          onClick={handleCopyUrl}
                          disabled={!copyAvailable || copyPending || copyBlocked || checkingStatus || loading}
                          aria-busy={copyPending}
                          title="Copy URL"
                        >
                          <Icon name={copied ? 'checkCircle' : 'copy'} size={14} />
                          {copyBlocked ? 'Clipboard busy (wait)' : copyPending ? 'Copying…' : copied ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                      {copyFailed && <span role="status">Clipboard access unavailable</span>}
                      {!copyAvailable && !checkingStatus && !loading && <span role="status">Copy unavailable until the active profile is confirmed.</span>}
                    </div>
                    <div className="remote-url-block">
                      <span className="remote-pin-label">TLS SHA-256 Fingerprint</span>
                      <code style={{ overflowWrap: 'anywhere', userSelect: 'all' }}>{status.tlsFingerprint}</code>
                    </div>
                  </div>
                </div>
              ) : (
                <div style={{ textAlign: 'center', padding: '1.5rem', color: 'var(--text-muted)' }}>
                  {status ? 'Server is currently inactive. Click Start Server below to enable remote access and device pairing.'
                    : checkingStatus ? 'Pairing details appear after the server is verified.'
                      : 'Refresh to check whether pairing is available.'}
                </div>
              )}

              {isRunning && (
                <div className="remote-instructions">
                  <ol>
                    <li>Ensure your smartphone, tablet, or AI agent is on the same local Wi-Fi.</li>
                    <li>Scan the code in Kinora Remote, or open the address in the browser remote.</li>
                    <li>In Kinora Remote, compare the fingerprint before confirming pairing.</li>
                  </ol>
                </div>
              )}
            </>
          ) : activeTab === 'devices' ? (
            <div className="remote-devices-list">
              {nativeAvailable && (
                <section className="remote-profile-security" aria-labelledby="client-sync-owner-title">
                  <h3 id="client-sync-owner-title">Personal library access</h3>
                  {profileAuthorityRead.status === 'pending' ? (
                    <p role="status">Checking native profile protection…</p>
                  ) : profileAuthorityRead.status === 'unavailable' ? (
                    <p role="alert">Native profile protection is unavailable. Personal library sync stays disabled.</p>
                  ) : !profileAuthorityRead.authority.available ? (
                    <div className="remote-profile-warning" role="alert">This platform or native storage cannot durably protect profile data. Personal sync stays disabled here.</div>
                  ) : !profileAuthorityRead.authority.configured ? (
                    <>
                      <p>Set a new owner PIN to protect personal data on paired devices. Existing server data remains unchanged and is not assigned automatically.</p>
                      <label>
                        New owner PIN
                        <input className="remote-url-input" type="password" inputMode="numeric" autoComplete="new-password" value={ownerPin}
                          onChange={event => setOwnerPin(event.target.value)} aria-label="New native owner PIN" />
                      </label>
                      <label>
                        Confirm owner PIN
                        <input className="remote-url-input" type="password" inputMode="numeric" autoComplete="new-password" value={ownerPinConfirm}
                          onChange={event => setOwnerPinConfirm(event.target.value)} aria-label="Confirm native owner PIN" />
                      </label>
                      <label>
                        <input type="checkbox" checked={ownerConsent} onChange={event => setOwnerConsent(event.target.checked)} />
                        I am the household owner. Import the current profile identities for owner-approved device access.
                      </label>
                      <button type="button" className="btn btn-primary btn-small" disabled={!ownerConsent || !ownerPin || !ownerPinConfirm || deviceMutationPending}
                        onClick={() => void bootstrapProfileAuthority()}>
                        Set up native profile protection
                      </button>
                    </>
                  ) : (
                    <>
                      <p>Native owner protection is set. A device can receive personal data only after an owner PIN confirms its profile binding.</p>
                      <label>
                        Owner PIN
                        <input className="remote-url-input" type="password" inputMode="numeric" autoComplete="current-password" value={ownerPin}
                          onChange={event => setOwnerPin(event.target.value)} aria-label="Native owner PIN" />
                      </label>
                      {!profileAuthorityMatches ? (
                        <div>
                          <p role="status">The current household profile list needs owner confirmation before it can authorize a device.</p>
                          <button type="button" className="btn btn-ghost btn-small" disabled={!ownerPin || deviceMutationPending}
                            onClick={() => void refreshProfileAuthority()}>
                            Confirm current profile list
                          </button>
                        </div>
                      ) : null}
                      <p>Legacy singleton library data is preserved. Rebinding requires the owner PIN and never imports that data into a profile.</p>
                      {profileAuthorityRead.authority.legacyLibraryAvailable && profileAuthorityMatches && (
                        <div className="remote-profile-migration">
                          <p>Old server sync data is available. It can be copied once to one profile after the owner confirms where it belongs. The old copy is retained.</p>
                          <label htmlFor="legacy-migration-profile">Copy old server data to</label>
                          <select id="legacy-migration-profile" value={legacyMigrationProfileId || activeProfile.id}
                            onChange={event => setLegacyMigrationProfileId(event.target.value)}>
                            {profiles.map(profile => <option key={`${profile.id}:${profile.createdAt}`} value={profile.id}>{profile.name}</option>)}
                          </select>
                          <label>
                            <input type="checkbox" checked={legacyMigrationConsent}
                              onChange={event => setLegacyMigrationConsent(event.target.checked)} />
                            I confirm this old personal sync data belongs to the selected profile.
                          </label>
                          <button type="button" className="btn btn-ghost btn-small"
                            disabled={!ownerPin || !legacyMigrationConsent || deviceMutationPending || profiles.length === 0}
                            onClick={() => void migrateLegacyLibrary()}>
                            Copy legacy sync data
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </section>
              )}
              {deviceRead.status === 'pending' ? (
                <p className="remote-read-feedback" role="status">Checking trusted devices…</p>
              ) : deviceRead.status === 'unavailable' ? (
                <p className="remote-read-feedback" role="alert">Could not read trusted devices. The current trusted device list is unavailable. Select Refresh to try again.</p>
              ) : devices.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '2rem 1rem', color: 'var(--text-muted)' }}>
                  No trusted devices are paired. Scan the code with Kinora Remote to pair a phone or tablet.
                </div>
              ) : (
                devices.map((dev) => (
                  <div key={dev.id} className="device-item-card">
                    <div className="device-info-left">
                      <div className="device-name-row">
                        {editingDeviceId === dev.id ? (
                          <input
                            type="text"
                            className="remote-url-input remote-device-name-input"
                            aria-label="New device name"
                            disabled={deviceMutationPending}
                            value={editingName}
                            onChange={(e) => setEditingName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void handleSaveRename(dev.id)
                              if (e.key === 'Escape') setEditingDeviceId(null)
                            }}
                            autoFocus
                          />
                        ) : (
                          <span>{dev.name}</span>
                        )}
                        <span className="device-badge">{dev.deviceType}</span>
                        {dev.revoked && <span style={{ color: '#ef4444', fontSize: '0.75rem' }}>(Revoked)</span>}
                      </div>
                      <div className="device-meta-row">
                        <span>IP: {dev.ipAddress || 'LAN'}</span> &bull;{' '}
                        <span>Capabilities: {dev.capabilities.join(', ')}</span>
                      </div>
                      {!dev.revoked && dev.capabilities.includes('clientSync') && profileAuthorityRead.status === 'ready' && profileAuthorityRead.authority.configured && (
                        <div className="remote-device-profile-binding">
                          <label htmlFor={`profile-binding-${dev.id}`}>Personal data profile</label>
                          <select id={`profile-binding-${dev.id}`} value={bindingSelection[dev.id] ??
                            profileAuthorityRead.bindings.find(binding => binding.deviceId === dev.id)?.profileId ?? activeProfile.id}
                            onChange={event => setBindingSelection(current => ({...current, [dev.id]:event.target.value}))}>
                            {profiles.map(profile => <option key={`${profile.id}:${profile.createdAt}`} value={profile.id}>{profile.name}</option>)}
                          </select>
                          <button type="button" className="btn btn-primary btn-small" disabled={!ownerPin || deviceMutationPending || profiles.length === 0}
                            onClick={() => void bindDeviceProfile(dev.id)}>
                            Bind personal data
                          </button>
                          {(() => {
                            const binding = profileAuthorityRead.bindings.find(row => row.deviceId === dev.id)
                            const bound = binding && profiles.find(profile => profile.id === binding.profileId && profile.createdAt === binding.profileCreatedAt)
                            return <span role="status">{bound ? `Currently bound to ${bound.name}` : 'No personal data profile is bound'}</span>
                          })()}
                        </div>
                      )}
                    </div>
                    {!dev.revoked && (
                      <div className="remote-device-actions">
                        {editingDeviceId === dev.id ? (
                          <>
                            <button
                              type="button"
                              className="btn btn-primary btn-small"
                              onClick={() => void handleSaveRename(dev.id)}
                              disabled={deviceMutationPending}
                              title="Save device name"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-small"
                              onClick={() => setEditingDeviceId(null)}
                              disabled={deviceMutationPending}
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="btn btn-ghost btn-small"
                              onClick={() => handleStartRename(dev)}
                              disabled={deviceMutationPending}
                              title="Rename device"
                            >
                              Rename
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-small"
                              onClick={() => handleRevokeDevice(dev.id)}
                              disabled={deviceMutationPending}
                              style={{ color: '#ef4444' }}
                              title="Revoke device access"
                            >
                              Revoke
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          ) : (
            <div className="remote-audit-container">
              {auditRead.status === 'pending' ? (
                <p className="remote-read-feedback" role="status">Checking audit log…</p>
              ) : auditRead.status === 'unavailable' ? (
                <p className="remote-read-feedback" role="alert">Could not read audit log. Recent actions are unavailable. Select Refresh to try again.</p>
              ) : auditLog.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '2rem 1rem', color: 'var(--text-muted)' }}>
                  No audit actions recorded in this session.
                </div>
              ) : (
                <table className="audit-table" role="table" aria-label="Recent remote audit actions">
                  <thead role="rowgroup">
                    <tr role="row">
                      <th role="columnheader" scope="col">Time</th>
                      <th role="columnheader" scope="col">Device</th>
                      <th role="columnheader" scope="col">Action</th>
                      <th role="columnheader" scope="col">Status</th>
                    </tr>
                  </thead>
                  <tbody role="rowgroup">
                    {auditLog.slice(-15).reverse().map((a) => (
                      <tr key={a.id} role="row">
                        <td role="cell"><span className="audit-cell-label" aria-hidden="true">Time</span><span className="audit-cell-value">{new Date(a.timestamp * 1000).toLocaleTimeString()}</span></td>
                        <td role="cell"><span className="audit-cell-label" aria-hidden="true">Device</span><span className="audit-cell-value">{a.deviceName}</span></td>
                        <td role="cell"><span className="audit-cell-label" aria-hidden="true">Action</span><span className="audit-cell-value">{a.action}</span></td>
                        <td role="cell" style={{ color: a.status === 'success' ? '#10b981' : '#f59e0b' }}>
                          <span className="audit-cell-label" aria-hidden="true">Status</span><span className="audit-cell-value">{a.status}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>

        <div className="remote-modal-footer">
          <div className="remote-footer-actions">
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={handleRegeneratePin}
              disabled={loading || !isRunning}
            >
              <Icon name="refresh" size={14} />
              New PIN
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={handleRefreshData}
              disabled={loading || checkingStatus || deviceMutationPending}
              title="Refresh server status, connected devices and audit log"
            >
              Refresh
            </button>
          </div>

          {status && (
            <button
              type="button"
              className={`btn ${isRunning ? 'btn-ghost' : 'btn-primary'} btn-small`}
              onClick={handleToggleRunning}
              disabled={loading || checkingStatus}
            >
              <Icon name={isRunning ? 'eyeOff' : 'wifi'} size={14} />
              {isRunning ? 'Stop Server' : 'Start Server'}
            </button>
          )}
        </div>
          </>
        )}
      </div>
    </div>
  )
}
