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
 const events=[]
 const listener=event=>{
  if(event.key!=='Tab')return
  events.push({key:event.key,trusted:event.isTrusted,shift:event.shiftKey,target:nodes.indexOf(event.target),active:nodes.indexOf(document.activeElement),
   owner:dialog.contains(event.target)&&event.target.closest('dialog[open]')===dialog&&dialog.matches(':modal')})
 }
 document.addEventListener('keydown',listener,true)
 const read=()=>{
  const actual=sequential(),current=document.activeElement
  return {labels,stable:dialog.isConnected&&dialog.matches(':modal')&&actual.length===nodes.length&&actual.every((el,index)=>el===nodes[index]),
   current:nodes.indexOf(current),owner:dialog.contains(current)&&current.closest('dialog[open]')===dialog&&current!==document.body,
   events:events.slice()}
 }
 window.__reader258TabAudit={read,dispose(){document.removeEventListener('keydown',listener,true);delete window.__reader258TabAudit}}
 return read()
}

export function readReaderFocusProbe(){return window.__reader258TabAudit?.read()??null}
export function disposeReaderFocusProbe(){window.__reader258TabAudit?.dispose()}

/** Run a full forward and reverse cycle starting at actual active identity.
 * Exactly N trusted keypresses each direction, no retry, no body exception.
 * Hard upper bound is a fixture sanity guard, not a widened interaction deadline.
 */
export async function auditReaderFocus({start,read,dispose,step,assert}){
 try{
  const first=await start()
  assert.ok(first&&first.stable&&first.owner&&first.current>=0,'Reader focus must start on an exact current eligible control')
  const count=first.labels.length
  assert.ok(count>=3&&count<=64,'Unexpected authored Reader eligible-control count: '+count)
  assert.deepEqual(first.events,[])
  let current=first.current,events=0
  const cycles=[]
  for(const shift of [false,true]){
   const visited=[]
   for(let i=0;i<count;i++){
    const prior=current
    await step(shift)
    const actual=await read()
    current=(prior+(shift?-1:1)+count)%count
    assert.ok(actual&&actual.stable&&actual.owner,'Reader Tab owner/eligible identity changed or focus escaped')
    assert.equal(actual.current,current,'Reader real Tab did not reach the exact next eligible control (including wrap)')
    assert.equal(actual.events.length,++events,'Expected exactly one trusted Tab keydown per real keypress')
    assert.deepEqual(actual.events.at(-1),{key:'Tab',trusted:true,shift,target:prior,active:prior,owner:true})
    visited.push(current)
   }
   assert.equal(new Set(visited).size,count,'Full Reader Tab cycle must visit every admitted control')
   assert.equal(current,first.current,'Reader cycle must wrap exactly to the starting control')
   cycles.push({direction:shift?'reverse':'forward',visited})
  }
  return {eligible:first.labels,start:first.current,cycles,trustedKeydowns:events,bodyEscapes:0}
 }finally{await dispose()}
}
