#!/usr/bin/env node
// S01: one persistent shell, purposeful page widths, contextual layer and exact Library viewport restore.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'

const base=new URL(process.env.KINORA_E2E_ORIGIN).origin
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/)
const sha=data=>createHash('sha256').update(data).digest('hex')
const revision=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
const productDelta=sha(execFileSync('git',['diff','--binary','HEAD','--','src','src-tauri/src','package.json','index.html']))
assert.equal(productDelta,process.env.KINORA_225_PRODUCT_DELTA??sha(''))
const compiled=sha(readFileSync(path.join(process.env.KINORA_APP_DIST??'dist','index.html')))
const preview=await fetch(base+'/',{redirect:'error'})
assert.ok(preview.ok)
assert.equal(sha(Buffer.from(await preview.arrayBuffer())),compiled)
const require=createRequire(process.env.PW_REQUIRE)
const {chromium}=require('playwright-core')
const packed=process.env.KINORA_CHROMIUM?null:require('@sparticuz/chromium')
const engine=packed?.default??packed
const presets={390:[844,'desktop'],1024:[768,'desktop'],1440:[900,'desktop'],1920:[1080,'tv'],3840:[2160,'tv']}
const width=Number(process.env.KINORA_225_WIDTH)
assert.ok(presets[width],'Use one listed viewport per browser process.')
const [height,mode]=presets[width], touch=width===390
const out=process.env.KINORA_E2E_EVIDENCE_DIR
if(out)mkdirSync(out,{recursive:true})
const version=JSON.parse(readFileSync('package.json','utf8')).version
const number=61
const collectionId='owned-shell-225-'+number
const collectionName='Shell test collection '+number
const browser=await chromium.launch({headless:true,args:engine?.args.filter(arg=>!['--single-process','--hide-scrollbars'].includes(arg)),executablePath:process.env.KINORA_CHROMIUM??await engine.executablePath()})
try{
 const context=await browser.newContext({viewport:{width,height},hasTouch:touch,serviceWorkers:'block',reducedMotion:'reduce'})
 try{
 await context.route('**/*',route=>{
  const url=route.request().url()
  return url.startsWith('data:')||url.startsWith('blob:'+base+'/')||new URL(url).origin===base?route.continue():route.abort()
 })
 await context.addInitScript(({version,mode})=>{
  if(location.hostname!=='127.0.0.1')return
  const seed=(key,value)=>{if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(value))}
  localStorage.setItem('kinora.version.v1',version)
  seed('kinora.prefs.v2',{viewMode:mode,layoutMode:mode==='tv'?'tv':'standard',sidebarCollapsed:false,demoMode:false,
   contextualGuidance:false,soundFeedback:false,theme:'oled',themeMode:'oled',accent:'red',reduceTransparency:true})
  seed('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
  seed('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:['library'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
  seed('kinora.library.v2',{favourites:[],watchlist:[],progress:{},watched:[],history:[],reminders:[],recentSearches:[],
   collections:Array.from({length:96},(_,index)=>({id:'owned-shell-225-'+(index+1),name:'Shell test collection '+(index+1),items:[],createdAt:index+1})),
  })
 },{version,mode})
 const page=await context.newPage()
 page.setDefaultTimeout(10000)
 const faults=[]
 page.on('pageerror',error=>faults.push(error.message))
 const btn=(name,scope=page)=>scope.getByRole('button',{name,exact:typeof name==='string'})
 const hit=loc=>touch?loc.tap():loc.press('Enter')
 const atlas=[]
 const shot=async name=>{if(!out)return;const bytes=await page.screenshot({path:path.join(out,`shell-${width}-${name}.png`),animations:'disabled'}); atlas.push({name,sha:sha(bytes)})}
 const sidebar=page.locator('aside.sidebar')
 const canvas=(selector)=>page.locator(selector).evaluate(node=>{
  const main=node.closest('main#main'),shell=main.parentElement,side=shell.querySelector('aside.sidebar')
  const rect=el=>{const r=el.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}}
  const bounds=rect(main),pageBounds=rect(node),head=main.querySelector(':scope > header.page-header')
  const doc=document.documentElement
  const shellCss=getComputedStyle(shell),mainCss=getComputedStyle(main)
  const tracks=shellCss.gridTemplateColumns.split(/\s+/).map(parseFloat)
  return {shell:rect(shell),main:bounds,page:pageBounds,head:head?rect(head):null,side:side?rect(side):null,
   columns:tracks.length,shellTrackStart:rect(shell).left+parseFloat(shellCss.paddingLeft)+(tracks.length===2?tracks[0]:0),
   shellTrackEnd:rect(shell).right-parseFloat(shellCss.paddingRight),
   mainInner:main.clientWidth-parseFloat(mainCss.paddingLeft)-parseFloat(mainCss.paddingRight),
   shellChildren:[...shell.children].filter(el=>el.matches('main, aside')).map(el=>el.tagName),
   routeHeaders:main.querySelectorAll(':scope > header.page-header').length, visibleDialogs:document.querySelectorAll('dialog[open], [aria-modal="true"]').length,
   outerWidth:doc.clientWidth,docScrollWidth:doc.scrollWidth,mainScrollWidth:main.scrollWidth,scrollY,
   maxWidth:getComputedStyle(node).maxWidth,theme:doc.dataset.theme,
   sidebarColour:getComputedStyle(doc).getPropertyValue('--sidebar-bg').trim().toLowerCase(),
   accent:getComputedStyle(doc).getPropertyValue('--accent').trim().toLowerCase(),
  }
 })
 const keepCanvas=(left,right)=>{
  assert.ok(Math.abs(left.main.left-right.main.left)<2,JSON.stringify({left,right}))
  assert.ok(Math.abs(left.main.width-right.main.width)<2,JSON.stringify({left,right}))
  assert.ok(Math.abs(left.page.left-right.page.left)<2,JSON.stringify({left,right}))
  assert.ok(Math.abs(left.page.width-right.page.width)<2,JSON.stringify({left,right}))
 }
 const audit=(geometry,full)=>{
  assert.deepEqual(geometry.shellChildren,['ASIDE','MAIN'])
  assert.equal(geometry.routeHeaders,1)
  assert.equal(geometry.columns,touch?1:2)
  assert.equal(geometry.visibleDialogs,0)
  assert.ok(Math.abs(geometry.main.right-geometry.shellTrackEnd)<2)
  assert.ok(Math.abs(geometry.main.left-geometry.shellTrackStart)<2)
  assert.ok(geometry.docScrollWidth<=geometry.outerWidth+1)
  assert.ok(geometry.mainScrollWidth<=geometry.main.width+1)
  const target=geometry.maxWidth.endsWith('px')?Math.min(parseFloat(geometry.maxWidth),geometry.mainInner):geometry.mainInner
  assert.ok(Math.abs(geometry.page.width-target)<2,JSON.stringify(geometry))
  assert.ok(Math.abs((geometry.page.left-geometry.main.left)-(geometry.main.right-geometry.page.right))<2)
  if(full)assert.ok(Math.abs(geometry.mainInner-geometry.page.width)<2)
 }
 const cases={}
 await page.goto(base+'/library?tab=collections')
 const list='.page.library'
 const card=page.locator(`[data-collection-card="${collectionId}"]`)
 await card.waitFor()
 const natural=await canvas(list)
 audit(natural,false)
 assert.equal(natural.theme,'oled')
 assert.equal(natural.sidebarColour,'#000000')
 assert.equal(natural.accent,'#e50d24')
 await shot('library-expanded')
 if(touch){
  const opener=btn('Open menu')
  await hit(opener)
  const nav=sidebar.getByRole('navigation',{name:'Primary navigation'})
  await nav.waitFor()
  keepCanvas(natural,await canvas(list))
  await shot('drawer-expanded')
  await page.keyboard.press('Escape')
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Open menu')
  keepCanvas(natural,await canvas(list))
 }else if(width>=761&&width<=1100){
  await page.waitForFunction(()=>document.documentElement.dataset.sidebar==='collapsed')
  await page.keyboard.press('Control+b')
  await page.waitForFunction(()=>document.documentElement.dataset.sidebar==='expanded')
  await sidebar.evaluate(el=>{if(!el.classList.contains('is-compact-overlay'))throw Error('Expected a pinned overlay, not a second reserved workspace.')})
  const overlay=await canvas(list)
  assert.ok(overlay.side.width>natural.side.width+60,JSON.stringify({natural,overlay}))
  keepCanvas(natural,overlay)
  await shot('library-compact-pinned')
  await page.keyboard.press('Control+b')
  await page.waitForFunction(()=>document.documentElement.dataset.sidebar==='collapsed')
  keepCanvas(natural,await canvas(list))
 }else{
  await page.keyboard.press('Control+b')
  await page.waitForFunction(()=>document.documentElement.dataset.sidebar==='collapsed')
  const compact=await canvas(list)
  audit(compact,false)
  assert.ok(compact.main.width>natural.main.width+30)
  await shot('library-compact')
  await page.keyboard.press('Control+b')
  await page.waitForFunction(()=>document.documentElement.dataset.sidebar==='expanded')
  keepCanvas(natural,await canvas(list))
 }
 // Remove browser auto-scrolling as a possible oracle: arrange the real clickable opener at a visible
 // but non-centred position, then restore that exact window offset after using the visible Back action.
 const inspectCard=(locator,arrange=false)=>locator.evaluate(async(el,arrange)=>{
  if(arrange)window.scrollTo({top:window.scrollY+el.getBoundingClientRect().top-innerHeight*.65,behavior:'instant'})
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
  const r=el.getBoundingClientRect()
  let flowTop=0,owner=el
  for(;owner;owner=owner.offsetParent)flowTop+=owner.offsetTop
  const hitX=r.left+r.width/2,hitY=(Math.max(0,r.top)+Math.min(innerHeight,r.bottom))/2
  return {scroll:scrollY,top:r.top,bottom:r.bottom,flowTop,transform:getComputedStyle(el).transform,
   focused:el===document.activeElement,hit:r.bottom>0&&r.top<innerHeight&&el.contains(document.elementFromPoint(hitX,hitY))}
 },arrange)
 const departed=await inspectCard(card,true)
 assert.ok(departed.scroll>100&&departed.top>height*.4&&departed.top<height*.85&&departed.hit,JSON.stringify(departed))
 await hit(card)
 const heading=page.getByRole('heading',{name:collectionName,exact:true})
 await heading.waitFor()
 await page.waitForFunction(name=>document.activeElement?.textContent===name,collectionName)
 assert.ok((await canvas(list)).scrollY<3,'A contextual detail starts at its heading.')
 await shot('collection-detail')
 await hit(btn('Rename'))
 const dialog=page.getByRole('dialog',{name:'Rename collection',exact:true})
 await dialog.waitFor()
 assert.equal(await dialog.evaluate(el=>el.matches(':modal')),true)
 const previous=await canvas(list)
 const field=dialog.getByRole('textbox',{name:'Name'})
 await field.fill('Not saved')
 await page.keyboard.press('Tab')
 assert.ok(await dialog.evaluate(el=>el.contains(document.activeElement)))
 await hit(btn('Cancel',dialog))
 await dialog.waitFor({state:'hidden'})
 await page.waitForFunction(()=>document.activeElement?.textContent==='Rename')
 const afterDialog=await canvas(list)
 assert.equal(afterDialog.scrollY,previous.scrollY)
 assert.equal(await heading.count(),1)
 await hit(btn('All collections'))
 await card.waitFor()
 await page.waitForFunction(id=>document.activeElement?.getAttribute('data-collection-card')===id,collectionId)
 const returned=await canvas(list)
 assert.ok(Math.abs(returned.scrollY-departed.scroll)<3,`Collection card returned at ${returned.scrollY}; wanted ${departed.scroll}`)
 const returnedCard=await inspectCard(card)
 // Compare the untransformed layout anchor: a real hover, focus or TV control transform can style
 // the same anchored card independently. Require the focused card to stay reachable on screen.
 assert.ok(Math.abs(returnedCard.flowTop-departed.flowTop)<3&&returnedCard.focused&&returnedCard.hit,JSON.stringify({departed,returnedCard}))
 assert.equal(await page.locator('dialog[open]').count(),0)
 keepCanvas(natural,returned)
 await shot('collection-returned')
 cases.library={natural,returned,before:departed,returnedCard}
 for(const [route,selector,name,full] of [['/live','.page.live','live',true],['/search','.page.search','search',false],['/settings','.page.settings-page','settings',false]]){
  await page.goto(base+route);await page.locator(selector).waitFor()
  cases[name]=await canvas(selector)
  audit(cases[name],full)
  await shot(name)
 }
 if(width===3840)assert.ok(cases.live.page.width>cases.library.natural.page.width+500,'The guide uses real extra width; the library does not stretch unnecessarily.')
 assert.deepEqual(faults,[])
 const receipt={revision,productDelta,compiled,width,height,mode,touch,cases,atlas,classicScrollbar:innerWidthDifference(cases.library.natural),
  realContextualDialog:true,ownerAndViewportRestored:true,nativeWebview:false,physicalRemote:false}
 if(out)writeFileSync(path.join(out,`shell-${width}.json`),JSON.stringify(receipt,null,2)+'\n')
 console.log(JSON.stringify(receipt))
 }finally{await context.close()}
}finally{await browser.close()}

function innerWidthDifference(geometry){ return width-geometry.outerWidth }
