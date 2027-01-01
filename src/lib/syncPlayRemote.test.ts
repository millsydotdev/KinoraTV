import { beforeEach, describe, expect, it, vi } from 'vitest'

const transport = vi.hoisted(() => ({
  request: vi.fn(),
  eventListeners: new Set<(event: Record<string, unknown>) => void>(),
  stateListeners: new Set<() => void>(),
  status: 'connected' as string,
  ownerRevision: 1,
}))

vi.mock('./clientSync', () => ({
  clientSyncManager: {
    requestSyncPlay: transport.request,
    subscribeSyncPlayEvents: (listener: (event: Record<string, unknown>) => void) => {
      transport.eventListeners.add(listener)
      return () => transport.eventListeners.delete(listener)
    },
    subscribe: (listener: () => void) => {
      transport.stateListeners.add(listener)
      return () => transport.stateListeners.delete(listener)
    },
    getState: () => ({ status: transport.status }),
    getSyncPlayOwnerRevision: () => transport.ownerRevision,
    canUsePairedSyncPlay: () => transport.status === 'connected',
  },
}))

import { RemoteSyncPlaySession } from './syncPlay'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

describe('RemoteSyncPlaySession', () => {
  beforeEach(() => {
    transport.request.mockReset()
    transport.eventListeners.clear()
    transport.stateListeners.clear()
    transport.status = 'connected'
    transport.ownerRevision = 1
  })

  it('negotiates, resumes the authoritative sequence, orders commands, and distinguishes acceptance from local apply', async () => {
    const session = new RemoteSyncPlaySession()
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
      .mockResolvedValueOnce({ _httpOk: true, room: { roomId: 'room-a', generation: 7, sequence: 1, role: 'host', memberCount: 1 } })
      .mockResolvedValueOnce({ _httpOk: true, command: { accepted: true, roomId: 'room-a', generation: 7, sequence: 2 } })

    expect(await session.negotiate()).toBe(true)
    expect(await session.create()).toMatchObject({ sequence: 1, role: 'host' })
    const apply = vi.fn().mockResolvedValue(true)
    const statuses: string[] = []
    session.setLocalApplyHandler(apply, (status) => statuses.push(status))
    expect(await session.command({ action: 'play' })).toBe(true)
    expect(transport.request.mock.calls.at(-1)?.[0]).toMatchObject({
      action: 'command', roomId: 'room-a', generation: 7, sequence: 2, command: { action: 'play' },
    })
    expect(apply).toHaveBeenCalledOnce()
    expect(statuses).toEqual(['accepted', 'applied'])
    session.dispose()
  })

  it('ignores stale room events, resumes on gaps and rejects unsupported or stale connections', async () => {
    const session = new RemoteSyncPlaySession()
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: false, protocolVersion: 1 } })
    expect(await session.negotiate()).toBe(false)
    expect(await session.create()).toBeNull()
    session.dispose()

    const enabled = new RemoteSyncPlaySession()
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
      .mockResolvedValueOnce({ _httpOk: true, room: { roomId: 'room-b', generation: 9, sequence: 1, role: 'member', memberCount: 2 } })
      .mockResolvedValueOnce({ _httpOk: true, snapshot: { roomId: 'room-b', generation: 9, sequence: 2, role: 'member', memberCount: 2 } })
      .mockResolvedValueOnce({ _httpOk: true, snapshot: { roomId: 'room-b', generation: 9, sequence: 4, role: 'member', memberCount: 3 } })
    await enabled.negotiate()
    await enabled.join('room-b', 9)
    const gapStatuses: string[] = []
    enabled.setLocalApplyHandler(async () => true, (status) => gapStatuses.push(status))
    // A wrong-generation event is ignored. A sequence gap requests a snapshot.
    for (const listener of transport.eventListeners) listener({ roomId: 'room-b', generation: 8, sequence: 2, kind: 'command' })
    for (const listener of transport.eventListeners) listener({ roomId: 'room-b', generation: 9, sequence: 4, kind: 'member_joined', memberCount: 3 })
    await vi.waitFor(() => expect(enabled.getSnapshot()).toMatchObject({ sequence: 4, memberCount: 3 }))
    expect(gapStatuses).toEqual(['unknown'])
    expect(transport.request.mock.calls).toHaveLength(5)
    expect(transport.request.mock.calls.at(-1)?.[0]).toMatchObject({ action: 'resume', generation: 9 })
    enabled.dispose()
  })

  it.each([
    { roomId: 'other-room' }, { generation: 8 }, { role: 'host' }, { roomClosed: true },
  ])('rejects a mismatched join receipt before resume or event admission (%j)', async mismatch => {
    const session = new RemoteSyncPlaySession()
    const room = { roomId: 'room-a', generation: 7, sequence: 2, role: 'member', memberCount: 2, roomClosed: false, ...mismatch }
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
      .mockResolvedValueOnce({ _httpOk: true, room })
      .mockResolvedValueOnce({ _httpOk: true, snapshot: room })
    await session.negotiate()
    expect(await session.join('room-a', 7)).toBeNull()
    expect(session.getSnapshot()).toBeNull()
    expect(transport.eventListeners.size).toBe(0)
    expect(transport.request.mock.calls.map(([body]) => body.action)).toEqual(['capabilities', 'join'])
  })

  it.each([{ roomId: 'other-room' }, { generation: 8 }])('does not apply a command receipt for a different room generation (%j)', async mismatch => {
    const session = new RemoteSyncPlaySession()
    const apply = vi.fn().mockResolvedValue(true)
    const report = vi.fn()
    session.setLocalApplyHandler(apply, report)
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
      .mockResolvedValueOnce({ _httpOk: true, room: { roomId: 'room-a', generation: 7, sequence: 1, role: 'host', memberCount: 1 } })
      .mockResolvedValueOnce({ _httpOk: true, command: { accepted: true, roomId: 'room-a', generation: 7, sequence: 2, ...mismatch } })
    await session.negotiate()
    await session.create()
    expect(await session.command({ action: 'play' })).toBe(false)
    expect(apply).not.toHaveBeenCalled()
    expect(report).not.toHaveBeenCalledWith('accepted', 2)
    expect(session.getSnapshot()?.sequence).toBe(1)
    session.dispose()
  })

  it('retires the joined room and unsubscribes when negotiation loses authority', async () => {
    const session = new RemoteSyncPlaySession()
    const apply = vi.fn().mockResolvedValue(true)
    session.setLocalApplyHandler(apply)
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
      .mockResolvedValueOnce({ _httpOk: true, room: { roomId: 'room-a', generation: 7, sequence: 1, role: 'host', memberCount: 1 } })
      .mockResolvedValueOnce({ _httpOk: false, _httpStatus: 403 })
    await session.negotiate()
    await session.create()
    expect(await session.negotiate()).toBe(false)
    expect(session.getState()).toBe('unsupported')
    expect(session.getSnapshot()).toBeNull()
    expect(transport.eventListeners.size).toBe(0)
    expect(transport.stateListeners.size).toBe(0)
    expect(await session.command({ action: 'pause' })).toBe(false)
    expect(transport.request).toHaveBeenCalledTimes(3)
    expect(apply).not.toHaveBeenCalled()
  })

  it('does not activate a create response after dispose', async () => {
    const session = new RemoteSyncPlaySession()
    const createResponse = deferred<Record<string, unknown> | null>()
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
      .mockReturnValueOnce(createResponse.promise)
    await session.negotiate()
    const creating = session.create()
    session.dispose()
    createResponse.resolve({ _httpOk: true, room: { roomId: 'late-room', generation: 2, sequence: 1, role: 'host', memberCount: 1 } })
    expect(await creating).toBeNull()
    expect(session.getSnapshot()).toBeNull()
    expect(session.getState()).toBe('disposed')
  })

  it('does not let an earlier room response overwrite a newer room switch or owner', async () => {
    const session = new RemoteSyncPlaySession()
    const stale = deferred<Record<string, unknown> | null>()
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce({ _httpOk: true, room: { roomId: 'new-room', generation: 2, sequence: 1, role: 'host', memberCount: 1 } })
    await session.negotiate()
    const oldCreate = session.create()
    const newCreate = session.create()
    expect(await newCreate).toMatchObject({ roomId: 'new-room' })
    stale.resolve({ _httpOk: true, room: { roomId: 'old-room', generation: 1, sequence: 1, role: 'host', memberCount: 1 } })
    expect(await oldCreate).toBeNull()
    expect(session.getSnapshot()?.roomId).toBe('new-room')
    transport.ownerRevision = 2
    for (const listener of transport.stateListeners) listener()
    expect(session.getSnapshot()).toBeNull()
    expect(session.getState()).toBe('error')
    session.dispose()
  })

  it('does not clean up an orphan join when the same room generation became active', async () => {
    const session = new RemoteSyncPlaySession()
    const staleJoin = deferred<Record<string, unknown> | null>()
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
      .mockReturnValueOnce(staleJoin.promise)
      .mockResolvedValueOnce({ _httpOk: true, room: { roomId: 'same-room', generation: 3, sequence: 2, role: 'member', memberCount: 2 } })
      .mockResolvedValueOnce({ _httpOk: true, snapshot: { roomId: 'same-room', generation: 3, sequence: 2, role: 'member', memberCount: 2 } })
    await session.negotiate()
    const earlierJoin = session.join('same-room', 3)
    const activeJoin = session.join('same-room', 3)
    expect(await activeJoin).toMatchObject({ roomId: 'same-room', generation: 3, role: 'member' })
    staleJoin.resolve({ _httpOk: true, room: { roomId: 'same-room', generation: 3, sequence: 2, role: 'member', memberCount: 2 } })
    expect(await earlierJoin).toBeNull()
    expect(session.getSnapshot()).toMatchObject({ roomId: 'same-room', generation: 3, role: 'member' })
    expect(transport.request.mock.calls.map(([body]) => body.action)).toEqual(['capabilities', 'join', 'join', 'resume'])
    session.dispose()
  })

  it('revokes old host commands immediately and ignores a pre-transfer resume', async () => {
    const session = new RemoteSyncPlaySession()
    const room = { roomId: 'handoff', generation: 6, sequence: 2, role: 'host', memberCount: 2 }
    const before = deferred<Record<string, unknown>>()
    const after = deferred<Record<string, unknown>>()
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
      .mockResolvedValueOnce({ _httpOk: true, room })
      .mockReturnValueOnce(before.promise)
      .mockReturnValueOnce(after.promise)
    await session.negotiate()
    await session.create()
    const old = session.resume()
    for (const notify of transport.eventListeners) notify({ ...room, sequence: 3, kind: 'host_transferred', hostDeviceId: 'peer' })
    const current = session.resume()
    expect(session.getSnapshot()?.role).toBe('member')
    expect(await session.command({ action: 'pause' })).toBe(false)
    expect(transport.request.mock.calls.map(([body]) => body.action)).toEqual(['capabilities', 'create', 'resume', 'resume'])
    before.resolve({ _httpOk: true, snapshot: room })
    expect(await old).toBeNull()
    after.resolve({ _httpOk: true, snapshot: { ...room, role: 'member', sequence: 3 } })
    expect(await current).toMatchObject({ role: 'member', sequence: 3 })
    session.dispose()
  })

  it('confirms transfer role without rolling back newer roster events', async () => {
    const session = new RemoteSyncPlaySession()
    const room = { roomId: 'handoff', generation: 6, sequence: 2, role: 'member', memberCount: 2 }
    const after = deferred<Record<string, unknown>>()
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
      .mockResolvedValueOnce({ _httpOk: true, room })
      .mockResolvedValueOnce({ _httpOk: true, snapshot: room })
      .mockReturnValueOnce(after.promise)
      .mockResolvedValueOnce({ _httpOk: true, command: { accepted: true, roomId: 'handoff', generation: 6, sequence: 5 } })
    await session.negotiate()
    await session.join(room.roomId, room.generation)
    for (const notify of transport.eventListeners) notify({ ...room, sequence: 3, kind: 'host_transferred', hostDeviceId: 'local' })
    const current = session.resume()
    for (const notify of transport.eventListeners) notify({ ...room, sequence: 4, kind: 'member_joined', memberCount: 3 })
    expect(await session.command({ action: 'pause' })).toBe(false)
    after.resolve({ _httpOk: true, snapshot: { ...room, role: 'host', sequence: 3 } })
    expect(await current).toMatchObject({ role: 'host', sequence: 4, memberCount: 3 })
    expect(await session.command({ action: 'pause' })).toBe(true)
    expect(transport.request.mock.calls.at(-1)?.[0]).toMatchObject({ action: 'command', sequence: 5 })
    session.dispose()
  })

  it.each([
    { roomId: 'wrong' }, { generation: 8 }, { role: 'member' }, { roomClosed: false },
    { sequence: 1 }, { memberCount: 0 },
  ])('rejects a mismatched leave acknowledgement (%j)', async mismatch => {
    const session = new RemoteSyncPlaySession()
    const room = { roomId: 'room-exit', generation: 7, sequence: 1, role: 'host', memberCount: 1 }
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
      .mockResolvedValueOnce({ _httpOk: true, room })
      .mockResolvedValueOnce({ _httpOk: true, ok: true, room: { ...room, sequence: 2, roomClosed: true, ...mismatch } })
    await session.negotiate()
    await session.create()
    expect(await session.leave()).toBe(false)
    expect(session.getSnapshot()).toBeNull()
    expect(session.getState()).toBe('error')
    expect(transport.eventListeners.size).toBe(0)
    session.dispose()
  })

  it('does not switch rooms on an empty leave acknowledgement', async () => {
    const session = new RemoteSyncPlaySession()
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
      .mockResolvedValueOnce({ _httpOk: true, room: { roomId: 'old-room', generation: 1, sequence: 1, role: 'host', memberCount: 1 } })
      .mockResolvedValueOnce({ _httpOk: true })
    await session.negotiate()
    await session.create()
    expect(await session.join('new-room', 7)).toBeNull()
    expect(session.getState()).toBe('error')
    expect(transport.request.mock.calls.map(([body]) => body.action)).toEqual(['capabilities', 'create', 'leave'])
    session.dispose()
  })

  it('keeps overlapping switches behind an unconfirmed leave even during renegotiation', async () => {
    const session = new RemoteSyncPlaySession()
    const held = deferred<Record<string, unknown>>()
    const capabilities = { _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } }
    transport.request
      .mockResolvedValueOnce(capabilities)
      .mockResolvedValueOnce({ _httpOk: true, room: { roomId: 'first', generation: 1, sequence: 1, role: 'host', memberCount: 1 } })
      .mockReturnValueOnce(held.promise)
      .mockResolvedValueOnce(capabilities)
      .mockResolvedValueOnce({ _httpOk: true, room: { roomId: 'second', generation: 2, sequence: 1, role: 'host', memberCount: 1 } })
    await session.negotiate()
    await session.create()
    const joining = session.join('other', 3)
    expect(await session.negotiate()).toBe(false)
    expect(await session.create()).toBeNull()
    expect(await session.join('second', 2)).toBeNull()
    expect(transport.request.mock.calls.map(([body]) => body.action)).toEqual(['capabilities', 'create', 'leave'])
    held.resolve({ _httpOk: false })
    expect(await joining).toBeNull()
    expect(session.getState()).toBe('error')
    expect(session.getSnapshot()).toBeNull()
    session.dispose()
  })

  it('accepts a confirmed host closure during a pending promotion and ignores the late resume', async () => {
    const session = new RemoteSyncPlaySession()
    const room = { roomId: 'group', generation: 6, sequence: 2, role: 'member', memberCount: 2 }
    const held = deferred<Record<string, unknown>>()
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
      .mockResolvedValueOnce({ _httpOk: true, room })
      .mockResolvedValueOnce({ _httpOk: true, snapshot: room })
      .mockReturnValueOnce(held.promise)
      .mockResolvedValueOnce({ _httpOk: true, ok: true, room: { ...room, sequence: 4, role: 'host', roomClosed: true } })
    await session.negotiate()
    await session.join(room.roomId, room.generation)
    for (const notify of transport.eventListeners) notify({ ...room, sequence: 3, kind: 'host_transferred', hostDeviceId: 'local' })
    const late = session.resume()
    expect(await session.leave()).toBe(true)
    held.resolve({ _httpOk: true, snapshot: { ...room, sequence: 3, role: 'host' } })
    expect(await late).toBeNull()
    expect(session.getState()).toBe('ready')
    expect(session.getSnapshot()).toBeNull()
    session.dispose()
  })

  it('ignores a late resume after leave and coalesces concurrent resume requests', async () => {
    const session = new RemoteSyncPlaySession()
    const resumeResponse = deferred<Record<string, unknown> | null>()
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
      .mockResolvedValueOnce({ _httpOk: true, room: { roomId: 'room-r', generation: 3, sequence: 1, role: 'member', memberCount: 2 } })
      .mockResolvedValueOnce({ _httpOk: true, snapshot: { roomId: 'room-r', generation: 3, sequence: 1, role: 'member', memberCount: 2 } })
      .mockReturnValueOnce(resumeResponse.promise)
      .mockResolvedValueOnce({ _httpOk: true, ok: true, room: { roomId: 'room-r', generation: 3, sequence: 2, role: 'member', memberCount: 1, roomClosed: false } })
    await session.negotiate()
    await session.join('room-r', 3)
    const firstResume = session.resume()
    const secondResume = session.resume()
    expect(transport.request).toHaveBeenCalledTimes(4)
    const leave = session.leave()
    resumeResponse.resolve({ _httpOk: true, snapshot: { roomId: 'room-r', generation: 3, sequence: 9, role: 'member', memberCount: 2 } })
    expect(await firstResume).toBeNull()
    expect(await secondResume).toBeNull()
    expect(await leave).toBe(true)
    expect(session.getSnapshot()).toBeNull()
  })

  it('retires without sending leave while disconnected or after the paired owner changes', async () => {
    const disconnected = new RemoteSyncPlaySession()
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
      .mockResolvedValueOnce({ _httpOk: true, room: { roomId: 'room-disconnected', generation: 12, sequence: 1, role: 'member', memberCount: 2 } })
      .mockResolvedValueOnce({ _httpOk: true, snapshot: { roomId: 'room-disconnected', generation: 12, sequence: 1, role: 'member', memberCount: 2 } })
    await disconnected.negotiate()
    await disconnected.join('room-disconnected', 12)
    transport.status = 'disconnected'
    expect(await disconnected.leave()).toBe(false)
    expect(disconnected.getSnapshot()).toBeNull()
    expect(transport.request.mock.calls.map(([body]) => body.action)).toEqual(['capabilities', 'join', 'resume'])

    transport.request.mockReset()
    transport.eventListeners.clear()
    transport.stateListeners.clear()
    transport.status = 'connected'
    transport.ownerRevision = 1
    const changedOwner = new RemoteSyncPlaySession()
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
      .mockResolvedValueOnce({ _httpOk: true, room: { roomId: 'room-owner', generation: 13, sequence: 1, role: 'member', memberCount: 2 } })
      .mockResolvedValueOnce({ _httpOk: true, snapshot: { roomId: 'room-owner', generation: 13, sequence: 1, role: 'member', memberCount: 2 } })
    await changedOwner.negotiate()
    await changedOwner.join('room-owner', 13)
    transport.ownerRevision = 2
    expect(await changedOwner.leave()).toBe(false)
    expect(changedOwner.getSnapshot()).toBeNull()
    expect(transport.request.mock.calls.map(([body]) => body.action)).toEqual(['capabilities', 'join', 'resume'])
    changedOwner.dispose()
  })

  it('serializes remote apply callbacks in sequence order and suppresses them after disposal', async () => {
    const session = new RemoteSyncPlaySession()
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
      .mockResolvedValueOnce({ _httpOk: true, room: { roomId: 'room-order', generation: 5, sequence: 1, role: 'member', memberCount: 2 } })
      .mockResolvedValueOnce({ _httpOk: true, snapshot: { roomId: 'room-order', generation: 5, sequence: 1, role: 'member', memberCount: 2 } })
    await session.negotiate()
    await session.join('room-order', 5)
    const firstApply = deferred<boolean>()
    const order: string[] = []
    const apply = vi.fn((command: { action: string }) => {
      order.push(command.action)
      return command.action === 'play' ? firstApply.promise : Promise.resolve(true)
    })
    session.setLocalApplyHandler(apply)
    for (const listener of transport.eventListeners) listener({ roomId: 'room-order', generation: 5, sequence: 2, kind: 'command', command: { action: 'play' } })
    for (const listener of transport.eventListeners) listener({ roomId: 'room-order', generation: 5, sequence: 3, kind: 'command', command: { action: 'pause' } })
    await Promise.resolve()
    expect(order).toEqual(['play'])
    firstApply.resolve(true)
    await vi.waitFor(() => expect(order).toEqual(['play', 'pause']))
    session.dispose()
  })

  it('retries with a stable identity and suppresses an accepted own-room echo', async () => {
    const session = new RemoteSyncPlaySession()
    const response = deferred<Record<string, unknown> | null>()
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
      .mockResolvedValueOnce({ _httpOk: true, room: { roomId: 'room-c', generation: 4, sequence: 1, role: 'host', memberCount: 1 } })
      .mockResolvedValueOnce(null)
      .mockReturnValueOnce(response.promise)
    await session.negotiate()
    await session.create()
    const apply = vi.fn().mockResolvedValue(true)
    const statuses: string[] = []
    session.setLocalApplyHandler(apply, (status) => statuses.push(status))
    const pendingCommand = session.command({ action: 'pause' })
    await vi.waitFor(() => expect(transport.request).toHaveBeenCalledTimes(4))
    expect(transport.request.mock.calls[2]![0]).toEqual(transport.request.mock.calls[3]![0])
    for (const listener of transport.eventListeners) listener({
      roomId: 'room-c', generation: 4, sequence: 2, kind: 'command', command: { action: 'pause' },
    })
    expect(statuses).toEqual([])
    response.resolve({ _httpOk: true, command: { accepted: true, roomId: 'room-c', generation: 4, sequence: 2 } })
    expect(await pendingCommand).toBe(true)
    expect(statuses).toEqual(['accepted', 'applied'])
    expect(apply).toHaveBeenCalledOnce()
    session.dispose()
  })

  it('resumes once after a real disconnect/reconnect transition and ignores repeated connected notifications', async () => {
    const session = new RemoteSyncPlaySession()
    const staleResume = deferred<Record<string, unknown> | null>()
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
      .mockResolvedValueOnce({ _httpOk: true, room: { roomId: 'room-reconnect', generation: 8, sequence: 1, role: 'member', memberCount: 2 } })
      .mockResolvedValueOnce({ _httpOk: true, snapshot: { roomId: 'room-reconnect', generation: 8, sequence: 1, role: 'member', memberCount: 2 } })
      .mockReturnValueOnce(staleResume.promise)
      .mockResolvedValueOnce({ _httpOk: true, snapshot: { roomId: 'room-reconnect', generation: 8, sequence: 2, role: 'member', memberCount: 2 } })
    await session.negotiate()
    await session.join('room-reconnect', 8)
    const staleRequest = session.resume()
    transport.status = 'disconnected'
    for (const listener of transport.stateListeners) listener()
    transport.status = 'connected'
    for (const listener of transport.stateListeners) listener()
    await vi.waitFor(() => expect(session.getSnapshot()?.sequence).toBe(2))
    staleResume.resolve({ _httpOk: true, snapshot: { roomId: 'room-reconnect', generation: 8, sequence: 9, role: 'member', memberCount: 2 } })
    expect(await staleRequest).toBeNull()
    for (const listener of transport.stateListeners) listener()
    expect(transport.request.mock.calls.filter(([body]) => body.action === 'resume')).toHaveLength(3)
    expect(session.getSnapshot()?.sequence).toBe(2)
    session.dispose()
  })

  it('suppresses applied status from an in-flight local apply after dispose', async () => {
    const session = new RemoteSyncPlaySession()
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
      .mockResolvedValueOnce({ _httpOk: true, room: { roomId: 'room-dispose', generation: 11, sequence: 1, role: 'member', memberCount: 2 } })
      .mockResolvedValueOnce({ _httpOk: true, snapshot: { roomId: 'room-dispose', generation: 11, sequence: 1, role: 'member', memberCount: 2 } })
    await session.negotiate()
    await session.join('room-dispose', 11)
    const applyResponse = deferred<boolean>()
    const statuses: string[] = []
    session.setLocalApplyHandler(() => applyResponse.promise, (status) => statuses.push(status))
    for (const listener of transport.eventListeners) listener({
      roomId: 'room-dispose', generation: 11, sequence: 2, kind: 'command', command: { action: 'play' },
    })
    await vi.waitFor(() => expect(statuses).toEqual(['accepted']))
    session.dispose()
    applyResponse.resolve(true)
    await Promise.resolve()
    expect(statuses).toEqual(['accepted'])
  })

  it('does not run an old-room command that was queued before switching rooms', async () => {
    const session = new RemoteSyncPlaySession()
    const firstApply = deferred<boolean>()
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
      .mockResolvedValueOnce({ _httpOk: true, room: { roomId: 'old-host-room', generation: 12, sequence: 1, role: 'host', memberCount: 1 } })
      .mockResolvedValueOnce({ _httpOk: true, command: { accepted: true, roomId: 'old-host-room', generation: 12, sequence: 2 } })
      .mockResolvedValueOnce({ _httpOk: true, ok: true, room: { roomId: 'old-host-room', generation: 12, sequence: 3, role: 'host', memberCount: 2, roomClosed: true } })
      .mockResolvedValueOnce({ _httpOk: true, room: { roomId: 'new-host-room', generation: 13, sequence: 1, role: 'host', memberCount: 1 } })
    await session.negotiate()
    await session.create()
    session.setLocalApplyHandler((command) => command.action === 'play' ? firstApply.promise : Promise.resolve(true))
    const first = session.command({ action: 'play' })
    await vi.waitFor(() => expect(transport.request).toHaveBeenCalledTimes(3))
    const queuedOld = session.command({ action: 'pause' })
    const switched = session.create()
    expect(await switched).toMatchObject({ roomId: 'new-host-room' })
    firstApply.resolve(true)
    expect(await first).toBe(true)
    expect(await queuedOld).toBe(false)
    expect(transport.request.mock.calls.filter(([body]) => body.action === 'command')).toHaveLength(1)
    session.dispose()
  })

  it('assigns consecutive sequences to commands queued for the same room', async () => {
    const session = new RemoteSyncPlaySession()
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
      .mockResolvedValueOnce({ _httpOk: true, room: { roomId: 'same-room', generation: 20, sequence: 1, role: 'host', memberCount: 1 } })
      .mockResolvedValueOnce({ _httpOk: true, command: { accepted: true, roomId: 'same-room', generation: 20, sequence: 2 } })
      .mockResolvedValueOnce({ _httpOk: true, command: { accepted: true, roomId: 'same-room', generation: 20, sequence: 3 } })
    await session.negotiate()
    await session.create()
    const firstApply = deferred<boolean>()
    let applyCount = 0
    session.setLocalApplyHandler(async () => {
      applyCount += 1
      return applyCount === 1 ? firstApply.promise : true
    })
    const first = session.command({ action: 'play' })
    const second = session.command({ action: 'pause' })
    await vi.waitFor(() => expect(transport.request).toHaveBeenCalledTimes(3))
    firstApply.resolve(true)
    expect(await first).toBe(true)
    expect(await second).toBe(true)
    const commands = transport.request.mock.calls.filter(([body]) => body.action === 'command').map(([body]) => body.sequence)
    expect(commands).toEqual([2, 3])
    session.dispose()
  })

  it('aborts apply and rejects commands while disconnected', async () => {
    const session = new RemoteSyncPlaySession()
    const accepted = deferred<Record<string, unknown> | null>()
    const apply = vi.fn((_command: unknown, signal: AbortSignal) => new Promise<boolean>((resolve) => {
      signal.addEventListener('abort', () => resolve(false), { once: true })
    }))
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
      .mockResolvedValueOnce({ _httpOk: true, room: { roomId: 'offline-room', generation: 14, sequence: 1, role: 'host', memberCount: 1 } })
      .mockReturnValueOnce(accepted.promise)
    await session.negotiate()
    await session.create()
    session.setLocalApplyHandler(apply)
    const command = session.command({ action: 'pause' })
    transport.status = 'disconnected'
    for (const listener of transport.stateListeners) listener()
    expect(await session.command({ action: 'play' })).toBe(false)
    accepted.resolve({ _httpOk: true, command: { accepted: true, roomId: 'offline-room', generation: 14, sequence: 2 } })
    expect(await command).toBe(false)
    expect(apply).not.toHaveBeenCalled()
    session.dispose()
  })

  it('retires room closure and reports unknown when an accepted echo loses both receipts', async () => {
    const session = new RemoteSyncPlaySession()
    const firstReceipt = deferred<Record<string, unknown> | null>()
    const recovery = deferred<Record<string, unknown> | null>()
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
      .mockResolvedValueOnce({ _httpOk: true, room: { roomId: 'lost-receipt', generation: 15, sequence: 1, role: 'host', memberCount: 1 } })
      .mockReturnValueOnce(firstReceipt.promise)
      .mockResolvedValueOnce(null)
      .mockReturnValueOnce(recovery.promise)
    await session.negotiate()
    await session.create()
    const statuses: string[] = []
    session.setLocalApplyHandler(async () => true, (status) => statuses.push(status))
    const command = session.command({ action: 'play' })
    await vi.waitFor(() => expect(transport.request).toHaveBeenCalledTimes(3))
    for (const listener of transport.eventListeners) listener({
      roomId: 'lost-receipt', generation: 15, sequence: 2, kind: 'command', command: { action: 'play' },
    })
    firstReceipt.resolve(null)
    expect(await command).toBe(false)
    await vi.waitFor(() => expect(statuses).toContain('unknown'))
    for (const listener of transport.eventListeners) listener({
      roomId: 'lost-receipt', generation: 15, sequence: 2, kind: 'command', command: { action: 'play' },
    })
    expect(statuses).not.toContain('accepted')
    expect(transport.request.mock.calls.at(-1)?.[0]).toMatchObject({ action: 'resume', generation: 15 })
    recovery.resolve({ _httpOk: true, snapshot: { roomId: 'lost-receipt', generation: 15, sequence: 2, role: 'host', memberCount: 1 } })
    await vi.waitFor(() => expect(session.getSnapshot()?.sequence).toBe(2))
    for (const listener of transport.eventListeners) listener({ roomId: 'lost-receipt', generation: 15, sequence: 3, kind: 'room_closed' })
    expect(session.getSnapshot()).toBeNull()
    expect(session.getState()).toBe('error')
    session.dispose()
  })

  it('never cleans up a stale room through a changed paired owner', async () => {
    const session = new RemoteSyncPlaySession()
    const createResponse = deferred<Record<string, unknown> | null>()
    transport.request
      .mockResolvedValueOnce({ _httpOk: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
      .mockReturnValueOnce(createResponse.promise)
    await session.negotiate()
    const creating = session.create()
    transport.ownerRevision = 2
    createResponse.resolve({ _httpOk: true, room: { roomId: 'orphan', generation: 16, sequence: 1, role: 'host', memberCount: 1 } })
    expect(await creating).toBeNull()
    expect(transport.request).toHaveBeenCalledTimes(2)
    expect(session.getSnapshot()).toBeNull()
    session.dispose()
  })
})

describe('RemoteSyncPlaySession paired media opt-in', () => {
  const mediaId = 'a'.repeat(64)
  const room = { roomId: 'room-1', generation: 9, role: 'host', sequence: 2, memberCount: 2, roomClosed: false }
  const timeline = { mediaId, positionMs: 6000, playing: false, sampledAtMs: 1000, commandId: null, commandSequence: null }
  const peers = [{ deviceId: 'room-host', role: 'host' }, { deviceId: 'room-peer', role: 'member' }]
  const caps = { _httpOk: true, ok: true, capabilities: { syncPlayRooms: true, protocolVersion: 1, mediaProtocolVersion: 2 } }
  const joined = { _httpOk: true, ok: true, selfDeviceId: 'room-host', room, timeline }
  const resumed = { _httpOk: true, ok: true, snapshot: room, timeline, selfDeviceId: 'room-host', peers, acknowledgements: [] }
  const decoder = () => ({ positionMs: 6000, playing: false })

  beforeEach(() => {
    transport.request.mockReset()
    transport.eventListeners.clear()
    transport.stateListeners.clear()
    transport.status = 'connected'
    transport.ownerRevision = 1
  })

  it('does not silently downgrade media to v1 or transmit descriptive identifiers', async () => {
    const bad = new RemoteSyncPlaySession({ mediaId: 'https://sample.invalid/private', readDecoder: decoder })
    expect(await bad.negotiate()).toBe(false)
    expect(transport.request).not.toHaveBeenCalled()
    const session = new RemoteSyncPlaySession({ mediaId, readDecoder: decoder })
    transport.request.mockResolvedValueOnce({ _httpOk: true, ok: true, capabilities: { syncPlayRooms: true, protocolVersion: 1 } })
    expect(await session.negotiate()).toBe(false)
    expect(await session.create()).toBeNull()
    expect(transport.request.mock.calls).toEqual([[{ action: 'capabilities' }]])
  })

  it('measures network transit on a monotonic clock, corrects member drift and coalesces snapshots', async () => {
    let now = 8000
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
    const current = decoder()
    const session = new RemoteSyncPlaySession({ mediaId, readDecoder: () => current })
    const changes = vi.fn()
    const unsubscribe = session.subscribe(changes)
    try {
      const member = { ...room, role: 'member' }
      const moving = { ...timeline, playing: true, positionMs: 10000 }
      const snapshot = { ...resumed, selfDeviceId: 'room-peer', snapshot: member, timeline: moving }
      transport.request.mockResolvedValueOnce(caps)
        .mockResolvedValueOnce({ ...joined, selfDeviceId: 'room-peer', room: member, timeline: moving })
        .mockImplementationOnce(async () => { now += 120; return snapshot })
      const apply = vi.fn(async (_command, _signal, target) => { Object.assign(current, target); return true })
      session.setLocalApplyHandler(apply)
      expect(await session.negotiate()).toBe(true)
      expect(await session.join('room-1', 9)).toMatchObject({ roundTripMs: 120, peers, timeline: moving })
      expect(transport.request.mock.calls[1]?.[0]).toEqual({ action: 'join', roomId: 'room-1', generation: 9, mediaId })
      expect(current).toEqual({ positionMs: 10060, playing: true })
      expect(session.getDriftMs()).toBe(0)
      now += 1600
      expect(session.getDriftMs()).toBe(-1600)
      transport.request.mockResolvedValueOnce({ ...snapshot, timeline: { ...moving, sampledAtMs: 2660, positionMs: 11660 } })
      await Promise.all([session.resume(), session.resume()])
      expect(transport.request).toHaveBeenCalledTimes(4)
      expect(current.positionMs).toBe(11660)
      expect(await session.command({ action: 'pause' })).toBe(false)
      expect(changes).toHaveBeenCalled()
      unsubscribe()
      changes.mockClear()
      session.dispose()
      expect(changes).not.toHaveBeenCalled()
    } finally { clock.mockRestore() }
  })

  it('binds host create, applied command, decoder readback and acknowledgement to the same receipt', async () => {
    const current = decoder()
    const session = new RemoteSyncPlaySession({ mediaId, readDecoder: () => current })
    const status = vi.fn()
    const apply = vi.fn(async (_command, _signal, target) => { Object.assign(current, target); return true })
    session.setLocalApplyHandler(apply, status)
    transport.request.mockResolvedValueOnce(caps).mockResolvedValueOnce(joined).mockResolvedValueOnce(resumed)
    await session.negotiate()
    await session.create()
    expect(transport.request.mock.calls[1]?.[0]).toEqual({ action: 'create', mediaId, positionMs: 6000, playing: false })
    transport.request.mockImplementationOnce(async request => {
      expect(request.mediaId).toBe(mediaId)
      return { _httpOk: true, ok: true, selfDeviceId: 'room-host', command: { ...room, sequence: 3, accepted: true },
        timeline: { ...timeline, positionMs: 30000, commandId: request.commandId, commandSequence: 3, sampledAtMs: 2000 } }
    }).mockImplementationOnce(async request => ({
      _httpOk: true, ok: true, selfDeviceId: 'room-host', acknowledgement: { ...request, deviceId: 'room-host', sampledAtMs: 2020 },
    }))
    expect(await session.command({ action: 'seek', positionMs: 30000 })).toBe(true)
    expect(apply).toHaveBeenCalledTimes(1)
    expect(transport.request.mock.calls[4]?.[0]).toEqual({
      action: 'ack', mediaId, sequence: 3, roomId: room.roomId, generation: 9,
      commandId: transport.request.mock.calls[3]?.[0].commandId, positionMs: 30000, playing: false, applied: true,
    })
    expect(status.mock.calls).toEqual([['accepted', 3], ['applied', 3]])
    expect(session.getSnapshot()?.acknowledgements).toMatchObject([{ deviceId: 'room-host', sequence: 3, applied: true }])
    session.dispose()
  })

  it('closes host authority before transfer and requires the requested peer in a fresh roster', async () => {
    const session = new RemoteSyncPlaySession({ mediaId, readDecoder: decoder })
    const transfer = deferred<unknown>()
    const member = { ...room, sequence: 3, role: 'member' }
    const transferred = [{ ...peers[0], role: 'member' }, { ...peers[1], role: 'host' }]
    transport.request.mockResolvedValueOnce(caps).mockResolvedValueOnce(joined).mockResolvedValueOnce(resumed)
      .mockReturnValueOnce(transfer.promise).mockResolvedValueOnce({ ...resumed, peers: transferred, snapshot: member })
    await session.negotiate()
    await session.create()
    expect(await session.handoff('unlisted')).toBe(false)
    const moved = session.handoff('room-peer')
    expect(session.getSnapshot()?.role).toBe('member')
    expect(await session.command({ action: 'play' })).toBe(false)
    expect(transport.request.mock.calls.at(-1)?.[0]).toEqual({
      action: 'handoff', roomId: room.roomId, generation: 9, mediaId, targetDeviceId: 'room-peer',
    })
    for (const listener of transport.eventListeners) listener({ ...member, mediaId, kind: 'host_transferred' })
    transfer.resolve({ ...joined, room: member })
    expect(await moved).toBe(true)
    expect(transport.request.mock.calls.at(-1)?.[0]).toEqual({ action: 'resume', roomId: room.roomId, generation: 9, mediaId })
    expect(await session.command({ action: 'play' })).toBe(false)
    transport.request.mockResolvedValueOnce({ ...joined, room: { ...member, sequence: 4, memberCount: 1 } })
    expect(await session.leave()).toBe(true)
    expect(transport.request.mock.calls.at(-1)?.[0]).toMatchObject({ action: 'leave', mediaId })
    session.dispose()
  })

  it('reports measured negative instead of accepting a false decoder success and permits a later correction', async () => {
    const current = decoder()
    const session = new RemoteSyncPlaySession({ mediaId, readDecoder: () => current })
    const status = vi.fn()
    const apply = vi.fn().mockResolvedValue(true)
    const pending = { ...timeline, commandId: '9.3.cmd', commandSequence: 3, positionMs: 40000 }
    const stale = { ...resumed, snapshot: { ...room, sequence: 3 }, timeline: pending }
    const negative = { ...current, roomId: room.roomId, generation: 9, mediaId, sequence: 3, commandId: pending.commandId,
      applied: false, sampledAtMs: 1100, deviceId: 'room-host' }
    const recovered = { ...stale, timeline: { ...pending, sampledAtMs: 1300 }, acknowledgements: [negative] }
    transport.request.mockResolvedValueOnce(caps).mockResolvedValueOnce(joined).mockResolvedValueOnce(stale)
      .mockResolvedValueOnce({ ...joined, acknowledgement: negative })
      .mockResolvedValueOnce(recovered).mockResolvedValueOnce(recovered)
      .mockResolvedValueOnce({ ...joined, acknowledgement: { ...negative, applied: true, positionMs: 40000, sampledAtMs: 1320 } })
    session.setLocalApplyHandler(apply, status)
    await session.negotiate()
    await session.create()
    expect(transport.request.mock.calls[3]?.[0]).toMatchObject({ action: 'ack', applied: false, positionMs: 6000, playing: false })
    expect(status).toHaveBeenLastCalledWith('not_applied', 3)
    await session.resume()
    expect(transport.request).toHaveBeenCalledTimes(5)
    apply.mockImplementationOnce(async (_command, _signal, target) => { Object.assign(current, target); return true })
    await session.resume()
    expect(transport.request.mock.calls[6]?.[0]).toMatchObject({ action: 'ack', applied: true, positionMs: 40000 })
    expect(status).toHaveBeenLastCalledWith('applied', 3)
    session.dispose()
  })

  it('treats an event as a hint, ignores foreign media, and cancels a superseded apply on disconnect', async () => {
    const session = new RemoteSyncPlaySession({ mediaId, readDecoder: decoder })
    const status = vi.fn()
    const flight = deferred<boolean>()
    const apply = vi.fn((_command: unknown, _signal: AbortSignal) => flight.promise)
    session.setLocalApplyHandler(apply, status)
    const event = { ...room, sequence: 3, mediaId, kind: 'command', command: { action: 'seek', positionMs: 1234 } }
    const changed = { ...timeline, positionMs: 42000, commandId: '9.3.seek', commandSequence: 3 }
    transport.request.mockResolvedValueOnce(caps).mockResolvedValueOnce(joined).mockResolvedValueOnce(resumed)
      .mockResolvedValueOnce({ ...resumed, snapshot: { ...room, sequence: 3 }, timeline: changed })
    await session.negotiate()
    await session.create()
    for (const listener of transport.eventListeners) listener({ ...event, mediaId: 'b'.repeat(64) })
    expect(transport.request).toHaveBeenCalledTimes(3)
    for (const listener of transport.eventListeners) listener(event)
    await vi.waitFor(() => expect(apply).toHaveBeenCalledTimes(1))
    expect(apply).toHaveBeenCalledWith({ action: 'seek', positionMs: 42000 }, expect.any(AbortSignal), { positionMs: 42000, playing: false })
    transport.status = 'disconnected'
    for (const listener of transport.stateListeners) listener()
    expect(apply.mock.calls[0]?.[1].aborted).toBe(true)
    expect(session.getDriftMs()).toBeNull()
    flight.resolve(true)
    await Promise.resolve()
    expect(transport.request).toHaveBeenCalledTimes(4)
    expect(status).not.toHaveBeenCalledWith('applied', 3)
    const promoted = [{ ...peers[0], role: 'member' }, { ...peers[1], role: 'host' }]
    transport.request.mockResolvedValueOnce({ ...resumed, snapshot: { ...room, sequence: 5, role: 'member' }, peers: promoted,
      timeline: { ...timeline, commandId: '9.4.updated', commandSequence: 4, sampledAtMs: 8000 },
      acknowledgements: [{ ...decoder(), sequence: 4, commandId: '9.4.updated', mediaId, deviceId: 'room-host',
        roomId: room.roomId, generation: 9, applied: true, sampledAtMs: 7900 }] })
    transport.status = 'connected'
    for (const listener of transport.stateListeners) listener()
    await vi.waitFor(() => expect(session.getSnapshot()).toMatchObject({ sequence: 5, role: 'member' }))
    expect(await session.command({ action: 'play' })).toBe(false)
    expect(apply).toHaveBeenCalledTimes(1)
    session.dispose()
  })

  it.each(['create', 'join'] as const)('cleans up a late %s after local playback is retired without applying anything', async action => {
    let current = true
    const session = new RemoteSyncPlaySession({ mediaId, readDecoder: decoder, isCurrent: () => current })
    const apply = vi.fn()
    const flight = deferred<unknown>()
    transport.request.mockResolvedValueOnce(caps).mockReturnValueOnce(flight.promise)
    session.setLocalApplyHandler(apply)
    await session.negotiate()
    const pending = action === 'create' ? session.create() : session.join(room.roomId, room.generation)
    current = false
    flight.resolve(action === 'create' ? joined : { ...joined, room: { ...room, role: 'member' }, selfDeviceId: 'room-peer' })
    expect(await pending).toBeNull()
    expect(transport.request.mock.calls.at(-1)?.[0]).toEqual({ action: 'leave', roomId: room.roomId, generation: 9, mediaId })
    expect(apply).not.toHaveBeenCalled()
    session.dispose()
  })

  it('does not leave a newer membership from a late join receipt after a component is replaced', async () => {
    const old = new RemoteSyncPlaySession({ mediaId, readDecoder: decoder })
    const fresh = new RemoteSyncPlaySession({ mediaId, readDecoder: decoder })
    const flight = deferred<unknown>()
    const member = { ...room, role: 'member' }
    const accepted = { ...joined, room: member, selfDeviceId: 'room-peer' }
    transport.request.mockResolvedValueOnce(caps).mockReturnValueOnce(flight.promise)
      .mockResolvedValueOnce(caps).mockResolvedValueOnce(accepted)
      .mockResolvedValueOnce({ ...resumed, snapshot: member, selfDeviceId: 'room-peer' })
    await old.negotiate()
    const pending = old.join(room.roomId, 9)
    old.dispose()
    await fresh.negotiate()
    expect(await fresh.join(room.roomId, 9)).toMatchObject({ sequence: 2, role: 'member' })
    flight.resolve(accepted)
    expect(await pending).toBeNull()
    expect(transport.request.mock.calls.map(([r]) => r.action)).toEqual(['capabilities', 'join', 'capabilities', 'join', 'resume'])
    fresh.dispose()
  })

  it.each(['edition', 'peer', 'roster', 'command', 'clock'] as const)('rejects a malformed %s before touching the decoder', async fault => {
    const session = new RemoteSyncPlaySession({ mediaId, readDecoder: decoder })
    const apply = vi.fn()
    session.setLocalApplyHandler(apply)
    const malformed = {
      ...resumed, timeline: { ...timeline, positionMs: 9000 },
      ...({
        edition: { timeline: { ...timeline, mediaId: 'b'.repeat(64) } },
        peer: { selfDeviceId: 'unlisted' },
        roster: { peers: [peers[0], peers[0]] },
        command: { timeline: { ...timeline, commandId: '9.4.new', commandSequence: 4 } },
        clock: { timeline: { ...timeline, sampledAtMs: -1 } },
      }[fault]),
    }
    transport.request.mockResolvedValueOnce(caps).mockResolvedValueOnce(joined).mockResolvedValueOnce(malformed)
    await session.negotiate()
    expect(await session.create()).toBeNull()
    expect(session.getState()).toBe('error')
    expect(apply).not.toHaveBeenCalled()
    session.dispose()
  })

  it('resumes a roster change occupying a pending command number without waiting for its rejection', async () => {
    const session = new RemoteSyncPlaySession({ mediaId, readDecoder: decoder })
    const flight = deferred<unknown>()
    const apply = vi.fn()
    session.setLocalApplyHandler(apply)
    transport.request.mockResolvedValueOnce(caps).mockResolvedValueOnce(joined).mockResolvedValueOnce(resumed)
      .mockReturnValueOnce(flight.promise).mockResolvedValueOnce({ ...resumed,
        snapshot: { ...room, sequence: 3, memberCount: 1 }, peers: [peers[0]] })
    await session.negotiate()
    await session.create()
    const command = session.command({ action: 'play' })
    await vi.waitFor(() => expect(transport.request).toHaveBeenCalledTimes(4))
    for (const listener of transport.eventListeners) listener({ ...room, kind: 'member_left', mediaId, sequence: 3 })
    await vi.waitFor(() => expect(session.getSnapshot()).toMatchObject({ role: 'host', sequence: 3, memberCount: 1 }))
    flight.resolve({ _httpOk: false, _httpStatus: 409 })
    expect(await command).toBe(false)
    expect(apply).not.toHaveBeenCalled()
    expect(transport.request).toHaveBeenCalledTimes(5)
    session.dispose()
  })

  it('rejects leave for a different edition after reconciling a missed role transfer', async () => {
    const session = new RemoteSyncPlaySession({ mediaId, readDecoder: decoder })
    const member = { ...room, role: 'member', sequence: 3 }
    transport.request.mockResolvedValueOnce(caps).mockResolvedValueOnce(joined).mockResolvedValueOnce(resumed)
      .mockResolvedValueOnce({ _httpOk: false, _httpStatus: 409 })
      .mockResolvedValueOnce({ ...resumed, snapshot: member, peers: [{ ...peers[0], role: 'member' }, { ...peers[1], role: 'host' }] })
      .mockResolvedValueOnce({ ...joined, timeline: { ...timeline, mediaId: 'f'.repeat(64) }, room: { ...member, sequence: 4, memberCount: 1 } })
    await session.negotiate()
    await session.create()
    expect(await session.command({ action: 'play' })).toBe(false)
    expect(session.getSnapshot()).toMatchObject({ role: 'member', sequence: 3 })
    expect(await session.leave()).toBe(false)
    expect(session.getState()).toBe('error')
    session.dispose()
  })

  it('does not publish decoder success if the acknowledgement belongs to another device', async () => {
    const session = new RemoteSyncPlaySession({ mediaId, readDecoder: decoder })
    const status = vi.fn()
    session.setLocalApplyHandler(async () => true, status)
    transport.request.mockResolvedValueOnce(caps).mockResolvedValueOnce(joined).mockResolvedValueOnce(resumed)
      .mockImplementationOnce(async request => ({ ...joined, command: { ...room, sequence: 3, accepted: true },
        timeline: { ...timeline, commandSequence: 3, commandId: request.commandId } }))
      .mockImplementationOnce(async request => ({ ...joined, acknowledgement: { ...request, sampledAtMs: 2000, deviceId: 'room-peer' } }))
    await session.negotiate()
    await session.create()
    expect(await session.command({ action: 'pause' })).toBe(true)
    expect(status.mock.calls).toEqual([['accepted', 3], ['unknown', 3]])
    expect(session.getSnapshot()?.acknowledgements).toEqual([])
    session.dispose()
  })

  it('fences a decoder completion after the mounted stream retires without awaiting a client disconnect', async () => {
    let active = true
    const session = new RemoteSyncPlaySession({ mediaId, readDecoder: decoder, isCurrent: () => active })
    const status = vi.fn()
    session.setLocalApplyHandler(async () => { active = false; return true }, status)
    transport.request.mockResolvedValueOnce(caps).mockResolvedValueOnce(joined).mockResolvedValueOnce(resumed)
      .mockImplementationOnce(async request => ({ ...joined, command: { ...room, sequence: 3, accepted: true },
        timeline: { ...timeline, commandSequence: 3, commandId: request.commandId } }))
    await session.negotiate()
    await session.create()
    expect(await session.command({ action: 'pause' })).toBe(false)
    expect(status.mock.calls).toEqual([['accepted', 3]])
    expect(transport.request).toHaveBeenCalledTimes(4)
    expect(session.getDriftMs()).toBeNull()
    session.dispose()
  })

  it('withdraws host controls on a lost poll until a new authoritative snapshot arrives', async () => {
    const session = new RemoteSyncPlaySession({ mediaId, readDecoder: decoder })
    const status = vi.fn()
    session.setLocalApplyHandler(async () => true, status)
    transport.request.mockResolvedValueOnce(caps).mockResolvedValueOnce(joined).mockResolvedValueOnce(resumed)
      .mockResolvedValueOnce(null).mockResolvedValueOnce(resumed)
    await session.negotiate()
    await session.create()
    expect(await session.resume()).toBeNull()
    expect(session.getSnapshot()?.role).toBe('member')
    expect(session.getDriftMs()).toBeNull()
    expect(status).toHaveBeenCalledWith('unknown', 2)
    expect(await session.command({ action: 'pause' })).toBe(false)
    expect(await session.resume()).toMatchObject({ role: 'host', sequence: 2 })
    expect(session.getDriftMs()).toBe(0)
    session.dispose()
  })

  it('supersedes a stale transfer confirmation when another event arrives during the roster read', async () => {
    const session = new RemoteSyncPlaySession({ mediaId, readDecoder: decoder })
    const waiting = deferred<unknown>()
    const member = { ...room, role: 'member', sequence: 3 }
    transport.request.mockResolvedValueOnce(caps).mockResolvedValueOnce(joined).mockResolvedValueOnce(resumed)
      .mockResolvedValueOnce({ ...joined, room: member }).mockReturnValueOnce(waiting.promise)
      .mockResolvedValueOnce({ ...resumed, snapshot: { ...room, sequence: 4 } })
    await session.negotiate()
    await session.create()
    const handoff = session.handoff('room-peer')
    await vi.waitFor(() => expect(transport.request).toHaveBeenCalledTimes(5))
    for (const listener of transport.eventListeners) listener({ ...room, mediaId, kind: 'host_transferred', sequence: 4 })
    waiting.resolve({ ...resumed, snapshot: member, peers: [{ ...peers[0], role: 'member' }, { ...peers[1], role: 'host' }] })
    expect(await handoff).toBe(false)
    await vi.waitFor(() => expect(session.getSnapshot()).toMatchObject({ role: 'host', sequence: 4 }))
    session.dispose()
  })
})
