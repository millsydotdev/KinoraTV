import { inNativeShell } from '../lib/native'
import { parseProfileLibrary } from './profileLibraryStorage'

type EraseStorage = Pick<Storage,'length'|'key'|'getItem'|'removeItem'>
export type FactoryLibraryEraseResult = 'cleared'|'native-unavailable'|'blocked'|'source-failed'|'source-cleared-library-preserved'|'partial-local'

export const NATIVE_FACTORY_RESET_UNAVAILABLE='Factory reset is unavailable in the installed app until secure native data erasure can be verified. No sources, profiles or local data will be erased.'
/** Browser storage reset cannot prove all installed native vaults erased. */
export function isLocalOnlyFactoryResetSupported():boolean{
  try{return inNativeShell()===false}catch{return false}
}

const libraryKey=(key:string)=>key==='kinora.library.v1'||key.startsWith('kinora.library.v1.')||key==='kinora.library.v2'||key.startsWith('kinora.library.v2.')||key==='kinora.demoLibrary.v1'
function readLibraryRecords(storage:EraseStorage):Map<string,string>|null{
  try{
    const length=storage.length
    const records=new Map<string,string>()
    for(let i=0;i<length;i++){
      const key=storage.key(i)
      if(key===null)return null
      if(!libraryKey(key))continue
      const raw=storage.getItem(key)
      if(raw===null||!parseProfileLibrary(raw))return null
      records.set(key,raw)
    }
    if(storage.length!==length)return null
    return records
  }catch{return null}
}
const same=(a:Map<string,string>,b:Map<string,string>)=>a.size===b.size&&[...a].every(([key,value])=>b.get(key)===value)

/**
 * Factory reset is explicit all-device deletion, not corrupt-store recovery.
 * Never erase unknown or changed library bytes. Source clearing is an
 * independent irreversible operation, so distinguish its partial completion.
 * The caller owns the profile lease; browser storage is not cross-process CAS.
 */
export async function guardedFactoryLibraryErase(storage:EraseStorage,ownerCurrent:()=>boolean,realReady:()=>boolean,clearSources:()=>Promise<void>,authorizeErase?:()=>boolean):Promise<FactoryLibraryEraseResult>{
  if(!isLocalOnlyFactoryResetSupported())return 'native-unavailable'
  let before:Map<string,string>|null=null
  try{
    if(!ownerCurrent()||!realReady())return 'blocked'
    before=readLibraryRecords(storage)
    if(!before||!ownerCurrent())return 'blocked'
  }catch{return 'blocked'}
  if(!isLocalOnlyFactoryResetSupported())return 'native-unavailable'
  try{await clearSources()}catch{return 'source-failed'}
  let keys:string[]=[]
  try{
    if(!isLocalOnlyFactoryResetSupported()||!ownerCurrent()||!realReady())return 'source-cleared-library-preserved'
    const after=readLibraryRecords(storage)
    if(!after||!same(before,after))return 'source-cleared-library-preserved'
    for(let i=0;i<storage.length;i++){
      const key=storage.key(i)
      if(key===null)return 'source-cleared-library-preserved'
      if(key.startsWith('kinora.'))keys.push(key)
    }
    // Verify library bytes once more immediately before synchronous deletion.
    const final=readLibraryRecords(storage)
    if(!ownerCurrent()||!realReady()||!final||!same(before,final))return 'source-cleared-library-preserved'
    // Owner may only retire its registry after all prior independent source
    // and exact library checks pass, immediately before local removal.
    if(authorizeErase&&!authorizeErase())return 'source-cleared-library-preserved'
  }catch{return 'source-cleared-library-preserved'}
  try{
    for(const key of keys)storage.removeItem(key)
    return keys.every(key=>storage.getItem(key)===null)?'cleared':'partial-local'
  }catch{return 'partial-local'}
}
