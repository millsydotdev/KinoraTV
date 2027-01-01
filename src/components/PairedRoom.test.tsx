// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SyncPlayModal } from './SyncPlayModal'
import { usePairedPlayback } from '../lib/usePairedPlayback'

const transport = vi.hoisted(() => ({
  request: vi.fn(), connected: true, revision: 0, listeners: new Set<() => void>(),
}))
vi.mock('../lib/clientSync', () => ({
  clientSyncManager: {
    requestSyncPlay: transport.request,
    subscribeSyncPlayEvents: () => () => {},
    subscribe: (cb: () => void) => {
      transport.listeners.add(cb)
      return () => transport.listeners.delete(cb)
    },
    getSyncPlayOwnerRevision: () => transport.revision,
    canUsePairedSyncPlay: () => transport.connected,
    getState: () => ({ status: transport.connected ? 'connected' : 'disconnected' }),
  },
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const stream = {}
const attempt = {}
const play = vi.fn()
const pause = vi.fn()
const seek = vi.fn()
let root: Root
let video: HTMLVideoElement
let mediaId = ''
let now = 3
let paused = true
let role = 'host'
let sequence = 1
let commandId: string | null = null
function snapshot() {
  const room = {roomId:'fixture', generation: 4, sequence, role, memberCount: 2, roomClosed:false}
  const timeline = { mediaId, sampledAtMs: 500, playing: !!commandId, positionMs:3000, commandId, commandSequence:commandId ? 2 : null }
  return { _httpOk:true, ok:true, room, snapshot:room, timeline, selfDeviceId:'A', acknowledgements:[],
    peers:[{deviceId:'A',role}, {deviceId:'B',role: role === 'host' ? 'member' : 'host'}] }
}
function Harness({owner = 1, open = true}) {
  const controls = usePairedPlayback({ mediaRef:'movie:fixture', streamUrl:'https://sample.invalid/film.mp4',
    stream, attempt, route:'a', profile:'sample', profileEpoch:owner, videoRef:{ current:video },
    admitted:()=>true, play, pause, seek })
  return open ? <SyncPlayModal open onClose={()=>{}} paired={controls} mediaRef="movie:fixture" /> : null
}
beforeEach(async () => {
  now = 3; paused = true; sequence = 1; commandId = null; role = 'host'
  play.mockReset(); pause.mockReset(); seek.mockReset()
  video = document.createElement('video')
  Object.defineProperties(video, {
    currentTime: {get:()=>now}, paused:{get:()=>paused}, readyState:{value:4}, duration:{value:90},
    currentSrc:{value:'blob:fixture'}, seekable:{value:{length:1,start:()=>0,end:()=>90}},
  })
  const host = document.createElement('div')
  document.body.append(video,host)
  root = createRoot(host)
  transport.connected = true
  transport.revision = 0
  transport.request.mockReset().mockImplementation(async request => {
    switch (request.action) {
      case 'capabilities': return { _httpOk:true, ok:true, capabilities:{ syncPlayRooms:true, protocolVersion:1, mediaProtocolVersion:2 } }
      case 'join': mediaId = request.mediaId; role = 'member'; sequence = 2; commandId = '4.2.hostplay'; return snapshot()
      case 'create': mediaId = request.mediaId; return snapshot()
      case 'command': commandId = request.commandId; sequence++; return { ...snapshot(), command:{ ...snapshot().room, accepted:true } }
      case 'ack': return { ...snapshot(), acknowledgement:{...request, deviceId:'A', sampledAtMs:510} }
      case 'resume': return snapshot()
      case 'handoff': role = 'member'; sequence++; return snapshot()
      case 'leave': sequence++; return { ...snapshot(), room:{ ...snapshot().room, roomClosed:role === 'host',memberCount:1 } }
      default: throw Error('Unexpected operation')
    }
  })
  await act(async () => root.render(<Harness />))
  await click('Use paired devices')
})
afterEach(async () => {
  await act(async () => root.unmount())
  expect(transport.listeners.size).toBe(0)
  document.body.replaceChildren()
})
const button = (name:string) => [...document.querySelectorAll('button')].find(el=>el.textContent===name)
const click = async (name:string) => act(async () => { button(name)!.click() })
const consent = async () => act(async () => { document.querySelector<HTMLInputElement>('input[type=checkbox]')!.click() })
const calls = (action:string) => transport.request.mock.calls.filter(([req])=>req.action===action)
async function waitFor(predicate:()=>boolean) {
  await act(async () => {
    await vi.waitFor(() => expect(predicate()).toBe(true), {interval:10})
  })
}
async function create() {
  await consent()
  await click('Host paired room')
  await waitFor(()=>calls('resume').length===1)
  expect(document.body.textContent).toContain('fixture.4')
}

it('requires explicit per-room consent and an admitted connection before negotiation', async () => {
  expect(button('Host paired room')!.disabled).toBe(true)
  await click('Host paired room')
  expect(transport.request).not.toHaveBeenCalled()
  await consent()
  transport.connected = false
  await click('Host paired room')
  expect(transport.request).not.toHaveBeenCalled()
  expect(document.body.textContent).toContain('Connect to a paired Kinora Server')
})
it('shows local completion only after measured decoder progress and a correlated server acknowledgement', async () => {
  await create()
  expect(mediaId).toMatch(/^[a-f0-9]{64}$/)
  expect(JSON.stringify(transport.request.mock.calls)).not.toContain('sample.invalid')
  await click('Play room')
  expect(play).toHaveBeenCalledOnce()
  expect(calls('ack')).toHaveLength(0)
  expect(document.body.textContent).toContain('Waiting for this player')
  await act(async () => {
    paused = false
    video.dispatchEvent(new Event('playing'))
    now = 3.1
    video.dispatchEvent(new Event('timeupdate'))
  })
  expect(calls('command')).toHaveLength(1)
  expect(calls('ack')[0]?.[0]).toMatchObject({commandId, mediaId, positionMs:3100, playing:true, applied:true})
  expect(document.body.textContent).toContain('Playback confirmed on this device')
  expect(document.body.textContent).toContain('No player confirmation yet')
})
it('keeps membership while the dialog is closed and transfers only to the chosen peer', async () => {
  await create()
  await act(async()=>root.render(<Harness open={false}/>))
  expect(calls('leave')).toHaveLength(0)
  await act(async()=>root.render(<Harness/>))
  await click('Transfer host to B')
  expect(calls('handoff')[0]?.[0]).toMatchObject({roomId:'fixture',generation:4,targetDeviceId:'B',mediaId})
  expect(button('Play room')).toBeUndefined()
  expect(document.body.textContent).toContain('Following the host')
  await click('Leave paired room')
  expect(calls('leave')).toHaveLength(1)
  expect(document.body.textContent).toContain('Left the paired room.')
  expect(button('Host paired room')!.disabled).toBe(true)
})
it('retires consent and pending decoder work on an owner epoch change', async () => {
  await create()
  await click('Play room')
  await act(async () => root.render(<Harness owner={2}/>))
  expect(calls('leave')).toHaveLength(1)
  expect(button('Host paired room')!.disabled).toBe(true)
  expect(document.body.textContent).not.toContain('fixture.4')
  await act(async () => {
    paused = false
    now = 3.12
    video.dispatchEvent(new Event('timeupdate'))
    video.dispatchEvent(new Event('playing'))
  })
  expect(calls('ack')).toHaveLength(0)
  expect(calls('command')).toHaveLength(1)
})
it('retires a host request before committing if a different pairing becomes current', async () => {
  await consent()
  let resolve!: (value:object)=>void
  transport.request.mockImplementationOnce(()=>new Promise(r=>{resolve=r}))
  await click('Host paired room')
  await waitFor(()=>calls('capabilities').length===1)
  await act(async()=>{
    transport.revision++
    resolve({ _httpOk:true, ok:true, capabilities:{ syncPlayRooms:true, protocolVersion:1, mediaProtocolVersion:2 } })
  })
  expect(calls('create')).toHaveLength(0)
  expect(button('Host paired room')!.disabled).toBe(true)
})

it('revokes even unused approval when the pairing changes', async () => {
  await consent()
  expect(button('Host paired room')!.disabled).toBe(false)
  await act(async()=>{ transport.revision++; transport.listeners.forEach(notify=>notify()) })
  expect(button('Host paired room')!.disabled).toBe(true)
  await click('Host paired room')
  expect(transport.request).not.toHaveBeenCalled()
})

it('does not leave the setup waiting message on an already aligned room', async () => {
  await create()
  expect(document.body.textContent).not.toContain('Checking this edition')
})

it.each(['play','seek'])('keeps leave authority while the preceding %s response is delayed', async action => {
  await create()
  let command!: (v:unknown)=>void
  let leave!: (v:unknown)=>void
  transport.request.mockImplementationOnce(()=>new Promise(r=>{command=r}))
    .mockImplementationOnce(()=>new Promise(r=>{leave=r}))
  if (action === 'play') await click('Play room')
  else await act(async()=>{ video.dispatchEvent(new Event('seeked')) })
  expect(calls('command')).toHaveLength(1)
  await click('Close paired room')
  await act(async()=>command(null))
  expect(document.body.textContent).toContain('Checking server membership')
  expect(play).not.toHaveBeenCalled()
  await act(async()=>leave({ ...snapshot(), room:{...snapshot().room, sequence:3,roomClosed:true} }))
  expect(document.body.textContent).toContain('Left the paired room.')
  expect(calls('leave')).toHaveLength(1)
})

it('keeps the departure receipt when a membership snapshot completes during cancellation', async () => {
  let resume!: (v:unknown)=>void
  let leave!: (v:unknown)=>void
  transport.request.mockImplementationOnce(async () => ({_httpOk:true,ok:true,capabilities:{
    protocolVersion:1,syncPlayRooms:true,mediaProtocolVersion:2,
  }})).mockImplementationOnce(async req => { mediaId=req.mediaId; return snapshot() })
    .mockImplementationOnce(()=>new Promise(resolve=>{resume=resolve}))
    .mockImplementationOnce(()=>new Promise(resolve=>{leave=resolve}))
  await consent()
  await click('Host paired room')
  await waitFor(()=>calls('resume').length===1)
  await click('Cancel locally')
  await act(async()=>resume(snapshot()))
  expect(document.body.textContent).toContain('Checking server membership')
  await act(async()=>leave({...snapshot(), room:{ ...snapshot().room, roomClosed:true, sequence:2,memberCount:1 }}))
  expect(document.body.textContent).toContain('Left the paired room.')
  expect(calls('leave')).toHaveLength(1)
})

it('joins only with consent, follows the host and acknowledges measured member playback without echo', async () => {
  const code = document.querySelector<HTMLInputElement>('#paired-room-code')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(code,'fixture.4')
    code.dispatchEvent(new Event('input',{bubbles:true}))
  })
  expect(button('Join paired room')!.disabled).toBe(true)
  await consent()
  await click('Join paired room')
  await waitFor(()=>play.mock.calls.length===1)
  expect(calls('join')[0]?.[0]).toMatchObject({roomId:'fixture',generation:4,mediaId})
  expect(calls('ack')).toHaveLength(0)
  await act(async () => {
    paused = false
    video.dispatchEvent(new Event('playing'))
    now = 3.1
    video.dispatchEvent(new Event('timeupdate'))
  })
  expect(document.body.textContent).toContain('Following the host')
  expect(button('Play room') ?? button('Pause room')).toBeUndefined()
  expect(calls('ack')[0]?.[0]).toMatchObject({commandId:'4.2.hostplay',mediaId,positionMs:3100,playing:true,applied:true})
  expect(calls('command')).toHaveLength(0)
})
