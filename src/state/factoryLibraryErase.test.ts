import { describe, expect, it, vi } from 'vitest'
import { guardedFactoryLibraryErase } from './factoryLibraryErase'
import * as native from '../lib/native'
vi.mock('../lib/native',async original=>({...await original<typeof import('../lib/native')>(),inNativeShell:vi.fn(()=>false)}))

const valid=' { "watchlist": ["movie:kept"] } '
const primary='kinora.library.v2',peer='kinora.library.v2.peer'
function storage(entries:Record<string,string>={}){
  const data=new Map(Object.entries(entries))
  return {data,get length(){return data.size},key:(i:number)=>[...data.keys()][i]??null,getItem:(k:string)=>data.get(k)??null,removeItem:vi.fn((k:string)=>{data.delete(k)})}
}
describe('explicit factory reset library owner boundary',()=>{
 it('refuses installed native reset before source IPC or any local deletion until secure vault erase is verified',async()=>{
  const s=storage({[primary]:valid,[peer]:valid,'kinora.profiles.v1':'exact owner'})
  const source=vi.fn(async()=>{}),authorize=vi.fn(()=>true)
  vi.mocked(native.inNativeShell).mockReturnValue(true)
  try{
    expect(await guardedFactoryLibraryErase(s,()=>true,()=>true,source,authorize)).toBe('native-unavailable')
    expect(source).not.toHaveBeenCalled()
    expect(authorize).not.toHaveBeenCalled()
    expect(s.removeItem).not.toHaveBeenCalled()
    expect(s.data.get(primary)).toBe(valid)
    expect(s.data.get(peer)).toBe(valid)
  }finally{vi.mocked(native.inNativeShell).mockReturnValue(false)}
 })
 it('refuses any malformed sibling or legacy record before source or local changes',async()=>{
  for(const badKey of [primary,peer,'kinora.library.v1','kinora.demoLibrary.v1']){
   const s=storage({[primary]:valid,[peer]:valid,[badKey]:'{broken','kinora.prefs.v2':'keep'})
   const source=vi.fn(async()=>{})
   expect(await guardedFactoryLibraryErase(s,()=>true,()=>true,source)).toBe('blocked')
   expect(source).not.toHaveBeenCalled();expect(s.removeItem).not.toHaveBeenCalled();expect(s.data.get(badKey)).toBe('{broken')
  }
 })
 it('after source acknowledgement protects newly corrupt, changed or new owner bytes, and reports partial source operation',async()=>{
  for(const mutate of [(s:ReturnType<typeof storage>)=>s.data.set(primary,'{broken'),(s:ReturnType<typeof storage>)=>s.data.set(peer,'{"watchlist":[]}'),(s:ReturnType<typeof storage>)=>s.data.set('kinora.library.v2.new',valid)]){
   const s=storage({[primary]:valid,[peer]:valid,'kinora.prefs.v2':'keep'})
   const source=vi.fn(async()=>{mutate(s)})
   expect(await guardedFactoryLibraryErase(s,()=>true,()=>true,source)).toBe('source-cleared-library-preserved')
   expect(source).toHaveBeenCalledTimes(1);expect(s.removeItem).not.toHaveBeenCalled();expect(s.data.get('kinora.prefs.v2')).toBe('keep')
  }
 })
 it('checks fresh owner and reader both before and after the source await',async()=>{
   for(const flag of ['owner','ready']){
     const s=storage({[primary]:valid,[peer]:valid});let owner=true,ready=true
     const source=vi.fn(async()=>{if(flag==='owner')owner=false;else ready=false})
     expect(await guardedFactoryLibraryErase(s,()=>owner,()=>ready,source)).toBe('source-cleared-library-preserved')
     expect(s.removeItem).not.toHaveBeenCalled()
   }
   const s=storage({[primary]:valid});const source=vi.fn(async()=>{})
   expect(await guardedFactoryLibraryErase(s,()=>true,()=>false,source)).toBe('blocked')
   expect(source).not.toHaveBeenCalled()
 })
 it('never clears local state after failed/unconfirmed source clear',async()=>{
  const s=storage({[primary]:valid,[peer]:valid})
  expect(await guardedFactoryLibraryErase(s,()=>true,()=>true,async()=>{throw Error('refused')})).toBe('source-failed')
  expect(s.removeItem).not.toHaveBeenCalled()
 })
 it('reports no-op deletion as partial and confirms successful explicit fixture deletion without touching outsiders',async()=>{
  const s=storage({[primary]:valid,[peer]:valid,'outside':'keep'})
  s.removeItem.mockImplementation(k=>{if(k!==peer)s.data.delete(k)})
  expect(await guardedFactoryLibraryErase(s,()=>true,()=>true,async()=>{})).toBe('partial-local')
  expect(s.data.get(peer)).toBe(valid)
  const t=storage({[primary]:valid,[peer]:valid,'outside':'keep'})
  expect(await guardedFactoryLibraryErase(t,()=>true,()=>true,async()=>{})).toBe('cleared')
  expect([...t.data]).toEqual([['outside','keep']])
 })
})
