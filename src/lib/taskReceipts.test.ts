import { describe, expect, it } from 'vitest'
import { parseTaskReceipt, readTaskReceipts, removeTaskReceipt, taskReceiptKey, writeTaskReceipt, type TaskReceipt } from './taskReceipts'

function fixtureStorage() {
  const map = new Map<string, string>()
  return { get length() { return map.size }, key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => { map.set(key, value) },
    removeItem: (key: string) => { map.delete(key) } }
}
const initial: TaskReceipt = { id: 'task-123-test', profileId: 'fixture', profileCreatedAt: 1, kind: 'local-scan', status: 'running', startedAt: 123 }
describe('checked task history receipts', () => {
  it('stores only generic exact operation receipts, and accepts only the exact previous revision', () => {
    const storage = fixtureStorage()
    const pending = writeTaskReceipt(storage, initial, null)!
    expect(pending).toBeTruthy()
    const result: TaskReceipt = { ...initial, status: 'completed', completedAt: 456, warningCount: 2 }
    expect(writeTaskReceipt(storage, result, null)).toBeNull()
    const done = writeTaskReceipt(storage, result, pending)!
    expect(readTaskReceipts(storage, 'fixture', 1).rows[0]?.receipt).toEqual(result)
    expect(readTaskReceipts(storage, 'someone', 1).rows).toEqual([])
    expect(readTaskReceipts(storage, 'fixture', 2).unavailable).toBe(true)
    expect(removeTaskReceipt(storage, result, pending)).toBe(false)
    expect(removeTaskReceipt(storage, result, done)).toBe(true)
    expect(readTaskReceipts(storage, 'fixture', 1).rows).toEqual([])
  })
  it('does not retain payloads, URLs or credentials when reading malformed external fields', () => {
    const raw = JSON.stringify({ ...initial, name: 'private folder', error: 'private token', url: 'https://private.example' })
    expect(parseTaskReceipt(raw, 'fixture', 1)).toEqual(initial)
    expect(parseTaskReceipt(JSON.stringify({ ...initial, status: 'completed' }), 'fixture', 1)).toBeNull()
    expect(parseTaskReceipt(JSON.stringify({ ...initial, kind: 'arbitrary' }), 'fixture', 1)).toBeNull()
  })
  it('rechecks the exact empty slot after enumeration before a new write', () => {
    const storage = fixtureStorage()
    storage.setItem('unrelated', 'value')
    const key = taskReceiptKey(initial)
    const readKey = storage.key
    storage.key = (i) => {
      const found = readKey(i)
      storage.removeItem('unrelated')
      storage.setItem(key, 'concurrent replacement')
      return found
    }
    expect(writeTaskReceipt(storage, initial, null)).toBeNull()
    expect(storage.getItem(key)).toBe('concurrent replacement')
  })
  it('refuses overflow and unavailable readback, without replacing stored history', () => {
    const storage = fixtureStorage()
    for (let i = 0; i < 40; i++) expect(writeTaskReceipt(storage, { ...initial, id: `task-123-test${i}` }, null)).toBeTruthy()
    expect(writeTaskReceipt(storage, { ...initial, id: 'task-123-newx' }, null)).toBeNull()
    expect(readTaskReceipts(storage, 'fixture', 1).rows).toHaveLength(40)
    const broken = fixtureStorage()
    broken.setItem = () => {}
    expect(writeTaskReceipt(broken, initial, null)).toBeNull()
    expect(broken.getItem(taskReceiptKey(initial))).toBeNull()
  })
})
