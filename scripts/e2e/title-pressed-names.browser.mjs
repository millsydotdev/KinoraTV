import assert from 'node:assert/strict'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {access,readFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import path from 'node:path'
import {preview} from 'vite'

const mode=process.env.KINORA_151_TITLE_PRESSED
assert.ok(mode==='baseline'||mode==='candidate','Set KINORA_151_TITLE_PRESSED=baseline or candidate')
const root=fileURLToPath(new URL('../../',import.meta.url))
const tools=path.resolve(root,process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
await access(path.join(root,'dist/index.html'))
const {chromium}=await import(pathToFileURL(path.join(tools,'playwright-core/index.mjs')))
const bin=process.env.KINORA_CHROMIUM?null:(await import(pathToFileURL(path.join(tools,'@sparticuz/chromium/build/esm/index.js')))).default
const server=await preview({root,configFile:false,preview:{host:'127.0.0.1',port:0,strictPort:true,open:false}})
const address=server.httpServer.address()
assert.ok(address && typeof address!=='string')
const base='http://127.0.0.1:'+address.port
const revision=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim()
assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
const served=await fetch(base+'/movies/sintel');assert.ok(served.ok)
const bytes=await readFile(path.join(root,'dist/index.html'));assert.deepEqual(Buffer.from(await served.arrayBuffer()),bytes)
const indexSha=createHash('sha256').update(bytes).digest('hex')
let browser
try{
 browser=await chromium.launch({headless:true,args:bin?.args,executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath()})
 for(const [width,height,touch] of [[1440,900,false],[390,844,true]]){
 const c=await browser.newContext({viewport:{width,height},hasTouch:touch,serviceWorkers:'block'})
 try{
 await c.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort())
 const page=await c.newPage(); page.setDefaultTimeout(8500)
 await page.addInitScript(()=>{
   if(localStorage.getItem('qa151-title-pressed-seed'))return
   localStorage.setItem('qa151-title-pressed-seed','1')
   localStorage.setItem('kinora.version.v1','0.6.2')
   localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:true}))
   localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
   localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
 })
 await page.goto(base+'/movies/sintel',{waitUntil:'domcontentloaded'})
 const title=page.getByRole('heading',{name:'Sintel',exact:true})
 await title.waitFor()
 const actions=page.locator('.title-actions')
 const cases=[
   ['Watchlist','.title-actions-primary > button[aria-pressed]','Watchlist','In watchlist'],
   ['Favourites','.fav-toggle','Add to favourites','Remove from favourites'],
 ]
 for(const [name,selector,oldOff,oldOn] of cases){
   const control=actions.locator(selector)
   const verify=async pressed=>{
     const expected=mode==='baseline'?(pressed?oldOn:oldOff):name
     const matching=actions.getByRole('button',{name:expected,exact:true,pressed}).and(control)
     await matching.waitFor({state:'visible'})
     if(mode==='baseline' && expected!==name){
       assert.equal(await actions.getByRole('button',{name,exact:true,pressed}).and(control).count(),0)
     }
   }
   const activate=async()=>{
     if(touch) await control.tap()
     else {await control.focus(); await page.keyboard.press('Space')}
   }
   await verify(false)
   await activate()
   await verify(true)
   if(!touch) assert.equal(await control.evaluate(e=>e===document.activeElement),true)
   await page.reload({waitUntil:'domcontentloaded'})
   await title.waitFor()
   await verify(true)
   await activate()
   await verify(false)
   await page.reload({waitUntil:'domcontentloaded'})
   await title.waitFor()
   await verify(false)
 }
 console.log(JSON.stringify({revision,indexSha,width,touch,mode,verified:cases.map(row=>row[0])}))
 } finally {await c.unrouteAll({behavior:'wait'});await c.close()}
 }
}finally{try {await browser?.close()} finally {await server.close()}}
