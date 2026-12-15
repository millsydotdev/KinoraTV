import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { preview } from 'vite'
const root=fileURLToPath(new URL('../../',import.meta.url))
const req=createRequire(path.resolve(root,process.env.KINORA_BROWSER_PACKAGE??'../browser-tools/package.json'))
const {chromium}=req('playwright-core'), loaded=req('@sparticuz/chromium'), bin=loaded.default??loaded
const version=JSON.parse(await readFile(path.join(root,'package.json'))).version
const server=await preview({root,configFile:false,preview:{host:'127.0.0.1',port:0,strictPort:true}})
const origin='http://127.0.0.1:'+server.httpServer.address().port
const key='kinora.custom_artwork.v1', id='series:ninth-ward'
try {
 for (const width of [1440,390,375]){
  const browser=await chromium.launch({executablePath:await bin.executablePath(),args:bin.args,headless:true})
  try{
   const ctx=await browser.newContext({viewport:{width,height:width<500?844:900},hasTouch:width<500,serviceWorkers:'block'})
   await ctx.route('**/*',r=>r.request().url().startsWith(origin+'/')||r.request().url().startsWith('data:')?r.continue():r.abort())
   await ctx.addInitScript(({origin,version})=>{
    if(location.origin!==origin||localStorage.getItem('kinora-e2e-art-series'))return
    localStorage.setItem('kinora-e2e-art-series','1')
    localStorage.setItem('kinora.version.v1',version)
    const set=(k,v)=>localStorage.setItem(k,JSON.stringify(v))
    set('kinora.prefs.v2',{demoMode:true,soundFeedback:false,contextualGuidance:false,viewMode:'desktop'})
    set('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
    set('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
   },{origin,version})
   const p=await ctx.newPage()
   p.setDefaultTimeout(6500)
   const act=(l)=>width<500?l.tap():l.press('Enter')
   const route=(path)=>p.goto(origin+path)
   const art=p.locator('.detail-hero-poster-wrap').getByRole('img',{name:'The Ninth Ward poster',exact:true})
   const source=()=>art.evaluate(async img=>{await img.decode();return {src:img.currentSrc,w:img.naturalWidth,h:img.naturalHeight}})
   const records=()=>p.evaluate(k=>JSON.parse(localStorage.getItem(k)??'{}'),key)
   await route('/series/ninth-ward')
   const baseline=await source()
   assert(baseline.w>0&&baseline.h>0)
   await route('/library?tab=artwork')
   const upload=p.getByRole('button',{name:/^Upload & Assign Artwork/})
   await upload.waitFor()
   const overflow=await p.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)
   await act(upload)
   const d=p.getByRole('dialog')
   const waiter=p.waitForEvent('filechooser')
   await act(d.getByRole('button',{name:'Select image file or drag and drop'}))
   const chooser=await waiter
   const custom=await p.evaluate(()=>{const c=document.createElement('canvas');c.width=240;c.height=360;let g=c.getContext('2d');g.fillStyle='#b63f76';g.fillRect(0,0,240,360);g.fillStyle='#ffc265';g.fillRect(18,18,70,180);return c.toDataURL('image/png')})
   await chooser.setFiles({name:'series-authored-232.png',mimeType:'image/png',buffer:Buffer.from(custom.split(',')[1],'base64')})
   await d.getByText('series-authored-232.png',{exact:true}).waitFor()
   await act(d.getByRole('button',{name:/^Series Poster/}))
   await d.getByRole('searchbox',{name:'Find a TV series by title or ID'}).fill('The Ninth Ward')
   const select=d.getByRole('combobox',{name:'Choose a TV series'})
   await select.selectOption(id)
   await act(d.getByRole('button',{name:'Save & Assign Artwork',exact:true}))
   await d.waitFor({state:'hidden'})
   const saved=await records()
   assert.deepEqual(Object.keys(saved),[id]); assert.equal(saved[id].dataUrl,custom);assert.equal(saved[id].artworkType,'series-poster')
   await route('/series/ninth-ward')
   const changed=await source()
   assert.deepEqual(changed,{src:custom,w:240,h:360})
   await p.reload()
   assert.deepEqual(await source(),changed)
   await route('/library?tab=artwork')
   const card=p.locator('.artwork-card').filter({has:p.getByRole('heading',{name:'The Ninth Ward',exact:true})})
   await act(card.getByRole('button',{name:'Restore Auto',exact:true}))
   await card.waitFor({state:'detached'})
   assert.deepEqual(await records(),{})
   await route('/series/ninth-ward')
   assert.deepEqual(await source(),baseline)
   console.log(JSON.stringify({width,input:width<500?'touch':'keyboard',id,initial:[baseline.w,baseline.h],reloaded:[changed.w,changed.h],restored:true,overflow}))
  }finally{await browser.close()}
 }
}finally{await server.close()}
