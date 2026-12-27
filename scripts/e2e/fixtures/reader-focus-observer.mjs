// Independent actual-DOM probe shared by Chromium and native WebDriver Reader
// operators. It observes exact Element identity and genuine keyboard events;
// no focus, key dispatch, tabindex mutation, or production helper is used.
export function installReaderFocusProbe(dialog) {
 if(!(dialog instanceof HTMLDialogElement)||!dialog.isConnected||!dialog.matches(':modal'))throw Error('Missing current native Reader top layer')
 if(window.__reader258TabAudit)throw Error('Reader Tab observer already installed')
 const sequential=()=>{
  // Independent enumeration of all descendants; current authored Reader
  // controls are ordinary buttons/inputs, explicit zero-tabindex regions and
  // canvas, links (if any), and the first native details summary.
  const elements=[...dialog.querySelectorAll('*')].filter(el=>{
   if(!(el instanceof HTMLElement)||el.closest('dialog[open]')!==dialog||el.matches(':disabled'))return false
   const summary=el.localName==='summary'&&el.parentElement?.localName==='details'&&el.parentElement.querySelector(':scope > summary')===el&&!el.hasAttribute('tabindex')
   const native=['button','input','select','textarea'].includes(el.localName)||
    ['a','area'].includes(el.localName)&&el.hasAttribute('href')||el.hasAttribute('tabindex')||el.isContentEditable||summary
   if(!native||el.tabIndex<0&&!summary||el.matches('input[type=hidden]'))return false
   for(let node=el;node&&node!==dialog;node=node.parentElement){
    const css=getComputedStyle(node)
    if(node.hidden||node.inert||node.getAttribute('aria-hidden')==='true'||css.display==='none'||['hidden','collapse'].includes(css.visibility))return false
    if(node.localName==='details'&&!node.open&&!node.querySelector(':scope > summary')?.contains(el))return false
   }
   return Array.from(el.getClientRects()).some(rect=>rect.width>0&&rect.height>0)
  })
  const rank=el=>el.tabIndex>0?el.tabIndex:Infinity
  return elements.sort((a,b)=>rank(a)-rank(b))
 }
 const nodes=sequential()
 const labels=nodes.map(el=>({tag:el.localName,role:el.getAttribute('role'),label:el.getAttribute('aria-label')||el.textContent?.trim().slice(0,80)||el.getAttribute('title')||'',tabIndex:el.tabIndex}))
 const events=[],focusEvents=[]
 let overflow=false
 const owns=target=>target instanceof Element&&dialog.contains(target)&&target.closest('dialog[open]')===dialog&&dialog.matches(':modal')
 const listener=event=>{
  if(events.length>=512){overflow=true;return}
  // Keep original native key labeling. Do not normalize or discard unknown
  // keydowns before the off-page assertion can identify their physical key.
  events.push({type:event.type,key:event.key,code:event.code,keyCode:event.keyCode,which:event.which,
   trusted:event.isTrusted,shift:event.shiftKey,ctrl:event.ctrlKey,alt:event.altKey,meta:event.metaKey,repeat:event.repeat,
   target:nodes.indexOf(event.target),active:nodes.indexOf(document.activeElement),owner:owns(event.target)})
 }
 const focusListener=event=>{
  if(focusEvents.length>=512){overflow=true;return}
  focusEvents.push({type:event.type,trusted:event.isTrusted,target:nodes.indexOf(event.target),
   related:nodes.indexOf(event.relatedTarget),active:nodes.indexOf(document.activeElement),owner:owns(event.target)})
 }
 document.addEventListener('keydown',listener,true)
 document.addEventListener('keyup',listener,true)
 document.addEventListener('focusin',focusListener,true)
 document.addEventListener('focusout',focusListener,true)
 const read=()=>{
  const actual=sequential(),current=document.activeElement
  return {labels,stable:dialog.isConnected&&dialog.matches(':modal')&&actual.length===nodes.length&&actual.every((el,index)=>el===nodes[index]),
   current:nodes.indexOf(current),owner:owns(current)&&current!==document.body,
   events:events.slice(),focusEvents:focusEvents.slice(),overflow}
 }
 window.__reader258TabAudit={read,dispose(){
  document.removeEventListener('keydown',listener,true)
  document.removeEventListener('keyup',listener,true)
  document.removeEventListener('focusin',focusListener,true)
  document.removeEventListener('focusout',focusListener,true)
  delete window.__reader258TabAudit
 }}
 return read()
}

export function readReaderFocusProbe(){return window.__reader258TabAudit?.read()??null}
export function disposeReaderFocusProbe(){window.__reader258TabAudit?.dispose()}

/**
 * Native WebKitGTK 2.52.6 translates Shift+physical Tab to ISO_Left_Tab.
 * Its key-value switch lacks that GDK symbol, so raw DOM key can be
 * Unidentified, but physical code Tab and Windows keyCode 9 are retained.
 * The alias is narrowly enabled only by the qualified Linux native driver.
 * Chromium still requires a literal raw Tab; trust is asserted independently.
 * https://github.com/WebKit/WebKit/blob/webkitgtk-2.52.6/Source/WebKit/Shared/gtk/WebKeyboardEventGtk.cpp
 */
export function isReaderTabKeydown(event,allowGtkShiftAlias=false){
 if(event?.type!=='keydown')return false
 if(event.key==='Tab')return true
 return allowGtkShiftAlias&&event.key==='Unidentified'&&event.code==='Tab'&&event.keyCode===9&&
  event.shift===true&&!event.ctrl&&!event.alt&&!event.meta&&!event.repeat
}

/** Run a full forward and reverse cycle starting at actual active identity.
 * Exactly N trusted keypresses each direction, no retry, no body exception.
 * Hard upper bound is a fixture sanity guard, not a widened interaction deadline.
 */
export async function auditReaderFocus({start,read,dispose,step,assert,allowGtkShiftAlias=false,onFailure}){
 let first=null,last=null,attempted=null
 const receipts=[]
 try{
  first=await start();last=first
  assert.ok(first&&first.stable&&first.owner&&first.current>=0&&!first.overflow,'Reader focus must start on an exact current eligible control')
  const count=first.labels.length
  assert.ok(count>=3&&count<=64,'Unexpected authored Reader eligible-control count: '+count)
  assert.deepEqual(first.events,[])
  assert.deepEqual(first.focusEvents,[])
  let current=first.current,events=0,rawCount=0,focusCount=0
  const cycles=[]
  for(const shift of [false,true]){
   const visited=[]
   for(let i=0;i<count;i++){
    const prior=current
    current=(prior+(shift?-1:1)+count)%count
    attempted={direction:shift?'reverse':'forward',step:i+1,prior,expected:current}
    await step(shift)
    const actual=await read();last=actual
    assert.ok(actual&&actual.stable&&actual.owner&&!actual.overflow,'Reader Tab owner/eligible identity changed or focus escaped')
    const raw=actual.events.slice(rawCount),focus=actual.focusEvents.slice(focusCount)
    receipts.push({...attempted,observed:actual.current,raw,focus})
    assert.equal(actual.current,current,'Reader real Tab did not reach the exact next eligible control (including wrap)')
    const tab=raw.filter(event=>isReaderTabKeydown(event,allowGtkShiftAlias))
    assert.equal(tab.length,1,'Expected exactly one trusted Tab keydown per real keypress: '+JSON.stringify(receipts.at(-1)))
    assert.equal(actual.events.filter(event=>isReaderTabKeydown(event,allowGtkShiftAlias)).length,++events)
    const key=tab[0]
    assert.deepEqual({trusted:key.trusted,shift:key.shift,ctrl:key.ctrl,alt:key.alt,meta:key.meta,repeat:key.repeat,
     code:key.code,keyCode:key.keyCode,target:key.target,active:key.active,owner:key.owner},
     {trusted:true,shift,ctrl:false,alt:false,meta:false,repeat:false,code:'Tab',keyCode:9,target:prior,active:prior,owner:true})
    assert.ok(raw.every(event=>event.trusted&&event.owner&&event.target>=0&&event.active>=0),'Untrusted or foreign raw Reader keyboard event')
    // A transient focusout activeElement may be body during normal event
    // delivery. Any actual focusin, however, must be the exact new control;
    // this never excuses a body/outside focus target or final active element.
    assert.ok(focus.filter(event=>event.type==='focusin').every(event=>
     event.trusted&&event.owner&&event.target===current&&event.active===current),'Reader focus entered a different or background control')
    rawCount=actual.events.length;focusCount=actual.focusEvents.length
    visited.push(current)
   }
   assert.equal(new Set(visited).size,count,'Full Reader Tab cycle must visit every admitted control')
   assert.equal(current,first.current,'Reader cycle must wrap exactly to the starting control')
   cycles.push({direction:shift?'reverse':'forward',visited})
  }
  return {eligible:first.labels,start:first.current,cycles,trustedKeydowns:events,bodyEscapes:0,
   rawKeyEvents:last.events,focusEvents:last.focusEvents,steps:receipts,allowGtkShiftAlias}
 }catch(error){
  // Retain the exact partial cycle before disposal; a failed observation
  // never becomes a pass or earns an extra physical keypress.
  if(onFailure){
   let final=last
   try{final=await read()??last}catch{}
   try{await onFailure({failure:String(error),first,attempted,steps:receipts,final,allowGtkShiftAlias})}catch{}
  }
  throw error
 }finally{await dispose()}
}
