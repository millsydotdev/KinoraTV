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
if(['home-density-receipt','home-rail-receipt'].includes(process.env.CASE)){
 const hash=b=>createHash('sha256').update(b).digest('hex')
 assert.equal(execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),process.env.KINORA_E2E_EXPECTED_SHA)
 const served=await fetch(base+'/')
 assert.equal(served.ok,true)
 assert.equal(hash(Buffer.from(await served.arrayBuffer())),hash(await readFile(path.join(root,'dist/index.html'))))
}
const b=await chromium.launch({args:binary?.args,executablePath:process.env.KINORA_CHROMIUM ?? await binary.executablePath(),headless:true})
const railCase=process.env.CASE==='home-rail-receipt'
const old=process.env.KINORA_098_RAIL_RED==='1'
const cases=railCase?[[1440,900,false,'home-rail-receipt'],[390,844,true,'home-rail-receipt']]:[[1440,900,false,'home-density-receipt'],[390,844,true,'home-density-receipt'],[1440,900,false,'legacy'],[390,844,true,'legacy'],[1440,900,false,'mixed'],[390,844,true,'mixed'],[1440,900,false,'sidebar'],[1440,900,false,'flyout-tab'],[1024,768,false,'flyout-tab']]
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
    if(scenario==='home-rail-receipt'){
     localStorage.setItem('kinora.userPreferences.v1.default',JSON.stringify({version:1,cardDensity:'spacious',hiddenItems:['owned-home-unrelated'],
       homeSectionsConfig:[{id:'cultural-vault',title:'Archive Sources',visible:false,order:2},{id:'explore-genres',title:'Explore Genres',visible:true,order:1}]}))
     localStorage.setItem('kinora.home_sections.v1.default',JSON.stringify([
       {id:'cultural-vault',title:'Archive Sources',visible:true,order:1},{id:'explore-genres',title:'Explore Genres',visible:true,order:2}]))
     localStorage.setItem('kinora.userPreferences.v1.qa-098-guest',JSON.stringify({version:1,cardDensity:'compact',hiddenItems:['owned-guest']}))
    }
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
   if(scenario==='home-rail-receipt'){
    const owner='kinora.userPreferences.v1.default'
    const legacy='kinora.home_sections.v1.default'
    const guest='kinora.userPreferences.v1.qa-098-guest'
    const bytes=()=>p.evaluate(keys=>keys.map(k=>localStorage.getItem(k)),[owner,legacy,guest])
    const open=p.getByRole('button',{name:'Personalise Home',exact:true})
    const dialog=p.getByRole('dialog',{name:'Personalise Home Screen',exact:true})
    const archive=p.locator('section[data-rail-id="cultural-vault"]')
    const genre=p.locator('section[data-rail-id="explore-genres"]')
    const hide=dialog.getByRole('button',{name:'Hide Archive Sources',exact:true})
    const show=dialog.getByRole('button',{name:'Show Archive Sources',exact:true})
    const move=dialog.getByRole('button',{name:'Move Explore Genres up',exact:true})
    const reset=dialog.getByRole('button',{name:'Reset Default',exact:true})
    const close=()=>click(dialog.getByRole('button',{name:'Done',exact:true}))
    const order=()=>p.locator('section[data-rail-id="cultural-vault"], section[data-rail-id="explore-genres"]')
      .evaluateAll(rails=>rails.map(rail=>rail.getAttribute('data-rail-id')))
    const writeGate=value=>p.evaluate(value=>{window.proof098Refuses=value},value)
    const shot=async name=>{
     if(process.env.KINORA_E2E_EVIDENCE_DIR)
      await p.screenshot({path:path.join(process.env.KINORA_E2E_EVIDENCE_DIR,`098-rail-${width}-${name}.png`),animations:'disabled'})
    }
    const error=dialog.getByText('Save failed',{exact:true})
    await archive.waitFor()
    await genre.waitFor()
    assert.deepEqual(await order(),['cultural-vault','explore-genres'])
    const before=await bytes()
    await p.evaluate(k=>{
      const original=Storage.prototype.setItem
      window.proof098Refuses=true
      Storage.prototype.setItem=function(key,value){
        if(this===localStorage&&key===k&&window.proof098Refuses)throw new DOMException('Authored profile write refusal','QuotaExceededError')
        return original.call(this,key,value)
      }
    },owner)
    await click(open)
    await click(hide)
    if(old){
      await show.waitFor()
      await close()
      await archive.waitFor({state:'detached'})
      const after=await bytes()
      assert.equal(after[0],before[0])
      assert.notEqual(after[1],before[1])
      assert.equal(after[2],before[2])
      await shot('old-rail-changed-despite-canonical-refusal')
      assert.deepEqual(pageErrors,[])
      console.log(JSON.stringify({scenario,width,old:true,canonicalKept:true,legacyMutated:true,archiveLost:true}))
      continue
    }

    await error.waitFor()
    await hide.waitFor()
    assert.deepEqual(await bytes(),before)
    await close()
    await archive.waitFor()
    assert.deepEqual(await order(),['cultural-vault','explore-genres'])
    await shot('refused-write-real-archive-retained')
    await click(open)
    await writeGate(false)
    await click(hide)
    await show.waitFor()
    await close()
    await archive.waitFor({state:'detached'})
    const hidden=await bytes()
    assert.equal(JSON.parse(hidden[0]).homeSectionsCommitted,true)
    assert.deepEqual(JSON.parse(hidden[0]).hiddenItems,['owned-home-unrelated'])
    assert.deepEqual(hidden.slice(1),before.slice(1))
    await p.reload()
    await open.waitFor()
    await genre.waitFor()
    assert.equal(await archive.count(),0)
    await click(open)
    await show.waitFor()
    await click(show)
    await hide.waitFor()
    const shown=await bytes()
    await p.evaluate(k=>{
      const original=Storage.prototype.setItem
      Storage.prototype.setItem=function(key,value){
        if(this===localStorage&&key===k&&window.proof098Refuses)throw new DOMException('Authored profile write refusal','QuotaExceededError')
        return original.call(this,key,value)
      }
    },owner)
    await writeGate(true)
    await click(move)
    await error.waitFor()
    assert.deepEqual(await bytes(),shown)
    await close()
    await archive.waitFor()
    assert.deepEqual(await order(),['cultural-vault','explore-genres'])
    await click(open)
    await writeGate(false)
    await click(move)
    await close()
    await archive.waitFor()
    assert.deepEqual(await order(),['explore-genres','cultural-vault'])
    const reordered=await bytes()
    await click(open)
    await writeGate(true)
    await click(reset)
    await error.waitFor()
    assert.deepEqual(await bytes(),reordered)
    assert.equal(await dialog.getByRole('button',{name:/^Spacious/}).getAttribute('aria-pressed'),'true')
    await writeGate(false)
    await click(reset)
    await close()
    await p.locator('.home-density-comfortable').waitFor()
    await p.reload()
    await p.locator('.home-density-comfortable').waitFor()
    await archive.waitFor()
    assert.deepEqual(await order(),['explore-genres','cultural-vault'])
    const final=await bytes()
    assert.deepEqual(final.slice(1),before.slice(1))
    assert.deepEqual(JSON.parse(final[0]).hiddenItems,['owned-home-unrelated'])
    await shot('real-home-after-checked-reset-and-reload')
   }else if(scenario==='home-density-receipt'){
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
