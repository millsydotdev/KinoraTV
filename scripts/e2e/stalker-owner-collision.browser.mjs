#!/usr/bin/env node
// Actual browser UI + authored loopback HTTP + explicit native-shaped IPC emulator.
// Native Rust provider and desktop decoder remain DIFFERENT acceptance gates.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { execFileSync } from 'node:child_process'
import { readFile,mkdir,writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'
const root=path.resolve(process.env.REPO||'.'), origin=new URL(process.env.KINORA_ORIGIN), out=process.env.KINORA_E2E_EVIDENCE_DIR
assert.equal(origin.hostname,'127.0.0.1');assert.equal(origin.protocol,'http:');assert.equal(origin.pathname+origin.search+origin.hash,'/');assert.ok(out)
const sha=b=>createHash('sha256').update(b).digest('hex')
const git=(...a)=>execFileSync('git',a,{cwd:root}).toString().trim()
const head=git('rev-parse','HEAD');assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA);assert.equal(git('status','--porcelain','--untracked-files=no'),'')
const index=await readFile(path.join(root,'dist/index.html'));assert.equal(sha(Buffer.from(await (await fetch(origin,{redirect:'error'})).arrayBuffer())),sha(index))
const version=JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).version
// Explicit art-only qualification: no substitute clip, player admission or decoder claim.
const artOnly=process.env.KINORA_STALKER_ART_ONLY==='1'
const alpha=artOnly?null:await readFile(process.env.KINORA_079_CLIP_ALPHA)
if(!artOnly)assert.equal(sha(alpha),'e0f70a6b8fb783a1bdd15f6cd8563c08f5f3aa9ea8613c2be2d8df9bae86f7d0')
const lab=artOnly?null:await readFile(path.join(root,'src/components/prism-controls/assets/lab-motion-owned.webm'))
if(!artOnly)assert.equal(sha(lab),'378f197f641c5b6fc0163e8c69ba8c4147f726da4e6063236a2f4945d6f5e93b')
// Existing authored PNG fixtures from maintained native Stalker test. Not third-party artwork.
const artA=Buffer.from([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,1,0,0,0,1,8,2,0,0,0,144,119,83,222,0,0,0,12,73,68,65,84,120,156,99,184,196,192,0,0,2,122,0,211,172,223,223,69,0,0,0,0,73,69,78,68,174,66,96,130])
const artB=Buffer.from([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,1,0,0,0,1,8,2,0,0,0,144,119,83,222,0,0,0,12,73,68,65,84,120,156,99,96,184,195,0,0,1,188,0,221,169,56,202,61,0,0,0,0,73,69,78,68,174,66,96,130])
const report={head,tree:git('rev-parse','HEAD^{tree}'),index:sha(index),scope:artOnly?'imported-poster-and-hero-only':'full-owner-collision',nativeIPCEmulated:true,browserDecoderRequired:!artOnly,nativeDecoderVerified:false,providerProtocolVerified:false,observations:[],failures:[]}
const raw='same',hex=Buffer.from(raw).toString('hex')
const req=createRequire(process.env.PW_REQUIRE),{chromium}=req('playwright-core')
const only=Number(process.env.KINORA_STALKER_WIDTH||0);assert.ok([0,1440,390].includes(only))
await mkdir(out,{recursive:true})
const startPortal=async (label,poster,clip,dim)=>{
 const hits=[];let partial=false
 const server=createServer((r,s)=>{
  const p=new URL(r.url,'http://127.0.0.1').pathname
  hits.push({path:p,method:r.method})
  if(r.method!=='GET'){s.writeHead(405).end();return}
  if(p==='/catalogue'){s.writeHead(partial?503:200,{'Content-Type':'application/json'}).end(JSON.stringify(partial?{error:'partial'}:{label,raw}));return}
  if(p==='/secret-token-poster-'+label||p==='/logo'){s.writeHead(200,{'Content-Type':'image/png'}).end(poster);return}
  if(p==='/vod'||p==='/live'){if(!clip){s.writeHead(503).end();return} s.writeHead(200,{'Content-Type':'video/webm'}).end(clip);return}
  s.writeHead(404).end()
 })
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
 return {label,poster,clip,dim,hits,server,base:'http://127.0.0.1:'+server.address().port,partial:v=>partial=v}
}
const onclose=s=>new Promise(resolve=>s.close(resolve))
// Shared DOM receipt predicate. Ambient duplicates, hidden/loading/wrong-owner mains
// and offscreen/clipped/transparent images must not qualify as visible artwork.
function ownerCardGeometry({href,title}){
 // Offscreen content-visibility:auto can skip innerText/layout. Exact
 // accessible link identity plus exact authored title DOM text are stable
 // before layout; they are not yet a visible primary artwork receipt.
 const owners=[...document.querySelectorAll('a[href]')].filter(a=>a.getAttribute('href')===href&&
  (a.getAttribute('aria-label')===title||a.getAttribute('aria-label')?.startsWith(title+', '))&&
  a.querySelector('.streaming-card-title')?.textContent===title)
 if(owners.length!==1)return null
 const card=owners[0],rail=card.closest('.streaming-rail-track'),section=rail?.closest('.streaming-rail-wrap')
 if(!rail||!section?.getAttribute('aria-label')?.startsWith('Stalker Portal On-Demand ('))return null
 const rect=el=>{const r=el.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}}
 const sectionRect=rect(section)
 const laidOut=card.checkVisibility({contentVisibilityAuto:true})
 const c=rect(card),r=rect(rail),main=card.querySelector('img.is-loaded:not(.art-ambient-blur)')
 const x=Math.max(0,Math.min(c.right,r.right,innerWidth)-Math.max(c.left,r.left,0))
 const y=Math.max(0,Math.min(c.bottom,r.bottom,innerHeight)-Math.max(c.top,r.top,0))
 return {path:location.pathname,stored:localStorage.getItem('kinora.last_session.v1'),skeleton:document.querySelectorAll('.route-skeleton').length,
  card:c,rail:r,section:sectionRect,laidOut,viewport:[innerWidth,innerHeight],windowY:window.scrollY,railX:rail.scrollLeft,railWidth:rail.clientWidth,railScrollWidth:rail.scrollWidth,
  visibleX:laidOut?x:0,visibleY:laidOut?y:0,main:main?{rect:rect(main),natural:[main.naturalWidth,main.naturalHeight],opacity:Number(getComputedStyle(main).opacity)}:null}
}
function ownedArtworkPaintReceipt({kind,href,title,expected,pin}){
 const owners=kind==='hero'?[...document.querySelectorAll('[data-tour="home-featured"]')]:
  [...document.querySelectorAll('a[href]')].filter(a=>a.getAttribute('href')===href)
 if(owners.length!==1)return null
 const owner=owners[0]
 if(kind==='hero'){
  if(owner.querySelector('#hero-title')?.textContent!==title||[...owner.querySelectorAll('a')].filter(a=>a.getAttribute('href')===href&&a.textContent?.includes('Watch Now')).length!==1||owner.querySelector('[aria-label="More Info"]'))return null
 }else if(!owner.innerText.includes(title))return null
 const art=kind==='hero'?[...owner.querySelectorAll('.home-hero-art-layer > .home-hero-art')]:[owner]
 if(art.length!==1)return null
 const main=[...art[0].querySelectorAll('img.is-loaded:not(.art-ambient-blur)')]
 if(main.length!==1)return null
 const img=main[0]
 if(!img.complete||img.naturalWidth!==1||img.naturalHeight!==1||img.currentSrc!==expected||img.closest('.art')?.classList.contains('is-loading'))return null
 let publicationPaint=null
 if(pin){
  const browserReceipt=window.stalkerFixturePosterReceipts?.findLast(row=>row.ownerId===pin.ownerId&&row.publication===pin.publication&&row.itemId===pin.itemId&&row.role==='poster')
  const born=window.stalkerFixtureImageBirth?.get(img)
  // Same old data URI alone cannot prove this publication. The actual
  // primary element must have mounted after the exact receipt was delivered
  // to the renderer. These observation-only hooks never modify app state.
  if(!browserReceipt||!Number.isInteger(born)||born<=browserReceipt.serial)return null
  publicationPaint={publication:pin.publication,browserReceiptSerial:browserReceipt.serial,imageBirthSerial:born}
 }
 const rect=img.getBoundingClientRect()
 let left=Math.max(0,rect.left),top=Math.max(0,rect.top),right=Math.min(innerWidth,rect.right),bottom=Math.min(innerHeight,rect.bottom),opacity=1
 if(rect.width<=0||rect.height<=0)return null
 for(let el=img;el;el=el.parentElement){
  const style=getComputedStyle(el)
  if(style.display==='none'||style.visibility!=='visible'||style.contentVisibility==='hidden'||style.maskImage!=='none'||style.clipPath!=='none'||style.filter!=='none'||el.hidden)return null
  opacity*=Number(style.opacity)
  if(!Number.isFinite(opacity)||opacity<.95)return null
  if(el!==img){
   const b=el.getBoundingClientRect(),clipX=/^(hidden|clip|scroll|auto)$/.test(style.overflowX),clipY=/^(hidden|clip|scroll|auto)$/.test(style.overflowY)
   if(clipX){left=Math.max(left,b.left+el.clientLeft);right=Math.min(right,b.left+el.clientLeft+el.clientWidth)}
   if(clipY){top=Math.max(top,b.top+el.clientTop);bottom=Math.min(bottom,b.top+el.clientTop+el.clientHeight)}
  }
 }
 if(right-left<16||bottom-top<16)return null
 return {kind,href,title,opacity,rect:{left:rect.left,top:rect.top,width:rect.width,height:rect.height},visible:{left,top,right,bottom},natural:[img.naturalWidth,img.naturalHeight],publicationPaint}
}

const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM,headless:true,args:['--mute-audio','--disable-dev-shm-usage']})
try{
 if(artOnly){
  // Separate authored DOM receipt regression, not a product/browser artwork verdict.
  const proof=await browser.newPage({viewport:{width:640,height:400}})
  try{
   const expected='data:image/png;base64,'+artA.toString('base64'),wrong='data:image/png;base64,'+artB.toString('base64')
   const fixture={kind:'card',href:'/watch/fixture',title:'Authored predicate fixture',expected}
   const image=(src,classes='is-loaded',style='')=>'<img src="'+src+'" class="'+classes+'" style="width:72px;height:72px;'+style+'">'
   const check=async(label,markup,pass)=>{
    await proof.setContent('<a href="/watch/fixture">Authored predicate fixture<div class="art" style="width:100px;height:90px">'+markup+'</div></a>')
    await proof.waitForFunction(()=>[...document.images].every(i=>i.complete))
    assert.equal(Boolean(await proof.evaluate(ownedArtworkPaintReceipt,fixture)),pass,label)
    return {label,expected:pass,actual:pass}
   }
   report.paintPredicateFixtures=[
    await check('ambient-only exact bytes',image(expected,'art-ambient-blur'),false),
    await check('wrong main with exact ambient',image(wrong)+image(expected,'art-ambient-blur'),false),
    await check('loading main exact bytes',image(expected,''),false),
    await check('transparent main exact bytes',image(expected,'is-loaded','opacity:0'),false),
    await check('hidden ancestor exact bytes','<div style="display:none">'+image(expected)+'</div>',false),
    await check('duplicate loaded main exact bytes',image(expected)+image(expected),false),
    await check('masked main exact bytes',image(expected,'is-loaded','clip-path:inset(100%)'),false),
    await check('visible unique loaded exact main',image(expected)+image(expected,'art-ambient-blur','display:none'),true),
   ]
   const pin={ownerId:'authored-owner',publication:2,itemId:'same'}
   await proof.evaluate(({pin})=>{
    const img=document.querySelector('img.is-loaded:not(.art-ambient-blur)')
    let serial=0
    window.stalkerFixturePosterReceipts=[]
    window.stalkerFixtureImageBirth=new WeakMap()
    const observeImage=image=>{if(!window.stalkerFixtureImageBirth.has(image))window.stalkerFixtureImageBirth.set(image,++serial)}
    const observeRecords=records=>{
     for(const record of records)for(const node of record.addedNodes)if(node instanceof Element){
      if(node instanceof HTMLImageElement)observeImage(node)
      for(const image of node.querySelectorAll('img'))observeImage(image)
     }
    }
    const observer=new MutationObserver(observeRecords)
    observer.observe(document,{childList:true,subtree:true})
    observeImage(img)
    const preReceipt=img.cloneNode(true)
    img.replaceWith(preReceipt)
    // The pre-receipt insertion is still pending in this same JS task;
    // drain the actual queued mutation through the same observer logic.
    const queued=observer.takeRecords()
    if(!queued.length)throw Error('Missing authored pre-receipt insertion record')
    observeRecords(queued)
    window.stalkerFixturePosterReceipts.push({...pin,role:'poster',serial:++serial})
    window.stalkerFixtureProofPreReceipt=preReceipt
   },{pin})
   await proof.waitForFunction(()=>document.querySelector('img.is-loaded:not(.art-ambient-blur)')?.complete===true)
   const stale=await proof.evaluate(ownedArtworkPaintReceipt,{...fixture,pin})
   assert.equal(stale,null,'Identical bytes in the actual queued pre-receipt primary cannot qualify the new publication')
   report.paintPredicateFixtures.push({label:'actual queued pre-receipt insertion with same bytes',expected:false,actual:false})
   await proof.evaluate(()=>{
    const prior=window.stalkerFixtureProofPreReceipt
    const distinct=prior.cloneNode(true)
    prior.replaceWith(distinct)
    if(prior.isConnected||!distinct.isConnected||prior===distinct)throw Error('Expected distinct authored post-receipt image insertion')
   })
   const current=await (await proof.waitForFunction(ownedArtworkPaintReceipt,{...fixture,pin})).jsonValue()
   assert.deepEqual(current?.publicationPaint,{publication:2,browserReceiptSerial:3,imageBirthSerial:4})
   report.paintPredicateFixtures.push({label:'actual distinct post-receipt image insertion with same bytes',expected:true,actual:true})
  }finally{await proof.close()}
 }
 for(const [w,h] of [[1440,900],[390,844]].filter(([x])=>!only||x===only)){
  const A=await startPortal('A',artA,alpha,[640,360]),B=await startPortal('B',artB,lab,[340,180]),portals=[A,B]
  const ctx=await browser.newContext({viewport:{width:w,height:h},hasTouch:w===390,reducedMotion:'reduce',serviceWorkers:'block'})
  const page=await ctx.newPage();page.setDefaultTimeout(12000)
  let rows=[],generation=100,session=0;const owners=new Map(),active=new Map(),handles=new Map(),trace=[],errors=[],blocked=[]
  const publicationEvents=new EventEmitter()
  const terminalAdds=new Map()
  const reject=()=>{throw Error('Authored owner refusal')}
  const snapshot=()=>({sources:structuredClone(rows),guides:[],mappings:[],xtreamSources:[],notice:null})
  const publish=async(id,p,name)=>{
   const r=await fetch(p.base+'/catalogue',{redirect:'error'});if(!r.ok)reject()
   const value=await r.json();assert.deepEqual(value,{label:p.label,raw})
   const publication=++generation
   const source={id,name,origin:'url',url:p.base+'/c',label:'Stalker Portal',addedAt:1,lastSuccess:publication+10,skipped:0,duplicates:0,channels:[{key:'stalker-live:'+raw,tvgId:'stalker:'+id+'/'+raw,name:'Live '+p.label,group:'Fixture',chno:p.label==='A'?11:12,broadcastRole:'channel'}]}
   const catalogue={ownerId:id,publication,name,genres:[{id:'g',title:'Fixture',alias:'Fixture'}],channels:[{id:raw,number:source.channels[0].chno,name:'Live '+p.label,genreId:'g',hasLogo:true}],vod:[{id:raw,name:'Authored Stalker '+p.label,hasPoster:true,year:'2024',categoryId:null}]}
   rows=[...rows.filter(x=>x.id!==id),source];owners.set(id,p);active.set(id,publication)
   return {source,catalogue}
  }
  await ctx.exposeBinding('ownerFixtureInvoke',async(_source,cmd,args={})=>{
   if(cmd==='app_info')return{name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
   if(cmd==='get_platform_mode')return{mode:'desktop',serverUrl:null,isServerActive:false,activeConnections:0,trustedDevicesCount:0}
   if(['load_sources','read_saved_sources_receipt'].includes(cmd))return snapshot()
   if(cmd==='save_sources'){
    // This fixture accepts only exact existing rows or deletion; no injected arbitrary account.
    const next=args.saved?.sources
    if(!Array.isArray(next)||next.some(row=>!rows.some(old=>old.id===row.id)))reject()
    for(const old of rows)if(!next.some(n=>n.id===old.id)){owners.delete(old.id);active.delete(old.id);trace.push({cmd:'removed',ownerId:old.id})}
    rows=structuredClone(next);return null
   }
   if(cmd==='stalker_add_saved'){
    const p=portals.find(p=>args.portalUrl===p.base+'/c');if(!p||owners.has(args.ownerId)||args.mac!=='00:00:00:00:00:0'+(p.label==='A'?'1':'2'))reject()
    const receipt=await publish(args.ownerId,p,args.name);trace.push({cmd,ownerId:args.ownerId,publication:receipt.catalogue.publication,portal:p.label});return receipt
   }
   if(cmd==='stalker_owner_status'){
    const status=!owners.has(args.ownerId)?{ownerId:args.ownerId,status:'reconnect-required'}:
     active.has(args.ownerId)?{ownerId:args.ownerId,status:'ready',publication:active.get(args.ownerId)}:{ownerId:args.ownerId,status:'saved'}
    trace.push({cmd,...status})
    return status
   }
   if(cmd==='stalker_refresh_saved'){
    const p=owners.get(args.ownerId),row=rows.find(r=>r.id===args.ownerId);if(!p||!row)reject()
    try{const receipt=await publish(args.ownerId,p,row.name);trace.push({cmd,ownerId:args.ownerId,publication:receipt.catalogue.publication,portal:p.label});publicationEvents.emit('receipt');return receipt}
    catch{trace.push({cmd,ownerId:args.ownerId,refused:true});reject()}
   }
   if(cmd==='stalker_artwork_saved'||cmd==='stalker_open_saved'){
    const p=owners.get(args.ownerId)
    const roles=cmd==='stalker_artwork_saved'?['logo','poster']:['live','vod']
    trace.push({cmd,ownerId:args.ownerId,itemId:args.itemId,role:args.role,publication:args.publication,portal:p?.label})
    if(!p||active.get(args.ownerId)!==args.publication||args.itemId!==raw||!roles.includes(args.role))reject()
    if(cmd==='stalker_artwork_saved'){
     const artworkPath=args.role==='poster'?'/secret-token-poster-'+p.label:'/logo'
     const response=await fetch(p.base+artworkPath,{redirect:'error'});assert.equal(response.status,200)
     const bytes=Buffer.from(await response.arrayBuffer())
     // Mirror native post-I/O owner admission; a retired response cannot
     // become a completed typed receipt merely because its bytes arrived.
     if(owners.get(args.ownerId)!==p||active.get(args.ownerId)!==args.publication)reject()
     assert.equal(sha(bytes),sha(p.poster))
     trace.push({cmd:'stalker_artwork_receipt',ownerId:args.ownerId,publication:args.publication,role:args.role,itemId:raw,portal:p.label,sha:sha(bytes),bytes:bytes.length})
     publicationEvents.emit('receipt')
     return {ownerId:args.ownerId,publication:args.publication,role:args.role,itemId:raw,artwork:{mimeType:'image/png',bytes:[...bytes]}}
    }
    if(artOnly)reject()
    const sid=++session,handle='kstream://localhost/'+sid.toString(16).padStart(32,'0')
    handles.set(handle,{p,role:args.role,sid})
    return {url:handle,session:sid,format:'direct'}
   }
   if(cmd==='close_stream'){for(const [key,value] of handles)if(value.sid===args.session||args.session==null)handles.delete(key);return null}
   if(cmd==='plugin:event|listen')return 1
   if(['get_local_libraries','get_downloads','check_local_media_changes','dvr_get_recordings','dvr_get_rules'].includes(cmd))return []
   if(cmd==='get_local_media_catalogue')return {movies:[],series:[],music:[],totalMediaBytes:0}
   if(/^(open_|stalker_|fetch_playlist|connect_stalker)/.test(cmd)){trace.push({cmd,unexpected:true});reject()}
   return null
  })
  await ctx.route('**/*',async route=>{
   const u=new URL(route.request().url())
   if(u.pathname.includes('/secret-token-poster-')){blocked.push('raw-provider-artwork-uri');return route.abort()}
   if(u.origin===origin.origin&&u.pathname.startsWith('/__owner_fixture_media/')){
    const handle='kstream://localhost/'+u.pathname.split('/').at(-1),entry=handles.get(handle);if(!entry)return route.abort()
    const response=await fetch(entry.p.base+'/'+entry.role,{redirect:'error'});if(!response.ok)return route.abort()
    const clip=Buffer.from(await response.arrayBuffer());assert.equal(sha(clip),sha(entry.p.clip))
    trace.push({cmd:'decoded-transport',portal:entry.p.label,role:entry.role,sha:sha(clip)})
    return route.fulfill({status:200,contentType:'video/webm',body:clip,headers:{'Cache-Control':'no-store'}})
   }
   if(u.origin===origin.origin||u.protocol==='data:'||u.href.startsWith('blob:'+origin.origin+'/'))return route.continue()
   blocked.push(route.request().resourceType());return route.abort()
  })
  await ctx.addInitScript(({version})=>{
   if(location.hostname!=='127.0.0.1')return
   const put=(k,v)=>{if(!localStorage.getItem(k))localStorage.setItem(k,JSON.stringify(v))}
   if(!localStorage.getItem('kinora.version.v1'))localStorage.setItem('kinora.version.v1',version)
   put('kinora.profiles.v1',[{id:'default',name:'Authored Stalker fixture',avatarColor:'#117976',avatarIcon:'user',isKids:false,createdAt:1}])
   if(!localStorage.getItem('kinora.active_profile.v1'))localStorage.setItem('kinora.active_profile.v1','default')
   put('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',layoutMode:'standard',refreshSchedule:'manual',contextualGuidance:false,soundFeedback:false})
   put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
   put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
   window.isTauri=true;window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
   let observationSerial=0
   window.stalkerFixturePosterReceipts=[]
   window.stalkerFixtureImageBirth=new WeakMap()
   const observeImage=img=>{if(!window.stalkerFixtureImageBirth.has(img))window.stalkerFixtureImageBirth.set(img,++observationSerial)}
   const observeRecords=records=>{
    for(const record of records)for(const node of record.addedNodes)if(node instanceof Element){
     if(node instanceof HTMLImageElement)observeImage(node)
     for(const img of node.querySelectorAll('img'))observeImage(img)
    }
   }
   const imageObserver=new MutationObserver(observeRecords)
   imageObserver.observe(document,{childList:true,subtree:true})
   window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 1},unregisterCallback(){},convertFileSrc:v=>v,async invoke(cmd,args){
    const value=await window.ownerFixtureInvoke(cmd,args)
    if(cmd==='stalker_artwork_saved'&&args.role==='poster'&&value?.ownerId===args.ownerId&&value.publication===args.publication&&value.itemId===args.itemId&&value.role===args.role&&value.artwork){
     // A pre-receipt insertion can still be queued for MutationObserver.
     // Drain those actual records before assigning this delivery serial.
     observeRecords(imageObserver.takeRecords())
     window.stalkerFixturePosterReceipts.push({ownerId:value.ownerId,publication:value.publication,itemId:value.itemId,role:value.role,serial:++observationSerial})
    }
    return value
   }}
   const original=window.fetch
   window.fetch=function(input,init){const v=typeof input==='string'?input:input?.url??input?.href;if(v?.startsWith('kstream://localhost/'))return original.call(this,location.origin+'/__owner_fixture_media/'+v.split('/').at(-1),init);return original.call(this,input,init)}
  },{version})
  page.on('pageerror',e=>errors.push(e.message))
  const goto=route=>page.goto(new URL(route,origin).href)
  const btn=name=>page.getByRole('button',{name,exact:true})
  const hit=el=>w===390?el.tap():el.press('Enter')
  const add=async p=>{
   const count=trace.filter(t=>t.cmd==='stalker_add_saved').length
   await goto('/sources/add?kind=stalker')
   await page.getByLabel('Stalker portal address').fill(p.base+'/c')
   await page.getByLabel('Device MAC address').fill('00:00:00:00:00:0'+(p.label==='A'?'1':'2'))
   await hit(btn('Continue'));await page.getByText('Ready to check the portal',{exact:false}).first().waitFor()
   assert.equal(trace.filter(t=>t.cmd==='stalker_add_saved').length,count)
   await page.getByLabel('Name',{exact:true}).fill('Fixture portal '+p.label)
   await hit(btn('Continue'));await page.getByText('Not yet verified or saved',{exact:false}).first().waitFor()
   assert.equal(trace.filter(t=>t.cmd==='stalker_add_saved').length,count)
   await hit(btn('Add Source'))
   await page.waitForURL(u=>u.pathname==='/sources'&&!u.hash)
   const saved=trace.filter(t=>t.cmd==='stalker_add_saved').at(-1)
   assert.equal(saved.portal,p.label);assert.equal(trace.filter(t=>t.cmd==='stalker_add_saved').length,count+1)
   // Checked Add must reach its actual terminal Sources screen and feedback,
   // not merely emit a fixture IPC call or momentarily change the address.
   const title='Fixture portal '+p.label
   const sourceRow=page.getByRole('button',{name:title+', Parsed · 1 channel. Open details',exact:true})
   await sourceRow.waitFor();assert.equal(await sourceRow.count(),1)
   const toast='Added '+title+': 1 channels and 1 on-demand titles.'
   await page.locator('.ds-toast-stack').getByText(toast,{exact:true}).waitFor()
   await page.waitForFunction(()=>location.pathname==='/sources'&&localStorage.getItem('kinora.last_session.v1')==='/sources'&&!document.querySelector('.route-skeleton'))
   assert.equal(active.get(saved.ownerId),saved.publication)
   assert.ok(trace.some(t=>t.cmd==='stalker_owner_status'&&t.ownerId===saved.ownerId&&t.status==='ready'&&t.publication===saved.publication),'Exact native-shaped saved-owner status must confirm checked Add')
   assert.equal(await page.getByRole('heading',{name:'Add Source',exact:true}).count(),0)
   terminalAdds.set(saved.ownerId,{publication:saved.publication,source:saved})
   trace.push({cmd:'verified-terminal-add',ownerId:saved.ownerId,publication:saved.publication,portal:p.label,route:'/sources',status:'parsed',toast})
   await page.screenshot({path:path.join(out,w+'-checked-add-'+p.label+'.png'),animations:'disabled'})
   return saved.ownerId
  }
  const exactPoster=(row,owner,p,publication)=>row?.cmd==='stalker_artwork_receipt'&&row.ownerId===owner&&row.publication===publication&&row.role==='poster'&&row.itemId===raw&&row.portal===p.label&&row.sha===sha(p.poster)&&row.bytes===p.poster.length
  const currentSourceReceipt=(row,owner,p,publication)=>row?.ownerId===owner&&row.publication===publication&&row.portal===p.label&&
   (row.cmd==='stalker_refresh_saved'||(row.cmd==='stalker_add_saved'&&terminalAdds.get(owner)?.source===row&&terminalAdds.get(owner)?.publication===publication))
  const assertPinned=(owner,p,pinned)=>{
   assert.equal(owners.get(owner),p,'Exact Stalker source owner changed')
   assert.equal(active.get(owner),pinned.publication,'Pinned Stalker publication changed')
   assert.ok(trace.includes(pinned.source)&&trace.includes(pinned.poster)&&trace.indexOf(pinned.source)<trace.indexOf(pinned.poster))
   assert.ok(currentSourceReceipt(pinned.source,owner,p,pinned.publication),'Exact checked Add or refreshed source publication must remain current')
   assert.ok(exactPoster(pinned.poster,owner,p,pinned.publication),'Exact typed same-publication poster receipt must remain current')
  }
  const waitCurrentPoster=(owner,p,traceStart,deadline,expectedPublication=null)=>new Promise((resolve,reject)=>{
   let timer
   const finish=(error,pinned)=>{
    clearTimeout(timer);publicationEvents.off('receipt',inspect)
    if(error)reject(error);else resolve(pinned)
   }
   const inspect=()=>{
    if(owners.get(owner)!==p)return
    const publication=active.get(owner)
    if(expectedPublication!==null&&publication!==expectedPublication){finish(new Error('Current source publication changed during the actual user navigation'));return}
    const sourceIndex=trace.findLastIndex((row,index)=>index>=traceStart&&currentSourceReceipt(row,owner,p,publication))
    if(!publication||sourceIndex<0)return
    const posterIndex=trace.findLastIndex((row,index)=>index>sourceIndex&&exactPoster(row,owner,p,publication))
    if(posterIndex<0)return
    finish(null,{publication,source:trace[sourceIndex],poster:trace[posterIndex]})
   }
   publicationEvents.on('receipt',inspect)
   timer=setTimeout(()=>finish(new Error('Timed out waiting for exact current checked Add/refresh Stalker poster receipt')),Math.max(1,deadline-Date.now()))
   inspect()
  })
  const mobileCardReveal=async(owner,p,href,title)=>{
   const target={href,title},deadline=Date.now()+12000
   const cdp=await ctx.newCDPSession(page)
   const geometry=()=>page.evaluate(ownerCardGeometry,target)
   const assertRoute=g=>assert.ok(g&&g.path==='/movies'&&g.stored==='/movies'&&g.skeleton===0,'Actual settled Movies route and exact owner rail are required')
   const covered=g=>g.laidOut&&g.card.height>0&&g.card.width>0&&g.visibleY>=Math.min(100,g.card.height/2)&&g.visibleX>=Math.min(80,g.card.width/2)
   const record=g=>({windowY:g.windowY,railX:g.railX,card:g.card,rail:g.rail,section:g.section,laidOut:g.laidOut,visibleX:g.visibleX,visibleY:g.visibleY,main:g.main})
   let start=null,last=null,gestures=[]
   try{
    await page.waitForFunction(()=>location.pathname==='/movies'&&localStorage.getItem('kinora.last_session.v1')==='/movies'&&!document.querySelector('.route-skeleton'))
    await page.evaluate(()=>{
     const controller=new AbortController(),events=[]
     window.stalkerFixtureMobileScroll={controller,events}
     for(const type of ['touchstart','touchmove','touchend','touchcancel'])document.addEventListener(type,e=>{
      if(events.length<256)events.push({type,trusted:e.isTrusted,inMain:e.target instanceof Element&&Boolean(e.target.closest('#main')),inRail:e.target instanceof Element&&Boolean(e.target.closest('.streaming-rail-track'))})
     },{capture:true,passive:true,signal:controller.signal})
    })
    start=await geometry();assertRoute(start);last=start
    while(!covered(last)){
     assert.ok(gestures.length<12&&Date.now()<deadline,'Exact mobile owner card could not be reached within bounded actual gesture budget')
     const vertical=!last.laidOut||last.visibleY<Math.min(100,last.card.height/2)
     const axis=vertical?'windowY':'railX'
     const targetRect=last.laidOut?last.card:last.section
     const direction=vertical?(targetRect.top>=last.viewport[1]/2?1:-1):(last.card.left>=last.viewport[0]/2?1:-1)
     const points=await page.evaluate(({href,title,axis,direction})=>{
      const card=[...document.querySelectorAll('a[href]')].find(a=>a.getAttribute('href')===href&&
       (a.getAttribute('aria-label')===title||a.getAttribute('aria-label')?.startsWith(title+', '))&&
       a.querySelector('.streaming-card-title')?.textContent===title)
      const rail=card?.closest('.streaming-rail-track'),section=rail?.closest('.streaming-rail-wrap'),main=document.getElementById('main')
      if(!rail||!section||!main)return null
      const c=(card.checkVisibility({contentVisibilityAuto:true})?card:section).getBoundingClientRect(),r=rail.getBoundingClientRect()
      if(axis==='windowY'){
       const need=direction>0?c.top-innerHeight*.35:innerHeight*.35-c.bottom
       const distance=Math.min(innerHeight*.48,Math.max(100,need))
       for(const y of (direction>0?[innerHeight*.79,innerHeight*.68,innerHeight*.57]:[innerHeight*.29,innerHeight*.39,innerHeight*.49]))for(const x of [innerWidth*.5,innerWidth*.24,innerWidth*.76]){
        const end=y-direction*distance,hit=document.elementFromPoint(x,y)
        if(end<70||end>innerHeight-65||!hit||!main.contains(hit)||hit.closest('dialog,.ds-toast-stack,input,textarea,select,.streaming-rail-btn'))continue
        return {x:Math.round(x),y:Math.round(y),endX:Math.round(x),endY:Math.round(end)}
       }
      }else{
       const left=Math.max(0,r.left)+48,right=Math.min(innerWidth,r.right)-48
       const top=Math.max(0,r.top)+16,bottom=Math.min(innerHeight,r.bottom)-16
       if(right-left<48||bottom-top<48)return null
       const x=direction>0?right:left,end=direction>0?left:right
       for(const y of [(top+bottom)/2,top+24,bottom-24]){
        const hit=document.elementFromPoint(x,y)
        if(!hit||!rail.contains(hit)||hit.closest('.streaming-rail-btn,dialog,.ds-toast-stack'))continue
        return {x:Math.round(x),y:Math.round(y),endX:Math.round(end),endY:Math.round(y)}
       }
      }
      return null
     },{...target,axis,direction})
     assert.ok(points,'No genuine visible touch start within current intended scroll surface')
     const eventStart=await page.evaluate(()=>window.stalkerFixtureMobileScroll.events.length)
     trace.push({cmd:'mobile-card-touch-start',ownerId:owner,portal:p.label,axis,direction,points,before:record(last)})
     await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:points.x,y:points.y,id:0}]})
     try{
      // Pace actual touch input rather than injecting scrolling or CSS.
      for(let step=1;step<=8;step++){
       await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:points.x+(points.endX-points.x)*step/8,y:points.y+(points.endY-points.y)*step/8,id:0}]})
       await new Promise(resolve=>setTimeout(resolve,24))
      }
      // A brief stationary finger before release avoids uncontrolled fling.
      await new Promise(resolve=>setTimeout(resolve,70))
     }finally{await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})}
     const trusted=await page.evaluate(from=>window.stalkerFixtureMobileScroll.events.slice(from),eventStart)
     assert.ok(trusted.some(e=>e.type==='touchstart'&&e.trusted&&e.inMain&&(axis==='windowY'||e.inRail))&&trusted.some(e=>e.type==='touchmove'&&e.trusted),'A real trusted touch gesture must reach the intended scroll owner')
     await page.waitForFunction(({href,axis,before,direction})=>{
      if(location.pathname!=='/movies')return false
      const card=[...document.querySelectorAll('a[href]')].find(a=>a.getAttribute('href')===href)
      const now=axis==='windowY'?window.scrollY:card?.closest('.streaming-rail-track')?.scrollLeft
      return Number.isFinite(now)&&(now-before)*direction>4
     },{href,axis,before:last[axis],direction},{timeout:Math.min(1500,Math.max(1,deadline-Date.now()))})
     // Require real scrolling to settle on both axes rather than accepting
     // a transient reveal that the route/focus code immediately resets.
     const settled=await page.evaluate(async({href})=>{
      let previous=null,stable=0
      for(let frame=0;frame<60;frame++){
       await new Promise(resolve=>requestAnimationFrame(resolve))
       const link=[...document.querySelectorAll('a[href]')].find(a=>a.getAttribute('href')===href)
       if(!link||location.pathname!=='/movies')return null
       const next=[window.scrollY,link.closest('.streaming-rail-track')?.scrollLeft]
       if(previous&&next.every((value,i)=>value===previous[i]))stable++;else stable=0
       if(stable>=3)return next
       previous=next
      }
      return null
     },{href})
     assert.ok(settled,'Real touch scroll did not settle on the actual owner route')
     const after=await geometry();assertRoute(after)
     assert.ok((after[axis]-last[axis])*direction>4,'Actual user scroll was reset or moved backwards before settling')
     const beforeGap=vertical?Math.max(0,targetRect.top-last.viewport[1],-targetRect.bottom):Math.max(0,last.card.left-Math.min(last.rail.right,last.viewport[0]),Math.max(0,last.rail.left)-last.card.right)
     const afterRect=after.laidOut?after.card:after.section
     const afterGap=vertical?Math.max(0,afterRect.top-after.viewport[1],-afterRect.bottom):Math.max(0,after.card.left-Math.min(after.rail.right,after.viewport[0]),Math.max(0,after.rail.left)-after.card.right)
     assert.ok(covered(after)||(!last.laidOut&&after.laidOut)||afterGap<beforeGap||(vertical?after.visibleY>last.visibleY:after.visibleX>last.visibleX),'Real touch scroll did not approach the intended exact owner card')
     gestures.push({axis,direction,before:record(last),after:record(after),trusted})
     trace.push({cmd:'mobile-card-touch-settled',ownerId:owner,portal:p.label,...gestures.at(-1)})
     last=after
    }
    const final=await geometry();assertRoute(final)
    assert.ok(covered(final),'Actual owner card must remain physically visible')
    assert.deepEqual([final.windowY,final.railX],[last.windowY,last.railX],'Scroll position changed after genuine reveal')
    return {start:record(start),end:record(final),gestures}
   }catch(error){
    trace.push({cmd:'mobile-card-reveal-failed',ownerId:owner,portal:p.label,start:start?record(start):null,last:last?record(last):null,actual:await geometry().catch(()=>null),gestures,error:String(error)})
    throw error
   }finally{
    await page.evaluate(()=>window.stalkerFixtureMobileScroll?.controller.abort()).catch(()=>{})
    await cdp.detach()
   }
  }
  const card=(owner)=>page.locator('a[href="/watch/'+encodeURIComponent('movie:stalker:stalker-vod-'+owner+'.'+hex)+'"]')
  const artCheck=async(owner,p)=>{
   const link=card(owner),title='Authored Stalker '+p.label
   const href='/watch/'+encodeURIComponent('movie:stalker:stalker-vod-'+owner+'.'+hex)
   // Resolve only the admitted exact owner card, not a generic loading
   // element. This lookup is independent of the later visible primary gate.
   if(w===390){
    trace.push({cmd:'mobile-card-identity-start',ownerId:owner,portal:p.label})
    const diagnostic=()=>page.evaluate(({href,title})=>{
     const rect=e=>{if(!e)return null;const r=e.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}}
     const matches=[...document.querySelectorAll('a[href]')].filter(a=>a.getAttribute('href')===href)
     return {path:location.pathname,storedMovies:localStorage.getItem('kinora.last_session.v1')==='/movies',windowY:scrollY,viewport:[innerWidth,innerHeight],matches:matches.map(a=>{
      const rail=a.closest('.streaming-rail-track'),section=rail?.closest('.streaming-rail-wrap')
      const titleNode=a.querySelector('.streaming-card-title'),aria=a.getAttribute('aria-label')
      const laidOut=a.checkVisibility({contentVisibilityAuto:true})
      return {connected:a.isConnected,role:a.tagName,ariaMatches:aria===title||aria?.startsWith(title+', '),titleMatches:titleNode?.textContent===title,
       innerTextMatches:a.innerText.includes(title),laidOut,sectionLabelMatches:section?.getAttribute('aria-label')?.startsWith('Stalker Portal On-Demand ('),sectionRect:rect(section),cardRect:rect(a),railRect:rect(rail),railX:rail?.scrollLeft??null,
       contentVisibility:section?getComputedStyle(section).contentVisibility:null,images:[...a.querySelectorAll('img')].map(img=>({loaded:img.classList.contains('is-loaded'),ambient:img.classList.contains('art-ambient-blur'),complete:img.complete,natural:[img.naturalWidth,img.naturalHeight]}))}
     })}
    },{href,title})
    try{
     await page.waitForFunction(({href,title})=>{
      const cards=[...document.querySelectorAll('a[href]')].filter(a=>a.getAttribute('href')===href)
      return cards.length===1&&cards[0].isConnected&&
       (cards[0].getAttribute('aria-label')===title||cards[0].getAttribute('aria-label')?.startsWith(title+', '))&&
       cards[0].querySelector('.streaming-card-title')?.textContent===title&&
       cards[0].closest('.streaming-rail-wrap')?.getAttribute('aria-label')?.startsWith('Stalker Portal On-Demand (')
     },{href,title})
     trace.push({cmd:'mobile-card-identity-ready',ownerId:owner,portal:p.label,geometry:await diagnostic()})
    }catch(error){trace.push({cmd:'mobile-card-identity-failed',ownerId:owner,portal:p.label,geometry:await diagnostic().catch(()=>null),error:String(error)});throw error}
   }else{
    await page.waitForFunction(({href,title})=>{
     const candidates=[...document.querySelectorAll('a[href]')].filter(a=>a.getAttribute('href')===href)
     return candidates.length===1&&candidates[0].isConnected&&candidates[0].innerText.includes(title)
    },{href,title})
   }
   assert.equal(await link.count(),1)
   const mobileReveal=w===390?await mobileCardReveal(owner,p,href,title):null
   if(!mobileReveal)await link.scrollIntoViewIfNeeded()
   const expected={kind:'card',href,title,expected:'data:image/png;base64,'+p.poster.toString('base64')}
   const deadline=Date.now()+12000
   const pinned=await waitCurrentPoster(owner,p,0,deadline)
   assertPinned(owner,p,pinned)
   expected.pin={ownerId:owner,publication:pinned.publication,itemId:raw}
   const receipt=await (await page.waitForFunction(ownedArtworkPaintReceipt,expected,{timeout:Math.max(1,deadline-Date.now())})).jsonValue()
   assertPinned(owner,p,pinned)
   await page.screenshot({path:path.join(out,w+'-visible-card-main-'+p.label+'-'+pinned.publication+'-'+trace.length+'.png'),animations:'disabled'})
   assertPinned(owner,p,pinned)
   assert.deepEqual(await page.evaluate(ownedArtworkPaintReceipt,expected),receipt,'Exact visible primary and owner geometry must survive screenshot')
   assertPinned(owner,p,pinned)
   if(mobileReveal){
    const current=await page.evaluate(ownerCardGeometry,{href,title})
    assert.ok(current&&current.path==='/movies'&&current.stored==='/movies'&&!current.skeleton)
    assert.deepEqual([current.windowY,current.railX],[mobileReveal.end.windowY,mobileReveal.end.railX],'Actual user scroll cannot be reset while capturing owner artwork')
   }
   trace.push({cmd:'verified-visible-card-main',ownerId:owner,publication:pinned.publication,portal:p.label,receipt,mobileReveal})

  }
  const heroCheck=async(owner,p)=>{
   // A cold page.goto('/') is a new app launch, and Kinora legitimately
   // restores last_session there. Exercise a genuine same-document Home
   // destination from the real completed Sources / Movies screen instead.
   const previous=new URL(page.url()).pathname
   assert.ok(['/sources','/movies'].includes(previous),'Home must follow an actual completed source or catalogue screen')
   const current=active.get(owner)
   assert.ok(current&&trace.some(t=>currentSourceReceipt(t,owner,p,current)))
   const doc=await page.evaluateHandle(()=>document)
   if(w===390){
    await page.getByRole('button',{name:'Open menu',exact:true}).tap()
    await page.getByRole('dialog',{name:'Navigation menu',exact:true}).waitFor()
   }
   const home=page.getByRole('navigation',{name:'Primary navigation',exact:true}).getByRole('link',{name:'Home',exact:true})
   await home.waitFor();assert.equal(await home.count(),1);assert.equal(await home.getAttribute('href'),'/')
   const navEvents=[]
   const observe=frame=>{if(frame===page.mainFrame())navEvents.push(new URL(frame.url()).pathname)}
   page.on('framenavigated',observe)
   const exactHome=()=>page.evaluate(()=>{
    const nav=document.querySelectorAll('.sidebar a[aria-label="Home"][href="/"][aria-current="page"]')
    return {path:location.pathname,search:location.search,hash:location.hash,stored:localStorage.getItem('kinora.last_session.v1'),
      homeCurrent:nav.length,homeLayout:document.querySelectorAll('.home-layout-container').length,
      skeleton:document.querySelectorAll('.route-skeleton').length,sourcesScreen:document.querySelectorAll('#sources-panel').length,
      mobileDrawer:document.querySelectorAll('.sidebar.is-open[aria-modal="true"]').length}
   })
   const assertHome=async()=>{
    assert.equal(await page.evaluate(original=>original===document,doc),true,'Home must remain the exact existing document')
    assert.deepEqual(await exactHome(),{path:'/',search:'',hash:'',stored:'/',homeCurrent:1,homeLayout:1,skeleton:0,sourcesScreen:0,mobileDrawer:0},'Actual Home route, navigation, and screen must remain settled')
    assert.ok(navEvents.length>0&&navEvents.every(route=>route==='/'),'No unexpected route navigation while inspecting Home')
   }
   try{
    if(w===390)await home.tap();else await home.click()
    await page.waitForURL(u=>u.pathname==='/'&&!u.search&&!u.hash)
    await page.waitForFunction(()=>localStorage.getItem('kinora.last_session.v1')==='/'&&document.querySelector('.home-layout-container')&&!document.querySelector('.route-skeleton')&&!document.querySelector('#sources-panel')&&!document.querySelector('.sidebar.is-open[aria-modal="true"]'))
    await assertHome()
    const expected={kind:'hero',title:'Authored Stalker '+p.label,expected:'data:image/png;base64,'+p.poster.toString('base64'),href:'/watch/'+encodeURIComponent('movie:stalker:stalker-vod-'+owner+'.'+hex)}
    const deadline=Date.now()+12000
    const pinned=await waitCurrentPoster(owner,p,0,deadline,current)
    assertPinned(owner,p,pinned)
    expected.pin={ownerId:owner,publication:pinned.publication,itemId:raw}
    const receipt=await (await page.waitForFunction(ownedArtworkPaintReceipt,expected,{timeout:Math.max(1,deadline-Date.now())})).jsonValue()
    assertPinned(owner,p,pinned);await assertHome()
    await page.screenshot({path:path.join(out,w+'-owned-hero-'+p.label+'.png'),animations:'disabled'})
    assertPinned(owner,p,pinned)
    assert.deepEqual(await page.evaluate(ownedArtworkPaintReceipt,expected),receipt,'Exact visible primary and owner geometry must survive screenshot')
    assertPinned(owner,p,pinned);await assertHome()
    trace.push({cmd:'verified-visible-hero-main',ownerId:owner,publication:pinned.publication,portal:p.label,receipt,previous,navEvents:[...navEvents],sameDocument:true,route:'/'})
   }finally{page.off('framenavigated',observe);await doc.dispose()}
  }
  const play=async(owner,p)=>{
   const expectedRef='movie:stalker:stalker-vod-'+owner+'.'+hex
   const before=trace.filter(t=>t.cmd==='stalker_open_saved').length
   await hit(card(owner));await page.waitForURL(u=>decodeURIComponent(u.pathname)==='/watch/'+expectedRef)
   const snap=await page.waitForFunction(({dim,ref})=>{
    const v=document.querySelector('video.pip-video-element')
    return v&&!v.paused&&v.readyState>=2&&v.videoWidth===dim[0]&&v.videoHeight===dim[1]&&v.currentTime>.15&&v.getVideoPlaybackQuality().totalVideoFrames>=3&&window.__kinoraPlayback?.activeStream?.ref===ref?{time:v.currentTime,frames:v.getVideoPlaybackQuality().totalVideoFrames,dim}:false
   },{dim:p.dim,ref:expectedRef})
   assert.deepEqual(trace.filter(t=>t.cmd==='stalker_open_saved').slice(before),[{cmd:'stalker_open_saved',ownerId:owner,itemId:raw,role:'vod',publication:active.get(owner),portal:p.label}])
   await page.screenshot({path:path.join(out,w+'-decode-'+p.label+'.png'),animations:'disabled'})
   return snap.jsonValue()
  }
  let stage='initial-add'
  const removeAndOpenMovies=async(a,b)=>{
   const titleA='Fixture portal A',titleB='Fixture portal B'
   const aRow=page.getByRole('button',{name:/^Fixture portal A, .*Open details$/})
   const bRow=page.getByRole('button',{name:titleB+', Parsed · 1 channel. Open details',exact:true})
   const detail=page.getByRole('dialog',{name:titleA,exact:true})
   const confirmation=page.getByRole('dialog',{name:'Remove this source?',exact:true})
   const sourceSurface=()=>page.evaluate(()=>{
    const dialogs=[...document.querySelectorAll('dialog,[role="dialog"]')].map(e=>({
     title:e.getAttribute('aria-label')??e.querySelector('h2')?.textContent??null,
     native:e instanceof HTMLDialogElement,open:e instanceof HTMLDialogElement?e.open:null,modal:e.getAttribute('aria-modal'),
     sidebar:e.classList.contains('sidebar'),sidebarOpen:e.classList.contains('is-open')
    }))
    return {path:location.pathname,stored:localStorage.getItem('kinora.last_session.v1'),skeleton:document.querySelectorAll('.route-skeleton').length,sources:document.querySelectorAll('#sources-panel').length,dialogs}
   })
   stage='remove-sources-entry'
   await goto('/sources?tab=active')
   await aRow.waitFor();await bRow.waitFor()
   assert.equal(await aRow.count(),1);assert.equal(await bRow.count(),1)
   trace.push({cmd:'remove-owner-stage',stage,ownerId:a,siblingId:b,surface:await sourceSurface()})
   stage='remove-owner-detail'
   await hit(aRow);await detail.waitFor()
   assert.equal(await detail.count(),1)
   await hit(detail.getByRole('button',{name:'Remove',exact:true}))
   stage='remove-owner-confirmation'
   await confirmation.waitFor()
   assert.equal(await confirmation.count(),1)
   assert.ok((await confirmation.textContent()).includes(titleA),'Actual removal confirmation must identify A')
   const before=trace.length,previousB=structuredClone(rows.find(r=>r.id===b)),publicationB=active.get(b)
   assert.ok(previousB&&publicationB&&owners.get(a)===A&&owners.get(b)===B)
   trace.push({cmd:'remove-owner-stage',stage,ownerId:a,siblingId:b,publicationB,surface:await sourceSurface()})
   await hit(confirmation.getByRole('button',{name:'Remove source',exact:true}))
   stage='remove-owner-terminal'
   // Closed mobile Sidebar intentionally remains a role=dialog in the DOM.
   // Require the actual native Remove dialog and any truly open modal to
   // close, rather than requiring non-modal structural ARIA nodes to vanish.
   await confirmation.waitFor({state:'hidden'})
   await detail.waitFor({state:'hidden'})
   await page.locator('.ds-toast-stack').getByText('Removed '+titleA+' and its channels',{exact:true}).waitFor()
   await aRow.waitFor({state:'detached'});await bRow.waitFor()
   await page.waitForFunction(()=>location.pathname==='/sources'&&localStorage.getItem('kinora.last_session.v1')==='/sources'&&document.querySelector('#sources-panel')&&!document.querySelector('.route-skeleton,dialog[open],[aria-modal="true"]'))
   assert.equal(await aRow.count(),0);assert.equal(await bRow.count(),1)
   assert.ok(!owners.has(a)&&!active.has(a)&&owners.get(b)===B)
   assert.deepEqual(trace.slice(before).filter(t=>t.cmd==='removed'),[{cmd:'removed',ownerId:a}])
   assert.deepEqual(rows.find(r=>r.id===b),previousB,'Remove A must leave the exact durable B row unchanged')
   assert.equal(active.get(b),publicationB,'Remove A must not replace B publication')
   trace.push({cmd:'verified-terminal-remove',ownerId:a,siblingId:b,publicationB,route:'/sources',toast:'Removed '+titleA+' and its channels',surface:await sourceSurface()})
   await page.screenshot({path:path.join(out,w+'-checked-remove-A.png'),animations:'disabled'})
   stage='remove-owner-navigate-movies'
   const doc=await page.evaluateHandle(()=>document),navEvents=[]
   const address=url=>{const u=new URL(url);return {sameOrigin:u.origin===new URL(origin).origin,path:u.pathname,search:u.search,hash:u.hash}}
   const initial=address(page.url())
   assert.ok(initial.sameOrigin&&initial.path==='/sources')
   let phase='before-movies-selection'
   const observe=frame=>{if(frame===page.mainFrame())navEvents.push({phase,...address(frame.url())})}
   const exactSource=e=>e.sameOrigin&&e.path===initial.path&&e.search===initial.search&&e.hash===initial.hash
   const exactMovies=e=>e.sameOrigin&&e.path==='/movies'&&!e.search&&!e.hash
   const assertEvents=()=>{
    assert.ok(navEvents.filter(e=>e.phase==='before-movies-selection').every(exactSource),'Drawer preparation must not leave the exact Sources URL')
    const after=navEvents.filter(e=>e.phase==='after-movies-selection')
    assert.ok(after.length>0&&after.every(exactMovies),'After the actual Movies selection, only exact Movies navigation is allowed')
   }
   page.on('framenavigated',observe)
   try{
    if(w===390){
     await page.getByRole('button',{name:'Open menu',exact:true}).tap()
     await page.getByRole('dialog',{name:'Navigation menu',exact:true}).waitFor()
     // Sidebar explicitly pushes a temporary same-URL history entry for Back,
     // then replaces it with the real destination when the user selects a link.
     await page.waitForFunction(()=>window.history.state?.kinoraMobileDrawer===true)
     assert.ok(exactSource(address(page.url())),'Mobile Back entry must retain the exact Sources URL')
    }
    const nav=page.getByRole('navigation',{name:'Primary navigation',exact:true})
    const movies=nav.getByRole('link',{name:'Movies',exact:true})
    if(!(await movies.count()))await hit(nav.getByRole('button',{name:'Movies & Series',exact:true}))
    await movies.waitFor();assert.equal(await movies.count(),1);assert.equal(await movies.getAttribute('href'),'/movies')
    assert.ok(exactSource(address(page.url()))&&navEvents.every(exactSource),'Only the exact original Sources address may occur before selecting Movies')
    assert.equal(await page.evaluate(original=>original===document,doc),true,'Menu preparation must keep the original Sources document')
    trace.push({cmd:'remove-owner-navigation-before-selection',ownerId:a,siblingId:b,initial,events:[...navEvents]})
    phase='after-movies-selection'
    if(w===390)await movies.tap();else await movies.click()
    await page.waitForURL(u=>u.pathname==='/movies'&&!u.search&&!u.hash)
    await page.waitForFunction(()=>location.pathname==='/movies'&&localStorage.getItem('kinora.last_session.v1')==='/movies'&&document.querySelector('.movies-screen')&&document.querySelector('.sidebar a[href="/movies"][aria-current="page"]')&&!document.querySelector('#sources-panel,.route-skeleton,.sidebar.is-open[aria-modal="true"],dialog[open]'))
    assert.equal(await page.evaluate(original=>original===document,doc),true,'Movies must follow actual same-document navigation from checked removal')
    assertEvents()
    assert.ok(!owners.has(a)&&owners.get(b)===B)
    trace.push({cmd:'verified-remove-movies-navigation',ownerId:a,siblingId:b,route:'/movies',sameDocument:true,navEvents:[...navEvents]})
    stage='remove-owner-surviving-artwork'
    await artCheck(b,B);assert.equal(await card(a).count(),0)
    assert.equal(await page.evaluate(original=>original===document,doc),true)
    assert.ok(exactMovies(address(page.url())))
    assertEvents()
    assert.ok(!owners.has(a)&&owners.get(b)===B&&active.get(b)===publicationB)
   }finally{
    trace.push({cmd:'remove-owner-navigation-observed',stage,ownerId:a,siblingId:b,initial,final:address(page.url()),navEvents:[...navEvents]})
    page.off('framenavigated',observe);await doc.dispose()
   }
  }
  try{
   const a=await add(A);await heroCheck(a,A)
   const b=await add(B);assert.notEqual(a,b)
   await goto('/movies');await artCheck(a,A);await artCheck(b,B);await page.screenshot({path:path.join(out,w+'-two-owned-posters.png'),animations:'disabled'})
   if(artOnly){
    const noRawProviderArt=async()=>{
     const leaked=await page.evaluate(()=>{
      const needle='/secret-token-poster-'
      const keys=Object.keys(localStorage)
      return document.documentElement.outerHTML.includes(needle)||keys.some(k=>(localStorage.getItem(k)||'').includes(needle))
       ||performance.getEntriesByType('resource').some(e=>e.name.includes(needle))
     })
     assert.equal(leaked,false,'Provider artwork addresses remain behind typed native boundary')
     assert.ok(!blocked.includes('raw-provider-artwork-uri'),'Renderer must never request the raw provider artwork address')
    }
    await noRawProviderArt()
    for(const [owner,portal] of [[a,A],[b,B]]) {
     assert.ok(trace.some(t=>t.cmd==='stalker_artwork_saved'&&t.ownerId===owner&&t.itemId===raw&&t.role==='poster'&&t.publication===active.get(owner)&&t.portal===portal.label))
     assert.ok(portal.hits.some(t=>t.path==='/secret-token-poster-'+portal.label&&t.method==='GET'))
    }
    // Remove A through its genuine Sources controls; B becomes the actual Home hero.
    await removeAndOpenMovies(a,b)
    await heroCheck(b,B);await noRawProviderArt()
    assert.ok(trace.some(t=>t.cmd==='stalker_artwork_saved'&&t.ownerId===b&&t.itemId===raw&&t.role==='poster'&&t.publication===active.get(b)&&t.portal==='B'))
    assert.deepEqual(trace.filter(t=>t.cmd==='stalker_open_saved'||t.cmd==='decoded-transport'||t.unexpected),[])
    assert.deepEqual(errors,[])
    assert.deepEqual(blocked,[],'Art-only renderer must make no external or raw provider artwork requests')
    report.observations.push({w,scope:'art-only',trace,portalHits:[A.hits,B.hits],sha:{A:sha(artA),B:sha(artB)},blocked,rawProviderArtInRenderer:false,browserDecoderVerified:false})
    continue
   }
   const first=await play(a,A);await goto('/movies');await artCheck(b,B);const second=await play(b,B)
   assert.ok(trace.some(t=>t.cmd==='decoded-transport'&&t.portal==='A'&&t.sha===sha(alpha)))
   assert.ok(trace.some(t=>t.cmd==='decoded-transport'&&t.portal==='B'&&t.sha===sha(lab)))
   const old=active.get(a);await goto('/sources?tab=active')
   const row=page.getByRole('button',{name:new RegExp('^'+rows.find(r=>r.id===a).name.replace(/[.*+?^$${}()|[\]\\]/g,'\\$&')+', .*Open details$')})
   // Require distinct visible source name before attempting destructive fixture removal.
   await row.waitFor();assert.equal(await row.count(),1)
   await hit(row);A.partial(true);await hit(btn('Refresh now'));await btn('Refresh now').waitFor()
   // Native-shaped partial response must not publish new generation or corrupt sibling.
   assert.equal(active.get(a),old);assert.ok(trace.some(t=>t.cmd==='stalker_refresh_saved'&&t.ownerId===a&&t.refused))
   await goto('/movies');await artCheck(a,A);await artCheck(b,B)
   await removeAndOpenMovies(a,b)
   await heroCheck(b,B)
   A.partial(false);const replacement=await add(A);assert.notEqual(replacement,a);assert.ok(active.get(replacement)>old)
   active.clear();handles.clear();await goto('/movies');await artCheck(replacement,A);await artCheck(b,B);assert.ok(active.get(replacement)>old)
   await page.screenshot({path:path.join(out,w+'-cold-readded-posters.png'),animations:'disabled'})
   assert.deepEqual(errors,[]);assert.deepEqual(trace.filter(t=>t.unexpected),[]);assert.deepEqual(blocked.filter(t=>t!=='image'),[])
   report.observations.push({w,first,second,trace,portalHits:[A.hits,B.hits],sha:{A:sha(artA),B:sha(artB)},blocked})
  }catch(e){
   const failureScreenshot=w+'-failure.png'
   let screenshotSaved=false
   try{await page.screenshot({path:path.join(out,failureScreenshot),animations:'disabled'});screenshotSaved=true}catch{}
   const surface=await page.evaluate(()=>{
    const hero=document.querySelector('[data-tour="home-featured"]')
    return {path:location.pathname,stored:localStorage.getItem('kinora.last_session.v1'),skeleton:document.querySelectorAll('.route-skeleton').length,heroCount:document.querySelectorAll('[data-tour="home-featured"]').length,title:hero?.querySelector('#hero-title')?.textContent??null,
      loadedMain:hero?.querySelectorAll('img.is-loaded:not(.art-ambient-blur)').length??0,cardCount:document.querySelectorAll('a[href^="/watch/"]').length}
   }).catch(()=>null)
   report.failures.push({w,stage,error:String(e),stack:e instanceof Error?e.stack:null,failureScreenshot:screenshotSaved?failureScreenshot:null,surface,trace,errors,blocked,portalHits:[A.hits,B.hits]})
   // Continue the other independent fresh viewport to retain its actual result.
   // The final assertion fails the entire operator if any viewport failed.
  }
  finally{await ctx.close();await Promise.all([onclose(A.server),onclose(B.server)])}
 }
}finally{await browser.close();await writeFile(path.join(out,'stalker-owner-collision.json'),JSON.stringify(report,null,2))}
console.log(JSON.stringify(report));assert.deepEqual(report.failures,[])
