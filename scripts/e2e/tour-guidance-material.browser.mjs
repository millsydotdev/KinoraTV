#!/usr/bin/env node
// Real tour guidance material in a loopback preview; no native or hardware claims.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
const version = JSON.parse(readFileSync(new URL('../../package.json',import.meta.url),'utf8')).version
const browserModules = path.resolve(process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const { chromium } = await import(pathToFileURL(path.join(browserModules,'playwright-core/index.mjs')))
const binary = process.env.KINORA_CHROMIUM ? null : (await import(pathToFileURL(path.join(browserModules,'@sparticuz/chromium/build/index.js')))).default
const base = new URL(process.env.KINORA_E2E_ORIGIN ?? 'http://127.0.0.1:4191').origin
assert.equal(new URL(base).hostname,'127.0.0.1')
const browser = await chromium.launch({headless:true,args:binary?.args,executablePath:process.env.KINORA_CHROMIUM ?? await binary.executablePath()})
try {
 for(const [width,height,forcedColors] of [[1440,900,'none'],[390,844,'none'],[390,844,'active']]) {
  const touch=width===390
  const c=await browser.newContext({viewport:{width,height},hasTouch:touch,forcedColors,reducedMotion:'reduce',serviceWorkers:'block'})
  try{
   const p=await c.newPage()
   await p.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort())
   await p.addInitScript(version=>{
      if(localStorage.getItem('kinora.version.v1'))return
      localStorage.setItem('kinora.version.v1',version)
      localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
      localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:[version],features:[],pendingVersions:[],deferredVersions:[]}))
   },version)
   const click=l=>touch?l.tap():l.click()
   await p.goto(base+'/help')
   await click(p.getByRole('button',{name:'Guided tour: Appearance and accessibility',exact:true}))
   await p.waitForURL('**/settings/appearance')
   const panel=p.locator('.guided-tour-callout.material-surface[data-material-surface="tourGuidance"]')
   await panel.getByRole('heading',{name:'Choose a coordinated look',exact:true}).waitFor()
   await p.getByRole('heading',{name:'Choose your Kinora look',exact:true}).waitFor(); await panel.locator('.guided-tour-cue').waitFor()
   const snapshot=()=>panel.evaluate(el=>{
    const style=getComputedStyle(el)
    const root=getComputedStyle(document.documentElement)
    const props=['opacity','elevation','edge','shadow','depth','highlight','blur']
    return {tier:document.documentElement.dataset.materialTier,style:document.documentElement.dataset.materialStyle,
      role:props.map(prop=>[style.getPropertyValue('--material-'+prop+'-effective').trim(),root.getPropertyValue('--material-tourGuidance-'+prop+'-effective').trim()]),
      filter:style.backdropFilter, focusable:[...el.querySelectorAll('button:not(:disabled)')].every(x=>x.getBoundingClientRect().height>=44),
      fitted:el.getBoundingClientRect().top>=0 && el.getBoundingClientRect().bottom<=innerHeight+1}
   })
   const evidence=process.env.KINORA_E2E_EVIDENCE_DIR
   if(evidence) { mkdirSync(evidence,{recursive:true}); await p.screenshot({path:path.join(evidence,'tour-'+width+'-'+forcedColors+'-before.png')}) }
   const before=await snapshot()
   assert.ok(before.role.every(([used,declared])=>used && used===declared),'actual callout resolves its shared guidance role')
   assert.ok(before.focusable && before.fitted)
   if(forcedColors==='active'){
    assert.ok(await p.evaluate(()=>matchMedia('(forced-colors: active)').matches))
    assert.equal(Number.parseFloat(before.role.at(-1)[0]),0)
   }else {
    await click(p.locator('.appearance-product-preset.is-classic'))
    await p.waitForFunction(()=>document.documentElement.dataset.materialStyle==='solid')
    await panel.getByRole('heading',{name:'Choose a coordinated look',exact:true}).waitFor()
   await p.getByRole('heading',{name:'Choose your Kinora look',exact:true}).waitFor(); await panel.locator('.guided-tour-cue').waitFor()
    if(evidence) await p.screenshot({path:path.join(evidence,'tour-'+width+'-classic.png')})
    const classic=await snapshot()
    assert.equal(Number.parseFloat(classic.role.at(-1)[0]),0)
    assert.ok(classic.role.every(([used,declared])=>used && used===declared))
    await click(p.locator('.appearance-draft-bar').getByRole('button',{name:'Discard preview',exact:true}))
    await p.waitForFunction(expected=>document.documentElement.dataset.materialStyle===expected,before.style)
    assert.deepEqual((await snapshot()).role,before.role)
   }
   await click(panel.getByRole('button',{name:'Pause tour',exact:true}))
   await panel.waitFor({state:'hidden'})
   console.log('PASS shared active guidance material, preference preview/restore or forced colors',width,forcedColors)
  }finally{await c.close()}
 }
}finally{await browser.close()}
