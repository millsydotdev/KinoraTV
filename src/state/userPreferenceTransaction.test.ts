import { describe, expect, it } from 'vitest'
import { transactUserPreferences, type PreferenceRecord } from './userPreferenceTransaction'

const key = 'profile'
const original = JSON.stringify({ version: 1, ratings: { keep: 'like' }, cardDensity: 'comfortable' })
const fallback: PreferenceRecord = { version: 1, ratings: { stale: 'bad' } }
const patch = (record: PreferenceRecord): PreferenceRecord => ({ ...record, homeHubActivityVisibility: { tasks: false } })
const opts = { fallback, knownPresent: true, admitted: () => true, sideCurrent: () => true,
  validate: () => true, update: patch }
function fixture(initial: string | null = original) {
  let bytes = initial
  const storage = {
    getItem: (_key: string) => bytes,
    setItem: (_key: string, value: string) => { bytes = value },
  }
  return { storage, read: () => bytes, write: (value: string | null) => { bytes = value } }
}
describe('canonical user preference transaction', () => {
  it('preserves unrelated fields and admits independent sequential deltas', () => {
    const { storage, read } = fixture()
    expect(transactUserPreferences(storage, key, opts).status).toBe('confirmed')
    expect(transactUserPreferences(storage, key, { ...opts, update: current => ({ ...current, cardDensity: 'compact' }) }).status).toBe('confirmed')
    expect(JSON.parse(read()!)).toEqual({ version: 1, ratings: { keep: 'like' }, cardDensity: 'compact', homeHubActivityVisibility: { tasks: false } })
  })
  it('refuses invalid prior, canonical disappearance and unreadable input without overwriting', () => {
    for (const bytes of ['{', 'null', '[]', '{"version":2}']) {
      const { storage, read } = fixture(bytes)
      expect(transactUserPreferences(storage, key, opts).status).toBe('refused')
      expect(read()).toBe(bytes)
    }
    const { storage, read } = fixture(null)
    expect(transactUserPreferences(storage, key, opts).status).toBe('unconfirmed')
    expect(read()).toBeNull()
  })
  it('reports uncertainty after write then readback throws without performing any rollback', () => {
    const { storage, read } = fixture()
    let reads = 0, writes = 0
    const baseRead = storage.getItem, baseWrite = storage.setItem
    storage.getItem = k => { if (++reads >= 3) throw new Error('read failed'); return baseRead(k) }
    storage.setItem = (k, v) => { writes++; baseWrite(k, v) }
    expect(transactUserPreferences(storage, key, opts).status).toBe('unconfirmed')
    expect(writes).toBe(1)
    expect(JSON.parse(read()!).homeHubActivityVisibility.tasks).toBe(false)
  })
  it('never performs the V2 non-atomic rollback when a foreign writer changes after compare', () => {
    const { storage, write, read } = fixture()
    const external = JSON.stringify({ version: 1, externallyChanged: true })
    let reads = 0, writes = 0
    const baseRead = storage.getItem, baseWrite = storage.setItem
    storage.getItem = k => {
      if (++reads === 3) throw Error('fault after write')
      const observed = baseRead(k)
      // Give classification the attempted bytes, then a different writer
      // replaces them before any hypothetical rollback. No second write.
      if (reads === 4) write(external)
      return observed
    }
    storage.setItem = (k, v) => { writes++; baseWrite(k, v) }
    expect(transactUserPreferences(storage, key, opts).status).toBe('unconfirmed')
    expect(writes).toBe(1)
    expect(read()).toBe(external)
  })
  it('preserves competing bytes at readback and fences a changed owner', () => {
    const { storage, write, read } = fixture()
    const external = JSON.stringify({ version: 1, externallyChanged: true })
    let reads = 0
    const baseRead = storage.getItem
    storage.getItem = k => { if (++reads === 3) write(external); return baseRead(k) }
    expect(transactUserPreferences(storage, key, opts).status).toBe('unconfirmed')
    expect(read()).toBe(external)
    const second = fixture()
    let token = 'A1'
    const baseWrite = second.storage.setItem
    second.storage.setItem = (k, v) => { baseWrite(k, v); token = 'A2' }
    expect(transactUserPreferences(second.storage, key, { ...opts, admitted: () => token === 'A1' }).status).toBe('unconfirmed')
    expect(JSON.parse(second.read()!).homeHubActivityVisibility.tasks).toBe(false)
  })
  it('rejects reentrant writers on the same storage/key without blocking other keys', () => {
    const { storage, read } = fixture()
    let inner: string | undefined
    const baseWrite = storage.setItem
    storage.setItem = (k, v) => {
      inner = transactUserPreferences(storage, key, { ...opts, update: row => ({ ...row, reentrant: true }) }).status
      baseWrite(k, v)
    }
    expect(transactUserPreferences(storage, key, opts).status).toBe('confirmed')
    expect(inner).toBe('refused')
    expect(JSON.parse(read()!).reentrant).toBeUndefined()
  })
  it('confirms same-value reads, refuses changed side authority and preserves named reset fields', () => {
    const { storage, read } = fixture()
    expect(transactUserPreferences(storage, key, { ...opts, update: current => current }).status).toBe('confirmed')
    expect(read()).toBe(original)
    expect(transactUserPreferences(storage, key, { ...opts, sideCurrent: () => false }).status).toBe('refused')
    expect(read()).toBe(original)
    expect(transactUserPreferences(storage, key, opts).status).toBe('confirmed')
    expect(transactUserPreferences(storage, key, { ...opts, update: current => ({ ...current, homeHubActivityVisibility: undefined, cardDensity: 'comfortable' }) }).status).toBe('confirmed')
    expect(JSON.parse(read()!)).toEqual(JSON.parse(original))
  })
})
