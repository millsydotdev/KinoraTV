// @vitest-environment happy-dom
import {act,useEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {describe,it,expect,vi} from 'vitest'
import {webcrypto} from 'node:crypto'
import {ProfileProvider,useProfiles} from '../state/profiles'
import {useVoiceAndAgentOwner,voiceAndAgentManager,aiVoiceConfigStorageKey,DEFAULT_AI_VOICE_CONFIG,loadAiVoiceConfig} from './voiceAndAgent'
import {registerCommandHandler} from './commands'
import * as native from './native'
import {encryptBackupPayload,decryptBackupPayload,executeTransactionalRestore,type KinoraBackupPayload,type TransactionalRestoreAdapters,type TransactionalRestoreLocalLib} from './encryptedBackup'

vi.mock('./native',async importOriginal=>({
  ...await importOriginal<typeof import('./native')>(),
  isTauri:vi.fn(()=>false),inNativeShell:vi.fn(()=>false),
  clearTraktCredentialsVault:vi.fn(async()=>true),
}))
;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true
describe('K04 mounted household authority and encrypted preference restore',()=>{
  it('retires a real mounted A-B-A local result and restore lease; unavailable AI never sends',async()=>{
    localStorage.clear();vi.stubGlobal('crypto',webcrypto)
    const host=document.createElement('div');document.body.append(host)
    const root=createRoot(host)
    let context:ReturnType<typeof useProfiles>|null=null
    function Harness(){useVoiceAndAgentOwner();const p=useProfiles();useEffect(()=>{context=p});return null}
    const ctx=()=>{if(!context)throw Error('Profile not admitted');return context}
    const navigate=vi.fn(),unregister=registerCommandHandler('navigate',navigate)
    const pending:Array<(v:Awaited<ReturnType<typeof native.dvrGetRecordings>>)=>void>=[]
    const recordings=vi.spyOn(native,'dvrGetRecordings').mockImplementation(()=>new Promise(r=>pending.push(r)))
    const fetch=vi.fn()
    vi.stubGlobal('fetch',fetch)
    const complete=()=>pending.shift()!([])
    let releaseLease:(()=>void)|undefined
    try{
      await act(async()=>root.render(<ProfileProvider><Harness/></ProfileProvider>))
      expect(ctx().activeProfile.id).toBe('default')
      let peer=''
      await act(async()=>{peer=ctx().addProfile('Voice peer').id})
      await act(async()=>{voiceAndAgentManager.updateConfig({providerKind:'openai-compatible',providerEndpoint:'https://fixture.invalid/v1',spokenResponsesEnabled:true})})
      expect(voiceAndAgentManager.getSaveStatus()).toBe('saved')
      expect(await voiceAndAgentManager.processNaturalCommand('ambiguous utterance')).toMatchObject({success:false,message:expect.stringContaining('No command was sent.')})
      expect(fetch).not.toHaveBeenCalled()
      const first=voiceAndAgentManager.processNaturalCommand('recording status')
      expect(recordings).toHaveBeenCalledOnce()
      await act(async()=>{expect(ctx().switchProfileWithPin(peer).success).toBe(true)})
      expect(voiceAndAgentManager.getConfig()).toEqual(DEFAULT_AI_VOICE_CONFIG)
      await act(async()=>{voiceAndAgentManager.updateConfig({voiceLanguage:'fr-FR'})})
      const untouched=localStorage.getItem(aiVoiceConfigStorageKey(peer))
      expect(untouched).not.toBeNull()
      await act(async()=>{expect(ctx().switchProfileWithPin('default').success).toBe(true)})
      expect(voiceAndAgentManager.getConfig().providerKind).toBe('openai-compatible')
      complete()
      expect(await first).toMatchObject({success:false})
      expect(fetch).not.toHaveBeenCalled()
      expect(navigate).not.toHaveBeenCalled()
      const second=voiceAndAgentManager.processNaturalCommand('recording status')
      expect(recordings).toHaveBeenCalledTimes(2)
      expect(fetch).not.toHaveBeenCalled()
      const payload:KinoraBackupPayload={app:'Kinora',version:3,exportedAt:'2026-12-26T00:00:00Z',prefs:{},library:{},
        aiVoiceConfig:{microphoneEnabled:true,spokenResponsesEnabled:true,providerKind:'openai-compatible',voiceLanguage:'de-DE',providerEndpoint:'https://import.invalid/v1',providerModel:'imported'}}
      const bytes=await encryptBackupPayload(payload,'authored-passphrase')
      const decrypted=await decryptBackupPayload(bytes,'authored-passphrase')
      const lease=ctx().acquireProfileRestoreLease(ctx().getProfileOwnershipSnapshot())
      expect(lease).not.toBeNull();releaseLease=lease!.release
      expect(fetch).not.toHaveBeenCalled()
      type P=Record<string,unknown>;type L=Record<string,unknown>;type S={sources:unknown[]}
      const adapters:TransactionalRestoreAdapters<P,L,unknown,S,{storagePath:string},{id:string}>={
        profileId:'default',isCurrentOwner:lease!.isCurrent,isMutationLeaseCurrent:lease!.isCurrent,progressStorageKey:'progress',
        aiVoiceStorageKey:aiVoiceConfigStorageKey('default'),storage:localStorage,
        getPrefs:()=>({}),importPrefs:()=>true,getLibrary:()=>({}),importLibrary:()=>true,
        loadSources:async()=>null,saveSources:async()=>{},getLocalLibraries:async()=>[],
        saveLocalLibrary:async()=>{},deleteLocalLibrary:async()=>{},checkLocalPathsExist:async()=>[],
        dvrGetConfig:async()=>null,dvrSaveConfig:async()=>{},dvrGetRules:async()=>[],dvrSaveRule:async()=>{},dvrDeleteRule:async()=>{},
      }
      await executeTransactionalRestore(decrypted,{restorePrefs:true,restoreLibrary:false,restoreSources:false,restoreBouquets:false,
        restoreSmartCollections:false,restorePersonalMedia:false},adapters)
      await act(async()=>lease!.release());releaseLease=undefined
      complete()
      expect(await second).toMatchObject({success:false})
      expect(navigate).not.toHaveBeenCalled()
      expect(voiceAndAgentManager.getLastTranscript()).toBe('')
      expect(loadAiVoiceConfig('default')).toEqual({...DEFAULT_AI_VOICE_CONFIG,voiceLanguage:'de-DE',providerEndpoint:'https://import.invalid/v1',providerModel:'imported'})
      expect(voiceAndAgentManager.getConfig()).toEqual(loadAiVoiceConfig('default'))
      expect(localStorage.getItem(aiVoiceConfigStorageKey(peer))).toBe(untouched)
      expect(await voiceAndAgentManager.processNaturalCommand('open guide')).toMatchObject({success:true})
      expect(navigate).toHaveBeenCalledOnce()
    }finally{releaseLease?.();recordings.mockRestore();unregister();await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals()}
  })
  it.each(['no-op','post-write'] as const)('preserves foreign AI bytes after a held final folder receipt under the actual profile lease: %s',async mode=>{
    localStorage.clear()
    const host=document.createElement('div');document.body.append(host)
    const root=createRoot(host)
    let context:ReturnType<typeof useProfiles>|null=null
    function Harness(){const p=useProfiles();useEffect(()=>{context=p});return null}
    const ctx=()=>{if(!context)throw Error('Profile not admitted');return context}
    let releaseLease:(()=>void)|undefined
    let unblock:(()=>void)|undefined
    let result:Promise<unknown>|undefined
    try{
      await act(async()=>root.render(<ProfileProvider><Harness/></ProfileProvider>))
      let owner=''
      await act(async()=>{owner=ctx().addProfile('AI restore owner').id})
      await act(async()=>{expect(ctx().switchProfileWithPin(owner).success).toBe(true)})
      const key=aiVoiceConfigStorageKey(owner),peerKey=aiVoiceConfigStorageKey('default')
      const safe={microphoneEnabled:false,spokenResponsesEnabled:false,providerKind:'none',voiceLanguage:'de-DE',providerEndpoint:'https://import.invalid/v1',providerModel:'imported'}
      const expected=JSON.stringify(safe),before=mode==='no-op'?expected:JSON.stringify({...safe,voiceLanguage:'en-GB',providerModel:'prior'})
      const foreign=JSON.stringify({...safe,voiceLanguage:'fr-FR',providerModel:'foreign'})
      const peerRaw=JSON.stringify({...safe,providerModel:'peer'})
      localStorage.setItem(key,before);localStorage.setItem(peerKey,peerRaw)
      const lease=ctx().acquireProfileRestoreLease(ctx().getProfileOwnershipSnapshot())
      expect(lease).not.toBeNull();releaseLease=lease!.release
      let entered!:()=>void
      const atFinalRead=new Promise<void>(resolve=>{entered=resolve})
      const heldRead=new Promise<void>(resolve=>{unblock=resolve})
      let reads=0,folders:TransactionalRestoreLocalLib[]=[]
      const aiWrites:string[]=[]
      const shelfImport=vi.fn(()=>true),prefsWrite=vi.fn(()=>true)
      type P=Record<string,unknown>;type L=Record<string,unknown>;type S={sources:unknown[]}
      const adapters:TransactionalRestoreAdapters<P,L,unknown,S,{storagePath:string},{id:string}>={
        profileId:owner,isCurrentOwner:lease!.isCurrent,isMutationLeaseCurrent:lease!.isCurrent,progressStorageKey:'progress',aiVoiceStorageKey:key,
        storage:{getItem:k=>localStorage.getItem(k),setItem:(k,v)=>{if(k===key)aiWrites.push(v);localStorage.setItem(k,v)},removeItem:k=>localStorage.removeItem(k)},
        getPrefs:()=>({}),importPrefs:prefsWrite,getLibrary:()=>({}),importLibrary:()=>true,importPersonalMedia:shelfImport,
        loadSources:async()=>null,saveSources:async()=>{},requireLocalFolderWriteReceipt:true,
        getLocalLibraries:async()=>{if(++reads===3){entered();await heldRead}return structuredClone(folders)},
        saveLocalLibrary:async lib=>{folders=[...folders,lib];return lib},
        deleteLocalLibrary:async id=>{folders=folders.filter(lib=>lib.id!==id);return true},checkLocalPathsExist:async paths=>paths.map(()=>true),
        dvrGetConfig:async()=>null,dvrSaveConfig:async()=>{},dvrGetRules:async()=>[],dvrSaveRule:async()=>{},dvrDeleteRule:async()=>{},
      }
      const payload:KinoraBackupPayload={app:'Kinora',version:3,exportedAt:'2026-12-26T00:00:00Z',prefs:{},library:{},
        aiVoiceConfig:{...safe,microphoneEnabled:true,spokenResponsesEnabled:true,providerKind:'openai-compatible'},personalMedia:{resources:[]},
        localLibraries:[{id:'incoming',name:'Incoming',folders:['/fixture/incoming'],mediaType:'movies'}]}
      const selection={restorePrefs:true,restoreLibrary:false,restoreSources:true,restoreBouquets:false,restoreSmartCollections:false,restorePersonalMedia:true}
      // A real lease cannot authorize a different profile's key; nor can a
      // nonleased adapter claim a successful consent-off restore.
      await expect(executeTransactionalRestore(payload,selection,{...adapters,aiVoiceStorageKey:peerKey})).rejects.toThrow('Current profile AI preference storage could not be verified.')
      const {isMutationLeaseCurrent:absent,...unleased}=adapters
      expect(absent).toBe(lease!.isCurrent)
      await expect(executeTransactionalRestore(payload,selection,unleased)).rejects.toThrow('Current profile AI preference storage could not be verified.')
      expect(reads).toBe(0);expect(prefsWrite).not.toHaveBeenCalled();expect(localStorage.getItem(peerKey)).toBe(peerRaw)
      result=executeTransactionalRestore(payload,selection,adapters).then(()=>null,error=>error)
      await Promise.race([atFinalRead,result.then(error=>{throw Error('Restore settled before held final receipt: '+String(error))})])
      expect(lease!.isCurrent()).toBe(true)
      await act(async()=>{expect(ctx().switchProfileWithPin('default').success).toBe(false)})
      expect(localStorage.getItem(key)).toBe(expected)
      expect(aiWrites).toEqual(mode==='no-op'?[]:[expected])
      // A same-profile external write during a held actual restore lease must
      // be detected by data receipt, never erased by recovery.
      localStorage.setItem(key,foreign)
      unblock!();unblock=undefined
      await expect(result).resolves.toMatchObject({message:'Restored profile AI preferences changed before completion.',rollbackComplete:mode==='no-op'})
      expect(lease!.isCurrent()).toBe(true)
      expect(localStorage.getItem(key)).toBe(foreign);expect(localStorage.getItem(peerKey)).toBe(peerRaw)
      expect(aiWrites).toEqual(mode==='no-op'?[]:[expected])
      expect(folders).toEqual([]);expect(shelfImport).not.toHaveBeenCalled()
    }finally{
      unblock?.();if(result)await result;releaseLease?.()
      await act(async()=>root.unmount());host.remove()
    }
  })
})
