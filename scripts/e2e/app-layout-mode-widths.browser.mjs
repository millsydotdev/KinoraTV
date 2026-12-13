import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const origin=new URL(process.env.KINORA_ORIGIN).origin
assert(['localhost','127.0.0.1'].includes(new URL(origin).hostname))
const req=createRequire(process.env.PW_REQUIRE)
const packed=req('@sparticuz/chromium');const bin=packed.default??packed
const browser=await req('playwright-core').chromium.launch({executablePath:await bin.executablePath(),args:bin.args, headless:true})
try{
const ctx=await browser.newContext({viewport:{width:3200,height:1000},serviceWorkers:'block'})
await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
const page=await ctx.newPage();page.setDefaultTimeout(12000)
await page.addInitScript(()=>{
 if(localStorage.getItem('kinora.onboarding.v2'))return
 localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:['tv'],completedSteps:['channels'],pendingOperations:[],unresolvedRequirements:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
 localStorage.setItem('kinora.prefs.v2',JSON.stringify({accent:'violet',density:'compact',guideZoom:2,sidebarCollapsed:true}))
})
const settings=async()=>{
 await page.goto(origin+'/settings/appearance',{waitUntil:'domcontentloaded'})
 await page.getByRole('heading',{name:'Live Spatial Studio Stage'}).waitFor()
 const fine=page.locator('.appearance-customize > summary')
 if(!await fine.evaluate(n=>n.parentElement.open))await fine.click()
}
const group=page.getByRole('radiogroup',{name:'Layout mode',exact:true})
const radio=name=>group.getByRole('radio',{name})
const root=()=>page.evaluate(()=>({layout:document.documentElement.dataset.layout,mode:document.documentElement.dataset.mode,prefs:JSON.parse(localStorage.getItem('kinora.prefs.v2'))}))
const library=()=>page.goto(origin+'/library?tab=collections',{waitUntil:'domcontentloaded'})
const measure=()=>page.locator('.page.library').evaluate(node=>{
 const r=node.getBoundingClientRect(), parent=node.parentElement.getBoundingClientRect(), css=getComputedStyle(node)
 return {pageWidth:r.width,cap:parseFloat(css.maxWidth),left:r.left-parent.left,right:parent.right-r.right,scroll:document.documentElement.scrollWidth,viewport:innerWidth}
})
const result=[]
for(const [mode,name,width] of [['standard',/^Standard/,1920],['compact',/^Compact/,1280],['wide',/^Wide/,2560]]){
 await settings(); await group.waitFor()
 await radio(name).click()
 await page.waitForFunction(mode=>document.documentElement.dataset.layout===mode,mode)
 assert.equal(await radio(name).getAttribute('aria-checked'),'true')
 const s=await root()
 assert.equal(s.mode,'desktop');assert.equal(s.prefs.accent,'violet');assert.equal(s.prefs.density,'compact');assert.equal(s.prefs.guideZoom,2)
 await library(); const m=await measure()
 assert.ok(Math.abs(m.pageWidth-width)<1,JSON.stringify(m))
 assert.ok(Math.abs(m.left-m.right)<2)
 assert.equal(m.cap,width);assert.ok(m.scroll<=m.viewport)
 result.push({mode,storage:(await root()).prefs.layoutMode,...m})
}
await page.reload({waitUntil:'domcontentloaded'}); assert.equal((await measure()).cap,2560)
await page.setViewportSize({width:390,height:844})
const phone=await measure();assert.ok(phone.scroll<=phone.viewport)
const newCollection=page.getByRole('button',{name:'New collection',exact:true})
await newCollection.click()
const dialog=page.getByRole('dialog',{name:'New collection',exact:true})
await dialog.waitFor();await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'})
assert.equal(await newCollection.evaluate(b=>document.activeElement===b),true)
await page.setViewportSize({width:1920,height:1080});await settings();await group.waitFor()
await radio(/^TV Mode/).click()
await page.waitForFunction(()=>document.documentElement.dataset.mode==='tv')
const s=await root();assert.equal(s.layout,'tv');assert.equal(s.prefs.layoutMode,'tv')
await radio(/^TV Mode/).focus();await page.keyboard.press('ArrowLeft')
assert.equal(await radio(/^Wide/).evaluate(b=>b===document.activeElement),true)
const focus=await radio(/^Wide/).evaluate(b=>({visible:b.matches(':focus-visible'),width:b.getBoundingClientRect().width,h:b.getBoundingClientRect().height}))
assert.equal(focus.visible,true);assert.ok(focus.width>0&&focus.h>=44)
assert.equal((await root()).prefs.accent,'violet');assert.equal((await root()).prefs.density,'compact')
console.log(JSON.stringify({desktopMeasured:result,wideSurvivesReload:true,mobile:phone,phoneDialogReturnsFocus:true,tvSetBeforeMappedArrow:true,focus,unrelatedPrefsStable:true},null,2))
await ctx.close()
}finally{await browser.close()}
