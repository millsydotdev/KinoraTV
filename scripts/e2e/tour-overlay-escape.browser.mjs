#!/usr/bin/env node
// Browser regression on a loopback preview of the built app. No test-only modal.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
const modules = path.resolve(process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const { chromium } = await import(pathToFileURL(path.join(modules,'playwright-core/index.mjs')))
const cloud = process.env.KINORA_CHROMIUM ? null : (await import(pathToFileURL(path.join(modules,'@sparticuz/chromium/build/esm/index.js')))).default
const base = new URL(process.env.KINORA_E2E_ORIGIN ?? 'http://127.0.0.1:4191').origin
assert.equal(new URL(base).hostname,'127.0.0.1')
const version=JSON.parse(readFileSync(new URL('../../package.json',import.meta.url),'utf8')).version
const adaptation = process.env.KINORA_184_ADAPTATION ?? ''
assert.ok(['','tv','touch'].includes(adaptation))
const tv=adaptation==='tv', touch=adaptation==='touch'
const viewport=tv?{width:1920,height:1080}:touch?{width:390,height:844}:{width:1440,height:900}
if(adaptation){
 const served=await fetch(base+'/help')
 assert.equal(served.status,200)
 assert.deepEqual(Buffer.from(await served.arrayBuffer()),readFileSync('dist/index.html'))
}
const browser = await chromium.launch({headless:true,chromiumSandbox:Boolean(process.env.KINORA_CHROMIUM),args:cloud?.args,executablePath:process.env.KINORA_CHROMIUM ?? await cloud.executablePath()})
try {
 const context = await browser.newContext({viewport,hasTouch:touch,serviceWorkers:'block',reducedMotion:'reduce'})
 const page = await context.newPage()
 page.setDefaultTimeout(12000)
 await page.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort())
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 await page.addInitScript(({tv,touch,version})=>{
   if (!localStorage.getItem('kinora.version.v1')) {
     localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Authored tour fixture',avatarColor:'#117976',avatarIcon:'user',isKids:false,createdAt:1}]))
     localStorage.setItem('kinora.active_profile.v1','default')
     localStorage.setItem('kinora.version.v1',version)
     localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
     localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:[version],features:[],pendingVersions:[],deferredVersions:[]}))
     if(tv||touch)localStorage.setItem('kinora.prefs.v2',JSON.stringify({
       viewMode:tv?'tv':'desktop',layoutMode:tv?'tv':'standard',
       textSize:touch?'large':'standard',contextualGuidance:false,
       ...(touch?{typography:{version:1,textScale:150}}:{}),
     }))
   }
   window.tourAdaptationInput=[]
   window.addEventListener('kinora:input-action',e=>{
     const {action,source,rawInput}=e.detail??{}
     if(window.tourAdaptationInput.length<50)window.tourAdaptationInput.push({action,source,rawInput})
   })
   window.overlay204TrustedInput=[]
   for(const type of ['keydown','keyup','click','pointerdown','pointerup','pointercancel'])document.addEventListener(type,event=>{
     if(window.overlay204TrustedInput.length>=100)return
     const element=event.target instanceof Element?event.target:null
     const control=element?.closest('button,a,[role="button"]')
     window.overlay204TrustedInput.push({type,trusted:event.isTrusted,key:event.key??null,
       controlTag:control?.tagName??null,controlId:control?.id??null,
       controlClass:typeof control?.className==='string'?control.className:null,
       pointerType:event.pointerType??null,pointerId:Number.isInteger(event.pointerId)?event.pointerId:null})
   },true)

 },{tv,touch,version})
 const hit=l=>touch?l.tap():l.click()
 await page.goto(base+'/help')
 await hit(page.getByRole('button',{name:'Guided tour: Appearance and accessibility',exact:true}))
 await page.waitForURL('**/settings/appearance')
 const callout = page.locator('.guided-tour-callout')
 await callout.getByRole('heading',{name:'Choose a coordinated look',exact:true}).waitFor()
 const read = () => page.evaluate(() => localStorage.getItem('kinora.guided_tour.v2.default.appearance'))
 const before = await read()
 assert.equal(JSON.parse(before).status,'in_progress')
 const route=page.url()
 if(tv)await page.waitForFunction(()=>document.documentElement.dataset.mode==='tv')
 if(touch)await page.waitForFunction(()=>document.documentElement.dataset.text==='large')
 await hit(page.getByText('Fine-tune colours, surfaces, type, motion and layout',{exact:true}))
 const opener = page.getByRole('button',{name:'Popout live preview',exact:true})
 await hit(opener)
 const dialog = page.getByRole('dialog',{name:'Live Interface Preview',exact:true})
 await dialog.waitFor()
 const protectedBytes = () => page.evaluate(()=>Object.fromEntries(
   ['kinora.prefs.v2','kinora.sources.v1','kinora.library.v2'].map(k=>[k,localStorage.getItem(k)])))
 const untouched=await protectedBytes()
 if(tv){
   // A trusted browser key uses the app's mapped remote pathway; it isn't a physical remote.
   await page.keyboard.press('ArrowDown')
   assert.ok(await dialog.evaluate(d=>d.contains(document.activeElement)))
   await page.keyboard.press('Backspace')
 }else if(touch){
   await page.setViewportSize({width:568,height:320})
   const usable=await dialog.evaluate(el=>{
     const r=el.getBoundingClientRect(), close=el.querySelector('button[aria-label="Close"]').getBoundingClientRect()
     return r.width<=innerWidth&&r.height<=innerHeight&&close.bottom<=innerHeight&&close.height>=36
   })
   assert.equal(usable,true,'Foreground preview is usable after landscape rotation with enlarged app text')
   assert.equal(await read(),before)
   await hit(dialog.getByRole('button',{name:'Close',exact:true}))
 }else await page.keyboard.press('Escape')
 await dialog.waitFor({state:'hidden'})
 await callout.getByRole('heading',{name:'Choose a coordinated look',exact:true}).waitFor()
 assert.equal(await read(),before,'dismissing the dialog does not alter the tour checkpoint')
 assert.equal(page.url(),route)
 await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Popout live preview')
 if(touch){
   const fitted=await callout.evaluate(el=>{
     const r=el.getBoundingClientRect()
     return r.left>=-1&&r.right<=innerWidth+1&&r.top>=-1&&r.bottom<=innerHeight+1
   })
   assert.equal(fitted,true,'Real guidance must fit after rotation and dismissing the top-layer dialog')
   await hit(callout.getByRole('button',{name:'Pause tour',exact:true}))
 }else await page.keyboard.press(tv?'Backspace':'Escape')
 await callout.waitFor({state:'hidden'})
 assert.deepEqual(await protectedBytes(),untouched)
 if(tv){
   const events=await page.evaluate(()=>window.tourAdaptationInput)
   assert.ok(events.some(e=>e.action==='down'&&e.source==='remote'&&e.rawInput==='ArrowDown'))
   assert.equal(events.filter(e=>e.action==='back'&&e.source==='remote'&&e.rawInput==='Backspace').length,2)
 }
 const paused = JSON.parse(await read())
 assert.equal(paused.status,'paused')
 assert.equal(paused.stepId,JSON.parse(before).stepId)
 assert.equal(new URL(page.url()).pathname,'/settings/appearance')
 const trustedInput=await page.evaluate(()=>window.overlay204TrustedInput.filter(e=>e.trusted))
 if(adaptation){
   await page.goto(base+'/help')
   await hit(page.getByRole('button',{name:'Resume Appearance and accessibility tour',exact:true}))
   await page.waitForURL('**/settings/appearance')
   await callout.getByRole('heading',{name:'Choose a coordinated look',exact:true}).waitFor()
   assert.equal(JSON.parse(await read()).stepId,paused.stepId)
   assert.equal(JSON.parse(await read()).status,'in_progress')
   assert.deepEqual(await protectedBytes(),untouched)
   assert.ok(await page.evaluate(()=>window.overlay204TrustedInput.some(e=>e.trusted&&e.type==='click')),'Resuming after navigation must retain actual trusted click evidence')
   if(process.env.KINORA_CAPTURE_DIR){
      mkdirSync(process.env.KINORA_CAPTURE_DIR,{recursive:true})
      await page.screenshot({path:path.join(process.env.KINORA_CAPTURE_DIR,`184-${adaptation}-resumed.png`),animations:'disabled'})
   }
 }
 assert.deepEqual(errors,[])
 const trustedClicks=trustedInput.filter(e=>e.type==='click').length
 assert.ok(trustedClicks>=3,'Trusted clicks must open the tour, advance to the preview and open/dismiss its dialog')
 if(touch){
   assert.ok(trustedInput.some(e=>e.type==='pointerdown'&&e.pointerType==='touch')&&trustedInput.some(e=>e.type==='pointerup'&&e.pointerType==='touch'),
     'Touch dismissal must retain its actual trusted pointer down/up evidence')
 }else{
   assert.ok(trustedInput.some(e=>e.type==='keydown'&&e.key===(tv?'Backspace':'Escape')),
     'Keyboard dismissal must retain its actual trusted key evidence')
 }
 console.log(JSON.stringify({adaptation:adaptation||'desktop-escape',foregroundBeforeTour:true,routeRetained:true,
   exactStep:paused.stepId,protectedState:true,trustedInput:{clicks:trustedClicks,
     pointerDowns:trustedInput.filter(e=>e.type==='pointerdown').length,
     pointerUps:trustedInput.filter(e=>e.type==='pointerup').length,
     keyboardKeys:trustedInput.filter(e=>e.type==='keydown').map(e=>e.key)}}))
} finally { await browser.close() }
