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
const cover=root+'/lantern-cover.png'
const coverPng=Buffer.from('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','base64')
const tone=frequency=>execFileSync(process.env.FFMPEG??'ffmpeg',[
 '-hide_banner','-loglevel','error','-f','lavfi','-i',`sine=frequency=${frequency}:sample_rate=16000:duration=22`,
 '-ar','16000','-c:a','libmp3lame','-b:a','48k','-f','mp3','pipe:1',
],{maxBuffer:256*1024})
const mp3A=tone(311),mp3B=tone(511)
assert.notEqual(sha(mp3A),sha(mp3B))
const chapter=(item,guid,num)=>`<item><title>${item.name}</title><guid isPermaLink="false">${guid}</guid><chapter>${num}</chapter><enclosure url="${item.source}" type="audio/mpeg"/></item>`
const rss=`<rss version="2.0"><channel><title>${title}</title><author>A. Ocean</author><narrator>L. Bay</narrator><image><url>${cover}</url></image>`+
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
 await context.addInitScript(({version,feed,rss,first,second,download,cover,coverBytes})=>{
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
     case 'fetch_artwork':
      if(args.url===cover)return {artwork:{mimeType:'image/png',bytes:coverBytes},failure:null}
      return {artwork:null,failure:null}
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
 },{version,feed,rss,first,second,download,cover,coverBytes:[...coverPng]})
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
 const editionCover=shelf.getByRole('img',{name:'Cover for '+title,exact:true})
 await editionCover.waitFor()
 await page.waitForFunction(()=>{const img=document.querySelector('.audiobook-edition-cover img');return img?.complete&&img.naturalWidth===32&&img.naturalHeight===48})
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
 if(touch) await hit(player.getByText('Listening tools',{exact:true}))
 const speedLabel=touch?'Playback speed: 1×':'Playback speed 1x'
 await hit(btn(speedLabel,player))
 await btn(touch?'Playback speed: 1.25×':'Playback speed 1.25x',player).waitFor()
 await page.waitForFunction(url=>{const a=document.querySelector('.audio-player-bar audio');return a?.currentSrc===url&&!a.paused&&a.playbackRate===1.25},second.handle)
 await healthy(second.handle,after.time+.35)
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
 assert.equal(await page.locator('.audio-player-bar audio').evaluate(a=>a.playbackRate),1.25,'Owner speed applies to the saved chapter too.')
 const showTimer=async()=>{
  if(touch){
   await hit(btn('More audio controls',bar))
   await hit(bar.getByRole('menuitem',{name:/^Sleep timer/}))
  }else await hit(btn('Sleep timer',bar))
 }
 await showTimer()
 await hit(btn('15 minutes'))
 if(touch){
  await hit(btn('More audio controls',bar))
  await bar.getByRole('menuitem',{name:/^Sleep timer 15 min$/i}).waitFor()
  await hit(bar.getByRole('menuitem',{name:/^Sleep timer/}))
 }else{
  await page.waitForFunction(()=>document.querySelector('[aria-label="Sleep timer"]')?.textContent?.match(/1[45]m/))
  await showTimer()
 }
 await hit(btn('Turn off timer'))
 const advanced=await healthy(first.handle,3.25)
 await hit(btn('Pause audio',bar))
 const pausedPosition=await page.waitForFunction(url=>{
  const a=document.querySelector('.audio-player-bar audio')
  return a?.paused&&a.currentSrc===url&&a.currentTime>=3.25?a.currentTime:null
 },first.handle).then(h=>h.jsonValue())
 assert.ok(pausedPosition>=advanced.time)
 const [chapterId]=Object.keys(firstBinding)
 const savedPosition=await page.waitForFunction(({chapterId,paused})=>{
  const item=JSON.parse(localStorage.getItem('kinora.podcast.progress.v1')??'{}')['audiobook:'+chapterId]
  if(!item?.isFinished&&item?.positionMs>0&&Math.abs(item.positionMs/1000-paused)<.15)return item.positionMs/1000
 },{chapterId,paused:pausedPosition}).then(x=>x.jsonValue())
 assert.deepEqual((await trace()).unexpected,[])
 const reloaded=await page.reload({waitUntil:'domcontentloaded'})
 assert.ok(reloaded?.ok())
 assert.equal(sha(await reloaded.body()),compiled)
 // The Books view restores its saved shelf but deliberately opens with no selected edition.
 // Re-select the persisted book instead of re-importing it or seeding a download after boot.
 const savedShelfPicker=shelf.getByLabel('Your audiobooks',{exact:true})
 await savedShelfPicker.selectOption({label:title+' · A. Ocean'})
 await shelf.getByRole('heading',{name:title,exact:true}).waitFor()
 assert.deepEqual(await savedIds(),firstBinding,'Reload must preserve the original chapter-to-download binding.')
 assert.equal(await page.evaluate(()=>localStorage.getItem('owned-246-download')),'saved')
 await saved.waitFor()
 await hit(saved)
 const seeked=await page.waitForFunction(({url,t})=>window.audiobook246.seeked.find(e=>e.trusted&&e.url===url&&Math.abs(e.time-t)<.25),{url:first.handle,t:savedPosition}).then(x=>x.jsonValue())
 const resumed=await healthy(first.handle,savedPosition+.08)
 assert.deepEqual((await trace()).feeds,[],'Reload must not fetch the imported feed again.')
 assert.deepEqual((await trace()).download,[],'Reload must not download the saved chapter again.')
 assert.deepEqual((await trace()).opens,[],'Offline resume must never open the original online artwork or media URL.')
 assert.deepEqual((await trace()).unexpected,[])
 assert.deepEqual(outside,[])
 assert.deepEqual(faults,[])
 await shot('saved-progress-and-speed')
 // Only clocks advance artificially. Keep the exact actual saved-book decoder and inspect retirement.
 const ownedDecoder=await page.locator('.audio-player-bar audio').elementHandle()
 await page.clock.install()
 await showTimer()
 await hit(btn('15 minutes'))
 await page.clock.fastForward(898_000)
 const beforeDeadline=await ownedDecoder.evaluate(a=>({src:a.currentSrc,playing:!a.paused&&!a.ended,connected:a.isConnected,bytes:a.webkitAudioDecodedByteCount}))
 assert.equal(beforeDeadline.src,first.handle)
 assert.ok(beforeDeadline.playing&&beforeDeadline.connected&&beforeDeadline.bytes>0,'A delayed tick before the deadline must not stop the real chapter.')
 await page.clock.fastForward(3_000)
 await bar.waitFor({state:'hidden'})
 assert.deepEqual(await ownedDecoder.evaluate(a=>({paused:a.paused,connected:a.isConnected})),{paused:true,connected:false})
 await shot('sleep-deadline-retired-decoder')
 if(process.env.KINORA_091_STOP_DEADLINE==='1'){
  // Previous case proves a timer stops its own loaded decoder. Now exercise a real
  // Stop while a different countdown is still armed, then start a different chapter.
  await hit(saved)
  const realA=await healthy(first.handle,.4)
  const stoppedAudio=await page.locator('.audio-player-bar audio').elementHandle()
  await showTimer()
  await hit(btn('15 minutes'))
  const armObservedAt=await page.evaluate(()=>Date.now())
  await page.clock.fastForward(870_000)
  assert.ok(await stoppedAudio.evaluate(a=>a.isConnected&&!a.paused&&!a.ended&&a.webkitAudioDecodedByteCount>0))
  if(touch){
   await hit(btn('More audio controls',bar))
   await hit(bar.getByRole('menuitem',{name:'Stop playback',exact:true}))
  }else{
   await hit(btn('Stop playback',bar))
  }
  await bar.waitFor({state:'hidden'})
  assert.deepEqual(await stoppedAudio.evaluate(a=>({paused:a.paused,connected:a.isConnected})),{paused:true,connected:false})
  await hit(btn('Play '+second.name,shelf))
  const realB=await healthy(second.handle,.35)
  const nextDecoder=await page.locator('.audio-player-bar audio').elementHandle()
  assert.ok(await nextDecoder.evaluate((element,prior)=>element!==prior,stoppedAudio))
  const beforeOldDeadline=await page.evaluate(()=>Date.now())
  assert.ok(beforeOldDeadline-armObservedAt<900_000,'B must start before the old would-be deadline.')
  await page.clock.fastForward(36_000)
  const afterOldDeadline=await page.evaluate(()=>Date.now())
  assert.ok(afterOldDeadline-armObservedAt>=900_000)
  const stillPlaying=await nextDecoder.evaluate(a=>({src:a.currentSrc,playing:!a.paused&&!a.ended,connected:a.isConnected,
   bytes:a.webkitAudioDecodedByteCount,time:a.currentTime}))
  const newSession={armObservedAt,beforeOldDeadline,afterOldDeadline,realA,realB,stillPlaying}
  if(out)writeFileSync(path.join(out,`091-audio-stop-deadline-${width}.json`),JSON.stringify({revision,productDelta,compiled,width,...newSession},null,2)+'\n')
  await shot('091-new-session-after-old-timer')
  assert.deepEqual([stillPlaying.src,stillPlaying.playing,stillPlaying.connected],[second.handle,true,true],
   'A closed audio session must not stop the different B decoder.')
  assert.ok(stillPlaying.bytes>0)
  assert.ok((await healthy(second.handle,stillPlaying.time+.18)).time>stillPlaying.time,'The same B clock continues after the retired deadline.')
  assert.deepEqual((await trace()).unexpected,[])
  assert.deepEqual(outside,[])
  assert.deepEqual(faults,[])
 }
 const receipt={revision,productDelta,compiled,width,touch,chapterAsha:sha(mp3A),chapterBsha:sha(mp3B),
  race:{headCount,before,after,firstRetiredDidNotDecode:true,latestSecondDecoded:true,explicitSavedDecoded:true},
  authorAndNarrator:true,exactChapterOrder:true,bookmarkSaved:true,ownerSpeed:1.25,armedAndCancelledSleepTimer:true,sleepDeadlineRetiredRealDecoder:true,
  coldSavedChapterResume:{pausedPosition,savedPosition,seeked,resumed},nativeDisk:false,realProvider:false}
 if(out)writeFileSync(path.join(out,`audiobook-${width}.json`),JSON.stringify(receipt,null,2)+'\n')
 console.log(JSON.stringify(receipt))
 }finally{releaseHead();await context.close()}
}finally{await browser.close()}
