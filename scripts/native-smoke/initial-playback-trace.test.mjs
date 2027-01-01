import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { initialPlaybackProbeScript,volumePlanScript,volumePointerReadyScript,volumeFocusedScript,volumeReceiptScript } from './initial-playback-trace.mjs'
function fixture(){
 class Video {
   isConnected=true; currentSrc='blob:private-secret';currentTime=0;readyState=1;networkState=2;videoWidth=640;paused=true;seeking=false;ended=false;volume=.8
   buffered={length:1,start:()=>0,end:()=>10};seekable=this.buffered
   label='Fixture HLS video';matches(){return true}getAttribute(){return this.label}
 }
 class Input {isConnected=true;type='range';min='0';max='100';step='1';value='80';disabled=false;hidden=false;parentElement=null;getAttribute(){return null}getClientRects(){return this.hidden?[]:[{}]}getBoundingClientRect(){return {left:10,top:10,width:100,height:20}}}
 const video=new Video(),input=new Input(),window={},listeners=new Map()
 const document={video,input,activeElement:input,extraVideo:null,extraInput:null,querySelectorAll:sel=>sel.startsWith('input')?[document.input,document.extraInput].filter(Boolean):[document.video,document.extraVideo].filter(Boolean),querySelector:sel=>sel.startsWith('input')?document.input:document.video,elementFromPoint:()=>document.hit??document.input,
  addEventListener:(name,fn)=>listeners.set(name,fn)}
 const location={pathname:'/live'}
 const context=vm.createContext({window,document,location,AbortController,HTMLVideoElement:Video,HTMLInputElement:Input,innerWidth:500,innerHeight:500,getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1',pointerEvents:'auto'})})
 const run=(script,...args)=>vm.runInContext('(function(){'+script+'}).apply(null,args)',Object.assign(context,{args}))
 const fire=(type,target=video,trusted=true)=>listeners.get(type)({target,isTrusted:trusted})
 return {video,input,window,document,location,run,fire,Video,Input}
}
test('bounded genuine trace projection, occurrence retirement and both tune stages',()=>{
 const f=fixture();assert.equal(f.run(initialPlaybackProbeScript),true)
 const p=f.window.__NativePlaybackSwitch
 const first=p.beginHlsTrace(f.video);assert.equal(first,1)
 p.onHlsTrace(f.video,first,{event:'FRAG_LOADING',fragment:{sn:3,start:0,duration:5,url:'private-secret'},gapPadding:.001,url:'private-secret'})
 f.fire('loadedmetadata');f.fire('playing',f.video,false)
 assert.equal(p.markWatch('/watch/fixture-private-id'),true);f.fire('timeupdate');assert.equal(p.receipt().observed.transition.counts.timeupdate,1);f.location.pathname='/watch/fixture-private-id'
 const second=p.beginHlsTrace(f.video)
 p.onHlsTrace(f.video,first,{event:'ERROR',error:{fatal:true}})
 p.onHlsTrace(f.video,second,{event:'ERROR',error:{fatal:true,category:'network',detail:'private-secret'},gapPadding:9})
 f.fire('loadedmetadata');f.video.currentTime=2;f.video.paused=false;f.video.readyState=2;f.fire('playing');f.fire('timeupdate')
 const r=p.receipt('/watch/fixture-private-id')
 assert.equal(r.exactExpectedRoute,true);assert.equal(r.hls.length,2);assert.equal(r.hls[0].admittedStage,'dock')
 assert.equal(r.hls[1].attempt,2);assert.equal(r.hls[1].record.gapPadding,null);assert.equal(r.events.length,5)
 assert.equal(r.events[4].time,2);assert.equal(r.observed.watch.advance.last,2);assert.equal(r.currentAdvance.last,2);assert.equal(JSON.stringify(r).includes('private-secret'),false)
 assert.equal(JSON.stringify(r).includes('fixture-private-id'),false)
 for(let i=0;i<200;i++){f.video.currentTime+=.1;f.fire('timeupdate');p.onHlsTrace(f.video,second,{event:'FRAG_BUFFERED'})}
 assert.equal(p.receipt().events.length,160);assert.equal(p.receipt().hls.length,160);assert.ok(p.receipt().mediaDropped>0);assert.ok(p.receipt().observed.watch.advance.steps>=200)
 const oldSteps=p.receipt().observed.watch.advance.steps
 const foreign=new f.Video();foreign.label='Other video';f.document.extraVideo=foreign
 p.beginHlsTrace(foreign);foreign.paused=false;foreign.readyState=2;foreign.currentTime=4;f.fire('loadedmetadata',foreign);f.fire('timeupdate',foreign)
 assert.equal(p.receipt().currentAdvance,null);assert.equal(p.receipt().observed.watch.advance.steps,oldSteps)
 assert.equal(p.receipt().observed.unowned.counts.timeupdate,1)
 f.document.extraVideo=null;f.fire('seeking');assert.equal(p.receipt().observed.watch.advance,null)
 f.video.isConnected=false;p.onHlsTrace(f.video,second,{event:'ERROR'});assert.equal(p.receipt().hls.length,160)
})
test('startup recovery diagnostic preserves bounded numeric interior target without raw values',()=>{
 const f=fixture();assert.equal(f.run(initialPlaybackProbeScript),true)
 const p=f.window.__NativePlaybackSwitch,attempt=p.beginHlsTrace(f.video)
 p.onHlsTrace(f.video,attempt,{event:'STARTUP_SEEK_RECOVERY',restartPosition:.33,url:'private-secret'})
 p.onHlsTrace(f.video,attempt,{event:'STARTUP_SEEK_RECOVERY',restartPosition:'private-secret'})
 const r=p.receipt()
 assert.equal(r.hls[0].record.event,'STARTUP_SEEK_RECOVERY')
 assert.equal(r.hls[0].record.restartPosition,.33)
 assert.equal(r.hls[1].record.restartPosition,null)
 assert.equal(JSON.stringify(r).includes('private-secret'),false)
})
test('authorized vendor reattachment retires the failed source; only replacement metadata and advancing clock qualify',()=>{
 const f=fixture();f.run(initialPlaybackProbeScript);const p=f.window.__NativePlaybackSwitch,attempt=p.beginHlsTrace(f.video)
 f.fire('loadedmetadata');assert(p.markWatch('/watch/exact'));f.location.pathname='/watch/exact';assert(p.confirmWatch())
 f.video.paused=false;f.video.readyState=2;f.video.currentTime=1;f.fire('timeupdate')
 assert.equal(p.receipt('/watch/exact').currentAdvance.last,1)
 p.onHlsTrace(f.video,attempt,{event:'STARTUP_SEEK_RECOVERY',restartPosition:.33})
 assert.equal(p.receipt('/watch/exact').currentAdvance,null)
 f.fire('loadedmetadata');f.video.currentTime=2;f.fire('timeupdate')
 assert.equal(p.receipt('/watch/exact').currentAdvance,null)
 f.video.currentSrc='blob:replacement-private-secret';f.fire('loadedmetadata')
 f.video.currentTime=1;f.fire('timeupdate');f.video.currentTime=2;f.fire('timeupdate')
 const r=p.receipt('/watch/exact')
 assert.equal(r.currentAdvance.source,2);assert.equal(r.currentAdvance.steps,1)
 assert.equal(JSON.stringify(r).includes('replacement-private-secret'),false)
})
test('range plan fails safely for absent/wrong brand controls and requires exact current decoder',()=>{
 const f=fixture();f.location.pathname='/watch/fixture';const route=f.location.pathname;f.document.input=null
 assert.equal(f.run(volumePlanScript,route).state,'range-missing-or-ambiguous')
 f.document.input={type:'range'};assert.equal(f.run(volumePlanScript,route).state,'range-missing-or-ambiguous')
 f.document.input=f.input;const plan=f.run(volumePlanScript,route)
 assert.equal(plan.state,'ready');assert.equal(plan.rights,30);assert.equal(f.run(volumeFocusedScript,plan),true)
 assert.equal(f.run(volumePointerReadyScript,plan,f.input),true)
 assert.equal(f.run(volumePointerReadyScript,plan,new f.Input()),false);assert.equal(f.run(volumePointerReadyScript,plan),false)
 f.document.extraInput=new f.Input();assert.equal(f.run(volumeFocusedScript,plan),false);f.document.extraInput=null
 f.input.hidden=true;assert.equal(f.run(volumeFocusedScript,plan),false);f.input.hidden=false
 f.document.hit={};assert.equal(f.run(volumeFocusedScript,plan),false);f.document.hit=null
 f.document.extraVideo=new f.Video();assert.equal(f.run(volumeFocusedScript,plan),false);f.document.extraVideo=null
 f.video.label='Wrong';assert.equal(f.run(volumeFocusedScript,plan),false);f.video.label='Fixture HLS video'
 f.location.pathname='/watch/other';assert.equal(f.run(volumeFocusedScript,plan),false);f.location.pathname=route
 f.video.currentSrc='replacement';assert.equal(f.run(volumeFocusedScript,plan),false)
 assert.equal(f.run(volumeReceiptScript,plan).owner,false)
 const fresh=f.run(volumePlanScript,route);f.input.value='30';f.video.volume=.3
 const receipt=f.run(volumeReceiptScript,fresh);assert.equal(receipt.owner,true);assert.equal(receipt.rangeValue,30);assert.equal(receipt.videoVolume,.3)
 assert.equal(JSON.stringify(receipt).includes('replacement'),false)
})

test('exact persistent dock decoder may explicitly hand off without a new attempt; old clock cannot cross',()=>{
 const f=fixture();f.run(initialPlaybackProbeScript);const p=f.window.__NativePlaybackSwitch
 const attempt=p.beginHlsTrace(f.video);f.fire('loadedmetadata')
 f.video.paused=false;f.video.readyState=2;f.video.currentTime=1;f.fire('timeupdate');f.video.currentTime=2;f.fire('timeupdate')
 assert.equal(p.receipt().currentAdvance.steps,1)
 assert.equal(p.markWatch('/watch/exact'),true)
 f.video.currentTime=3;f.fire('timeupdate');assert.equal(p.receipt().currentAdvance,null)
 assert.equal(p.receipt().handoffStatus,'pending')
 f.location.pathname='/watch/exact';assert.equal(p.confirmWatch(),true)
 assert.equal(p.receipt('/watch/exact').currentAdvance,null)
 f.video.currentTime=4;f.fire('timeupdate');f.video.currentTime=5;f.fire('timeupdate')
 const result=p.receipt('/watch/exact');assert.equal(result.handoffStatus,'accepted');assert.equal(result.attempts,1)
 assert.equal(result.currentAdvance.attempt,attempt);assert.equal(result.currentAdvance.start,4);assert.equal(result.currentAdvance.last,5)
 assert.equal(result.currentAdvance.steps,1);assert.equal(result.observed.dock.advance.start,1)
 p.onHlsTrace(f.video,attempt,{event:'FRAG_BUFFERED'})
 assert.equal(p.receipt().hls[0].admittedStage,'dock');assert.equal(p.receipt().hls[0].stage,'watch')
})
test('handoff refuses unqualified attempt, source replacement, duplicate or foreign owner and wrong route',()=>{
 for(const fault of ['no-metadata','different-source','duplicate','foreign','wrong-route','new-attempt','loadstart']){
   const f=fixture();f.run(initialPlaybackProbeScript);const p=f.window.__NativePlaybackSwitch
   p.beginHlsTrace(f.video)
   if(fault!=='no-metadata')f.fire('loadedmetadata')
   p.markWatch('/watch/exact')
   if(fault==='different-source'){f.video.currentSrc='other';f.fire('timeupdate')}
   if(fault==='duplicate'){f.document.extraVideo=new f.Video();f.fire('timeupdate',f.document.extraVideo);f.document.extraVideo=null}
   if(fault==='foreign')f.video.label='Other'
   if(fault==='new-attempt')p.beginHlsTrace(f.video)
   if(fault==='loadstart')f.fire('loadstart')
   f.location.pathname=fault==='wrong-route'?'/watch/other':'/watch/exact'
   assert.equal(p.confirmWatch(),false,fault)
   f.video.paused=false;f.video.readyState=2;f.video.currentTime=4;f.fire('timeupdate')
   assert.equal(p.receipt().currentAdvance,null,fault)
   assert.equal(p.receipt().handoffStatus,'refused',fault)
 }
})
