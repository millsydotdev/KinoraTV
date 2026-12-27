// Real native manual podcast seek receipt. No decoder or event fabrication.
import assert from 'node:assert/strict'
import {watchPointer,watchRelease,verifyLifecycle} from './observe-250.mjs'

export function validateManualSeekGesture(trace,baseline,{minTarget,maxTarget}){
  assert.ok(Array.isArray(trace)&&trace.length>0&&trace.length<=128,'bounded actual seek trace')
  assert.ok(trace.every((row,i)=>row.n===i+1&&row.sameOwner===true),'exact current decoder/control/profile throughout')
  const inputEvents=trace.filter(row=>row.type==='input')
  const changes=trace.filter(row=>row.type==='change')
  assert.ok(changes.every(row=>row.trusted),'range change events must be trusted')
  const inputs=inputEvents.length?inputEvents:changes
  assert.ok(inputs.length&&inputs.every(row=>row.trusted&&Number.isFinite(row.value)),'actual trusted native range input')
  const target=inputs[0].value
  assert.ok(target>=minTarget&&target<=maxTarget&&Math.abs(target-baseline.positionMs/1000)>.5,'distinct exact requested target')
  assert.ok(inputs.every(row=>row.value===target),'one coherent manual gesture target')
  const ack=trace.find(row=>row.type==='seeked'&&row.trusted&&row.n>inputs[0].n&&!row.seeking&&!row.error&&!row.ended&&row.paused&&
    Number.isFinite(row.time)&&Math.abs(row.time-target)<=.05)
  assert.ok(ack,'matching real trusted seeked receipt within the product tolerance')
  const writes=trace.filter(row=>row.type==='write')
  assert.equal(writes.length,1,'paused gesture must publish one actual progress checkpoint')
  const saved=writes[0]
  assert.ok(saved.n>ack.n,'no progress publication before matching native seeked')
  assert.deepEqual(saved.before,baseline,'prior exact checkpoint preserved until acknowledgment')
  assert.ok(saved.readbackMatches&&saved.siblingsUnchanged&&!saved.after.isFinished,'exact owner write/readback and peer preservation')
  assert.equal(saved.after.positionMs,Math.round(ack.time*1000),'save exact observed native decoder landing')
  return {target,acknowledgedTime:ack.time,checkpoint:saved.after,eventCount:trace.length,seekedSequence:ack.n,writeSequence:saved.n}
}

export async function runManualPodcastSeek250({readVault,mediaHits,stop250,owner,episodeId,episode,attachedSrc,mediaSha,js,until,clickStableNative,pressKey,capture,note}){
  assert.ok(typeof episodeId==='string'&&episodeId&&typeof owner==='string'&&owner)
  assert.ok(attachedSrc.startsWith('blob:'),'exact admitted finite native decoder Blob')
  const selector='.audio-player-bar input[aria-label="Seek audio position"]'
  const key='kinora.podcast.progress.v1'+(owner==='default'?'':'.'+owner)
  const read=()=>js(`const [key,id,owner,src]=arguments,a=document.querySelector('.audio-player-bar audio'),r=document.querySelector('.audio-player-bar input[aria-label="Seek audio position"]');
    const raw=localStorage.getItem(key);let row=null;try{row=JSON.parse(raw??'{}')[id]??null}catch{}
    return {current:!!a&&a.isConnected&&a.currentSrc===src&&localStorage.getItem('kinora.active_profile.v1')===owner,
      title:document.querySelector('.audio-player-name')?.textContent??null,paused:a?.paused??null,seeking:a?.seeking??null,time:a?.currentTime??null,
      duration:Number.isFinite(a?.duration)?a.duration:null,range:!!r&&r.isConnected,focused:r===document.activeElement,row}`,key,episodeId,owner,attachedSrc)
  assert.ok(await until(`(()=>{const a=document.querySelector('.audio-player-bar audio');return a?.currentSrc===${JSON.stringify(attachedSrc)}&&!a.paused&&a.currentTime>2.2&&a.currentTime<12})()`,8000),'real native decoder must advance before baseline')
  await clickStableNative('.audio-player-bar button[aria-label="Pause audio"]','250-real-pause')
  const baseline=await until(`(()=>{const a=document.querySelector('.audio-player-bar audio'),r=document.querySelector(${JSON.stringify(selector)});let row;try{row=JSON.parse(localStorage.getItem(${JSON.stringify(key)})??'{}')[${JSON.stringify(episodeId)}]}catch{return null}
    return a?.currentSrc===${JSON.stringify(attachedSrc)}&&a.paused&&!a.seeking&&a.currentTime>2&&a.currentTime<12&&r&&row&&!row.isFinished&&Math.abs(row.positionMs-a.currentTime*1000)<500?row:null})()`,5000)
  assert.ok(baseline,'prior real paused checkpoint for exact owned podcast')
  const initial=await read()
  assert.ok(initial.current&&initial.title===episode&&initial.paused&&!initial.seeking&&Math.abs(initial.duration-30)<.1&&initial.range)
  // Transparent observation at actual Storage.setItem, only the authored
  // disposable owner's progress key. The original write always executes;
  // no synthetic event, currentTime setter, fabricated range or IPC.
  assert.ok(await js(`const [key,id,owner,src]=arguments;
    const a=document.querySelector('.audio-player-bar audio'),r=document.querySelector(${JSON.stringify(selector)});
    const proto=Storage.prototype,descriptor=Object.getOwnPropertyDescriptor(proto,'setItem'),get=proto.getItem;
    if(!a||!r||!descriptor||typeof descriptor.value!=='function'||!descriptor.writable||window.__KinoraNative250)return false;
    const control=new AbortController(),state={a,r,trace:[],control,armed:false,overflow:false,error:false};
    const current=()=>a.isConnected&&r.isConnected&&document.querySelector('.audio-player-bar audio')===a&&
      document.querySelector(${JSON.stringify(selector)})===r&&a.currentSrc===src&&localStorage.getItem('kinora.active_profile.v1')===owner;
    const push=row=>{if(!state.armed)return;if(state.trace.length>=128){state.overflow=true;return}state.trace.push({n:state.trace.length+1,sameOwner:current(),...row})};
    const writer=function(k,v){
      if(this!==localStorage||k!==key||!state.armed)return Reflect.apply(descriptor.value,this,[k,v]);
      let before=null;try{before=Reflect.apply(get,this,[key])}catch{state.error=true}
      const answer=Reflect.apply(descriptor.value,this,[k,v]);
      try{
        const raw=Reflect.apply(get,this,[key]),old=JSON.parse(before??'{}'),next=JSON.parse(raw??'{}');
        const prior=old[id]??null,after=next[id]??null;delete old[id];delete next[id];
        push({type:'write',before:prior,after,readbackMatches:raw===v,siblingsUnchanged:JSON.stringify(old)===JSON.stringify(next)});
      }catch{state.error=true}
      return answer
    };
    Object.defineProperty(proto,'setItem',{...descriptor,value:writer});
    for(const type of ['input','change'])document.addEventListener(type,e=>{if(e.target===r)push({type,trusted:e.isTrusted,value:Number(r.value)})},{capture:true,signal:control.signal});
    for(const type of ['seeking','seeked','playing','timeupdate','pause','ended','error'])document.addEventListener(type,e=>{
      if(e.target===a)push({type,trusted:e.isTrusted,time:a.currentTime,seeking:a.seeking,paused:a.paused,ended:a.ended,error:a.error?.code??null})
    },{capture:true,signal:control.signal});
    state.reset=()=>{state.trace=[];state.overflow=false;state.error=false;state.armed=true;return current()&&a.paused&&!a.seeking&&r.isConnected};
    state.stop=()=>{state.armed=false;control.abort();if(proto.setItem!==writer)return false;Object.defineProperty(proto,'setItem',descriptor);return proto.setItem===descriptor.value};
    state.current=current;window.__KinoraNative250=state;return proto.setItem===writer&&current()`,key,episodeId,owner,attachedSrc),'actual transparent progress observer admission')
  let originalError=null
  try{
    assert.ok(await js('return ('+watchRelease.toString()+')(...arguments)',attachedSrc),'watch original Blob lifetime')
    const gesture=async(label,previous,act,minTarget,maxTarget)=>{
      assert.ok(await js('return window.__KinoraNative250.reset()'),'exact current paused native owner')
      if(label==='pointer')await watchPointer({js,act,note,validate:validateManualSeekGesture,baseline:previous})
      else await act()
      const completed=await until(`(()=>{const s=window.__KinoraNative250;return s?.current()&&!s.overflow&&!s.error&&s.trace.some(e=>e.type==='write')&&s.trace.some(e=>e.type==='seeked'&&e.trusted)&&s.a.paused&&!s.a.seeking?s.trace:null})()`,7000)
      const observed=await js('const s=window.__KinoraNative250;return {trace:s.trace,overflow:s.overflow,error:s.error,current:s.current()}')
      note('250 actual manual '+label+' ordered receipt',JSON.stringify(observed))
      assert.ok(completed&&observed.current&&!observed.error&&!observed.overflow,'native seek and actual checkpoint must settle without instrumentation error')
      const result=validateManualSeekGesture(observed.trace,previous,{minTarget,maxTarget})
      if(label==='pointer')assert.equal(result.target,15,'actual midpoint request')
      const after=await read()
      assert.ok(after.current&&after.paused&&!after.seeking&&after.title===episode&&Math.abs(after.time-result.acknowledgedTime)<=.05)
      assert.deepEqual(after.row,result.checkpoint)
      assert.ok(await until("!document.querySelector('.audio-player-bar')?.textContent.includes('Seeking audio')"),'actual pending notice did not retire')
      await capture('250-'+label+'-native-confirmed.png')
      return result
    }
    const pointer=await gesture('pointer',baseline,()=>clickStableNative(selector,'250-manual-range',{fullHit:true,nativeRange:true}),10,20)
    // Use a genuine focus path. Do not manufacture keyboard focus with JS.
    if(!(await read()).focused){
      for(let n=0;n<40&&!(await read()).focused;n++)await pressKey('\uE004')
    }
    assert.ok((await read()).focused,'actual keyboard focus must reach the same range')
    const beforeKey=await js('return Number(window.__KinoraNative250.r.value)')
    assert.ok(Number.isFinite(beforeKey)&&Math.abs(beforeKey-pointer.acknowledgedTime)<=.05)
    const keyboard=await gesture('keyboard',pointer.checkpoint,()=>pressKey('\uE014'),beforeKey+1,beforeKey+1)
    assert.ok((await read()).focused,'native keyboard seek retained actual range focus')
    // Resume the actual same held decoder after the two acknowledged gestures.
    assert.ok(await js('return window.__KinoraNative250.reset()'))
    await clickStableNative('.audio-player-bar button[aria-label="Play audio"]','250-real-resume')
    const played=await until(`(()=>{const s=window.__KinoraNative250;return s?.current()&&!s.a.paused&&s.a.currentTime>${keyboard.acknowledgedTime+.25}&&s.trace.some(e=>e.type==='playing'&&e.trusted&&e.sameOwner)&&s.trace.some(e=>e.type==='timeupdate'&&e.trusted&&e.sameOwner&&e.time>${keyboard.acknowledgedTime+.25})?{time:s.a.currentTime}:null})()`,7000)
    assert.ok(played,'same exact native decoder resumed and advanced after manual seek')
    note('250 native ordered checkpoint summary',JSON.stringify({mediaSha,pointer,keyboard,resumed:played.time,classification:'actual authored AAC native finite Blob seek; no HLS/DASH/physical claim'}))
    await verifyLifecycle({js,until,note,readVault,clickStableNative,read,mediaHits,attachedSrc})
    await stop250()
    return {pointer,keyboard,resumed:played.time}
  }catch(error){originalError=error;await capture('250-native-manual-seek-failure.png').catch(()=>{});throw error}
  finally{
    try{assert.ok(await js('const s=window.__KinoraNative250;if(!s)return false;const release=window.__release250?.stop()??false;const ok=s.stop();delete window.__KinoraNative250;return ok&&release'),'transparent storage observer restored')}
    catch(cleanup){if(originalError)note('250 cleanup failed separately',String(cleanup?.message??cleanup));else throw cleanup}
  }
}
