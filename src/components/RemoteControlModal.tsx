// RemoteControlModal.tsx - Wireless mobile remote control and trusted device management hub.
// Shows the pairing PIN, QR code, local Wi-Fi URL, connected devices, and audit log.
// Strictly adheres to project typography standards: zero em-dashes across all code and comments.

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useFocusTrap } from '../lib/useFocusTrap'
import { Icon } from './Icon'
import { writeClipboardText } from '../lib/clipboard'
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
  const [devices, setDevices] = useState<TrustedDevice[]>([])
  const [auditLog, setAuditLog] = useState<AuditedAction[]>([])
  const [activeTab, setActiveTab] = useState<'pairing' | 'devices' | 'audit'>('pairing')
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  const [operationError, setOperationError] = useState('')
  const [loading, setLoading] = useState(false)
  const [editingDeviceId, setEditingDeviceId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState('')

  // Load status and data on open
  useEffect(() => {
    if (!nativeAvailable) return
    let active = true
    const generation = ++readGeneration.current
    const current = () => active && generation === readGeneration.current

    async function load() {
      const res = await getRemoteServerStatus().catch(() => null)
      if (!current()) return
      setStatus(res)
      setOperationError(res ? '' : 'Could not read remote server status.')
      setCheckingStatus(false)

      const devList = await getTrustedDevices()
      if (!current()) return
      setDevices(devList)

      const audits = await getAuditLog()
      if (current()) setAuditLog(audits)
    }

    load()
    return () => {
      active = false
      readGeneration.current++
    }
  }, [nativeAvailable])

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
    if (loading || checkingStatus) return
    const generation = ++readGeneration.current
    // Pairing details require a current status receipt, not a previously known PIN or address.
    setCheckingStatus(true)
    setStatus(null)
    setOperationError('')
    setCopied(false)
    setCopyFailed(false)
    const extra = Promise.allSettled([getTrustedDevices(), getAuditLog()] as const)
    const res = await getRemoteServerStatus().catch(() => null)
    if (generation !== readGeneration.current) return
    setStatus(res)
    setOperationError(res ? '' : 'Could not read remote server status.')
    setCheckingStatus(false)
    const [deviceResult, auditResult] = await extra
    if (generation !== readGeneration.current) return
    if (deviceResult.status === 'fulfilled') setDevices(deviceResult.value)
    if (auditResult.status === 'fulfilled') setAuditLog(auditResult.value)
  }

  const handleCopyUrl = async () => {
    if (!status?.serverUrl) return
    const success = await writeClipboardText(status.serverUrl)
    setCopied(success)
    setCopyFailed(!success)
    if (success) setTimeout(() => setCopied(false), 2000)
  }

  const handleRevokeDevice = async (deviceId: string) => {
    const ok = await revokeTrustedDevice(deviceId)
    if (ok) {
      setDevices(devices.map((d) => (d.id === deviceId ? { ...d, revoked: true } : d)))
      const audits = await getAuditLog()
      setAuditLog(audits)
    }
  }

  const handleStartRename = (dev: TrustedDevice) => {
    setEditingDeviceId(dev.id)
    setEditingName(dev.name)
  }

  const handleSaveRename = async (deviceId: string) => {
    const trimmed = editingName.trim()
    if (!trimmed) return
    const ok = await renameTrustedDevice(deviceId, trimmed)
    if (ok) {
      setDevices(devices.map((d) => (d.id === deviceId ? { ...d, name: trimmed } : d)))
    }
    setEditingDeviceId(null)
    setEditingName('')
  }

  const isRunning = status?.running ?? false
  const activeDevices = devices.filter((d) => !d.revoked)
  const clientCount = status?.connectedClients
  const statusLabel = checkingStatus ? 'Checking remote server status…' : !status ? 'Server status unavailable' : isRunning ? 'Server Online' : 'Server Stopped'

  return (
    <div className="remote-modal-backdrop" ref={dialogRef} onClick={onClose} role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className="remote-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="remote-modal-header">
          <div className="remote-modal-title">
            <Icon name="remote" size={20} />
            <span id={titleId}>Wireless Remote Control & Connected Devices</span>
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

        {!nativeAvailable ? (
          <div className="remote-modal-body">
            <div className="remote-status-banner" role="status">Desktop app required</div>
            <p>Open the Kinora desktop app to start a remote server or manage paired devices. This browser can still play and browse media.</p>
          </div>
        ) : (
          <>
        <nav className="remote-tab-bar">
          <button
            type="button"
            className={`remote-tab-btn ${activeTab === 'pairing' ? 'active' : ''}`}
            onClick={() => setActiveTab('pairing')}
          >
            Pairing & QR Code
          </button>
          <button
            type="button"
            className={`remote-tab-btn ${activeTab === 'devices' ? 'active' : ''}`}
            onClick={() => setActiveTab('devices')}
          >
            Trusted Devices ({activeDevices.length})
          </button>
          <button
            type="button"
            className={`remote-tab-btn ${activeTab === 'audit' ? 'active' : ''}`}
            onClick={() => setActiveTab('audit')}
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
                          value={status.serverUrl}
                          readOnly
                        />
                        <button
                          type="button"
                          className="btn btn-ghost btn-small"
                          onClick={handleCopyUrl}
                          title="Copy URL"
                        >
                          <Icon name={copied ? 'checkCircle' : 'copy'} size={14} />
                          {copied ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                      {copyFailed && <span role="status">Clipboard access unavailable</span>}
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
              {devices.length === 0 ? (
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
                            className="remote-url-input"
                            aria-label="New device name"
                            value={editingName}
                            onChange={(e) => setEditingName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void handleSaveRename(dev.id)
                              if (e.key === 'Escape') setEditingDeviceId(null)
                            }}
                            style={{ maxWidth: '180px', padding: '4px 8px', fontSize: '0.85rem' }}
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
                      <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                        {editingDeviceId === dev.id ? (
                          <>
                            <button
                              type="button"
                              className="btn btn-primary btn-small"
                              onClick={() => void handleSaveRename(dev.id)}
                              title="Save device name"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-small"
                              onClick={() => setEditingDeviceId(null)}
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
                              title="Rename device"
                            >
                              Rename
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-small"
                              onClick={() => handleRevokeDevice(dev.id)}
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
              {auditLog.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '2rem 1rem', color: 'var(--text-muted)' }}>
                  No audit actions recorded in this session.
                </div>
              ) : (
                <table className="audit-table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Device</th>
                      <th>Action</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {auditLog.slice(-15).reverse().map((a) => (
                      <tr key={a.id}>
                        <td>{new Date(a.timestamp * 1000).toLocaleTimeString()}</td>
                        <td>{a.deviceName}</td>
                        <td>{a.action}</td>
                        <td style={{ color: a.status === 'success' || a.status === 'dispatched' ? '#10b981' : '#f59e0b' }}>
                          {a.status}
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
          <div style={{ display: 'flex', gap: '8px' }}>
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
              disabled={loading || checkingStatus}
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
