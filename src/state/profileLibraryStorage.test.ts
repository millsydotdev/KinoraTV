// @vitest-environment happy-dom
import { describe,expect,it } from 'vitest'
import { readProfileLibrary, restoreLibraryRawReceipt, writeProfileLibrary, profileLibraryKey, type ProfileLibraryRead } from './profileLibraryStorage'

function memory(entries:Record<string,string>={}) {
  const data=new Map(Object.entries(entries)), writes:string[]=[]
  let mode:'normal'|'deny'|'noop'|'unknown'='normal', unreadable=false
  const storage = {
    getItem(key:string) {
      if(unreadable && key===profileLibraryKey('default')) throw Error('readback failed')
      return data.get(key)??null
    },
    setItem(key:string,value:string) {
      writes.push(key)
      if(mode==='deny') throw Error('write refused')
      if(mode==='noop') return
      data.set(key,value)
      if(mode==='unknown') unreadable=true
    },
  }
  return {data,writes,storage,mode:(next:typeof mode)=>{mode=next;unreadable=false}}
}
const key=profileLibraryKey('default'), peer=profileLibraryKey('peer'), old='kinora.library.v1'
const oldRaw=JSON.stringify({watchlist:['movie:sintel','movie:glasshouse']})
const ready=(row:ProfileLibraryRead)=>{if(row.status!=='ready')throw Error('Fixture expected ready row');return row}
describe('strict profile library receipt',()=>{
  it.each(['','{','null','[]','{}','{"unrelated":true}','{"watchlist":[3]}','{"history":[{"ref":"movie:x","at":-1}]}','{"progress":{"x":{"pos":10,"dur":20}}}'])('never falls through a present invalid v2 or rewrites it (%s)',raw=>{
    const m=memory({[key]:raw,[old]:oldRaw,[peer]:'{"watched":["movie:p"]}'})
    const receipt=readProfileLibrary(m.storage,'default')
    expect(receipt).toEqual({status:'unavailable',profileId:'default'})
    expect(writeProfileLibrary(m.storage,receipt,ready(readProfileLibrary(m.storage,'peer')).value).saved).toBe(false)
    expect(m.writes).toEqual([])
    expect(m.data.get(key)).toBe(raw)
    expect(m.data.get(old)).toBe(oldRaw)
  })
  it('treats a valid empty v2 as authoritative, and preserves historical valid partial bytes on read and semantic no-op',()=>{
    const raw='{"watchlist":[]}', m=memory({[key]:raw,[old]:oldRaw})
    const receipt=ready(readProfileLibrary(m.storage,'default'))
    expect(receipt.value.watchlist).toEqual([])
    expect(writeProfileLibrary(m.storage,receipt,receipt.value).saved).toBe(true)
    expect(m.writes).toEqual([])
    expect(m.data.get(key)).toBe(raw)
  })
  it('migrates only positively missing default v2, retains v1 and sibling exact bytes, and never remigrates existing v2',()=>{
    const peerRaw='{"watchlist":["movie:p"]}',m=memory({[old]:oldRaw,[peer]:peerRaw})
    const receipt=ready(readProfileLibrary(m.storage,'default'))
    expect(receipt.value.watchlist).toEqual(['movie:sintel'])
    const migrated=writeProfileLibrary(m.storage,receipt,receipt.value)
    expect(migrated.saved).toBe(true)
    expect(m.writes).toEqual([key]);expect(m.data.get(old)).toBe(oldRaw);expect(m.data.get(peer)).toBe(peerRaw)
    m.data.set(old,'{"watchlist":["movie:other"]}')
    expect(ready(readProfileLibrary(m.storage,'default')).value.watchlist).toEqual(['movie:sintel'])
  })
  it('rejects write refusal, no-op write and committed-but-unreadable readback; retry reads the actual bytes',()=>{
    const m=memory({[key]:'{"watchlist":["movie:x"]}',[peer]:'{"watched":["movie:p"]}'})
    const receipt=ready(readProfileLibrary(m.storage,'default'))
    const next={...receipt.value,watchlist:['movie:y']}
    for(const mode of ['deny','noop'] as const){
      m.mode(mode)
      expect(writeProfileLibrary(m.storage,receipt,next)).toEqual({saved:false,receipt})
    }
    m.mode('unknown')
    expect(writeProfileLibrary(m.storage,receipt,next)).toEqual({saved:false,receipt:{status:'unavailable',profileId:'default'}})
    m.mode('normal')
    expect(ready(readProfileLibrary(m.storage,'default')).value.watchlist).toEqual(['movie:y'])
    expect(m.data.get(peer)).toBe('{"watched":["movie:p"]}')
  })
  it('rejects stale valid or invalid replacement and requires an explicit fresh read for retry',()=>{
    const m=memory({[key]:'{"watchlist":["movie:x"]}'})
    const receipt=ready(readProfileLibrary(m.storage,'default'))
    m.data.set(key,'{"watchlist":["movie:external"]}')
    expect(writeProfileLibrary(m.storage,receipt,{...receipt.value,watchlist:[]})).toEqual({saved:false,receipt:{status:'unavailable',profileId:'default'}})
    expect(m.writes).toEqual([])
    expect(ready(readProfileLibrary(m.storage,'default')).value.watchlist).toEqual(['movie:external'])
  })
  it('refuses malformed legacy data rather than creating empty authoritative v2',()=>{
    const m=memory({[old]:'{"watched":[false]}'})
    expect(readProfileLibrary(m.storage,'default')).toEqual({status:'unavailable',profileId:'default'})
    expect(ready(readProfileLibrary(m.storage,'peer')).value.watchlist).toEqual([])
    expect(m.writes).toEqual([])
  })
})

describe('raw rollback receipt',()=>{
  const prior=' { "watchlist" : ["movie:old"] } '
  const attempted='{"watchlist":["movie:written"]}'
  it('restores exact valid partial formatting only over its own attempted raw and leaves peer bytes unchanged',()=>{
    const m=memory({[key]:attempted,[peer]:'{"history":[]}'})
    expect(restoreLibraryRawReceipt(m.storage,key,prior,attempted)?.watchlist).toEqual(['movie:old'])
    expect(m.data.get(key)).toBe(prior)
    expect(m.data.get(peer)).toBe('{"history":[]}')
    expect(m.writes).toEqual([key])
    expect(restoreLibraryRawReceipt(m.storage,key,prior,attempted)?.watchlist).toEqual(['movie:old'])
    expect(m.writes).toEqual([key])
  })
  it('rejects absent, malformed, third-party and unverified writes without covering unknown raw bytes',()=>{
    const m=memory({[key]:'{"watchlist":["movie:newer"]}'})
    expect(restoreLibraryRawReceipt(m.storage,key,prior,attempted)).toBeNull()
    expect(restoreLibraryRawReceipt(m.storage,key,null,attempted)).toBeNull()
    expect(restoreLibraryRawReceipt(m.storage,key,'{broken',attempted)).toBeNull()
    expect(m.writes).toEqual([])
    m.data.set(key,attempted)
    m.mode('noop')
    expect(restoreLibraryRawReceipt(m.storage,key,prior,attempted)).toBeNull()
    expect(m.data.get(key)).toBe(attempted)
    m.mode('unknown')
    expect(restoreLibraryRawReceipt(m.storage,key,prior,attempted)).toBeNull()
    m.mode('normal')
    expect(m.data.get(key)).toBe(prior)
    expect(restoreLibraryRawReceipt(m.storage,key,prior,attempted)?.watchlist).toEqual(['movie:old'])
  })
})
