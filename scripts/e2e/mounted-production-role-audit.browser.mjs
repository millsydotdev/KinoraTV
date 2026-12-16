#!/usr/bin/env node
// Mounted production role adoption, not native or hardware/optical performance acceptance.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const base=new URL(process.env.KINORA_E2E_ORIGIN).origin
assert.equal(new URL(base).hostname,'127.0.0.1')
const sha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.match(process.env.KINORA_E2E_EXPECTED_SHA??'',/^[0-9a-f]{40}$/)
assert.equal(sha,process.env.KINORA_E2E_EXPECTED_SHA)
const adoption=process.env.KINORA_152_DRAWER_ADOPTION==='1'
const receipts=process.env.KINORA_E2E_EVIDENCE_DIR
if(receipts)mkdirSync(receipts,{recursive:true})
const sha256=value=>createHash('sha256').update(value).digest('hex')
const app=await fetch(base+'/help',{redirect:'error'})
assert.ok(app.ok)
const index=Buffer.from(await app.arrayBuffer())
assert.deepEqual(index,readFileSync(process.env.KINORA_189_DIST_INDEX??'dist/index.html'))
if(adoption)assert.equal(execFileSync('git',['diff','HEAD','--','src/components/Notifications.tsx','src/components/Notifications.css','src/styles/global.css'],{encoding:'utf8'}),'','Use an exact committed product build')
const version=JSON.parse(readFileSync('package.json','utf8')).version
const modules=path.resolve(process.env.KINORA_BROWSER_TOOLS??'../.kinora-browser-tools/node_modules')
const { chromium }=await import(pathToFileURL(path.join(modules,'playwright-core/index.mjs')))
const binary=process.env.KINORA_CHROMIUM?null:(await import(pathToFileURL(path.join(modules,'@sparticuz/chromium/build/esm/index.js')))).default
const browser=await chromium.launch({headless:true,args:binary?.args,executablePath:process.env.KINORA_CHROMIUM??await binary.executablePath()})
try{
 const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'})
 await context.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort())
 await context.addInitScript(version=>{
  if(localStorage.getItem('kinora.189-role-audit'))return
  localStorage.setItem('kinora.189-role-audit','1')
  localStorage.setItem('kinora.version.v1',version)
  localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
  localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:[version],features:[],pendingVersions:[],deferredVersions:[]}))
  localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:true,viewMode:'desktop',layoutMode:'standard',refreshSchedule:'manual',contextualGuidance:false}))
 },version)
 const page=await context.newPage(),errors=[],observations=[]
 page.on('pageerror',err=>errors.push(err.message))
 page.setDefaultTimeout(8000)
 const go=url=>page.goto(base+url,{waitUntil:'domcontentloaded'})
 const close=(surface)=>page.keyboard.press('Escape').then(()=>surface.waitFor({state:'hidden'}))
 const mounted=async(label,owner,expected)=>{
  await owner.waitFor()
  const sample=await owner.evaluate(node=>{
   const actual=node.getAttribute('data-material-surface')
   const style=getComputedStyle(node),root=getComputedStyle(document.documentElement)
   const tokens=['blur','tint','elevation','shadow','depth'].map(key=>{
    return [key,style.getPropertyValue('--material-'+key+'-effective').trim(),root.getPropertyValue('--material-'+actual+'-'+key+'-effective').trim()]
   })
   return {actual,paint:node.classList.contains('material-surface'),tokens,
    filter:style.backdropFilter,topLayer:node.matches(':modal'),mode:document.documentElement.dataset.materialStyle}
  })
  assert.equal(sample.actual,expected,label)
  assert.ok(sample.paint,label+' participates in the production paint contract')
  assert.ok(sample.tokens.every(([,value,contract])=>value&&value===contract),label+' consumes active role tokens, not just a label '+JSON.stringify(sample))
  observations.push({label,...sample})
  return sample
 }
 const structural=async(route,label,search=true)=>{
  await go(route)
  const header=page.locator('header.page-header')
  await header.waitFor()
  assert.equal(await header.getAttribute('data-material-surface'),null,label+' ordinary header is layout only')
  await mounted(label+' history controls',header.locator('.header-history-nav'),'header')
  await mounted(label+' system controls',header.locator('.header-system-controls'),'header')
  if(search)await mounted(label+' search',page.locator('header.page-header .search-pill-form'),'search')
 }
 await structural('/library?tab=collections','Library')
 await mounted('Persistent sidebar',page.locator('aside.sidebar'),'sidebar')
 const opener=page.getByRole('button',{name:'New collection',exact:true})
 await opener.click()
 const modal=page.getByRole('dialog',{name:'New collection',exact:true})
 assert.ok((await mounted('Collection form',modal,'dialog')).topLayer)
 await close(modal)
 assert.equal(await opener.evaluate(button=>button===document.activeElement),true)
 await structural('/sources','Sources',false)
 await structural('/movies','Movies')
 await structural('/live','Guide',false)
 const toolsToggle=page.getByRole('button',{name:'Live TV tools',exact:true})
 await toolsToggle.click()
 const guideTools=page.getByRole('menu',{name:'Live TV tools menu',exact:true})
 assert.equal((await mounted('Guide tools',guideTools,'menu')).topLayer,false)
 await close(guideTools)
 await go('/settings/appearance')
 const presets=page.locator('.appearance-presets'),stage=page.locator('.appearance-studio-stage-card')
 await mounted('Appearance settings card',presets,'settings')
 await mounted('Studio stage card',stage,'settings')
 // Stage previews carry intentional local tokens; don't mistake them for the owning global header/sidebar.
 const stageRoles=await stage.locator('[data-material-surface]').evaluateAll(nodes=>[...new Set(nodes.filter(node=>node.getClientRects().length>0).map(node=>node.getAttribute('data-material-surface')))])
 assert.ok(stageRoles.includes('header')&&stageRoles.includes('sidebar'))
 const classic=presets.locator('.appearance-product-preset.is-classic')
 await classic.click()
 await page.waitForFunction(()=>document.documentElement.dataset.materialStyle==='solid')
 assert.equal((await mounted('Actual Classic Settings card',presets,'settings')).filter,'none')
 await page.getByRole('button',{name:'Discard preview',exact:true}).first().click()
 await page.waitForFunction(()=>document.documentElement.dataset.materialStyle!=='solid')
 await go('/help')
 await page.getByRole('button',{name:'Guided tour: Appearance and accessibility',exact:true}).click()
 await page.waitForURL(url=>url.pathname==='/settings/appearance')
 const tour=page.locator('.guided-tour-callout')
 await mounted('Active contextual guided tour',tour,'tourGuidance')
 await tour.getByRole('button',{name:'Pause tour',exact:true}).click()
 await tour.waitFor({state:'hidden'})
 const bell=page.getByRole('button',{name:/^Notifications and reminders, \d+ unread$/})
 await bell.click()
 const notifications=page.getByRole('dialog',{name:'Notification Center',exact:true})
 await mounted('Notification centre',notifications,'drawer')
 await notifications.getByRole('button',{name:'Close notification center',exact:true}).click()
 await notifications.waitFor({state:'hidden'})
 const screenshots=[]
 if(adoption){
  const prefs=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('kinora.prefs.v2')??'{}').material?.surfaces??{})
  const beforePrefs=await prefs()
  const rootOpacity=role=>page.evaluate(role=>getComputedStyle(document.documentElement).getPropertyValue(`--material-${role}-opacity-effective`).trim(),role)
  const localOpacity=locator=>locator.evaluate(node=>getComputedStyle(node).getPropertyValue('--material-opacity-effective').trim())
  const oldNotification=await rootOpacity('notification')
  assert.ok(oldNotification)
  await go('/settings/appearance')
  const fine=page.locator('details.appearance-customize')
  const openFine=fine.locator(':scope > summary[data-tour="appearance-fine-tune"]')
  await openFine.waitFor()
  if(!await fine.evaluate(el=>el.open))await openFine.click()
  const glass=fine.locator('details#set-material-glass')
  const openGlass=glass.locator(':scope > summary')
  if(!await glass.evaluate(el=>el.open))await openGlass.click()
  await glass.getByRole('combobox',{name:/^Application surface/}).selectOption('drawer')
  await glass.getByRole('slider',{name:/^Surface opacity/}).press('End')
  await page.locator('.appearance-draft-bar').getByRole('button',{name:'Apply changes',exact:true}).click()
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('kinora.prefs.v2')??'{}').material?.surfaces?.drawer?.opacity===1)
  const {drawer,...other}=await prefs()
  const priorOther=Object.fromEntries(Object.entries(beforePrefs).filter(([role])=>role!=='drawer'))
  assert.equal(drawer.opacity,1)
  assert.deepEqual(other,priorOther,'an actual Drawer override must not change toast or any other overrides')
  assert.equal(await rootOpacity('notification'),oldNotification)

  await go('/library?tab=collections')
  await opener.click()
  await modal.getByRole('textbox',{name:'Name',exact:true}).fill('Material role audit sample')
  await modal.getByRole('button',{name:'Create',exact:true}).click()
  await modal.waitFor({state:'hidden'})
  const toast=page.locator('.ds-toast, .toast').filter({hasText:'Created “Material role audit sample”'})
  await mounted('Real collection success toast',toast,'notification')
  assert.equal(await localOpacity(toast),oldNotification)

  for(const [width,height] of [[1440,900],[390,844]]){
   await page.setViewportSize({width,height})
   await bell.waitFor()
   await bell.click()
   const painted=await mounted(`Notification center ${width}`,notifications,'drawer')
   assert.equal(painted.actual,'drawer')
   assert.equal(await localOpacity(notifications),'100%')
   assert.equal(await rootOpacity('notification'),oldNotification)
   const geometry=await notifications.evaluate(el=>{
    const rect=el.getBoundingClientRect()
    return {x:rect.x,y:rect.y,bottom:rect.bottom,right:rect.right,placement:getComputedStyle(el.parentElement).alignItems}
   })
   assert.ok(geometry.x>=0&&geometry.y>=0&&geometry.right<=width&&geometry.bottom<=height)
   assert.equal(geometry.placement,width===390?'flex-end':'flex-start')
   const exit=notifications.getByRole('button',{name:'Close notification center',exact:true})
   assert.equal(await exit.evaluate(el=>el===document.activeElement),true)
   if(receipts){
    const filename=`152-notification-drawer-${width}.png`
    const bytes=await page.screenshot({path:path.join(receipts,filename),animations:'disabled'})
    screenshots.push({filename,sha256:sha256(bytes),geometry})
   }
   await exit.click()
   await notifications.waitFor({state:'hidden'})
   assert.equal(await bell.evaluate(el=>el===document.activeElement),true)
  }
 }
 assert.deepEqual(errors,[])
 console.log(JSON.stringify({sha,indexSha256:sha256(index),width:1440,observations,screenshots,localStageOnlyRoles:stageRoles,scope:'visible shared roles; native, active playback and deeper task-state evidence are separate'}))
}finally{await browser.close()}
