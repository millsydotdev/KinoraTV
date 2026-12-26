import type { UserProfile } from './profiles'
import type { IconName } from '../components/Icon'

export const PROFILES_KEY='kinora.profiles.v1'
export const ACTIVE_PROFILE_KEY='kinora.active_profile.v1'
const PIN_KEYS=['kinora.parental_pin.v1','kinora.parental_pin_secure.v1'] as const
type RegistryStorage=Pick<Storage,'getItem'|'setItem'|'removeItem'|'key'|'length'>
const PROFILE_ICONS: IconName[] = ['user', 'heart', 'star', 'sparkles', 'tv', 'film', 'gaming', 'music']

export function isStoredProfile(value: unknown): value is UserProfile {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const profile = value as Record<string, unknown>
  if (
    typeof profile.id !== 'string' || (profile.id.length<1||profile.id.length>80||/[^a-zA-Z0-9_-]/.test(profile.id)) ||
    typeof profile.name !== 'string' || !profile.name.trim() || profile.name.length > 64 ||
    typeof profile.avatarColor !== 'string' || (profile.avatarColor.length!==7||!/^#[0-9a-f]{6}$/i.test(profile.avatarColor)) ||
    typeof profile.avatarIcon !== 'string' || !PROFILE_ICONS.includes(profile.avatarIcon as IconName) ||
    typeof profile.isKids !== 'boolean' || typeof profile.createdAt !== 'number' ||
    !Number.isFinite(profile.createdAt) || profile.createdAt < 0
  ) return false

  if (profile.pin === undefined) return true
  if (typeof profile.pin !== 'string') return false
  if (profile.pin.length===4 && /^[0-9]{4}$/.test(profile.pin)) return true
  try {
    const pin = JSON.parse(profile.pin) as Record<string, unknown>
    return typeof pin.salt === 'string' && pin.salt.length>=32 && pin.salt.length<=128 && !/[^0-9a-f]/i.test(pin.salt) &&
      typeof pin.hash === 'string' && pin.hash.length===64 && !/[^0-9a-f]/i.test(pin.hash) &&
      (((pin.version === undefined || pin.version === 1) && !('algorithm' in pin) && !('iterations' in pin)) ||
        (pin.version === 2 && typeof pin.salt==='string' && pin.salt.length%2===0 && pin.algorithm === 'pbkdf2-sha256' &&
          typeof pin.iterations === 'number' && Number.isInteger(pin.iterations) &&
          pin.iterations >= 1 && pin.iterations <= 1_000_000))
  } catch {
    return false
  }
}


export type ProfileRegistryRead =
  | {status:'ready';profiles:UserProfile[];activeId:string;registryRaw:string;activeRaw:string}
  | {status:'initialize'}
  | {status:'unavailable'}
const unavailable=():ProfileRegistryRead=>({status:'unavailable'})
// The retained pre-v0.6.2 source already gives the default profile
// unsuffixed v2 data, while keeping library.v1 as a migration safety copy.
// Neither those unsuffixed records nor a v1 key alone proves a pre-registry
// installation. Without a verified old-owner migration receipt, all retained
// Kinora data is evidence of an unknown prior owner, not a new install.
const primaryEvidence=['kinora.library.v1','kinora.library.v2','kinora.prefs.v2','kinora.onboarding.v2','kinora.version.v1','kinora.demoLibrary.v1','kinora.userPreferences.v1'] as const
function hasExistingKinoraData(storage:RegistryStorage):boolean {
  if(primaryEvidence.some(key=>storage.getItem(key)!==null))return true
  const length=storage.length
  const seen=new Set<string>()
  for(let i=0;i<length;i++){
    const key=storage.key(i)
    if(key===null||seen.has(key))throw Error('Storage enumeration unavailable')
    seen.add(key)
    if(key.startsWith('kinora.'))return true
  }
  if(storage.length!==length)throw Error('Storage enumeration changed')
  return false
}
function parseRegistry(raw:string):UserProfile[]|null {
  try {
    const parsed:unknown=JSON.parse(raw)
    if(!Array.isArray(parsed)||!parsed.length||!parsed.every(isStoredProfile))return null
    const ids=new Set(parsed.map(profile=>profile.id))
    if(ids.size!==parsed.length)return null
    // Consumers must not mutate the admitted role/PIN/identity in place.
    for(const profile of parsed)Object.freeze(profile)
    Object.freeze(parsed)
    return parsed
  }catch{return null}
}
export function readStoredProfileRegistry(storage:RegistryStorage):ProfileRegistryRead {
  try{
    const registryRaw=storage.getItem(PROFILES_KEY),activeRaw=storage.getItem(ACTIVE_PROFILE_KEY)
    if(registryRaw===null&&activeRaw===null){
      if(PIN_KEYS.some(key=>storage.getItem(key)!==null)||hasExistingKinoraData(storage))return unavailable()
      if(storage.getItem(PROFILES_KEY)!==null||storage.getItem(ACTIVE_PROFILE_KEY)!==null)return unavailable()
      return {status:'initialize'}
    }
    // The active marker is authority, not a hint to choose the first profile.
    if(registryRaw===null||activeRaw===null)return unavailable()
    const profiles=parseRegistry(registryRaw)
    if(!profiles||!profiles.some(profile=>profile.id===activeRaw))return unavailable()
    return {status:'ready',profiles,activeId:activeRaw,registryRaw,activeRaw}
  }catch{return unavailable()}
}
export function sameProfileRegistryReceipt(a:ProfileRegistryRead,b:ProfileRegistryRead):boolean {
  return a.status==='ready'&&b.status==='ready'&&a.registryRaw===b.registryRaw&&a.activeRaw===b.activeRaw
}
export function initializeProfileRegistry(storage:RegistryStorage,profile:UserProfile):ProfileRegistryRead {
  const before=readStoredProfileRegistry(storage)
  if(before.status!=='initialize')return before
  if(profile.id!=='default'||profile.isKids||profile.pin!==undefined||!isStoredProfile(profile))return unavailable()
  const raw=JSON.stringify([profile])
  try{
    storage.setItem(PROFILES_KEY,raw)
    if(storage.getItem(PROFILES_KEY)!==raw||storage.getItem(ACTIVE_PROFILE_KEY)!==null)throw Error('Initial registry write not confirmed')
    storage.setItem(ACTIVE_PROFILE_KEY,profile.id)
    const confirmed=readStoredProfileRegistry(storage)
    if(confirmed.status==='ready'&&confirmed.registryRaw===raw&&confirmed.activeRaw===profile.id)return confirmed
  }catch{/* A partially committed first-write is not a valid profile. */}
  // Undo only our exact own bootstrap bytes. Never remove third-party data.
  try{
    const currentRegistry=storage.getItem(PROFILES_KEY), currentActive=storage.getItem(ACTIVE_PROFILE_KEY)
    if((currentRegistry===raw||currentRegistry===null)&&(currentActive===profile.id||currentActive===null)){
      if(currentActive===profile.id)storage.removeItem(ACTIVE_PROFILE_KEY)
      if(currentRegistry===raw)storage.removeItem(PROFILES_KEY)
    }
  }catch{/* Retry must inspect actual durable state, never presume rollback. */}
  return unavailable()
}
export function writeProfileRegistry(storage:RegistryStorage,before:Extract<ProfileRegistryRead,{status:'ready'}>,profiles:UserProfile[],activeId:string,admissionCurrent:()=>boolean=()=>true):{saved:boolean;receipt:ProfileRegistryRead}{
  let admissionLost=false
  const admitted=()=>{
    try{if(!admissionLost&&admissionCurrent())return true}catch{/* Unreadable external authority is not admission. */}
    admissionLost=true
    return false
  }
  const assertAdmitted=()=>{if(!admitted())throw Error('Profile transition admission changed')}
  const current=readStoredProfileRegistry(storage)
  if(!sameProfileRegistryReceipt(before,current)||!admitted())return {saved:false,receipt:unavailable()}
  const nextRaw=profiles===before.profiles?before.registryRaw:JSON.stringify(profiles)
  const validated=parseRegistry(nextRaw)
  if(!validated||!validated.some(profile=>profile.id===activeId))return {saved:false,receipt:before}
  const assertPair=(registry:string,active:string)=>{
    if(storage.getItem(PROFILES_KEY)!==registry||storage.getItem(ACTIVE_PROFILE_KEY)!==active)throw Error('Profile transition write unconfirmed')
  }
  try{
    // Exact household admission is separate from the registry bytes and
    // must survive both writes, including a no-upgrade active-only switch.
    assertAdmitted()
    assertPair(before.registryRaw,before.activeRaw)
    if(nextRaw!==before.registryRaw){
      storage.setItem(PROFILES_KEY,nextRaw)
      assertPair(nextRaw,before.activeRaw)
      assertAdmitted()
    }
    if(activeId!==before.activeRaw){
      assertAdmitted()
      assertPair(nextRaw,before.activeRaw)
      storage.setItem(ACTIVE_PROFILE_KEY,activeId)
      assertPair(nextRaw,activeId)
      assertAdmitted()
    }
    const confirmed=readStoredProfileRegistry(storage)
    assertAdmitted()
    if(confirmed.status==='ready'&&confirmed.registryRaw===nextRaw&&confirmed.activeRaw===activeId)return {saved:true,receipt:confirmed}
  }catch{/* Recovery never writes household admission slots. */}
  // Admission loss must not prevent recovery of its own exact registry/active
  // writes, nor make any recovered registry a fresh admitted owner.
  if(!admissionLost)admitted()
  try{
    const registry=storage.getItem(PROFILES_KEY),active=storage.getItem(ACTIVE_PROFILE_KEY)
    if((registry===nextRaw||registry===before.registryRaw)&&(active===activeId||active===before.activeRaw)){
      assertPair(registry!,active!)
      if(active!==before.activeRaw){
        storage.setItem(ACTIVE_PROFILE_KEY,before.activeRaw)
        assertPair(registry!,before.activeRaw)
      }
      if(registry!==before.registryRaw){
        assertPair(registry!,before.activeRaw)
        storage.setItem(PROFILES_KEY,before.registryRaw)
        assertPair(before.registryRaw,before.activeRaw)
      }
    }
  }catch{/* Unknown readback stays unavailable. */}
  const confirmed=readStoredProfileRegistry(storage)
  return {saved:false,receipt:admitted()&&sameProfileRegistryReceipt(before,confirmed)?before:unavailable()}
}
