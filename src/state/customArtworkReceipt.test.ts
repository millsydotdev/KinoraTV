// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearCustomArtworksForTesting, deleteCustomArtwork, getCustomArtwork, hydrateCustomArtworkFromIDB,
  listCustomArtworks, readCustomArtworkStorage, recheckCustomArtworkStorage,
  recoverLegacyCustomArtwork, saveCustomArtwork, type CustomArtworkRecord } from './customArtwork'

// Happy DOM Storage is a proxy. A Vitest spy can survive restoreAllMocks;
// bind the original methods before any fixture and explicitly restore them.
const originalSetItem = localStorage.setItem.bind(localStorage)
const originalGetItem = localStorage.getItem.bind(localStorage)
const fixtureSetItem = (writer: typeof localStorage.setItem) => Object.defineProperty(localStorage, 'setItem', {value: writer, configurable: true, writable: true})
const fixtureGetItem = (reader: typeof localStorage.getItem) => Object.defineProperty(localStorage, 'getItem', {value: reader, configurable: true, writable: true})
const restoreStorageFixture = () => { fixtureSetItem(originalSetItem); fixtureGetItem(originalGetItem) }

const artworkStorageSlot = 'kinora.custom_artwork.v1'
const entry = { contentId: 'movie:owned', title: 'Owned', artworkType: 'movie-poster', aspectRatio: '2:3',
  dataUrl: 'data:image/png;base64,QUJD', fileName: 'owned.png', fileSize: 3, width: 2, height: 3, mimeType: 'image/png' } as const
beforeEach(() => { restoreStorageFixture(); clearCustomArtworksForTesting(); expect(originalGetItem(artworkStorageSlot)).toBeNull() })
afterEach(() => { vi.restoreAllMocks(); restoreStorageFixture(); clearCustomArtworksForTesting() })

describe('exact custom artwork persistence', () => {
  it('refuses silent no-op save and removal, keeping the exact committed entry', () => {
    const existing = saveCustomArtwork(entry)
    const raw = localStorage.getItem(artworkStorageSlot)
    fixtureSetItem(() => {})
    expect(() => saveCustomArtwork({...entry, title: 'Not saved'}, {expected: existing})).toThrow()
    expect(deleteCustomArtwork(entry.contentId,{expected: existing})).toBe(false)
    expect(localStorage.getItem(artworkStorageSlot)).toBe(raw)
    expect(getCustomArtwork(entry.contentId, entry.artworkType)).toEqual(existing)
  })
  it('fences a write with refused readback, never publishes success, then explicitly rechecks', async () => {
    const existing = saveCustomArtwork(entry)
    fixtureSetItem((k,v) => {
      originalSetItem(k,v)
      fixtureGetItem(() => { throw new Error('readback refused') })
    })
    expect(() => saveCustomArtwork({...entry, title:'Actually stored but not confirmed'}, {expected:existing})).toThrow(/could not be confirmed/)
    expect(readCustomArtworkStorage().status).toBe('uncertain')
    expect(listCustomArtworks()).toEqual([existing])
    expect(() => saveCustomArtwork({...entry,title:'Second attempt'})).toThrow()
    expect(JSON.parse(originalGetItem(artworkStorageSlot)!)[entry.contentId].title).toBe('Actually stored but not confirmed')
    restoreStorageFixture()
    await recheckCustomArtworkStorage()
    expect(readCustomArtworkStorage().status).toBe('ready')
    expect(listCustomArtworks()[0]?.title).toBe('Actually stored but not confirmed')
    expect(() => saveCustomArtwork({...entry,title:'Stale replacement'},{expected:existing})).toThrow()
  })
  it('preserves external newer bytes and refuses stale or lost owners without rollback', async () => {
    const existing = saveCustomArtwork(entry)
    let owner = true
    fixtureSetItem((k,v) => { originalSetItem(k,v); owner = false })
    expect(() => saveCustomArtwork({...entry,title:'Owner changed'}, {expected:existing,isCurrent:()=>owner})).toThrow(/could not be confirmed/)
    expect(listCustomArtworks()).toEqual([existing])
    expect(JSON.parse(originalGetItem(artworkStorageSlot)!)[entry.contentId].title).toBe('Owner changed')
    restoreStorageFixture(); await recheckCustomArtworkStorage()
    const checked = listCustomArtworks()[0]!
    fixtureSetItem((k,v) => {
      originalSetItem(k,JSON.stringify({...JSON.parse(v),foreign:{...checked,contentId:'foreign'}}))
    })
    expect(() => saveCustomArtwork({...entry,title:'Concurrent writer'},{expected:checked})).toThrow(/could not be confirmed/)
    expect(JSON.parse(localStorage.getItem(artworkStorageSlot)!)).toHaveProperty('foreign')
    restoreStorageFixture(); await recheckCustomArtworkStorage()
    expect(listCustomArtworks().some(a=>a.contentId==='foreign')).toBe(true)
  })
  it('does not overwrite corruption or resurrect a known removed canonical record', () => {
    saveCustomArtwork(entry)
    localStorage.setItem(artworkStorageSlot,'{"corrupt":true}')
    expect(() => saveCustomArtwork(entry)).toThrow()
    expect(localStorage.getItem(artworkStorageSlot)).toBe('{"corrupt":true}')
    localStorage.removeItem(artworkStorageSlot)
    expect(readCustomArtworkStorage().status).toBe('unavailable')
    expect(listCustomArtworks()).toEqual([])
    expect(() => saveCustomArtwork(entry)).toThrow()
    expect(localStorage.getItem(artworkStorageSlot)).toBeNull()
  })
  it('holds historical mirror rows until a complete read transaction and explicitly recovers without deleting the mirror', async () => {
    const original = saveCustomArtwork(entry)
    const another = saveCustomArtwork({...entry,contentId:'series:second',title:'Second owned title',artworkType:'series-poster'})
    clearCustomArtworksForTesting()
    type Request = {result?:unknown; onsuccess?:()=>void}
    const request:Request={}, read:Request={}
    const tx:{objectStore:()=>{getAll:()=>Request};abort:()=>void;onabort?:()=>void;oncomplete?:()=>void} = {
      objectStore:()=>({getAll:()=>read}), abort:()=>tx.onabort?.(),
    }
    const rows:CustomArtworkRecord[]=[original,another]
    const readonly = vi.fn((_store:unknown,mode:string)=>{
      expect(mode).toBe('readonly')
      return tx
    })
    const db={transaction:readonly,close:vi.fn(),objectStoreNames:{contains:()=>true}}
    const descriptor=Object.getOwnPropertyDescriptor(window,'indexedDB')
    Object.defineProperty(window,'indexedDB',{configurable:true,value:{open(){request.result=db;return request}}})
    try {
      const pending=hydrateCustomArtworkFromIDB()
      request.onsuccess?.()
      read.result=rows;read.onsuccess?.()
      expect(readCustomArtworkStorage().status).toBe('checking')
      expect(() => saveCustomArtwork(entry)).toThrow()
      tx.oncomplete?.();await pending
      expect(readCustomArtworkStorage().status).toBe('legacy-recovery')
      expect(readCustomArtworkStorage().legacyCount).toBe(2)
      expect(localStorage.getItem(artworkStorageSlot)).toBeNull()
      expect(listCustomArtworks()).toEqual([])
      expect(recoverLegacyCustomArtwork(()=>false)).toBe(false)
      expect(recoverLegacyCustomArtwork(()=>true)).toBe(true)
      expect(listCustomArtworks()).toHaveLength(2)
      expect(listCustomArtworks()).toEqual(expect.arrayContaining([original,another]))
      expect(rows).toEqual([original,another])
      expect(readonly).toHaveBeenCalledTimes(1)
    } finally {
      if(descriptor) Object.defineProperty(window,'indexedDB',descriptor)
      else Reflect.deleteProperty(window,'indexedDB')
    }
  })
})
