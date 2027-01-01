import { useState } from 'react'
import { Icon } from './Icon'
import type { CastSession } from '../lib/casting/types'
import './CastReceiverControls.css'

export function castSessionLabel(session: CastSession): string {
  switch (session.state) {
    case 'playing': return 'Playing'
    case 'paused': return 'Paused'
    case 'buffering': return 'Buffering'
    case 'connecting': return 'Connecting'
    case 'idle': return 'Idle'
    case 'error': return 'Receiver error'
    default: return 'Request acknowledged; playback unverified'
  }
}

export function castDisconnectLabel(session: CastSession): string {
  return session.device.protocol === 'kinora' ? 'End local tracking' : session.device.protocol === 'dlna' ? 'Request receiver stop' : 'Stop cast playback'
}

export function CastDisconnectButton({ session, disconnect, className }: {
  session: CastSession; disconnect: () => void; className: string
}) {
  const label = castDisconnectLabel(session)
  return (
    <button type="button" className={className} disabled={session.commandPending}
      onClick={disconnect} aria-label={label}>
      {label}
    </button>
  )
}

export function CastTransportControls({session,play,pause}:{
  session:CastSession;play:()=>void;pause:()=>void
}) {
  if(session.device.protocol==='kinora')return <p className="faint">This paired receiver acknowledged delivery. Remote playback controls and telemetry are not available here. Ending local tracking does not stop the receiver.</p>
  const dlna=session.device.protocol==='dlna'
  return <div className="cast-transport-row">
    {dlna ? <>
      <button type="button" className="btn btn-secondary btn-small" disabled={session.commandPending} onClick={play} aria-label="Request receiver play">Play request</button>
      <button type="button" className="btn btn-secondary btn-small" disabled={session.commandPending} onClick={pause} aria-label="Request receiver pause">Pause request</button>
    </> : <button type="button" className="btn btn-secondary btn-small" onClick={session.state==='playing'?pause:play} aria-label={session.state==='playing'?'Pause cast playback':'Play cast playback'}>
      <Icon name={session.state==='playing'?'pause':'play'} size={14}/><span>{session.state==='playing'?'Pause':'Play'}</span>
    </button>}
  </div>
}

export function CastVolumeControls({session,setVolume,toggleMute}:{
  session:CastSession;setVolume:(value:number)=>void;toggleMute?:()=>void
}) {
  const [requested,setRequested]=useState('')
  const valid=requested.trim()!==''&&Number.isInteger(Number(requested))&&Number(requested)>=0&&Number(requested)<=100
  if(session.device.protocol==='dlna'){
    return <div className="cast-volume-slider">
      <span className="faint">Receiver volume and mute are unknown.</span>
      {session.device.renderingControlUrl&&<>
        <input className="input" type="number" min={0} max={100} step={1} value={requested} readOnly={Boolean(session.commandPending)} placeholder="0–100" onChange={event=>setRequested(event.target.value)} aria-label="Requested receiver volume"/>
        <button type="button" className="btn btn-secondary btn-small" disabled={!valid&&!session.commandPending} aria-disabled={session.commandPending || !valid} onClick={()=>{ if(valid&&!session.commandPending) setVolume(Number(requested)) }}>Request volume</button>
        <span className="sr-only" role="status">{session.commandPending ? 'Receiver request pending.' : ''}</span>
      </>}
    </div>
  }
  if(session.volume===null||session.isMuted===null)return <p className="faint">Receiver volume and mute are unknown.</p>
  return <div className="cast-volume-slider">
    {toggleMute&&<button type="button" onClick={toggleMute} aria-label={session.isMuted?'Unmute':'Mute'}><Icon name={session.isMuted?'mute':'volume'} size={18}/></button>}
    <input type="range" min={0} max={100} value={session.isMuted?0:session.volume} onChange={event=>setVolume(Number(event.target.value))} aria-label="Casting Volume"/>
    <span className="tnum">{session.isMuted?'Muted':session.volume+'%'}</span>
  </div>
}
