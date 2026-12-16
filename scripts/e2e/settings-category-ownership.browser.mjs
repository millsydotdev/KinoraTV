import assert from 'node:assert/strict'
import path from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {execFileSync} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
const root=path.resolve(process.env.KINORA_APP_ROOT??fileURLToPath(new URL('../../',import.meta.url)))
const outDir=path.resolve(process.env.KINORA_APP_DIST??path.join(root,'dist'))
const {preview}=await import(pathToFileURL(path.join(root,'node_modules/vite/dist/node/index.js')))
const {chromium}=await import(pathToFileURL(path.join(process.env.KINORA_BROWSER_TOOLS,'playwright-core/index.mjs')))
assert.match(process.env.KINORA_E2E_EXPECTED_SHA??'', /^[0-9a-f]{40}$/)
assert.equal(execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),process.env.KINORA_E2E_EXPECTED_SHA)
const hash=b=>createHash('sha256').update(b).digest('hex')
const index=await readFile(path.join(outDir,'index.html'))

const settingsRegistry = [
 ['Experience & Controls', [['appearance','Appearance'],['playback','Playback & Video'],['audio','Audio & Sound'],['subtitles','Subtitles & Captions'],['epg','TV Guide & EPG'],['shortcuts','Remotes, Gamepads & Shortcuts'],['casting','Casting & Displays'],['notifications','Notifications']]],
 ['Content & Libraries', [['sources','Sources & Providers'],['library','Library & History'],['storage','Local Media Library'],['metadata','Metadata & Art'],['genres','Genres & Discovery Art']]],
 ['Recording & Household', [['dvr','DVR & Recording'],['profiles','User Profile'],['privacy','Privacy & Security']]],
 ['System', [['data','Advanced'],['labs','Labs & Feature Flags'],['about','About Kinora']]],
]
async function verifyOrderedSettingsRoutes(page, origin, touch) {
 await page.goto(origin+'/settings/appearance',{waitUntil:'domcontentloaded'})
 const prefs = () => page.evaluate(() => JSON.stringify({
  profile: localStorage.getItem('kinora.active_profile.v1'),
  prefs: localStorage.getItem('kinora.prefs.v2'),
  // Keep the unselected owner in the comparison when a disposable profile is present.
  sibling: localStorage.getItem('kinora.prefs.v2.settings-other'),
 }))
 const nav=page.getByRole('navigation',{name:'Settings sub navigation',exact:true})
 const select=page.getByRole('combobox',{name:'Settings category',exact:true})
 const shell=touch?page.locator('.settings-mobile-nav'):nav
 const search=shell.getByRole('combobox',{name:'Find a setting',exact:true})
 await search.waitFor()
 const savedPrefs=await prefs()
 const actual=await page.evaluate(() => {
  const nav=document.querySelector('.settings-nav-col')
  const select=document.querySelector('select.settings-mobile-section-select')
  return {
   desktop:[...nav.querySelectorAll('.settings-nav-group')].map(group=>[group.querySelector('h3').textContent.trim(),[...group.querySelectorAll('.settings-nav-label')].map(label=>label.textContent.trim())]),
   compact:[...select.querySelectorAll('optgroup')].map(group=>[group.label,[...group.querySelectorAll('option')].map(option=>[option.value,option.textContent.trim()])]),
  }
 })
 assert.deepEqual(actual.desktop,settingsRegistry.map(([group,entries])=>[group,entries.map(([,label])=>label)]))
 assert.deepEqual(actual.compact,settingsRegistry)
 assert.equal(await nav.isVisible(),!touch)
 assert.equal(await select.isVisible(),touch)
 await search.focus()
 if(!touch) {
  for(const [, entries] of settingsRegistry) for(const [, label] of entries){
   await page.keyboard.press('Tab')
   assert.equal(await nav.getByRole('button',{name:label,exact:true}).evaluate(e=>document.activeElement===e),true)
  }
 } else {
  await page.keyboard.press('Tab')
  assert.equal(await select.evaluate(e=>document.activeElement===e),true)
  await page.keyboard.press('Shift+Tab')
  assert.equal(await search.evaluate(e=>document.activeElement===e),true)
 }
 const show=async (section,label,group,forcePush=false)=>{
  await page.waitForURL(u=>u.pathname==='/settings/'+section)
  const panel=page.getByRole('region',{name:label,exact:true}).filter({has:page.getByRole('heading',{name:label,exact:true})})
  await panel.waitFor()
  assert.equal(await panel.locator('.settings-section-eyebrow').textContent(),group)
  if(touch) assert.equal(await select.inputValue(),section)
  else {
   assert.equal(await nav.getByRole('button',{name:label,exact:true}).getAttribute('aria-current'),'page')
   if(forcePush) await page.waitForFunction(label=>document.activeElement?.getAttribute('aria-label')===label,label)
  }
 }
 if(touch && process.env.KINORA_202_GROUP_SELECT_KEYS==='1'){
   await page.goto(origin+'/settings/notifications')
   await select.waitFor()
   assert.equal(await select.inputValue(),'notifications')
   const buttons=await select.evaluate(el=>({tag:el.tagName,owned:el.matches('select.settings-mobile-section-select'),
     next:el.options[el.selectedIndex+1]?.value,group:el.selectedOptions[0]?.parentElement.label}))
   assert.deepEqual(buttons,{tag:'SELECT',owned:true,next:'sources',group:'Experience & Controls'})
   const unchanged=await prefs()
   await search.focus()
   await page.keyboard.press('Tab')
   assert.equal(await select.evaluate(el=>el===document.activeElement),true)
   await page.keyboard.press('ArrowDown')
   await show('sources','Sources & Providers','Content & Libraries')
   assert.equal(await select.inputValue(),'sources')
   assert.equal(await prefs(),unchanged)
   await page.goBack()
   await show('notifications','Notifications','Experience & Controls')
   assert.equal(await select.inputValue(),'notifications')
   assert.equal(await prefs(),unchanged)
   console.log(JSON.stringify({scope:'202-trusted-compact-group-select',travel:'notifications → sources → Back',physicalPicker:false}))
   return
 }

 for(const [group,entries] of settingsRegistry) for(const [id,label] of entries) {
  const same=new URL(page.url()).pathname==='/settings/'+id
  if(touch) await select.selectOption(id)
  else await nav.getByRole('button',{name:label,exact:true}).press('Enter')
  await show(id,label,group,!same)
 }
 const searchOwner=async()=>{
  await search.fill('Automatic refresh schedule')
  const result=page.getByRole('listbox',{name:'Matching settings',exact:true}).getByRole('option',{name:'Automatic refresh schedule',exact:true})
  await result.waitFor()
  if(touch) await result.tap()
  else await search.press('Enter')
  await page.waitForURL(u=>u.pathname==='/settings/sources'&&u.searchParams.get('highlight')==='set-refresh-sources')
  await page.waitForFunction(()=>document.activeElement?.id==='set-refresh-sources')
 }
 await searchOwner()
 const target=page.getByRole('combobox',{name:'Automatic refresh schedule',exact:true})
 await target.waitFor()
 const schedule=await target.inputValue()
 await page.keyboard.press('Tab')
 assert.equal(await target.evaluate(el=>document.activeElement===el),true)
 if(touch) await select.selectOption('audio')
 else await nav.getByRole('button',{name:'Audio & Sound',exact:true}).press('Enter')
 await show('audio','Audio & Sound','Experience & Controls',true)
 await page.goBack()
 await page.waitForURL(u=>u.pathname==='/settings/sources'&&u.searchParams.get('highlight')==='set-refresh-sources')
 await page.waitForFunction(()=>document.activeElement?.id==='set-refresh-sources')
 assert.equal(await target.inputValue(),schedule)
 // Legacy alias is a replace-to-canonical route, not a second independent owner.
 for(const alias of ['/settings?section=sources&highlight=set-refresh-sources','/settings?highlight=set-refresh-sources']){
  await page.goto(origin+alias)
  await page.waitForURL(u=>u.pathname==='/settings/sources'&&u.searchParams.get('highlight')==='set-refresh-sources')
  await page.waitForFunction(()=>document.activeElement?.id==='set-refresh-sources')
 }
 await page.goto(origin+'/settings/audio?section=sources&highlight=set-refresh-sources')
 await show('audio','Audio & Sound','Experience & Controls')
 assert.equal(await page.locator('#set-refresh-sources').count(),0)
 assert.equal(await page.evaluate(()=>document.activeElement?.id==='set-refresh-sources'),false)
 assert.equal(await prefs(),savedPrefs)
 console.log(JSON.stringify({settingsRegistry:19,groups:4,presentation:touch?'compact select':'keyboard categories',canonicalAlias:true,restoredHighlight:true,preferencesUnchanged:true}))
}

async function verifyMaterialPropertyReset(page, origin, touch) {
 await page.goto(origin+'/settings/data',{waitUntil:'domcontentloaded'})
 const hit=control=>touch?control.tap():control.click()
 const shell=touch?page.locator('.settings-mobile-nav'):page.getByRole('navigation',{name:'Settings sub navigation',exact:true})
 const search=shell.getByRole('combobox',{name:'Find a setting',exact:true})
 const read=()=>page.evaluate(()=>Object.fromEntries([
  'kinora.prefs.v2','kinora.prefs.v2.settings-other','kinora.active_profile.v1','kinora.appearance.looks.v1',
 ].map(key=>[key,localStorage.getItem(key)])))
 const before=await read()
 assert.ok(before['kinora.prefs.v2.settings-other'],'Keep an authored sibling preference record in scope')
 assert.equal(JSON.parse(before['kinora.prefs.v2']).guideZoom,2)
 await search.fill('Glass material controls')
 const option=shell.getByRole('option',{name:'Glass material controls',exact:true})
 await option.waitFor()
 if(touch) await hit(option)
 else await search.press('Enter')
 await page.waitForURL(url=>url.pathname==='/settings/appearance'&&url.searchParams.get('highlight')==='material-preset')
 await page.waitForFunction(()=>document.activeElement?.id==='material-preset')
 const material=page.locator('details#set-material-glass')
 const surface=material.getByRole('combobox',{name:/^Application surface/})
 await surface.selectOption('sidebar')
 const opacity=material.getByRole('slider',{name:/^Surface opacity/})
 const blur=material.getByRole('slider',{name:/^Surface blur/})
 const effectiveOpacity=()=>page.evaluate(()=>getComputedStyle(document.documentElement)
  .getPropertyValue('--material-sidebar-opacity-effective').trim())
 const startup={opacity:await opacity.inputValue(),blur:await blur.inputValue(),rendered:await effectiveOpacity()}
 assert.notEqual(startup.opacity,'100')
 assert.notEqual(startup.blur,'0')
 assert.ok(startup.rendered)
 await opacity.press('End')
 await blur.press('Home')
 const resetOpacity=material.getByRole('button',{name:'Reset Surface opacity to inherited',exact:true})
 const resetBlur=material.getByRole('button',{name:'Reset Surface blur to inherited',exact:true})
 await resetOpacity.waitFor()
 await resetBlur.waitFor()
 assert.equal(await opacity.inputValue(),'100')
 assert.equal(await blur.inputValue(),'0')
 const draft=await effectiveOpacity()
 assert.equal(draft,'100%')
 assert.deepEqual(await read(),before,'Both live overrides are still a draft')
 if(touch) await hit(resetOpacity)
 else await resetOpacity.press('Enter')
 await resetOpacity.waitFor({state:'detached'})
 assert.equal(await opacity.evaluate(node=>node.matches(':focus')),true,'removed Reset must leave focus on the scoped slider')
 assert.equal(await opacity.inputValue(),startup.opacity)
 assert.equal(await effectiveOpacity(),startup.rendered)
 assert.equal(await blur.inputValue(),'0','resetting opacity must not undo blur')
 assert.equal(await resetBlur.isVisible(),true)
 assert.deepEqual(await read(),before,'Reset itself must not write the profile')
 const bar=page.getByRole('region',{name:'Appearance Studio preview status',exact:true})
 await hit(bar.getByRole('button',{name:'Apply changes',exact:true}))
 await page.waitForFunction(()=>JSON.parse(localStorage.getItem('kinora.prefs.v2')??'{}').material?.surfaces?.sidebar?.blur===0)
 const after=await read()
 const saved=JSON.parse(after['kinora.prefs.v2'])
 assert.equal(saved.material.surfaces.sidebar.opacity,undefined)
 assert.equal(saved.guideZoom,2)
 for(const [key,value] of Object.entries(before))if(key!=='kinora.prefs.v2') assert.equal(after[key],value)
 await page.reload({waitUntil:'domcontentloaded'})
 await page.waitForFunction(()=>document.activeElement?.id==='material-preset')
 assert.equal(await opacity.inputValue(),startup.opacity)
 assert.equal(await opacity.evaluate(node=>node.closest('[data-material-property]').textContent.includes('Inherits')),true)
 assert.equal(await blur.inputValue(),'0')
 assert.equal(await resetBlur.isVisible(),true)
 assert.equal(await effectiveOpacity(),startup.rendered)
 assert.deepEqual(await read(),after)
 console.log(JSON.stringify({scope:'222-exact-appearance-setting-reset',touch,startup,draft,
  revertedOpacity:await opacity.inputValue(),durableBlur:await blur.inputValue(),othersUnchanged:true}))
}

async function verifySubtitleRegistry(page,origin,touch,variant) {
 await page.goto(origin+'/settings/subtitles',{waitUntil:'domcontentloaded'})
 const shell=touch?page.locator('.settings-mobile-nav'):page.getByRole('navigation',{name:'Settings sub navigation',exact:true})
 const search=shell.getByRole('combobox',{name:'Find a setting',exact:true})
 await search.waitFor()
 const read=()=>page.evaluate(()=>Object.fromEntries([
  'kinora.prefs.v2','kinora.prefs.v2.settings-other','kinora.active_profile.v1','kinora.sub_color.v1','kinora.sub_bg_opacity.v1',
 ].map(key=>[key,localStorage.getItem(key)])))
 const before=await read()
 assert.ok(before['kinora.prefs.v2.settings-other'])
 const activate=target=>touch?target.tap():target.press('Enter')
 const studio=page.getByRole('button',{name:'Subtitle Styling Studio',exact:true})
 assert.equal(await studio.getAttribute('aria-expanded'),'true')
 await activate(studio)
 assert.equal(await studio.getAttribute('aria-expanded'),'false')
 await search.fill('caption box transparency')
 if(variant==='baseline'){
  await shell.getByRole('status').filter({hasText:'No matching settings.'}).waitFor()
  const existing=page.locator('#set-background-box-opacity')
  assert.equal(await existing.count(),1,'Actual unindexed control exists under the collapsed styling group')
  assert.equal(await studio.getAttribute('aria-expanded'),'false')
  assert.deepEqual(await read(),before)
  console.log(JSON.stringify({scope:'202-subtitle-registry',variant,touch,actualControlUnindexed:true}))
  return
 }
 async function route(query,label,id,description){
  await search.fill(query)
  const want=shell.getByRole('option',{name:label,exact:true})
  await want.waitFor()
  assert.equal(await want.getAttribute('aria-description'),description)
  if(touch)await want.tap()
  else await search.press('Enter')
  await page.waitForURL(url=>url.pathname==='/settings/subtitles'&&url.searchParams.get('highlight')===id)
  await page.waitForFunction(id=>document.activeElement?.id===id,id)
 }
 await route('caption box transparency','Subtitle background opacity','set-background-box-opacity',
  'Default: Standard (75%). Only applies to the Boxed subtitle style.')
 assert.equal(await studio.getAttribute('aria-expanded'),'true','deep link revealed the actual setting inside the collapsed Studio')
 const opacity=page.getByRole('radiogroup',{name:'Background Box Opacity',exact:true})
 const standard=opacity.getByRole('radio',{name:'Standard (75%)',exact:true})
 assert.equal(await standard.getAttribute('aria-checked'),'true')
 await page.keyboard.press('Tab')
 assert.equal(await standard.evaluate(el=>document.activeElement===el),true)
 const caption=page.locator('.subtitle-preview-box .sub-line')
 await caption.waitFor()
 const painted=()=>caption.evaluate(el=>({cls:el.className,background:getComputedStyle(el).backgroundColor}))
 const shadow=await painted()
 assert.match(shadow.cls,/\bsub-shadow\b/)
 await route('subtitle style outline','Subtitle style','set-subtitle-style','Default: Shadow.')
 const style=page.getByRole('radiogroup',{name:'Subtitle style',exact:true})
 assert.equal(await style.getByRole('radio',{name:'Shadow',exact:true}).getAttribute('aria-checked'),'true')
 await route('caption language sdh','Preferred subtitle language','set-subtitle-language',
  'Default: English. Used when a stream offers subtitles in this language.')
 const language=page.getByRole('combobox',{name:'Preferred subtitle language',exact:true})
 assert.equal(await language.inputValue(),'English')
 await page.keyboard.press('Tab')
 assert.equal(await language.evaluate(el=>el===document.activeElement),true)
 assert.deepEqual(await read(),before,'Resolving what owns each control changes neither preferences nor actions')
 await activate(style.getByRole('radio',{name:'Boxed',exact:true}))
 await page.waitForFunction(()=>document.querySelector('.subtitle-preview-box .sub-line')?.classList.contains('sub-boxed'))
 assert.match((await painted()).background,/0\.75\)/,'Boxed preview uses the actual saved opacity default')
 await activate(opacity.getByRole('radio',{name:'Soft (40%)',exact:true}))
 assert.match((await painted()).background,/0\.4\)/,'Real opacity control changes the actual live preview pixels')
 const after=await read()
 assert.equal(after['kinora.sub_bg_opacity.v1'],'0.4')
 assert.equal(after['kinora.prefs.v2.settings-other'],before['kinora.prefs.v2.settings-other'])
 assert.equal(after['kinora.sub_color.v1'],before['kinora.sub_color.v1'])
 await page.goto(origin+'/settings?highlight=set-background-box-opacity')
 await page.waitForURL(url=>url.pathname==='/settings/subtitles'&&url.searchParams.get('highlight')==='set-background-box-opacity')
 await page.waitForFunction(()=>document.activeElement?.id==='set-background-box-opacity')
 assert.equal(await page.getByRole('radio',{name:'Soft (40%)',exact:true}).getAttribute('aria-checked'),'true')
 assert.match((await painted()).background,/0\.4\)/)
 assert.deepEqual(await read(),after)
 console.log(JSON.stringify({scope:'202-subtitle-registry',variant,touch,threeExactTargets:true,progressiveReveal:true,
  metadataWithoutWrites:true,preview:await painted(),canonicalAlias:true}))
}

const verifySubtitleSettings=process.env.KINORA_202_SUBTITLE_REGISTRY
if(verifySubtitleSettings)assert.ok(['baseline','candidate'].includes(verifySubtitleSettings))
const verifyScopedReset=process.env.KINORA_SETTINGS_222_RESET==='1'
const host='127.0.0.1'
const s=await preview({root,configFile:false,build:{outDir},preview:{host,port:0,strictPort:true,open:false}})
const origin='http://'+host+':'+s.httpServer.address().port
let browser
try{
 const response=await fetch(origin+'/settings/appearance')
 assert.ok(response.ok)
 assert.equal(hash(Buffer.from(await response.arrayBuffer())),hash(index))
 browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM,headless:true})
 const viewports=process.env.KINORA_202_GROUP_SELECT_KEYS==='1'?[[390,844,true]]:[[1440,900,false],[390,844,true]]
 for(const [width,height,touch] of viewports){
  const c=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  try{
   const denied=[],errors=[]
   await c.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin===origin||u.protocol==='data:')return r.continue();denied.push(u.origin);return r.abort()})
   await c.addInitScript(scopedReset=>{
    if(localStorage.getItem('kinora.version.v1'))return
    localStorage.setItem('kinora.version.v1','0.6.2')
    localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
    localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
    if(scopedReset){
     localStorage.setItem('kinora.prefs.v2.settings-other',JSON.stringify({theme:'light',guideZoom:4}))
     localStorage.setItem('kinora.prefs.v2',JSON.stringify({guideZoom:2}))
    }
   },verifyScopedReset||Boolean(verifySubtitleSettings))
   const p=await c.newPage()
   p.on('pageerror',e=>errors.push(e.message))
   p.setDefaultTimeout(7000)
   if(verifySubtitleSettings)await verifySubtitleRegistry(p,origin,touch,verifySubtitleSettings)
   else await verifyOrderedSettingsRoutes(p,origin,touch)
   if(verifyScopedReset) await verifyMaterialPropertyReset(p,origin,touch)
   assert.deepEqual(denied,[]);assert.deepEqual(errors,[])
   console.log(JSON.stringify({width,height,touch,index:hash(index),verified:true}))
  }finally{await c.close()}
 }
}finally{try{await browser?.close()}finally{await s.close()}}
