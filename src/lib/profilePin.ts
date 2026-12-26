import { constantTimeEqual, sha256 } from './crypto'
import { hashParentalPin, inNativeShell, verifyParentalPin, type StoredPinV2 } from './native'

const ITERATIONS = 100_000
const MAX_ITERATIONS = 1_000_000
type LegacyPin = {salt:string;hash:string;version:1}
type ParsedPin = string | LegacyPin | StoredPinV2
export type ProfilePinVerification =
  | {status:'valid';upgradedPin:StoredPinV2|null}
  | {status:'incorrect'|'unavailable'}

const boundedSalt = (value:unknown):value is string =>
  typeof value==='string' && value.length>=32 && value.length<=128 && value.length%2===0 && !/[^0-9a-f]/i.test(value)
const hashHex = (value:unknown):value is string =>
  typeof value==='string' && value.length===64 && !/[^0-9a-f]/i.test(value)
const validIterations = (value:unknown):value is number =>
  typeof value==='number' && Number.isInteger(value) && value>=1 && value<=MAX_ITERATIONS
const clean = (pin:string):string|null => /^\d{4}$/.test(pin.trim())?pin.trim():null

/** Decode only known stored shapes. Unknown/malformed records are not absent PINs. */
function parsePin(raw:unknown):ParsedPin|null {
  if(typeof raw==='string')return clean(raw)
  if(!raw||typeof raw!=='object')return null
  const p=raw as Record<string,unknown>
  if(!hashHex(p.hash))return null
  // Legacy SHA-256 hashed the exact salt text, not decoded salt bytes. Preserve
  // its original ASCII hex spelling (including an odd number of characters).
  if((p.version===undefined||p.version===1)&&typeof p.salt==='string'&&p.salt.length>=32&&p.salt.length<=128&&!/[^0-9a-f]/i.test(p.salt)&&
      !('algorithm' in p)&&!('iterations' in p))return {salt:p.salt,hash:p.hash,version:1}
  if(p.version===2&&p.algorithm==='pbkdf2-sha256'&&boundedSalt(p.salt)&&validIterations(p.iterations))
    return {algorithm:'pbkdf2-sha256',salt:p.salt,hash:p.hash,iterations:p.iterations,version:2}
  return null
}
/** Household admission and verification must decode the same record grammar.
 * Plaintext compatibility is permitted only from its separate legacy slot. */
export function decodeStoredPinHash(raw:unknown):LegacyPin|StoredPinV2|null {
  const parsed=parsePin(raw)
  return parsed&&typeof parsed!=='string'?parsed:null
}
function strongRecord(raw:unknown):StoredPinV2|null {
  const p=parsePin(raw)
  return p&&typeof p!=='string'&&p.version===2&&p.iterations>=ITERATIONS&&p.salt.length===32&&!/[^0-9a-f]/i.test(p.salt)?p:null
}
function needsUpgrade(record:ParsedPin):boolean {
  return typeof record==='string'||record.version===1||record.iterations<ITERATIONS
}
function hexBytes(hex:string):Uint8Array<ArrayBuffer> {
  const bytes=new Uint8Array(hex.length/2)
  for(let i=0;i<bytes.length;i++)bytes[i]=Number.parseInt(hex.slice(i*2,i*2+2),16)
  return bytes
}
const toHex=(bytes:Uint8Array)=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')
async function browserDerivedPin(pin:string,salt:string,iterations:number):Promise<string> {
  const subtle=globalThis.crypto?.subtle
  if(!subtle)throw new Error('Secure PIN verification unavailable.')
  const key=await subtle.importKey('raw',new TextEncoder().encode(pin),'PBKDF2',false,['deriveBits'])
  const bits=await subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:hexBytes(salt),iterations},key,256)
  return toHex(new Uint8Array(bits))
}
async function browserHash(pin:string):Promise<StoredPinV2> {
  if(!globalThis.crypto?.subtle||!globalThis.crypto?.getRandomValues)throw new Error('Secure PIN hashing unavailable.')
  const salt=toHex(globalThis.crypto.getRandomValues(new Uint8Array(16)))
  return {algorithm:'pbkdf2-sha256',salt,hash:await browserDerivedPin(pin,salt,ITERATIONS),iterations:ITERATIONS,version:2}
}

/** Newly created PINs never use the historical single-round digest. A native failure
 * is not permission to switch authorities; callers must retain their previous record. */
export async function createProfilePin(pin:string):Promise<StoredPinV2|null>{
  const candidate=clean(pin)
  if(!candidate)return null
  try{
    if(inNativeShell())return strongRecord(await hashParentalPin(candidate))
    return browserHash(candidate).catch(()=>null)
  }catch{return null}
}

/** Verification is pure: a valid legacy record returns an upgrade; the owner must
 * persist it before authorizing the action. No native failure falls back to JS. */
export async function verifyProfilePin(pin:string,raw:unknown):Promise<ProfilePinVerification>{
  const candidate=clean(pin)
  if(!candidate)return {status:'incorrect'}
  const stored=parsePin(raw)
  if(!stored)return {status:'unavailable'}
  try{
    if(inNativeShell()){
      const result=await verifyParentalPin(candidate,stored)
      if(!result||typeof result.valid!=='boolean')return {status:'unavailable'}
      if(!result.valid)return {status:result.upgradedPin===null?'incorrect':'unavailable'}
      const upgrade=result.upgradedPin===null?null:strongRecord(result.upgradedPin)
      if(result.upgradedPin!==null&&!upgrade)return {status:'unavailable'}
      if(needsUpgrade(stored)&&!upgrade)return {status:'unavailable'}
      if(upgrade&&typeof stored!=='string'&&stored.version===2&&upgrade.iterations<stored.iterations)
        return {status:'unavailable'}
      return {status:'valid',upgradedPin:upgrade}
    }
    let valid:boolean
    if(typeof stored==='string')valid=constantTimeEqual(candidate,stored)
    else if(stored.version===1)valid=constantTimeEqual(sha256(`kinora:${stored.salt}:${candidate}`),stored.hash.toLowerCase())
    else valid=constantTimeEqual(await browserDerivedPin(candidate,stored.salt,stored.iterations),stored.hash.toLowerCase())
    if(!valid)return {status:'incorrect'}
    return {status:'valid',upgradedPin:needsUpgrade(stored)?await browserHash(candidate):null}
  }catch{return {status:'unavailable'}}
}
