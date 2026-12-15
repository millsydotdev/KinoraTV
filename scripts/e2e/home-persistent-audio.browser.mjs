#!/usr/bin/env node
// Real Home companion and persistent playback against a disposable authored WAV.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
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
const wav=Buffer.alloc(44+16000*40)
wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16)
wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28)
wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40)
for(let i=44;i<wav.length;i+=2) wav.writeInt16LE(Math.round(800*Math.sin((i-44)*0.12)),i)
const launch=async()=>pw.launch({args:ch?.args,executablePath:process.env.KINORA_CHROMIUM ?? await ch.executablePath(),headless:true})
const compactCollection=process.env.KINORA_COMPACT_COLLECTION_AUDIO==='1'
const served=await fetch(base+'/library')
assert.equal(served.status,200)
assert.deepEqual(Buffer.from(await served.arrayBuffer()),readFileSync(new URL('../../dist/index.html',import.meta.url)))
async function withCase(test, phone){
 const browser=await launch()
 const context=await browser.newContext({viewport:phone?{width:390,height:844}:{width:1440,height:900},hasTouch:phone,serviceWorkers:'block',reducedMotion:'reduce'})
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
 await page.addInitScript(({version,base,compactCollection})=>{
   if(localStorage.getItem('rotation.seed'))return
   localStorage.setItem('rotation.seed','1')
   localStorage.setItem('kinora.version.v1',version)
   localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
   localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:true,textSize:compactCollection?'large':'standard'}))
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
 },{version,base,compactCollection})
 await test(page)
 } finally {await browser.close()}
}

const output = process.env.KINORA_E2E_EVIDENCE_DIR
if (output) mkdirSync(output, { recursive: true })
for (const phone of compactCollection?[true]:[false,true]) await withCase(async page => {
  const hit = target => phone ? target.tap() : target.click()
  const audio = 'aside.audio-player-bar audio'
  const capture = name => output ? page.screenshot({ path: path.join(output, (phone ? '390' : '1440') + '-' + name + '.png') }) : undefined
  await page.goto(base + '/podcasts')
  await hit(page.getByRole('button', { name: 'Play Proof Audio Episode', exact: true }))
  await page.waitForFunction(sel => {
   const a = document.querySelector(sel)
   if (!a || a.paused || a.readyState < 2 || a.currentTime < 0.3 || a.duration !== 40) return false
   window.homeProofDecoder = a
   return true
  }, audio)
  const samePlaybackAfter = async () => {
   const at = await page.evaluate(() => window.homeProofDecoder.currentTime)
   await page.waitForFunction(({ sel, at }) => {
    const a = document.querySelector(sel)
    return a === window.homeProofDecoder && !a.paused && a.currentTime > at + 0.15
   }, { sel: audio, at })
  }
  if (phone) await hit(page.getByRole('button', { name: 'Open menu', exact: true }))
  await hit(page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: 'Home', exact: true }))
  await page.waitForURL(base + '/')
  await page.locator('main .home-hero-cinematic').getByRole('heading', { level: 1 }).waitFor()
  await samePlaybackAfter()
  await capture('home-playing')
  const open = page.getByRole('button', { name: 'Open Live & Library panel', exact: true })
  if (phone) await hit(open)
  else { await open.focus(); await page.keyboard.press('Enter') }
  const panel = page.getByRole('dialog', { name: 'Live TV and Library', exact: true })
  await panel.waitFor()
  const nav = panel.getByRole('group', { name: 'Quick Navigation' })
  if(compactCollection){
   await hit(nav.getByRole('link',{name:'Favourites',exact:true}));
   await page.waitForURL(u=>u.pathname==='/library'&&u.searchParams.get('tab')==='favourites');
   await samePlaybackAfter();
   await hit(page.getByRole('tab',{name:'Collections',exact:true}));
   await page.waitForURL(u=>u.searchParams.get('tab')==='collections');
   const add=page.getByRole('button',{name:'New collection',exact:true});
   const modal=page.getByRole('dialog',{name:'New collection',exact:true});
   for(const [width,height] of [[320,568],[568,320]]){
     await page.setViewportSize({width,height});
     assert.equal(await page.locator('html').getAttribute('data-text'),'large')
     const toolbar=page.locator('.lib-collection-actions')
     for(const name of ['Smart Collections','New collection']){
       const action=toolbar.getByRole('button',{name,exact:true})
       await action.scrollIntoViewIfNeeded()
       assert.equal(await action.evaluate(e=>{
         const b=e.getBoundingClientRect()
         return b.left>=0&&b.right<=innerWidth&&e.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))
       }),true,name+' must remain reachable without horizontal page scrolling')
     }
     await hit(add);await modal.waitFor();
     const cancel=modal.getByRole('button',{name:'Cancel',exact:true});
     await cancel.scrollIntoViewIfNeeded();
     const m=await cancel.evaluate(e=>{
       const d=e.closest('dialog'),r=e.getBoundingClientRect(),b=d.getBoundingClientRect(),v=visualViewport;
       const root=document.querySelector('#main'),t=getComputedStyle(root).transform;
       const matrix=t==='none'?null:new DOMMatrixReadOnly(t);
       return {centerHit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),
         fits:b.top>=v.offsetTop-1&&b.left>=v.offsetLeft-1&&b.right<=v.offsetLeft+v.width+1&&b.bottom<=v.offsetTop+v.height+1,
         scale:matrix?Math.hypot(matrix.a,matrix.b):1,overflow:document.documentElement.scrollWidth>innerWidth || scrollX!==0,
         dock:document.querySelector('aside.audio-player-bar')?.getBoundingClientRect().height,
         topLayer:d.matches(':modal')};
     });
     assert.ok(m.fits&&m.centerHit&&m.topLayer&&!m.overflow&&m.dock>0&&Math.abs(m.scale-1)<0.01,JSON.stringify({width,height,...m}));
     await samePlaybackAfter();
     await capture('192-dialog-'+width);
     await hit(cancel);await modal.waitFor({state:'hidden'});
     await samePlaybackAfter();
     console.log(JSON.stringify({width,height,...m,sameAudio:true}));
   }
   return
  }
  const destinations = ['TV Guide', 'Recordings', 'Reminders', 'Favourites']
  assert.deepEqual((await nav.getByRole('link').allTextContents()).map(s => s.trim()), destinations)
  const isHitTarget = el => {
   const b = el.getBoundingClientRect()
   return el.contains(document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2))
  }
  for (const name of destinations) {
   const link = nav.getByRole('link', { name, exact: true })
   await link.scrollIntoViewIfNeeded()
   assert.equal(await link.evaluate(isHitTarget), true, name + ' must remain reachable over the playing dock')
  }
  for (const key of ['Tab', 'Shift+Tab', 'Tab', 'Tab', 'Shift+Tab']) {
   await page.keyboard.press(key)
   assert.equal(await panel.evaluate(el => el.contains(document.activeElement)), true)
  }
  await samePlaybackAfter()
  await capture('drawer-playing')
  if (phone) await hit(panel.getByRole('button', { name: 'Close panel', exact: true }))
  else await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Open Live & Library panel')
  assert.equal(new URL(page.url()).pathname, '/')
  await samePlaybackAfter()
  const pause = page.locator('aside.audio-player-bar').getByRole('button', { name: 'Pause audio', exact: true })
  assert.equal(await pause.evaluate(isHitTarget), true)
  await hit(pause)
  await page.waitForFunction(() => window.homeProofDecoder.paused)
  console.log(JSON.stringify({ mode: phone ? '390 phone touch' : '1440 desktop keyboard', hero: true, modalLinks: 4, focusRestored: true, sameAudioContinued: true, realPause: true }))
 }, phone)
