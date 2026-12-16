#!/usr/bin/env node
// Original #237: real Sources sync, library readback and exact two-format routing under paged authored responses.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { preview } from 'vite'

const env=process.env
const root=fileURLToPath(new URL('../../',import.meta.url))
const mode=env.KINORA_237_PAGES_MODE
assert.ok(['red','green'].includes(mode))
const targetAdapter=env.KINORA_237_ADAPTER
assert.ok(!targetAdapter||['jellyfin','emby'].includes(targetAdapter))
const targetWidth=env.KINORA_237_WIDTH
assert.ok(!targetWidth||['1440','390'].includes(targetWidth))
const rev=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim()
assert.match(env.KINORA_E2E_EXPECTED_SHA??'',/^[0-9a-f]{40}$/)
assert.equal(rev,env.KINORA_E2E_EXPECTED_SHA)
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const diff=sha(execFileSync('git',['diff','--binary','HEAD','--','src','src-tauri/src','package.json','index.html'],{cwd:root}))
assert.match(env.KINORA_237_SOURCE_DELTA??'',/^[0-9a-f]{64}$/)
assert.equal(diff,env.KINORA_237_SOURCE_DELTA)
const index=await readFile(path.join(root,'dist/index.html'))
const version=JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).version
const evidence=env.KINORA_E2E_EVIDENCE_DIR
if(evidence)await mkdir(evidence,{recursive:true})
const tools=path.resolve(root,env.KINORA_BROWSER_TOOLS??'../.kinora-browser-tools/node_modules')
const {chromium}=await import(pathToFileURL(path.join(tools,'playwright-core/index.mjs')))
const bin=env.KINORA_CHROMIUM?null:(await import(pathToFileURL(path.join(tools,'@sparticuz/chromium/build/esm/index.js')))).default
const server=await preview({root,configFile:false,preview:{host:'127.0.0.1',port:0,strictPort:true,open:false}})
const address=server.httpServer.address()
assert.ok(address&&typeof address!=='string')
const base='http://127.0.0.1:'+address.port
const fixtureRoot='/__kinora237-pages'
const items=[
 {Id:'page-one-film',Name:'First Page Film',Type:'Movie',Overview:'Owner scoped film on the first page.'},
 {Id:'excluded-audio',Name:'Do not classify this track as film',Type:'Audio'},
 {Id:'page-two-series',Name:'Second Page Series',Type:'Series',Overview:'Owner scoped series only on the second page.'},
 {Id:'page-two-film',Name:'Second Page Film',Type:'Movie',Overview:'Owner scoped film only on the second page.'},
]
const used=items.filter(row=>row.Type!=='Audio')
const releaseGate=()=>{
 let release,arrive
 const request=new Promise(resolve=>{arrive=resolve})
 const response=new Promise(resolve=>{release=resolve})
 return {request,response,arrive,release}
}
const waitGate=async gate=>{
 let timeout
 try {await Promise.race([gate.request,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(new Error('Expected authored page did not start')),6500)})])}
 finally{clearTimeout(timeout)}
}
let browser
try{
 const served=await fetch(base+'/sources',{redirect:'error'})
 assert.equal(served.status,200)
 assert.deepEqual(Buffer.from(await served.arrayBuffer()),index)
 browser=await chromium.launch({headless:true,args:bin?.args.filter(arg=>arg!=='--single-process'),executablePath:env.KINORA_CHROMIUM??await bin.executablePath()})
 for(const adapter of ['jellyfin','emby'].filter(value=>!targetAdapter||targetAdapter===value))
 for(const [width,height,touch] of [[1440,900,false],[390,844,true]].filter(([w])=>!targetWidth||String(w)===targetWidth)){
  const context=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  const owner='owned-paged-'+adapter
  const sibling='exact-sibling'
  const ownerName='Authored paged '+adapter
  const siblingName='Retained independent server'
  const user='authored-user'
  const lib='authored-video-library'
  const prefix=fixtureRoot+'/'+owner
  const endpoint=prefix+'/Users/'+user+'/Items'
  const terminal='Could not sync any media libraries. Cached items were kept.'
  const errorGate=releaseGate(), retireGate=releaseGate()
  const requests=[],seasonReads=[],blockedMedia=[],wrongQuery=[],errors=[]
  let phase=mode==='red'?'complete':'held-error'
  let page
  try{
   await context.route('**/*',async route=>{
    const request=route.request()
    const u=new URL(request.url())
    if(request.resourceType()==='media'){blockedMedia.push(u.pathname);return route.abort()}
    if(u.origin!==base)return route.abort()
    if(u.pathname.startsWith(fixtureRoot+'/')&&request.resourceType()==='image')
     return route.fulfill({status:204,body:''})
    if(u.pathname===endpoint&&request.method()==='GET'){
     const declared=u.searchParams.get('StartIndex')
     const cursor=Number(declared??0)
     const limit=u.searchParams.get('Limit')
     const total=u.searchParams.get('EnableTotalRecordCount')
     const valid=u.searchParams.get('ParentId')===lib&&u.searchParams.get('IncludeItemTypes')==='Movie,Series'&&
      !request.headers()['x-emby-token']&&!request.headers()['x-plex-token']&&
      (mode==='red'?declared===null&&limit===null&&total===null:
       ['0','2'].includes(declared??'')&&limit==='200'&&total==='true')
     const entry={phase,cursor,declared,limit,total}
     requests.push(entry)
     if(!valid){wrongQuery.push(entry);return route.fulfill({status:400,json:{}})}
     if(phase==='held-error'&&cursor===2){
      errorGate.arrive();await errorGate.response
      return route.fulfill({status:503,json:{message:'Authored continuation refused'},headers:{'cache-control':'no-store'}})
     }
     if(phase==='retired'&&cursor===0){retireGate.arrive();await retireGate.response}
     const body=phase==='empty'?{Items:[],StartIndex:0,TotalRecordCount:0}:
      {Items:items.slice(cursor,cursor+2),StartIndex:cursor,TotalRecordCount:items.length}
     return route.fulfill({status:200,json:body,headers:{'cache-control':'no-store'}})
    }
    if(u.pathname===prefix+'/Shows/'+items[2].Id+'/Seasons'&&request.method()==='GET'&&u.searchParams.get('userId')===user){
     seasonReads.push(items[2].Id)
     return route.fulfill({status:200,json:{Items:[]},headers:{'cache-control':'no-store'}})
    }
    if(u.pathname.startsWith(fixtureRoot+'/')){
     wrongQuery.push({phase,kind:'unexpected fixture request',pathname:u.pathname})
     return route.abort()
    }
    return route.continue()
   })
   await context.addInitScript(({version,owner,sibling,ownerName,siblingName,adapter,user,lib,prefix,fixtureRoot})=>{
    if(location.protocol!=='http:'||location.hostname!=='127.0.0.1'||localStorage.getItem('kinora.version.v1')) return
    const put=(key,value)=>localStorage.setItem(key,JSON.stringify(value))
    localStorage.setItem('kinora.version.v1',version)
    put('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',layoutMode:'standard',sidebarCollapsed:false,soundFeedback:false,refreshSchedule:'manual',keepHistory:false})
    put('kinora.feature_flags.v1',{mediaServers:true})
    put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
    put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
    const configuration=(id,name,route)=>({id,name,serverType:adapter,url:location.origin+route,authToken:'',userId:user,
     lastConnected:'2025-01-01T00:00:00.000Z',libraries:[{id:lib,name:'One authored video library',kind:'movies',enabled:true}]})
    put('kinora.media_servers.v1',[configuration(owner,ownerName,prefix),configuration(sibling,siblingName,fixtureRoot+'/'+sibling)])
    const old=(id,serverId,title)=>({id,serverId,serverType:adapter,libraryId:lib,kind:'movie',title,streamUrl:''})
    put('kinora.media_server_items.v1',{
     [owner]:[old('previous-complete',owner,'Previous complete catalogue')],
     [sibling]:[old('page-two-film',sibling,'Same raw ID, unrelated saved owner')],
    })
   },{version,owner,sibling,ownerName,siblingName,adapter,user,lib,prefix,fixtureRoot})
   page=await context.newPage()
   page.setDefaultTimeout(9500)
   page.on('pageerror',err=>errors.push(err.message))
   const activate=button=>touch?button.tap():button.press('Enter')
   const label=(scope,name)=>scope.getByRole('button',{name,exact:true})
   const toast=message=>page.locator('.toasts .toast').filter({hasText:message}).last()
   const snapshot=()=>page.evaluate(()=>({
    configurations:JSON.parse(localStorage.getItem('kinora.media_servers.v1')??'[]'),
    items:JSON.parse(localStorage.getItem('kinora.media_server_items.v1')??'{}'),
   }))
   const shot=name=>evidence?page.screenshot({path:path.join(evidence,'237-pages-'+mode+'-'+adapter+'-'+width+'-'+name+'.png'),animations:'disabled'}):null
   const openManager=async()=>{
    await page.goto(base+'/sources',{waitUntil:'domcontentloaded'})
    await activate(page.getByRole('button',{name:/^Media Servers \(/}))
    const dialog=page.getByRole('dialog',{name:'Personal Media Servers (Jellyfin / Emby / Plex)',exact:true})
    await dialog.waitFor()
    const target=dialog.locator('.ms-card').filter({hasText:ownerName})
    await target.waitFor()
    return {dialog,target,sync:label(target,'Sync')}
   }
   let {dialog,target,sync}=await openManager()
   const before=await snapshot()
   assert.equal(before.items[owner][0].id,'previous-complete')
   const invariant=state=>{
    assert.deepEqual(state.configurations.find(s=>s.id===sibling),before.configurations.find(s=>s.id===sibling))
    assert.deepEqual(state.items[sibling],before.items[sibling])
   }
   if(mode==='green'){
    await activate(sync)
    await waitGate(errorGate)
    await label(target,'Syncing...').waitFor()
    assert.deepEqual(await snapshot(),before,'Page one must not publish a new cache or sync timestamp')
    assert.equal(await page.locator('.toasts .toast').filter({hasText:/Synced \d+ video/}).count(),0)
    await shot('second-page-pending')
    errorGate.release()
    await toast(terminal).waitFor()
    await sync.waitFor()
    assert.deepEqual(await snapshot(),before,'A failed continuation owns no partial update')
   }
   phase='complete'
   await activate(sync)
   await toast(mode==='red'?'Synced 1 video item from 1 library.':'Synced 3 video items from 1 library.').waitFor()
   await sync.waitFor()
   const filled=await snapshot()
   invariant(filled)
   assert.notEqual(filled.configurations.find(s=>s.id===owner).lastConnected,before.configurations.find(s=>s.id===owner).lastConnected)
   const admitted=filled.items[owner].map(({id,kind,serverId,libraryId})=>[id,kind,serverId,libraryId])
   const expectedRows=mode==='red'?used.slice(0,1):used
   assert.deepEqual(admitted,expectedRows.map(row=>[row.Id,row.Type==='Series'?'series':'movie',owner,lib]))
   await shot('sync-result')
   if(mode==='green'){
    await page.goto(base+'/movies?mediaServer='+encodeURIComponent(owner),{waitUntil:'domcontentloaded'})
    const linkFor=(kind,name,id)=>page.locator('a[href='+JSON.stringify('/'+kind+'/'+encodeURIComponent('ms:'+owner+':'+id))+']').filter({hasText:name}).first()
    const film=linkFor('movies',items[3].Name,items[3].Id)
    await film.waitFor()
    await activate(film)
    await page.getByRole('heading',{name:items[3].Name,exact:true}).waitFor()
    assert.equal(decodeURIComponent(new URL(page.url()).pathname),'/movies/ms:'+owner+':'+items[3].Id)
    await page.goto(base+'/series?mediaServer='+encodeURIComponent(owner),{waitUntil:'domcontentloaded'})
    const series=linkFor('series',items[2].Name,items[2].Id)
    await series.waitFor()
    await page.reload({waitUntil:'domcontentloaded'})
    await series.waitFor()
    assert.deepEqual(await snapshot(),filled,'Owner transport publishes one durable index for both routes')
    assert.equal(await page.getByText('Same raw ID, unrelated saved owner',{exact:true}).count(),0)
    await shot('exact-series-terminal-page')
    await Promise.all([
     page.waitForResponse(response=>new URL(response.url()).pathname===prefix+'/Shows/'+items[2].Id+'/Seasons'),
     activate(series),
    ])
    await page.getByRole('heading',{name:items[2].Name,exact:true}).waitFor()
    assert.equal(decodeURIComponent(new URL(page.url()).pathname),'/series/ms:'+owner+':'+items[2].Id)
    ;({dialog,target,sync}=await openManager())
    phase='empty'
    await activate(sync)
    await toast('Video libraries synced. No films or series were found.').waitFor()
    await sync.waitFor()
    const empty=await snapshot()
    invariant(empty)
    assert.deepEqual(empty.items[owner],[])
    phase='retired'
    await activate(sync)
    await waitGate(retireGate)
    await activate(label(target,'Remove'))
    await target.waitFor({state:'hidden'})
    retireGate.release()
    await toast('Sync skipped. This server was removed or changed. Its current connection was not updated.').waitFor()
    const retired=await snapshot()
    invariant(retired)
    assert.equal(retired.configurations.some(s=>s.id===owner),false)
    assert.equal(Object.hasOwn(retired.items,owner),false)
   }
   const expectedTrace=mode==='red'?[['complete',0]]:
    [['held-error',0],['held-error',2],['complete',0],['complete',2],['empty',0],['retired',0]]
   assert.deepEqual(requests.map(({phase,cursor})=>[phase,cursor]),expectedTrace)
   assert.deepEqual(wrongQuery,[])
   assert.deepEqual(seasonReads,mode==='red'?[]:[items[2].Id])
   assert.deepEqual(blockedMedia,[])
   assert.deepEqual(errors,[])
   console.log(JSON.stringify({rev,index:sha(index),diff,mode,adapter,width,touch,admitted,requests,seasonReads,externalProvider:false,credentials:false}))
  }catch(err){
   console.error(JSON.stringify({mode,adapter,width,requests,wrongQuery,errors,
    page:await page?.evaluate(()=>({path:location.pathname,headings:[...document.querySelectorAll('h1,h2,h4')].map(x=>x.textContent)})).catch(()=>null)}))
   throw err
  }finally{errorGate.release();retireGate.release();await context.close()}
 }
}finally{try{await browser?.close()}finally{await server.close()}}
