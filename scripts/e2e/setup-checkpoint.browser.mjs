#!/usr/bin/env node
// Build once with npm run build, then run node scripts/e2e/setup-checkpoint.browser.mjs.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const modules = path.resolve(root, process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const browserRequire = createRequire(existsSync(modules) ? path.join(modules, '..', 'package.json') : import.meta.url)
const { chromium } = browserRequire('playwright-core')
const chromiumModule = process.env.KINORA_CHROMIUM ? undefined : browserRequire('@sparticuz/chromium')
const bin = chromiumModule?.default ?? chromiumModule
const port = Number(process.env.KINORA_E2E_PORT ?? 4196)
assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535, 'Expected a local Vite port')
const origin = 'http://127.0.0.1:' + port
const evidence = process.env.KINORA_E2E_EVIDENCE_DIR
if (evidence) await mkdir(evidence,{recursive:true})
assert.ok(existsSync(path.join(root, 'dist/index.html')), 'Run npm run build first')
const preview = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] })
let browser
try {
  for (let attempt = 0; ; attempt += 1) {
    if (preview.exitCode !== null || attempt === 80) throw new Error('Production preview did not start')
    if (await fetch(origin).then(response=>response.ok,()=>false)) break
    await delay(125)
  }
  browser = await chromium.launch({ args: bin?.args, executablePath: process.env.KINORA_CHROMIUM ?? await bin.executablePath(), headless: true })
  if (process.env.KINORA_SETUP_VOICE_BOUNDARY061 === '1') await testVoiceBoundary061(browser)
  else {
    await testCheckpoint(browser)
    await testStudioStatuses(browser)
  }
} finally {
  await browser?.close()
  preview.kill('SIGTERM')
}

async function testCheckpoint(browser) {
const actual=[]
  for(const [w,h,touch] of [[1440,900,false],[390,844,true]]) for(const refusal of [true,false]){
    const ctx=await browser.newContext({viewport:{width:w,height:h},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
    await ctx.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
    const p=await ctx.newPage();p.setDefaultTimeout(7500)
    const errors=[]; p.on('pageerror',err=>errors.push(String(err)))
    await p.addInitScript(()=>{
      if (!localStorage.getItem('kinora.onboarding.v2')) localStorage.setItem('kinora.onboarding.v2',JSON.stringify({
        version:2,status:'in_progress',path:'advanced',step:'advanced',interests:['tv'],
        completedSteps:['channels'],pendingOperations:[],unresolvedRequirements:[],startedAt:1,updatedAt:1,completedAt:null,legacyConfigured:false
      }));
      window.fixture114={deny:false,writes:[],tours:[]};
      const set=Storage.prototype.setItem;
      Storage.prototype.setItem=function(k,v){
        if(this===localStorage&&k==='kinora.onboarding.v2'){
          const next=JSON.parse(v);
          if(next.step==='guide'){
            window.fixture114.writes.push({refused:window.fixture114.deny,step:next.step});
            if(window.fixture114.deny)throw new DOMException('Authored fixture: selected checkpoint refused','QuotaExceededError');
          }
        }
        return set.call(this,k,v);
      };
      window.addEventListener('kinora:start-tour',e=>{
        if(e.detail?.tourId==='setup-step-guide')window.fixture114.tours.push(e.detail.tourId)
      });
    });
    const hit=loc=>touch?loc.tap():loc.click();
    const state=()=>p.evaluate(()=>({signals:window.fixture114,bytes:localStorage.getItem('kinora.onboarding.v2')}));
    try{
      await p.goto(origin+'/setup')
      await p.getByRole('heading',{name:'Spatial Configuration Studio',exact:true}).waitFor()
      if(refusal){
        const nav=p.locator('.setup-studio-nav');
        await hit(nav.getByRole('button',{name:'Save and leave',exact:true}))
        await p.waitForURL(origin+'/')
        await p.locator('.setup-checklist--home').waitFor()
      }
      await p.evaluate(refuse=>{window.fixture114.deny=refuse;},refusal)
      const previous=await state();
      const row=p.locator(refusal?'.setup-checklist--home':'.setup-checklist--studio').getByRole('button',{name:/^TV guide:/})
      await hit(row)
      if(refusal){
        await p.waitForURL(u=>u.pathname==='/setup')
        await p.getByRole('button',{name:'Retry saving progress',exact:true}).waitFor()
        const recovered=await state()
        assert.equal(recovered.bytes,previous.bytes)
        assert.equal(recovered.signals.writes.length,1)
        assert.equal(recovered.signals.tours.length,0)
        if(evidence)await p.screenshot({path:evidence+'/'+w+'-refused.png',animations:'disabled'})
        {
          await p.evaluate(()=>{window.fixture114.deny=false;})
          await hit(p.getByRole('button',{name:'Retry saving progress',exact:true}))
          await p.getByRole('heading',{name:'Electronic Programme Guide (EPG)',exact:true}).waitFor()
          const retried=await state()
          assert.equal(JSON.parse(retried.bytes).step,'guide','Retry must commit selected Guide checkpoint')
          assert.deepEqual(retried.signals.writes,[{refused:true,step:'guide'},{refused:false,step:'guide'}])
          assert.deepEqual(retried.signals.tours,[],'Retry must not start a coach from the refused click')
        }
        actual.push({w,refusal,writes:recovered.signals.writes.length,coachStarts:recovered.signals.tours.length})
      } else {
        await p.getByRole('heading',{name:'Electronic Programme Guide (EPG)',exact:true}).waitFor()
        const committed=await state();
        assert.equal(JSON.parse(committed.bytes).step,'guide')
        assert.equal(committed.signals.writes.length,1)
        assert.equal(committed.signals.tours.length,1)
        actual.push({w,refusal,writes:committed.signals.writes.length,coachStarts:committed.signals.tours.length})
      }
      assert.deepEqual(errors,[])
    } finally {await ctx.close()}
  }
  assert.equal(actual.length,4)
  console.log('testCheckpoint',JSON.stringify(actual))
}

async function testStudioStatuses(browser) {
const actual=[]
  for(const [w,h,hasTouch] of [[1440,900,false],[390,844,true]]) for(const interrupted of [true,false]){
    const ctx=await browser.newContext({viewport:{width:w,height:h},hasTouch,reducedMotion:'reduce',serviceWorkers:'block'})
    await ctx.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
    const p=await ctx.newPage();p.setDefaultTimeout(6500)
    const errors=[];p.on('pageerror',e=>errors.push(String(e)))
    await p.addInitScript(({interrupted})=>{
      localStorage.setItem('kinora.onboarding.v2',JSON.stringify({
        version:2,status:'in_progress',path:'advanced',step:'advanced',interests:['tv'],
        completedSteps:['channels','artwork'],pendingOperations:interrupted?['guide-previous-session']:[],
        unresolvedRequirements:['guide'],startedAt:1,updatedAt:1,completedAt:null,legacyConfigured:false
      }));
    },{interrupted})
    try{
      await p.goto(origin+'/setup')
      await p.getByRole('heading',{name:'Spatial Configuration Studio',exact:true}).waitFor()
      const central=p.getByRole('button',{name:new RegExp('^TV guide: '+(interrupted?'Review needed':'Optional'))})
      await central.waitFor()
      if(hasTouch)await p.locator('details.setup-studio-compact-preview > summary').tap()
      const plan=p.locator('section.setup-preview-plan:visible')
      const row=plan.getByRole('listitem').filter({has:p.getByText('TV guide',{exact:true})})
      const expected=interrupted?'Review needed':'Optional'
      await row.getByText(expected,{exact:true}).waitFor()
      for(const label of ['Live TV sources','Artwork and privacy']) {
        const control=plan.getByRole('listitem').filter({has:p.getByText(label,{exact:true})})
        await control.getByText('Complete',{exact:true}).waitFor()
      }
      if(evidence)await p.screenshot({path:evidence+'/'+w+'-'+(interrupted?'interrupted':'ordinary')+'.png',animations:'disabled'})
      if(interrupted){
        if(hasTouch)await central.tap();else await central.click()
        await p.getByRole('heading',{name:'Electronic Programme Guide (EPG)',exact:true}).waitFor()
        await p.locator('.setup-storage-notice').filter({hasText:'Review saved sources; re-enter the address if it was not added.'}).waitFor()
      }
      assert.deepEqual(errors,[])
      actual.push({w,interrupted,central:interrupted?'Review needed':'Optional',preview:expected})
    } finally {await ctx.close()}
  }
  assert.equal(actual.length,4)
  console.log('testStudioStatuses',JSON.stringify(actual))
}

async function testVoiceBoundary061(browser) {
  const red = process.env.KINORA_SETUP_VOICE_BOUNDARY061_RED === '1'
  const actual = []
  for (const [w,h,touch] of [[1440,900,false],[390,844,true]]) {
    const ctx = await browser.newContext({viewport:{width:w,height:h},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
    const blocked = []
    await ctx.route('**/*',r=>{
      if(r.request().url().startsWith(origin+'/')) return r.continue()
      if(/^https?:/.test(r.request().url()))blocked.push(r.request().resourceType())
      return r.abort()
    })
    const p = await ctx.newPage()
    const errors=[]
    p.on('pageerror',e=>errors.push(String(e)))
    p.setDefaultTimeout(8500)
    await p.addInitScript(()=>{
      if(!localStorage.getItem('kinora.onboarding.v2')) localStorage.setItem('kinora.onboarding.v2',JSON.stringify({
        version:2,status:'in_progress',path:'advanced',step:'devices',interests:['tv'],
        completedSteps:['channels','guide','artwork','appearance'],pendingOperations:[],unresolvedRequirements:[],
        startedAt:1,updatedAt:1,completedAt:null,legacyConfigured:false
      }))
      if(localStorage.getItem('kinora.settings.group.server-companion-sync-architecture')===null) {
        localStorage.setItem('kinora.settings.group.server-companion-sync-architecture','false')
      }
      window.fixture061={stream:0,speech:0,writes:0}
      window.fixture061Pause={deny:false, writes:[]}
      if(navigator.mediaDevices) Object.defineProperty(navigator.mediaDevices,'getUserMedia',{
        value:()=>{window.fixture061.stream++;return Promise.reject(new DOMException('Disposable fixture forbids a mic request','NotAllowedError'))},
        configurable:true
      });
      const api=window.SpeechRecognition??window.webkitSpeechRecognition;
      if(api?.prototype?.start) Object.defineProperty(api.prototype,'start',{
        value:()=>{window.fixture061.speech++;throw Error('Disposable fixture forbids speech capture')},
        configurable:true
      });
      const store=Storage.prototype.setItem
      Storage.prototype.setItem=function(k,v) {
        if(this===localStorage&&k==='kinora.ai_voice_config.v1')window.fixture061.writes++
        if(this===localStorage&&k==='kinora.onboarding.v2'){
          const next=JSON.parse(v)
          if(next.step==='devices'&&next.status==='paused'){
            window.fixture061Pause.writes.push(window.fixture061Pause.deny?'refused':'accepted')
            if(window.fixture061Pause.deny)throw new DOMException('Authored fixture: pause write refused','QuotaExceededError')
          }
        }
        return store.call(this,k,v)
      }
    })
    const tap=el=>touch?el.tap():el.click()
    const nativeState=()=>p.evaluate(()=>({input:window.fixture061,setup:JSON.parse(localStorage.getItem('kinora.onboarding.v2')),voice:localStorage.getItem('kinora.ai_voice_config.v1')}))
    try {
      await p.goto(origin+'/setup')
      await p.getByRole('heading',{name:'Devices and controls',exact:true}).waitFor()
      const start=await nativeState()
      assert.equal(start.setup.step,'devices')
      assert.equal(start.voice,null)
      const link=p.getByRole('link',{name:red?'Audio':'Voice settings',exact:true})
      const activateVoiceLink=async()=>{
        if(touch)await tap(link)
        else{await link.focus();await p.keyboard.press('Enter')}
      }
      if(!red){
        await p.evaluate(()=>{window.fixture061Pause.deny=true})
        await activateVoiceLink()
        await p.getByRole('heading',{name:'Setup needs attention',exact:true}).waitFor()
        assert.equal(new URL(p.url()).pathname,'/setup','a refused save must not open any settings')
        assert.deepEqual(await nativeState(),start,'no voice or Setup bytes may be committed by a refused save')
        assert.deepEqual(await p.evaluate(()=>window.fixture061Pause.writes),['refused'])
        if(evidence)await p.screenshot({path:evidence+'/'+w+'-pause-refused-before-settings.png',animations:'disabled'})
        await p.evaluate(()=>{window.fixture061Pause.deny=false})
        await tap(p.getByRole('button',{name:'Retry saving progress',exact:true}))
        await p.getByRole('heading',{name:'Devices and controls',exact:true}).waitFor()
        assert.equal(new URL(p.url()).pathname,'/setup','retrying save must not re-run navigation or a potential permission grant')
        assert.equal((await nativeState()).setup.status,'paused')
        assert.equal((await nativeState()).voice,null)
        assert.deepEqual(await p.evaluate(()=>window.fixture061Pause.writes),['refused','accepted'])
      }
      await activateVoiceLink()
      await p.waitForURL(u=>red?u.pathname==='/settings/audio':u.pathname==='/settings/data'&&u.searchParams.get('highlight')==='set-ai-voice-services')
      const voice=p.getByRole('group',{name:'AI & Voice Services',exact:true})
      if (red) {
        await p.getByRole('region',{name:'Audio & Sound',exact:true}).waitFor()
        assert.equal(await voice.count(),0)
        if(evidence) await p.screenshot({path:evidence+'/'+w+'-red-wrong-setting.png',animations:'disabled'})
      } else {
        await voice.waitFor({state:'visible'})
        const owned=await voice.elementHandle()
        await p.waitForFunction(el=>el===document.activeElement,owned)
        const enclosing=p.getByRole('button',{name:'Server, Companion & Sync Architecture',exact:true})
        assert.equal(await enclosing.getAttribute('aria-expanded'),'true')
        const mic=voice.getByRole('checkbox',{name:'Opt-in Push-to-Talk Mic',exact:true})
        assert.equal(await mic.isChecked(),false)
        assert.equal(await voice.getByRole('button',{name:'Push-to-Talk',exact:true}).count(),0)
        const find=p.getByRole('combobox',{name:'Find a setting',exact:true}).filter({visible:true})
        await find.fill('push-to-talk')
        await p.getByRole('option',{name:/^AI & Voice Services/}).waitFor()
        await find.press('Enter')
        await p.waitForFunction(el=>el===document.activeElement,owned)
        if(evidence)await p.screenshot({path:evidence+'/'+w+'-green-exact-voice-row.png',animations:'disabled'})
        const typed=voice.getByRole('textbox',{name:'Type a Kinora command',exact:true})
        const beforeTyped=await nativeState()
        assert.equal(new URL(p.url()).searchParams.get('highlight'),'set-ai-voice-services')
        await typed.fill('open guide')
        await tap(voice.getByRole('button',{name:'Execute',exact:true}))
        await p.waitForURL(u=>u.pathname==='/live')
        await p.getByRole('heading',{name:/^Live TV/}).waitFor()
        assert.deepEqual((await nativeState()).input,beforeTyped.input)
        assert.equal(blocked.filter(value=>value==='fetch'||value==='xhr').length,0)
      }
      const finish=await nativeState()
      assert.equal(finish.setup.status,'paused')
      assert.equal(finish.setup.step,'devices')
      assert.equal(finish.setup.completedSteps.includes('devices'),false)
      assert.deepEqual(finish.input,{stream:0,speech:0,writes:0})
      assert.equal(finish.voice,null)
      assert.deepEqual(errors,[])
      actual.push({w,red,confirmedDestination:new URL(p.url()).pathname,unchangedVoiceDefault:true, setupStatus:finish.setup.status, pauseAttempts:await p.evaluate(()=>window.fixture061Pause.writes)})
    } finally {
      await ctx.close()
    }
  }
  assert.equal(actual.length,2)
  console.log('testVoiceBoundary061',JSON.stringify(actual))
}
