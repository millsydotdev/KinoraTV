#!/usr/bin/env node
import assert from 'node:assert/strict'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
const base=new URL(process.env.KINORA_E2E_ORIGIN).origin
assert.equal(new URL(base).hostname,'127.0.0.1')
const sha=s=>createHash('sha256').update(s).digest('hex')
const head=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA)
assert.equal(sha(readFileSync('src/components/Sidebar.tsx')),process.env.KINORA_225_EXPECTED_SIDEBAR)
const dist=process.env.KINORA_APP_DIST??'dist'
const index=sha(readFileSync(path.join(dist,'index.html')))
const response=await fetch(base+'/live?view=channels',{redirect:'error'})
assert.equal(response.status,200)
assert.equal(sha(Buffer.from(await response.arrayBuffer())),index,'current preview compiled index')
const root=path.resolve(process.env.KINORA_BROWSER_TOOLS)
const {chromium}=await import(pathToFileURL(path.join(root,'playwright-core/index.mjs')))
const pack=process.env.KINORA_CHROMIUM?null:(await import(pathToFileURL(path.join(root,'@sparticuz/chromium/build/esm/index.js')))).default
const prior='/settings/appearance', owner='/live?view=channels'
const screens=[[390,844,true],[740,390,true],[1440,900,false]]
const traces=[]
for(const [width,height,mobile] of screens){
 const browser=await chromium.launch({headless:true,args:pack?.args,executablePath:process.env.KINORA_CHROMIUM??await pack.executablePath()})
 try{
 const ctx=await browser.newContext({viewport:{width,height},hasTouch:mobile,reducedMotion:'reduce',serviceWorkers:'block'})
 try{
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort())
  const page=await ctx.newPage(); page.setDefaultTimeout(7500)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.addInitScript(()=>{
   if(localStorage.getItem('e2e.225.history'))return
   localStorage.setItem('e2e.225.history','1')
   localStorage.setItem('kinora.version.v1','0.6.2')
   localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
   localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
   localStorage.setItem('kinora.prefs.v2',JSON.stringify({viewMode:'desktop',demoMode:false,sidebarCollapsed:false}))
   localStorage.setItem('kinora.sidebar.sections.v2',JSON.stringify({live:true,'movies-series':true}))
  })
  const read=()=>page.evaluate(()=>({
   href:location.pathname+location.search,
   marker:history.state?.kinoraMobileDrawer===true,
   idx:history.state?.idx,
   historyLength:history.length,
   open:document.querySelector('aside.sidebar')?.classList.contains('is-open'),
   focused:document.activeElement?.id||document.activeElement?.getAttribute('aria-label')||document.activeElement?.tagName,
  }))
  const ready=()=>page.waitForURL(u=>u.pathname==='/live'&&u.searchParams.get('view')==='channels'&&u.searchParams.get('guideDay')==='0')
 const load=async()=>{await page.goto(base+prior);await page.locator('#main').waitFor();await page.goto(base+owner);await ready()}
  const drawer=page.getByRole('dialog',{name:'Navigation menu',exact:true})
  const opener=page.getByRole('button',{name:'Open menu',exact:true})
  const nav=()=>mobile?drawer:page.locator('aside.sidebar')
  async function open(method){
   if(!mobile) return
   if(method==='keyboard')await opener.press('Enter')
   else await opener.tap()
   await drawer.waitFor()
   await page.waitForFunction(()=>history.state?.kinoraMobileDrawer===true)
  }
  await load()
  const start=await read()
  await open()
  const guide=nav().getByRole('link',{name:'TV Guide',exact:true})
  await (mobile?guide.tap():guide.click())
  await page.waitForURL(u=>u.pathname==='/live'&&u.searchParams.get('view')!=='channels'&&u.searchParams.get('guideDay')==='0')
  if(mobile) await drawer.waitFor({state:'hidden'})
  const selected=await read()
  await page.goBack({waitUntil:'commit'})
  const back1=await read()
  await page.goBack({waitUntil:'commit'})
  const back2=await read()
  const trace={width,height,start,selected,back1,back2}
  traces.push(trace);console.log(JSON.stringify(trace))
  assert.equal(selected.historyLength,start.historyLength+1,'Open + select consumes exactly one navigation entry')
  assert.equal(back1.href,start.href);assert.equal(back1.marker,false,'Back must not land on the retired drawer marker')
  assert.equal(back1.open,false)
  assert.equal(back2.href,prior,'Second Back must not stop at a duplicate route')
  if(mobile){
   assert.equal(selected.focused,'main','A different query route owns focus, not the old opener')
   await page.goForward({waitUntil:'commit'});await ready()
   const beforeDismiss=await read()
   await open('keyboard')
   const active=drawer.getByRole('link',{name:'Channels',exact:true})
   await active.press('Enter')
   await drawer.waitFor({state:'hidden'})
   await page.waitForFunction(()=>history.state?.kinoraMobileDrawer!==true)
   const dismissed=await read()
   assert.equal(dismissed.href,beforeDismiss.href)
   assert.equal(dismissed.idx,beforeDismiss.idx)
   assert.ok(await opener.evaluate(e=>document.activeElement===e))
   await open()
   await page.goBack({waitUntil:'commit'})
   await drawer.waitFor({state:'hidden'})
   assert.equal((await read()).href,beforeDismiss.href,'While open, native browser Back remains a dismiss action')
   await page.goBack({waitUntil:'commit'})
   await page.waitForURL(base+prior)
  }
  assert.deepEqual(errors,[])
 }finally{await ctx.close()}
 }finally{await browser.close()}
}
console.log(JSON.stringify({head,index,cases:traces.length,environment:'built Chromium preview, no remote traffic'}))
