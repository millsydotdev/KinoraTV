/** Deterministic DOM-model fixture. Not Chromium or visual qualification. */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { Window } from 'happy-dom'
const pin = Function(`return (${readFileSync(new URL('./slider_native_pin.js', import.meta.url),'utf8')})`)()
function fixture(which='kinora') {
  const window=new Window(),document=window.document
  const scope=which==='kinora'?'div':'section',title=which==='kinora'?'Selection controls':'Brightness',label='Brightness'
  document.body.innerHTML=`<main><div id="ancestor"><${scope} class="kp-card" id="scope"><h2>${title}</h2><div class="kp-slider"><label for="native">${label}</label><div class="kp-slider-control"><input type="range" id="native" min="0" max="100" value="40"></div></div></${scope}></div></main>`
  const section=document.querySelector('#scope'),wrapper=section.querySelector('.kp-slider'),track=wrapper.querySelector('.kp-slider-control'),node=track.querySelector('input')
  assert.equal(pin({key:'fixturePin',node,section,wrapper,track,which}),true)
  return {window,document,section,wrapper,track,node,owner:window.fixturePin}
}
function aba(node){const parent=node.parentNode,before=node.nextSibling;node.remove();parent.insertBefore(node,before)}

test('ordinary value, present ARIA value text, pressed CSS and unrelated scope mutations do not retire the exact native owner',()=>{
  const {document,node,track,owner}=fixture()
  node.value='45';node.setAttribute('aria-valuetext','45%');track.classList.add('is-pressed')
  const other=document.createElement('div');other.className='kp-card';other.innerHTML='<h2>Other controls</h2><input type="range">';document.body.append(other)
  assert.equal(owner.current(),true);assert.equal(owner.reason(),null)
})
test('connected duplicate scope and duplicate add/remove before synchronous takeRecords retire permanently',()=>{
  for(const transient of [false,true]){
    const {document,section,owner}=fixture();const duplicate=section.cloneNode(true)
    document.body.append(duplicate);if(transient)duplicate.remove()
    assert.equal(owner.current(),false);assert.match(owner.reason(),/matching-scope/)
    duplicate.remove();assert.equal(owner.current(),false)
  }
})
test('native duplicate and same exact owner/ancestor remove-reinsert are sticky, without waiting for observer callback',()=>{
  {
    const {track,node,owner}=fixture(),duplicate=node.cloneNode(true)
    track.append(duplicate);duplicate.remove();assert.equal(owner.current(),false);assert.match(owner.reason(),/native-duplicate/)
  }
  for(const kind of ['node','track','wrapper','section','ancestor']){
    const f=fixture(),ownerNode=kind==='ancestor'?f.document.querySelector('#ancestor'):f[kind]
    aba(ownerNode);assert.equal(ownerNode.isConnected,true)
    assert.equal(f.owner.current(),false,kind);assert.match(f.owner.reason(),/removed/,kind)
    assert.equal(f.owner.current(),false,kind)
  }
})
test('transient exact title and scope role loss remain retired after restoration',()=>{
  {const {section,owner}=fixture(),text=section.querySelector('h2').firstChild;text.data='Other';text.data='Selection controls';assert.equal(owner.current(),false);assert.match(owner.reason(),/title/)}
  {const {section,owner}=fixture();section.classList.remove('kp-card');section.classList.add('kp-card');assert.equal(owner.current(),false);assert.match(owner.reason(),/class/)}
  {const {node,owner}=fixture();node.type='text';node.type='range';assert.equal(owner.current(),false);assert.match(owner.reason(),/attribute/)}
})
test('official exact section title is independently checked, and distinct unrelated sections do not qualify',()=>{
  const {document,section,owner}=fixture('official')
  const other=document.createElement('section');other.innerHTML='<h2>Contrast</h2><input type="range">';document.body.append(other)
  assert.equal(owner.current(),true)
  const copy=section.cloneNode(true);document.body.append(copy);copy.remove()
  assert.equal(owner.current(),false);assert.match(owner.reason(),/matching-scope/)
})

test('Kinora comparison pin admits the source-owned Brightness label and rejects the everyday Subtitle opacity label',()=>{
  const {node,owner}=fixture('kinora')
  assert.equal(node.labels[0].textContent,'Brightness')
  assert.equal(owner.current(),true)
  const window=new Window(),document=window.document
  document.body.innerHTML='<main><div class="kp-card"><h2>Selection controls</h2><div class="kp-slider"><label for="native">Subtitle opacity</label><div class="kp-slider-control"><input type="range" id="native" min="0" max="100" value="40"></div></div></div></main>'
  const section=document.querySelector('.kp-card'),wrapper=section.querySelector('.kp-slider'),track=section.querySelector('.kp-slider-control'),wrongNode=track.querySelector('input')
  assert.equal(pin({key:'wrongLabelPin',node:wrongNode,section,wrapper,track,which:'kinora'}),false)
  assert.equal(Object.hasOwn(window,'wrongLabelPin'),false)
})

test('transient duplicates whose title/input are dismantled before the poll still retire via historical records',()=>{
  {const {document,section,owner}=fixture();const clone=section.cloneNode(true);document.body.append(clone);const h=clone.querySelector('h2');h.firstChild.data='Different';h.remove();clone.classList.remove('kp-card');clone.remove();assert.equal(owner.current(),false);assert.match(owner.reason(),/matching-scope/)}
  {const {track,node,owner}=fixture();const copy=node.cloneNode(true);track.append(copy);copy.type='text';copy.remove();assert.equal(owner.current(),false);assert.match(owner.reason(),/native-duplicate/)}
})
