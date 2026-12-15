#!/usr/bin/env node
// Opt-in production preview regression. Creates a disposable browser context
// and authored PCM; no installed-device, physical-rotation or provider claim.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const browserModules = path.resolve(process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const { chromium: pw } = await import(pathToFileURL(path.join(browserModules, 'playwright-core/index.mjs')))
const ch = process.env.KINORA_CHROMIUM
  ? null
  : (await import(pathToFileURL(path.join(browserModules, '@sparticuz/chromium/build/esm/index.js')))).default
const base = new URL(process.env.KINORA_E2E_ORIGIN ?? 'http://127.0.0.1:4191').origin
assert.equal(new URL(base).hostname, '127.0.0.1', 'Use an isolated local preview')
const version = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version
const routeLayout = process.env.KINORA_274_LAYOUT
const guidanceLayout = process.env.KINORA_179_GUIDANCE
assert.ok(!guidanceLayout || ['landscape', 'short-desktop'].includes(guidanceLayout), 'Use landscape or short-desktop')
assert.ok(!(guidanceLayout && routeLayout), 'Run each playback acceptance arm independently')
assert.ok(!routeLayout || ['narrow', 'tv'].includes(routeLayout), 'Use narrow or tv')
const exact = {}
if(routeLayout || guidanceLayout){
 const sha = bytes => createHash('sha256').update(bytes).digest('hex')
 exact.head = execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
 assert.match(process.env.KINORA_E2E_EXPECTED_SHA??'',/^[0-9a-f]{40}$/)
 assert.equal(exact.head,process.env.KINORA_E2E_EXPECTED_SHA)
 exact.productDelta = sha(execFileSync('git',['diff','--binary','HEAD','--','src','src-tauri/src','package.json','index.html']))
 assert.equal(exact.productDelta,(guidanceLayout ? process.env.KINORA_179_PRODUCT_DELTA : process.env.KINORA_274_PRODUCT_DELTA)??sha(''),'Use the exact approved product tree')
 exact.builtIndex = sha(readFileSync((guidanceLayout ? process.env.KINORA_179_DIST_INDEX : process.env.KINORA_274_DIST_INDEX)??'dist/index.html'))
 const served = await fetch(base+'/',{redirect:'error'})
 assert.ok(served.ok)
 assert.equal(sha(Buffer.from(await served.arrayBuffer())),exact.builtIndex,'The local preview must serve the exact recorded compiled index')
}
const viewport = guidanceLayout ? {width:1024,height:768} : routeLayout === 'tv' ? {width:1920,height:1080} : routeLayout === 'narrow' ? {width:1024,height:768} : {width:390,height:844}
const wav=Buffer.alloc(44+16000*(routeLayout || guidanceLayout ? 180 : 40))
wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16)
wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28)
wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40)
for(let i=44;i<wav.length;i+=2) wav.writeInt16LE(Math.round(800*Math.sin((i-44)*0.12)),i)
const browser=await pw.launch({args:ch?.args.filter(arg=>arg!=='--single-process'),executablePath:process.env.KINORA_CHROMIUM ?? await ch.executablePath(),headless:true})
async function withCase(test){
 const context=await browser.newContext({viewport,hasTouch:guidanceLayout ? guidanceLayout==='landscape' : !routeLayout,serviceWorkers:'block',reducedMotion:'reduce'})
 try{
 const page=await context.newPage(); page.setDefaultTimeout(10000)
 await page.route('**/*', async r=>{
   const u=new URL(r.request().url())
   if(u.protocol==='data:'||u.href.startsWith('blob:'+base+'/'))return r.continue()
   if(u.origin!==base) return r.abort()
   if(!['/rotation-authored.wav','/rotation-guest.wav'].includes(u.pathname)) return r.continue()
   const [,first,last]=r.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/)||[]
   if(first){
      const lo=Number(first),hi=last ? Math.min(Number(last),wav.length-1) : wav.length-1
      if(lo>hi) return r.fulfill({status:416,headers:{'content-range':'bytes */'+wav.length}})
      return r.fulfill({status:206,body:wav.subarray(lo,hi+1),contentType:'audio/wav',headers:{'accept-ranges':'bytes','content-range':'bytes '+lo+'-'+hi+'/'+wav.length}})
   }
   return r.fulfill({body:wav,contentType:'audio/wav',headers:{'accept-ranges':'bytes'}})
 })
 await page.addInitScript(({version,base,routeLayout})=>{
   if(localStorage.getItem('rotation.seed'))return
   localStorage.setItem('rotation.seed','1')
   localStorage.setItem('kinora.version.v1',version)
   localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
   localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:true,...(routeLayout ? {viewMode:routeLayout==='tv'?'tv':'desktop',layoutMode:routeLayout==='tv'?'tv':'standard',sidebarCollapsed:false,soundFeedback:false,contextualGuidance:false} : {})}))
   localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Fixture',avatarColor:'#e50d24',avatarIcon:'user',isKids:false,createdAt:1},{id:'rotation-guest',name:'Other Fixture',avatarColor:'#777777',avatarIcon:'user',isKids:false,createdAt:2}]))
   localStorage.setItem('kinora.active_profile.v1','default')
   const mk = versions=>JSON.stringify({versions,features:[],pendingVersions:[],deferredVersions:[]})
   localStorage.setItem('kinora.whats_new_seen.v2.default',mk([version]))
   localStorage.setItem('kinora.whats_new_seen.v2.rotation-guest',mk([version]))
   const date=new Date().toISOString()
   localStorage.setItem('kinora.podcast.subscriptions.v1',JSON.stringify([{id:'rotation-show',title:'Release Proof Show',author:'Local Author',feedUrl:base+'/rotation-fictional-feed.xml',subscribedAt:date,lastRefreshedAt:date,episodesCount:2}]))
   localStorage.setItem('kinora.podcast.subscriptions.v1.rotation-guest',JSON.stringify([{id:'rotation-guest-show',title:'Other Fixture Show',author:'Other Local Author',feedUrl:base+'/rotation-guest.xml',subscribedAt:date,lastRefreshedAt:date,episodesCount:1}]))
   localStorage.setItem('kinora.podcast.episodes.v1.rotation-guest',JSON.stringify({'rotation-guest-show':[{id:'rotation-guest-episode',guid:'rotation-guest-episode',podcastId:'rotation-guest-show',title:'Other Fixture Episode',description:'Other household member only',publishedDate:date,duration:'0:40',durationMs:40000,audioUrl:base+'/rotation-guest.wav',mimeType:'audio/wav'}]}))
   localStorage.setItem('kinora.podcast.episodes.v1',JSON.stringify({'rotation-show':[{id:'rotation-episode',guid:'rotation-episode',podcastId:'rotation-show',title:'Proof Audio Episode',description:'Local authors only',publishedDate:date,duration:'0:40',durationMs:40000,audioUrl:base+'/rotation-authored.wav',mimeType:'audio/wav'},{id:'rotation-next',guid:'rotation-next',podcastId:'rotation-show',title:'Second Audio Episode',description:'Queued separately',publishedDate:date,duration:'0:40',durationMs:40000,audioUrl:base+'/rotation-authored.wav',mimeType:'audio/wav'}]}))
 },{version,base,routeLayout})
 await test(page)
 } finally {await context.close()}
}
async function checkCrossRoute(page) {
 const audio = page.locator('aside.audio-player-bar audio')
 const main = page.locator('#main')
 const nav = page.locator('aside.sidebar')
 const observations=[]
 const layoutMode=routeLayout==='tv'?'tv':'desktop'
 const hit=locator=>locator.press('Enter')
 const go=async (name, path, group)=>{
   let destinations = nav
   if(group){
     const toggle=nav.getByRole('button',{name:group,exact:true})
     if(await toggle.getAttribute('aria-expanded')!=='true')await hit(toggle)
     await page.waitForFunction(label => [...document.querySelectorAll('aside.sidebar button[aria-controls]')].some(button =>
       button.getAttribute('aria-label') === label && button.getAttribute('aria-expanded') === 'true' &&
       document.getElementById(button.getAttribute('aria-controls'))), group)
     const owner=await toggle.getAttribute('aria-controls')
     assert.match(owner, /^sidebar-(children|flyout)-[a-z-]+$/)
     destinations=page.locator('#'+owner)
   }
   const link=destinations.getByRole('link',{name,exact:true})
   assert.equal(await link.getAttribute('href'),path)
   await hit(link)
   await page.waitForURL(base+path)
 }
 const continuity=async (stage)=>{
   const before=await page.evaluate(()=>window.kinoraD10Decoder?.currentTime)
   await page.waitForFunction(prior=>{
     const el=document.querySelector('aside.audio-player-bar audio')
     return el===window.kinoraD10Decoder&&!el.paused&&el.readyState>=2&&el.currentTime>prior
   },before)
   const result=await page.evaluate(()=>({
     pathname:location.pathname, clock:window.kinoraD10Decoder.currentTime,
     mode:document.documentElement.dataset.mode,
     width:document.documentElement.clientWidth, scrollWidth:document.documentElement.scrollWidth,
     decoderCount:document.querySelectorAll('aside.audio-player-bar audio').length,
     source:new URL(window.kinoraD10Decoder.currentSrc).pathname
   }))
   assert.equal(result.mode,layoutMode)
   assert.equal(result.decoderCount,1)
   assert.equal(result.source,'/rotation-authored.wav')
   assert.ok(result.scrollWidth<=result.width+1,stage+': horizontal overflow')
   const evidence = process.env.KINORA_E2E_EVIDENCE_DIR
   if (evidence) {
     mkdirSync(evidence, { recursive: true })
     const shot = routeLayout+'-'+String(observations.length+1).padStart(2,'0')+'.png'
     result.screenshot = { filename: shot, sha256: createHash('sha256').update(await page.screenshot({
       path:path.join(evidence,shot),animations:'disabled'
     })).digest('hex') }
   }
   observations.push({stage,...result})
 }

 await page.goto(base)
 await page.waitForFunction(mode=>document.documentElement.dataset.mode===mode,layoutMode)
 await go('Podcasts','/podcasts','Audio')
 await hit(main.getByRole('button',{name:'Play Proof Audio Episode',exact:true}))
 await page.waitForFunction(()=>{
   const el=document.querySelector('aside.audio-player-bar audio')
   return el&&!el.paused&&el.readyState>=2&&el.currentTime>0.25
 })
 await audio.evaluate(el=>{window.kinoraD10Decoder=el})
 await continuity('actual podcast start')

 for(const [name,path,heading] of [['Radio','/radio','Internet Radio & Broadcasters'],['Music','/music','Music Discovery & Archives'],['Audiobooks','/audiobooks','Audiobooks & Spoken Word']]){
   await go(name,path,'Audio')
   await main.getByRole('heading',{name:heading,exact:true}).first().waitFor()
   await continuity(name+' route retains the actual podcast')
 }

 await go('Books','/books')
 const openBook=main.getByRole('button',{name:'Open a local book',exact:true})
 await openBook.waitFor()
 await openBook.focus()
 await main.locator('input[type="file"]').setInputFiles({
   name:'d10-reader-proof.txt', mimeType:'text/plain',
   buffer:Buffer.from('# Chapter one\n\nLocal reader text while the same decoded audio continues.\n\n# Chapter two\n\nThis is a second chapter.')
 })
 const reader=page.getByRole('dialog',{name:'Reading: d10 reader proof',exact:true})
 await reader.getByText('Local reader text while the same decoded audio continues.',{exact:true}).waitFor()
 await continuity('actual local Reader open')
 await hit(reader.getByRole('button',{name:'Close reader',exact:true}))
 await reader.waitFor({state:'hidden'})
 const saved=main.getByRole('button',{name:'d10 reader proof (TXT)',exact:true})
 await hit(saved)
 await reader.waitFor()
 await hit(reader.getByRole('button',{name:'Close reader',exact:true}))
 await reader.waitFor({state:'hidden'})
 await page.waitForFunction(()=>document.activeElement?.textContent?.includes('d10 reader proof'))
 await continuity('same Reader reopened and exact shelf opener regained focus')

 for(const [name,path,heading] of [
   ['Documentaries','/documentaries','Documentaries'],
   ['News','/news','News & Current Affairs'],
   ['Sports','/sports','Explore sports sources'],
   ['Education','/education','Education'],
   ['Culture & Arts','/culture','Art, Culture & Performance'],
   ['Nature & Space','/nature-science','Nature, Science & Space'],
   ['Gaming','/gaming','Gaming & Interactive Media'],
   ['Languages','/language','Language & International Media'],
   ['Media Archives','/archives','Media Archives & Public Collections'],
 ]){
   await go(name,path,'Discover')
   await main.getByRole('heading',{name:heading,exact:true}).first().waitFor()
   await continuity(name+' route retains decoder')
 }
 await go('Podcasts','/podcasts','Audio')
 await continuity('return to original Podcast')
 console.log(JSON.stringify({scope:'274 cross-route portion only, no hardware or provider claim',routeLayout,...exact,observations}))
}

async function checkGuidanceAroundPlayback(page) {
 const touch=guidanceLayout==='landscape'
 const short=touch?{width:568,height:320}:{width:960,height:440}
 const errors=[]
 page.on('pageerror',error=>errors.push(error.message))
 const hit=element=>touch?element.tap():element.click()
 const audio=page.locator('aside.audio-player-bar audio')
 const panel=page.locator('.guided-tour-callout[data-material-surface="tourGuidance"]')
 const classic=page.locator('[data-tour="appearance-product-preset"].is-classic')
 const next=panel.getByRole('button',{name:'Next',exact:true})
 const reading=()=>page.evaluate(()=>{
   const owner=window.kinora179Audio
   const panel=document.querySelector('.guided-tour-callout')
   const dock=document.querySelector('aside.audio-player-bar')
   const target=document.querySelector('[data-tour="appearance-product-preset"].is-classic')
   const chosen=document.querySelector('[data-tour="appearance-product-preset"].is-spatial')
   const transport=dock?.querySelector('button[aria-label="Pause audio"]')
   const viewport=window.visualViewport
   const visual={left:viewport?.offsetLeft??0,top:viewport?.offsetTop??0,width:viewport?.width??innerWidth,height:viewport?.height??innerHeight}
   const box=node=>{
     const r=node?.getBoundingClientRect()
     return r?{left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}:null
   }
   const area=(a,b)=>a&&b?Math.max(0,Math.min(a.right,b.right)-Math.max(a.left,b.left))*Math.max(0,Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)):0
   const hit=node=>{
     const r=box(node)
     if(!r)return null
     const left=Math.max(r.left,visual.left),right=Math.min(r.right,visual.left+visual.width)
     const top=Math.max(r.top,visual.top),bottom=Math.min(r.bottom,visual.top+visual.height)
     if(right-left<8||bottom-top<8)return null
     // Probe the centre of the currently visible area instead of trusting DOM visibility.
     const point={x:(left+right)/2,y:(top+bottom)/2}
     return node.contains(document.elementFromPoint(point.x,point.y))?point:null
   }
   const p=box(panel),d=box(dock)
   return {viewport:visual, panel:p,dock:d, target:box(target), anchor:box(chosen),dockOverlap:area(p,d),
     targetOverlap:area(p,box(target)),anchorOverlap:area(p,box(chosen)),targetPoint:hit(target),transportPoint:hit(transport),
     step:panel?.querySelector('h2')?.textContent,placement:panel?.dataset.placement,
     playing:!!owner&&!owner.paused,clock:owner?.currentTime,pauses:window.kinora179Pauses}
 })
 const continuity=async()=>{
   const before=await page.evaluate(()=>window.kinora179Audio.currentTime)
   await page.waitForFunction(before=>{
     const el=document.querySelector('aside.audio-player-bar audio')
     return el===window.kinora179Audio && !el.paused && el.readyState>=2 &&
       el.currentTime>before && new URL(el.currentSrc).pathname==='/rotation-authored.wav'
   },before)
 }
 await page.goto(base+'/podcasts')
 await hit(page.getByRole('button',{name:'Play Proof Audio Episode',exact:true}))
 await page.waitForFunction(()=>{
   const el=document.querySelector('aside.audio-player-bar audio')
   return el&&!el.paused&&el.readyState>=2&&el.currentTime>0.25
 })
 await audio.evaluate(el=>{
   window.kinora179Audio=el
   window.kinora179Pauses=0
   el.addEventListener('pause',()=>window.kinora179Pauses++)
 })
 const navEvents=[]
 page.on('framenavigated',frame=>{ if(frame===page.mainFrame()) navEvents.push(frame.url()) })
 const navGeometry=async()=>page.evaluate(()=>{
   const links=[...document.querySelectorAll('aside.sidebar a[href="/help"]')]
   return {url:location.href,idx:history.state?.idx??null,events:window.kinora179NavEvents??[],
     drawerOpen:document.querySelector('aside.sidebar')?.classList.contains('is-open')??false,
     currentPage:document.querySelector('#main h1')?.textContent??null,lastSession:localStorage.getItem('kinora.last_session.v1'),
     activeFocus:document.activeElement?.getAttribute('aria-label')??null,
     sameDecoder:window.kinora179Audio===document.querySelector('aside.audio-player-bar audio'),
     paused:window.kinora179Audio?.paused??null,clock:window.kinora179Audio?.currentTime??null,
     links:links.map(link=>{
       const r=link.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)
       return {href:link.getAttribute('href'),inert:!!link.closest('[inert]'),rect:[r.left,r.top,r.width,r.height],
         hit:link.contains(hit),hitOwner:hit?.closest('[aria-label]')?.getAttribute('aria-label')??hit?.tagName??null}
     })}
 })
 await page.evaluate(()=>{
   window.kinora179NavEvents=[]
   const record=(type,label,details)=>window.kinora179NavEvents.push({type,label,path:location.pathname+location.search,...details})
   for(const type of ['pointerdown','keydown','click']) document.addEventListener(type,event=>{
     const el=event.target.closest?.('aside.sidebar a[href="/help"], .page-header .menu-btn')
     if(!el)return
     record(type,el.getAttribute('aria-label'),{trusted:event.isTrusted,key:event.key??null})
     if(type==='click') queueMicrotask(()=>record('click-settled',el.getAttribute('aria-label'),{prevented:event.defaultPrevented}))
   },true)
 })
 let beforeNavigation=null
 try {
   if(touch){
     // Start the mobile arm through the actual handheld drawer, not a link in a responsive desktop rail.
     await page.setViewportSize({width:390,height:844})
     await continuity()
     const opener=page.locator('header.page-header').getByRole('button',{name:'Open menu',exact:true})
     await opener.tap()
     const drawer=page.getByRole('dialog',{name:'Navigation menu',exact:true})
     await drawer.waitFor()
     const help=drawer.getByRole('link',{name:'Help & Learning',exact:true})
     await help.scrollIntoViewIfNeeded()
     assert.equal(await help.getAttribute('href'),'/help')
     beforeNavigation=await navGeometry()
     await help.tap()
   }else{
     const help=page.locator('aside.sidebar').getByRole('link',{name:'Help & Learning',exact:true})
     await help.scrollIntoViewIfNeeded()
     assert.equal(await help.getAttribute('href'),'/help')
     await help.focus()
     assert.equal(await help.evaluate(node=>document.activeElement===node),true)
     beforeNavigation=await navGeometry()
     await page.keyboard.press('Enter')
   }
   await page.waitForURL(url=>url.origin===base&&url.pathname==='/help')
   await page.getByRole('heading',{name:'Find a guide',exact:true}).waitFor()
   await continuity()
 }catch(error){
   console.error(JSON.stringify({scope:'179 real Help transition',guidanceLayout,beforeNavigation,navEvents,after:await navGeometry()}))
   throw error
 }
 console.log(JSON.stringify({scope:'179 real Help transition',guidanceLayout,beforeNavigation,navEvents,after:await navGeometry()}))
 await hit(page.getByRole('button',{name:'Guided tour: Appearance and accessibility',exact:true}))
 await page.waitForURL(url=>url.origin===base&&url.pathname==='/settings/appearance')
 await panel.getByRole('heading',{name:'Choose a coordinated look',exact:true}).waitFor()
 await panel.locator('.guided-tour-cue').waitFor()
 await continuity()
 const originalStyle=await page.evaluate(()=>document.documentElement.dataset.materialStyle)
 await page.setViewportSize(short)
 await classic.scrollIntoViewIfNeeded()
 await page.waitForFunction(({width,height})=>{
   const spot=document.querySelector('[data-tour-spotlight]')
   return spot?.viewBox.baseVal.width===width&&spot.viewBox.baseVal.height===height
 },short)
 await continuity()
 const measured=await reading()
 const issue=measured.dockOverlap>1||!measured.targetPoint||!measured.transportPoint ||
   measured.panel.top<measured.viewport.top-1||measured.panel.bottom>measured.viewport.top+measured.viewport.height+1
 const dir=process.env.KINORA_E2E_EVIDENCE_DIR
 if(dir){
   mkdirSync(dir,{recursive:true})
   const file=path.join(dir,'179-'+guidanceLayout+'.png')
   measured.screenshot={file,sha256:createHash('sha256').update(await page.screenshot({path:file,animations:'disabled'})).digest('hex')}
 }
 console.log(JSON.stringify({scope:'179 shortened viewport with an active decoded audio bar',guidanceLayout,...exact,measured,issue}))
 if(process.env.KINORA_179_GUIDANCE_BASELINE==='1'){
   assert.ok(issue,'baseline must reproduce a measured player collision or a genuinely occluded control')
   return
 }
 assert.ok(!issue,'callout must fit above the playback controls and leave the actual Appearance target clickable')
 assert.match(originalStyle,/optical|spatial|hybrid/)
 if(touch) await page.touchscreen.tap(measured.targetPoint.x,measured.targetPoint.y)
 else await page.mouse.click(measured.targetPoint.x,measured.targetPoint.y)
 await page.waitForFunction(()=>document.documentElement.dataset.materialStyle==='solid')
 await continuity()
 assert.ok(await next.isVisible(),'the same tour remains present after the preview')
 await next.scrollIntoViewIfNeeded()
 const actionPoint=await next.evaluate(button=>{
   const r=button.getBoundingClientRect()
   const owner=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)
   return {x:r.left+r.width/2,y:r.top+r.height/2,hit:button.contains(owner)}
 })
 assert.ok(actionPoint.hit,'the short callout scrolls its real Next action into a hittable location')
 const withAction=await reading()
 assert.equal(withAction.dockOverlap,0,'scrolling guide actions must not move the callout over playback')
 await page.setViewportSize(viewport)
 await hit(page.getByRole('button',{name:'Discard preview',exact:true}))
 await page.waitForFunction(style=>document.documentElement.dataset.materialStyle===style,originalStyle)
 await hit(panel.getByRole('button',{name:'Pause tour',exact:true}))
 await panel.waitFor({state:'hidden'})
 await continuity()
 assert.deepEqual(errors,[])
 assert.equal(await page.evaluate(()=>window.kinora179Pauses),0,'the decoder did not pause and resume unnoticed')
 console.log(JSON.stringify({scope:'179 actual preview click, discard, tour pause and decoder continuity',guidanceLayout,sameDecoder:true,decoderDidNotPause:true}))
}

try{
 await withCase(async (page)=>{
   if(guidanceLayout){await checkGuidanceAroundPlayback(page);return}
   if(routeLayout){await checkCrossRoute(page);return}
   await page.goto(base+'/podcasts')
   await page.getByRole('button',{name:'Queue Second Audio Episode',exact:true}).tap()
   await page.getByRole('button',{name:'Play Proof Audio Episode',exact:true}).tap()
   await page.waitForFunction(()=>{ const audio=document.querySelector('aside.audio-player-bar audio'); return audio && !audio.paused && audio.readyState>=2 && audio.currentTime>0.3 && Number.isFinite(audio.duration) })
   await page.evaluate(()=>{
      window.rotationDecoder=document.querySelector('aside.audio-player-bar audio')
      window.rotationPosition=window.rotationDecoder.currentTime
   })
   const more=page.getByRole('button',{name:'More audio controls',exact:true})
   const queuePhone=page.getByRole('dialog',{name:'Up Next',exact:true})
   const queueDesktop=page.getByRole('dialog',{name:'Audio Queue',exact:true})
   const timerPhone=page.getByRole('dialog',{name:'Sleep timer',exact:true})
   const timerDesktop=page.locator('.audio-timer-popover')
   const switchToDesktop=async()=>{
     await page.setViewportSize({width:980,height:440})
     await page.getByRole('button',{name:'Audio queue',exact:true}).waitFor()
   }
   const switchToPhone=async()=>{
     await page.setViewportSize({width:390,height:844})
     await more.waitFor({state:'attached'})
   }
   const checkTransport=async()=>{
      assert.equal(new URL(page.url()).pathname,'/podcasts')
      assert.equal(await page.evaluate(()=>localStorage.getItem('kinora.active_profile.v1')),'default')
      const prior = await page.evaluate(() => window.rotationDecoder.currentTime)
      await page.waitForFunction(prior=>{
         const audio=document.querySelector('aside.audio-player-bar audio')
         return audio===window.rotationDecoder&&!audio.paused&&audio.currentTime>Math.max(prior,window.rotationPosition)
      },prior)
   }
   if(process.env.KINORA_207_NOW_PLAYING_CLOSE==='1') {
     // Same existing actual local audio fixture, but scope to the main sheet (not Up Next/timer).
     const original=page.getByRole('button',{name:'Open Now Playing: Proof Audio Episode',exact:true})
     await original.waitFor()
     await original.evaluate(node=>{window.rotationMainOpener=node})
     await original.tap()
     const phoneSurface=page.getByRole('dialog',{name:'Now Playing',exact:true})
     await phoneSurface.getByRole('button',{name:'Minimize Now Playing',exact:true}).waitFor()
     await checkTransport()
     await switchToDesktop()
     await phoneSurface.waitFor({state:'hidden'})
     const surface=page.getByRole('dialog',{name:'Now Playing: Proof Audio Episode',exact:true})
     const desktopClose=surface.getByRole('button',{name:'Close now playing overlay',exact:true})
     await desktopClose.waitFor()
     assert.equal(await page.evaluate(()=>window.rotationMainOpener?.isConnected),true,'fixture retains exact original opener')
     await checkTransport()
     const expectedRed=process.env.KINORA_207_NOW_PLAYING_CLOSE_RED==='1'
     if(!expectedRed)await desktopClose.evaluate(node=>{if(node!==document.activeElement)throw Error('Desktop close did not inherit the opened phone sheet focus')})
     // Focus the same known modal control in RED/GREEN and then dispatch real Escape.
     await desktopClose.press('Escape')
     await surface.waitFor({state:'hidden'})
     // Playback advances at least one browser frame after the close settlement.
     await checkTransport()
     if(expectedRed) {
       assert.notEqual(await page.evaluate(()=>document.activeElement===window.rotationMainOpener),true,'baseline may already restore; if so do not count a misbehavior')
     } else{
       await page.waitForFunction(()=>document.activeElement===window.rotationMainOpener)
     }
     console.log(JSON.stringify({scope:'207 main Now Playing phone -> desktop focus',expected:expectedRed?'observed known focus loss':'exact return',sameOwner:true,decodedTransport:true}))
     return
   }
   await more.tap()
   await page.getByRole('menuitem',{name:'Up Next',exact:true}).tap()
   await queuePhone.getByText('Second Audio Episode',{exact:true}).waitFor()
   await page.setViewportSize({width:844,height:390})
   await queuePhone.getByText('Second Audio Episode',{exact:true}).waitFor()
   await switchToDesktop()

   await queueDesktop.getByText('Second Audio Episode',{exact:true}).waitFor()
   await page.waitForFunction(() => document.activeElement instanceof HTMLElement &&
     (document.activeElement.closest('.audio-queue-drawer') ||
      document.activeElement.getAttribute('aria-label') === 'Audio queue'))
   await checkTransport()
   await switchToPhone()
   await queuePhone.getByText('Second Audio Episode',{exact:true}).waitFor()
   await queuePhone.getByRole('button',{name:'Close Up Next',exact:true}).tap()
   await queuePhone.waitFor({state:'hidden'})
   await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'More audio controls')
   await more.tap()
   await page.getByRole('menuitem',{name:'Sleep timer',exact:true}).tap()
   await timerPhone.getByRole('button',{name:'15 minutes',exact:true}).waitFor()
   await switchToDesktop(); await timerDesktop.getByRole('button',{name:'15 minutes',exact:true}).waitFor()
   await page.waitForFunction(() => document.activeElement instanceof HTMLElement &&
     (document.activeElement.closest('.audio-timer-popover') ||
      document.activeElement.getAttribute('aria-label') === 'Sleep timer'))
   assert.equal(await page.locator('.audio-timer-countdown').count(),0,'changing layout must never start a timer')
   await switchToPhone()
   await timerPhone.getByRole('button',{name:'15 minutes',exact:true}).tap()
   await timerPhone.waitFor({state:'hidden'})
   await switchToDesktop()
   await page.locator('.audio-timer-countdown').filter({hasText:/\d/}).waitFor()
   await checkTransport()
   // Switch with the owner's queue still open. The sibling gets its own actual
   // source and an empty queue, not a carried panel, countdown or decoder.
   await page.getByRole('button',{name:'Audio queue',exact:true}).click()
   await queueDesktop.getByText('Second Audio Episode',{exact:true}).waitFor()
   const switchProfile = async (from, to, id) => {
     await page.getByRole('button',{name:'Profile: '+from,exact:true}).click()
     await page.getByRole('menu',{name:'Profile Switcher',exact:true})
       .getByRole('menuitem',{name:to,exact:true}).click()
     await page.getByRole('button',{name:'Profile: '+to,exact:true}).waitFor()
     await page.waitForFunction(id => localStorage.getItem('kinora.active_profile.v1') === id,id)
   }
   await switchProfile('Fixture','Other Fixture','rotation-guest')
   await queueDesktop.waitFor({state:'hidden'})
   await page.getByRole('button',{name:'Play Proof Audio Episode',exact:true}).waitFor({state:'hidden'})
   await page.waitForFunction(() =>
     document.querySelector('aside.audio-player-bar audio') !== window.rotationDecoder &&
     (window.rotationDecoder.paused || !window.rotationDecoder.isConnected))
   await page.getByRole('button',{name:'Play Other Fixture Episode',exact:true}).click()
   await page.waitForFunction(() => {
     const el = document.querySelector('aside.audio-player-bar audio')
     return el && !el.paused && el.currentTime>0.3 && new URL(el.currentSrc).pathname==='/rotation-guest.wav'
   })
   await queueDesktop.waitFor({state:'hidden'})
   await page.getByRole('button',{name:'Audio queue',exact:true}).click()
   await queueDesktop.getByText(/Queue is empty/).waitFor()
   assert.equal(await queueDesktop.getByText('Second Audio Episode',{exact:true}).count(),0)
   assert.equal(await page.locator('.audio-timer-countdown').count(),0)
   await page.keyboard.press('Escape')
   await queueDesktop.waitFor({state:'hidden'})

   await switchProfile('Other Fixture','Fixture','default')
   const playOwner = page.getByRole('button',{name:'Play Proof Audio Episode',exact:true})
   await playOwner.waitFor()
   await queueDesktop.waitFor({state:'hidden'})
   assert.equal(await page.evaluate(() => !!Array.from(document.querySelectorAll('aside.audio-player-bar audio')).find(audio => !audio.paused && !audio.ended)),false,'returning must not autoplay')
   assert.equal(new URL(page.url()).pathname,'/podcasts')
   console.log('PASS #207: active authored audio, Up Next, timer and focus survive responsive changes; sibling profile stays isolated')
 })
}finally{await browser.close()}
