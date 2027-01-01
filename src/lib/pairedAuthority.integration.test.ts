// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import { clientSyncManager } from './clientSync'
import { RemoteSyncPlaySession } from './syncPlay'

const ipc = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: ipc.invoke }))
vi.mock('@tauri-apps/api/event', () => ({ listen: ipc.listen }))

// Exercise the real SSE -> client manager -> room -> acknowledgement path.
// The IPC replies and the controlled decoder are local fixtures.
it.each(['current', 'revoked'])('binds a pending paired seek to the %s pairing', async pairing => {
  const mediaId = 'a'.repeat(64)
  const roomId = 'room-fixture'
  const generation = 4
  const commandId = '4.3.seek'
  const owner = 'fixture-viewer'
  const calls: Array<Record<string, unknown>> = []
  let streamId = ''
  let deliver!: (event: {payload: unknown}) => void
  let denied = false
  let targetReady = false
  let local = 3000
  let complete!: (ok: boolean) => void
  const decoderFinished = new Promise<boolean>(resolve => { complete = resolve })
  const applied = vi.fn((_command: unknown, _signal: AbortSignal, _target?: unknown) => decoderFinished)
  const statuses = vi.fn()
  const detach = vi.fn()
  ipc.listen.mockImplementation(async (channel, callback) => {
    if (channel === 'kinora:client_sync_event') deliver = callback
    return detach
  })
  const reply = (body: unknown, status = 200) => ({ status, ok: status === 200, body: JSON.stringify(body) })
  ipc.invoke.mockImplementation(async (cmd, args) => {
    if (cmd === 'client_server_sse_connect') { streamId = args.streamId; return true }
    if (cmd === 'client_server_sse_disconnect') return
    if (cmd !== 'client_server_request') throw Error('Unexpected native operation')
    if (args.path === '/api/info') return reply({ version: '0.7.0' })
    if (args.path === '/api/library') return reply({ favourites: ['movie:a'], watchlist: [], watchProgress: [] })
    if (['/api/sources', '/api/channels', '/api/epg', '/api/media'].includes(args.path)) return reply([])
    if (args.path !== '/api/syncplay/room' || args.method !== 'POST' || args.authToken !== owner) return reply({}, 403)
    const request = JSON.parse(args.body)
    calls.push(request)
    if (denied) return reply({}, 401)
    if (request.action === 'capabilities') {
      return reply({ ok: true, capabilities: { protocolVersion: 1, syncPlayRooms: true, mediaProtocolVersion: 2 } })
    }
    if (request.roomId !== roomId || request.generation !== generation || request.mediaId !== mediaId) return reply({}, 403)
    if (request.action === 'ack') {
      return reply({ ok: true, selfDeviceId: 'member', acknowledgement: { ...request, deviceId: 'member', sampledAtMs: 150 } })
    }
    const room = { roomId, generation, sequence: targetReady ? 3 : 2, role: 'member', memberCount: 2 }
    const shared = {
      ok: true, selfDeviceId: 'member',
      timeline: { mediaId, sampledAtMs: targetReady ? 120 : 100, playing: false, positionMs: targetReady ? 8000 : local,
        commandId: targetReady ? commandId : null, commandSequence: targetReady ? 3 : null },
    }
    if (request.action === 'join') return reply({ ...shared, room })
    if (request.action !== 'resume') return reply({}, 400)
    return reply({
      ...shared, snapshot: room, acknowledgements: [],
      peers: [{ deviceId: 'member', role: 'member' }, { deviceId: 'host', role: 'host' }],
    })
  })
  const session = new RemoteSyncPlaySession({ mediaId, readDecoder: () => ({ positionMs: local, playing: false }) })
  session.setLocalApplyHandler(applied, statuses)
  const hint = (id: string) => deliver({ payload: { streamId: id, payload: { type: 'syncplay_room', data: {
    roomId, generation, mediaId, kind: 'command', sequence: 3, commandId, command: { action: 'seek', positionMs: 99000 },
  } } } })
  const actions = () => calls.map(call => call.action)
  try {
    clientSyncManager.setServerConfig('https://192.168.1.50:5198', owner, 'AA'.repeat(32))
    expect(await clientSyncManager.connect()).toBe(true)
    await vi.waitFor(() => expect(streamId).toMatch(/^[a-f0-9]{32}$/))
    const revision = clientSyncManager.getSyncPlayOwnerRevision()
    expect(clientSyncManager.getState().library?.favourites).toEqual(['movie:a'])
    expect(await session.negotiate()).toBe(true)
    expect(await session.join(roomId, generation)).toMatchObject({ role: 'member', sequence: 2 })
    targetReady = true
    const identity = { mediaId, roomId, generation }
    expect(calls[1]).toEqual({ action: 'join', ...identity })
    expect(calls[2]).toEqual({ action: 'resume', ...identity })
    hint((streamId[0] === '0' ? '1' : '0') + streamId.slice(1))
    expect(actions()).toEqual(['capabilities', 'join', 'resume'])
    hint(streamId)
    await vi.waitFor(() => expect(applied).toHaveBeenCalledTimes(1))
    expect(actions()).toEqual(['capabilities', 'join', 'resume', 'resume'])
    expect(calls[3]).toMatchObject({ mediaId, roomId, generation })
    const [, signal, target] = applied.mock.calls[0]!
    expect(target).toMatchObject({ positionMs: 8000, playing: false })
    expect(signal.aborted).toBe(false)
    if (pairing === 'revoked') {
      denied = true
      expect(await clientSyncManager.requestSyncPlay({ action: 'capabilities' })).toBeNull()
      expect(clientSyncManager.getState()).toMatchObject({ library: null, authToken: null, status: 'error' })
      expect(clientSyncManager.getSyncPlayOwnerRevision()).toBeGreaterThan(revision)
      expect(signal.aborted).toBe(true)
      expect(session.getSnapshot()).toBeNull()
      expect(detach).toHaveBeenCalledOnce()
    }
    local = 8000
    complete(true)
    if (pairing === 'current') {
      await vi.waitFor(() => expect(statuses).toHaveBeenCalledWith('applied', 3))
      expect(actions()).toEqual(['capabilities', 'join', 'resume', 'resume', 'ack'])
      expect(calls[4]).toMatchObject({ mediaId, roomId, generation, sequence: 3, commandId, applied: true, positionMs: 8000, playing: false })
    } else {
      hint(streamId)
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(applied).toHaveBeenCalledOnce()
      expect(statuses).not.toHaveBeenCalledWith('applied', 3)
      expect(actions()).toEqual(['capabilities', 'join', 'resume', 'resume', 'capabilities'])
    }
  } finally {
    complete(false)
    session.dispose()
    clientSyncManager.clearServerConfig()
  }
})
