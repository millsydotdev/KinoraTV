#!/usr/bin/env node
// Built-app regression for malformed saved Home and Sidebar preferences.
// Start the exact production build on a local preview before running.
import assert from 'node:assert/strict'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root=fileURLToPath(new URL('../../',import.meta.url))
const tools=path.resolve(root,process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const {chromium}=await import(pathToFileURL(path.join(tools,'playwright-core/index.mjs')))
const binary=process.env.KINORA_CHROMIUM ? null : (await import(pathToFileURL(path.join(tools,'@sparticuz/chromium/build/index.js')))).default
const base=new URL(process.env.KINORA_E2E_ORIGIN ?? 'http://127.0.0.1:4191').origin
assert.equal(new URL(base).hostname,'127.0.0.1')
if(process.env.CASE==='home-density-receipt'){
 const hash=b=>createHash('sha256').update(b).digest('hex')
 assert.equal(execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),process.env.KINORA_E2E_EXPECTED_SHA)
 const served=await fetch(base+'/')
 assert.equal(served.ok,true)
 assert.equal(hash(Buffer.from(await served.arrayBuffer())),hash(await readFile(path.join(root,'dist/index.html'))))
}
const b=await chromium.launch({args:binary?.args,executablePath:process.env.KINORA_CHROMIUM ?? await binary.executablePath(),headless:true})
const cases=[[1440,900,false,'home-density-receipt'],[390,844,true,'home-density-receipt'],[1440,900,false,'legacy'],[390,844,true,'legacy'],[1440,900,false,'mixed'],[390,844,true,'mixed'],[1440,900,false,'sidebar'],[1440,900,false,'flyout-tab'],[1024,768,false,'flyout-tab']]
try{
 for(const [width,height,touch,scenario] of cases){
  if(process.env.CASE && scenario!==process.env.CASE)continue
  const c=await b.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  try{
   const p=await c.newPage();p.setDefaultTimeout(10000)
   const pageErrors=[]
   p.on('pageerror',e=>pageErrors.push(e.message))
   await p.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort())
   await p.addInitScript(({scenario})=>{
    if(localStorage.getItem('row039.seed'))return
    localStorage.setItem('row039.seed','1')
    localStorage.setItem('kinora.version.v1','0.6.2')
    localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
    localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
    localStorage.setItem('kinora.prefs.v2',JSON.stringify({viewMode:'desktop',demoMode:false}))
    const actual=[{id:'recently-added',title:'Recently Added',visible:true,order:1},{id:'trending-popular',title:'Movies',visible:false,order:3}]
    localStorage.setItem('kinora.userPreferences.v1.default',JSON.stringify({version:1,homeSectionsConfig:scenario==='mixed'?[null,...actual]:actual}))
    if(scenario==='legacy')localStorage.setItem('kinora.home_sections.v1.default','{"rails":[]}')
    if(scenario==='sidebar')localStorage.setItem('kinora.sidebar.sections.v2','null')
    window.row039Seed=['kinora.home_sections.v1.default','kinora.userPreferences.v1.default','kinora.sidebar.sections.v2'].map(k=>localStorage.getItem(k))
   },{scenario})
   const click=l=>touch?l.tap():l.click()
   if(scenario==='flyout-tab'){
    await expectFlyoutFocusExit(p)
    assert.deepEqual(pageErrors,[])
    console.log('PASS compact flyout dismisses on focus exit and restores Escape opener',width)
    continue
   }
   await p.goto(base+'/')
   const err=p.getByRole('heading',{name:'Something went wrong',exact:true})
   await p.getByRole('button',{name:'Personalise Home',exact:true}).waitFor()
   assert.equal(await err.count(),0)
   if(scenario==='home-density-receipt'){
    const owner='kinora.userPreferences.v1.default'
    const open=p.getByRole('button',{name:'Personalise Home',exact:true})
    await click(open)
    const dialog=p.getByRole('dialog',{name:'Personalise Home Screen',exact:true})
    const compact=dialog.getByRole('button',{name:/^Compact/})
    const spacious=dialog.getByRole('button',{name:/^Spacious/})
    await click(spacious)
    await p.waitForFunction(()=>document.querySelector('.home-density-spacious'))
    const before=await p.evaluate(k=>JSON.parse(localStorage.getItem(k)),owner)
    assert.equal(before.cardDensity,'spacious')
    await p.evaluate(k=>{
     const original=Storage.prototype.setItem
     Storage.prototype.setItem=function(key,value){
      if(key===k&&JSON.parse(value).cardDensity==='compact') throw new DOMException('Authored write refusal','QuotaExceededError')
      return original.call(this,key,value)
     }
     window.restoreDensityWriter=()=>{ Storage.prototype.setItem=original }
    },owner)
    await click(compact)
    await dialog.getByText('Save failed',{exact:true}).waitFor()
    assert.equal(await compact.getAttribute('aria-pressed'),'false')
    assert.equal(await spacious.getAttribute('aria-pressed'),'true')
    assert.equal(await p.locator('.home-density-spacious').count(),1)
    assert.deepEqual(await p.evaluate(k=>JSON.parse(localStorage.getItem(k)),owner),before)
    await p.evaluate(()=>window.restoreDensityWriter())
    await click(compact)
    await p.waitForFunction(()=>document.querySelector('.home-density-compact'))
    assert.deepEqual(await p.evaluate(k=>JSON.parse(localStorage.getItem(k)),owner),{...before,cardDensity:'compact'})
    await p.reload()
    await p.locator('.home-density-compact').waitFor()
    await click(open)
    assert.equal(await compact.getAttribute('aria-pressed'),'true')
   }else if(scenario==='sidebar'){
    await expectLiveDefault(p)
   }else{
    await click(p.getByRole('button',{name:'Personalise Home',exact:true}))
    const dlg=p.getByRole('dialog',{name:'Personalise Home Screen',exact:true})
    await dlg.getByRole('button',{name:'Show Movies',exact:true}).waitFor()
    await dlg.getByRole('button',{name:'Hide Recently Added',exact:true}).waitFor()
    await p.keyboard.press('Escape')
    assert.deepEqual(await p.evaluate(()=>['kinora.home_sections.v1.default','kinora.userPreferences.v1.default'].map(k=>localStorage.getItem(k))),await p.evaluate(()=>window.row039Seed.slice(0,2)))
    await p.reload()
    await p.getByRole('button',{name:'Personalise Home',exact:true}).waitFor()
    assert.equal(await err.count(),0)
   }
   assert.deepEqual(pageErrors,[])
   console.log('PASS app renders and existing section intent is preserved',scenario,width)
  }finally{await c.close()}
 }
}finally{await b.close()}
async function expectLiveDefault(p){
 const nav=p.locator('aside.sidebar')
 const guide=nav.getByRole('link',{name:'TV Guide',exact:true})
 await guide.waitFor()
 assert.deepEqual(await p.evaluate(()=>JSON.parse(localStorage.getItem('kinora.sidebar.sections.v2'))), {live:true,'movies-series':true})
 await guide.press('Enter')
 await p.waitForURL(u=>u.pathname==='/live')
}

async function expectFlyoutFocusExit(p){
 await p.goto(base+'/settings/appearance')
 const sidebar=p.locator('aside.sidebar')
 await sidebar.waitFor()
 if(!await sidebar.evaluate(e=>e.classList.contains('is-collapsed'))) await p.keyboard.press('Control+b')
 await p.waitForFunction(()=>document.documentElement.dataset.sidebar==='collapsed')
 const trigger=sidebar.getByRole('button',{name:'Live TV',exact:true})
 const flyout=p.locator('#sidebar-flyout-live')
 const first=flyout.getByRole('link',{name:'TV Guide',exact:true})
 const open=async()=>{
  await trigger.focus()
  await p.keyboard.press('Enter')
  await first.waitFor()
  await p.waitForFunction(()=>document.activeElement?.matches('#sidebar-flyout-live a[href="/live"]'))
 }
 await open()
 await p.evaluate(()=>{
  window.row218Exterior=null
  document.addEventListener('focusin',e=>{
   if(e.target instanceof HTMLElement&&!e.target.closest('#sidebar-flyout-live')&&e.target.getAttribute('aria-label')!=='Live TV')window.row218Exterior=e.target
  })
 })
 let outside=false
 for(let i=0;i<6&&!outside;i++){
  await p.keyboard.press('Shift+Tab')
  outside=await p.evaluate(()=>window.row218Exterior===document.activeElement)
 }
 assert.ok(outside,'Shift+Tab reaches a real outside app control')
 await flyout.waitFor({state:'hidden'})
 assert.ok(await p.evaluate(()=>window.row218Exterior===document.activeElement),'outside control retains keyboard focus')
 assert.equal(new URL(p.url()).pathname,'/settings/appearance')
 await open()
 await p.keyboard.press('Escape')
 await flyout.waitFor({state:'hidden'})
 assert.ok(await trigger.evaluate(e=>e===document.activeElement),'Escape still restores exact opener')
}
