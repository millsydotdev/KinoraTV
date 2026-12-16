#!/usr/bin/env node
// S08.5: actual Downloads -> Reader with held authored text, followed by a newer local file.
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
assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
const productDelta=sha(execFileSync('git',['diff','--binary','HEAD','--','src','src-tauri/src','package.json','index.html']))
assert.equal(productDelta,process.env.KINORA_258_PRODUCT_DELTA??sha(''))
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
 let releaseRead
 const delayed=new Promise(resolve=>{releaseRead=resolve})
 const requests=[],outside=[]
 try{
 await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url())
  if(url.origin===ui)return route.fulfill({response:await route.fetch({url:base+url.pathname+url.search,maxRedirects:0})})
  if(url.href===offline){
   const method=request.method()
   assert.ok(['HEAD','GET'].includes(method))
   requests.push(method)
   if(method==='GET'&&requests.filter(v=>v==='GET').length===1)await delayed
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
 const openFile=btn('Open a local book')
 const chooser=page.waitForEvent('filechooser')
 await hit(openFile)
 await (await chooser).setFiles({name:titleB+'.txt',mimeType:'text/plain',buffer:local})
 const recent=page.getByRole('dialog',{name:'Reading: '+titleB,exact:true})
 await recent.getByText(sentenceB,{exact:true}).waitFor()
 assert.equal(await recent.evaluate(node=>node.matches(':modal')),true)
 const exactBefore=await shelf()
 assert.equal(exactBefore.length,1)
 assert.equal(exactBefore[0].title,titleB)
 assert.equal(exactBefore[0].hasCachedFile,true)
 await shot('before-release')
 const ending=page.waitForResponse(response=>response.url()===offline&&response.request().method()==='GET')
 releaseRead()
 const transferred=await ending
 assert.equal(await transferred.finished(),null)
 await page.waitForFunction(()=>window.reader258.received.length===1)
 assert.equal(sha(Buffer.from(await page.evaluate(()=>window.reader258.received[0]))),sha(downloaded))
 // B must stay mounted after the retired fetch settles, not only before the response arrives.
 // The deterministic mounted negative control additionally waits for the complete parse/write chain.
 const steady=Date.now()
 while(Date.now()-steady<850){
  assert.equal(await recent.isVisible(),true)
  assert.deepEqual(await shelf(),exactBefore)
  await new Promise(resolve=>setTimeout(resolve,55))
 }
 assert.equal(await page.getByText(sentenceA,{exact:true}).count(),0)
 await shot('newer-still-owned')
 await hit(btn('Close reader',recent))
 await recent.waitFor({state:'hidden'})
 await page.waitForFunction(()=>document.activeElement?.matches('[data-tour="book-open"]'))
 // The same exact bytes must still work when deliberately requested now.
 await openDownload()
 const old=page.getByRole('dialog',{name:'Reading: '+titleA,exact:true})
 await old.getByText(sentenceA,{exact:true}).waitFor()
 const finished=await shelf()
 assert.ok(finished.some(entry=>entry.id==='download:'+item.id&&entry.hasCachedFile===true))
 assert.ok(finished.some(entry=>entry.id===exactBefore[0].id))
 assert.deepEqual(requests,['HEAD','GET','HEAD','GET'])
 assert.deepEqual(await page.evaluate(()=>window.reader258.unexpected),[])
 assert.deepEqual(outside,[])
 assert.deepEqual(errors,[])
 await shot('deliberate-download')
 const receipt={revision,productDelta,compiled,width,touch,orientation:width===844?'landscape':'portrait-or-desktop',
  localBytes:sha(local),downloadedBytes:sha(downloaded),requests,shots,latestReaderAndShelfRetained:true,
  realHeadAndBody:true,olderStillOpensWhenRequested:true,focusRestored:true,installedStorage:false,realProvider:false}
 if(out)writeFileSync(path.join(out,`reader-race-${width}.json`),JSON.stringify(receipt,null,2)+'\n')
 console.log(JSON.stringify(receipt))
 }finally{releaseRead();await context.close()}
}finally{await browser.close()}
