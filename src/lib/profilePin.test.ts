import {webcrypto,pbkdf2Sync} from 'node:crypto'
import {beforeEach,afterEach,describe,expect,it,vi} from 'vitest'
import {sha256} from './crypto'
import {createProfilePin,verifyProfilePin} from './profilePin'

const shell=vi.hoisted(()=>({native:false,invoke:vi.fn()}))
vi.mock('@tauri-apps/api/core',async importOriginal=>({...await importOriginal<typeof import('@tauri-apps/api/core')>(),isTauri:()=>shell.native,invoke:shell.invoke}))
const pin='2468', other='1357'
const salt='a1'.repeat(16)
const v2=(iterations=100_000,storedSalt=salt)=>({version:2 as const,algorithm:'pbkdf2-sha256',salt:storedSalt,iterations,hash:pbkdf2Sync(pin,Buffer.from(storedSalt,'hex'),iterations,32,'sha256').toString('hex')})
const legacy={version:1,salt,hash:sha256(`kinora:${salt}:${pin}`)}
const legacyWithoutVersion={salt,hash:legacy.hash}
const oddSalt='A'.repeat(33)
const oddLegacy={version:1,salt:oddSalt,hash:sha256(`kinora:${oddSalt}:${pin}`)}
const widerSalt='1a'.repeat(32)
beforeEach(()=>{shell.native=false;shell.invoke.mockReset();vi.stubGlobal('crypto',webcrypto)})
afterEach(()=>vi.unstubAllGlobals())

describe('real browser WebCrypto profile PIN adapter',()=>{
  it('creates unique interoperable strong records without a weak fallback',async()=>{
    const first=await createProfilePin(pin), second=await createProfilePin(pin)
    expect(first).toMatchObject({algorithm:'pbkdf2-sha256',version:2,iterations:100_000})
    expect(first?.salt).not.toBe(second?.salt)
    expect(first?.hash).toBe(pbkdf2Sync(pin,Buffer.from(first!.salt,'hex'),100_000,32,'sha256').toString('hex'))
    expect(await verifyProfilePin(pin,first)).toEqual({status:'valid',upgradedPin:null})
    expect(await verifyProfilePin(other,first)).toEqual({status:'incorrect'})
    expect(shell.invoke).not.toHaveBeenCalled()
  })
  it.each([pin,' '+pin+' ',legacy,legacyWithoutVersion,oddLegacy,v2(10),v2(10,widerSalt)])('upgrades only matched legacy/weak records',async stored=>{
    expect(await verifyProfilePin(other,stored)).toEqual({status:'incorrect'})
    const result=await verifyProfilePin(pin,stored)
    expect(result).toMatchObject({status:'valid',upgradedPin:{version:2,iterations:100_000,algorithm:'pbkdf2-sha256'}})
    if(result.status!=='valid')throw Error('Expected valid synthetic PIN')
    expect(await verifyProfilePin(pin,result.upgradedPin)).toEqual({status:'valid',upgradedPin:null})
  })
  it('accepts a genuine strong vector without downgrading a stronger historical record',async()=>{
    expect(await verifyProfilePin(pin,v2(150_000))).toEqual({status:'valid',upgradedPin:null})
    expect(await verifyProfilePin(pin,v2(150_000,widerSalt))).toEqual({status:'valid',upgradedPin:null})
  })
  it('fails closed when secure derivation unavailable, including a matched weak record',async()=>{
    vi.stubGlobal('crypto',undefined)
    expect(await createProfilePin(pin)).toBeNull()
    expect(await verifyProfilePin(pin,legacy)).toEqual({status:'unavailable'})
    expect(await verifyProfilePin(pin,v2())).toEqual({status:'unavailable'})
  })
  it.each([null,'not a PIN',{...legacy,salt:'abc'},{...legacy,salt:legacy.salt+'\n'},{...oddLegacy,salt:oddLegacy.salt+'\r'},{...legacy,hash:legacy.hash+'\n'},{...v2(),salt:salt+'\n'},{...v2(),hash:v2().hash+'\n'},{...legacy,algorithm:'pbkdf2-sha256'},{...legacyWithoutVersion,iterations:100_000},{...legacyWithoutVersion,algorithm:'sha256'},{...v2(),salt:'a'.repeat(33)},{...v2(),algorithm:'bad'},{...v2(),iterations:0},{...v2(),iterations:1_000_001}])('rejects unreadable stored record instead of considering it absent',async stored=>{
    expect(await verifyProfilePin(pin,stored)).toEqual({status:'unavailable'})
  })
})
describe('native authority remains exclusive',()=>{
  beforeEach(()=>{shell.native=true})
  it('accepts a genuine well-shaped native migration but does not persist anything',async()=>{
    shell.invoke.mockResolvedValueOnce({valid:true,upgradedPin:v2()})
    expect(await verifyProfilePin(pin,legacyWithoutVersion)).toEqual({status:'valid',upgradedPin:v2()})
    expect(shell.invoke).toHaveBeenCalledWith('verify_parental_pin',{pin,stored:legacy})
    shell.invoke.mockResolvedValueOnce({valid:true,upgradedPin:v2()})
    expect(await verifyProfilePin(pin,oddLegacy)).toEqual({status:'valid',upgradedPin:v2()})
    expect(shell.invoke).toHaveBeenLastCalledWith('verify_parental_pin',{pin,stored:oddLegacy})
    shell.invoke.mockResolvedValueOnce({valid:true,upgradedPin:null})
    expect(await verifyProfilePin(pin,v2(150_000,widerSalt))).toEqual({status:'valid',upgradedPin:null})
    expect(shell.invoke).toHaveBeenLastCalledWith('verify_parental_pin',{pin,stored:v2(150_000,widerSalt)})
    const previousCalls=shell.invoke.mock.calls.length
    expect(await verifyProfilePin(pin,{...legacy,algorithm:'pbkdf2-sha256'})).toEqual({status:'unavailable'})
    expect(await verifyProfilePin(pin,{...legacyWithoutVersion,iterations:100_000})).toEqual({status:'unavailable'})
    for(const invalid of [{...legacy,salt:legacy.salt+'\n'},{...legacy,hash:legacy.hash+'\n'},{...v2(),salt:salt+'\n'},{...v2(),hash:v2().hash+'\n'}])
      expect(await verifyProfilePin(pin,invalid)).toEqual({status:'unavailable'})
    expect(shell.invoke).toHaveBeenCalledTimes(previousCalls)
  })
  it('never verifies correct legacy input in JS when the native authority refuses',async()=>{
    shell.invoke.mockResolvedValueOnce({valid:false,upgradedPin:null})
    expect(await verifyProfilePin(pin,legacy)).toEqual({status:'incorrect'})
    shell.invoke.mockRejectedValueOnce(new Error('Private transport failure'))
    expect(await verifyProfilePin(pin,legacy)).toEqual({status:'unavailable'})
    shell.invoke.mockResolvedValueOnce(null)
    expect(await verifyProfilePin(pin,legacy)).toEqual({status:'unavailable'})
  })
  it('rejects an upgrade on incorrect result, missing mandatory upgrade and malformed downgrade',async()=>{
    for(const receipt of [{valid:false,upgradedPin:v2()},{valid:true,upgradedPin:null},{valid:true,upgradedPin:v2(10)},{valid:true,upgradedPin:v2(100_000,widerSalt)},{valid:true,upgradedPin:{...v2(),salt:salt+'\n'}},{valid:true,upgradedPin:{...v2(),hash:v2().hash+'\n'}},{valid:true,upgradedPin:{...v2(),hash:'bad'}}]){
      shell.invoke.mockResolvedValueOnce(receipt)
      expect(await verifyProfilePin(pin,legacy)).toEqual({status:'unavailable'})
    }
    shell.invoke.mockResolvedValueOnce({valid:true,upgradedPin:v2()})
    expect(await verifyProfilePin(pin,v2(150_000))).toEqual({status:'unavailable'})
  })
  it('new native PIN hashing is strong-or-fail, no browser fallback',async()=>{
    shell.invoke.mockResolvedValueOnce(v2())
    expect(await createProfilePin(pin)).toEqual(v2())
    shell.invoke.mockResolvedValueOnce(v2(10))
    expect(await createProfilePin(pin)).toBeNull()
    shell.invoke.mockResolvedValueOnce(v2(100_000,widerSalt))
    expect(await createProfilePin(pin)).toBeNull()
    shell.invoke.mockResolvedValueOnce({...v2(),salt:salt+'\n'})
    expect(await createProfilePin(pin)).toBeNull()
    shell.invoke.mockResolvedValueOnce({...v2(),hash:v2().hash+'\n'})
    expect(await createProfilePin(pin)).toBeNull()
    shell.invoke.mockRejectedValueOnce(new Error('Private transport failure'))
    expect(await createProfilePin(pin)).toBeNull()
    expect(shell.invoke).toHaveBeenCalledTimes(6)
  })
})
