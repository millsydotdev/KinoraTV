#!/usr/bin/env node
// Run against the exact built loopback Vite preview; set KINORA_ORIGIN and PW_REQUIRE.
// Uses disposable seeded stores; never chooses a backup file or reads a credential.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const requireBrowser=createRequire(process.env.PW_REQUIRE)
const {chromium}=requireBrowser('playwright-core')
const packed=requireBrowser('@sparticuz/chromium'); const binary=packed.default??packed
const origin=new URL(process.env.KINORA_ORIGIN).origin
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname))
const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await binary.executablePath(),args:binary.args,headless:true})
try{
 for(const [width,height,touch] of [[1440,900,false],[390,844,true]]){
  const ctx=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  try{
   await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
   const p=await ctx.newPage();p.setDefaultTimeout(6500)
   const exceptions=[];p.on('pageerror',e=>exceptions.push(e.message))
   await p.addInitScript(()=>{
      const set=(key,data)=>{if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(data))}
      set('kinora.onboarding.v2',{version:2,status:'in_progress',path:'advanced',step:'advanced',interests:['tv'],completedSteps:[],unresolvedRequirements:['guide'],pendingOperations:[],startedAt:1,updatedAt:1,completedAt:null,legacyConfigured:false})
      set('kinora.onboarding.v2.fixture-unrelated',{version:2,status:'paused',step:'books',interests:['books']})
      set('kinora.prefs.v2',{keepHistory:false,theme:'slate',refreshSchedule:'manual'})
   })
   const hit=l=>touch?l.tap():l.click()
   const read=()=>p.evaluate(()=>Object.fromEntries(['kinora.onboarding.v2','kinora.onboarding.v2.fixture-unrelated','kinora.prefs.v2','kinora.library.v2'].map(key=>[key,localStorage.getItem(key)])))
   const setupKey='kinora.onboarding.v2'
   await p.goto(origin+'/setup')
   const studio=p.getByText('Spatial Configuration Studio',{exact:true})
   await studio.waitFor()
   const original=await read()
   const handoff=p.getByRole('link',{name:/^Restore a backup/})
   await hit(handoff)
   await p.waitForURL(origin+'/settings/data?restore=encrypted')
   const modal=p.getByRole('dialog',{name:'Restore Encrypted Backup (.kinorabackup)',exact:true})
   await modal.waitFor()
   const paused=await read()
   assert.equal(JSON.parse(paused[setupKey]).status,'paused')
   assert.equal(JSON.parse(paused[setupKey]).step,'advanced')
   for(const key of Object.keys(original).filter(k=>k!==setupKey))assert.equal(paused[key],original[key])
   assert(await modal.evaluate(d=>d.contains(document.activeElement)),'restore disclosure focus escaped')
   if(touch)await modal.getByRole('button',{name:'Cancel',exact:true}).tap()
   else await p.keyboard.press('Escape')
   await p.waitForURL(origin+'/settings/data')
   await modal.waitFor({state:'hidden'})
   assert.deepEqual(await read(),paused,'dismissal must not alter any fixture-owned setup/storage')
   const focus=await p.evaluate(()=>document.activeElement?.textContent?.trim())
   console.log(JSON.stringify({width,dismissedIntoData:true,focus}))
   await p.goBack()
   await p.waitForURL(origin+'/setup')
   await studio.waitFor()
   const returned=await read(), state=JSON.parse(returned[setupKey])
   assert.equal(state.status,'in_progress')
   assert.equal(state.step,'advanced')
   assert.deepEqual(state.interests,['tv'])
   assert.deepEqual(state.unresolvedRequirements,['guide'])
   assert.deepEqual(state.completedSteps,[])
   for(const key of Object.keys(paused).filter(k=>k!==setupKey))assert.equal(returned[key],paused[key])
   assert.equal(await modal.count(),0)
   assert.deepEqual(exceptions,[])
   console.log(JSON.stringify({width,exactCheckpointReturned:true,siblingAndLibraryUnchanged:true,filesSelected:0}))
  }finally{await ctx.close()}
 }
}finally{await browser.close()}
