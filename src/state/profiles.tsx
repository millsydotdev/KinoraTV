import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { isSeriesEvaluationActive } from './seriesEvaluationOwner'
import { reserveProfilePreferenceMutation, useProfilePreferenceAuthority } from './profilePreferenceAuthority'
import type { ReservedPreferenceMutationLease } from './preferenceWriteAuthority'
import type { IconName } from '../components/Icon'
import { isLocalOnlyFactoryResetSupported } from './factoryLibraryErase'
import { ProfileRegistryOpening, ProfileRegistryUnavailable } from '../components/ProfileRegistryUnavailable'
import { ProfileRegistryPodcastBootstrap } from '../components/ProfileRegistryPodcastBootstrap'
import { PROFILES_KEY, ACTIVE_PROFILE_KEY, readStoredProfileRegistry, sameProfileRegistryReceipt, initializeProfileRegistry, writeProfileRegistry, type ProfileRegistryRead } from './profileRegistry'
import { clearTraktTokens } from '../lib/trakt'
import {createProfilePin,decodeStoredPinHash,verifyProfilePin} from '../lib/profilePin'
import { hasDuplicateJsonKeys } from '../lib/jsonKeys'
import { clearPodcastProfile } from './podcastSubscriptions'
import { bindRemoteMediaOwner, isTauri, retireClientSyncProfile } from '../lib/native'
import { retireClientProfileSession } from '../lib/clientSync'
import {
  isValidPinFormat,
  isPinVerificationLockedOut,
  getPinLockoutRemainingSeconds,
  recordPinSuccess,
  recordPinFailure,
  type StoredPinHash,
} from '../lib/crypto'

export interface UserProfile {
  id: string
  name: string
  avatarColor: string
  avatarIcon: IconName
  isKids: boolean
  pin?: string
  createdAt: number
}

export class ProfilePermissionError extends Error {
  constructor(message:string){super(message);this.name='ProfilePermissionError'}
}

export type ProfileRestoreLease={isCurrent:()=>boolean;release:()=>void;preferenceWriteLease:ReservedPreferenceMutationLease}
type ProfileOwnershipSnapshot={profileId:string;epoch:number}
const RESTORE_BUSY='A backup restoration is in progress. Wait for it to finish.'
// One renderer-wide lease, not tied to a route/modal lifetime. Its operation
// releases only after preflight, mutation and all recovery work have settled.
let activeRestoreLease:ProfileRestoreLease|null=null
let restoreGeneration=0
export const getProfileRestoreGeneration=()=>restoreGeneration
function restoreBoundary(){
  restoreGeneration++
  if(typeof window!=='undefined')window.dispatchEvent(new Event('kinora-profile-restore-boundary'))
}
function acquireSharedRestoreLease(check:()=>boolean):ProfileRestoreLease|null{
  if(activeRestoreLease||!check())return null
  const preferenceWriteLease=reserveProfilePreferenceMutation()
  if(!preferenceWriteLease)return null
  const lease:ProfileRestoreLease={
    preferenceWriteLease,
    isCurrent:()=>activeRestoreLease===lease&&preferenceWriteLease.isHeld()&&check(),
    release:()=>{if(activeRestoreLease===lease){activeRestoreLease=null;preferenceWriteLease.release();restoreBoundary()}},
  }
  activeRestoreLease=lease
  restoreBoundary()
  return lease
}
export function isProfileStoreMutationAllowed(lease?:ProfileRestoreLease):boolean{
  if(activeRestoreLease)return lease===activeRestoreLease&&lease.isCurrent()
  return lease===undefined
}

type PinActionResult = { success: boolean; requiresRetirement?: boolean; requiresPin?: boolean; error?: string }
const currentByDefault=()=>true
const retirementFailure = 'Could not clear the previous remote catalogue. Check the desktop connection and try again.'

// Revoke before committing a different profile or policy. A late acknowledgement
// may clear a projection but it must never grant a late switch.
async function retireRemoteCatalogue(): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      bindRemoteMediaOwner(null).then(receipt => receipt === 0),
      new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), 5000) }),
    ])
  } catch { return false }
  finally { if (timer !== undefined) clearTimeout(timer) }
}

interface ProfileContextType {
  profiles: UserProfile[]
  activeProfile: UserProfile
  remoteProjection?: { suspended: boolean }
  isKidsMode: boolean
  parentalPin: string | null
  setParentalPin: (pin: string | null, currentPin?: string, isCurrent?: () => boolean) => Promise<PinActionResult>
  verifyParentalPin: (pin: string, isCurrent?: () => boolean) => Promise<boolean>
  requiresPinToSwitch: (targetProfileId: string) => boolean
  switchProfile: (id: string) => void
  switchProfileWithPin: (id: string, enteredPin?: string) => PinActionResult
  unlockProfile: (id: string, enteredPin: string, isCurrent?: () => boolean) => Promise<PinActionResult>
  getProfileOwnershipSnapshot: () => ProfileOwnershipSnapshot|null
  isProfileOwnershipCurrent: () => boolean
  acquireProfileRestoreLease: (expected:ProfileOwnershipSnapshot|null) => ProfileRestoreLease|null
  acquireFactoryResetLease: (expected:ProfileOwnershipSnapshot|null) => ProfileRestoreLease|null
  authorizeFactoryResetErase: (lease:ProfileRestoreLease) => boolean
  completeFactoryReset: (lease:ProfileRestoreLease) => boolean
  abortFactoryReset: (lease:ProfileRestoreLease) => void
  addProfile: (name: string, isKids?: boolean, avatarColor?: string, avatarIcon?: IconName, pin?: string) => UserProfile
  updateProfile: (id: string, updates: Partial<UserProfile>, isCurrent?: () => boolean) => void | Promise<void>
  deleteProfile: (id: string) => Promise<boolean>
}


// These unsuffixed keys are read and written for the primary profile only.
// Never infer ownership from other unsuffixed Kinora keys: settings, sources and sample data may be shared.
const PRIMARY_PROFILE_STORAGE_KEYS = new Set([
  'kinora.library.v1', // Primary profile's migration source.
  'kinora.library.v2',
  'kinora.prefs.v2',
  'kinora.userPreferences.v1', // Primary profile's compatibility alias.
  'kinora.onboarding.v2',
  'kinora.personalMediaLibrary.v1',
  'kinora.audio_queue.v1',
  'kinora.recently_played_stations.v1',
  'kinora.appearance.looks.v1',
  'kinora.backup_history.v1', // Legacy unsuffixed receipt history belongs only to primary.
  'kinora.podcast.confirmed_empty.v1', // Owner-specific legacy migration suppression.
])
const PARENTAL_PIN_KEY = 'kinora.parental_pin.v1'
const PARENTAL_PIN_SECURE_KEY = 'kinora.parental_pin_secure.v1'

type ParentalPinSnapshot={secureRaw:string|null;legacyRaw:string|null}
type ParentalPinState=ParentalPinSnapshot&{ hash: StoredPinHash | string | null; invalid: boolean }
function readParentalSlots():ParentalPinSnapshot {
  return {secureRaw:localStorage.getItem(PARENTAL_PIN_SECURE_KEY),legacyRaw:localStorage.getItem(PARENTAL_PIN_KEY)}
}
function sameParentalSlots(a:ParentalPinSnapshot,b:ParentalPinSnapshot):boolean {
  return a.secureRaw===b.secureRaw&&a.legacyRaw===b.legacyRaw
}
function readParentalPin(): ParentalPinState {
  try {
    const slots=readParentalSlots()
    if(slots.secureRaw!==null){
      let hash:ReturnType<typeof decodeStoredPinHash>=null;try{const parsed:unknown=JSON.parse(slots.secureRaw);if(!hasDuplicateJsonKeys(slots.secureRaw))hash=decodeStoredPinHash(parsed)}catch{/* Preserve the exact unreadable bytes. */}
      return {...slots,hash,invalid:hash===null}
    }
    const legacy=slots.legacyRaw
    if(legacy===null)return {...slots,hash:null,invalid:false}
    if(legacy.length!==4||/[^0-9]/.test(legacy))return {...slots,hash:null,invalid:true}
    // Loading state is not verification. Keep legacy bytes until the
    // correct PIN and exact stronger replacement have been acknowledged.
    return {...slots,hash:legacy,invalid:false}
  } catch {
    return {secureRaw:null,legacyRaw:null,hash:null,invalid:true}
  }
}

const DEFAULT_PROFILES: UserProfile[] = [
  {
    id: 'default',
    name: 'Primary User',
    avatarColor: '#e50914',
    avatarIcon: 'user',
    isKids: false,
    createdAt: Date.now(),
  },
]

const ProfileContext = createContext<ProfileContextType | null>(null)

const readRegistry=():ProfileRegistryRead=>{
  try{return readStoredProfileRegistry(localStorage)}
  catch{return {status:'unavailable'}}
}
function allKinoraRecordsAbsent():boolean{
  try{
    const length=localStorage.length
    for(let i=0;i<length;i++){const key=localStorage.key(i);if(key===null||key.startsWith('kinora.'))return false}
    return localStorage.length===length
  }catch{return false}
}
export function ProfileProvider({ children }: { children: ReactNode }) {
  useProfilePreferenceAuthority()
  const [registry,setRegistry]=useState(readRegistry)
  // A vanished previously-admitted registry is not a new installation. Only
  // positive first admission or the exact authorized reset handshake permits
  // a new default. Recovery Retry otherwise needs the original valid data.
  const allowBootstrap=useRef<'first'|'factory'|null>(registry.status==='initialize'?'first':null)
  const retry=()=>{
    if(activeRestoreLease){setRegistry({status:'unavailable'});return}
    try{
      const current=readRegistry()
      const canInitialize=allowBootstrap.current==='first'||(allowBootstrap.current==='factory'&&allKinoraRecordsAbsent())
      const next=current.status==='initialize'?(canInitialize?initializeProfileRegistry(localStorage,{...DEFAULT_PROFILES[0]!,createdAt:Date.now()}):{status:'unavailable' as const}):current
      if(next.status==='ready')allowBootstrap.current=null
      setRegistry(next)
    }catch{setRegistry({status:'unavailable'})}
  }
  useEffect(()=>{
    if(registry.status==='initialize')retry()
  },[registry.status])
  useEffect(()=>{
    const changed=(event:StorageEvent)=>{
      // External profile authority changes are never silently adopted.
      if(event.storageArea===localStorage&&(event.key===null||event.key===PROFILES_KEY||event.key===ACTIVE_PROFILE_KEY)){
        retireClientProfileSession()
        setRegistry({status:'unavailable'})
      }
    }
    window.addEventListener('storage',changed)
    return ()=>window.removeEventListener('storage',changed)
  },[])
  if(registry.status==='initialize')return <ProfileRegistryOpening/>
  if(registry.status!=='ready')return <ProfileRegistryUnavailable onRetry={retry}/>
  return <ProfileRegistryPodcastBootstrap receipt={registry} onRetry={retry}>
    <ProfileOwnerProvider initial={registry} onUnavailable={()=>setRegistry({status:'unavailable'})} onFactoryReset={()=>{allowBootstrap.current='factory';setRegistry({status:'initialize'})}}>{children}</ProfileOwnerProvider>
  </ProfileRegistryPodcastBootstrap>
}

function ProfileOwnerProvider({initial,onUnavailable,onFactoryReset,children}:{initial:Extract<ProfileRegistryRead,{status:'ready'}>;onUnavailable:()=>void;onFactoryReset:()=>void;children:ReactNode}){
  const [ownerState,setOwnerState]=useState({profiles:initial.profiles,activeId:initial.activeId})
  const {profiles,activeId}=ownerState
  const registryReceipt=useRef(initial)
  const registryInvalid=useRef(false)
  const factoryResetLease=useRef<ProfileRestoreLease|null>(null)
  const factoryEraseAuthorized=useRef<ProfileRestoreLease|null>(null)
  const [parentalPin,setParentalPinState]=useState(readParentalPin)
  const parentalPinHash=parentalPin.hash

  // Synchronous refs and durable snapshots guard every async receipt against
  // profile/target/PIN changes, other edits and stale UI or provider instances.
  const latestProfiles = useRef(profiles)
  latestProfiles.current = profiles
  const latestActive = useRef(activeId)
  latestActive.current = activeId
  const latestParental = useRef(parentalPin)
  latestParental.current = parentalPin
  const pinOperation = useRef<symbol|null>(null)
  const ownerEpoch=useRef(0)
  // Deletion can await cleanup and fail without publishing a registry change.
  // Surface both boundaries to consumers of getProfileOwnershipSnapshot.
  const [, publishDeletionEpoch] = useState(0)
  const deletingProfile=useRef(false)
  // Suspend binds as well as replacements. A deletion can span several awaits
  // and publish an epoch for the old owner before it selects its fallback.
  const [remoteProjection, setRemoteProjection] = useState({ suspended: false })
  const suspendProjection = () => {
    setRemoteProjection({ suspended: true })
    // Publish a fresh binding even if cancellation keeps the previous owner.
    return () => { if (mounted.current) setRemoteProjection({ suspended: false }) }
  }
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current=true
    return () => { mounted.current=false; pinOperation.current=null }
  }, [])

  // An admitted owner always has its exact active member. Never choose an
  // alternate profile to repair a missing or unreadable marker.
  const activeProfile:UserProfile=profiles.find(p=>p.id===activeId)!
  const currentProfile=()=>latestProfiles.current.find(p=>p.id===latestActive.current)!
  const lockRegistry=()=>{
    if(registryInvalid.current)return
    registryInvalid.current=true
    queueMicrotask(()=>{if(mounted.current){retireClientProfileSession();onUnavailable()}})
  }
  const isProfileOwnershipCurrent=()=>{
    if(!mounted.current||registryInvalid.current)return false
    const current=readRegistry()
    if(!sameProfileRegistryReceipt(registryReceipt.current,current)){
      // The single authorized erase phase intentionally removes its own
      // registry. Retire ordinary callbacks immediately, but let that exact
      // operation confirm absence before deciding the next admission.
      if(current.status==='initialize'&&factoryEraseAuthorized.current===activeRestoreLease&&activeRestoreLease!==null)return false
      lockRegistry();return false
    }
    return true
  }
  const protectedKids=()=>currentProfile().isKids&&Boolean(latestParental.current.hash||latestParental.current.invalid)
  const adultRequired=()=>new ProfilePermissionError('Unlock an adult profile before changing household profile protection.')
  const needsPin=(target:UserProfile)=>Boolean(
    currentProfile().isKids&&!target.isKids&&(latestParental.current.hash||latestParental.current.invalid)||target.pin)
  const requiresPinToSwitch=(id:string)=>{
    if(!isProfileOwnershipCurrent())return true
    const target=latestProfiles.current.find(p=>p.id===id)
    return target?needsPin(target):false
  }
  const stale=():PinActionResult=>({success:false,requiresPin:true,error:'Profile or PIN settings changed. Try again.'})
  const unavailable=():PinActionResult=>({success:false,requiresPin:true,error:'Secure PIN verification is unavailable. Try again.'})
  const busy=():PinActionResult=>({success:false,requiresPin:true,error:'PIN verification is already in progress. Try again.'})
  const locked=():PinActionResult=>({success:false,requiresPin:true,error:`Locked out. Try again in ${getPinLockoutRemainingSeconds()}s.`})
  const wrong=():PinActionResult=>{
    const fail=recordPinFailure()
    return {success:false,requiresPin:true,error:fail.lockedOut?'Too many incorrect attempts. Locked out for 30s.':`Incorrect PIN. ${fail.remainingAttempts} attempts remaining.`}
  }
  const snapshotKeys=[PROFILES_KEY,ACTIVE_PROFILE_KEY,PARENTAL_PIN_SECURE_KEY,PARENTAL_PIN_KEY] as const
  const readSnapshot=()=>snapshotKeys.map(key=>localStorage.getItem(key))
  const assertCurrentProfileOwner=()=>{
    if(!isProfileOwnershipCurrent())throw Error('Profile registry unavailable.')
    const durable=readSnapshot()
    if(durable[0]!==registryReceipt.current.registryRaw||durable[1]!==latestActive.current||
      JSON.stringify(readParentalPin())!==JSON.stringify(latestParental.current))throw new Error('Profile owner changed. Reopen settings and try again.')
  }
  const acquireProfileRestoreLease=(expected:ProfileOwnershipSnapshot|null):ProfileRestoreLease|null=>{
    if(!expected||pinOperation.current||deletingProfile.current||!mounted.current)return null
    try{
      assertCurrentProfileOwner()
      const durable=readSnapshot()
      return acquireSharedRestoreLease(()=>{
        try{return isProfileOwnershipCurrent()&&currentProfile().id===expected.profileId&&ownerEpoch.current===expected.epoch&&
          !pinOperation.current&&!deletingProfile.current&&readSnapshot().every((value,i)=>value===durable[i])}
        catch{return false}
      })
    }catch{return null}
  }
  const acquireFactoryResetLease=(expected:ProfileOwnershipSnapshot|null):ProfileRestoreLease|null=>{
    // An adult's explicitly confirmed factory reset is distinct from an
    // ordinary backup restore and may not be invoked by a Kids profile.
    if(!isLocalOnlyFactoryResetSupported()||!isProfileOwnershipCurrent()||currentProfile().isKids)return null
    const lease=acquireProfileRestoreLease(expected)
    if(lease){factoryResetLease.current=lease;factoryEraseAuthorized.current=null}
    return lease
  }
  const authorizeFactoryResetErase=(lease:ProfileRestoreLease):boolean=>{
    if(!isLocalOnlyFactoryResetSupported()||factoryResetLease.current!==lease||factoryEraseAuthorized.current!==null||activeRestoreLease!==lease||!lease.isCurrent())return false
    factoryEraseAuthorized.current=lease
    return true
  }
  const completeFactoryReset=(lease:ProfileRestoreLease):boolean=>{
    // The original lease necessarily becomes non-current when its own
    // registry is erased. Check its exact identity, not a new owner or a
    // generic missing-record recovery path.
    if(!isLocalOnlyFactoryResetSupported()||!mounted.current||registryInvalid.current||factoryResetLease.current!==lease||factoryEraseAuthorized.current!==lease||activeRestoreLease!==lease)return false
    try{
      if(readRegistry().status!=='initialize'||!allKinoraRecordsAbsent())return false
    }catch{return false}
    factoryResetLease.current=null
    factoryEraseAuthorized.current=null
    registryInvalid.current=true // old callbacks cannot publish during remount
    retireClientProfileSession()
    lease.release()
    onFactoryReset()
    return true
  }
  const abortFactoryReset=(lease:ProfileRestoreLease)=>{
    if(factoryResetLease.current!==lease)return
    factoryResetLease.current=null;factoryEraseAuthorized.current=null
    lease.release()
    isProfileOwnershipCurrent() // lock immediately if a failed erase changed authority
  }
  const beginPinOperation=(isCurrent:()=>boolean)=>{
    if(activeRestoreLease||pinOperation.current||deletingProfile.current||!isProfileOwnershipCurrent()||!isCurrent())return null
    const token=Symbol()
    const profileSnapshot=latestProfiles.current,activeSnapshot=latestActive.current,parentalSnapshot=latestParental.current
    const durable=readSnapshot()
    const epoch=ownerEpoch.current
    if(durable[0]!==registryReceipt.current.registryRaw||durable[1]!==activeSnapshot||
      JSON.stringify(readParentalPin())!==JSON.stringify(parentalSnapshot))throw Error('Profile owner changed.')
    pinOperation.current=token
    return {
      current:()=>mounted.current&&pinOperation.current===token&&isCurrent()&&
        ownerEpoch.current===epoch&&!deletingProfile.current&&latestProfiles.current===profileSnapshot&&latestActive.current===activeSnapshot&&
        latestParental.current===parentalSnapshot&&isProfileOwnershipCurrent()&&readSnapshot().every((v,i)=>v===durable[i]),
      finish:()=>{if(pinOperation.current===token)pinOperation.current=null},
    }
  }
  const persistParental=(hash:StoredPinHash|null)=>{
    if(isSeriesEvaluationActive())throw Error(RESTORE_BUSY)
    const before=readParentalSlots()
    const registry=registryReceipt.current
    const next:ParentalPinSnapshot={secureRaw:hash?JSON.stringify(hash):null,legacyRaw:null}
    const registryCurrent=()=>mounted.current&&!registryInvalid.current&&sameProfileRegistryReceipt(registry,readRegistry())
    const assertSlots=(expected:ParentalPinSnapshot)=>{
      if(!registryCurrent()||!sameParentalSlots(readParentalSlots(),expected))throw Error('PIN owner changed.')
    }
    const writeSlot=(key:string,value:string|null)=>{
      if(value===null)localStorage.removeItem(key)
      else localStorage.setItem(key,value)
    }
    const transition=(from:ParentalPinSnapshot,to:ParentalPinSnapshot)=>{
      assertSlots(from)
      let expected=from
      const mutate=(field:keyof ParentalPinSnapshot,key:string)=>{
        if(expected[field]===to[field])return
        assertSlots(expected)
        writeSlot(key,to[field])
        expected={...expected,[field]:to[field]}
        assertSlots(expected)
      }
      // Never retire the last protective slot before its replacement is
      // confirmed. Removal verifies and clears legacy before secure.
      if(to.secureRaw===null){
        mutate('legacyRaw',PARENTAL_PIN_KEY)
        mutate('secureRaw',PARENTAL_PIN_SECURE_KEY)
      }else{
        mutate('secureRaw',PARENTAL_PIN_SECURE_KEY)
        mutate('legacyRaw',PARENTAL_PIN_KEY)
      }
      assertSlots(to)
    }
    if(!sameParentalSlots(latestParental.current,before)){lockRegistry();throw Error('PIN owner changed.')}
    try {
      transition(before,next)
      const admitted=readParentalPin()
      if(admitted.invalid||!sameParentalSlots(admitted,next))throw Error('PIN write unconfirmed.')
      ownerEpoch.current++
      latestParental.current=admitted
      setParentalPinState(admitted)
    }catch(error){
      // A refused write may have committed; recover only exact observed
      // old/new bytes of this operation, never a foreign slot or owner.
      try{
        const actual=readParentalSlots()
        if(!registryCurrent()||
           (actual.secureRaw!==before.secureRaw&&actual.secureRaw!==next.secureRaw)||
           (actual.legacyRaw!==before.legacyRaw&&actual.legacyRaw!==next.legacyRaw))throw Error('PIN rollback authority lost.')
        transition(actual,before)
        if(!sameParentalSlots(readParentalSlots(),before))throw Error('PIN rollback unconfirmed.')
      }catch{lockRegistry()}
      throw error
    }
  }
  const persistRegistryTransition=(next:UserProfile[],nextActive:string)=>{
    if(isSeriesEvaluationActive())throw Error(RESTORE_BUSY)
    if(!isProfileOwnershipCurrent())throw Error('Profile registry unavailable.')
    const expectedParental=latestParental.current
    const result=writeProfileRegistry(localStorage,registryReceipt.current,next,nextActive,
      ()=>sameParentalSlots(readParentalSlots(),expectedParental))
    if(!result.saved||result.receipt.status!=='ready'){
      if(result.receipt.status!=='ready')lockRegistry()
      throw Error('Could not confirm profile registry write.')
    }
    const previous = currentProfile()
    const incoming = result.receipt.profiles.find(profile => profile.id === nextActive)!
    registryReceipt.current=result.receipt
    ownerEpoch.current++
    // Both refs/state are published only from the exact durable receipt.
    latestProfiles.current=result.receipt.profiles
    latestActive.current=result.receipt.activeId
    if (previous.id !== incoming.id || previous.createdAt !== incoming.createdAt || previous.isKids !== incoming.isKids) {
      retireClientProfileSession()
    }
    setOwnerState({profiles:result.receipt.profiles,activeId:result.receipt.activeId})
  }
  const activate=(id:string,nextProfiles=registryReceipt.current.profiles):PinActionResult=>{
    if(activeRestoreLease)return {success:false,error:RESTORE_BUSY}
    try {
      persistRegistryTransition(nextProfiles,id)
      return {success:true}
    }catch{return {success:false,error:'Could not save the active profile. Try again.'}}
  }
  // This compatibility entry point intentionally handles only trusted no-PIN
  // switching and PIN preflight. It cannot authorize a protected target.
  const switchProfileWithPin=(id:string,_enteredPin?:string):PinActionResult=>{
    if(activeRestoreLease)return {success:false,error:RESTORE_BUSY}
    if(!isProfileOwnershipCurrent())return {...unavailable(),requiresPin:false}
    const target=latestProfiles.current.find(p=>p.id===id)
    if(!target)return {success:false,error:'Profile not found'}
    if(needsPin(target)){
      if(currentProfile().isKids&&!target.isKids&&latestParental.current.invalid)
        return {success:false,requiresPin:true,error:'Stored parental PIN data is unreadable. Restore valid PIN data before switching profiles.'}
      return {success:false,requiresPin:true}
    }
    try{
      const durable=readSnapshot()
      if(durable[0]!==registryReceipt.current.registryRaw||durable[1]!==latestActive.current||
        JSON.stringify(readParentalPin())!==JSON.stringify(latestParental.current)||deletingProfile.current)return {...stale(),requiresPin:false}
    }catch{return {...unavailable(),requiresPin:false}}
    if (id !== latestActive.current && isTauri()) return { success: false, requiresRetirement: true }
    return activate(id)
  }
  const switchProfile=(id:string)=>{
    if (switchProfileWithPin(id).requiresRetirement) void unlockProfile(id, '')
  }

  const unlockProfile=async(id:string,enteredPin:string,isCurrent=currentByDefault):Promise<PinActionResult>=>{
    if(activeRestoreLease)return {success:false,error:RESTORE_BUSY}
    if(!isProfileOwnershipCurrent())return unavailable()
    const target=latestProfiles.current.find(p=>p.id===id)
    if(!target)return stale()
    if (!needsPin(target)) {
      if (!isCurrent()) return stale()
      const result = switchProfileWithPin(id)
      if (!result.requiresRetirement) return result
      let owner: ReturnType<typeof beginPinOperation> = null
      let resume: (() => void) | undefined
      try {
        owner = beginPinOperation(isCurrent)
        if (!owner) return { success: false, error: 'Another profile change is in progress.' }
        resume = suspendProjection()
        if (!await retireRemoteCatalogue()) return { success: false, error: retirementFailure }
        if (!owner.current()) return { ...stale(), requiresPin: false }
        return activate(id)
      } catch { return { ...stale(), requiresPin: false } }
      finally { owner?.finish(); resume?.() }
    }
    const parental=latestParental.current
    if(currentProfile().isKids&&!target.isKids&&parental.invalid)
      return {success:false,requiresPin:true,error:'Stored parental PIN data is unreadable. Restore valid PIN data before switching profiles.'}
    if(isPinVerificationLockedOut())return locked()
    if(!isValidPinFormat(enteredPin))return {success:false,requiresPin:true,error:'PIN must be exactly 4 numeric digits.'}
    let owner:ReturnType<typeof beginPinOperation>=null
    let resume: (() => void) | undefined
    try{
      owner=beginPinOperation(isCurrent)
      if(!owner)return busy()
      let stored:unknown=parental.hash
      if(target.pin){
        stored=target.pin
        if(!/^\d{4}$/.test(target.pin)){
          try{stored=JSON.parse(target.pin)}catch{return unavailable()}
        }
      }
      const result=await verifyProfilePin(enteredPin,stored)
      if(!owner.current())return stale()
      if(result.status==='incorrect')return wrong()
      if(result.status!=='valid')return unavailable()
      if (id !== latestActive.current && isTauri()) {
        resume = suspendProjection()
        if (!await retireRemoteCatalogue()) return { success: false, requiresPin: true, error: retirementFailure }
        if (!owner.current()) return stale()
      }
      if(result.upgradedPin&&!target.pin)persistParental(result.upgradedPin)
      // Upgrade a target-owned legacy PIN and publish its active marker
      // through one checked registry transaction, not two partial receipts.
      const nextProfiles=result.upgradedPin&&target.pin
        ?latestProfiles.current.map(p=>p.id===id?{...p,pin:JSON.stringify(result.upgradedPin)}:p)
        :registryReceipt.current.profiles
      const activated=activate(id,nextProfiles)
      if(!activated.success)return {...activated,requiresPin:true}
      recordPinSuccess()
      return activated
    }catch{return {success:false,requiresPin:true,error:'Could not verify or save the PIN settings. Try again.'}}
    finally{owner?.finish(); resume?.()}
  }

  const verifyParentalPin=async(pin:string,isCurrent=currentByDefault):Promise<boolean>=>{
    if(activeRestoreLease||!isProfileOwnershipCurrent())return false
    if(latestParental.current.invalid||isPinVerificationLockedOut())return false
    if(JSON.stringify(readParentalPin())!==JSON.stringify(latestParental.current))return false
    const stored=latestParental.current.hash
    if(!stored)return isCurrent()
    let owner:ReturnType<typeof beginPinOperation>=null
    try{
      owner=beginPinOperation(isCurrent)
      if(!owner)return false
      const result=await verifyProfilePin(pin,stored)
      if(!owner.current())return false
      if(result.status==='incorrect'){wrong();return false}
      if(result.status!=='valid')return false
      if(result.upgradedPin)persistParental(result.upgradedPin)
      recordPinSuccess()
      return true
    }catch{return false}
    finally{owner?.finish()}
  }

  // Verification and change/remove must be one owned operation, not a verified
  // boolean that could be replayed after the current PIN or profile changes.
  const setParentalPin=async(pin:string|null,currentPin?:string,isCurrent=currentByDefault):Promise<PinActionResult>=>{
    if(activeRestoreLease)return {success:false,error:RESTORE_BUSY}
    if(!isProfileOwnershipCurrent())return unavailable()
    if(pin!==null&&!isValidPinFormat(pin))return {success:false,error:'PIN must be exactly 4 numeric digits.'}
    const previous=latestParental.current
    if(previous.invalid)return {success:false,error:'Stored parental PIN data is unreadable.'}
    if(previous.hash&&isPinVerificationLockedOut())return locked()
    let owner:ReturnType<typeof beginPinOperation>=null
    try{
      owner=beginPinOperation(isCurrent)
      if(!owner)return busy()
      if(previous.hash){
        if(!currentPin||!isValidPinFormat(currentPin))return {success:false,error:'Current PIN is required.'}
        const result=await verifyProfilePin(currentPin,previous.hash)
        if(!owner.current())return stale()
        if(result.status==='incorrect')return wrong()
        if(result.status!=='valid')return unavailable()
      }
      const hashed=pin===null?null:await createProfilePin(pin)
      if(!owner.current())return stale()
      if(pin!==null&&!hashed)return {success:false,error:'Secure PIN protection is unavailable. Try again.'}
      persistParental(hashed)
      recordPinSuccess()
      return {success:true}
    }catch{return {success:false,error:'Could not save parental PIN settings. Check browser storage and try again.'}}
    finally{owner?.finish()}
  }

  // Write first so a failed create or edit never becomes visible as a saved profile.
  const persistProfileEdit = (next: UserProfile[]) => {
    persistRegistryTransition(next,latestActive.current)
  }

  const addProfile = (
    name: string,
    isKids = false,
    avatarColor = '#3b82f6',
    avatarIcon: IconName = 'user',
    pin?: string,
  ): UserProfile => {
    if(activeRestoreLease)throw new ProfilePermissionError(RESTORE_BUSY)
    if(pin!==undefined)throw new ProfilePermissionError('Profile PIN setup is unavailable from this action.')
    if(deletingProfile.current)throw new Error('A profile is being removed. Try again.')
    assertCurrentProfileOwner()
    if(protectedKids()&&!isKids)throw adultRequired()
    const id = `profile-${crypto.randomUUID()}`
    const newProfile: UserProfile = {
      id,
      name: name.trim() || 'User',
      avatarColor,
      avatarIcon,
      isKids,
      createdAt: Date.now(),
    }
    persistProfileEdit([...latestProfiles.current, newProfile])
    return newProfile
  }

  const updateProfile = (id: string, updates: Partial<UserProfile>, isCurrent = currentByDefault) => {
    if(activeRestoreLease)throw new ProfilePermissionError(RESTORE_BUSY)
    if(Object.prototype.hasOwnProperty.call(updates,'pin'))
      throw new ProfilePermissionError('Profile PIN changes require a separate secure setup flow.')
    if(deletingProfile.current)throw new Error('A profile is being removed. Try again.')
    assertCurrentProfileOwner()
    const current=latestProfiles.current
    const target=current.find(profile=>profile.id===id)
    if(!target)throw new Error('Household profile is no longer available.')
    if(protectedKids()&&(!target.isKids||updates.isKids===false))throw adultRequired()
    // Only the actual editable presentation/role fields are accepted. Do not
    // let an update overwrite immutable identity, creation time or protection.
    const sanitized:Partial<UserProfile>={}
    if(updates.name!==undefined)sanitized.name=updates.name
    if(updates.avatarColor!==undefined)sanitized.avatarColor=updates.avatarColor
    if(updates.avatarIcon!==undefined)sanitized.avatarIcon=updates.avatarIcon
    if(updates.isKids!==undefined)sanitized.isKids=updates.isKids
    const next = current.map(profile => profile.id === id ? { ...profile, ...sanitized, id: profile.id } : profile)
    if (id === latestActive.current && sanitized.isKids !== undefined && sanitized.isKids !== target.isKids && isTauri()) {
      const owner = beginPinOperation(isCurrent)
      if (!owner) throw new ProfilePermissionError('Another profile change is in progress.')
      const resume = suspendProjection()
      return retireRemoteCatalogue().then(retired => {
        if (!retired) throw new ProfilePermissionError(retirementFailure)
        if (!owner.current()) throw new ProfilePermissionError('Profile settings changed. Try again.')
        persistProfileEdit(next)
      }).finally(() => { owner.finish(); resume() })
    }
    persistProfileEdit(next)
  }

  const deleteProfile = async (id: string): Promise<boolean> => {
    if(activeRestoreLease)throw new ProfilePermissionError(RESTORE_BUSY)
    if(pinOperation.current||deletingProfile.current)return false
    try{assertCurrentProfileOwner()}catch{return false}
    const current=latestProfiles.current
    const target=current.find(profile=>profile.id===id)
    if(current.length<=1||!target)return false
    const next=current.filter(profile=>profile.id!==id)
    const deletingActive=latestActive.current===id
    const fallback=next[0]!
    if(protectedKids()&&!target.isKids)throw adultRequired()
    if(deletingActive&&needsPin(fallback))throw new ProfilePermissionError('Switch to another unlocked profile before deleting this active profile.')
    const preferenceWriteLease=reserveProfilePreferenceMutation()
    if(!preferenceWriteLease)return false
    deletingProfile.current=true
    const resume = deletingActive && isTauri() ? suspendProjection() : undefined
    publishDeletionEpoch(++ownerEpoch.current)
    try{
    if (resume && !await retireRemoteCatalogue()) return false
    // Retire remote authorization before deleting local profile state. This
    // IPC is revocation-only and preserves the server's retained profile data.
    if(!await retireClientSyncProfile(target.id,target.createdAt))return false
    let scopedEntries: Array<[string, string]> = []
    try {
      const suffix = `.${id}`
      const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index))
        .filter((key): key is string => key !== null && key.startsWith('kinora.')
          && (key.endsWith(suffix) || (id === 'default' && PRIMARY_PROFILE_STORAGE_KEYS.has(key))))
      scopedEntries = keys.map(key=>{const value=localStorage.getItem(key);if(value===null)throw Error('Profile data changed.');return [key,value]})
      for (const [key,value] of scopedEntries){
        if(!preferenceWriteLease.isHeld()||localStorage.getItem(key)!==value)throw Error('Profile data changed.')
        localStorage.removeItem(key)
        if(localStorage.getItem(key)!==null)throw Error('Profile data removal not confirmed.')
      }
    } catch {
      try { for (const [key, value] of scopedEntries) if(localStorage.getItem(key)===null)localStorage.setItem(key, value) } catch { /* Best-effort rollback after a storage failure. */ }
      return false
    }
    try {
      assertCurrentProfileOwner()
      await clearTraktTokens(id)
      assertCurrentProfileOwner()
      if (!await clearPodcastProfile(id)) throw new Error('Podcast data could not be cleared.')
      assertCurrentProfileOwner()
      localStorage.removeItem(`kinora.trakt_config.v2.${id}`)
    } catch {
      try { for (const [key, value] of scopedEntries) if(localStorage.getItem(key)===null)localStorage.setItem(key, value) } catch { /* Best-effort rollback after secure cleanup failure. */ }
      return false
    }

    try {
      assertCurrentProfileOwner()
      persistRegistryTransition(next,deletingActive?fallback.id:latestActive.current)
      return true
    }catch{
      // Registry failure is not a completed profile deletion. Preserve local
      // data where its exact removed slot is still empty; never clobber a
      // concurrent replacement. Secure-vault rollback is a separate gate.
      try{for(const [key,value] of scopedEntries)if(localStorage.getItem(key)===null)localStorage.setItem(key,value)}catch{/* Unconfirmed cleanup remains a failure. */}
      return false
    }
    } finally {
      deletingProfile.current=false
      resume?.()
      publishDeletionEpoch(++ownerEpoch.current)
      preferenceWriteLease.release()
    }
  }

  return (
    <ProfileContext.Provider
      value={{
        profiles,
        activeProfile,
        remoteProjection,
        isKidsMode: activeProfile.isKids,
        parentalPin: parentalPinHash || parentalPin.invalid ? '****' : null,
        setParentalPin,
        verifyParentalPin,
        requiresPinToSwitch,
        switchProfile,
        switchProfileWithPin,
        unlockProfile,
        getProfileOwnershipSnapshot:()=>isProfileOwnershipCurrent()?{profileId:currentProfile().id,epoch:ownerEpoch.current}:null,
        isProfileOwnershipCurrent,
        acquireProfileRestoreLease,
        acquireFactoryResetLease,
        authorizeFactoryResetErase,
        completeFactoryReset,
        abortFactoryReset,
        addProfile,
        updateProfile,
        deleteProfile,
      }}
    >
      {children}
    </ProfileContext.Provider>
  )
}

const defaultProfileContext: ProfileContextType = {
  profiles: DEFAULT_PROFILES,
  activeProfile: DEFAULT_PROFILES[0]!,
  isKidsMode: false,
  parentalPin: null,
  setParentalPin: async () => ({ success: false, error:'Profile settings unavailable.' }),
  verifyParentalPin: async () => false,
  requiresPinToSwitch: () => false,
  switchProfile: () => {},
  switchProfileWithPin: () => ({ success: false }),
  unlockProfile: async () => ({success:false,requiresPin:true,error:'Profile settings unavailable.'}),
  getProfileOwnershipSnapshot:()=>null,
  isProfileOwnershipCurrent:()=>true,
  // A standalone preview has no household ProfileProvider, but shares the
  // renderer lock; its enclosing Store owner guard must still be current.
  acquireProfileRestoreLease:expected=>expected===null?acquireSharedRestoreLease(()=>true):null,
  acquireFactoryResetLease:()=>null,
  authorizeFactoryResetErase:()=>false,
  completeFactoryReset:()=>false,
  abortFactoryReset:()=>{},
  addProfile: (name: string) => ({
    id: 'default',
    name,
    avatarColor: '#e50914',
    avatarIcon: 'user',
    isKids: false,
    createdAt: Date.now(),
  }),
  updateProfile: () => {},
  deleteProfile: async () => false,
}

export function useProfiles(): ProfileContextType {
  const ctx = useContext(ProfileContext)
  return ctx ?? defaultProfileContext
}
