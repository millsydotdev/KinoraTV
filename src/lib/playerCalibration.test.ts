import {describe, expect, it} from 'vitest'
import {activeCalibrationKey, calibrationOwnerKey, calibrationStorageKey, parseCalibrationDocument, readCalibration, writeCalibration} from './playerCalibration'
import {createSource} from '../state/playlists'
import {combineChannels} from '../state/channel-matching'
import type {StreamVariant} from '../data/types'
const base = {audioDelayMs: 125, subDelaySecs: .25}
const keyA = calibrationOwnerKey(['real','channel:source-a~same','source-a','same','same'])
const keyB = calibrationOwnerKey(['real','channel:source-b~same','source-b','same','same'])
function fixture() {
  const values = new Map<string,string>()
  const storage = {getItem:(key:string) => values.get(key) ?? null,
    setItem:(key:string,value:string) => {values.set(key,value)},removeItem:(key:string) => {values.delete(key)}}
  return {values,storage}
}
describe('exact calibration receipt and stream owner',()=>{
  it('keeps equal raw IDs per exact ref, source, variant and household profile apart; never adopts old globals',()=>{
    const {storage, values}=fixture()
    values.set('kinora.stream_offsets.v1',' { "same": { "audioDelayMs": 500, "subDelaySecs": 2 } } ')
    expect(readCalibration(storage,'default')).toEqual({raw:null,document:{version:2,offsets:{}}})
    expect(writeCalibration(storage,'default',keyA,base,()=>true)).toBe(true)
    expect(writeCalibration(storage,'default',keyB,{audioDelayMs:1000,subDelaySecs:-10},()=>true)).toBe(true)
    expect(writeCalibration(storage,'peer',keyA,{audioDelayMs:25,subDelaySecs:0},()=>true)).toBe(true)
    expect(readCalibration(storage,'default')?.document.offsets).toEqual({[keyA]:base,[keyB]:{audioDelayMs:1000,subDelaySecs:-10}})
    expect(readCalibration(storage,'peer')?.document.offsets).toEqual({[keyA]:{audioDelayMs:25,subDelaySecs:0}})
    const peer = values.get(calibrationStorageKey('peer'))
    expect(writeCalibration(storage,'default',keyA,null,()=>true)).toBe(true)
    expect(readCalibration(storage,'default')?.document.offsets).toEqual({[keyB]:{audioDelayMs:1000,subDelaySecs:-10}})
    expect(values.get(calibrationStorageKey('peer'))).toBe(peer)
    expect(values.get('kinora.stream_offsets.v1')).toContain('"audioDelayMs": 500')
  })
  it('disambiguates real merged variants by exact provider identity; never persists access URL',()=>{
    const source=(sourceId:string,streamUrl:string):StreamVariant=>({id:sourceId+':same',sourceId,channelId:sourceId+'~same',providerChannelId:'same',sourceName:sourceId,streamUrl})
    const a=source('a','https://a.invalid/secret?key=secret'), b=source('b','https://b.invalid/secret?token=secret')
    const active={ref:'channel:a~same',isLive:true,streamUrl:a.streamUrl!,channel:{id:'a~same',sourceId:'a'},streamOptions:[a,b]}
    const ownerA=activeCalibrationKey({...active,selectedServerId:a.id})
    const ownerB=activeCalibrationKey({...active,streamUrl:b.streamUrl!,selectedServerId:b.id})
    expect(ownerA).toBe(calibrationOwnerKey(['real','channel:a~same','a',a.id,'same']))
    expect(ownerB).toBe(calibrationOwnerKey(['real','channel:a~same','b',b.id,'same']))
    expect(ownerA).not.toBe(ownerB)
    expect(ownerB).not.toContain('secret')
    expect(activeCalibrationKey({...active,streamOptions:[a,{...b,id:a.id}],selectedServerId:a.id})).toBeNull()
    expect(activeCalibrationKey({...active,streamOptions:[a,{...b,streamUrl:a.streamUrl}],selectedServerId:undefined})).toBeNull()
    expect(activeCalibrationKey(active)).toBe(ownerA)
    expect(activeCalibrationKey({...active,ref:undefined})).toBeNull()
  })
  it('derives the identical exact merged source and provider key for Guide dock and full Player selections',()=>{
    const mk=(id:string,url:string)=>createSource(id,{name:id,origin:'url',url:'https://fixture.invalid/'+id+'.m3u',label:id},{
      channels:[{key:'same',tvgId:'owned-alpha',name:'Owned Alpha',group:'Fixture',logo:null,language:null,country:null,chno:1,streamUrl:url,streamDisplay:'Fixture'}],
      skipped:0,duplicates:0,warnings:[],host:null},1)
    const a=mk('pl-cal-a','https://fixture.invalid/a.webm'), b=mk('pl-cal-m','https://fixture.invalid/m.webm')
    const c=combineChannels([...a.channels,...b.channels],[a,b],new Map())[0]!
    expect(c.streamOptions).toHaveLength(2)
    const options=c.streamOptions!,chosen=options[0]!
    const guide={ref:'channel:'+c.id,streamUrl:chosen.streamUrl!,isLive:true,sourceId:c.sourceId??undefined,channel:c,streamOptions:options,selectedServerId:chosen.id}
    const player={ref:'channel:'+c.id,streamUrl:chosen.streamUrl!,isLive:true,sourceId:c.sourceId??undefined,channel:c,streamOptions:options,selectedServerId:chosen.id}
    const exact=calibrationOwnerKey(['real','channel:pl-cal-a~same','pl-cal-a','pl-cal-a:pl-cal-a~same','same'])
    expect(activeCalibrationKey(guide)).toBe(exact)
    expect(activeCalibrationKey(player)).toBe(exact)
    expect(activeCalibrationKey({...guide,selectedServerId:undefined})).toBe(exact)
  })
  it('rejects malformed existing documents, unsafe keys and invalid bounds without repair',()=>{
    const {storage,values}=fixture()
    const scoped=calibrationStorageKey('default')
    for(const bytes of ['{','null','[]','{"version":1,"offsets":{}}','{"version":2,"offsets":{"same":{"audioDelayMs":40,"subDelaySecs":0}}}',JSON.stringify({version:2,offsets:{[keyA]:{audioDelayMs:1001,subDelaySecs:0}}})]){
      values.set(scoped,bytes)
      expect(readCalibration(storage,'default')).toBeNull()
      expect(writeCalibration(storage,'default',keyB,base,()=>true)).toBe(false)
      expect(values.get(scoped)).toBe(bytes)
    }
    expect(parseCalibrationDocument({version:2,offsets:{[calibrationOwnerKey(['real','movie:https://token.invalid/','a','b','c'])]:base}})).toBeNull()
  })
  it('no-op write, throw after writing and retired owner never confirm or erase exact current bytes',()=>{
    const {storage,values}=fixture()
    expect(writeCalibration(storage,'default',keyA,base,()=>true)).toBe(true)
    const scoped=calibrationStorageKey('default'), prior=values.get(scoped)!
    const write=storage.setItem
    storage.setItem=()=>{}
    expect(writeCalibration(storage,'default',keyA,null,()=>true)).toBe(false)
    expect(values.get(scoped)).toBe(prior)
    storage.setItem=(key,bytes)=>{write(key,bytes);if(bytes!==prior)throw Error('failure after mutation')}
    expect(writeCalibration(storage,'default',keyA,null,()=>true)).toBe(false)
    expect(values.get(scoped)).toBe(prior)
    storage.setItem=write
    expect(writeCalibration(storage,'default',keyA,null,()=>false)).toBe(false)
    expect(values.get(scoped)).toBe(prior)
    expect(writeCalibration(storage,'default',keyA,null,()=>true)).toBe(true)
    expect(readCalibration(storage,'default')?.document.offsets).toEqual({})
  })
})
