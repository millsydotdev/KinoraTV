import { describe, expect, it } from 'vitest'
import { openPreferenceWriteSession, preferenceWriteLockName, type PreferenceLockManager } from './preferenceWriteAuthority'

class SharedLock implements PreferenceLockManager {
  held = false
  names: string[] = []
  async request<T>(name: string, options: { mode: 'exclusive'; ifAvailable: true }, callback: (lock: object | null) => T | PromiseLike<T>): Promise<T> {
    this.names.push(name)
    expect(options).toEqual({ mode: 'exclusive', ifAvailable: true })
    if (this.held) return await callback(null)
    this.held = true
    try { return await callback({}) }
    finally { this.held = false }
  }
}
const flush = async () => { await Promise.resolve(); await Promise.resolve() }

describe('cooperating origin-wide profile preference writer', () => {
  it('fails closed without a lock manager and on request rejection', async () => {
    expect(await openPreferenceWriteSession(undefined)).toBeNull()
    expect(await openPreferenceWriteSession({ request: async () => { throw Error('unsupported') } })).toBeNull()
  })
  it('excludes a second window and admits it after the first closes', async () => {
    const locks = new SharedLock()
    const first = (await openPreferenceWriteSession(locks))!
    expect(first.isAvailable()).toBe(true)
    expect(await openPreferenceWriteSession(locks)).toBeNull()
    expect(first.run(lease => lease.isHeld())).toEqual({ status: 'accepted', value: true })
    first.close(); await flush()
    expect(first.run(() => 1)).toEqual({ status: 'unavailable' })
    const next = (await openPreferenceWriteSession(locks))!
    expect(next.isAvailable()).toBe(true)
    expect(locks.names.every(name => name === preferenceWriteLockName)).toBe(true)
    next.close()
  })
  it('blocks reentrant same-realm ordinary writes during a transaction', async () => {
    const locks = new SharedLock()
    const session = (await openPreferenceWriteSession(locks))!
    expect(session.run(lease => {
      expect(lease.isHeld()).toBe(true)
      expect(session.run(() => 'stale')).toEqual({ status: 'unavailable' })
      return 7
    })).toEqual({ status: 'accepted', value: 7 })
    expect(session.isAvailable()).toBe(true)
    session.close()
  })
  it('retains the external lock while unmount closes a session during asynchronous backup recovery', async () => {
    const locks = new SharedLock()
    const session = (await openPreferenceWriteSession(locks))!
    let finish!: () => void
    const pause = new Promise<void>(resolve => { finish = resolve })
    let captured: { isHeld(): boolean } | undefined
    const pending = session.runExclusive(async lease => {
      captured = lease
      await pause
      expect(lease.isHeld()).toBe(true)
      return 'recovery finished'
    })
    expect(session.isAvailable()).toBe(false)
    expect(session.run(() => 'unsafe')).toEqual({ status: 'unavailable' })
    session.close()
    expect(await openPreferenceWriteSession(locks)).toBeNull()
    expect(session.run(() => 'unsafe')).toEqual({ status: 'unavailable' })
    finish()
    expect(await pending).toEqual({ status: 'accepted', value: 'recovery finished' })
    expect(captured?.isHeld()).toBe(false)
    await flush()
    const next = (await openPreferenceWriteSession(locks))!
    expect(next.isAvailable()).toBe(true)
    next.close()
  })
  it('a reserved lease pins authority through recovery and stale double release cannot release its successor', async () => {
    const locks = new SharedLock()
    const session = (await openPreferenceWriteSession(locks))!
    const reserved = session.reserve()!
    expect(reserved.isHeld()).toBe(true)
    expect(session.reserve()).toBeNull()
    expect(session.run(() => true)).toEqual({ status: 'unavailable' })
    reserved.release()
    const successor = session.reserve()!
    reserved.release()
    expect(successor.isHeld()).toBe(true)
    session.close()
    expect(await openPreferenceWriteSession(locks)).toBeNull()
    successor.release(); await flush()
    expect(successor.isHeld()).toBe(false)
    const next = (await openPreferenceWriteSession(locks))!
    next.close()
  })
  it('normally refuses competing writes between snapshot and set, with all participating owners using the same authority', async () => {
    const locks = new SharedLock()
    const session = (await openPreferenceWriteSession(locks))!
    let bytes = 'prior'
    let unblock!: () => void
    const pause = new Promise<void>(resolve => { unblock = resolve })
    const first = session.runExclusive(async lease => {
      const before = bytes
      await pause
      if (!lease.isHeld() || bytes !== before) throw Error('owner changed')
      bytes = 'first'
      return bytes
    })
    expect(await openPreferenceWriteSession(locks)).toBeNull()
    expect(session.run(() => { bytes = 'later'; return bytes })).toEqual({ status: 'unavailable' })
    unblock()
    expect(await first).toEqual({ status: 'accepted', value: 'first' })
    session.close(); await flush()
    const later = (await openPreferenceWriteSession(locks))!
    expect(later.run(() => { bytes += ':later'; return bytes })).toEqual({ status: 'accepted', value: 'first:later' })
    later.close()
  })
})
