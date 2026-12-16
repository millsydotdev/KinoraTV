import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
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
const resumeRetry=process.env.KINORA_168_RESUME_RETRY==='1'
const key='kinora.onboarding.v2'
const pkeys=['kinora.prefs.v2','kinora.library.v2','kinora.onboarding.v2.profile-sentinel']
const stores=['{"soundFeedback":false,"reduceMotion":true,"viewMode":"desktop","contextualGuidance":false}','{"favourites":[],"watchlist":["movie:low-orbit"],"progress":{},"watched":[],"history":[],"collections":[],"reminders":[],"recentSearches":[]}','{"version":2,"status":"completed","ownerMarker":"setup-133-independent"}']
const obs=[]
async function exerciseResumeRetry(width, pathMode) {
 const previous={version:2,status:pathMode==='advanced'?'paused':'deferred',path:pathMode,step:'guide',interests:['tv'],completedSteps:['appearance'],unresolvedRequirements:['guide'],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:null,legacyConfigured:false}
 const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath(),args:bin.args.filter(arg=>arg!=='--single-process'),headless:true})
 const touch=width===390
 try{
  const ctx=await browser.newContext({viewport:{width,height:touch?844:900},hasTouch:touch,serviceWorkers:'block',reducedMotion:'reduce'})
  const fixtureRequests=[]
  await ctx.route('**/*',r=>{
   const url=new URL(r.request().url())
   if(url.origin===origin||url.protocol==='data:')return r.continue()
   if(url.hostname.endsWith('.invalid'))fixtureRequests.push(url.hostname)
   return r.abort()
  })
  await ctx.addInitScript(({origin,key,previous,pkeys,stores,version})=>{
   if(location.origin!==origin)return
   if(!sessionStorage.getItem('setup-168-resume-seeded')){
    sessionStorage.setItem('setup-168-resume-seeded','yes')
    localStorage.setItem('kinora.version.v1',version)
    localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:[version],features:[],pendingVersions:[],deferredVersions:[]}))
    localStorage.setItem(key,JSON.stringify(previous))
    pkeys.forEach((k,i)=>localStorage.setItem(k,stores[i]))
   }
   window.fixture168={deny:false,writes:[]}
   const save=Storage.prototype.setItem
   Storage.prototype.setItem=function(k,v){
    if(this===localStorage&&k===key){
     const next=JSON.parse(v)
     if(next.status==='in_progress'&&next.step===previous.step){
      window.fixture168.writes.push({refused:window.fixture168.deny,step:next.step})
      if(window.fixture168.deny)throw new DOMException('Disposable resume checkpoint refusal','QuotaExceededError')
     }
    }
    return save.call(this,k,v)
   }
  },{origin,key,previous,pkeys,stores,version})
  const p=await ctx.newPage(), errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.setDefaultTimeout(9000)
  const hit=l=>touch?l.tap():l.press('Enter')
  const recorded=()=>p.evaluate(keys=>keys.map(k=>localStorage.getItem(k)),[key,...pkeys])
  const writes=()=>p.evaluate(()=>window.fixture168.writes)
  const guide=p.getByRole('heading',{name:'Electronic Programme Guide (EPG)',exact:true})
  const recovery=p.getByRole('heading',{name:'Setup needs attention',exact:true})
  await p.goto(origin+'/settings/data')
  const resume=p.getByRole('link',{name:'Resume setup',exact:true})
  await resume.waitFor()
  const before=await recorded()
  assert.deepEqual(JSON.parse(before[0]),previous)
  await p.evaluate(()=>{window.fixture168.deny=true})
  await hit(resume)
  await p.waitForURL(origin+'/setup')
  await recovery.waitFor()
  await p.waitForFunction(()=>document.activeElement?.id==='setup-recovery-title')
  await p.getByText(/could not confirm that setup progress was saved/i).waitFor()
  assert.equal(await guide.count(),0)
  assert.deepEqual(await recorded(),before)
  assert.deepEqual(await writes(),[{refused:true,step:'guide'}])
  const retry=p.getByRole('button',{name:'Retry saving progress',exact:true})
  await hit(retry)
  await p.waitForFunction(()=>window.fixture168.writes.length===2)
  assert.deepEqual(await writes(),Array.from({length:2},()=>({refused:true,step:'guide'})))
  assert.deepEqual(await recorded(),before)
  if(evidence){
   await mkdir(evidence,{recursive:true})
   await p.screenshot({path:path.join(evidence,width+'-'+pathMode+'-resume-refused.png'),animations:'disabled'})
  }
  await p.evaluate(()=>{window.fixture168.deny=false})
  await hit(retry)
  await guide.waitFor()
  await p.waitForFunction(()=>document.activeElement?.textContent==='Electronic Programme Guide (EPG)')
  const installed=await recorded()
  const completed=JSON.parse(installed[0])
  assert.equal(completed.status,'in_progress')
  for(const prop of ['path','step','interests','completedSteps','unresolvedRequirements','pendingOperations']){
   assert.deepEqual(completed[prop],previous[prop],prop)
  }
  assert.deepEqual(installed.slice(1),before.slice(1))
  assert.deepEqual(await writes(),[{refused:true,step:'guide'},{refused:true,step:'guide'},{refused:false,step:'guide'}])
  await p.reload()
  await guide.waitFor()
  assert.deepEqual(await recorded(),installed,'The retry survives a new document without continuing from stale state')
  assert.deepEqual(fixtureRequests,[])
  assert.deepEqual(errors,[])
  if(evidence) await p.screenshot({path:path.join(evidence,width+'-'+pathMode+'-resume-retried.png'),animations:'disabled'})
  console.log(JSON.stringify({sha,width,pathMode,previous:previous.status,rejectedWrites:2,acceptedWrites:1,resumedExact:completed.step,retainedRequirements:completed.unresolvedRequirements,isolation:true,remoteRequests:0}))
 }finally{await browser.close()}
}
try {
 assert.deepEqual(Buffer.from(await (await fetch(origin+'/setup')).arrayBuffer()),await readFile(path.join(root,'dist/index.html')))
 if(resumeRetry){
  for(const width of [1440,390])for(const pathMode of ['advanced','easy'])await exerciseResumeRetry(width,pathMode)
 }else{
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
 }
}finally{await server.close()}
