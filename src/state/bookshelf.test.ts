// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { MAX_BOOK_FILE_BYTES } from '../lib/bookLimits'
import { BOOKSHELF_CAPACITY, BOOK_CACHE_OPERATION_TIMEOUT_MS, readBookshelf, saveBookshelfEntry, bookCacheKey, cacheBookFile, canMigrateLegacyBookCache, getBookshelfStorageKey, loadBookshelf, loadCachedBookFile, removeBookshelfEntry } from './bookshelf'

describe('profile-scoped book cache keys', () => {
  it('keeps the legacy default key while separating identical books across profiles', () => {
    expect(bookCacheKey('epub:sample-title')).toBe('epub:sample-title')
    expect(bookCacheKey('epub:sample-title', 'profile-a')).not.toBe(bookCacheKey('epub:sample-title', 'profile-b'))
  })

  it('migrates an unscoped cached file only when one profile owns its bookshelf entry', () => {
    localStorage.clear()
    localStorage.setItem(getBookshelfStorageKey('profile-a'), JSON.stringify([{ id: 'txt:private-file', title: 'Private file', author: 'Reader', format: 'txt', addedAt: '2026-12-08', lastOpenedAt: '2026-12-08' }]))
    expect(canMigrateLegacyBookCache('txt:private-file', 'profile-a')).toBe(true)

    localStorage.setItem(getBookshelfStorageKey('profile-b'), JSON.stringify([{ id: 'txt:private-file', title: 'Private file', author: 'Reader', format: 'txt', addedAt: '2026-12-08', lastOpenedAt: '2026-12-08' }]))
    expect(canMigrateLegacyBookCache('txt:private-file', 'profile-a')).toBe(false)
    expect(canMigrateLegacyBookCache('txt:private-file', 'profile-b')).toBe(false)
  })

  it('rejects cached files above the shared Reader file limit before reading them', async () => {
    const file = {
      name: 'Large.pdf',
      size: MAX_BOOK_FILE_BYTES + 1,
      arrayBuffer: () => { throw new Error('File bytes should not be read') },
    } as unknown as File

    await expect(cacheBookFile('pdf:large', file, 'profile-a')).resolves.toBe(false)
  })
})

describe('saved Bookshelf records', () => {
  it('keeps bounded local metadata per profile and drops unsupported optional artwork without losing books', () => {
    const item = {
      id: 'epub:sample',
      title: 'Sample',
      author: 'Reader',
      format: 'epub',
      addedAt: '2026-12-08T00:00:00.000Z',
      lastOpenedAt: '2026-12-08T00:00:00.000Z',
    }
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jVkYAAAAASUVORK5CYII='
    localStorage.clear()
    localStorage.setItem(getBookshelfStorageKey('profile-a'), JSON.stringify([
      { ...item, series: ' Test collection ', shelfCover: png },
      { ...item, id: 'epub:malformed', series: 'x'.repeat(161), shelfCover: 'https://fixture.invalid/cover.png' },
    ]))
    expect(loadBookshelf('profile-a')).toMatchObject([
      { ...item, series: 'Test collection', shelfCover: png },
      { ...item, id: 'epub:malformed', series: undefined, shelfCover: undefined },
    ])
    expect(loadBookshelf('profile-b')).toEqual([])
  })

  it('keeps valid legacy entries and skips malformed rows', () => {
    const valid = {
      id: 'txt:sample',
      title: 'Sample',
      author: 'Reader',
      format: 'txt',
      addedAt: '2026-12-08T00:00:00.000Z',
      lastOpenedAt: '2026-12-08T00:00:00.000Z',
    }
    localStorage.setItem(getBookshelfStorageKey('profile-a'), JSON.stringify([
      valid,
      null,
      { ...valid, format: 'other' },
      { ...valid, hasCachedFile: 'yes' },
    ]))

    expect(loadBookshelf('profile-a')).toEqual([valid])
  })
})

describe('receipt-first bookshelf removal', () => {
  const profile = 'remove-owner'
  const key = getBookshelfStorageKey(profile)
  const peerKey = getBookshelfStorageKey('remove-peer')
  const entry = {id:'txt:same-edition',title:'Exact owned book',author:'Reader',format:'txt',
    addedAt:'2026-12-10T00:00:00Z',lastOpenedAt:'2026-12-10T00:00:00Z',hasCachedFile:true}
  it('never opens the cache on metadata refusal, no-op write or missing readback', async () => {
    const bytes = JSON.stringify([entry])
    localStorage.setItem(key,bytes);localStorage.setItem(peerKey,bytes)
    const open = vi.fn(() => {throw Error('Unexpected cache access')})
    vi.stubGlobal('indexedDB',{open})
    const originalSet=localStorage.setItem.bind(localStorage)
    let mode='deny'
    const write=vi.spyOn(localStorage,'setItem').mockImplementation((name,value)=>{
      if(name===key && mode==='deny')throw Error('Fixture refusal')
      if(name===key && mode==='noop')return
      originalSet(name,value)
    })
    try {
      expect(await removeBookshelfEntry(entry.id,profile)).toEqual({status:'not-confirmed'})
      mode='noop'
      expect(await removeBookshelfEntry(entry.id,profile)).toEqual({status:'not-confirmed'})
      expect(open).not.toHaveBeenCalled()
      expect(localStorage.getItem(key)).toBe(bytes)
      expect(localStorage.getItem(peerKey)).toBe(bytes)
    } finally {write.mockRestore();vi.unstubAllGlobals()}
  })
  it('does not delete after metadata committed but readback was unavailable, and retry cannot infer owner from absent row', async () => {
    localStorage.setItem(key,JSON.stringify([entry]))
    const open=vi.fn(()=>{throw Error('Unexpected cache access')})
    vi.stubGlobal('indexedDB',{open})
    const readOriginal=localStorage.getItem.bind(localStorage)
    const writeOriginal=localStorage.setItem.bind(localStorage)
    let refuse=false
    const read=vi.spyOn(localStorage,'getItem').mockImplementation(name=>{
      if(name===key&&refuse)throw Error('Readback unavailable')
      return readOriginal(name)
    })
    const write=vi.spyOn(localStorage,'setItem').mockImplementation((name,value)=>{writeOriginal(name,value);if(name===key)refuse=true})
    try {
      expect(await removeBookshelfEntry(entry.id,profile)).toEqual({status:'not-confirmed'})
      refuse=false
      expect(await removeBookshelfEntry(entry.id,profile)).toEqual({status:'missing',entries:[]})
      expect(open).not.toHaveBeenCalled()
    }finally{read.mockRestore();write.mockRestore();vi.unstubAllGlobals()}
  })
  it('requires unique exact target and reports an unconfirmed cache cleanup without deleting sibling metadata', async () => {
    const peerBytes=JSON.stringify([entry]);localStorage.setItem(peerKey,peerBytes)
    const duplicate=JSON.stringify([entry,entry]);localStorage.setItem(key,duplicate)
    const open=vi.fn(()=>{throw Error('Fixture cache unavailable')})
    vi.stubGlobal('indexedDB',{open})
    try {
      expect(await removeBookshelfEntry(entry.id,profile)).toEqual({status:'not-confirmed'})
      expect(open).not.toHaveBeenCalled()
      expect(localStorage.getItem(key)).toBe(duplicate)
      const other={...entry,id:'txt:other',futureField:'preserve'}
      localStorage.setItem(key,JSON.stringify([entry,other]))
      const result=await removeBookshelfEntry(entry.id,profile)
      expect(result).toMatchObject({status:'removed',cleanup:'not-confirmed',entries:[other]})
      expect(JSON.parse(localStorage.getItem(key)!)).toEqual([other])
      expect(localStorage.getItem(peerKey)).toBe(peerBytes)
    }finally{vi.unstubAllGlobals()}
  })
})

describe('default raw cache retirement prevents cross-profile legacy inference', () => {
  const id = 'txt:default-retired-fixture'
  const key = getBookshelfStorageKey('default')
  const peer = 'default-retired-peer'
  const peerKey = getBookshelfStorageKey(peer)
  const fenceKey = 'kinora.bookshelf.retired-default-cache.v1.' + id
  const entry = { id, title: 'Exact default edition', author: 'Reader', format: 'txt',
    addedAt: '2026-12-12T00:00:00Z', lastOpenedAt: '2026-12-12T00:00:00Z', hasCachedFile: true }
  const original = JSON.stringify([entry])
  function setup() {
    localStorage.clear()
    localStorage.setItem(key, original)
    localStorage.setItem(peerKey, original)
  }

  it('keeps default bytes fenced when metadata was committed but readback is unavailable', async () => {
    setup()
    const open = vi.fn(() => { throw Error('Unexpected cache deletion') })
    vi.stubGlobal('indexedDB', { open })
    const read = localStorage.getItem.bind(localStorage)
    const write = localStorage.setItem.bind(localStorage)
    let unavailable = false
    const readSpy = vi.spyOn(localStorage, 'getItem').mockImplementation(name => {
      if (name === key && unavailable) throw Error('Readback unavailable')
      return read(name)
    })
    const writeSpy = vi.spyOn(localStorage, 'setItem').mockImplementation((name,value) => {
      write(name,value)
      if (name === key) unavailable = true
    })
    try {
      expect(await removeBookshelfEntry(id)).toEqual({ status: 'not-confirmed' })
      unavailable = false
      expect(localStorage.getItem(key)).toBe('[]')
      expect(localStorage.getItem(peerKey)).toBe(original)
      expect(localStorage.getItem(fenceKey)).not.toBeNull()
      expect(canMigrateLegacyBookCache(id, peer)).toBe(false)
      expect(await removeBookshelfEntry(id)).toEqual({ status: 'missing', entries: [] })
      expect(open).not.toHaveBeenCalled()
      expect(canMigrateLegacyBookCache(id, peer)).toBe(false)
    } finally { readSpy.mockRestore(); writeSpy.mockRestore(); vi.unstubAllGlobals(); localStorage.clear() }
  })

  it('refuses metadata removal before cache access if safety fence cannot be written and read back', async () => {
    setup()
    const write = localStorage.setItem.bind(localStorage)
    const open = vi.fn(() => { throw Error('Unexpected cache deletion') })
    vi.stubGlobal('indexedDB', { open })
    let mode: 'deny'|'noop' = 'deny'
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation((name,value) => {
      if (name === fenceKey) {
        if (mode === 'deny') throw Error('Fence storage unavailable')
        return
      }
      write(name,value)
    })
    try {
      expect(await removeBookshelfEntry(id)).toEqual({ status: 'not-confirmed' })
      mode = 'noop'
      expect(await removeBookshelfEntry(id)).toEqual({ status: 'not-confirmed' })
      expect(localStorage.getItem(key)).toBe(original)
      expect(localStorage.getItem(peerKey)).toBe(original)
      expect(open).not.toHaveBeenCalled()
    } finally { spy.mockRestore(); vi.unstubAllGlobals(); localStorage.clear() }
  })

  it('failed cache cleanup preserves a default fence and a peer read cannot migrate the retained unscoped blob', async () => {
    setup()
    vi.stubGlobal('indexedDB', { open: () => { throw Error('Cache unavailable') } })
    try {
      expect(await removeBookshelfEntry(id)).toEqual({ status: 'removed', entries: [], cleanup: 'not-confirmed' })
      expect(localStorage.getItem(fenceKey)).not.toBeNull()
      expect(localStorage.getItem(key)).toBe('[]')
      expect(localStorage.getItem(peerKey)).toBe(original)
      const raw = { name: 'default-only.txt', type: 'text/plain', buffer: new Uint8Array([9,8,7]).buffer }
      const get = vi.fn((cacheKey: string) => {
        const request: { result?: typeof raw; onsuccess?: () => void } = {}
        queueMicrotask(() => { request.result = cacheKey === id ? raw : undefined; request.onsuccess?.() })
        return request
      })
      const put = vi.fn(() => { throw Error('Unexpected cross-profile migration') })
      const readTransaction: { objectStore: () => {get: typeof get;put: typeof put}; oncomplete?: () => void } = {
        objectStore: () => ({get, put}),
      }
      const db = { transaction: () => { queueMicrotask(() => queueMicrotask(() => readTransaction.oncomplete?.())); return readTransaction }, close: vi.fn() }
      vi.stubGlobal('indexedDB', { open: () => {
        const request: { result?: typeof db; onsuccess?: () => void } = {}
        queueMicrotask(() => { request.result = db; request.onsuccess?.() })
        return request
      } })
      expect(await loadCachedBookFile(id, peer)).toEqual({status:'missing'})
      expect(get.mock.calls).toEqual([[bookCacheKey(id, peer)]])
      expect(put).not.toHaveBeenCalled()
      expect(raw.buffer.byteLength).toBe(3)
      expect(localStorage.getItem(peerKey)).toBe(original)
    } finally { vi.unstubAllGlobals(); localStorage.clear() }
  })

  it('confirmed exact default cache deletion releases the fence and leaves another profile cache key untouched', async () => {
    setup()
    const raw = new Map([[id, 'default'], [bookCacheKey(id, peer), 'peer']])
    const remove = vi.fn((cacheKey: string) => {
      queueMicrotask(() => { raw.delete(cacheKey); transaction.oncomplete?.() })
    })
    const transaction: { objectStore: () => { delete: typeof remove }; oncomplete?: () => void } = { objectStore: () => ({ delete: remove }) }
    const db = { transaction: () => transaction, close: vi.fn() }
    vi.stubGlobal('indexedDB', { open: () => {
      const request: { result?: typeof db; onsuccess?: () => void } = {}
      queueMicrotask(() => { request.result = db; request.onsuccess?.() })
      return request
    } })
    try {
      expect(await removeBookshelfEntry(id)).toEqual({ status: 'removed', entries: [], cleanup: 'confirmed' })
      expect(raw.get(id)).toBeUndefined()
      expect(raw.get(bookCacheKey(id, peer))).toBe('peer')
      expect(remove.mock.calls).toEqual([[id]])
      expect(localStorage.getItem(fenceKey)).toBeNull()
      expect(localStorage.getItem(peerKey)).toBe(original)
    } finally { vi.unstubAllGlobals(); localStorage.clear() }
  })
})

describe('new default raw cache has durable ownership before metadata', () => {
  it('fences a re-add before raw cache write even with absent default metadata, without changing peer progress', async () => {
    localStorage.clear()
    const id = 'txt:readded-default'
    const peer = 'readd-peer'
    const fence = 'kinora.bookshelf.retired-default-cache.v1.' + id
    const peerProgressKey = 'kinora.reading_progress.v1.' + peer
    localStorage.setItem(getBookshelfStorageKey(peer), JSON.stringify([{ id, title: 'Private fixture', author: 'Reader', format: 'txt', addedAt: '2026-12-08', lastOpenedAt: '2026-12-08' }]))
    localStorage.setItem(peerProgressKey, '{"checkpoint":1}')
    expect(canMigrateLegacyBookCache(id, peer)).toBe(true)
    const raw = new Map<string, unknown>()
    const put = vi.fn((value: unknown, key: string) => {
      expect(localStorage.getItem(fence)).toBe('1')
      expect(canMigrateLegacyBookCache(id, peer)).toBe(false)
      queueMicrotask(() => { raw.set(key, value); transaction.oncomplete?.() })
    })
    const transaction: {objectStore: () => {put: typeof put}; oncomplete?: () => void} = {
      objectStore: () => ({ put })
    }
    const db = {transaction: () => transaction, close: vi.fn()}
    vi.stubGlobal('indexedDB', {open: () => {
      const request: {result?: typeof db; onsuccess?: () => void} = {}
      queueMicrotask(() => { request.result = db; request.onsuccess?.() })
      return request
    }})
    try {
      const file = new File(['default private bytes'], 'private.txt', {type:'text/plain'})
      expect(await cacheBookFile(id,file)).toBe(true)
      expect(raw.has(id)).toBe(true)
      expect(localStorage.getItem(getBookshelfStorageKey('default'))).toBeNull()
      expect(canMigrateLegacyBookCache(id,peer)).toBe(false)
      expect(localStorage.getItem(peerProgressKey)).toBe('{"checkpoint":1}')
      const other = 'txt:fence-denied'
      const write = localStorage.setItem.bind(localStorage)
      const spy = vi.spyOn(localStorage,'setItem').mockImplementation((name,value) => {
        if (name.endsWith(other)) throw Error('Fence refused')
        write(name,value)
      })
      try {
        expect(await cacheBookFile(other,file)).toBe(false)
        expect(raw.has(other)).toBe(false)
        expect(put).toHaveBeenCalledTimes(1)
      } finally { spy.mockRestore() }
    } finally { vi.unstubAllGlobals(); localStorage.clear() }
  })
})


describe('receipt-first capacity and terminal cache operations', () => {
  const profile = 'capacity-owner'
  const key = getBookshelfStorageKey(profile)
  const peerKey = getBookshelfStorageKey('capacity-peer')
  const book = (i: number) => ({id:`txt:capacity-${i}`,title:`Authored ${i}`,author:'Reader',format:'txt' as const,
    addedAt:'2026-12-10T00:00:00Z',lastOpenedAt:'2026-12-10T00:00:00Z',hasCachedFile:true})
  it('refuses the 61st new row without rewriting or opening cache and retains authored over-cap legacy records', () => {
    localStorage.clear()
    const existing = Array.from({length:BOOKSHELF_CAPACITY},(_,i)=>({...book(i), futureMarker:i}))
    const raw=JSON.stringify(existing,null,2)
    localStorage.setItem(key,raw);localStorage.setItem(peerKey,raw)
    const open=vi.fn(()=>{throw Error('Must not access cache')})
    vi.stubGlobal('indexedDB',{open})
    try {
      expect(saveBookshelfEntry(book(60),profile)).toEqual({status:'full'})
      expect(localStorage.getItem(key)).toBe(raw)
      const over=[...existing,book(60)];localStorage.setItem(key,JSON.stringify(over))
      const updated=saveBookshelfEntry({...book(0),lastOpenedAt:'2026-12-12T00:00:00Z'},profile)
      expect(updated.status).toBe('saved')
      if(updated.status==='saved')expect(updated.entries).toHaveLength(61)
      expect(JSON.parse(localStorage.getItem(key)!)).toEqual([{...existing[0],lastOpenedAt:'2026-12-12T00:00:00Z'},...over.slice(1)])
      expect(saveBookshelfEntry(book(61),profile)).toEqual({status:'full'})
      expect(localStorage.getItem(peerKey)).toBe(raw)
      expect(open).not.toHaveBeenCalled()
    } finally {vi.unstubAllGlobals();localStorage.clear()}
  })
  it('rejects corrupt, duplicate, refused and unconfirmed shelf receipts without granting cache authority',()=>{
    localStorage.clear()
    try {
      for(const raw of ['{bad',JSON.stringify([book(1),book(1)]),JSON.stringify([book(1),null])]){
        localStorage.setItem(key,raw)
        expect(saveBookshelfEntry(book(2),profile)).toEqual({status:'not-confirmed'})
        expect(localStorage.getItem(key)).toBe(raw)
      }
      localStorage.setItem(key,JSON.stringify([book(1)]))
      const before=localStorage.getItem(key)
      const set=localStorage.setItem.bind(localStorage)
      const spy=vi.spyOn(localStorage,'setItem').mockImplementation((k,v)=>{if(k!==key)set(k,v)})
      try{expect(saveBookshelfEntry(book(2),profile)).toEqual({status:'not-confirmed'});expect(localStorage.getItem(key)).toBe(before)}finally{spy.mockRestore()}
      const admitted=saveBookshelfEntry({...book(2),hasCachedFile:false,cachePending:true},profile)
      expect(admitted.status).toBe('saved')
      if(admitted.status!=='saved')throw Error('Expected fixture admission')
      expect(admitted.isCurrent()).toBe(true)
      localStorage.setItem(key,JSON.stringify([book(3)]))
      expect(admitted.isCurrent()).toBe(false)
      expect(saveBookshelfEntry({...book(2),hasCachedFile:true,cachePending:false},profile,admitted.raw)).toEqual({status:'not-confirmed'})
      expect(JSON.parse(localStorage.getItem(key)!)).toEqual([book(3)])
    }finally{localStorage.clear()}
  })
  it('strict bookshelf reads preserve malformed/duplicate/denied records as unavailable rather than empty',()=>{
    localStorage.clear()
    try {
      expect(readBookshelf(profile)).toMatchObject({status:'ready',entries:[]})
      for(const raw of ['{}',JSON.stringify([book(1),null]),JSON.stringify([book(1),book(1)])]){
        localStorage.setItem(key,raw)
        expect(readBookshelf(profile)).toEqual({status:'unavailable'})
        expect(localStorage.getItem(key)).toBe(raw)
      }
      localStorage.setItem(key,JSON.stringify([book(1)]))
      const get=localStorage.getItem.bind(localStorage)
      const spy=vi.spyOn(localStorage,'getItem').mockImplementation(k=>{if(k===key)throw Error('read denied');return get(k)})
      try{expect(readBookshelf(profile)).toEqual({status:'unavailable'})}finally{spy.mockRestore()}
      expect(readBookshelf(profile)).toMatchObject({status:'ready',entries:[book(1)]})
    }finally{localStorage.clear()}
  })

  it('does not infer legacy sole ownership if any sibling bookshelf is malformed or duplicate',()=>{
    localStorage.clear()
    try{
      localStorage.setItem(key,JSON.stringify([book(1)]))
      expect(canMigrateLegacyBookCache(book(1).id,profile)).toBe(true)
      for(const bad of ['{}','{bad',JSON.stringify([null]),JSON.stringify([book(2),book(2)]),JSON.stringify([{id:'unknown'}])]){
        localStorage.setItem(peerKey,bad)
        expect(canMigrateLegacyBookCache(book(1).id,profile)).toBe(false)
        expect(localStorage.getItem(peerKey)).toBe(bad)
      }
    }finally{localStorage.clear()}
  })

  it('retires a held legacy read before put when the exact caller owner changes',async()=>{
    localStorage.clear();localStorage.setItem(key,JSON.stringify([book(1)]))
    let current=true
    const calls:string[]=[]
    const raw={name:'legacy.txt',type:'text/plain',buffer:new Uint8Array([1,2]).buffer}
    let held:()=>void=()=>{throw Error('Legacy read not issued')}
    const put=vi.fn()
    const db={close:vi.fn(),transaction:vi.fn(()=>{
      const tx:Record<string,any>={objectStore:()=>({
        get:(id:string)=>{
          calls.push(id)
          const req:Record<string,any>={result:id===book(1).id?raw:undefined}
          const complete=()=>{req.onsuccess();tx.oncomplete()}
          if(id===book(1).id)held=complete
          else queueMicrotask(complete)
          return req
        },
        put,
      })}
      return tx
    })}
    vi.stubGlobal('indexedDB',{open:()=>{const request:Record<string,any>={result:db};queueMicrotask(()=>request.onsuccess());return request}})
    try {
      const load=loadCachedBookFile(book(1).id,profile,{isCurrent:()=>current})
      await vi.waitFor(()=>expect(calls).toEqual([bookCacheKey(book(1).id,profile),book(1).id]))
      current=false;held()
      expect(await load).toEqual({status:'stale'})
      expect(put).not.toHaveBeenCalled()
      expect(localStorage.getItem(key)).toBe(JSON.stringify([book(1)]))
    }finally{vi.unstubAllGlobals();localStorage.clear()}
  })

  it('refuses retired metadata writes and a cache deletion whose admitted owner retired while opening IDB',async()=>{
    localStorage.clear()
    const original=JSON.stringify([book(1)])
    localStorage.setItem(key,original);localStorage.setItem(peerKey,original)
    let owner=true
    const admitted=saveBookshelfEntry(book(1),profile,undefined,()=>owner)
    expect(admitted.status).toBe('saved');if(admitted.status!=='saved')throw Error('Fixture admission')
    const before=localStorage.getItem(key)
    owner=false
    expect(admitted.isCurrent()).toBe(false)
    expect(saveBookshelfEntry(book(2),profile,undefined,()=>owner)).toEqual({status:'not-confirmed'})
    expect(await removeBookshelfEntry(book(1).id,profile,()=>owner)).toEqual({status:'not-confirmed'})
    expect(localStorage.getItem(key)).toBe(before)
    owner=true
    let held:Record<string,any>={}
    const db={transaction:vi.fn(),close:vi.fn()}
    vi.stubGlobal('indexedDB',{open:()=>{held={result:db};return held}})
    try{
      const remove=removeBookshelfEntry(book(1).id,profile,()=>owner)
      await vi.waitFor(()=>expect(held.onsuccess).toBeTypeOf('function'))
      owner=false;held.onsuccess()
      expect(await remove).toMatchObject({status:'removed',cleanup:'retained'})
      expect(db.transaction).not.toHaveBeenCalled()
      expect(localStorage.getItem(key)).toBe('[]')
      expect(localStorage.getItem(peerKey)).toBe(original)
    }finally{vi.unstubAllGlobals();localStorage.clear()}
  })

  it('requires the exact selected raw receipt before destructive metadata or cache removal',async()=>{
    localStorage.clear()
    const initial=JSON.stringify([book(1)])
    localStorage.setItem(key,initial)
    const open=vi.fn(()=>{throw Error('Stale deletion must not open cache')})
    vi.stubGlobal('indexedDB',{open})
    try{
      for(const changed of [JSON.stringify([{...book(1),title:'Newer owned edition'}]),'[]']){
        localStorage.setItem(key,changed)
        expect(await removeBookshelfEntry(book(1).id,profile,()=>true,initial)).toEqual({status:'not-confirmed'})
        expect(localStorage.getItem(key)).toBe(changed)
        expect(open).not.toHaveBeenCalled()
      }
    }finally{vi.unstubAllGlobals();localStorage.clear()}
  })

  it('settles blocked or expired opens and closes late connections without opening a transaction',async()=>{
    vi.useFakeTimers()
    const close=vi.fn(),abort=vi.fn(),transaction=vi.fn()
    let request: Record<string,any> = {}
    vi.stubGlobal('indexedDB',{open:()=>{request={result:{close,transaction},transaction:{abort}};return request}})
    try{
      const blocked=loadCachedBookFile('x',profile)
      request.onblocked()
      expect(await blocked).toEqual({status:'unavailable'})
      request.onupgradeneeded();request.onsuccess()
      expect(abort).toHaveBeenCalledOnce();expect(close).toHaveBeenCalledOnce()
      const held=loadCachedBookFile('x',profile)
      await vi.advanceTimersByTimeAsync(BOOK_CACHE_OPERATION_TIMEOUT_MS)
      expect(await held).toEqual({status:'unavailable'})
      request.onsuccess()
      expect(close).toHaveBeenCalledTimes(2);expect(transaction).not.toHaveBeenCalled()
    }finally{vi.useRealTimers();vi.unstubAllGlobals()}
  })
  it('waits for readonly transaction completion and refuses abort/timeout without migrating unknown bytes',async()=>{
    vi.useFakeTimers();localStorage.clear()
    const value={name:'owned.txt',type:'text/plain',buffer:new Uint8Array([1,2]).buffer}
    const req:Record<string,any>={result:value}
    const tx:Record<string,any>={abort:vi.fn(),objectStore:()=>({get:()=>req})}
    const db:Record<string,any>={transaction:vi.fn(()=>tx),close:vi.fn()}
    vi.stubGlobal('indexedDB',{open:()=>{const request:Record<string,any>={result:db};queueMicrotask(()=>request.onsuccess());return request}})
    try{
      let settled=false
      const first=loadCachedBookFile('x',profile).then(result=>{settled=true;return result})
      await vi.advanceTimersByTimeAsync(0);req.onsuccess()
      expect(settled).toBe(false)
      tx.onabort();expect(await first).toEqual({status:'unavailable'})
      expect(db.transaction).toHaveBeenCalledTimes(1)
      const success=loadCachedBookFile('x',profile);await vi.advanceTimersByTimeAsync(0);req.onsuccess();tx.oncomplete()
      const receipt=await success;expect(receipt.status).toBe('found');if(receipt.status==='found')expect(receipt.file.name).toBe('owned.txt')
      db.onversionchange();expect(db.close).toHaveBeenCalled()
      const timeout=loadCachedBookFile('x',profile);await vi.advanceTimersByTimeAsync(0)
      await vi.advanceTimersByTimeAsync(BOOK_CACHE_OPERATION_TIMEOUT_MS)
      expect(await timeout).toEqual({status:'unavailable'});expect(tx.abort).toHaveBeenCalled()
      req.onsuccess();tx.oncomplete()
    }finally{vi.useRealTimers();vi.unstubAllGlobals();localStorage.clear()}
  })
})
