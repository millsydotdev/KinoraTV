import assert from 'node:assert/strict'

function observe(){
  const s=window.__KinoraNative250,r=s.r,bar=r.closest('.audio-player-bar')
  if(!bar||s.pointer||!s.current()||!s.a.paused||s.a.seeking)return false
  const control=new AbortController(),events=[]
  const rect=el=>{const b=el.getBoundingClientRect();return [b.left,b.top,b.width,b.height]}
  const centre=([x,y,w,h])=>[Math.round(x+w/2),Math.round(y+h/2)]
  const point=centre(rect(r))
  const classify=e=>!e?'none':e===r?'range':e.closest?.('.audio-player-status-row')?'status':bar.contains(e)?'bar':'other'
  const hit=p=>classify(document.elementFromPoint(...p))
  let stopped=false,overflow=false,previous=null
  function sample(kind,event){
    if(stopped)return
    const box=rect(r),barRect=rect(bar)
    const status=[...bar.querySelectorAll('.audio-player-status-row')].map(e=>({
      rect:rect(e),seeking:e.textContent.includes('Seeking audio')}))
    const originalHit=hit(point),centreHit=hit(centre(box))
    const key=JSON.stringify([box,barRect,status,originalHit,centreHit])
    if(kind==='layout'&&previous===key)return
    previous=key
    if(events.length>=96){overflow=true;return}
    const xy=Number.isFinite(event?.clientX)&&Number.isFinite(event?.clientY)?[event.clientX,event.clientY]:null
    events.push({kind,ms:performance.now(),box,barRect,status,point,originalHit,centreHit,xy,
      actualHit:xy?hit(xy):null,target:event?classify(event.target):null,trusted:event?.isTrusted??null,
      id:event?.pointerId??null,button:event?.button??null,captured:event?.pointerId!=null&&r.hasPointerCapture(event.pointerId),
      same:s.current(),paused:s.a.paused,value:r.valueAsNumber,focus:document.activeElement===r,n:s.trace.length})
  }
  const layout=new MutationObserver(()=>sample('layout')),size=new ResizeObserver(()=>sample('layout'))
  s.pointer={sample,read:()=>({events,overflow}),stop(){stopped=true;control.abort();layout.disconnect();size.disconnect()}}
  for(const type of ['pointerdown','input','pointerup','click','pointercancel']){
    document.addEventListener(type,e=>{sample(type,e);queueMicrotask(()=>sample(type+'-after'))},
      {capture:true,passive:true,signal:control.signal})
  }
  layout.observe(bar,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['class','style']})
  size.observe(bar);size.observe(r);sample('before')
  return true
}

export function validatePointer({events,overflow}){
  assert.ok(!overflow&&events.length>0&&events.length<=96)
  const one=kind=>{const rows=events.filter(e=>e.kind===kind);assert.equal(rows.length,1,kind);return rows[0]}
  const [before,down,input,up,click,after]=['before','pointerdown','input','pointerup','click','settled'].map(one)
  assert.ok(!events.some(e=>e.kind==='pointercancel'))
  const ix=e=>events.indexOf(e)
  assert.ok(ix(before)<ix(down)&&ix(down)<ix(up)&&ix(up)<ix(click)&&ix(click)<ix(after))
  assert.ok(ix(down)<ix(input)&&input.value===15)
  assert.ok([down,input,up,click].every(e=>e.trusted===true&&e.target==='range'))
  assert.ok(down.id!=null&&down.id===up.id)
  for(const e of [down,up,click])assert.ok(e.actualHit==='range'&&e.button===0&&e.xy?.length===2&&e.xy.every((x,i)=>Math.abs(x-before.point[i])<=1))
  for(const e of events)assert.ok(e.same&&e.paused&&e.originalHit==='range'&&e.centreHit==='range'&&
    e.box.length===4&&e.box.every((x,i)=>Math.abs(x-before.box[i])<=.25),'range moved or original point lost')
  for(const e of [down,input,up,click])assert.ok(ix(one(e.kind+'-after'))>ix(e))
}

export async function watchPointer({js,act,note,validate,baseline}){
  let original
  try{
    assert.equal(await js('return ('+observe.toString()+')()'),true)
    try{await act()}catch(error){original=error}
    await new Promise(resolve=>setTimeout(resolve,400))
    const receipt=await js("const s=window.__KinoraNative250;s.pointer.sample('settled');return {...s.pointer.read(),trace:s.trace,traceError:s.error||s.overflow}")
    note('250 independent pointer geometry',JSON.stringify(receipt))
    if(original){
      let confirmed=false
      try{if(!receipt.traceError)confirmed=!!validate(receipt.trace,baseline,{minTarget:15,maxTarget:15})}catch{}
      note('250 failed action, checkpoint trace only',JSON.stringify({confirmed,actionPassed:false}))
      throw original
    }
    validatePointer(receipt)
  }catch(error){original??=error;throw original}
  finally{
    try{assert.equal(await js('window.__KinoraNative250?.pointer?.stop();return true'),true)}
    catch(error){if(!original)throw error;note('250 pointer cleanup failed',error.name)}
  }
}

export function validateEnd({trace,error,overflow,positionMs,isFinished,ended,paused,current}){
  assert.ok(current&&ended&&paused&&isFinished===true&&positionMs===0&&!error&&!overflow)
  assert.ok(trace.length<=128&&trace.every((e,i)=>e.sameOwner===true&&e.n===i+1&&!e.error))
  const ends=trace.filter(e=>e.type==='ended')
  assert.ok(ends.length===1&&ends[0].trusted&&ends[0].ended&&!ends[0].seeking)
  const tail=trace.slice(ends[0].n)
  assert.ok(!tail.some(e=>['playing','seeking','seeked'].includes(e.type)))
  const writes=tail.filter(e=>e.type==='write')
  assert.ok(writes.length===1&&writes[0].readbackMatches&&writes[0].siblingsUnchanged&&
    writes[0].after?.positionMs===0&&writes[0].after?.isFinished===true)
  assert.ok(!trace.slice(0,ends[0].n).some(e=>e.type==='write'&&e.after?.isFinished))
}

export async function verifyLifecycle({js,until,note,readVault,clickStableNative,read,mediaHits,attachedSrc}){
  const vault=async()=>{
    const result=await readVault()
    assert.equal(result.error,undefined)
    assert.deepEqual(JSON.parse(result.value).queue,[])
  }
  const sameEnded="(()=>{const s=window.__KinoraNative250;return s.current()&&s.a.ended&&s.a.paused&&!s.a.error&&document.querySelector('.audio-player-bar [aria-label=\"Play audio\"]')&&[...document.querySelectorAll('video')].every(v=>v.paused)})()"
  await vault()
  assert.ok(await until(sameEnded,40000),'natural end on the same paused audio owner')
  await new Promise(resolve=>setTimeout(resolve,550))
  const saved=await read()
  const end=await js('const s=window.__KinoraNative250;return {trace:s.trace,current:s.current(),paused:s.a.paused,ended:s.a.ended,error:s.error||!!s.a.error,overflow:s.overflow}')
  Object.assign(end,{positionMs:saved.row?.positionMs,isFinished:saved.row?.isFinished})
  note('250 natural end',JSON.stringify(end))
  validateEnd(end)
  await vault()
  const queue='.audio-player-bar button[aria-label="Audio queue"]'
  await clickStableNative(queue,'250-empty-queue')
  assert.ok(await until("(()=>{const q=document.querySelector('.audio-queue-title');return q?.getClientRects().length&&q.textContent.trim()==='Up Next (0)'&&q.closest('[aria-label=\"Audio Queue\"]')?.innerText.includes('Queue is empty.')})()"))
  await clickStableNative(queue,'250-close-queue')
  assert.ok(await until("!document.querySelector('.audio-queue-title')"))
  assert.ok(await js('return '+sameEnded))
  assert.ok(await js('return window.__KinoraNative250.reset()'))
  await clickStableNative('.audio-player-bar button[aria-label="Play audio"]','250-explicit-replay')
  const replay=await until("(()=>{const s=window.__KinoraNative250;return s.current()&&!s.a.paused&&s.a.currentTime>.1&&s.a.currentTime<10&&s.trace.some(e=>e.type==='playing'&&e.trusted&&e.sameOwner)?s.a.currentTime:null})()",8000)
  assert.ok(Number.isFinite(replay)&&replay>.1&&replay<10)
  assert.ok(await until("(()=>{const s=window.__KinoraNative250;return s.current()&&!s.error&&!s.overflow&&!s.a.paused&&!s.a.error&&s.a.currentTime>"+(replay+.25)+"&&s.trace.some(e=>e.trusted&&e.sameOwner&&e.type==='timeupdate'&&e.time>"+(replay+.25)+")})()",5000))
  assert.equal(mediaHits(),1)
  note('250 empty vault, visible queue and explicit replay',JSON.stringify({replay,queueLength:0}))
  assert.ok(await js("const s=window.__KinoraNative250;return s.current()&&s.a.currentSrc===arguments[0]&&s.revocations===0",attachedSrc))
}

export function watchRelease(src){
  const s=window.__KinoraNative250
  if(!s?.current()||s.a.currentSrc!==src||window.__release250)return false
  const raw=URL.revokeObjectURL
  s.revocations=0
  let resumed=false
  const types=['playing','seeking','seeked','timeupdate']
  const observe=e=>{
    if(s.revocations>0&&(e.type!=='timeupdate'||s.a.currentTime>0))resumed=true
  }
  for(const type of types)s.a.addEventListener(type,observe)
  function revoke(value){
    const result=Reflect.apply(raw,this,arguments)
    if(value===src)s.revocations++
    return result
  }
  URL.revokeObjectURL=revoke
  window.__release250={
    // WebKitGTK can retain currentSrc after load() and detachment. Require
    // the original decoder's actual reset states and reject a different URL.
    read:()=>({count:s.revocations,detached:!s.a.isConnected,paused:s.a.paused,
      reset:!resumed&&!s.a.hasAttribute('src')&&s.a.srcObject===null&&s.a.querySelector('source')===null&&
        !s.a.seeking&&s.a.currentTime===0&&!Number.isFinite(s.a.duration)&&s.a.readyState===0&&s.a.networkState===0&&
        (!s.a.currentSrc||s.a.currentSrc===src)}),
    stop(){
      for(const type of types)s.a.removeEventListener(type,observe)
      if(URL.revokeObjectURL!==revoke)return false
      URL.revokeObjectURL=raw;delete window.__release250;return URL.revokeObjectURL===raw
    }
  }
  return URL.revokeObjectURL===revoke
}

// A successful read before retirement controls for CSP and Blob URL support.
// Only a failed fetch after the exact revocation counts as inaccessible.
export async function probeOwnedBlob(src){
  if(typeof src!=='string'||!src.startsWith('blob:'))return null
  let response
  try{response=await fetch(src)}catch{return {readable:false}}
  if(!response.ok)return null
  const bytes=await response.arrayBuffer()
  const digest=await crypto.subtle.digest('SHA-256',bytes)
  return {readable:true,size:bytes.byteLength,sha256:Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('')}
}
