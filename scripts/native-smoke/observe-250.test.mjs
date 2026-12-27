import test from 'node:test'
import assert from 'node:assert/strict'
import {validatePointer,validateEnd,watchPointer,verifyLifecycle,watchRelease} from './observe-250.mjs'
import {runInNewContext} from 'node:vm'
import * as retirement from './observe-250.mjs'

const events=['before','pointerdown','pointerdown-after','input','input-after','pointerup','pointerup-after','click','click-after','settled'].map(kind=>({
  kind,point:[936,931],xy:kind==='input'?null:[936,931],originalHit:'range',centreHit:'range',actualHit:'range',
  same:true,paused:true,target:'range',trusted:true,button:0,id:1,value:15,box:[815,929,242,4]}))
test('one stable gesture only, including the original point across transient layout',()=>{
  validatePointer({events,overflow:false})
  for(const change of [{box:[815,896,242,4]},{actualHit:'bar'},{originalHit:'status'},{trusted:false},{target:'other'},{same:false},{xy:[936,898]},{id:2}]){
    assert.throws(()=>validatePointer({events:events.map(e=>e.kind==='pointerup'?{...e,...change}:e)}))
  }
  for(const kind of ['pointerdown','input','pointerup','click']){
    assert.throws(()=>validatePointer({events:events.filter(e=>e.kind!==kind)}))
    assert.throws(()=>validatePointer({events:events.concat(events.find(e=>e.kind===kind))}))
  }
  assert.throws(()=>validatePointer({events,overflow:true}))
})
test('driver failure after midpoint is preserved, diagnostic only, no replay',async()=>{
  let calls=0,clean=false,seen=false
  const js=async source=>{
    new Function(source)
    if(source.includes('.pointer.read()'))return {events,trace:[]}
    if(source.includes('pointer?.stop'))clean=true
    return true
  }
  await assert.rejects(watchPointer({js,act:async()=>{calls++;throw Error('original trusted click failure')},
    note:(label,data)=>{if(label.includes('checkpoint trace'))seen=JSON.parse(data).confirmed},validate:()=>true}),/original trusted click failure/)
  assert.equal(calls,1);assert.ok(clean&&seen)
})
const end={current:true,ended:true,paused:true,isFinished:true,positionMs:0,error:false,overflow:false,
  trace:[{type:'ended',n:1,trusted:true,ended:true,seeking:false,sameOwner:true},
    {type:'write',n:2,sameOwner:true,after:{positionMs:0,isFinished:true},siblingsUnchanged:true,readbackMatches:true}]}
test('requires true end and exact zero checkpoint after end',()=>{
  validateEnd(end)
  for(const change of [{overflow:true},{positionMs:15},{current:false},{isFinished:false},{trace:end.trace.slice(0,1)},
     {trace:end.trace.map((e,i)=>i?e:{...e,trusted:false})},{trace:[...end.trace,{type:'playing',sameOwner:true,n:3}]}])
     assert.throws(()=>validateEnd({...end,...change}))
})
test('empty queue, same-owner explicit replay and no extra fetch remain mandatory',async()=>{
  async function run(queue,playing=1,hits=1){
    const actions=[]
    await verifyLifecycle({js:async code=>{new Function(code);return code.includes('trace:s.trace')?structuredClone(end):true},
      until:async code=>{new Function('return ('+code+')');return code.includes('currentTime<10')?playing:true},
      note:()=>{},readVault:async()=>({value:JSON.stringify({queue})}),clickStableNative:async(_,name)=>actions.push(name),
      read:async()=>({row:{positionMs:0,isFinished:true}}),mediaHits:()=>hits})
    assert.deepEqual(actions,['250-empty-queue','250-close-queue','250-explicit-replay'])
  }
  await run([]);await assert.rejects(run(['other']));await assert.rejects(run([],false));await assert.rejects(run([],1,2))
})
test('release observer forwards revocations and counts only original decoder source',()=>{
  let calls=0
  const raw=()=>calls++,ctx={window:{__KinoraNative250:{current:()=>true,a:Object.assign(new EventTarget(),{currentSrc:'blob:owned',isConnected:true,paused:false,hasAttribute:k=>k==='src'})}},URL:{revokeObjectURL:raw}}
  assert.ok(runInNewContext('('+watchRelease.toString()+')("blob:owned")',ctx))
  ctx.URL.revokeObjectURL('blob:another');ctx.URL.revokeObjectURL('blob:owned')
  assert.equal(calls,2);assert.equal(ctx.window.__release250.read().count,1)
  assert.equal(ctx.window.__release250.stop(),true);assert.equal(ctx.URL.revokeObjectURL,raw)
})
test('temporary layout shift fails even when release and click return to the original point',()=>{
  const moved={...events[0],kind:'layout',box:[815,895.46875,242,4],originalHit:'status'}
  assert.throws(()=>validatePointer({events:[...events.slice(0,4),moved,...events.slice(4)]}))
})
test('the active observer measures a real-event-shaped transient, records both hit locations and retires',async()=>{
  let moved=false,stopped=0
  const listeners={},changes=[],messages=[]
  const box=(left,top,width,height)=>({left,top,width,height})
  const row={textContent:'Seeking audio…',getBoundingClientRect:()=>box(600,910,500,33.1875),closest:()=>row}
  const bar={contains:()=>true,querySelectorAll:()=>moved?[row]:[],getBoundingClientRect:()=>box(0,810,1600,150)}
  const r={closest:()=>bar,getBoundingClientRect:()=>box(815,moved?895.46875:928.65625,242,4),
    valueAsNumber:15,hasPointerCapture:()=>false}
  const document={activeElement:r,elementFromPoint:(_,y)=>moved&&y===931?row:r,
    addEventListener:(type,cb,options)=>{listeners[type]=cb;options.signal.addEventListener('abort',()=>delete listeners[type])}}
  class Observer {constructor(fn){changes.push(fn)}observe(){}disconnect(){stopped++}}
  const ctx={window:{__KinoraNative250:{a:{paused:true,seeking:false},r,current:()=>true,trace:[]}},document,performance,
    AbortController,queueMicrotask,MutationObserver:Observer,ResizeObserver:Observer}
  const js=async source=>runInNewContext('(function(){'+source+'})()',ctx)
  const event=type=>listeners[type]({isTrusted:true,target:r,button:0,pointerId:1,...(type==='input'?{}:{clientX:936,clientY:931})})
  async function act(){
    event('pointerdown');event('input');moved=true;changes[0]();await Promise.resolve()
    moved=false;changes[0]();event('pointerup');event('click')
  }
  await assert.rejects(watchPointer({js,act,note:(_,json)=>messages.push(JSON.parse(json))}),/range moved/)
  const history=messages[0].events
  assert.equal(history.find(e=>e.kind==='layout').originalHit,'status')
  assert.equal(history.find(e=>e.kind==='input').xy,null)
  assert.equal(history.find(e=>e.kind==='click').actualHit,'range')
  assert.equal(stopped,2);assert.deepEqual(Object.keys(listeners),[])
})

test('retirement requires the original revoked URL and a detached, reset decoder',()=>{
  const a=Object.assign(new EventTarget(),{currentSrc:'blob:owned',isConnected:false,paused:true,readyState:0,networkState:0,
    hasAttribute:()=>false,srcObject:null,querySelector:()=>null,seeking:false,currentTime:0,duration:NaN})
  const ctx={window:{__KinoraNative250:{current:()=>true,a}},URL:{revokeObjectURL:()=>{}}}
  assert.ok(runInNewContext('('+watchRelease.toString()+')("blob:owned")',ctx))
  const read=()=>ctx.window.__release250.read()
  ctx.URL.revokeObjectURL('blob:other')
  assert.equal(read().count,0)
  ctx.URL.revokeObjectURL('blob:owned')
  assert.equal(read().count,1)
  assert.equal(read().reset,true,'WebKit may retain the original currentSrc after reset')
  for(const [key,value] of [['readyState',4],['networkState',1],['currentSrc','blob:other'],['srcObject',{}],['seeking',true],['currentTime',1],['duration',30]]){
    const old=a[key];a[key]=value;assert.equal(read().reset,false,key);a[key]=old
  }
  a.hasAttribute=()=>true
  assert.equal(read().reset,false,'a remaining src attribute is not retirement')
  a.hasAttribute=()=>false
  a.dispatchEvent(new Event('playing'))
  assert.equal(read().reset,false,'a retired decoder must not resume')
  assert.equal(ctx.window.__release250.stop(),true)
})

test('Blob retirement probe distinguishes readable bytes, revoked URL and invalid input',async()=>{
  assert.equal(typeof retirement.probeOwnedBlob,'function')
  const {webcrypto}=await import('node:crypto')
  const bytes=new TextEncoder().encode('authored fixture')
  const ctx={fetch:async()=>({ok:true,arrayBuffer:async()=>bytes.buffer}),crypto:webcrypto,Uint8Array}
  const probe=runInNewContext('('+retirement.probeOwnedBlob.toString()+')',ctx)
  const positive=await probe('blob:owned')
  assert.equal(positive.readable,true)
  assert.equal(positive.size,bytes.length)
  assert.match(positive.sha256,/^[a-f0-9]{64}$/)
  ctx.fetch=async()=>{throw TypeError('revoked')}
  assert.equal((await probe('blob:owned')).readable,false)
  assert.equal(await probe('https://example.invalid'),null)
  ctx.fetch=async()=>({ok:false})
  assert.equal(await probe('blob:owned'),null)
})
