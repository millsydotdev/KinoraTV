#!/usr/bin/env node
// Actual browser UI + authored loopback HTTP + explicit native-shaped IPC emulator.
// Native Rust provider and desktop decoder remain DIFFERENT acceptance gates.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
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
const alpha=await readFile(process.env.KINORA_079_CLIP_ALPHA)
assert.equal(sha(alpha),'e0f70a6b8fb783a1bdd15f6cd8563c08f5f3aa9ea8613c2be2d8df9bae86f7d0')
const lab=await readFile(path.join(root,'src/components/prism-controls/assets/lab-motion-owned.webm'))
assert.equal(sha(lab),'378f197f641c5b6fc0163e8c69ba8c4147f726da4e6063236a2f4945d6f5e93b')
// Existing authored PNG fixtures from maintained native Stalker test. Not third-party artwork.
const artA=Buffer.from([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,1,0,0,0,1,8,2,0,0,0,144,119,83,222,0,0,0,12,73,68,65,84,120,156,99,184,196,192,0,0,2,122,0,211,172,223,223,69,0,0,0,0,73,69,78,68,174,66,96,130])
const artB=Buffer.from([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,1,0,0,0,1,8,2,0,0,0,144,119,83,222,0,0,0,12,73,68,65,84,120,156,99,96,184,195,0,0,1,188,0,221,169,56,202,61,0,0,0,0,73,69,78,68,174,66,96,130])
const report={head,tree:git('rev-parse','HEAD^{tree}'),index:sha(index),nativeIPCEmulated:true,nativeDecoderVerified:false,providerProtocolVerified:false,observations:[],failures:[]}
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
  if(p==='/poster'||p==='/logo'){s.writeHead(200,{'Content-Type':'image/png'}).end(poster);return}
  if(p==='/vod'||p==='/live'){s.writeHead(200,{'Content-Type':'video/webm'}).end(clip);return}
  s.writeHead(404).end()
 })
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
 return {label,poster,clip,dim,hits,server,base:'http://127.0.0.1:'+server.address().port,partial:v=>partial=v}
}
const onclose=s=>new Promise(resolve=>s.close(resolve))
const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM,headless:true,args:['--mute-audio','--disable-dev-shm-usage']})
try{
 for(const [w,h] of [[1440,900],[390,844]].filter(([x])=>!only||x===only)){
  const A=await startPortal('A',artA,alpha,[640,360]),B=await startPortal('B',artB,lab,[340,180]),portals=[A,B]
  const ctx=await browser.newContext({viewport:{width:w,height:h},hasTouch:w===390,reducedMotion:'reduce',serviceWorkers:'block'})
  const page=await ctx.newPage();page.setDefaultTimeout(12000)
  let rows=[],generation=100,session=0;const owners=new Map(),active=new Map(),handles=new Map(),trace=[],errors=[],blocked=[]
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
    if(!owners.has(args.ownerId))return {ownerId:args.ownerId,status:'reconnect-required'}
    return active.has(args.ownerId)?{ownerId:args.ownerId,status:'ready',publication:active.get(args.ownerId)}:{ownerId:args.ownerId,status:'saved'}
   }
   if(cmd==='stalker_refresh_saved'){
    const p=owners.get(args.ownerId),row=rows.find(r=>r.id===args.ownerId);if(!p||!row)reject()
    try{const receipt=await publish(args.ownerId,p,row.name);trace.push({cmd,ownerId:args.ownerId,publication:receipt.catalogue.publication,portal:p.label});return receipt}
    catch{trace.push({cmd,ownerId:args.ownerId,refused:true});reject()}
   }
   if(cmd==='stalker_artwork_saved'||cmd==='stalker_open_saved'){
    const p=owners.get(args.ownerId)
    const roles=cmd==='stalker_artwork_saved'?['logo','poster']:['live','vod']
    trace.push({cmd,ownerId:args.ownerId,itemId:args.itemId,role:args.role,publication:args.publication,portal:p?.label})
    if(!p||active.get(args.ownerId)!==args.publication||args.itemId!==raw||!roles.includes(args.role))reject()
    if(cmd==='stalker_artwork_saved'){
     const bytes=Buffer.from(await (await fetch(p.base+'/'+args.role,{redirect:'error'})).arrayBuffer())
     return {ownerId:args.ownerId,publication:args.publication,role:args.role,itemId:raw,artwork:{mimeType:'image/png',bytes:[...bytes]}}
    }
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
   put('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',layoutMode:'standard',refreshSchedule:'manual',contextualGuidance:false,soundFeedback:false})
   put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
   put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,legacyConfigured:false})
   window.isTauri=true;window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
   window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 1},unregisterCallback(){},convertFileSrc:v=>v,invoke:(cmd,args)=>window.ownerFixtureInvoke(cmd,args)}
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
   await hit(btn('Add Source'));await page.waitForURL(/\/sources(?:\?|$)/)
   const row=trace.filter(t=>t.cmd==='stalker_add_saved').at(-1);assert.equal(row.portal,p.label);assert.equal(trace.filter(t=>t.cmd==='stalker_add_saved').length,count+1)
   return row.ownerId
  }
  const card=(owner)=>page.locator('a[href="/watch/'+encodeURIComponent('movie:stalker:stalker-vod-'+owner+'.'+hex)+'"]')
  const artCheck=async(owner,p)=>{
   const link=card(owner);await link.waitFor();assert.ok((await link.innerText()).includes('Authored Stalker '+p.label))
   await page.waitForFunction(({href,expected})=>{
    const a=[...document.querySelectorAll('a')].find(a=>a.getAttribute('href')===href)
    return a&&[...a.querySelectorAll('img')].some(i=>i.complete&&i.naturalWidth===1&&i.currentSrc===expected)
   },{href:await link.getAttribute('href'),expected:'data:image/png;base64,'+p.poster.toString('base64')})
  }
  const heroCheck=async(owner,p)=>{
   await goto('/')
   await page.waitForFunction(({title,expected,href})=>{
    const hero=document.querySelector('[data-tour="home-featured"]')
    return hero?.querySelector('#hero-title')?.textContent===title
     && [...hero.querySelectorAll('.home-hero-art img')].some(i=>i.complete&&i.naturalWidth===1&&i.currentSrc===expected)
     && [...hero.querySelectorAll('a')].filter(a=>a.getAttribute('href')===href&&a.textContent?.includes('Watch Now')).length===1
     && !hero.querySelector('[aria-label="More Info"]')
   },{title:'Authored Stalker '+p.label,expected:'data:image/png;base64,'+p.poster.toString('base64'),href:'/watch/'+encodeURIComponent('movie:stalker:stalker-vod-'+owner+'.'+hex)})
   await page.screenshot({path:path.join(out,w+'-owned-hero-'+p.label+'.png'),animations:'disabled'})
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
  try{
   const a=await add(A);await heroCheck(a,A)
   const b=await add(B);assert.notEqual(a,b)
   await goto('/movies');await artCheck(a,A);await artCheck(b,B);await page.screenshot({path:path.join(out,w+'-two-owned-posters.png'),animations:'disabled'})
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
   await goto('/sources?tab=active');await hit(row);await hit(btn('Remove'));await hit(btn('Remove source'))
   await page.waitForFunction(()=>!document.querySelector('[role=dialog]'));assert.ok(!owners.has(a)&&owners.has(b))
   await goto('/movies');await artCheck(b,B);assert.equal(await card(a).count(),0)
   await heroCheck(b,B)
   A.partial(false);const replacement=await add(A);assert.notEqual(replacement,a);assert.ok(active.get(replacement)>old)
   active.clear();handles.clear();await goto('/movies');await artCheck(replacement,A);await artCheck(b,B);assert.ok(active.get(replacement)>old)
   await page.screenshot({path:path.join(out,w+'-cold-readded-posters.png'),animations:'disabled'})
   assert.deepEqual(errors,[]);assert.deepEqual(trace.filter(t=>t.unexpected),[]);assert.deepEqual(blocked.filter(t=>t!=='image'),[])
   report.observations.push({w,first,second,trace,portalHits:[A.hits,B.hits],sha:{A:sha(artA),B:sha(artB)},blocked})
  }catch(e){report.failures.push({w,error:String(e),trace,errors,blocked,portalHits:[A.hits,B.hits]});throw e}
  finally{await ctx.close();await Promise.all([onclose(A.server),onclose(B.server)])}
 }
}finally{await browser.close();await writeFile(path.join(out,'stalker-owner-collision.json'),JSON.stringify(report,null,2))}
console.log(JSON.stringify(report));assert.deepEqual(report.failures,[])
