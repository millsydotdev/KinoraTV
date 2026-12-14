import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdir,writeFile} from 'node:fs/promises'
import {resolve,join} from 'node:path'
const origin=new URL(process.env.KINORA_DEV_ORIGIN).origin
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname))
assert(process.env.KINORA_CAPTURE_DIR)
const output=resolve(process.env.KINORA_CAPTURE_DIR); await mkdir(output,{recursive:true})
const req=createRequire(process.env.PW_REQUIRE)
const {chromium}=req('playwright-core')
const ch=req('@sparticuz/chromium');const bin=ch.default??ch
const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath(),args:bin.args,headless:true})
try {
const phone=process.env.KINORA_LAB_PHONE==='1'
const context=await browser.newContext({viewport:phone?{width:390,height:844}:{width:1440,height:900},hasTouch:phone,isMobile:phone,reducedMotion:'reduce',serviceWorkers:'block'})
try {
await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
const page=await context.newPage();page.setDefaultTimeout(6000)
const errors=[];page.on('pageerror',e=>errors.push(e.message))
await page.addInitScript(()=>{
  localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:1,completedAt:1,legacyConfigured:false}))
})
await page.goto(origin+'/dev/material-lab')
await page.getByRole('heading',{name:'Material Lab',exact:true}).waitFor()
const saved=()=>page.evaluate(()=>Object.fromEntries(['kinora.prefs.v2','kinora.active_profile.v1'].map(k=>[k,localStorage.getItem(k)])))
const initial=await saved()
const tier=page.getByLabel('Rendering tier')
const pause=page.getByRole('button',{name:'Pause environment motion',exact:true})
if(await pause.isVisible()) await pause.click()
await tier.selectOption('full')
const surface=page.locator('.material-lab-component-surface')
const cdp=await context.newCDPSession(page)
const capture=async filename=>{
  const visible=await surface.evaluate(node=>{
    node.scrollIntoView({behavior:'instant',block:'center'})
    const r=node.getBoundingClientRect()
    return {width:r.width,height:r.height,overlap:Math.min(r.bottom,innerHeight)-Math.max(r.top,0)}
  })
  assert.ok(visible.width>0 && visible.overlap>0)
  const shot=await cdp.send('Page.captureScreenshot',{format:'png',fromSurface:true})
  await writeFile(filename,Buffer.from(shot.data,'base64'))
}
const surfaceRole=await surface.getAttribute('data-material-surface')
assert.equal(surfaceRole,'popover')
const measure=()=>surface.evaluate(node=>{
 const css=getComputedStyle(node)
 return {opacity:css.getPropertyValue('--material-opacity-effective').trim(),blur:css.getPropertyValue('--material-blur-effective').trim(),filter:css.backdropFilter}
})
const label=page.locator('.material-lab-capability')
const full=await measure()
assert.match(full.filter,/blur\([1-9]/)
await capture(join(output,'211-full.png'))
await page.emulateMedia({forcedColors:'active'})
await page.getByText(/Effective tier: solid/).first().waitFor()
assert.equal(await tier.inputValue(),'full')
assert.equal(await page.evaluate(()=>matchMedia('(forced-colors: active)').matches),true)
const fallback=await measure()
assert.deepEqual(fallback,{opacity:'100%',blur:'0px',filter:'none'})
assert.match(await label.innerText(),/Requested tier: full.*Effective tier: solid.*CSS surface without backdrop sampling/i)
const toggle=page.getByRole('checkbox',{name:'Show resolver constraints',exact:true})
const starting=await toggle.isChecked()
if(phone) await page.getByText('Show resolver constraints',{exact:true}).tap(); else {await toggle.focus();await page.keyboard.press('Space')}
assert.equal(await toggle.isChecked(),!starting)
if(!phone) assert.equal(await toggle.evaluate(e=>document.activeElement===e),true)
if(phone) await page.getByText('Show resolver constraints',{exact:true}).tap(); else await toggle.press('Space')
assert.equal(await toggle.isChecked(),starting)
await capture(join(output,'211-forced-colors.png'))
assert.deepEqual(await saved(),initial)
await page.emulateMedia({forcedColors:'none'})
await page.getByText(/Effective tier: full/).first().waitFor()
assert.deepEqual(await measure(),full)
assert.deepEqual(await saved(),initial)
assert.deepEqual(errors,[])
console.log(JSON.stringify({scope:'dev Lab only; actual CSS and keyboard; no installed/native or physical performance claim',surfaceRole,full,fallback,width:phone?390:1440,realTouch:phone,noSavedPrefsChange:true}))
} finally {await context.close()}
} finally {await browser.close()}
