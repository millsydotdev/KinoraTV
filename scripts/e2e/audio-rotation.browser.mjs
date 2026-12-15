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
assert.ok(!routeLayout || ['narrow', 'tv'].includes(routeLayout), 'Use narrow or tv')
const exact = {}
if(routeLayout){
 const sha = bytes => createHash('sha256').update(bytes).digest('hex')
 exact.head = execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
 assert.match(process.env.KINORA_E2E_EXPECTED_SHA??'',/^[0-9a-f]{40}$/)
 assert.equal(exact.head,process.env.KINORA_E2E_EXPECTED_SHA)
 exact.productDelta = sha(execFileSync('git',['diff','--binary','HEAD','--','src','src-tauri/src','package.json','index.html']))
 assert.equal(exact.productDelta,process.env.KINORA_274_PRODUCT_DELTA??sha(''),'Use the exact approved product tree')
 exact.builtIndex = sha(readFileSync(process.env.KINORA_274_DIST_INDEX??'dist/index.html'))
 const served = await fetch(base+'/',{redirect:'error'})
 assert.ok(served.ok)
 assert.equal(sha(Buffer.from(await served.arrayBuffer())),exact.builtIndex,'The local preview must serve the exact recorded compiled index')
}
const viewport = routeLayout === 'tv' ? {width:1920,height:1080} : routeLayout === 'narrow' ? {width:1024,height:768} : {width:390,height:844}
const wav=Buffer.alloc(44+16000*(routeLayout ? 180 : 40))
wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16)
wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28)
wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40)
for(let i=44;i<wav.length;i+=2) wav.writeInt16LE(Math.round(800*Math.sin((i-44)*0.12)),i)
const browser=await pw.launch({args:ch?.args.filter(arg=>arg!=='--single-process'),executablePath:process.env.KINORA_CHROMIUM ?? await ch.executablePath(),headless:true})
async function withCase(test){
 const context=await browser.newContext({viewport,hasTouch:!routeLayout,serviceWorkers:'block',reducedMotion:'reduce'})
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

try{
 await withCase(async (page)=>{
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
