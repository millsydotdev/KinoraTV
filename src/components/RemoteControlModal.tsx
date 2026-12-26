// RemoteControlModal.tsx - Wireless mobile remote control and trusted device management hub.
// Shows the pairing PIN, QR code, local Wi-Fi URL, connected devices, and audit log.
// Strictly adheres to project typography standards: zero em-dashes across all code and comments.

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useFocusTrap } from '../lib/useFocusTrap'
import { Icon } from './Icon'
import { useCheckedClipboardWrite } from '../lib/useCheckedClipboardWrite'
import {
  getRemoteServerStatus,
  inNativeShell,
  startRemoteServer,
  stopRemoteServer,
  getTrustedDevices,
  revokeTrustedDevice,
  renameTrustedDevice,
  getAuditLog,
  type RemoteServerStatus,
  type TrustedDevice,
  type AuditedAction,
} from '../lib/native'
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
  useFocusTrap(dialogRef, true)
  const [status, setStatus] = useState<RemoteServerStatus | null>(null)
  const [checkingStatus, setCheckingStatus] = useState(nativeAvailable)
  const readGeneration = useRef(0)
  const deviceReadGeneration = useRef(0)
  const auditReadGeneration = useRef(0)
  // Do not expose an old actionable device card after a failed or pending read.
  const [deviceRead, setDeviceRead] = useState<RemoteRead<TrustedDevice>>({ status: 'pending' })
  const [auditRead, setAuditRead] = useState<RemoteRead<AuditedAction>>({ status: 'pending' })
  const devices = deviceRead.status === 'ready' ? deviceRead.value : []
  const auditLog = auditRead.status === 'ready' ? auditRead.value : []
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

  // Each stream is independently settled; a refused audit must not hide a
  // successful device read, and old responses cannot replace a newer read.
  useEffect(() => {
    if (!nativeAvailable) return
    const generation = ++readGeneration.current
    void readDevices(generation)
    void readAudit(generation)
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
  }, [nativeAvailable, readDevices, readAudit])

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
                        <td role="cell" style={{ color: a.status === 'success' || a.status === 'dispatched' ? '#10b981' : '#f59e0b' }}>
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
