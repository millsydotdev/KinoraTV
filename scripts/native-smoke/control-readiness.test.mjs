import assert from 'node:assert/strict'
import {test} from 'node:test'
import {Window} from 'happy-dom'
import {ownedControlReadySource,nativeControlActionableSource,sourceRefreshPreferenceReceiptSource} from './control-readiness.mjs'
test('090 authored feed region can mount before exact retry control; only the one enabled owned episode advances',async()=>{
  const window=new Window(),document=window.document
  try{
    document.body.innerHTML='<dialog open><div class="podcast-feed-modal"><div aria-label="Podcast Episodes"></div></div></dialog>'
    const feed='dialog[open]:has(.podcast-feed-modal)',selector=feed+' button[aria-label="Download Owned retry 090"]'
    const ready=()=>Function('document','return '+ownedControlReadySource(selector,null,'Owned retry 090'))(document)
    assert.ok(document.querySelector(feed+' [aria-label="Podcast Episodes"]'))
    assert.equal(ready(),false,'region alone must never admit a WebDriver click')
    const region=document.querySelector('[aria-label="Podcast Episodes"]')
    region.innerHTML='<div class="podcast-episode-card"><h3 class="podcast-episode-title">Another episode</h3><button aria-label="Download Owned retry 090">Download</button></div>'
    assert.equal(ready(),false,'same label on wrong owner')
    region.querySelector('h3').textContent='Owned retry 090'
    const button=region.querySelector('button');button.disabled=true
    assert.equal(ready(),false)
    button.disabled=false;button.setAttribute('aria-disabled','true');assert.equal(ready(),false)
    button.removeAttribute('aria-disabled');assert.equal(ready(),true)
    region.append(region.firstElementChild.cloneNode(true));assert.equal(ready(),false,'ambiguous control')
    region.lastElementChild.remove();assert.equal(ready(),true)
    document.querySelector('dialog').removeAttribute('open');assert.equal(ready(),false,'closed former owner')
  }finally{await window.happyDOM.abort()}
})
test('090 exact Library launcher text and one mounted receiver are required',async()=>{
  const window=new Window(),document=window.document
  try{
    document.body.innerHTML='<header class="header-page-actions"><button>View Downloads</button></header>'
    const ready=()=>Function('document','return '+ownedControlReadySource('.header-page-actions > button','Downloads'))(document)
    assert.equal(ready(),false)
    document.querySelector('button').textContent='Downloads';assert.equal(ready(),true)
    document.querySelector('button').disabled=true;assert.equal(ready(),false)
  }finally{await window.happyDOM.abort()}
})
test('250 exact native enabled audio range needs explicit admission; ordinary controls retain their contract',async()=>{
  const window=new Window(),document=window.document
  try{
    document.body.innerHTML='<aside class="audio-player-bar" aria-label="Audio Playback Bar"><input type="range" data-native-range-keys="true" aria-label="Seek audio position"><button>Play</button><div role="slider" aria-label="Seek audio position"></div></aside>'
    const bar=document.querySelector('aside'),range=bar.querySelector('input'),button=bar.querySelector('button'),fake=bar.querySelector('div')
    const ready=(element,options={})=>Function('element','options','return ('+nativeControlActionableSource+')(element,options)')(element,options)
    assert.equal(ready(button),true)
    assert.equal(ready(button,{nativeRange:true}),false)
    assert.equal(ready(range),false)
    assert.equal(ready(range,{nativeRange:'true'}),false)
    assert.equal(ready(range,{nativeRange:true}),true)
    assert.equal(ready(fake,{nativeRange:true}),false)
    range.disabled=true;assert.equal(ready(range,{nativeRange:true}),false);range.disabled=false
    range.setAttribute('aria-disabled','true');assert.equal(ready(range,{nativeRange:true}),false);range.removeAttribute('aria-disabled')
    bar.setAttribute('inert','');assert.equal(ready(range,{nativeRange:true}),false);bar.removeAttribute('inert')
    bar.hidden=true;assert.equal(ready(range,{nativeRange:true}),false);bar.hidden=false
    range.removeAttribute('data-native-range-keys');assert.equal(ready(range,{nativeRange:true}),false);range.setAttribute('data-native-range-keys','true')
    bar.setAttribute('aria-label','Other player');assert.equal(ready(range,{nativeRange:true}),false);bar.setAttribute('aria-label','Audio Playback Bar')
    range.setAttribute('aria-label','Volume');assert.equal(ready(range,{nativeRange:true}),false);range.setAttribute('aria-label','Seek audio position')
    assert.equal(ready(range,{nativeRange:true}),true)
  }finally{await window.happyDOM.abort()}
})
test('091 only the exact Sources refresh schedule select gets explicit native admission',async()=>{
  const window=new Window(),document=window.document
  try{
    document.body.innerHTML='<select aria-label="Automatic refresh schedule"><option value="manual">Manual only</option></select><select aria-label="Other schedule"></select><button>Save</button>'
    const schedule=document.querySelector('[aria-label="Automatic refresh schedule"]'),other=document.querySelector('[aria-label="Other schedule"]'),button=document.querySelector('button')
    const ready=(element,options={})=>Function('element','options','return ('+nativeControlActionableSource+')(element,options)')(element,options)
    assert.equal(ready(schedule),false,'native select stays refused without an explicit per-call admission')
    assert.equal(ready(schedule,{nativeRefreshSelect:true}),false,'the exact /settings/sources route remains required')
    assert.equal(ready(schedule,{nativeRefreshSelect:true,route:'/settings'}),false,'other Settings routes cannot admit the select')
    assert.equal(ready(other,{nativeRefreshSelect:true,route:'/settings/sources'}),false,'the opt-in cannot admit another select')
    assert.equal(ready(button,{nativeRefreshSelect:true,route:'/settings/sources'}),true,'ordinary buttons retain their contract')
    assert.equal(ready(schedule,{nativeRefreshSelect:'true',route:'/settings/sources'}),false,'admission is boolean and explicit')
    assert.equal(ready(schedule,{nativeRefreshSelect:true,route:'/settings/sources'}),true)
    schedule.disabled=true;assert.equal(ready(schedule,{nativeRefreshSelect:true,route:'/settings/sources'}),false)
    schedule.disabled=false;schedule.setAttribute('aria-disabled','true');assert.equal(ready(schedule,{nativeRefreshSelect:true,route:'/settings/sources'}),false)
    schedule.removeAttribute('aria-disabled');schedule.closest('body').setAttribute('inert','');assert.equal(ready(schedule,{nativeRefreshSelect:true,route:'/settings/sources'}),false)
  }finally{await window.happyDOM.abort()}
})
test('091 preference receipt waits for the visible control, active store and exact profile storage to agree',()=>{
  const receipt=(control,store,persisted)=>Function('control','store','persisted','return ('+sourceRefreshPreferenceReceiptSource+')(control,store,persisted)')(control,store,persisted)
  assert.equal(receipt('manual','automatic','manual'),null)
  assert.equal(receipt('manual','manual','automatic'),null)
  assert.equal(receipt('automatic','manual','manual'),null)
  assert.equal(receipt('manual','manual',null),null)
  assert.deepEqual(receipt('manual','manual','manual'),{controlMatches:true,storeMatches:true,persistedMatches:true})
})
