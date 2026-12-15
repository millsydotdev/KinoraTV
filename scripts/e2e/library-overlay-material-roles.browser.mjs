import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdir,writeFile} from 'node:fs/promises'
import {resolve,join} from 'node:path'
const origin=new URL(process.env.KINORA_ORIGIN).origin
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname))
assert(process.env.KINORA_CAPTURE_DIR)
const out=resolve(process.env.KINORA_CAPTURE_DIR)
await mkdir(out,{recursive:true})
const req=createRequire(process.env.PW_REQUIRE)
const {chromium}=req('playwright-core')
const packed=req('@sparticuz/chromium');const bin=packed.default??packed
const read=l=>l.evaluate(el=>{
  const s=getComputedStyle(el),r=el.getBoundingClientRect()
  return {role:el.getAttribute('data-material-surface'),w:r.width,h:r.height,x:r.left,y:r.top,
    background:s.backgroundColor,border:s.borderTopColor,filter:s.backdropFilter,shadow:s.boxShadow,
    modal:el.matches(':modal'),scrim:el.matches('dialog')?getComputedStyle(el,'::backdrop').backgroundColor:null}
})
const osCascade=process.env.KINORA_153_OS_CASCADE
assert.ok(!osCascade||['forced','transparency','both'].includes(osCascade))
for(const reduced of (osCascade?[false]:[false,true])){
  const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath(),args:bin.args,headless:true})
  try {
  const ctx=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce',forcedColors:osCascade==='forced'||osCascade==='both'?'active':'none',serviceWorkers:'block'})
  try{
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
  const p=await ctx.newPage();const cdp=await ctx.newCDPSession(p);const take=async file=>{const shot=await cdp.send('Page.captureScreenshot',{format:'png',fromSurface:true});await writeFile(file,Buffer.from(shot.data,'base64'))};p.setDefaultTimeout(7000);const errors=[];p.on('pageerror',e=>errors.push(e.message))
  if(osCascade==='transparency'||osCascade==='both')await cdp.send('Emulation.setEmulatedMedia',{features:[
    {name:'prefers-reduced-transparency',value:'reduce'},
    {name:'forced-colors',value:osCascade==='both'?'active':'none'},
  ]})
  await p.addInitScript(reduced=>{
    const set=(k,v)=>{if(localStorage.getItem(k)===null)localStorage.setItem(k,JSON.stringify(v))}
    set('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:1,completedAt:1,legacyConfigured:false})
    set('kinora.prefs.v2',{reduceTransparency:reduced,sidebarCollapsed:true})
  },reduced)
  await p.goto(origin+'/library?tab=collections')
  const media=await p.evaluate(()=>({
    forced:matchMedia('(forced-colors: active)').matches,
    reduced:matchMedia('(prefers-reduced-transparency: reduce)').matches,
  }))
  if(osCascade)assert.deepEqual(media,{forced:osCascade!=='transparency',reduced:osCascade!=='forced'})
  const palette=media.forced ? await p.evaluate(()=>{
    const probe=document.createElement('span')
    probe.style.cssText='position:fixed;visibility:hidden;forced-color-adjust:none;background:Canvas;border:1px solid CanvasText'
    document.body.append(probe)
    const css=getComputedStyle(probe), result={background:css.backgroundColor,border:css.borderTopColor}
    probe.remove()
    return result
  }):null
  const newBtn=p.getByRole('button',{name:'New collection',exact:true})
  await newBtn.waitFor()
  const initial=await p.evaluate(()=>Object.fromEntries(['kinora.library.v2','kinora.demoLibrary.v1','kinora.prefs.v2','kinora.active_profile.v1'].map(k=>[k,localStorage.getItem(k)])))
  const collapse=p.getByRole('button',{name:/^Collapse sidebar/})
  if(await collapse.isVisible()) await collapse.click()
  const trigger=p.getByRole('button',{name:'Discover',exact:true})
  await trigger.click()
  const menu=p.getByRole('navigation',{name:'Discover navigation',exact:true})
  await menu.waitFor()
  const overlay=await read(menu)
  assert.equal(overlay.role,'menu')
  assert.equal(overlay.modal,false)
  assert.equal(await p.locator(':modal').count(),0)
  assert.equal(await menu.getByRole('link').first().isVisible(),true)
  const canvas=await read(newBtn)
  assert.ok(canvas.w>0&&canvas.h>0)
  await take(join(out,osCascade?`153-menu-${osCascade}.png`:`146-menu-${reduced}.png`))
  await p.keyboard.press('Escape');await menu.waitFor({state:'hidden'})
  await newBtn.click()
  const modal=p.getByRole('dialog',{name:'New collection',exact:true})
  await modal.waitFor()
  const dlg=await read(modal)
  assert.equal(dlg.role,'dialog')
  assert.equal(dlg.modal,true)
  if(palette)for(const surface of [overlay,dlg]){
    assert.equal(surface.background,palette.background,'Forced colours use the current system Canvas')
    assert.equal(surface.border,palette.border,'Forced colours retain the current system CanvasText edge')
    assert.equal(surface.shadow,'none','Forced colours must not depend on shadows to reveal the surface edge')
  }
  if(reduced||osCascade){
    assert.equal(overlay.filter,'none')
    assert.equal(dlg.filter,'none')
  }else{
    assert.match(overlay.filter,/blur\(12px\)/)
    assert.match(dlg.filter,/blur\(8px\)/)
  }
  assert.ok(dlg.w>0&&dlg.h>0)
  const underlay=p.getByRole('button',{name:'New collection',exact:true,includeHidden:true})
  const laidOut=await read(underlay)
  assert.ok(laidOut.w>0&&laidOut.h>0,'Underlying application remains laid out')
  for(const key of ['Tab','Tab','Tab','Tab','Shift+Tab']){
    await p.keyboard.press(key)
    assert.equal(await modal.evaluate(d=>d.contains(document.activeElement)||document.activeElement===document.body),true)
  }
  await take(join(out,osCascade?`153-modal-${osCascade}.png`:`146-modal-${reduced}.png`))
  await p.keyboard.press('Escape');await modal.waitFor({state:'hidden'})
  assert.equal(await newBtn.evaluate(e=>e===document.activeElement),true)
  assert.deepEqual(await p.evaluate(()=>Object.fromEntries(['kinora.library.v2','kinora.demoLibrary.v1','kinora.prefs.v2','kinora.active_profile.v1'].map(k=>[k,localStorage.getItem(k)]))),initial)
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({reduced,osCascade,media,palette,overlay,dialog:dlg,underlayBefore:canvas,underlayAfter:laidOut,noDataWrites:true}))
  } finally{await ctx.close()}
  } finally{await browser.close()}
}
