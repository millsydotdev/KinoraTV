import assert from 'node:assert/strict'
import {test} from 'node:test'
import {Window} from 'happy-dom'
import {ownedControlReadySource} from './control-readiness.mjs'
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
