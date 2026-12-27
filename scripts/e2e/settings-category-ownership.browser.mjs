import assert from 'node:assert/strict'
import path from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {execFileSync} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
const root=path.resolve(process.env.KINORA_APP_ROOT??fileURLToPath(new URL('../../',import.meta.url)))
const outDir=path.resolve(process.env.KINORA_APP_DIST??path.join(root,'dist'))
const {preview}=await import(pathToFileURL(path.join(root,'node_modules/vite/dist/node/index.js')))
const hosted=Boolean(process.env.PW_REQUIRE)
assert.ok(process.env.PW_REQUIRE||process.env.KINORA_BROWSER_TOOLS,'Use the existing qualified Playwright tooling')
assert.ok(process.env.KINORA_CHROMIUM,'Use a real, qualified Chromium executable')
const require=createRequire(process.env.PW_REQUIRE??path.join(path.dirname(path.resolve(process.env.KINORA_BROWSER_TOOLS)),'package.json'))
const {chromium}=require('playwright-core')
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim()
assert.match(process.env.KINORA_E2E_EXPECTED_SHA??'', /^[0-9a-f]{40}$/)
const revision=git('rev-parse','HEAD'),tree=git('rev-parse','HEAD^{tree}')
assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
const hash=b=>createHash('sha256').update(b).digest('hex')
const index=await readFile(path.join(outDir,'index.html'))
const appVersion=JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).version
assert.match(appVersion,/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/)
let manifest=null,manifestHash=null
if(hosted){
 assert.equal(git('status','--porcelain','--untracked-files=no'),'','Hosted evidence requires clean exact tracked source')
 assert.equal(outDir,path.join(root,'dist'))
 assert.ok(process.env.KINORA_202_DIST_MANIFEST,'Hosted evidence requires the workflow pre-browser dist manifest')
 const bytes=await readFile(process.env.KINORA_202_DIST_MANIFEST)
 manifestHash=hash(bytes);manifest=new Map()
 for(const line of bytes.toString('utf8').trimEnd().split('\n')){
  const m=/^([0-9a-f]{64})  (dist\/.+)$/.exec(line)
  assert.ok(m,'Malformed workflow dist manifest line')
  assert.ok(!manifest.has(m[2]),'Duplicate workflow dist path')
  manifest.set(m[2],m[1])
 }
 assert.equal(manifest.get('dist/index.html'),hash(index),'Index must match locked workflow bytes')
}
const assetKey=pathname=>{
 const relative=decodeURIComponent(pathname).slice(1)
 assert.ok(relative&&relative.split('/').every(segment=>segment&&segment!=='.'&&segment!=='..')&&!relative.includes('\\'))
 return 'dist/'+relative
}
const expectedBytes=async key=>{
 if(manifest){
  const sha=manifest.get(key);assert.ok(sha,'Unbound hosted resource '+key);return sha
 }
 // Local diagnostics still compare the served bytes with their built file;
 // the hosted path above additionally binds them to the clean workflow revision.
 return hash(await readFile(path.join(outDir,key.slice('dist/'.length))))
}
const indexHtml=index.toString('utf8')
const entryScripts=[...indexHtml.matchAll(/<script\b[^>]*\bsrc="(\/assets\/[^"]+\.js)"/g)].map(m=>assetKey(m[1]))
const entryStyles=[...indexHtml.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="(\/assets\/[^"]+\.css)"/g)].map(m=>assetKey(m[1]))
assert.ok(entryScripts.length&&entryStyles.length,'Both compiled entry scripts and styles must be bound')
const entryResources=['dist/index.html',...entryScripts,...entryStyles]

async function qualifyRenderer(page,section,label){
 await page.waitForURL(url=>url.pathname==='/settings/'+section)
 const panel=page.locator('.settings-center-col[role="region"][aria-label='+JSON.stringify(label)+']')
 const header=panel.locator(':scope > .settings-header-banner')
 const title=header.getByRole('heading',{name:label,exact:true,level:2})
 const fonts=await page.evaluate(async label=>{
  let timer,loadError=null,faces=[]
  try{
   faces=await Promise.race([
    (async()=>{await document.fonts.ready;return document.fonts.load('700 32px "Hanken Grotesk Variable"','Settings Appearance')})(),
    new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Renderer font qualification exceeded 7000 ms')),7000)})
   ])
  }catch(error){loadError=String(error)}finally{clearTimeout(timer)}
  const context=document.createElement('canvas').getContext('2d')
  const measure=font=>{
   if(!context)return null
   context.font=font
   const sample=context.measureText('Settings Appearance')
   return {width:sample.width,ascent:sample.actualBoundingBoxAscent,descent:sample.actualBoundingBoxDescent}
  }
  const panels=document.querySelectorAll('.settings-center-col[role="region"][aria-label='+JSON.stringify(label)+']')
  const heading=panels[0]?.querySelector(':scope > .settings-header-banner h2.settings-header-title')
  const box=heading?.getBoundingClientRect(),range=document.createRange()
  if(heading)range.selectNodeContents(heading)
  const ink=heading?range.getBoundingClientRect():null,style=heading?getComputedStyle(heading):null
  const ancestry=[]
  for(let el=heading;el;el=el.parentElement){
   const current=getComputedStyle(el)
   ancestry.push({tag:el.tagName,display:current.display,visibility:current.visibility,opacity:Number(current.opacity),
    inert:el.hasAttribute('inert'),ariaHidden:el.getAttribute('aria-hidden')?.toLowerCase()==='true'})
  }
  return {loadError,faces:faces.map(face=>({family:face.family,status:face.status})),
   route:location.pathname,owners:panels.length,heading:heading?.textContent?.trim()??null,ancestry,
   body:getComputedStyle(document.body).fontFamily,headingFont:style?.fontFamily??null,
   headingFontSize:style?.fontSize??null,headingLineHeight:style?.lineHeight??null,
   headingBox:box?[box.width,box.height]:null,headingTextRange:ink?[ink.width,ink.height]:null,
   hanken:measure('700 32px "Hanken Grotesk Variable"'),fallback:measure('700 32px sans-serif')}
 },label)
 const positive=metric=>metric&&Number.isFinite(metric.width)&&metric.width>0&&Number.isFinite(metric.ascent)&&metric.ascent>0
 assert.ok(!fonts.loadError&&fonts.faces.length>0&&fonts.faces.every(face=>face.status==='loaded'&&face.family.includes('Hanken Grotesk Variable'))&&
  fonts.body.includes('Hanken Grotesk Variable')&&fonts.headingFont?.includes('Hanken Grotesk Variable')&&positive(fonts.hanken)&&positive(fonts.fallback)&&
  fonts.headingBox?.every(value=>value>0)&&fonts.headingTextRange?.every(value=>value>0),'Invalid renderer; no Settings acceptance: '+JSON.stringify(fonts))
 assert.equal(fonts.route,'/settings/'+section)
 assert.equal(fonts.owners,1)
 assert.equal(fonts.heading,label)
 assert.ok(fonts.ancestry.length&&fonts.ancestry.every(el=>el.display!=='none'&&el.visibility==='visible'&&
  Number.isFinite(el.opacity)&&el.opacity>0&&!el.inert&&!el.ariaHidden),'Hidden or inert route-owned heading: '+JSON.stringify(fonts))
 await title.waitFor({state:'visible'})
 assert.equal(await panel.count(),1)
 assert.equal(await panel.and(page.getByRole('region',{name:label,exact:true})).count(),1)
 assert.equal(await panel.isVisible(),true)
 assert.equal(await header.count(),1)
 assert.equal(await header.isVisible(),true)
 assert.equal(await title.count(),1)
 assert.equal(await title.isVisible(),true)
 assert.equal(await title.textContent(),label)
 assert.equal(new URL(page.url()).pathname,'/settings/'+section)
 const current=await title.evaluate((el,label)=>{
  const rect=el.getBoundingClientRect(),range=document.createRange()
  range.selectNodeContents(el)
  const ink=range.getBoundingClientRect()
  const ancestry=[]
  for(let current=el;current;current=current.parentElement){
   const css=getComputedStyle(current)
   ancestry.push({tag:current.tagName,display:css.display,visibility:css.visibility,opacity:Number(css.opacity),
    inert:current.hasAttribute('inert'),ariaHidden:current.getAttribute('aria-hidden')?.toLowerCase()==='true'})
  }
  return {route:location.pathname,text:el.textContent.trim(),owner:el.closest('.settings-center-col')?.getAttribute('aria-label')??null,
   heading:el.tagName==='H2'&&el.textContent.trim()===label,box:[rect.width,rect.height],ink:[ink.width,ink.height],ancestry}
 },label)
 assert.equal(current.route,'/settings/'+section)
 assert.equal(current.text,label);assert.equal(current.owner,label);assert.equal(current.heading,true)
 assert.ok(current.box.every(value=>value>0)&&current.ink.every(value=>value>0)&&current.ancestry.length&&
  current.ancestry.every(el=>el.display!=='none'&&el.visibility==='visible'&&Number.isFinite(el.opacity)&&el.opacity>0&&!el.inert&&!el.ariaHidden),
  'Current accessible heading retired or hidden after renderer qualification: '+JSON.stringify(current))
 return {...fonts,current}
}

const settingsRegistry = [
 ['Personal', [['appearance','Appearance'],['profiles','User Profile'],['privacy','Privacy & Security'],['shortcuts','Remotes, Gamepads & Shortcuts'],['notifications','Notifications']]],
 ['Media', [['playback','Playback & Video'],['audio','Audio & Sound'],['subtitles','Subtitles & Captions'],['epg','TV Guide & EPG'],['dvr','DVR & Recording'],['library','Library & History'],['storage','Local Media Library'],['metadata','Metadata & Art'],['genres','Genres & Discovery Art']]],
 ['Connected', [['sources','Sources & Providers'],['casting','Casting & Displays']]],
 ['System', [['data','Advanced'],['labs','Labs & Feature Flags'],['about','About Kinora']]],
]
async function verifyOrderedSettingsRoutes(page, origin, touch, qualify) {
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
 await qualify(page,'appearance','Appearance')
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
  // Resolve only the route-owned header, not every descendant of the
  // potentially large category (Genres contains the taxonomy/art library).
  const panel=page.locator('.settings-center-col[role="region"][aria-label='+JSON.stringify(label)+']')
  const header=panel.locator(':scope > .settings-header-banner')
  const heading=header.getByRole('heading',{name:label,exact:true,level:2})
  try{
   // One bounded locator wait, at the unchanged 7000 ms default. Avoid a
   // page-wide nested role query and keep Playwright's own accessibility and
   // visibility semantics (the direct DOM polling predicate timed out despite
   // the route and owner being present).
   await heading.waitFor({state:'visible'})
   assert.equal(await panel.count(),1)
   assert.equal(await panel.isVisible(),true)
   assert.equal(await panel.and(page.getByRole('region',{name:label,exact:true})).count(),1)
   assert.equal(await panel.evaluate(el=>!el.closest('[inert],[aria-hidden="true"]')),true)
   assert.equal(await header.count(),1)
   assert.equal(await heading.count(),1)
   assert.equal(await heading.isVisible(),true)
   assert.equal(await heading.textContent(),label)
   assert.equal(await header.locator('.settings-section-eyebrow').textContent(),group)
  }catch(error){
   const observed=await page.evaluate(()=>{
    const describe=el=>{
     if(!el)return null
     const r=el.getBoundingClientRect(),cs=getComputedStyle(el)
     return {tag:el.tagName,classes:el.className,text:el.matches('h2')?el.textContent.trim():undefined,
      rect:[r.x,r.y,r.width,r.height],display:cs.display,visibility:cs.visibility,
      contentVisibility:cs.contentVisibility,hidden:!!el.closest('[inert],[aria-hidden="true"]')}
    }
    return {route:location.pathname,owners:[...document.querySelectorAll('.settings-center-col')].map(owner=>({
     role:owner.getAttribute('role'),label:owner.getAttribute('aria-label'),owner:describe(owner),
     header:describe(owner.querySelector(':scope > .settings-header-banner')),
     heading:describe(owner.querySelector(':scope > .settings-header-banner h2.settings-header-title')),
     anyHeaderHeading:describe(owner.querySelector(':scope > .settings-header-banner h2')),
     group:owner.querySelector(':scope > .settings-header-banner .settings-section-eyebrow')?.textContent?.trim()??null
    })),focusedLabel:document.activeElement?.getAttribute('aria-label')??null}
   })
   throw new Error('Settings route-owned header failed its visibility or accessibility contract: '+JSON.stringify({section,label,group,observed}),{cause:error})
  }
  if(touch) assert.equal(await select.inputValue(),section)
  else {
   assert.equal(await nav.getByRole('button',{name:label,exact:true}).getAttribute('aria-current'),'page')
   if(forcePush) await page.waitForFunction(label=>document.activeElement?.getAttribute('aria-label')===label,label)
  }
 }
 if(touch && process.env.KINORA_202_GROUP_SELECT_KEYS==='1'){
   await page.goto(origin+'/settings/notifications')
   await select.waitFor()
   await qualify(page,'notifications','Notifications')
   assert.equal(await select.inputValue(),'notifications')
   const buttons=await select.evaluate(el=>({tag:el.tagName,owned:el.matches('select.settings-mobile-section-select'),
     next:el.options[el.selectedIndex+1]?.value,group:el.selectedOptions[0]?.parentElement.label}))
   assert.deepEqual(buttons,{tag:'SELECT',owned:true,next:'playback',group:'Personal'})
   const unchanged=await prefs()
   await search.focus()
   await page.keyboard.press('Tab')
   assert.equal(await select.evaluate(el=>el===document.activeElement),true)
   await page.keyboard.press('ArrowDown')
   await show('playback','Playback & Video','Media')
   assert.equal(await select.inputValue(),'playback')
   assert.equal(await prefs(),unchanged)
   await page.goBack()
   await show('notifications','Notifications','Personal')
   assert.equal(await select.inputValue(),'notifications')
   assert.equal(await prefs(),unchanged)
   console.log(JSON.stringify({scope:'202-trusted-compact-group-select',travel:'notifications → playback → Back',physicalPicker:false}))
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
 await show('audio','Audio & Sound','Media',true)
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
 await show('audio','Audio & Sound','Media')
 assert.equal(await page.locator('#set-refresh-sources').count(),0)
 assert.equal(await page.evaluate(()=>document.activeElement?.id==='set-refresh-sources'),false)
 assert.equal(await prefs(),savedPrefs)
 console.log(JSON.stringify({settingsRegistry:19,groups:4,presentation:touch?'compact select':'keyboard categories',canonicalAlias:true,restoredHighlight:true,preferencesUnchanged:true}))
}

async function verifyMaterialPropertyReset(page, origin, touch, qualify) {
 await page.goto(origin+'/settings/data',{waitUntil:'domcontentloaded'})
 const hit=control=>touch?control.tap():control.click()
 const shell=touch?page.locator('.settings-mobile-nav'):page.getByRole('navigation',{name:'Settings sub navigation',exact:true})
 const search=shell.getByRole('combobox',{name:'Find a setting',exact:true})
 await search.waitFor()
 await qualify(page,'data','Advanced')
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

async function verifySubtitleRegistry(page,origin,touch,variant,qualify) {
 await page.goto(origin+'/settings/subtitles',{waitUntil:'domcontentloaded'})
 const shell=touch?page.locator('.settings-mobile-nav'):page.getByRole('navigation',{name:'Settings sub navigation',exact:true})
 const search=shell.getByRole('combobox',{name:'Find a setting',exact:true})
 await search.waitFor()
 await qualify(page,'subtitles','Subtitles & Captions')
 const read=()=>page.evaluate(()=>Object.fromEntries([
  'kinora.prefs.v2','kinora.prefs.v2.settings-other','kinora.active_profile.v1','kinora.sub_color.v1','kinora.sub_bg_opacity.v1',
  'kinora.subtitle_appearance.v2.default','kinora.subtitle_appearance.v2.settings-other',
 ].map(key=>[key,localStorage.getItem(key)])))
 const before=await read()
 assert.ok(before['kinora.prefs.v2.settings-other'])
 assert.equal(before['kinora.active_profile.v1'],'default')
 assert.equal(before['kinora.subtitle_appearance.v2.default'],null,'The selected disposable profile has no previously owned subtitle settings')
 assert.deepEqual(JSON.parse(before['kinora.subtitle_appearance.v2.settings-other']),{version:2,color:'#44cc88',backgroundOpacity:.2})
 assert.equal(before['kinora.sub_color.v1'],'#ffcc00')
 assert.equal(before['kinora.sub_bg_opacity.v1'],'0.9')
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
 // The global legacy keys have no verified owner; the actual write is
 // scoped to the active profile and must not change either legacy or sibling bytes.
 assert.equal(after['kinora.active_profile.v1'],'default')
 assert.deepEqual(JSON.parse(after['kinora.subtitle_appearance.v2.default']),{version:2,color:'#ffffff',backgroundOpacity:.4})
 assert.equal(after['kinora.subtitle_appearance.v2.settings-other'],before['kinora.subtitle_appearance.v2.settings-other'])
 assert.equal(after['kinora.prefs.v2.settings-other'],before['kinora.prefs.v2.settings-other'])
 assert.equal(after['kinora.sub_color.v1'],before['kinora.sub_color.v1'])
 assert.equal(after['kinora.sub_bg_opacity.v1'],before['kinora.sub_bg_opacity.v1'])
 await page.goto(origin+'/settings?highlight=set-background-box-opacity')
 await page.waitForURL(url=>url.pathname==='/settings/subtitles'&&url.searchParams.get('highlight')==='set-background-box-opacity')
 await page.waitForFunction(()=>document.activeElement?.id==='set-background-box-opacity')
 assert.equal(await page.getByRole('radio',{name:'Soft (40%)',exact:true}).getAttribute('aria-checked'),'true')
 assert.match((await painted()).background,/0\.4\)/)
 assert.deepEqual(await read(),after)
 console.log(JSON.stringify({scope:'202-subtitle-registry',variant,touch,threeExactTargets:true,progressiveReveal:true,
  metadataWithoutWrites:true,ownedAppearance:true,siblingAndLegacyUnchanged:true,preview:await painted(),canonicalAlias:true}))
}

const verifySubtitleSettings=process.env.KINORA_202_SUBTITLE_REGISTRY
if(verifySubtitleSettings)assert.ok(['baseline','candidate'].includes(verifySubtitleSettings))
const verifyScopedReset=process.env.KINORA_SETTINGS_222_RESET==='1'
const host='127.0.0.1'
const s=await preview({root,configFile:false,build:{outDir},preview:{host,port:0,strictPort:true,open:false}})
const origin='http://'+host+':'+s.httpServer.address().port
let browser
try{
 const response=await fetch(origin+'/settings/appearance',{redirect:'error'})
 assert.equal(response.status,200)
 assert.equal(hash(Buffer.from(await response.arrayBuffer())),await expectedBytes('dist/index.html'))
 browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM,headless:true,chromiumSandbox:true})
 const viewports=process.env.KINORA_202_GROUP_SELECT_KEYS==='1'?[[390,844,true]]:[[1440,900,false],[390,844,true]]
 for(const [width,height,touch] of viewports){
  const c=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  try{
   const denied=[],errors=[],bindingErrors=[],served=new Map()
   await c.route('**/*',async r=>{
    const u=new URL(r.request().url()),type=r.request().resourceType()
    if(u.protocol==='data:')return r.continue()
    if(u.origin!==origin){denied.push(u.origin);return r.abort()}
    if(!['document','script','stylesheet','font'].includes(type))return r.continue()
    let response
    try{
     const key=type==='document'?'dist/index.html':assetKey(u.pathname)
     response=await r.fetch({maxRedirects:0,timeout:7000})
     assert.equal(response.status(),200,'Actual compiled resource unavailable: '+key)
     const sha=hash(await response.body())
     assert.equal(sha,await expectedBytes(key),'Served compiled resource does not match bound bytes: '+key)
     if(served.has(key))assert.equal(served.get(key),sha)
     served.set(key,sha)
     await r.fulfill({response})
    }catch(error){
     bindingErrors.push({path:u.pathname,error:String(error)})
     console.error('Compiled resource binding failed: '+JSON.stringify(bindingErrors.at(-1)))
     await r.abort()
    }finally{await response?.dispose()}
   })
   const qualify=async(page,section,label)=>{
    const fonts=await qualifyRenderer(page,section,label)
    assert.deepEqual(bindingErrors,[])
    for(const key of entryResources)assert.ok(served.has(key),'Browser did not receive bound entry resource '+key)
    assert.ok([...served.keys()].some(key=>/^dist\/assets\/hanken-grotesk-latin-wght-normal-[^/]+\.woff2$/.test(key)),'Browser must receive the built Hanken Latin font')
    console.log(JSON.stringify({scope:'202-qualified-settings-renderer',revision,tree,manifestHash,width,height,touch,browser:browser.version(),fonts}))
   }
   await c.addInitScript(({scopedReset,appVersion,subtitleFixture})=>{
    if(localStorage.getItem('kinora.version.v1'))return
    // An existing onboarding/version marker without its exact profile registry is
    // intentionally refused by the production owner recovery path. Seed a real
    // disposable owner, rather than bypassing recovery or simulating an upgrade.
    const owner={id:'default',name:'Settings fixture owner',avatarColor:'#e50d24',avatarIcon:'user',isKids:false,createdAt:1}
    const sibling={...owner,id:'settings-other',name:'Settings fixture sibling',createdAt:2}
    localStorage.setItem('kinora.profiles.v1',JSON.stringify(scopedReset?[owner,sibling]:[owner]))
    localStorage.setItem('kinora.active_profile.v1',owner.id)
    localStorage.setItem('kinora.version.v1',appVersion)
    localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
    localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:[appVersion],features:[],pendingVersions:[],deferredVersions:[]}))
    localStorage.setItem('kinora.last_session.v1','/settings/appearance')
    localStorage.setItem('kinora.prefs.v2',JSON.stringify({viewMode:'desktop',...(scopedReset?{guideZoom:2}:{})}))
    if(scopedReset){
     localStorage.setItem('kinora.prefs.v2.settings-other',JSON.stringify({theme:'light',guideZoom:4}))
    }
    if(subtitleFixture){
     localStorage.setItem('kinora.subtitle_appearance.v2.settings-other',JSON.stringify({version:2,color:'#44cc88',backgroundOpacity:.2}))
     // Deliberately distinct, non-owned legacy settings are retained byte-for-byte;
     // they must not become the selected profile's apparent settings.
     localStorage.setItem('kinora.sub_color.v1','#ffcc00')
     localStorage.setItem('kinora.sub_bg_opacity.v1','0.9')
    }
   },{scopedReset:verifyScopedReset||Boolean(verifySubtitleSettings),appVersion,subtitleFixture:Boolean(verifySubtitleSettings)})
   const p=await c.newPage()
   p.on('pageerror',e=>errors.push(e.message))
   p.setDefaultTimeout(7000)
   if(verifySubtitleSettings)await verifySubtitleRegistry(p,origin,touch,verifySubtitleSettings,qualify)
   else await verifyOrderedSettingsRoutes(p,origin,touch,qualify)
   if(verifyScopedReset) await verifyMaterialPropertyReset(p,origin,touch,qualify)
   assert.deepEqual(denied,[]);assert.deepEqual(errors,[]);assert.deepEqual(bindingErrors,[])
   console.log(JSON.stringify({revision,tree,manifestHash,width,height,touch,index:hash(index),
    served:Object.fromEntries([...served].sort(([a],[b])=>a.localeCompare(b))),verified:true}))
  }finally{await c.close()}
 }
}finally{try{await browser?.close()}finally{await s.close()}}
