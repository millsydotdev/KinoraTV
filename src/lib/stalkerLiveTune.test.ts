import {describe,expect,it} from 'vitest'
import {assessStalkerLiveTune,currentStalkerLiveStream} from './stalkerLiveTune'
import {restoreSource} from '../state/playlists'
import {ownedStalkerStreamUrl,type SavedSource} from './native'
import type {StreamVariant} from '../data/types'
const base=(owner:string):SavedSource=>({id:owner,name:owner,origin:'url',url:'https://portal.example/c',label:'Stalker Portal',addedAt:1,lastSuccess:1,skipped:0,duplicates:0,channels:[{key:'stalker-live:x%2Fy',tvgId:`stalker:${owner}/x%2Fy`,name:'Same programme',group:'Fixture',chno:1,broadcastRole:'channel'}]})
const variant=(source:ReturnType<typeof restoreSource>):StreamVariant=>({id:source.channels[0]!.id,channelId:source.channels[0]!.id,sourceId:source.id,sourceName:source.name,streamUrl:source.channels[0]!.streamUrl})
const owner='pl-stalker-cold-a'
const ready=(id:string)=>{const source=restoreSource(base(id));source.status='parsed';source.stalkerPublication=4;source.channels[0]!.streamUrl=ownedStalkerStreamUrl({ownerId:id,role:'live',itemId:'x/y',publication:4});return source}
describe('exact Stalker live tune admission',()=>{
  it('retires an opened live address when the native publication is replaced',()=>{
    const source=ready(owner)
    const url=source.channels[0]!.streamUrl!
    expect(currentStalkerLiveStream(url,id=>id===owner?4:null)).toBe(true)
    expect(currentStalkerLiveStream(url,id=>id===owner?5:null)).toBe(false)
    expect(currentStalkerLiveStream(url,()=>null)).toBe(false)
  })
  it('waits for the same cold metadata and publication, then admits exact raw ID once available',()=>{
    const cold=restoreSource(base(owner)); const warm=ready(owner)
    const waiting=assessStalkerLiveTune(cold.channels[0]!,variant(cold),[cold],()=>null)
    expect(waiting.state).toBe('waiting')
    expect(assessStalkerLiveTune(warm.channels[0]!,variant(warm),[warm],()=>null)).toEqual({...waiting,publication:4})
    expect(assessStalkerLiveTune(warm.channels[0]!,variant(warm),[warm],()=>4)).toEqual({...waiting,state:'ready',publication:4})
    expect(assessStalkerLiveTune(warm.channels[0]!,variant(warm),[warm],()=>5)).toEqual({state:'refused'})
  })
  it('rejects wrong portal account and role despite matching raw item IDs, source removal or cold refusal',()=>{
    const a=ready(owner),b=ready('pl-stalker-cold-b')
    expect(assessStalkerLiveTune(a.channels[0]!,{...variant(a),streamUrl:variant(b).streamUrl},[a,b],()=>4)).toEqual({state:'refused'})
    expect(assessStalkerLiveTune(a.channels[0]!,{...variant(a),streamUrl:ownedStalkerStreamUrl({ownerId:owner,role:'vod',itemId:'x/y',publication:4})},[a,b],()=>4)).toEqual({state:'refused'})
    expect(assessStalkerLiveTune(a.channels[0]!,variant(a),[b],()=>4)).toEqual({state:'refused'})
    const failed=restoreSource(base(owner));failed.status='failed'
    expect(assessStalkerLiveTune(failed.channels[0]!,variant(failed),[failed],()=>null)).toEqual({state:'refused'})
  })
})
