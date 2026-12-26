import {describe,expect,it,vi} from 'vitest'
import {PROFILES_KEY,ACTIVE_PROFILE_KEY,readStoredProfileRegistry,initializeProfileRegistry,writeProfileRegistry} from './profileRegistry'
import type {UserProfile} from './profiles'
vi.mock('../lib/bookParser', () => {
  throw new Error('Profile validation must work without the book parser')
})

const adult:UserProfile={id:'default',name:'Adult',avatarColor:'#112233',avatarIcon:'user',isKids:false,createdAt:1}
const child:UserProfile={...adult,id:'child',name:'Child',isKids:true,createdAt:2}
const raw=JSON.stringify([adult,child],null,2)
function memory(entries:Record<string,string>={}){
 const data=new Map(Object.entries(entries)),writes:string[]=[]
 let deniedRead='',deniedWrite='',noopWrite=''
 const storage={
  get length(){return data.size},
  key:(i:number)=>[...data.keys()][i]??null,
  getItem:(key:string)=>{if(key===deniedRead)throw Error('Read refused');return data.get(key)??null},
  setItem:(key:string,value:string)=>{writes.push(key);if(key===deniedWrite)throw Error('Write refused');if(key!==noopWrite)data.set(key,value)},
  removeItem:(key:string)=>{writes.push('remove:'+key);data.delete(key)},
 }
 return {storage,data,writes,denyRead:(x:string)=>deniedRead=x,denyWrite:(x:string)=>deniedWrite=x,noopWrite:(x:string)=>noopWrite=x}
}
const ready=(row:ReturnType<typeof readStoredProfileRegistry>)=>{if(row.status!=='ready')throw Error('Fixture expected ready');return row}
describe('strict exact profile registry admission',()=>{
 it.each(['','{','null','[]','{}',JSON.stringify([adult,{...child,avatarIcon:'unknown'}]),JSON.stringify([adult,{...child,id:'default'}]),JSON.stringify([adult,{...child,pin:'{broken'}])])('does not filter malformed or duplicate records or bootstrap over them (%s)',bad=>{
  const m=memory({[PROFILES_KEY]:bad,[ACTIVE_PROFILE_KEY]:'child','kinora.library.v2.child':'peer bytes','kinora.parental_pin.v1':'1234'})
  expect(readStoredProfileRegistry(m.storage)).toEqual({status:'unavailable'})
  expect(initializeProfileRegistry(m.storage,adult)).toEqual({status:'unavailable'})
  expect(m.writes).toEqual([])
  expect(m.data.get(PROFILES_KEY)).toBe(bad)
  expect(m.data.get(ACTIVE_PROFILE_KEY)).toBe('child')
  expect(m.data.get('kinora.library.v2.child')).toBe('peer bytes')
 })
 it.each([
  JSON.stringify([adult,child]).replace('"isKids":true','"isKids":false,"isKi\\u0064s":true'),
  JSON.stringify([adult,{...child,pin:'{"version":1,"salt":"'+'ab'.repeat(16)+'","hash":"'+'cd'.repeat(32)+'","version":1}'}]),
 ])('refuses duplicate decoded role or PIN keys without touching owner bytes',bad=>{
  const m=memory({[PROFILES_KEY]:bad,[ACTIVE_PROFILE_KEY]:'child','kinora.library.v2.child':'peer bytes'})
  expect(readStoredProfileRegistry(m.storage)).toEqual({status:'unavailable'})
  expect(initializeProfileRegistry(m.storage,adult)).toEqual({status:'unavailable'})
  expect(m.writes).toEqual([])
  expect(m.data.get(PROFILES_KEY)).toBe(bad)
  expect(m.data.get(ACTIVE_PROFILE_KEY)).toBe('child')
  expect(m.data.get('kinora.library.v2.child')).toBe('peer bytes')
 })
 it.each([null,'','unknown'])('never chooses the first profile for absent or unmatched active marker %s',active=>{
  const m=memory({[PROFILES_KEY]:raw,...(active===null?{}:{[ACTIVE_PROFILE_KEY]:active})})
  expect(readStoredProfileRegistry(m.storage)).toEqual({status:'unavailable'})
  expect(m.writes).toEqual([])
 })
 it('only bootstraps positively absent registry and marker with no retained Kinora owner evidence',()=>{
  for(const entries of [{[ACTIVE_PROFILE_KEY]:'child'},{'kinora.parental_pin.v1':'1234'},{'kinora.library.v2.child':'owned bytes'},{'kinora.library.v2':'{"watchlist":["movie:old"]}'},{'kinora.prefs.v2':'{"themeMode":"light"}'},{'kinora.library.v1':'{"watchlist":["movie:legacy"]}'},{'kinora.version.v1':'0.4.0'},{'kinora.settings.device.v1':'retained'}] as Record<string,string>[]){
   const m=memory(entries);expect(initializeProfileRegistry(m.storage,adult)).toEqual({status:'unavailable'});expect(m.writes).toEqual([])
  }
  const m=memory({'unrelated':'other application data'})
  expect(ready(initializeProfileRegistry(m.storage,adult)).activeId).toBe('default')
  expect(m.data.get('unrelated')).toBe('other application data')
  expect(m.writes).toEqual([PROFILES_KEY,ACTIVE_PROFILE_KEY])
 })
 it('a restored valid default registry admits its known owner with retained legacy bytes untouched',()=>{
  const legacy='{"watchlist":["movie:legacy"]}'
  const m=memory({[PROFILES_KEY]:JSON.stringify([adult]),[ACTIVE_PROFILE_KEY]:'default','kinora.library.v1':legacy})
  expect(ready(readStoredProfileRegistry(m.storage)).activeId).toBe('default')
  expect(m.data.get('kinora.library.v1')).toBe(legacy)
  expect(m.writes).toEqual([])
 })
 it('does not expose a default if reads or either bootstrap write are refused',()=>{
  const m=memory();m.denyRead(PROFILES_KEY)
  expect(initializeProfileRegistry(m.storage,adult)).toEqual({status:'unavailable'});expect(m.writes).toEqual([])
  m.denyRead('');m.denyWrite(ACTIVE_PROFILE_KEY)
  expect(initializeProfileRegistry(m.storage,adult)).toEqual({status:'unavailable'})
  expect(m.data.has(PROFILES_KEY)).toBe(false);expect(m.data.has(ACTIVE_PROFILE_KEY)).toBe(false)
 })
 it('preserves original formatted registry bytes on read or active-only change, and verifies edit receipt',()=>{
  const m=memory({[PROFILES_KEY]:raw,[ACTIVE_PROFILE_KEY]:'child'})
  const before=ready(readStoredProfileRegistry(m.storage))
  expect(before.activeId).toBe('child');expect(before.registryRaw).toBe(raw);expect(m.writes).toEqual([])
  const switched=writeProfileRegistry(m.storage,before,before.profiles,'default')
  expect(switched.saved).toBe(true);expect(m.data.get(PROFILES_KEY)).toBe(raw)
  expect(m.writes).toEqual([ACTIVE_PROFILE_KEY])
  const held=ready(switched.receipt)
  m.noopWrite(PROFILES_KEY)
  expect(writeProfileRegistry(m.storage,held,held.profiles.map(p=>({...p,name:'No receipt'})),'default')).toEqual({saved:false,receipt:held})
  expect(m.data.get(PROFILES_KEY)).toBe(raw)
 })
 it('does not overwrite exact external replacement or partially commit registry/active transition',()=>{
  const m=memory({[PROFILES_KEY]:raw,[ACTIVE_PROFILE_KEY]:'child'})
  const before=ready(readStoredProfileRegistry(m.storage))
  m.denyWrite(ACTIVE_PROFILE_KEY)
  expect(writeProfileRegistry(m.storage,before,[adult],'default')).toEqual({saved:false,receipt:before})
  expect(m.data.get(PROFILES_KEY)).toBe(raw);expect(m.data.get(ACTIVE_PROFILE_KEY)).toBe('child')
  m.denyWrite('');m.data.set(PROFILES_KEY,JSON.stringify([{...adult,name:'External'},child]))
  expect(writeProfileRegistry(m.storage,before,[adult],'default')).toEqual({saved:false,receipt:{status:'unavailable'}})
  expect(JSON.parse(m.data.get(PROFILES_KEY)!)[0].name).toBe('External')
 })
})
