import assert from 'node:assert/strict'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {readFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import path from 'node:path'
import {preview} from 'vite'

const root=fileURLToPath(new URL('../../',import.meta.url))
const tools=path.resolve(root,process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const compiled = await readFile(path.join(root,'dist/index.html'))
const revision = execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
const hash = bytes=>createHash('sha256').update(bytes).digest('hex')
const {chromium}=await import(pathToFileURL(path.join(tools,'playwright-core/index.mjs')))
const bin=process.env.KINORA_CHROMIUM?null:(await import(pathToFileURL(path.join(tools,'@sparticuz/chromium/build/index.js')))).default
const server=await preview({root,configFile:false,preview:{host:'127.0.0.1',port:0,strictPort:true,open:false}})
const address=server.httpServer.address()
assert.ok(address && typeof address!=='string')
const base='http://127.0.0.1:'+address.port
let browser
try{
 const served=await fetch(base+'/movies/harbour-lights'); assert.ok(served.ok); assert.equal(hash(Buffer.from(await served.arrayBuffer())), hash(compiled))
 browser=await chromium.launch({headless:true,args:bin?.args,executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath()})
 for(const [width,height,touch] of [[1440,900,false],[390,844,true]]){
 const c=await browser.newContext({viewport:{width,height},hasTouch:touch,serviceWorkers:'block'})
 try{
 await c.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort())
 const page=await c.newPage(); page.setDefaultTimeout(8500)
 await page.addInitScript(()=>{
   if(localStorage.getItem('qa157-seed'))return
   localStorage.setItem('qa157-seed','1')
   localStorage.setItem('kinora.version.v1','0.6.2')
   localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:true}))
   localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
   localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
 })
 await page.goto(base+'/movies/harbour-lights',{waitUntil:'domcontentloaded'})
 const hero=page.locator('article.detail-editorial-movie header.detail-hero');
 await hero.getByRole('heading',{name:'Harbour Lights',level:1,exact:true}).waitFor();
 const red=process.env.KINORA_157_BASELINE==='1';
 const old='Source metadata: Multiple audio language tracks available';
 const current='Source metadata: Multiple audio tracks available';
 const badge=hero.getByRole('img',{name:red?old:current,exact:true});
 await badge.waitFor();
 assert.equal((await badge.textContent()).trim(),'Multi-Audio');
 assert.equal(await badge.getAttribute('title'),red?old:current);
 assert.equal(await hero.getByRole('img',{name:red?current:old,exact:true}).count(),0);
 console.log(JSON.stringify({scope:'157-audio-track-badge-name',revision,compiled:hash(compiled),width,touch,baseline:red,sameLanguageSourceMetadata:true}));
 } finally {await c.close()}
 }
}finally{try {await browser?.close()} finally {await server.close()}}
