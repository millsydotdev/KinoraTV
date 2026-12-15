import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'
const root=fileURLToPath(new URL('../../',import.meta.url))
const sha=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim()
assert.equal(sha,process.env.KINORA_E2E_EXPECTED_SHA)
const req=createRequire(path.resolve(root,process.env.KINORA_BROWSER_PACKAGE??'../browser-tools/package.json'))
const {chromium}=req('playwright-core'), loaded=req('@sparticuz/chromium'), bin=loaded.default??loaded
const version=JSON.parse(await readFile(path.join(root,'package.json'))).version
const server=await preview({root,configFile:false,preview:{host:'127.0.0.1',port:0,strictPort:true}})
const origin='http://127.0.0.1:'+server.httpServer.address().port
const evidence=process.env.KINORA_E2E_EVIDENCE_DIR
const key='kinora.onboarding.v2'
const pkeys=['kinora.prefs.v2','kinora.library.v2','kinora.onboarding.v2.profile-sentinel']
const stores=['{"soundFeedback":false,"reduceMotion":true,"viewMode":"desktop","contextualGuidance":false}','{"favourites":[],"watchlist":["movie:low-orbit"],"progress":{},"watched":[],"history":[],"collections":[],"reminders":[],"recentSearches":[]}','{"version":2,"status":"completed","ownerMarker":"setup-133-independent"}']
const obs=[]
try {
 assert.deepEqual(Buffer.from(await (await fetch(origin+'/setup')).arrayBuffer()),await readFile(path.join(root,'dist/index.html')))
 for (const width of [1440,390]) for(const kind of ['corrupt','unsupported']) for(const action of ['continue','reset']){
  const raw=kind==='corrupt'?'{bad':'{"version":999,"ownerMarker":"setup-133-do-not-change"}'
  const browser=await chromium.launch({executablePath:await bin.executablePath(),args:bin.args,headless:true})
  try {
   const c=await browser.newContext({viewport:{width,height:width===390?844:900},hasTouch:width===390,serviceWorkers:'block',reducedMotion:'reduce'})
   await c.route('**/*',r=>r.request().url().startsWith(origin+'/')||r.request().url().startsWith('data:')?r.continue():r.abort())
   await c.addInitScript(({origin,key,raw,pkeys,stores,version})=>{
    if(location.origin!==origin||localStorage.getItem('setup-133-disposable-seeded'))return
    localStorage.setItem('setup-133-disposable-seeded','yes')
    localStorage.setItem('kinora.version.v1',version)
    localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:[version],features:[],pendingVersions:[],deferredVersions:[]}))
    localStorage.setItem(key,raw)
    pkeys.forEach((k,i)=>localStorage.setItem(k,stores[i]))
   },{origin,key,raw,pkeys,stores,version})
   const page=await c.newPage()
   page.setDefaultTimeout(6500)
   const hit=(l)=>width===390?l.tap():l.press('Enter')
   const values=()=>page.evaluate(keys=>keys.map(k=>localStorage.getItem(k)),[key,...pkeys])
   const recovery=page.getByRole('alert').filter({has:page.getByRole('heading',{name:'Setup needs attention',exact:true})})
   const assertRecovery=async()=>{
    await recovery.getByText(kind==='corrupt'?/could not read the saved setup progress/:/a version it cannot read/).waitFor()
    assert.equal(await recovery.getByRole('button',{name:'Retry saving progress'}).count(),0)
    assert.deepEqual(await values(),[raw,...stores])
   }
   await page.goto(origin+'/setup'); await assertRecovery()
   if(evidence)await page.screenshot({path:path.join(evidence,width+'-'+kind+'-'+action+'-recovery.png')})
   if(action==='continue'){
    await hit(recovery.getByRole('button',{name:'Continue this session',exact:true}))
    await page.waitForURL(origin+'/')
    assert.deepEqual(await values(),[raw,...stores])
    await page.goto(origin+'/setup')
    await assertRecovery()
   }else{
    await hit(recovery.getByRole('button',{name:'Reset setup progress',exact:true}))
    await page.getByRole('heading',{name:'Welcome to Kinora',exact:true}).waitFor()
    const next=await values()
    assert.notEqual(next[0],raw);assert.deepEqual(next.slice(1),stores)
    if(next[0]!==null)assert.equal(JSON.parse(next[0]).version,2)
    await page.reload()
    await page.getByRole('heading',{name:'Welcome to Kinora',exact:true}).waitFor()
    assert.deepEqual(await values(),next)
   }
   obs.push({width,kind,action,siblingPreserved:true})
   console.log(JSON.stringify(obs.at(-1)))
  }finally{await browser.close()}
 }
 assert.equal(obs.length,8)
}finally{await server.close()}
