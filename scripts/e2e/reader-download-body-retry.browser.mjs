#!/usr/bin/env node
// P12 scoped body-read refusal and same downloaded edition retry on the already-mounted Books surface.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'

const base=new URL(process.env.KINORA_E2E_ORIGIN).origin, ui='http://tauri.localhost'
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/)
const sha=data=>createHash('sha256').update(data).digest('hex')
const revision=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA ?? 'bdd0f5e56bcfc4cb522004c85e655dac9decba8a')
const scopeMode=process.env.KINORA_097_READER_BODY_MODE??'red'
assert.ok(['red','green'].includes(scopeMode))
const red=scopeMode==='red'
const productDelta=sha(execFileSync('git',['diff','--binary','HEAD','--','src','src-tauri/src','package.json','index.html']))
if(!red)assert.match(process.env.KINORA_097_REVIEWED_DIFF??'',/^[a-f0-9]{64}$/)
assert.equal(productDelta,red?sha(''):process.env.KINORA_097_REVIEWED_DIFF)
const compiled=sha(readFileSync(path.join(process.env.KINORA_APP_DIST??'dist','index.html')))
const preview=await fetch(base+'/',{redirect:'error'})
assert.ok(preview.ok)
assert.equal(sha(Buffer.from(await preview.arrayBuffer())),compiled)
const require=createRequire(process.env.PW_REQUIRE)
const {chromium}=require('playwright-core')
const packed=process.env.KINORA_CHROMIUM?null:require('@sparticuz/chromium')
const engine=packed?.default??packed
const heightByWidth={390:844,844:390,1440:900}
const width=Number(process.env.KINORA_258_WIDTH)
assert.ok(heightByWidth[width],'Set one supported viewport.')
const touch=width!==1440, out=process.env.KINORA_E2E_EVIDENCE_DIR
if(out)mkdirSync(out,{recursive:true})
const version=JSON.parse(readFileSync('package.json','utf8')).version
const titleA='Old frozen download', titleB='Newest Local Book'
const sentenceA='The old file contains an authentic authored passage about a copper compass.'
const sentenceB='The newly selected edition contains this exact authored passage about a harbour bell.'
const downloaded=Buffer.from(['Chapter 1: Copper Compass','',sentenceA,'','Chapter 2: Port','', 'The deck lights stayed on.'].join('\n'))
const local=Buffer.from(['Chapter 1: Harbour Bell','',sentenceB,'','Chapter 2: High Water','', 'The pier was still above water.'].join('\n'))
const item={id:'owned-reader-258',url:'https://authored-books-258.invalid/compass.txt',title:titleA,kind:'book',extension:'txt',
 status:'completed',downloadedBytes:downloaded.length,totalBytes:downloaded.length,createdAt:1,completedAt:2}
const offline='http://kstream.localhost/downloads/'+item.id+'/video.txt'
const browser=await chromium.launch({headless:true,args:engine?.args.filter(arg=>arg!=='--single-process'),executablePath:process.env.KINORA_CHROMIUM??await engine.executablePath()})
try{
 const context=await browser.newContext({viewport:{width,height:heightByWidth[width]},hasTouch:touch,serviceWorkers:'block',reducedMotion:'reduce'})
 const releases=[null,null]
 const gates=releases.map((_,i)=>new Promise(resolve=>{releases[i]=resolve}))
 const requests=[],outside=[]
 try{
 await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url())
  if(url.origin===ui)return route.fulfill({response:await route.fetch({url:base+url.pathname+url.search,maxRedirects:0})})
  if(url.href===offline){
   const method=request.method()
   assert.ok(['HEAD','GET'].includes(method))
   requests.push(method)
   if(method==='GET'){
    const i=requests.filter(v=>v==='GET').length-1
    assert.ok(i===0||i===1,'A retry must not dispatch more than one body request')
    const status=await gates[i]
    if(status===503)return route.fulfill({status:503,contentType:'text/plain',body:'private-fixture-only body refused',
       headers:{'Access-Control-Allow-Origin':ui,'Cache-Control':'no-store'}})
    assert.equal(status,200)
   }
   return route.fulfill({
    status:200,contentType:'text/plain',
    headers:{'Content-Length':String(downloaded.length),'Access-Control-Allow-Origin':ui,'Cache-Control':'no-store'},
    ...(method==='GET'?{body:downloaded}:{}),
   })
  }
  if(url.host==='kstream.localhost'||url.hostname==='authored-books-258.invalid')outside.push(url.href)
  if(url.protocol==='data:'||url.href.startsWith('blob:'+ui+'/'))return route.continue()
  return route.abort()
 })
 await context.addInitScript(({version,item,offline})=>{
  if(location.origin!=='http://tauri.localhost')return
  const seed=(key,value)=>{if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(value))}
  localStorage.setItem('kinora.version.v1',version)
  seed('kinora.prefs.v2',{demoMode:false,contextualGuidance:false,soundFeedback:false})
  seed('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:['books'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
  seed('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
  window.isTauri=true
  window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
  window.reader258={downloads:0,unexpected:[],received:[]}
  const actualFetch=window.fetch.bind(window)
  window.fetch=async (input,init)=>{
   const response=await actualFetch(input,init)
   const address=typeof input==='string'?input:input instanceof URL?input.href:input.url
   if(address===offline&&(init?.method??'GET')!=='HEAD')
    void response.clone().arrayBuffer().then(bytes=>window.reader258.received.push(Array.from(new Uint8Array(bytes))))
   return response
  }
  window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 0},unregisterCallback(){},convertFileSrc:v=>v,
   async invoke(cmd){
    switch(cmd){
     case 'app_info':return{name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
     case 'get_platform_mode':return{mode:'desktop',serverUrl:null,isServerActive:false,activeConnections:0,trustedDevicesCount:0}
     case 'load_sources':return{sources:[],guides:[],mappings:[],xtreamSources:[],notice:null}
     case 'get_local_libraries':case 'dvr_get_recordings':case 'dvr_get_rules':return[]
     case 'get_downloads':window.reader258.downloads++;return [item]
     case 'get_download_storage_capacity':return {status:'unsupported'}
     case 'fetch_feed_xml':case 'open_stream':case 'start_download':
      window.reader258.unexpected.push(cmd);throw {code:'blocked',message:'Fixture allows only the owned completed book.'}
     default:return null
    }
   }
  }
 },{version,item,offline})
 const page=await context.newPage()
 const errors=[]
 page.setDefaultTimeout(10_000)
 page.on('pageerror',error=>errors.push(error.message))
 const btn=(name,scope=page)=>scope.getByRole('button',{name,exact:typeof name==='string'})
 const hit=loc=>touch?loc.tap():loc.press('Enter')
 const shelf=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('kinora.bookshelf.v1.default')??'[]'))
 const shots=[]
 const shot=async label=>{if(out){const bytes=await page.screenshot({path:path.join(out,`reader-race-${width}-${label}.png`),animations:'disabled'});shots.push(sha(bytes))}}
 const openDownload=async()=>{
  const expectedReads=requests.filter(method=>method==='GET').length+1
  await page.goto(ui+'/library')
  await hit(btn('Downloads'))
  const modal=page.getByRole('dialog',{name:'Downloads & Offline Playback',exact:true})
  await modal.getByText(titleA,{exact:true}).waitFor()
  const fetching=page.waitForRequest(request=>request.url()===offline&&request.method()==='GET')
  await hit(btn('Open book',modal))
  await page.waitForURL('**/books')
  await fetching
  // Browser request dispatch precedes the Playwright route callback.
  for(let i=0;i<100&&requests.filter(method=>method==='GET').length<expectedReads;i++)
   await new Promise(resolve=>setTimeout(resolve,20))
  assert.equal(requests.filter(method=>method==='GET').length,expectedReads)
 }
 await openDownload()
 assert.deepEqual(requests,['HEAD','GET'])
 const opener=btn('Open a local book')
 const scope=page.locator('[data-downloaded-reader-opening]')
 const notice=scope.getByRole('status')
 const retry=scope.getByRole('button',{name:'Retry opening download',exact:true})
 const reader=page.getByRole('dialog',{name:'Reading: '+titleA,exact:true})
 const boxes=[]
 const before=await shelf()
 assert.deepEqual(before,[])
 const measure=async label=>{
  await opener.scrollIntoViewIfNeeded()
  const frame=await page.evaluate(async label=>{
    await document.fonts.ready
    for(let i=0;i<4;i++)await new Promise(requestAnimationFrame)
    const hero=document.querySelector('.books-hero')
    const button=hero?.querySelector('[data-tour=book-open]')
    const relative=(node,ref)=>{
      const r=node?.getBoundingClientRect(),b=ref?.getBoundingClientRect()
      return r?[r.x-(b?.x??0),r.y-(b?.y??0),r.width,r.height].map(x=>Math.round(x*100)/100):null
    }
    return {label,viewport:[innerWidth,innerHeight],docWidth:document.documentElement.scrollWidth,
      hero:relative(hero),heading:relative(hero?.querySelector('h2'),hero),opener:relative(button,hero),
      status:relative(document.querySelector('[data-downloaded-reader-opening]'),hero)}
   },label)
  assert.equal(frame.docWidth,width)
  assert.ok(frame.heading&&frame.opener)
  boxes.push(frame)
  await shot('p12-body-'+label)
  return frame
 }
 const unchanged=(x,y,k)=>{
  assert.ok(x[k]&&y[k],k+' should stay mounted')
  assert.ok(x[k].every((value,index)=>Math.abs(value-y[k][index])<=2),JSON.stringify({k,a:x[k],b:y[k]}))
 }
 const checkNoWrite=async()=>{
  assert.deepEqual(await shelf(),before)
  assert.equal(await reader.count(),0)
 }
 await opener.waitFor()
 if(red)assert.equal(await scope.count(),0)
 else{
  await scope.waitFor()
  await page.waitForFunction(()=>/opening (?:the )?downloaded book/i.test(document.querySelector('[data-downloaded-reader-opening] [role=status]')?.textContent??''))
  assert.equal(await scope.getAttribute('data-phase'),'opening')
 }
 const held=await measure('initial-get-held')
 await checkNoWrite()
 const failure=page.waitForResponse(r=>r.url()===offline&&r.request().method()==='GET')
 releases[0](503)
 const failedResponse=await failure
 assert.equal(failedResponse.status(),503)
 assert.equal(await failedResponse.finished(),null)
 if(red){
  await page.getByText('The downloaded book file is unavailable.',{exact:true}).waitFor()
  assert.equal(await scope.count(),0)
  assert.equal(await retry.count(),0)
 }else{
  await retry.waitFor()
  assert.equal(await scope.getAttribute('data-phase'),'failed')
  assert.match(await notice.textContent(),/could not (?:open|read)|couldn.t (?:open|read)|temporarily unavailable/i)
 }
 assert.equal(await page.getByText(/private-fixture-only body refused/).count(),0)
 const refused=await measure('initial-get-refused')
 for(const k of ['heading','opener'])unchanged(held,refused,k)
 await checkNoWrite()
 if(!red){
  const checkedBeforeRetry=await page.evaluate(()=>window.reader258.downloads)
  await hit(retry)
  await page.waitForFunction(()=>/opening (?:the )?downloaded book/i.test(document.querySelector('[data-downloaded-reader-opening] [role=status]')?.textContent??''))
  assert.equal(await scope.getAttribute('data-phase'),'opening')
  assert.equal(await retry.getAttribute('aria-disabled'),'true')
  if(!touch){
   assert.ok(await retry.evaluate(el=>document.activeElement===el))
   await page.keyboard.press('Enter')
  }
  const start=Date.now()
  while(requests.filter(method=>method==='GET').length!==2){
   assert.ok(Date.now()-start<8000,'Owned retry did not reach the same completed file GET')
   await new Promise(resolve=>setTimeout(resolve,30))
  }
  const pendingRetry=await measure('same-retry-held')
  assert.equal(await page.evaluate(()=>window.reader258.downloads),checkedBeforeRetry+1,'re-read exact completed item before repeating body GET')
  for(const k of ['heading','opener','status']){
   unchanged(refused,pendingRetry,k)
   unchanged(held,refused,k)
  }
  assert.deepEqual(requests,['HEAD','GET','GET'])
  await checkNoWrite()
  const ready=page.waitForResponse(r=>r.url()===offline&&r.request().method()==='GET')
  releases[1](200)
  const completed=await ready
  assert.equal(completed.status(),200)
  assert.equal(await completed.finished(),null)
  assert.equal(sha(await completed.body()),sha(downloaded))
  await reader.getByText(sentenceA,{exact:true}).waitFor()
  assert.ok(await reader.evaluate(node=>node.matches(':modal')))
  assert.ok(await reader.evaluate(node=>node.contains(document.activeElement)))
  const entries=await shelf()
  assert.equal(entries.length,1)
  assert.equal(entries[0]?.id,'download:'+item.id)
  assert.equal(entries[0]?.downloadId,item.id)
  assert.equal(entries[0]?.hasCachedFile,true)
  await shot('p12-body-opened-with-authored-text')
  await hit(btn('Close reader',reader))
  await reader.waitFor({state:'hidden'})
  await page.waitForFunction(()=>document.activeElement?.matches('[data-tour="book-open"]'))
  assert.equal(await retry.count(),0)
  assert.deepEqual(requests,['HEAD','GET','GET'])
 }else assert.deepEqual(requests,['HEAD','GET'])
 assert.deepEqual(await page.evaluate(()=>window.reader258.unexpected),[])
 assert.deepEqual(outside,[])
 assert.deepEqual(errors,[])
 const receipt={revision,productDelta,compiled,width,touch,scopeMode,requests,boxes,shots,
  scope:'Books opening a completed downloaded edition after one true local-body refusal. No file/transfer re-download or native storage claim.'}
 if(out)writeFileSync(path.join(out,'reader-body-'+scopeMode+'-'+width+'.json'),JSON.stringify(receipt,null,2)+'\n')
 console.log(JSON.stringify(receipt))
 }finally{for(const finish of releases)finish(503);await context.close()}
}finally{await browser.close()}
