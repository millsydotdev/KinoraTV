#!/usr/bin/env node
// Exact-SHA browser route/mount witness for the hosted loopback production preview.
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { buildProductionInventory, merge226Evidence } from '../p01-production-inventory.mjs'

const planPath=process.env.KINORA_ROUTE_WITNESS_PLAN??path.join(path.dirname(fileURLToPath(import.meta.url)),'p01-production-route-mount.plan.json')
const plan=JSON.parse(readFileSync(planPath,'utf8'))
const origin=new URL(process.env.KINORA_E2E_ORIGIN??'')
assert.equal(origin.hostname,'127.0.0.1','use a disposable loopback production preview')
const expected=process.env.KINORA_E2E_EXPECTED_SHA??''
assert.match(expected,/^[0-9a-f]{40}$/,'set exact checked-out SHA')
const actual=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.equal(actual,expected,'checkout differs from requested runtime evidence SHA')
assert.equal(plan.baseline.source_commit,'d737711771b268f13d9a217382bf37695de623e9','route witness plan is anchored to the audited source baseline')
const inventory=buildProductionInventory()
assert.equal(inventory.snapshot.commit,actual,'route inventory and browser build must share the exact SHA')
assert.equal(plan.route_count,inventory.routeCounts.declarations,'plan must cover every exact source route declaration')
assert.deepEqual(plan.route_records.map(item=>item.route_pattern),inventory.routes.map(item=>item.path),'plan route order and patterns must match the exact source census')
assert.deepEqual(plan.route_records.map(item=>({path:item.route_pattern,component:item.component,source:item.source,kind:item.disposition})),inventory.routes.map(item=>({path:item.path,component:item.component,source:item.source??item.declarationSource,kind:item.kind==='development'?'exclude_production_dev_only':item.kind==='redirect'?'redirect':'route_mount'})),'plan component/source mapping must match the exact source census')
assert.equal(plan.runtime_route_count_excluding_dev_only,inventory.routes.filter(item=>item.kind!=='development').length)
for(const state of plan.settings_state_cases){
 for(const source of state.module_sources)assert.ok(inventory.screenModules.some(item=>item.source===source),`${state.label}: nested Settings source must exist in the exact source inventory`)
 for(const check of state.mount_checks){
  assert.ok(state.module_sources.includes(check.source),`${state.label}: marker owner must be listed in the source map`)
  if(check.viaSource)assert.ok(state.module_sources.includes(check.viaSource),`${state.label}: shared marker source must be listed in the source map`)
 }
}
const report226Path=process.env.KINORA_226_REPORT
const report226=report226Path?JSON.parse(readFileSync(report226Path,'utf8')):null
const specialistRoutes=['/education','/language']
if(report226)merge226Evidence(inventory,report226)
const routeRecords=plan.route_records.filter(item=>item.disposition!=='exclude_production_dev_only'&&!(report226&&specialistRoutes.includes(item.route_pattern)))
const require=createRequire(process.env.PW_REQUIRE??path.resolve('package.json'))
const {chromium}=require('playwright-core')
assert.ok(process.env.KINORA_CHROMIUM,'hosted Chrome binary path is required')
const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.KINORA_CHROMIUM})
const results=[],settingsSectionResults=[],pageErrors=[]
const evidenceDir=process.env.KINORA_E2E_EVIDENCE_DIR
if(evidenceDir)mkdirSync(evidenceDir,{recursive:true})
const sha256=b=>createHash('sha256').update(b).digest('hex')
try{
 const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'})
 await context.route('**/*',route=>new URL(route.request().url()).origin===origin.origin?route.continue():route.abort())
 await context.addInitScript(()=>{
  localStorage.clear()
  localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Route witness sample',avatarColor:'#e50d24',avatarIcon:'user',isKids:false,createdAt:1}]))
  localStorage.setItem('kinora.active_profile.v1','default')
  localStorage.setItem('kinora.library.v2',JSON.stringify({favourites:[],watchlist:[],progress:{},watched:[],history:[],collections:[],reminders:[],recentSearches:[]}))
  localStorage.setItem('kinora.demoLibrary.v1',JSON.stringify({favourites:[],watchlist:[],progress:{},watched:[],history:[],collections:[],reminders:[],recentSearches:[]}))
  localStorage.setItem('kinora.prefs.v2',JSON.stringify({theme:'slate',themeMode:'slate',demoMode:true,viewMode:'desktop',layoutMode:'standard',refreshSchedule:'manual',contextualGuidance:false}))
  localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.7.0'],features:[],pendingVersions:[],deferredVersions:[]}))
  localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
 })
 const page=await context.newPage();page.setDefaultTimeout(10000)
 page.on('pageerror',error=>pageErrors.push(error.message))
 for(const item of routeRecords){
  const url=new URL(item.fixture_path,origin)
  await page.goto(url.href,{waitUntil:'domcontentloaded'})
  await page.locator('main#main').waitFor({state:'visible'})
  await page.waitForFunction(()=>!document.querySelector('main#main .route-skeleton[role="status"]'),null,{timeout:15000})
  const observed=await page.evaluate(()=>{
   const main=document.querySelector('main#main')
   const visible=node=>{if(!node)return false;const r=node.getBoundingClientRect(),s=getComputedStyle(node);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'}
   return {path:location.pathname+location.search,mainVisible:visible(main),mainChildCount:[...main.children].filter(visible).length,routeSkeletonCount:main.querySelectorAll('.route-skeleton[role=\"status\"]').length,headings:[...main.querySelectorAll('h1,h2')].filter(visible).map(n=>n.textContent.trim()).filter(Boolean).slice(0,8),statuses:[...main.querySelectorAll('[role=\"status\"],[role=\"alert\"]')].filter(visible).map(n=>({role:n.getAttribute('role'),text:n.textContent.trim().slice(0,240)})).slice(0,8),sidebarVisible:visible(document.querySelector('aside.sidebar')),audioBarVisible:visible(document.querySelector('aside[aria-label=\"Audio Playback Bar\"]')),remoteHintVisible:visible(document.querySelector('[data-testid=\"remote-hint-bar\"]')),visibleDialogs:[...document.querySelectorAll('dialog[open],[role=dialog]')].filter(visible).map(n=>({label:n.getAttribute('aria-label'),title:n.querySelector('h1,h2,h3')?.textContent.trim()??null})).slice(0,12),screensaverVisible:visible(document.querySelector('[aria-label=\"Ambient screensaver\"]'))}
  })
  if(item.expected_final_path!==item.fixture_path)await page.waitForURL(u=>u.pathname===item.expected_final_path)
  assert.ok(observed.mainVisible,`${item.route_pattern}: main#main not visible`)
  assert.ok(observed.mainChildCount>0,`${item.route_pattern}: settled main has no visible child`)
  assert.equal(new URL(page.url()).pathname,item.expected_final_path,`${item.route_pattern}: did not resolve to expected route`)
  const fullWindow=item.route_pattern==='/setup'||item.route_pattern==='/watch/:ref'
  assert.equal(observed.sidebarVisible,!fullWindow,`${item.route_pattern}: sidebar condition disagrees with App route state`)
  assert.equal(await page.locator('main#main .route-skeleton[role="status"]').count(),0,`${item.route_pattern}: route skeleton did not settle`)
  results.push({routePattern:item.route_pattern,component:item.component,source:item.source,fixturePath:item.fixture_path,finalPath:new URL(page.url()).pathname,observed})
  if(evidenceDir){const bytes=await page.screenshot({animations:'disabled'});const filename=`route-${String(results.length).padStart(2,'0')}.png`;writeFileSync(path.join(evidenceDir,filename),bytes);results.at(-1).screenshot={filename,sha256:sha256(bytes)}}
 }
 // Exercise every nested Settings mount by its actual route section id and labelled region.
 for(const state of plan.settings_state_cases){
  await page.goto(new URL(state.path,origin).href,{waitUntil:'domcontentloaded'})
  const section=page.getByRole('region',{name:state.label,exact:true});await section.waitFor({state:'visible'})
  const title=section.locator('h2.settings-header-title');await title.waitFor({state:'visible'});assert.equal((await title.textContent()).trim(),state.label)
  for(const disclosure of state.open_disclosures??[]){
   assert.ok(state.module_sources.includes(disclosure.source),`${state.label}: disclosure owner must be in the exact static source map`)
   const details=section.locator(disclosure.selector)
   assert.equal(await details.count(),1,`${state.label}: ${disclosure.selector} must resolve to exactly one native disclosure`)
   const summary=details.locator(':scope > summary')
   assert.equal(await summary.count(),1,`${state.label}: disclosure must have exactly one direct summary`)
   await summary.waitFor({state:'visible'})
   assert.equal((await summary.textContent()).trim(),disclosure.summary,`${state.label}: disclosure summary must match its source-backed label`)
   if(!await details.evaluate(node=>node instanceof HTMLDetailsElement&&node.open))await summary.click()
   assert.equal(await details.evaluate(node=>node instanceof HTMLDetailsElement&&node.open),true,`${state.label}: disclosure must be opened through its visible summary`)
  }
  const mountChecks=[]
  for(const check of state.mount_checks){
   assert.ok(state.module_sources.includes(check.source),`${state.label}: consumer source must be in the exact static source map`)
   if(check.viaSource)assert.ok(state.module_sources.includes(check.viaSource),`${state.label}: shared primitive source must be in the exact static source map`)
   const markerScope=check.scope?section.getByRole(check.scope.role,{name:check.scope.name,exact:true}):section
   if(check.scope){
    await markerScope.waitFor({state:'visible'})
    assert.equal(await markerScope.count(),1,`${state.label}: ${check.name} scope must resolve to exactly one runtime region`)
   }
   const marker=markerScope.getByRole(check.role,{name:check.name,exact:true})
   assert.equal(await marker.count(),1,`${state.label}: ${check.name} must resolve to exactly one runtime marker`)
   await marker.waitFor({state:'visible'})
   mountChecks.push({...check,count:1,mounted:await marker.isVisible()})
  }
  settingsSectionResults.push({path:state.path,label:state.label,moduleSources:state.module_sources,selector:`[role=region][aria-label=${JSON.stringify(state.label)}]`,mounted:true,mountChecks})
 }
 // Specific existing controls and no-stream state: exact source-backed selectors, disposable data only.
 await page.goto(new URL('/movies',origin).href,{waitUntil:'domcontentloaded'})
 const sort=page.locator('select[aria-label="Sort"]');await sort.waitFor({state:'visible'});const sortOptions=await sort.locator('option').evaluateAll(nodes=>nodes.map(n=>({value:n.value,label:n.textContent.trim()})))
 assert.ok(sortOptions.length>1,'Movies Sort must expose its real options')
 const before=await sort.inputValue()
 const nextSortOption=sortOptions.find(option=>option.value!==before)
 assert.ok(nextSortOption,'Movies Sort must expose an option different from the current value')
 await sort.selectOption(nextSortOption.value)
 await page.waitForFunction(expected=>{
  const control=document.querySelector('select[aria-label="Sort"]')
  const urlSort=new URL(location.href).searchParams.get('sort')??'title'
  return control instanceof HTMLSelectElement&&control.value===expected&&urlSort===expected
 },nextSortOption.value)
 const after=await sort.inputValue()
 const urlAfter=await page.evaluate(()=>new URL(location.href).searchParams.get('sort')??'title')
 assert.equal(after,nextSortOption.value,'Movies Sort must settle on the exact selected option')
 assert.equal(urlAfter,nextSortOption.value,'Movies Sort must commit the selected option to URL state')
 assert.notEqual(after,before)
 await page.goto(new URL('/',origin).href,{waitUntil:'domcontentloaded'})
 const open=page.getByRole('button',{name:'Open Live & Library panel',exact:true});await open.waitFor({state:'visible'});await open.click()
 const hub=page.getByRole('dialog',{name:'Live TV and Library',exact:true});await hub.waitFor({state:'visible'})
 await hub.getByRole('button',{name:'Close panel',exact:true}).click();await hub.waitFor({state:'hidden'})
 await page.goto(new URL('/movies',origin).href,{waitUntil:'domcontentloaded'})
 await page.locator('select[aria-label="Sort"]').waitFor({state:'visible'})
 const paletteOpener=page.getByRole('button',{name:'Command Palette (Ctrl+K)',exact:true})
 await paletteOpener.waitFor({state:'visible'})
 assert.equal(await paletteOpener.count(),1,'Command Palette opener must be unique')
 const palette=page.getByRole('dialog',{name:'Command Palette',exact:true})
 await paletteOpener.click();await palette.waitFor({state:'visible'})
 await page.keyboard.press('Escape');await palette.waitFor({state:'hidden'})
 await page.keyboard.press('Control+k');await palette.waitFor({state:'visible'})
 await page.keyboard.press('Escape');await palette.waitFor({state:'hidden'})
 await page.keyboard.press('?')
 const shortcuts=page.getByRole('dialog',{name:'Controls & Shortcuts',exact:true});await shortcuts.waitFor({state:'visible'})
 await page.keyboard.press('Escape');await shortcuts.waitFor({state:'hidden'})
 await page.goto(new URL('/watch/movie%3A__route-witness-unknown__',origin).href,{waitUntil:'domcontentloaded'})
 const noStream=page.getByText('Nothing to play here',{exact:true});await noStream.waitFor({state:'visible'})
 const back=page.getByRole('link',{name:'Back to Home',exact:true});await back.waitFor({state:'visible'})
 assert.deepEqual(pageErrors,[],'unexpected uncaught browser page errors')
 const report={schema:plan.schema,commit:actual,origin:origin.origin,fixturePolicy:'disposable authored demo profile; empty library; external network blocked',staticRouteEntryCount:plan.route_count,devOnlyRoutesSkipped:inventory.routeCounts.development,excludedRoutePatterns:report226?specialistRoutes:[],excludedRouteCount:report226?specialistRoutes.length:0,runtimeRouteCount:results.length,settingsStateCount:settingsSectionResults.length,settingsSectionResults,results,actions:{moviesSort:{before,after,selected:nextSortOption.value,urlAfter,selector:'select[aria-label="Sort"]'},homeHub:{open:'button[aria-label="Open Live & Library panel"]',dialog:'[role=dialog][aria-label="Live TV and Library"]',closed:true},commandPalette:{open:'Control+k',dialog:'[role=dialog][aria-label="Command Palette"]',close:'Escape'},shortcuts:{open:'?',dialog:'dialog[open] title Controls & Shortcuts',close:'Escape'},noItemPlayback:{ref:'movie:__route-witness-unknown__',status:'Nothing to play here',backAction:'link[aria-label="Back to Home"]'}},pageErrors,native:'not exercised by browser witness',physicalDevices:'not exercised by browser witness'}
 assert.equal(results.length,routeRecords.length,'all selected non-development route declarations must be visited exactly once')
 assert.equal(settingsSectionResults.length,plan.settings_state_cases.length,'all authored nested Settings mount cases must be observed')
 const output=process.env.KINORA_E2E_RESULT
 assert.ok(output,'set KINORA_E2E_RESULT to the retained JSON receipt path')
 assert.ok(evidenceDir,'set KINORA_E2E_EVIDENCE_DIR to the retained screenshot directory')
 writeFileSync(output,JSON.stringify(report,null,2)+'\n')
 console.log(JSON.stringify({output,commit:actual,routeCount:results.length,excludedRoutePatterns:report.excludedRoutePatterns,settingsSectionCount:settingsSectionResults.length,actions:report.actions,native:report.native,physicalDevices:report.physicalDevices}))
}finally{await browser.close()}
