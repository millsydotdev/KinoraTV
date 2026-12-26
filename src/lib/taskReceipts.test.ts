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
    expect(readTaskReceipts(storage, 'fixture', 2)).toEqual({rows:[],unavailable:false})
    expect(storage.getItem(taskReceiptKey(initial))).toBe(done)
    const next: TaskReceipt = {...initial,id:'task-123-new-owner',profileCreatedAt:2}
    expect(writeTaskReceipt(storage,next,null)).toBeTruthy()
    expect(readTaskReceipts(storage,'fixture',2).rows.map(x=>x.receipt)).toEqual([next])
    expect(readTaskReceipts(storage,'fixture',1).rows.map(x=>x.receipt)).toEqual([result])
    expect(storage.getItem(taskReceiptKey(initial))).toBe(done)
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
  it('refuses malformed or changed observed rows even with unchanged storage length', () => {
    const storage=fixtureStorage()
    const raw=writeTaskReceipt(storage,initial,null)!
    const key=taskReceiptKey(initial)
    const originalGet=storage.getItem, replacement=JSON.stringify({...initial,status:'failed',completedAt:456})
    let reads=0
    storage.getItem=(k)=>{
      if(k===key&&++reads===2)storage.setItem(k,replacement)
      return originalGet(k)
    }
    expect(readTaskReceipts(storage,'fixture',1)).toEqual({rows:[],unavailable:true})
    expect(originalGet(key)).toBe(replacement)
    storage.getItem=originalGet
    storage.setItem(key,JSON.stringify({...initial,profileCreatedAt:0,status:'broken'}))
    expect(readTaskReceipts(storage,'fixture',1)).toEqual({rows:[],unavailable:true})
    storage.setItem(key,raw)
    const originalKey=storage.key
    let enumeration=0
    storage.key=(i)=>{
      if(++enumeration===2){
        storage.removeItem(key)
        storage.setItem('unrelated','retained')
      }
      return originalKey(i)
    }
    expect(readTaskReceipts(storage,'fixture',1)).toEqual({rows:[],unavailable:true})
    expect(storage.getItem('unrelated')).toBe('retained')
    storage.key=originalKey;storage.removeItem('unrelated');storage.setItem(key,raw);enumeration=0
    storage.key=(i)=>{if(++enumeration===2)storage.setItem(key,replacement);return originalKey(i)}
    expect(readTaskReceipts(storage,'fixture',1)).toEqual({rows:[],unavailable:true})
    expect(storage.getItem(key)).toBe(replacement)
  })

  it('refuses a write or deletion when the exact read synchronously retires and readmits the owner', () => {
    const storage=fixtureStorage()
    const key=taskReceiptKey(initial), raw=writeTaskReceipt(storage,initial,null)!
    const originalGet=storage.getItem
    let epoch=1
    const captured=epoch
    storage.getItem=(k)=>{const value=originalGet(k);if(k===key){epoch+=2}return value}
    expect(writeTaskReceipt(storage,{...initial,status:'completed',completedAt:456},raw,()=>epoch===captured)).toBeNull()
    expect(originalGet(key)).toBe(raw)
    const removalEpoch=epoch
    expect(removeTaskReceipt(storage,initial,raw,()=>epoch===removalEpoch)).toBe(false)
    expect(originalGet(key)).toBe(raw)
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
