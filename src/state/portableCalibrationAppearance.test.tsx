// @vitest-environment happy-dom
import {act,useEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import {ProfileProvider,useProfiles} from './profiles'
import {seedProfileRegistryFixture} from './profileRegistry.fixture'
import {StoreProvider,useStore} from './store'
import {subtitleAppearanceKey,subtitleAppearanceStorageEvent} from '../lib/subtitleAppearance'
import {calibrationOwnerKey,calibrationStorageKey,CALIBRATION_RESTORED_EVENT} from '../lib/playerCalibration'
import {useSubtitleAppearance} from './useSubtitleAppearance'

;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true
const own='default',peer='portable-peer'
const sk=subtitleAppearanceKey(own),sp=subtitleAppearanceKey(peer),ck=calibrationStorageKey(own),cp=calibrationStorageKey(peer)
const key=calibrationOwnerKey(['real','movie:authored-owner',null,null,null])
const oldSub=' { "version":2,"color":"#ffffff","backgroundOpacity":0.75 } '
const peerSub=' { "version":2,"color":"#67e8f9","backgroundOpacity":0.25 } '
const oldCal=' '+JSON.stringify({version:2,offsets:{[key]:{audioDelayMs:50,subDelaySecs:0}}})+' '
const peerCal=JSON.stringify({version:2,offsets:{[key]:{audioDelayMs:25,subDelaySecs:1}}})
const newSub={version:2,color:'#FDE047',backgroundOpacity:.5}
const newCal={version:2,offsets:{[key]:{audioDelayMs:175,subDelaySecs:.25}}}
let root:ReturnType<typeof createRoot>,host:HTMLDivElement,store:ReturnType<typeof useStore>
let appearance:ReturnType<typeof useSubtitleAppearance>
let profileControls:ReturnType<typeof useProfiles>
let subEvents:string[],calEvents:string[]
const subListener=(event:Event)=>subEvents.push((event as CustomEvent).detail.profileId)
const calListener=(event:Event)=>calEvents.push((event as CustomEvent).detail.profileId)
function Inspect(){const s=useStore(),a=useSubtitleAppearance(s.activeProfile.id),p=useProfiles();useEffect(()=>{store=s;appearance=a;profileControls=p});return null}
async function mount(){
  await act(async()=>root.render(<ProfileProvider><StoreProvider initialPlaylists={[]}><Inspect/></StoreProvider></ProfileProvider>))
  for(let i=0;i<3;i++)await act(async()=>{await Promise.resolve()})
}
const restore=async(sections:Parameters<typeof store.importPortableSettings>[0])=>{
  let result:ReturnType<typeof store.importPortableSettings>|undefined
  await act(async()=>{result=store.importPortableSettings(sections)})
  return result
}
beforeEach(()=>{
  localStorage.clear();seedProfileRegistryFixture(peer)
  localStorage.setItem(sk,oldSub);localStorage.setItem(sp,peerSub);localStorage.setItem(ck,oldCal);localStorage.setItem(cp,peerCal)
  localStorage.setItem('kinora.sub_color.v1','#f000aa');localStorage.setItem('kinora.sub_bg_opacity.v1','.2')
  localStorage.setItem('kinora.stream_offsets.v1',' {"legacy":{"audioDelayMs":40,"subDelaySecs":0}} ')
  subEvents=[];calEvents=[];window.addEventListener(subtitleAppearanceStorageEvent,subListener);window.addEventListener(CALIBRATION_RESTORED_EVENT,calListener)
  host=document.createElement('div');document.body.append(host);root=createRoot(host)
})
afterEach(async()=>{
  vi.restoreAllMocks();await act(async()=>root.unmount());host.remove()
  window.removeEventListener(subtitleAppearanceStorageEvent,subListener);window.removeEventListener(CALIBRATION_RESTORED_EVENT,calListener);localStorage.clear()
})
const unchanged=()=>{
  expect(localStorage.getItem(sk)).toBe(oldSub);expect(localStorage.getItem(ck)).toBe(oldCal)
  expect(localStorage.getItem(sp)).toBe(peerSub);expect(localStorage.getItem(cp)).toBe(peerCal)
  expect(localStorage.getItem('kinora.sub_color.v1')).toBe('#f000aa')
  expect(localStorage.getItem('kinora.sub_bg_opacity.v1')).toBe('.2')
  expect(localStorage.getItem('kinora.stream_offsets.v1')).toContain('"legacy"')
}
describe('portable calibration and subtitle appearance owned receipts',()=>{
  it.each(['canonical','legacy','alias'] as const)('does not publish a portable preference when %s bytes change after the helper confirmed its write',async(side)=>{
    const canonical='kinora.userPreferences.v1.default'
    const alias='kinora.userPreferences.v1'
    const legacy='kinora.home_sections.v1.default'
    const prior=JSON.stringify({version:1,ratings:{prior:'like'}})
    const attempted={version:1,ratings:{imported:'like'}}
    const attemptedRaw=JSON.stringify(attempted)
    const foreign=side==='legacy'?JSON.stringify([{id:'recently-added',title:'Changed rail',order:2,visible:false}]):JSON.stringify({version:1,ratings:{foreign:'dislike'}})
    if(side==='alias')localStorage.setItem(alias,prior)
    else localStorage.setItem(canonical,prior)
    if(side==='legacy')localStorage.setItem(legacy,JSON.stringify([{id:'trending-popular',title:'Prior rail',order:1,visible:true}]))
    await mount()
    expect(store.userPreferences.writerStatus).toBe('ready')
    expect(store.userPreferences.preferences.ratings.prior).toBe('like')
    const nativeGet=localStorage.getItem.bind(localStorage),nativeSet=localStorage.setItem.bind(localStorage)
    let readsAfterWrite=0, writes=0, armed=false, replaced=false
    const changedKey=side==='canonical'?canonical:side==='legacy'?legacy:alias
    const setSpy=vi.spyOn(localStorage,'setItem').mockImplementation((k,v)=>{
      nativeSet(k,v)
      if(k===canonical){writes++;if(v===attemptedRaw)armed=true}
    })
    const getSpy=vi.spyOn(localStorage,'getItem').mockImplementation(k=>{
      const value=nativeGet(k)
      if(k===canonical&&armed&&value===attemptedRaw&&++readsAfterWrite===2){
        // First readback belongs to the write, second to the generic helper's
        // final verification. Return its exact observed value, then replace
        // durable bytes before the later store publication step.
        nativeSet(changedKey,foreign);replaced=true
      }
      return value
    })
    try{
      expect(await restore({userPreferences:attempted})).toBe('rollback-incomplete')
      expect(replaced).toBe(true)
      expect(writes).toBe(1)
      expect(nativeGet(changedKey)).toBe(foreign)
      expect(store.userPreferences.saveState).toBe('unconfirmed')
      expect(store.userPreferences.preferences.ratings.prior).toBe('like')
      expect(store.userPreferences.preferences.ratings.imported).toBeUndefined()
      expect(store.userPreferences.setRating('blocked',5)).toBe(false)
    }finally{getSpy.mockRestore();setSpy.mockRestore()}
    await act(async()=>root.unmount());root=createRoot(host);await mount()
    expect(localStorage.getItem(changedKey)).toBe(foreign)
    expect(store.userPreferences.preferences.ratings.imported).toBe(side==='canonical'?undefined:'like')
    if(side==='canonical')expect(store.userPreferences.preferences.ratings.foreign).toBe('dislike')
  })
  it('rejects stale live registry callbacks synchronously across A→B→A before React commits, even when no canonical record exists',async()=>{
    const ownKey='kinora.userPreferences.v1.default',peerKey='kinora.userPreferences.v1.'+peer
    await mount()
    expect(store.userPreferences.writerStatus).toBe('ready')
    expect(localStorage.getItem(ownKey)).toBeNull()
    const old=store.userPreferences,controls=profileControls
    await act(async()=>{
      expect(controls.switchProfileWithPin(peer).success).toBe(true)
      expect(old.setRating('stale-intermediate',5)).toBe(false)
      expect(controls.switchProfileWithPin(own).success).toBe(true)
      expect(old.setRating('stale-aba',5)).toBe(false)
      expect(old.setItemHiddenChecked('stale-hidden',true)).toBe(false)
    })
    expect(localStorage.getItem(ownKey)).toBeNull()
    expect(localStorage.getItem(peerKey)).toBeNull()
    await act(async()=>{expect(store.userPreferences.setRating('current',4)).toBe(true)})
    expect(JSON.parse(localStorage.getItem(ownKey)!).ratings.current).toBe(4)
  })
  it('cannot recreate the deleted profile preference record from an escaped callback before or after the deletion commits',async()=>{
    const ownKey='kinora.userPreferences.v1.default'
    await mount()
    expect(localStorage.getItem(ownKey)).toBeNull()
    const old=store.userPreferences
    await act(async()=>{
      const deletion=profileControls.deleteProfile(own)
      expect(old.setRating('during-delete',5)).toBe(false)
      expect(await deletion).toBe(true)
      expect(old.setRating('after-delete',5)).toBe(false)
    })
    expect(store.activeProfile.id).toBe(peer)
    expect(localStorage.getItem(ownKey)).toBeNull()
    expect(old.setItemHiddenChecked('orphan',true)).toBe(false)
    expect(localStorage.getItem(ownKey)).toBeNull()
  })
  it('valid exact v2 restores both once, refreshes mounted consumer, no peer/global writes; missing sections preserve current receipts',async()=>{
    await mount()
    expect(appearance.appearance).toEqual({color:'#ffffff',backgroundOpacity:.75})
    expect(await restore({prefs:{audioLanguage:'French'}})).toBe('saved');unchanged()
    expect(subEvents).toEqual([]);expect(calEvents).toEqual([])
    expect(await restore({streamOffsets:{}})).toBe('rolled-back');unchanged()
    expect(await restore({subtitleAppearance:newSub,streamOffsets:newCal})).toBe('saved')
    expect(JSON.parse(localStorage.getItem(sk)!)).toEqual({...newSub,color:'#fde047'})
    expect(JSON.parse(localStorage.getItem(ck)!)).toEqual(newCal)
    expect(appearance.appearance).toEqual({color:'#fde047',backgroundOpacity:.5})
    expect(subEvents).toEqual([own]);expect(calEvents).toEqual([own])
    expect(localStorage.getItem(sp)).toBe(peerSub);expect(localStorage.getItem(cp)).toBe(peerCal)
    expect(localStorage.getItem('kinora.sub_color.v1')).toBe('#f000aa')
    expect(localStorage.getItem('kinora.sub_bg_opacity.v1')).toBe('.2')
  })
  it('rejects explicitly present malformed, legacy or extra-field sections before any selected write',async()=>{
    await mount()
    const prefs=localStorage.getItem('kinora.prefs.v2')
    for(const value of [null,[],1,'wrong',{}, {version:2,color:'#abc',backgroundOpacity:0,owner:'portable-peer'}, {version:2,color:'bad',backgroundOpacity:.5}]){
      expect(await restore({prefs:{audioLanguage:'Spanish'},subtitleAppearance:value,streamOffsets:newCal})).toBe('rolled-back')
      unchanged();expect(localStorage.getItem('kinora.prefs.v2')).toBe(prefs)
    }
    for(const value of [null,[],true,'wrong',{unowned:{audioDelayMs:5,subDelaySecs:0}}]){
      expect(await restore({prefs:{audioLanguage:'Spanish'},subtitleAppearance:newSub,streamOffsets:value})).toBe('rolled-back')
      unchanged();expect(localStorage.getItem('kinora.prefs.v2')).toBe(prefs)
    }
    expect(subEvents).toEqual([]);expect(calEvents).toEqual([])
  })
  it('fails closed on malformed existing ownership, then exact no-op/throw on second section rolls back first and preferences',async()=>{
    await mount()
    const prefs=localStorage.getItem('kinora.prefs.v2')
    localStorage.setItem(sk,'{malformed raw')
    expect(await restore({prefs:{audioLanguage:'Spanish'},subtitleAppearance:newSub,streamOffsets:newCal})).toBe('rolled-back')
    expect(localStorage.getItem(sk)).toBe('{malformed raw');expect(localStorage.getItem(ck)).toBe(oldCal)
    expect(localStorage.getItem('kinora.prefs.v2')).toBe(prefs)
    localStorage.setItem(sk,oldSub)
    const set=localStorage.setItem.bind(localStorage)
    let fault:'noop'|'throw-after'|'none'='noop'
    vi.spyOn(localStorage,'setItem').mockImplementation((target,value)=>{
      if(target===sk&&value!==oldSub&&fault==='noop')return
      set(target,value)
      if(target===sk&&value!==oldSub&&fault==='throw-after')throw Error('Authored refusal after write')
    })
    for(const mode of ['noop','throw-after'] as const){
      fault=mode
      expect(await restore({prefs:{audioLanguage:'Spanish'},subtitleAppearance:newSub,streamOffsets:newCal})).toBe('rolled-back')
      unchanged();expect(localStorage.getItem('kinora.prefs.v2')).toBe(prefs)
      expect(appearance.appearance).toEqual({color:'#ffffff',backgroundOpacity:.75})
      expect(subEvents).toEqual([]);expect(calEvents).toEqual([])
    }
    fault='none'
    expect(await restore({prefs:{audioLanguage:'Spanish'},subtitleAppearance:newSub,streamOffsets:newCal})).toBe('saved')
    expect(appearance.appearance).toEqual({color:'#fde047',backgroundOpacity:.5})
    expect(subEvents).toEqual([own]);expect(calEvents).toEqual([own])
  })
})
