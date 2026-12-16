import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFile,writeFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
const require=createRequire(process.env.PW_REQUIRE)
const packed=require('@sparticuz/chromium');const bin=packed.default??packed
const browser=await require('playwright-core').chromium.launch({executablePath:await bin.executablePath(),args:process.env.KINORA_193_PERFORMANCE_TIER==='1'?bin.args.filter(arg=>arg!=='--single-process'):bin.args,headless:true})
try{
const origin=new URL(process.env.KINORA_ORIGIN).origin
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname))
const mountedTiers=process.env.KINORA_193_PERFORMANCE_TIER==='1'
const width=mountedTiers?Number(process.env.KINORA_193_WIDTH??1440):1440
assert.ok([1440,390].includes(width))
const sha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
if(mountedTiers){
 assert.equal(sha,process.env.KINORA_E2E_EXPECTED_SHA)
 const served=await fetch(origin+'/settings/appearance')
 assert.ok(served.ok)
 assert.deepEqual(Buffer.from(await served.arrayBuffer()),await readFile('dist/index.html'))
}
const context=await browser.newContext({viewport:{width,height:width===390?844:900},hasTouch:width===390,serviceWorkers:'block',reducedMotion:'reduce'})
await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
const page=await context.newPage()
const constrained=process.env.KINORA_APPEARANCE_CONSTRAINT==='1'
page.setDefaultTimeout(12000)
const cdp=await context.newCDPSession(page)
await page.addInitScript((constrained)=>{
 if(localStorage.getItem('kinora.onboarding.v2'))return
 localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:['tv'],completedSteps:['channels'],pendingOperations:[],unresolvedRequirements:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
 localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Local QA',avatarColor:'#e50d24',avatarIcon:'user',isKids:false,createdAt:1},{id:'guest-profile',name:'Guest QA',avatarColor:'#0b7d74',avatarIcon:'user',isKids:false,createdAt:2}]))
 localStorage.setItem('kinora.active_profile.v1','default')
 localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:true,showMediaRatings:false,guideZoom:2,...(constrained?{layoutMode:'wide'}:{})}))
 localStorage.setItem('kinora.prefs.v2.guest-profile',JSON.stringify({theme:'light',guideZoom:4,...(constrained?{layoutMode:'compact'}:{})}))
},constrained)
const heading=page.getByRole('heading',{name:'Live Spatial Studio Stage'})
const fine=page.locator('.appearance-customize > summary')
const materialDisclosure=page.locator('.appearance-material-disclosure > summary')
const preset=page.locator('#material-preset')
const detailsOpen=summary=>summary.evaluate(x=>x.parentElement.open)
const expand=async()=>{if(!(await detailsOpen(fine)))await fine.click();if(!(await detailsOpen(materialDisclosure)))await materialDisclosure.click()}
const stage=()=>page.evaluate(()=>({theme:document.documentElement.dataset.theme,style:document.documentElement.dataset.materialStyle,opacity:getComputedStyle(document.documentElement).getPropertyValue('--material-opacity-effective-global').trim()}))
const snap=()=>page.evaluate(()=>Object.fromEntries(['kinora.prefs.v2','kinora.prefs.v2.guest-profile','kinora.appearance.looks.v1','kinora.appearance.looks.v1.guest-profile','kinora.active_profile.v1'].map(k=>[k,localStorage.getItem(k)])))
const bar=page.locator('.appearance-draft-bar')
const use=name=>bar.getByRole('button',{name,exact:true}).click()
const waitSaved=async()=>{await page.getByText('Preview has unapplied changes',{exact:true}).waitFor({state:'hidden'})}
const checked=async()=>page.getByRole('radio',{name:'Accent violet'}).getAttribute('aria-checked')
const reload=async()=>{await page.reload({waitUntil:'domcontentloaded'});await heading.waitFor();await expand()}
const shot=async name=>{await page.getByRole('heading',{name:'Live Spatial Studio Stage'}).evaluate(e=>e.scrollIntoView({block:'start',behavior:'instant'}));const q=await cdp.send('Page.captureScreenshot',{format:'png',fromSurface:true});await writeFile(process.env.KINORA_OUT+'/'+name,Buffer.from(q.data,'base64'))}
await page.goto(origin+'/settings/appearance',{waitUntil:'domcontentloaded'})
await heading.waitFor()
await expand()
if(mountedTiers){
const tier=page.getByRole('combobox',{name:'Performance tier',exact:true})
const advanced=page.locator('.settings-material-global .settings-material-advanced > summary')
const reveal=async()=>{if(!await detailsOpen(advanced))await advanced.click();await tier.waitFor()}
const actual=async(expected)=>{
 await page.waitForFunction(t=>document.documentElement.dataset.materialTier===t,expected)
 const pop=page.getByRole('button',{name:'Popout live preview',exact:true})
 await pop.click()
 const modal=page.getByRole('dialog',{name:'Live Interface Preview',exact:true})
 await modal.waitFor()
 const paint=await modal.evaluate(el=>{
   const css=getComputedStyle(el), root=getComputedStyle(document.documentElement)
   return {modal:el.matches(':modal'),role:el.dataset.materialSurface,blur:parseFloat(css.getPropertyValue('--material-blur-effective')),filter:css.backdropFilter,globalOpacity:parseFloat(root.getPropertyValue('--material-opacity-effective-global')),scrim:getComputedStyle(el,'::backdrop').backgroundColor}
 })
 await modal.getByRole('button',{name:'Close',exact:true}).click()
 await modal.waitFor({state:'hidden'})
 assert.equal(paint.modal,true)
 assert.equal(paint.role,'dialog')
 return paint
}
await reveal()
const baseline=await snap()
await tier.selectOption('balanced')
const balanced=await actual('balanced')
assert.ok(balanced.blur>0,'Fixture must reach a real optical baseline')
assert.deepEqual(await snap(),baseline)
await tier.selectOption('lightweight')
const lightweight=await actual('lightweight')
assert.equal(lightweight.blur,0)
assert.equal(lightweight.filter,'none')
assert.deepEqual(await snap(),baseline)
await use('Apply changes');await waitSaved()
await reload();await reveal()
assert.equal(await tier.inputValue(),'lightweight')
assert.deepEqual(await actual('lightweight'),lightweight)
const committed=await snap()
await tier.selectOption('solid')
const solid=await actual('solid')
assert.equal(solid.blur,0)
assert.equal(solid.filter,'none')
assert.equal(solid.globalOpacity,100)
assert.notEqual(solid.scrim,"transparent")
assert.deepEqual(await snap(),committed)
await use('Discard preview');await waitSaved()
assert.equal(await tier.inputValue(),'lightweight')
assert.deepEqual(await snap(),committed)
await tier.selectOption('solid')
await use('Apply changes');await waitSaved()
await reload();await reveal()
assert.equal(await tier.inputValue(),'solid')
assert.deepEqual(await actual('solid'),solid)
const saved=await snap()
for(const key of Object.keys(committed).filter(k=>k!=='kinora.prefs.v2'))assert.equal(saved[key],committed[key])
assert.equal(JSON.parse(saved['kinora.prefs.v2']).material.values.tier,'solid')
console.log(JSON.stringify({sha,width,scope:'193-real-tier-switch',balanced,lightweight,solid,siblingUnchanged:true}))
await context.close()
}else{
const defaults={...await stage(),preset:await preset.inputValue()}
assert.equal(defaults.style,'optical')
await page.locator('.appearance-product-preset.is-classic').click()
await page.getByText('Preview has unapplied changes',{exact:true}).waitFor()
assert.equal((await stage()).style,'solid')
await use('Discard preview')
await waitSaved()
assert.equal((await stage()).style,'optical')
await expand()
await page.getByRole('radio',{name:/Light Daylight/i}).click()
await page.getByRole('radio',{name:'Accent violet'}).click()
await page.getByLabel('Name this look').fill('QA Violet Studio')
await page.getByRole('button',{name:'Save look',exact:true}).click()
await page.getByText('QA Violet Studio',{exact:true}).waitFor()
await use('Apply changes');await waitSaved()
if(constrained){
await page.waitForFunction(()=>document.documentElement.dataset.theme==='light')
await page.evaluate(()=>{
 const own=JSON.parse(localStorage.getItem('kinora.appearance.looks.v1'))
 const sibling={...own,looks:own.looks.map(l=>({...l,id:'sibling-161',name:'Guest only 161'}))}
 localStorage.setItem('kinora.appearance.looks.v1.guest-profile',JSON.stringify(sibling))
})
const saved=await snap()
const tokens=()=>page.evaluate(()=>({
 theme:document.documentElement.dataset.theme,
 style:document.documentElement.dataset.materialStyle,
 tier:document.documentElement.dataset.materialTier,
 fallback:document.documentElement.dataset.materialAccessibilityFallback,
 blur:getComputedStyle(document.documentElement).getPropertyValue('--material-blur-effective-global').trim(),
 opacity:getComputedStyle(document.documentElement).getPropertyValue('--material-opacity-effective-global').trim(),
 forced:matchMedia('(forced-colors: active)').matches,
}))
const normal=await tokens()
await page.locator('.appearance-product-preset.is-classic').click()
await page.getByText('Preview has unapplied changes',{exact:true}).waitFor()
const draft=await tokens()
assert.equal(draft.style,'solid')
assert.notEqual(normal.style,draft.style)
assert.deepEqual(await snap(),saved)
await page.emulateMedia({forcedColors:'active'})
await page.waitForFunction(()=>matchMedia('(forced-colors: active)').matches&&document.documentElement.dataset.materialAccessibilityFallback==='active'&&document.documentElement.dataset.materialStyle==='solid')
const during=await tokens()
console.log(JSON.stringify({normal,draft,during}))
assert.equal(during.style,'solid','The selected Classic draft must stay in control while the OS changes')
assert.equal(during.blur,'0px')
assert.deepEqual(await snap(),saved)
await shot('appearance-161-forced-draft.png')
await use('Discard preview')
await waitSaved()
const discarded=await tokens()
assert.equal(discarded.forced,true)
assert.equal(discarded.style,normal.style)
assert.equal(discarded.blur,'0px')
assert.deepEqual(await snap(),saved)
await page.emulateMedia({forcedColors:'none'})
await page.waitForFunction(()=>!matchMedia('(forced-colors: active)').matches&&document.documentElement.dataset.materialAccessibilityFallback==='inactive')
assert.deepEqual(await tokens(),normal)
assert.deepEqual(await snap(),saved)
console.log(JSON.stringify({draftStayedSelected:true,discardRespectedConstraint:true,restoredNormalOutput:true,profileLooksAndLayoutUnchanged:true}))
await context.close()
}else{
await reload()
const light=await stage()
assert.equal(light.theme,'light')
assert.equal(await checked(),'true')
const palette=await snap()
assert.ok(palette['kinora.appearance.looks.v1']?.includes('QA Violet Studio'))
await preset.selectOption('smoked')
await page.getByText('Preview has unapplied changes',{exact:true}).waitFor()
const preview=await stage()
assert.equal(preview.theme,light.theme)
assert.equal(await checked(),'true')
assert.notEqual(preview.opacity,light.opacity)
assert.deepEqual(await snap(),palette)
await use('Apply changes');await waitSaved()
await reload()
assert.equal(await preset.inputValue(),'smoked')
assert.deepEqual(await stage(),preview)
const committed=await snap()
await use('Reset to defaults')
await page.getByText('Preview has unapplied changes',{exact:true}).waitFor()
assert.deepEqual(await stage(),{theme:defaults.theme,style:defaults.style,opacity:defaults.opacity})
assert.deepEqual(await snap(),committed)
await use('Discard preview');await waitSaved()
assert.deepEqual(await stage(),preview)
await use('Reset to defaults');await use('Apply changes');await waitSaved()
await reload()
assert.equal(await preset.inputValue(),defaults.preset)
assert.deepEqual(await stage(),{theme:defaults.theme,style:defaults.style,opacity:defaults.opacity})
const after=await snap()
for(const k of Object.keys(committed).filter(k=>k!=='kinora.prefs.v2'))assert.equal(after[k],committed[k])
const read=x=>JSON.parse(x['kinora.prefs.v2'])
for(const k of ['demoMode','showMediaRatings','guideZoom']) assert.equal(read(after)[k],read(committed)[k])
await shot('appearance-160-1440.png')
console.log(JSON.stringify({defaults,light,preview,swatchKept:true,verifiedDiscardAndPersistedReset:true,unrelatedAndSiblingPrefsUnchanged:true,savedLookUnchanged:true},null,2))
await context.close()
}
}
}finally{await browser.close()}
