/**
 * SyncPlay Modal for Co-Watching and Group Playback Synchronization in Kinora.
 * Allows creating and joining watch parties with synchronized playback timing and member rosters.
 * Strictly adheres to project typography standards: zero em-dashes across all code and comments.
 */

import { useEffect, useRef, useState } from 'react'
import type { PairedControls } from '../lib/usePairedPlayback'
import { useFocusTrap } from '../lib/useFocusTrap'
import { Icon } from './Icon'
import { useCheckedClipboardWrite } from '../lib/useCheckedClipboardWrite'
import {
  syncPlayManager,
  type SyncRoom,
} from '../lib/syncPlay'
import './SyncPlayModal.css'

export interface SyncPlayModalProps {
  paired?: PairedControls | null
  open: boolean
  onClose: () => void
  mediaRef?: string
  mediaTitle?: string
  isMediaCurrent?: () => boolean
  currentPositionSec?: number
  isPlaying?: boolean
  onSeek?: (sec: number) => void
}

export function SyncPlayModal({
  paired,
  open,
  onClose,
  mediaRef = '',
  mediaTitle = '',
  isMediaCurrent,
  currentPositionSec = 0,
  isPlaying = false,
  onSeek,
}: SyncPlayModalProps) {
  const dialog = useRef<HTMLDivElement>(null)
  useFocusTrap(dialog, open)
  const [showPaired, setShowPaired] = useState(Boolean(paired?.room || paired?.busy))
  const [activeTab, setActiveTab] = useState<'create' | 'join'>('create')
  const [room, setRoom] = useState<SyncRoom | null>(() => syncPlayManager.getRoom())
  const [roomName, setRoomName] = useState('Kinora Movie Night')
  const [roomCode, setRoomCode] = useState('')
  const [userName, setUserName] = useState(() => syncPlayManager.getPeerName())
  const { copy: copyRoom, retire: retireCopy, status: clipboardStatus, available: copyAvailable } = useCheckedClipboardWrite({
    text: room?.id, scope: room?.id, enabled: open && !!room?.id,
  })
  const copied = clipboardStatus === 'copied'
  const copyFailed = clipboardStatus === 'denied'
  const copyPending = clipboardStatus === 'pending'
  const copyBlocked = clipboardStatus === 'blocked'
  const roomIdRef = useRef(room?.id)
  const closeModal = () => { retireCopy(); onClose() }

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        retireCopy()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [open, onClose, retireCopy])

  useEffect(() => {
    const unsub = syncPlayManager.subscribe((r) => {
      if (roomIdRef.current !== r?.id) { retireCopy(); roomIdRef.current = r?.id }
      setRoom(r)
    })
    return () => unsub()
  }, [retireCopy])

  if (!open) return null

  const handleCreateRoom = (e: React.FormEvent) => {
    e.preventDefault()
    if (isMediaCurrent && !isMediaCurrent()) return
    syncPlayManager.setPeerName(userName.trim() || 'Kinora Viewer')
    syncPlayManager.createRoom(roomName.trim() || 'Watch Party', {
      ref: mediaRef,
      title: mediaTitle || 'Current Video',
    })
  }

  const handleJoinRoom = (e: React.FormEvent) => {
    e.preventDefault()
    const cleanCode = roomCode.trim().toUpperCase()
    if (!cleanCode || (isMediaCurrent && !isMediaCurrent())) return
    syncPlayManager.setPeerName(userName.trim() || 'Kinora Viewer')
    syncPlayManager.joinRoom(cleanCode, {
      ref: mediaRef,
      title: mediaTitle || 'Current Video',
    })
  }

  const handleLeaveRoom = () => {
    syncPlayManager.leaveRoom()
  }

  const handleCopyCode = () => {
    if (room && syncPlayManager.getRoom()?.id === room.id && (!isMediaCurrent || isMediaCurrent())) void copyRoom()
  }

  const handleBroadcastSync = () => {
    const current = syncPlayManager.getRoom()
    if (!current || current.id !== room?.id || current.mediaRef !== mediaRef ||
        current.hostId !== syncPlayManager.getPeerId() || current.peers.length < 2 ||
        !syncPlayManager.hasLocalChannel() || (isMediaCurrent && !isMediaCurrent())) return
    syncPlayManager.sendAction(
      isPlaying ? 'PLAY' : 'PAUSE',
      currentPositionSec,
      isPlaying ? 'playing' : 'paused',
    )
    if (onSeek) {
      onSeek(currentPositionSec)
    }
  }

  return (
    <div
      ref={dialog}
      className="syncplay-backdrop"
      onClick={closeModal}
      role="dialog"
      aria-modal="true"
      aria-label="SyncPlay Co-Watching"
    >
      <div className="syncplay-modal" onClick={(e) => e.stopPropagation()}>
        <div className="syncplay-header">
          <h2 className="syncplay-title">
            <Icon name="cast" size={20} />
            SyncPlay Co-Watching
          </h2>
          <button
            type="button"
            className="syncplay-close-btn"
            onClick={closeModal}
            aria-label="Close SyncPlay dialog"
          >
            <Icon name="x" size={18} />
          </button>
        </div>

        <div className="syncplay-body">
          {!room && paired && (showPaired || paired.room || paired.busy) ? (
            <PairedRoom controls={paired} back={() => setShowPaired(false)} />
          ) : <>
          {paired && !room && (
            <button type="button" className="syncplay-action-btn" onClick={() => setShowPaired(true)}>
              Use paired devices
            </button>
          )}
          <p>SyncPlay connects Kinora windows on this device only. Open the same title in both windows.</p>
          {!syncPlayManager.hasLocalChannel() && <p role="alert">Window communication is unavailable. Other windows cannot join.</p>}
          {isMediaCurrent && !mediaRef ? (
            <p role="status">SyncPlay needs the active profile and current stream. Start playback and try again.</p>
          ) : room ? (
            /* Active Room View */
            <>
              <div className="syncplay-room-card">
                <div className="syncplay-room-header">
                  <div>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Room Code</span>
                    <div className="syncplay-room-code-badge">{room.id}</div>
                  </div>
                  <button
                    type="button"
                    className="syncplay-action-btn"
                    onClick={handleCopyCode}
                    disabled={!copyAvailable || copyPending || copyBlocked}
                    aria-busy={copyPending}
                    style={{ padding: '6px 12px', fontSize: '0.8125rem' }}
                  >
                    <Icon name={copied ? 'check' : 'layers'} size={14} />
                    {copyBlocked ? 'Clipboard busy (wait)' : copyPending ? 'Copying…' : copied ? 'Copied' : 'Copy Code'}
                  </button>
                  {copyFailed && <span role="status">Clipboard access unavailable</span>}
                  {!copyAvailable && <span role="status">Copy unavailable until the active profile is confirmed.</span>}
                </div>
                <div className="syncplay-media-title">
                  Watching: <strong>{room.mediaTitle || mediaTitle || 'Live Stream'}</strong>
                </div>
              </div>

              {!room.hostId
                ? <p role="status">Waiting for a host to confirm this room. Check the title and room code, or leave and try again.</p>
                : <h4 className="syncplay-roster-title">Room participants ({room.peers.length})</h4>}

              <div className="syncplay-roster">
                {room.peers.map((peer) => (
                  <div key={peer.id} className="syncplay-peer-item">
                    <div className="syncplay-peer-left">
                      <span
                        className={`syncplay-status-dot ${
                          peer.state === 'buffering'
                            ? 'is-buffering'
                            : peer.state === 'paused'
                            ? 'is-paused'
                            : ''
                        }`}
                        title={`Status: ${peer.state}`}
                      />
                      <span className="syncplay-peer-name">{peer.name}</span>
                    </div>
                    <span className="syncplay-peer-badge">
                      {peer.isHost ? 'Host' : 'Viewer'}
                    </span>
                  </div>
                ))}
              </div>

              <div style={{ display: 'flex', gap: '8px', marginTop: '8px' }}>
                {room.hostId === syncPlayManager.getPeerId() && <button
                  type="button"
                  className="syncplay-action-btn syncplay-primary-btn"
                  disabled={!syncPlayManager.hasLocalChannel() || room.peers.length < 2}
                  onClick={handleBroadcastSync}
                  style={{ flex: 1 }}
                >
                  <Icon name="activity" size={16} />
                  Broadcast Sync
                </button>}
                <button
                  type="button"
                  className="syncplay-action-btn syncplay-danger-btn"
                  onClick={handleLeaveRoom}
                >
                  <Icon name="trash" size={16} />
                  Leave Room
                </button>
              </div>
            </>
          ) : (
            /* Create / Join Tabs */
            <>
              <div className="syncplay-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'create'}
                  className={`syncplay-tab-btn ${activeTab === 'create' ? 'is-active' : ''}`}
                  onClick={() => setActiveTab('create')}
                >
                  Create Room
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'join'}
                  className={`syncplay-tab-btn ${activeTab === 'join' ? 'is-active' : ''}`}
                  onClick={() => setActiveTab('join')}
                >
                  Join Room
                </button>
              </div>

              <div className="syncplay-form-group">
                <label className="syncplay-label" htmlFor="syncplay-user-name">
                  Your Display Name
                </label>
                <input
                  id="syncplay-user-name"
                  type="text"
                  className="syncplay-input"
                  value={userName}
                  onChange={(e) => setUserName(e.target.value)}
                  placeholder="Your Name"
                />
              </div>

              {activeTab === 'create' ? (
                <form onSubmit={handleCreateRoom} className="syncplay-form-group">
                  <label className="syncplay-label" htmlFor="syncplay-room-name">
                    Watch Party Room Name
                  </label>
                  <input
                    id="syncplay-room-name"
                    type="text"
                    className="syncplay-input"
                    value={roomName}
                    onChange={(e) => setRoomName(e.target.value)}
                    placeholder="e.g. Sci-Fi Sunday Party"
                  />
                  <button
                    type="submit"
                    className="syncplay-action-btn syncplay-primary-btn"
                    style={{ marginTop: '8px' }}
                  >
                    <Icon name="check" size={16} />
                    Start Watch Party
                  </button>
                </form>
              ) : (
                <form onSubmit={handleJoinRoom} className="syncplay-form-group">
                  <label className="syncplay-label" htmlFor="syncplay-room-code">
                    Room Code
                  </label>
                  <input
                    id="syncplay-room-code"
                    type="text"
                    className="syncplay-input"
                    value={roomCode}
                    onChange={(e) => setRoomCode(e.target.value)}
                    placeholder="e.g. KIN-A8F-92K"
                    maxLength={11}
                  />
                  <button
                    type="submit"
                    className="syncplay-action-btn syncplay-primary-btn"
                    style={{ marginTop: '8px' }}
                  >
                    <Icon name="check" size={16} />
                    Join Watch Party
                  </button>
                </form>
              )}
            </>
          )}
          </>}
        </div>
      </div>
    </div>
  )
}

function PairedRoom({ controls, back }: {controls: PairedControls; back: () => void}) {
  const [invite, setInvite] = useState('')
  const [authorized, setAuthorized] = useState<object | null>(null)
  const consent = authorized === controls.consentOwner
  useEffect(() => { setInvite(''); setAuthorized(null) }, [controls.consentOwner])
  const { room, busy, message, offline, driftMs } = controls
  const host = room?.role === 'host'
  const disabled = busy || offline
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [room?.roomId])
  return <>
    <h3 ref={heading} tabIndex={-1}>Paired playback</h3>
    <div role="status">{offline ? 'Connection unavailable. Waiting for the server to confirm membership.' : message}</div>
    {!room ? <>
      <p>Open the same stream and edition on both paired devices. Use normal speed with repeat off. Each device must already have access.</p>
      <label><input type="checkbox" checked={consent} disabled={busy} onChange={e => setAuthorized(e.currentTarget.checked ? controls.consentOwner : null)} />
        Allow the host to control this video and share an edition fingerprint, player position and device identifier with the room until I leave or change playback.
      </label>
      <button type="button" className="syncplay-action-btn syncplay-primary-btn" disabled={busy || !consent}
        onClick={() => { setAuthorized(null); void controls.start() }}>Host paired room</button>
      <form className="syncplay-form-group" onSubmit={e => {
        e.preventDefault()
        if (consent && !busy && invite.trim()) { setAuthorized(null); void controls.start(invite) }
      }}>
        <label htmlFor="paired-room-code">Paired room code</label>
        <input id="paired-room-code" className="syncplay-input" maxLength={81} value={invite} disabled={busy}
          autoComplete="off" spellCheck={false} onChange={e => setInvite(e.currentTarget.value)} />
        <button type="submit" disabled={busy || !consent || !invite.trim()} className="syncplay-action-btn">Join paired room</button>
      </form>
      {controls.departing ? null : busy ? <button type="button" className="syncplay-action-btn" onClick={() => void controls.leave()}>Cancel locally</button>
        : <button type="button" className="syncplay-action-btn" onClick={back}>Back to local windows</button>}
    </> : <>
      <div className="syncplay-room-card">
        <span>Room code</span>
        <strong className="syncplay-invite">{room.roomId}.{room.generation}</strong>
        <span>{offline ? 'Last known membership' : host ? 'You are hosting' : 'Following the host'} · {room.memberCount} in room</span>
        {!offline && <span>{driftMs === null ? 'Player offset unavailable' : 'Local offset: ' + Math.round(driftMs) + ' ms'}
          {room.roundTripMs !== undefined && ' · Round trip: ' + Math.round(room.roundTripMs) + ' ms'}</span>}
      </div>
      <p>Closing this dialog keeps the session active. {host && !offline && 'Use your player controls to share play, pause and seek.'}</p>
      {host && !offline && <button type="button" className="syncplay-action-btn" disabled={disabled}
        onClick={() => void controls.send({ action: room.timeline?.playing ? 'pause' : 'play' })}>
        {room.timeline?.playing ? 'Pause room' : 'Play room'}
      </button>}
      {room.peers?.map(peer => {
        const receipt = room.acknowledgements?.find(a => a.deviceId === peer.deviceId &&
          a.commandId === room.timeline?.commandId && a.sequence === room.timeline?.commandSequence)
        const here = peer.deviceId === room.selfDeviceId
        return <div className="syncplay-room-card" key={peer.deviceId}>
          <span className="syncplay-invite">{here ? 'This device' : 'Device ' + peer.deviceId} · {peer.role}</span>
          {room.timeline?.commandId && !offline && <span>{receipt
            ? receipt.applied ? 'Last command confirmed by player' : 'Player did not apply last command'
            : 'No player confirmation yet'}</span>}
          {host && !here && peer.role === 'member' &&
            <button type="button" className="syncplay-action-btn" disabled={disabled}
              onClick={() => void controls.handoff(peer.deviceId)}>Transfer host to {peer.deviceId}</button>}
        </div>
      })}
      <button type="button" className="syncplay-action-btn" disabled={disabled}
        onClick={() => void controls.refresh()}>Refresh room</button>
      <button type="button" className="syncplay-action-btn syncplay-danger-btn" onClick={() => void controls.leave()}>
        {offline ? 'Stop locally' : host ? 'Close paired room' : 'Leave paired room'}
      </button>
    </>}
  </>
}
