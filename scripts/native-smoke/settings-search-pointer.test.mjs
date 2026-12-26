import assert from 'node:assert/strict'
import { test } from 'node:test'
import { actuateCurrentSettingsSearch, nativeSearchPointerBrowserScripts } from './settings-search-pointer.mjs'
const events = [
  {type:'pointerdown',trusted:true,owned:true,button:0,primary:true,pointerId:7,x:12,y:24},
  {type:'pointerup',trusted:true,owned:true,button:0,primary:true,pointerId:7,x:12,y:24},
  {type:'click',trusted:true,owned:true,button:0,primary:null,pointerId:null,x:12,y:24},
]
const fixture = (overrides = {}) => {
  let time = 0; const calls = []
  return {calls,args:{now:()=>time++,timeout:100,
    stable:async()=>{calls.push('stable');return {x:12,y:24}},
    hover:async()=>{calls.push('hover')},
    arm:async()=>{calls.push('arm');return true},
    press:async()=>{calls.push('press')},
    proof:async()=>{calls.push('proof');return events},
    cleanup:async()=>{calls.push('cleanup');return true},
    ...overrides,
  }}
}
test('a replaced node on hover requalifies before down; only one trusted actuation', async () => {
  const {calls,args}=fixture();let attempts=0
  args.arm=async()=>{calls.push('arm');return ++attempts===2}
  assert.deepEqual(await actuateCurrentSettingsSearch(args),events)
  assert.deepEqual(calls,['stable','hover','arm','stable','hover','arm','press','proof','cleanup'])
})
test('a refused or invalid real press cannot replay input', async () => {
  const f=fixture();f.args.proof=async()=>{f.calls.push('proof');return [{...events[0],trusted:false},...events.slice(1)]}
  await assert.rejects(actuateCurrentSettingsSearch(f.args),/owned trusted primary/)
  assert.deepEqual(f.calls,['stable','hover','arm','press','proof','cleanup'])
  const g=fixture();g.args.press=async()=>{g.calls.push('press');throw new Error('native action failed')}
  await assert.rejects(actuateCurrentSettingsSearch(g.args),/native action failed/)
  assert.deepEqual(g.calls,['stable','hover','arm','press','cleanup'])
})
test('a deadline cannot admit press after owner qualification',async()=>{
  const f=fixture();f.args.timeout=3
  await assert.rejects(actuateCurrentSettingsSearch(f.args),/admission deadline/)
  assert.ok(!f.calls.includes('press'))
  assert.equal(f.calls.at(-1),'cleanup')
})
test('browser admission scripts use actual DOM identity and trusted pointer evidence',()=>{
  const scripts=nativeSearchPointerBrowserScripts()
  assert.match(scripts.stable,/a\.element===b\.element/)
  assert.match(scripts.stable,/requestAnimationFrame/)
  assert.match(scripts.arm,/element\.addEventListener/)
  assert.match(scripts.arm,/event\.isTrusted/)
  assert.doesNotMatch(scripts.stable+scripts.arm,/\.focus\(|\.click\(/)
})

test('browser script does not admit identically positioned replacement until three frames own the same input',async()=>{
  class HTMLElement {
    parentElement=null
    getBoundingClientRect(){return {left:10,top:10,width:100,height:30,right:110,bottom:40}}
    closest(){return null}
    getAttribute(){return null}
    contains(node){return node===this}
  }
  class HTMLInputElement extends HTMLElement {
    isConnected=true;disabled=false;readOnly=false;value=''
    addEventListener(){}
  }
  const first=new HTMLInputElement(),replacement=new HTMLInputElement()
  let current=first,frameCount=0
  const window={},document={querySelectorAll:()=>[current],elementFromPoint:()=>current}
  const raf=callback=>setImmediate(()=>{frameCount++;if(frameCount===2)current=replacement;callback()})
  const script=nativeSearchPointerBrowserScripts()
  const names=['window','document','location','HTMLElement','HTMLInputElement','getComputedStyle','innerWidth','innerHeight','requestAnimationFrame','cancelAnimationFrame']
  const values=[window,document,{pathname:'/settings/privacy',search:''},HTMLElement,HTMLInputElement,()=>({display:'block',visibility:'visible',opacity:'1'}),1600,960,raf,clearImmediate]
  const execute=source=>Function(...names,'return function(){'+source+'}').apply(null,values)
  const point=await new Promise(resolve=>execute(script.stable)('input','/settings/privacy',true,1000,resolve))
  assert.deepEqual(point,{x:60,y:25})
  assert.equal(frameCount,4)
  assert.equal(window.__KinoraSettingsSearchNativeAdmission.element,replacement)
  current=new HTMLInputElement()
  assert.equal(execute(script.arm)('input','/settings/privacy',true,point),false)
  execute(script.cleanup)()
  assert.equal(window.__KinoraSettingsSearchNativeAdmission,undefined)
})

test('a displaced or unowned event fails after exactly one native actuation',async()=>{
  for(const event of [{...events[0],x:14},{...events[0],x:undefined},{...events[0],owned:false}]){
    const f=fixture();f.args.proof=async()=>{f.calls.push('proof');return [event,...events.slice(1)]}
    await assert.rejects(actuateCurrentSettingsSearch(f.args),/owned trusted primary/)
    assert.deepEqual(f.calls,['stable','hover','arm','press','proof','cleanup'])
  }
})
test('cleanup failure is fatal after success, never replaces earlier failure',async()=>{
  for(const cleanup of [async()=>false,async()=>{throw new Error('cleanup transport failure')}]){
    await assert.rejects(actuateCurrentSettingsSearch(fixture({cleanup}).args),/cleanup/)
    const original=new Error('original press failure')
    await assert.rejects(actuateCurrentSettingsSearch(fixture({cleanup,press:async()=>{throw original}}).args),
      error=>error===original)
  }
})
test('browser capture witnesses current route, unique connected enabled owner and actual coordinate hit at every event',async()=>{
  class HTMLElement {
    parentElement=null
    getBoundingClientRect(){return {left:10,top:10,width:100,height:30,right:110,bottom:40}}
    closest(){return null}
    getAttribute(){return null}
    contains(node){return node===this}
  }
  class HTMLInputElement extends HTMLElement {
    isConnected=true;disabled=false;readOnly=false;value=''
    listeners={}
    addEventListener(type,fn){this.listeners[type]=fn}
  }
  const input=new HTMLInputElement(),replacement=new HTMLInputElement()
  const browserLocation={pathname:'/settings/privacy',search:''}
  let matches=[input],hit=input
  const window={},document={querySelectorAll:()=>matches,elementFromPoint:()=>hit}
  const names=['window','document','location','HTMLElement','HTMLInputElement','getComputedStyle','innerWidth','innerHeight','requestAnimationFrame','cancelAnimationFrame']
  const values=[window,document,browserLocation,HTMLElement,HTMLInputElement,()=>({display:'block',visibility:'visible',opacity:'1'}),1600,960,setImmediate,clearImmediate]
  const scripts=nativeSearchPointerBrowserScripts(),execute=source=>Function(...names,'return function(){'+source+'}').apply(null,values)
  const point=await new Promise(resolve=>execute(scripts.stable)('input','/settings/privacy',true,1000,resolve))
  assert.equal(execute(scripts.arm)('input','/settings/privacy',true,point),true)
  const scenario=(change,undo)=>{
    const admitted=window.__KinoraSettingsSearchNativeAdmission
    admitted.events.length=0
    for(const type of ['pointerdown','pointerup','click']){
      change(type)
      input.listeners[type]({type,isTrusted:true,target:input,button:0,isPrimary:true,pointerId:7,clientX:60,clientY:25})
      undo()
    }
    return execute(scripts.proof)().map(e=>e.owned)
  }
  assert.deepEqual(scenario(()=>{},()=>{}),[true,true,true])
  assert.deepEqual(scenario(t=>{if(t==='pointerup')browserLocation.pathname='/other'},()=>{browserLocation.pathname='/settings/privacy'}),[true,false,true])
  assert.deepEqual(scenario(t=>{if(t==='click')matches=[input,replacement]},()=>{matches=[input]}),[true,true,false])
  assert.deepEqual(scenario(t=>{if(t==='pointerdown')input.isConnected=false},()=>{input.isConnected=true}),[false,true,true])
  assert.deepEqual(scenario(t=>{if(t==='pointerup')input.disabled=true},()=>{input.disabled=false}),[true,false,true])
  assert.deepEqual(scenario(t=>{if(t==='click')matches=[replacement]},()=>{matches=[input]}),[true,true,false])
  const admitted=window.__KinoraSettingsSearchNativeAdmission
  admitted.events.length=0
  document.elementFromPoint=x=>x===60?input:replacement
  input.listeners.click({type:'click',isTrusted:true,target:input,button:0,isPrimary:true,pointerId:7,clientX:61,clientY:25})
  assert.equal(execute(scripts.proof)()[0].owned,false)
  assert.equal(execute(scripts.cleanup)(),true)
})
