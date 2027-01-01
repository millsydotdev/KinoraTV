// Private native-smoke observation only. No source URL, path, text or payload
// supplied by the host is serialized. Does not admit playback success.
export function initialPlaybackProbe() {
  if (window.__NativePlaybackSwitch) return false
  const controller=new AbortController(), sources=new Map(), videos=new WeakMap(), attempts=new Map()
  const events=[], hls=[], appSeeks=[]
  const observed={dock:{counts:{},advance:null},watch:{counts:{},advance:null},transition:{counts:{}},unowned:{counts:{}}}
  let expectedWatch=null, handoff=null, handoffStatus='not-requested', nextVideo=0, nextAttempt=0, mediaDropped=0, hlsDropped=0, seekDropped=0
  const MAX_TIME=31536000
  const number=(v,min=0,max=MAX_TIME,integer=false)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max&&(!integer||Number.isSafeInteger(v))?v:null
  const bool=v=>v===true
  const sourceId=v=>{
    const key=v?.currentSrc
    if(typeof key!=='string'||!key)return null
    if(!sources.has(key)){if(sources.size>=160)return null;sources.set(key,sources.size+1)}
    return sources.get(key)
  }
  const isVideo=v=>v instanceof HTMLVideoElement&&v.isConnected&&v.matches('video.player-video,.pip-dock-container video')
  const currentVideo=()=>{
    const rows=[...document.querySelectorAll('video.player-video,.pip-dock-container video')].filter(isVideo)
    return rows.length===1&&rows[0].getAttribute('aria-label')==='Fixture HLS video'?rows[0]:null
  }
  const ownerStage=v=>{
    if(expectedWatch!==null&&location.pathname!==expectedWatch)return 'transition'
    if(currentVideo()!==v)return 'unowned'
    if(expectedWatch===null&&location.pathname==='/live'&&v.matches('.pip-dock-container.is-docked video'))return 'dock'
    if(expectedWatch!==null&&location.pathname===expectedWatch&&v.matches('video.player-video'))return 'watch'
    return 'unowned'
  }
  const videoId=v=>{
    if(!isVideo(v))return null
    if(!videos.has(v)){if(nextVideo>=160)return null;videos.set(v,++nextVideo)}
    return videos.get(v)
  }
  const rangeList=r=>{
    const out=[]
    for(let i=0;i<Math.min(8,r?.length??0);i++)try{
      const a=number(r.start(i)),b=number(r.end(i))
      if(a!==null&&b!==null&&b>=a)out.push([a,b])
    }catch{}
    return out
  }
  const projectRanges=r=>Array.isArray(r)?r.slice(0,8).filter(x=>Array.isArray(x)&&x.length===2&&number(x[0])!==null&&number(x[1])!==null&&x[1]>=x[0]).map(x=>[x[0],x[1]]):[]
  const route=()=>location.pathname.startsWith('/watch/')?'watch':location.pathname==='/live'?'live':'other'
  const media=v=>({video:videoId(v),source:sourceId(v),route:route(),ownerStage:ownerStage(v),fixtureOwner:v.getAttribute('aria-label')==='Fixture HLS video',
    sourceClass:v.currentSrc?.startsWith('blob:')?'blob':v.currentSrc?'nonblob':'none',time:number(v.currentTime),ready:number(v.readyState,0,4,true),
    network:number(v.networkState,0,3,true),width:number(v.videoWidth,0,32768,true),paused:bool(v.paused),seeking:bool(v.seeking),ended:bool(v.ended),
    error:number(v.error?.code,1,4,true),buffered:rangeList(v.buffered),seekable:rangeList(v.seekable)})
  const push=(rows,row,limit,drop)=>{if(rows.length<limit)rows.push(row);else drop()}
  const hlsEvents=new Set(['MEDIA_ATTACHED','MANIFEST_PARSED','LEVEL_LOADED','FRAG_LOADING','FRAG_LOADED','FRAG_PARSED','FRAG_BUFFERED','BUFFER_APPENDED','BUFFER_FLUSHED','ERROR','STARTUP_SEEK_RECOVERY'])
  const seekReasons=new Set(['ab-loop','edl-skip','resume','user-seek','timeshift','live-edge'])
  const latestAttempt=new WeakMap()
  const admitsStage=(owned,stage)=>!!owned&&(owned.admittedStage===stage||stage==='watch'&&owned.handoffWatch===true)
  const retireHandoff=()=>{if(handoffStatus==='pending'){handoff=null;handoffStatus='refused'}}
  const handoffStillCurrent=()=>!!handoff&&handoff.v.isConnected&&latestAttempt.get(handoff.v)===handoff.attempt&&
    attempts.get(handoff.attempt)===handoff.owned&&handoff.owned.source===handoff.source&&sourceId(handoff.v)===handoff.source

  const probe={controller,
    markWatch(route){
      if(expectedWatch!==null||typeof route!=='string'||!route.startsWith('/watch/'))return false
      // The original persistent surface may survive this real route handoff.
      // Capture ONLY a previously qualified dock metadata/source occurrence.
      const v=currentVideo(),attempt=v?latestAttempt.get(v):null,owned=attempts.get(attempt)
      if(v&&ownerStage(v)==='dock'&&owned?.v===v&&owned.admittedStage==='dock'&&owned.source!==null&&
        sourceId(v)===owned.source&&v.readyState>=1&&!v.error&&!v.ended){
        handoff={v,attempt,owned,source:owned.source};handoffStatus='pending'
      }else handoffStatus='refused'
      expectedWatch=route
      return true
    },
    confirmWatch(){
      if(handoffStatus!=='pending')return false
      const v=currentVideo()
      if(!handoffStillCurrent()||v!==handoff.v||ownerStage(v)!=='watch'||v.readyState<1||v.error||v.ended){
        retireHandoff();return false
      }
      // Keep original native attempt provenance; only this explicit current
      // handoff adds the watch phase. No old clock sample crosses the route.
      handoff.owned.handoffWatch=true
      observed.watch.advance=null
      handoff=null;handoffStatus='accepted'
      return true
    },
    beginHlsTrace(v){
      const owner=videoId(v)
      if(!owner||nextAttempt>=160)return null
      if(handoff?.v===v)retireHandoff()
      const id=++nextAttempt
      attempts.set(id,{v,video:owner,admittedStage:ownerStage(v),source:null})
      latestAttempt.set(v,id)
      return id
    },
    onHlsTrace(v,attempt,r){
      const owned=attempts.get(attempt)
      if(window.__NativePlaybackSwitch!==probe||!owned||owned.v!==v||latestAttempt.get(v)!==attempt||!isVideo(v)||!hlsEvents.has(r?.event))return
      // Reproject the already-redacted production trace defensively.
      const record={event:r.event,time:number(r.time),ready:number(r.ready,0,4,true),network:number(r.network,0,3,true),
        paused:bool(r.paused),seeking:bool(r.seeking),buffered:projectRanges(r.buffered),seekable:projectRanges(r.seekable),gapPadding:number(r.gapPadding,0,1)}
      if(r.fragment)record.fragment={level:number(r.fragment.level,0,1000000,true),sn:number(r.fragment.sn,0,Number.MAX_SAFE_INTEGER,true),
        cc:number(r.fragment.cc,0,1000000,true),start:number(r.fragment.start,-MAX_TIME),duration:number(r.fragment.duration),bytes:number(r.fragment.bytes,0,Number.MAX_SAFE_INTEGER,true)}
      if(r.event==='STARTUP_SEEK_RECOVERY'){
        record.restartPosition=number(r.restartPosition)
        const stage=ownerStage(v),source=sourceId(v)
        if(record.restartPosition!==null&&(stage==='dock'||stage==='watch')&&admitsStage(owned,stage)&&source!==null&&owned.source===source){
          owned.retiredSource=source
          owned.source=null
          observed[stage].advance=null
        }
      }
      if(r.event==='ERROR')record.error={fatal:bool(r.error?.fatal),category:['network','media'].includes(r.error?.category)?r.error.category:'other',
        detail:r.error?.detail==='buffer-seek-over-hole'?'buffer-seek-over-hole':null}
      push(hls,{stage:ownerStage(v),admittedStage:owned.admittedStage,attempt,video:owned.video,source:sourceId(v),record},160,()=>hlsDropped=Math.min(hlsDropped+1,1000000))
    },
    onAppSeek(v,r){
      if(window.__NativePlaybackSwitch!==probe||!isVideo(v)||!seekReasons.has(r?.reason)||number(r.target)===null)return
      push(appSeeks,{stage:ownerStage(v),video:videoId(v),source:sourceId(v),attempt:latestAttempt.get(v)??null,reason:r.reason,target:r.target},32,()=>seekDropped=Math.min(seekDropped+1,1000000))
    },
    receipt(expectedRoute=null){
      const current=[...document.querySelectorAll('video.player-video,.pip-dock-container video')].filter(isVideo).slice(0,4).map(media)
      const v=currentVideo(),stage=expectedWatch!==null&&location.pathname!==expectedWatch?'transition':v?ownerStage(v):'unowned'
      const attempt=v?latestAttempt.get(v):null,a=attempts.get(attempt),historical=observed[stage].advance
      const currentAdvance=v&&historical&&a?.v===v&&admitsStage(a,stage)&&a.source!==null&&a.source===sourceId(v)&&historical.video===videoId(v)&&historical.source===a.source&&historical.attempt===attempt&&!v.paused&&!v.seeking&&!v.ended&&!v.error?historical:null
      return {schema:1,stage,handoffStatus,currentAdvance,exactExpectedRoute:typeof expectedRoute==='string'&&expectedRoute===expectedWatch&&location.pathname===expectedRoute,
        media:current,attempts:nextAttempt,events,hls,appSeeks,observed,mediaDropped,hlsDropped,seekDropped,hlsMayBeTruncated:hls.length>=160}
    }
  }
  const seen=['emptied','loadstart','loadedmetadata','canplay','playing','pause','waiting','stalled','seeking','seeked','timeupdate','error','ended']
  for(const type of seen)document.addEventListener(type,event=>{
    const v=event.target
    if(window.__NativePlaybackSwitch!==probe||!event.isTrusted||!isVideo(v))return
    const sample=media(v),attempt=latestAttempt.get(v)??null,stage=sample.ownerStage,summary=observed[stage]
    const admitted=attempts.get(attempt)
    if(handoff&&(!handoffStillCurrent()||currentVideo()!==handoff.v||handoff.v===v&&['emptied','loadstart','loadedmetadata','error','ended'].includes(type)))retireHandoff()
    if(admitted&&admitted.v===v&&admitsStage(admitted,stage)&&admitted.source===null&&sample.source!==null&&sample.source!==admitted.retiredSource&&type==='loadedmetadata'&&sample.ready>=1)admitted.source=sample.source
    const exact=stage==='dock'||stage==='watch'?!!admitted&&admitted.v===v&&admitsStage(admitted,stage)&&admitted.source!==null&&admitted.source===sample.source:false
    summary.counts[type]=Math.min((summary.counts[type]??0)+1,1000000)
    // Independent bounded observed clock summary survives a full event list.
    // It is diagnostic, never a playback-success predicate. Discontinuities
    // retire the old observation instead of attributing seek jumps to playback.
    if((stage==='dock'||stage==='watch')&&(!exact||['emptied','loadstart','loadedmetadata','pause','waiting','stalled','seeking','seeked','error','ended'].includes(type)))summary.advance=null
    if(exact&&type==='timeupdate'&&sample.video!==null&&sample.source!==null&&!sample.paused&&!sample.seeking&&!sample.ended&&sample.error===null&&sample.ready>=2&&sample.width>0&&sample.time!==null){
      const old=summary.advance
      if(!old||old.video!==sample.video||old.source!==sample.source||old.attempt!==attempt||sample.time<old.last)
        summary.advance={video:sample.video,source:sample.source,attempt,start:sample.time,last:sample.time,steps:0}
      else if(sample.time>old.last){old.last=sample.time;old.steps=Math.min(old.steps+1,1000000)}
    }
    push(events,{stage,type,attempt,exactAttemptOwner:exact,...sample},160,()=>mediaDropped=Math.min(mediaDropped+1,1000000))
  },{capture:true,signal:controller.signal})
  window.__NativePlaybackSwitch=probe
  return true
}

export const initialPlaybackProbeScript='return ('+initialPlaybackProbe.toString()+')()'

function volumeElements() {
  const inputs=[...document.querySelectorAll('input[aria-label="Volume"]')]
  const videos=[...document.querySelectorAll('video.player-video,.pip-dock-container video')].filter(v=>v instanceof HTMLVideoElement&&v.isConnected)
  return {input:inputs.length===1?inputs[0]:null,video:videos.length===1&&videos[0].matches('video.player-video')?videos[0]:null}
}
function volumeHit(input) {
  if(!(input instanceof HTMLInputElement)||!input.isConnected||input.type!=='range'||input.disabled||input.getAttribute('aria-disabled')==='true')return false
  for(let n=input;n;n=n.parentElement){
    const style=getComputedStyle(n)
    if(n.hidden||n.inert||n.getAttribute('aria-hidden')==='true'||style.display==='none'||style.visibility!=='visible'||!(Number(style.opacity)>0)||style.pointerEvents==='none')return false
  }
  if(!input.getClientRects().length)return false
  const r=input.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2
  return r.width>0&&r.height>0&&x>=0&&y>=0&&x<innerWidth&&y<innerHeight&&document.elementFromPoint(x,y)===input
}
function volumePlan(expectedRoute) {
  delete window.__InitialPlaybackVolumeOwner
  const {input,video}=volumeElements()
  if(!(input instanceof HTMLInputElement))return {state:'range-missing-or-ambiguous'}
  if(!volumeHit(input))return {state:'range-not-actionable'}
  if(typeof expectedRoute!=='string'||!expectedRoute.startsWith('/watch/')||location.pathname!==expectedRoute||
    !(video instanceof HTMLVideoElement)||!video.isConnected||video.getAttribute('aria-label')!=='Fixture HLS video'||!video.currentSrc)return {state:'decoder-or-route-missing'}
  const min=Number(input.min||0),max=Number(input.max||100),step=Number(input.step||1)
  const rights=(30-min)/step
  if(!Number.isFinite(min)||!Number.isFinite(max)||!Number.isFinite(step)||step<=0||min>30||max<30||!Number.isSafeInteger(rights)||rights<0||rights>100)
    return {state:'unexpected-range'}
  window.__InitialPlaybackVolumeOwner={input,video,source:video.currentSrc,route:expectedRoute,min,max,step,rights}
  return {state:'ready',min,max,step,rights}
}
function volumeCurrent(plan,candidate) {
  const owner=window.__InitialPlaybackVolumeOwner
  const {input,video}=volumeElements()
  return !!owner&&plan?.state==='ready'&&owner.input===input&&owner.video===video&&
    (candidate===undefined||candidate===input)&&location.pathname===owner.route&&
    volumeHit(input)&&video instanceof HTMLVideoElement&&video.isConnected&&video.getAttribute('aria-label')==='Fixture HLS video'&&
    video.currentSrc===owner.source&&Number(input.min||0)===owner.min&&
    Number(input.max||100)===owner.max&&Number(input.step||1)===owner.step&&plan.rights===owner.rights
}
function volumeFocused(plan) {
  return volumeCurrent(plan)&&document.activeElement===window.__InitialPlaybackVolumeOwner.input
}
function volumeReceipt(plan) {
  const owner=volumeCurrent(plan)
  const {input,video}=volumeElements()
  const numeric=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max?v:null
  const result={state:owner?'current':input instanceof HTMLInputElement?'owner-or-range-changed':'range-missing',owner,
    rangeValue:input instanceof HTMLInputElement?numeric(Number(input.value),0,100):null,
    videoVolume:video instanceof HTMLVideoElement?numeric(video.volume,0,1):null}
  delete window.__InitialPlaybackVolumeOwner
  return result
}
const volumeHelpers='const volumeElements='+volumeElements.toString()+';const volumeHit='+volumeHit.toString()+';const volumeCurrent='+volumeCurrent.toString()+';'
export const volumePlanScript=volumeHelpers+'return ('+volumePlan.toString()+')(arguments[0])'
export const volumePointerReadyScript=volumeHelpers+'return arguments[1] instanceof HTMLInputElement && volumeCurrent(arguments[0],arguments[1])'
export const volumeFocusedScript=volumeHelpers+'return ('+volumeFocused.toString()+')(arguments[0])'
export const volumeReceiptScript=volumeHelpers+'return ('+volumeReceipt.toString()+')(arguments[0])'
