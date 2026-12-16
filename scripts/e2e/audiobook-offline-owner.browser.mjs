#!/usr/bin/env node
// #246: authored feed import, guarded saved-chapter HEAD race, real MP3 and a saved audiobook bookmark.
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
assert.equal(productDelta,process.env.KINORA_246_PRODUCT_DELTA??sha(''))
const compiled=sha(readFileSync(path.join(process.env.KINORA_APP_DIST??'dist','index.html')))
const preview=await fetch(base+'/',{redirect:'error'})
assert.ok(preview.ok)
assert.equal(sha(Buffer.from(await preview.arrayBuffer())),compiled)
const require=createRequire(process.env.PW_REQUIRE)
const {chromium}=require('playwright-core')
const packed=process.env.KINORA_CHROMIUM?null:require('@sparticuz/chromium')
const engine=packed?.default??packed
const width=Number(process.env.KINORA_246_WIDTH)
assert.ok([1440,390].includes(width),'One viewport per runner.')
const touch=width===390, out=process.env.KINORA_E2E_EVIDENCE_DIR
if(out)mkdirSync(out,{recursive:true})
const version=JSON.parse(readFileSync('package.json','utf8')).version
const root='https://owned-audio-book-246.invalid', feed=root+'/book.xml', title='A Field Guide to Harbours'
const first={name:'The Harbour',source:root+'/harbour.mp3',handle:'http://kstream.localhost/downloads/book-246-one/video.mp3'}
const second={name:'The Lighthouse',source:root+'/lighthouse.mp3',handle:'http://kstream.localhost/'+'0246'.repeat(8)}
const tone=frequency=>execFileSync(process.env.FFMPEG??'ffmpeg',[
 '-hide_banner','-loglevel','error','-f','lavfi','-i',`sine=frequency=${frequency}:sample_rate=16000:duration=22`,
 '-ar','16000','-c:a','libmp3lame','-b:a','48k','-f','mp3','pipe:1',
],{maxBuffer:256*1024})
const mp3A=tone(311),mp3B=tone(511)
assert.notEqual(sha(mp3A),sha(mp3B))
const chapter=(item,guid,num)=>`<item><title>${item.name}</title><guid isPermaLink="false">${guid}</guid><chapter>${num}</chapter><enclosure url="${item.source}" type="audio/mpeg"/></item>`
const rss=`<rss version="2.0"><channel><title>${title}</title><author>A. Ocean</author><narrator>L. Bay</narrator>`+
 chapter(second,'lighthouse',2)+chapter(first,'harbour',1)+
 '<item><title>Publisher directory</title><link>https://owned-audio-book-246.invalid/directory</link></item></channel></rss>'
const download={id:'book-246-one',url:first.source,title:'A Field Guide to Harbours · The Harbour',kind:'audio',
 extension:'mp3',status:'completed',downloadedBytes:mp3A.length,totalBytes:mp3A.length,createdAt:1,completedAt:2}
const browser=await chromium.launch({headless:true,args:engine?.args.filter(arg=>arg!=='--single-process'),executablePath:process.env.KINORA_CHROMIUM??await engine.executablePath()})
try{
 const context=await browser.newContext({viewport:{width,height:touch?844:900},hasTouch:touch,serviceWorkers:'block',reducedMotion:'reduce'})
 let releaseHead
 const pending=new Promise(resolve=>{releaseHead=resolve})
 const traceNet=[],outside=[]
 let headCount=0
 try{
 await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url())
  if(url.origin===ui)return route.fulfill({response:await route.fetch({url:base+url.pathname+url.search,maxRedirects:0})})
  if(url.href===first.handle||url.href===second.handle){
   const bytes=url.href===first.handle?mp3A:mp3B
   const method=request.method()
   const headers={'Access-Control-Allow-Origin':ui,'Access-Control-Expose-Headers':'Content-Length, Content-Range','Accept-Ranges':'bytes','Cache-Control':'no-store'}
   traceNet.push({method,url:url.href})
   if(method==='HEAD'){
    assert.equal(url.href,first.handle)
    if(++headCount===1)await pending
    return route.fulfill({status:200,contentType:'audio/mpeg',headers:{...headers,'Content-Length':String(bytes.length)}})
   }
   assert.equal(method,'GET')
   const [,a,b]=request.headers().range?.match(/^bytes=(\d+)-(\d*)$/)||[]
   const lo=Number(a??0),hi=Math.min(b?Number(b):bytes.length-1,bytes.length-1)
   if(lo>hi)return route.fulfill({status:416,headers:{...headers,'Content-Range':'bytes */'+bytes.length}})
   if(a)headers['Content-Range']=`bytes ${lo}-${hi}/${bytes.length}`
   return route.fulfill({status:a?206:200,headers,contentType:'audio/mpeg',body:bytes.subarray(lo,hi+1)})
  }
  if(url.protocol==='data:'||url.href.startsWith('blob:'+ui+'/'))return route.continue()
  if(url.origin===root||url.host==='kstream.localhost')outside.push(url.href)
  return route.abort()
 })
 await context.addInitScript(({version,feed,rss,first,second,download})=>{
  if(location.origin!=='http://tauri.localhost')return
  const seed=(key,value)=>{if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(value))}
  localStorage.setItem('kinora.version.v1',version)
  seed('kinora.profiles.v1',[{id:'default',name:'Book Owner',avatarColor:'#335775',avatarIcon:'user',isKids:false,createdAt:1},
   {id:'book-guest-246',name:'Book Guest',avatarColor:'#448877',avatarIcon:'user',isKids:false,createdAt:2}])
  if(!localStorage.getItem('kinora.active_profile.v1'))localStorage.setItem('kinora.active_profile.v1','default')
  for(const profile of ['default','book-guest-246']){
   const suffix=profile==='default'?'':'.'+profile
   seed('kinora.prefs.v2'+suffix,{demoMode:false,soundFeedback:false,contextualGuidance:false})
   seed('kinora.onboarding.v2'+suffix,{version:2,status:'completed',path:'easy',step:'done',interests:['audiobooks'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[]})
   seed('kinora.whats_new_seen.v2.'+profile,{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
  }
  const trace={feeds:[],download:[],opens:[],closed:[],unexpected:[],seeked:[]}
  window.audiobook246=trace
  document.addEventListener('seeked',event=>{
   if(event.target instanceof HTMLAudioElement)trace.seeked.push({url:event.target.currentSrc,time:event.target.currentTime,trusted:event.isTrusted})
  },true)
  window.isTauri=true
  window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
  let session=24600
  const active=new Set()
  window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 0},unregisterCallback(){},convertFileSrc:v=>v,
   async invoke(cmd,args={}){
    const deny=()=>{trace.unexpected.push(cmd);throw {code:'blocked',message:'Unowned storyboard operation.'}}
    switch(cmd){
     case 'app_info':return{name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
     case 'get_platform_mode':return{mode:'desktop',serverUrl:null,isServerActive:false,activeConnections:0,trustedDevicesCount:0}
     case 'load_sources':return{sources:[],guides:[],mappings:[],xtreamSources:[],notice:null}
     case 'get_local_libraries':case 'dvr_get_recordings':case 'dvr_get_rules':return[]
     case 'fetch_feed_xml':
      if(args.url!==feed||!args.accept?.includes('application/rss+xml'))return deny()
      trace.feeds.push(args.url);return rss
     case 'start_download':
      if(args.url!==first.source||args.kind!=='audio'||args.extension!=='mp3'||localStorage.getItem('kinora.active_profile.v1')!=='default')return deny()
      localStorage.setItem('owned-246-download','saved')
      trace.download.push({id:download.id,url:args.url});return download
     case 'get_downloads':return localStorage.getItem('owned-246-download')==='saved'?[download]:[]
     case 'open_stream':
      if(args.url!==second.source||localStorage.getItem('kinora.active_profile.v1')!=='default')return deny()
      active.add(++session);trace.opens.push({url:args.url,session});return {url:second.handle,session,format:'direct'}
     case 'close_stream':
      if(!active.delete(args.session))return deny()
      trace.closed.push(args.session);return null
     default:return null
    }
   }
  }
 },{version,feed,rss,first,second,download})
 const page=await context.newPage()
 const faults=[]
 page.setDefaultTimeout(10_000)
 page.on('pageerror',error=>faults.push(error.message))
 const shelf=page.getByRole('region',{name:'Audiobook shelf',exact:true})
 const bar=page.getByRole('complementary',{name:'Audio Playback Bar'})
 const btn=(name,scope=page)=>scope.getByRole('button',{name,exact:typeof name==='string'})
 const hit=loc=>touch?loc.tap():loc.press('Enter')
 const healthy=(url,min)=>page.waitForFunction(({url,min})=>{
  const a=document.querySelector('.audio-player-bar audio')
  return a?.currentSrc===url&&a.readyState>=2&&!a.paused&&a.currentTime>min&&a.webkitAudioDecodedByteCount>0?
    {time:a.currentTime,bytes:a.webkitAudioDecodedByteCount}:null
 },{url,min}).then(h=>h.jsonValue())
 const trace=()=>page.evaluate(()=>window.audiobook246)
 const saved=btn('Play saved '+first.name,shelf)
 const shot=async name=>{if(out)await page.screenshot({path:path.join(out,`book-${name}-${width}.png`),animations:'disabled'})}
 await page.goto(ui+'/audiobooks')
 await shelf.getByLabel('Public audiobook feed address').fill(feed)
 await hit(btn('Add audiobook',shelf))
 await shelf.getByRole('heading',{name:title,exact:true}).waitFor()
 await shelf.getByText('Credited: A. Ocean · Narrated by L. Bay',{exact:true}).waitFor()
 assert.deepEqual(await shelf.locator('.audiobook-chapter-list li strong').allTextContents(),['1. The Harbour','2. The Lighthouse'])
 await hit(btn('Save '+first.name+' offline',shelf))
 await saved.waitFor()
 const savedIds=async()=>page.evaluate(()=>JSON.parse(localStorage.getItem('kinora.audiobook_offline_ids.v1.default')??'{}'))
 const firstBinding=await savedIds()
 assert.deepEqual(Object.values(firstBinding),[download.id])
 const waitHead=page.waitForRequest(r=>r.url()===first.handle&&r.method()==='HEAD')
 await hit(saved);await waitHead
 assert.equal(await saved.getAttribute('aria-disabled'),'true')
 await hit(btn('Play '+second.name,shelf))
 const before=await healthy(second.handle,.4)
 await shot('newer-chapter')
 releaseHead()
 await page.waitForFunction(()=>document.querySelector('[aria-label="Play saved The Harbour"]')?.getAttribute('aria-disabled')==='false')
 const after=await healthy(second.handle,before.time+.35)
 assert.equal(traceNet.filter(entry=>entry.method==='GET'&&entry.url===first.handle).length,0,'Retired HEAD cannot open chapter A.')
 assert.deepEqual(await savedIds(),firstBinding)
 const heading=touch?'Open Now Playing: '+second.name:'Expand Now Playing Visualizer'
 await hit(btn(heading,bar))
 const player=page.getByRole('dialog')
 const summary=player.getByText('Bookmarks for this recording (0)',{exact:true})
 await hit(summary)
 await player.getByLabel('Bookmark name (optional)').fill('Lighthouse marker')
 await hit(btn('Bookmark current position',player))
 await btn('Jump to Lighthouse marker',player).waitFor()
 await page.keyboard.press('Escape')
 await player.waitFor({state:'hidden'})
 await hit(saved)
 assert.ok((await healthy(first.handle,.4)).bytes>0,'The same saved chapter must work when deliberately chosen again.')
 assert.equal(headCount,2)
 const final=await trace()
 assert.deepEqual(final.feeds,[feed])
 assert.deepEqual(final.download,[{id:download.id,url:first.source}])
 assert.deepEqual(final.opens.map(item=>item.url),[second.source])
 assert.deepEqual(final.unexpected,[])
 assert.deepEqual(outside,[])
 assert.deepEqual(faults,[])
 await shot('deliberate-saved-play')
 const receipt={revision,productDelta,compiled,width,touch,chapterAsha:sha(mp3A),chapterBsha:sha(mp3B),
  race:{headCount,before,after,firstRetiredDidNotDecode:true,latestSecondDecoded:true,explicitSavedDecoded:true},
  authorAndNarrator:true,exactChapterOrder:true,bookmarkSaved:true,nativeDisk:false,realProvider:false}
 if(out)writeFileSync(path.join(out,`audiobook-${width}.json`),JSON.stringify(receipt,null,2)+'\n')
 console.log(JSON.stringify(receipt))
 }finally{releaseHead();await context.close()}
}finally{await browser.close()}
