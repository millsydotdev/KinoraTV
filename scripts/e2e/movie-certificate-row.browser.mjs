import assert from 'node:assert/strict'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {readFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import path from 'node:path'
import {preview} from 'vite'

const mode=process.env.KINORA_157_CERTIFICATE
assert.ok(mode==='baseline'||mode==='candidate')
const root=fileURLToPath(new URL('../../',import.meta.url))
const tools=path.resolve(root,process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const sha=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim()
assert.equal(sha,process.env.KINORA_E2E_EXPECTED_SHA)
const index=await readFile(path.join(root,'dist/index.html'))
const {chromium}=await import(pathToFileURL(path.join(tools,'playwright-core/index.mjs')))
const bin=process.env.KINORA_CHROMIUM?null:(await import(pathToFileURL(path.join(tools,'@sparticuz/chromium/build/esm/index.js')))).default
const server=await preview({root,configFile:false,preview:{host:'127.0.0.1',port:0,strictPort:true,open:false}})
const address=server.httpServer.address()
assert.ok(address && typeof address!=='string')
const base='http://127.0.0.1:'+address.port
let browser
try{
 const served=await fetch(base); assert.ok(served.ok); assert.deepEqual(Buffer.from(await served.arrayBuffer()),index)
 browser=await chromium.launch({headless:true,args:bin?.args.filter(arg=>arg!=='--single-process'),executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath()})
 for(const [width,height,touch] of [[1440,900,false],[390,844,true]]){
 const c=await browser.newContext({viewport:{width,height},hasTouch:touch,serviceWorkers:'block'})
 try{
 await c.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort())
 const page=await c.newPage(); page.setDefaultTimeout(8500)
 await page.addInitScript(()=>{
   if(localStorage.getItem('qa157-cert-seed'))return
   localStorage.setItem('qa157-cert-seed','1')
   localStorage.setItem('kinora.version.v1','0.6.2')
   localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:true}))
   localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
   localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
 })
 for(const [id,name,displayable] of [['silent-tide','Silent Tide',false],['the-archive','The Archive',true]]){
   await page.goto(base+'/movies/'+id,{waitUntil:'domcontentloaded'})
   await page.getByRole('heading',{name,exact:true}).waitFor()
   const pane=page.getByRole('tabpanel',{name:'Overview',exact:true})
   await pane.getByRole('heading',{name:'Technical Specifications',exact:true}).waitFor()
   const rows=pane.locator('.detail-facts > div')
   const row=rows.filter({has:page.getByText('Certificate',{exact:true})})
   for(const fact of ['Genres','Running time','Audio','Subtitles']){
     const value=rows.filter({has:page.getByText(fact,{exact:true})}).locator('dd')
     assert.ok((await value.innerText()).trim(),fact)
   }
   if(displayable){
     const badge=row.getByRole('img',{name:'Source rating: PG',exact:true})
     await badge.waitFor()
     assert.equal(await badge.innerText(),'PG')
   } else if(mode==='baseline'){
     await row.waitFor()
     assert.equal((await row.locator('dd').innerText()).trim(),'')
   } else {
     assert.equal(await row.count(),0)
   }
 }
 console.log(JSON.stringify({sha,mode,width,controls:['Silent Tide','The Archive']}))
 } finally {await c.close()}
 }
}finally{try {await browser?.close()} finally {await server.close()}}
