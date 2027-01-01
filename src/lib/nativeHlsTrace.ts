// Private, opt-in native smoke diagnostics. No output without the existing
// temporary operator probe. Always project fixed enums and bounded numbers.
export const NATIVE_HLS_TRACE_EVENTS = [
  'MEDIA_ATTACHED','MANIFEST_PARSED','LEVEL_LOADED','FRAG_LOADING','FRAG_LOADED',
  'FRAG_PARSED','FRAG_BUFFERED','BUFFER_APPENDED','BUFFER_FLUSHED','ERROR',
] as const
type TraceEvent = typeof NATIVE_HLS_TRACE_EVENTS[number] | 'STARTUP_SEEK_RECOVERY'
type TraceRange = [number,number]
type TraceMedia=Pick<HTMLMediaElement,'currentTime'|'readyState'|'networkState'|'paused'|'seeking'|'buffered'|'seekable'>
export interface NativeHlsTraceRecord {
  event:TraceEvent
  time?:number
  ready?:number
  network?:number
  paused:boolean
  seeking:boolean
  buffered:TraceRange[]
  seekable:TraceRange[]
  fragment?:{level?:number;sn?:number;cc?:number;start?:number;duration?:number;bytes?:number}
  error?:{fatal:boolean;category:'network'|'media'|'other';detail?:'buffer-seek-over-hole'}
  gapPadding?:number
  restartPosition?:number
}
const SEEK_REASONS=['ab-loop','edl-skip','resume','user-seek','timeshift','live-edge'] as const
type SeekReason=typeof SEEK_REASONS[number]
type NativeHlsTraceProbe = {
  beginHlsTrace:(video:HTMLVideoElement)=>number|null
  onHlsTrace:(video:HTMLVideoElement,attempt:number,record:NativeHlsTraceRecord)=>void
  onAppSeek?:(video:HTMLVideoElement,record:{reason:SeekReason;target:number})=>void
}
type TraceScope = {__NativePlaybackSwitch?:Partial<NativeHlsTraceProbe>}
const MAX_TIME=60*60*24*365
const bounded=(value:unknown,min:number,max:number,integer=false):number|undefined=>
  typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max&&(!integer||Number.isSafeInteger(value))?value:undefined
const object=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'?value as Record<string,unknown>:{}

function traceRanges(ranges:TimeRanges):TraceRange[] {
  const result:TraceRange[]=[]
  const length=bounded(ranges.length,0,1000000,true)??0
  for(let i=0;i<Math.min(8,length);i++){
    try{
      const start=bounded(ranges.start(i),0,MAX_TIME),end=bounded(ranges.end(i),0,MAX_TIME)
      if(start!==undefined&&end!==undefined&&end>=start)result.push([start,end])
    }catch{/* raced native ranges are not evidence */}
  }
  return result
}

export function projectNativeHlsTrace(event:unknown,data:unknown,media:TraceMedia):NativeHlsTraceRecord|null {
  if(typeof event!=='string'||(!(NATIVE_HLS_TRACE_EVENTS as readonly string[]).includes(event)&&event!=='STARTUP_SEEK_RECOVERY'))return null
  const raw=object(data),frag=object(raw.frag),stats=object(raw.stats??frag.stats)
  const record:NativeHlsTraceRecord={
    event:event as TraceEvent,time:bounded(media.currentTime,0,MAX_TIME),
    ready:bounded(media.readyState,0,4,true),network:bounded(media.networkState,0,3,true),
    paused:media.paused===true,seeking:media.seeking===true,
    buffered:traceRanges(media.buffered),seekable:traceRanges(media.seekable),
  }
  if(event.startsWith('FRAG_')||event==='BUFFER_APPENDED'){
    record.fragment={
      level:bounded(frag.level,0,1000000,true),sn:bounded(frag.sn,0,Number.MAX_SAFE_INTEGER,true),
      cc:bounded(frag.cc,0,1000000,true),start:bounded(frag.start,-MAX_TIME,MAX_TIME),
      duration:bounded(frag.duration,0,MAX_TIME),bytes:bounded(stats.loaded,0,Number.MAX_SAFE_INTEGER,true),
    }
  }
  if(event==='STARTUP_SEEK_RECOVERY')record.restartPosition=bounded(raw.restartPosition,0,MAX_TIME)
  if(event==='ERROR'){
    record.error={fatal:raw.fatal===true,category:raw.type==='networkError'?'network':raw.type==='mediaError'?'media':'other'}
    if(raw.type==='mediaError'&&raw.details==='bufferSeekOverHole')record.error.detail='buffer-seek-over-hole'
  }
  return record
}

/** Only a current native HLS engine can report to this exact temporary probe. */
export function createNativeHlsTrace(
  enabled:boolean,scope:TraceScope,media:HTMLVideoElement,isCurrent:()=>boolean,
  gapPadding?:()=>number,
):((event:TraceEvent,data?:unknown)=>void)|undefined {
  if(!enabled)return undefined
  try{
    const probe=scope.__NativePlaybackSwitch
    if(!probe||typeof probe.beginHlsTrace!=='function'||typeof probe.onHlsTrace!=='function'||!isCurrent())return undefined
    const attempt=probe.beginHlsTrace(media)
    if(typeof attempt!=='number'||!Number.isSafeInteger(attempt)||attempt<1||attempt>160)return undefined
    let count=0
    return (event,data)=>{
      try{
        if(count>=160||scope.__NativePlaybackSwitch!==probe||!isCurrent())return
        const record=projectNativeHlsTrace(event,data,media)
        if(record&&gapPadding){const value=bounded(gapPadding(),0,1);if(value!==undefined)record.gapPadding=value}
        if(!record||scope.__NativePlaybackSwitch!==probe||!isCurrent())return
        count++
        probe.onHlsTrace?.(media,attempt,record)
      }catch{/* diagnostic cannot change actual playback */}
    }
  }catch{return undefined}
}

/** Witness only a real app-issued seek request, not browser/HLS internal seeks. */
export function traceNativeAppSeek(enabled:boolean,scope:TraceScope,video:HTMLVideoElement,reason:SeekReason,target:number):void{
  if(!enabled)return
  try{
    const probe=scope.__NativePlaybackSwitch
    if(!probe||typeof probe.onAppSeek!=='function'||!SEEK_REASONS.includes(reason))return
    const value=bounded(target,0,MAX_TIME)
    if(value!==undefined)probe.onAppSeek(video,{reason,target:value})
  }catch{/* diagnostic never changes a seek */}
}
