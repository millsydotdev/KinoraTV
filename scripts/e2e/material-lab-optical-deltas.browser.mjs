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
const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'})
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
const props={
  tint:'--material-tint-effective',saturation:'--material-saturation-effective',
  ambient:'--material-ambient-effective',elevation:'--material-elevation-effective',
}
const measure=()=>surface.evaluate((node,props)=>{
  const css=getComputedStyle(node)
  return {surface:node.dataset.materialSurface,background:css.backgroundColor,filter:css.backdropFilter,shadow:css.boxShadow,edge:css.borderColor,
    tokens:Object.fromEntries(Object.entries(props).map(([k,v])=>[k,css.getPropertyValue(v).trim()]))}
},props)
const control=label=>page.locator('label.material-lab-range').filter({has:page.getByText(label,{exact:true})}).locator('input[type=range]')
const full=await measure()
assert.match(full.filter,/blur\([1-9]/)
const results={}
for(const [label,key,rendered] of [['Tint','tint','background'],['Backdrop saturation','saturation','filter'],
  ['Ambient light','ambient','shadow'],['Elevation','elevation','shadow']]){
  const input=control(label)
  assert.equal(await input.count(),1)
  const original=await input.inputValue()
  const initialSample=await measure()
  await input.press('Home')
  assert.equal(await input.inputValue(),await input.getAttribute('min'))
  const low=await measure()
  if(label==='Ambient light'||label==='Elevation') await capture(join(output,'142-'+key+'-low.png'))
  await input.press('End')
  assert.equal(await input.inputValue(),await input.getAttribute('max'))
  const high=await measure()
  assert.equal(low.surface,surfaceRole);assert.equal(high.surface,surfaceRole)
  assert.notEqual(low.tokens[key],high.tokens[key],label+' selected role token')
  assert.notEqual(low[rendered],high[rendered],label+' mounted '+rendered)
  for(const other of Object.keys(props).filter(v=>v!==key)) assert.equal(low.tokens[other],high.tokens[other],label+' changed unrelated selected token '+other)
  if(label==='Ambient light'||label==='Elevation') await capture(join(output,'142-'+key+'-high.png'))
  await page.getByRole('button',{name:'Reset preview',exact:true}).click()
  if(await pause.isVisible()) await pause.click()
  assert.equal(await input.inputValue(),original)
  assert.deepEqual(await measure(),initialSample)
  results[key]={low,high}
}
await tier.selectOption('solid')
await page.getByText(/Effective tier: solid/).waitFor()
assert.equal((await measure()).filter,'none')
await tier.selectOption('full')
assert.equal((await measure()).filter,full.filter)
assert.deepEqual(await saved(),initial)
assert.deepEqual(errors,[])
console.log(JSON.stringify({scope:'mounted CSS and actual browser interactions; no physical or visual taste claim',surfaceRole,full,results,noSavedPrefsChange:true}))
} finally {await context.close()}
} finally {await browser.close()}
