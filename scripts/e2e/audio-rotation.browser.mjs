#!/usr/bin/env node
// Opt-in production preview regression. Creates a disposable browser context
// and authored PCM; no installed-device, physical-rotation or provider claim.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const browserModules = path.resolve(process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const { chromium: pw } = await import(pathToFileURL(path.join(browserModules, 'playwright-core/index.mjs')))
const ch = process.env.KINORA_CHROMIUM
  ? null
  : (await import(pathToFileURL(path.join(browserModules, '@sparticuz/chromium/build/index.js')))).default
const base = new URL(process.env.KINORA_E2E_ORIGIN ?? 'http://127.0.0.1:4191').origin
assert.equal(new URL(base).hostname, '127.0.0.1', 'Use an isolated local preview')
const version = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version
const wav=Buffer.alloc(44+16000*40)
wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16)
wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28)
wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40)
for(let i=44;i<wav.length;i+=2) wav.writeInt16LE(Math.round(800*Math.sin((i-44)*0.12)),i)
const browser=await pw.launch({args:ch?.args,executablePath:process.env.KINORA_CHROMIUM ?? await ch.executablePath(),headless:true})
async function withCase(test){
 const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce'})
 try{
 const page=await context.newPage(); page.setDefaultTimeout(10000)
 await page.route('**/*', async r=>{
   const u=new URL(r.request().url())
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
 await page.addInitScript(({version,base})=>{
   if(localStorage.getItem('rotation.seed'))return
   localStorage.setItem('rotation.seed','1')
   localStorage.setItem('kinora.version.v1',version)
   localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
   localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:true}))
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
 },{version,base})
 await test(page)
 } finally {await context.close()}
}
try{
 await withCase(async (page)=>{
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
