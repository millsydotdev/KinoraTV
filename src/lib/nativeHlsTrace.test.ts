// @vitest-environment happy-dom
import { describe,expect,it,vi } from 'vitest'
import { createNativeHlsTrace,projectNativeHlsTrace,traceNativeAppSeek,type NativeHlsTraceRecord } from './nativeHlsTrace'

function videoFixture() {
  const video=document.createElement('video')
  Object.defineProperties(video,{
    currentTime:{configurable:true,value:0.18},readyState:{value:1},networkState:{value:1},paused:{value:false},seeking:{value:true},
    buffered:{value:{length:12,start:(i:number)=>i,end:(i:number)=>i+.5}},
    seekable:{value:{length:3,start:(i:number)=>i===1?NaN:i,end:(i:number)=>i+1}},
  })
  return video
}

describe('opt-in native HLS smoke trace',()=>{
  it('projects only declared safe event, fixed error categories and bounded fragment/media values',()=>{
    const secret='https://fixture.invalid/?token=SECRET'
    const media=videoFixture()
    const fragment=projectNativeHlsTrace('FRAG_LOADED',{
      url:secret,headers:{authorization:secret},message:secret,frag:{level:2,sn:3,cc:0,start:0.18,duration:2,url:secret},stats:{loaded:4096,raw:secret},
    },media)
    expect(fragment).toMatchObject({event:'FRAG_LOADED',time:.18,ready:1,network:1,paused:false,seeking:true,fragment:{level:2,sn:3,cc:0,start:.18,duration:2,bytes:4096}})
    expect(fragment?.buffered).toHaveLength(8)
    expect(fragment?.seekable).toEqual([[0,1],[2,3]])
    expect(JSON.stringify(fragment)).not.toMatch(/SECRET|fixture.invalid|authorization|url|message/)
    expect(projectNativeHlsTrace('ERROR',{type:secret,details:secret,fatal:true},media)?.error).toEqual({fatal:true,category:'other'})
    expect(projectNativeHlsTrace('ERROR',{type:'mediaError',reason:secret,fatal:false},media)?.error).toEqual({fatal:false,category:'media'})
    expect(projectNativeHlsTrace('ERROR',{type:'mediaError',details:'bufferSeekOverHole',reason:secret,fatal:false},media)?.error).toEqual({fatal:false,category:'media',detail:'buffer-seek-over-hole'})
    expect(projectNativeHlsTrace('ERROR',{type:'mediaError',details:secret,fatal:false},media)?.error).toEqual({fatal:false,category:'media'})
    expect(projectNativeHlsTrace('STARTUP_SEEK_RECOVERY',{url:secret,restartPosition:.33},media)).toMatchObject({event:'STARTUP_SEEK_RECOVERY',time:.18,ready:1,seeking:true,restartPosition:.33})
    expect(projectNativeHlsTrace('STARTUP_SEEK_RECOVERY',{restartPosition:secret},media)?.restartPosition).toBeUndefined()
    expect(JSON.stringify(projectNativeHlsTrace('STARTUP_SEEK_RECOVERY',{url:secret},media))).not.toContain('SECRET')
    expect(projectNativeHlsTrace(secret,{},media)).toBeNull()
    expect(projectNativeHlsTrace('FRAG_LOADING',{frag:{level:Infinity,sn:'initSegment',cc:-1,start:NaN,duration:-1},stats:{loaded:1e50}},media)?.fragment).toEqual({level:undefined,sn:undefined,cc:undefined,start:undefined,duration:undefined,bytes:undefined})
  })

  it('has no diagnostic at all without explicit native opt-in and the exact temporary probe',()=>{
    const video=videoFixture(),begin=vi.fn(()=>1),on=vi.fn()
    const scope={__NativePlaybackSwitch:{beginHlsTrace:begin,onHlsTrace:on}}
    expect(createNativeHlsTrace(false,scope,video,()=>true)).toBeUndefined()
    expect(createNativeHlsTrace(true,{},video,()=>true)).toBeUndefined()
    expect(createNativeHlsTrace(true,scope,video,()=>false)).toBeUndefined()
    expect(begin).not.toHaveBeenCalled()
    let padding=.001
    const trace=createNativeHlsTrace(true,scope,video,()=>true,()=>padding)!
    trace('MEDIA_ATTACHED')
    expect(on).toHaveBeenCalledExactlyOnceWith(video,1,expect.objectContaining({event:'MEDIA_ATTACHED',gapPadding:.001}))
    padding=.1;trace('FRAG_BUFFERED')
    expect(on).toHaveBeenLastCalledWith(video,1,expect.objectContaining({event:'FRAG_BUFFERED',gapPadding:.1}))
    scope.__NativePlaybackSwitch={beginHlsTrace:begin,onHlsTrace:on}
    trace('MANIFEST_PARSED')
    expect(on).toHaveBeenCalledTimes(2)
  })

  it('rejects retired owners even during decoder measurement and bounds all active records',()=>{
    const video=videoFixture(),records:NativeHlsTraceRecord[]=[]
    let live=true,retire=false
    Object.defineProperty(video,'currentTime',{configurable:true,get:()=>{if(retire)live=false;return 0.18}})
    const scope={__NativePlaybackSwitch:{beginHlsTrace:()=>1,onHlsTrace:(_video:HTMLVideoElement,_id:number,record:NativeHlsTraceRecord)=>records.push(record)}}
    const trace=createNativeHlsTrace(true,scope,video,()=>live)!
    trace('MEDIA_ATTACHED')
    retire=true; trace('FRAG_LOADING')
    expect(records).toHaveLength(1)
    live=true;retire=false
    for(let i=0;i<200;i++) trace('FRAG_BUFFERED')
    expect(records).toHaveLength(160)
    live=false;trace('ERROR',{fatal:true})
    expect(records).toHaveLength(160)
  })

  it('records only explicit bounded app-issued seeks during native operator opt-in',()=>{
    const video=videoFixture(),seek=vi.fn(),scope={__NativePlaybackSwitch:{onAppSeek:seek}}
    traceNativeAppSeek(false,scope,video,'resume',10)
    traceNativeAppSeek(true,{},video,'resume',10)
    traceNativeAppSeek(true,scope,video,'resume',NaN)
    expect(seek).not.toHaveBeenCalled()
    traceNativeAppSeek(true,scope,video,'resume',10)
    expect(seek).toHaveBeenCalledExactlyOnceWith(video,{reason:'resume',target:10})
  })

  it('never lets a broken diagnostic sink interrupt playback',()=>{
    const video=videoFixture(),scope={__NativePlaybackSwitch:{beginHlsTrace:()=>1,onHlsTrace:()=>{throw new Error('fixture')}}}
    const trace=createNativeHlsTrace(true,scope,video,()=>true)!
    expect(()=>trace('FRAG_LOADED')).not.toThrow()
  })
})
