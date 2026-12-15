#!/usr/bin/env node
// Original #239: configured names/count and active management route are not readiness.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const root = path.resolve(process.env.REPO || '')
const origin = new URL(process.env.KINORA_ORIGIN ?? 'http://invalid.invalid')
const dir = process.env.KINORA_E2E_EVIDENCE_DIR
const expected = process.env.KINORA_E2E_EXPECTED_SHA
const pw = process.env.PW_REQUIRE
assert.ok(origin.hostname === '127.0.0.1' && origin.protocol === 'http:' && origin.pathname === '/' && dir && expected && pw)
const git = (args) => execFileSync('git', args, { cwd: root })
const sha = (body) => createHash('sha256').update(body).digest('hex')
const head = git(['rev-parse','HEAD']).toString().trim()
assert.equal(head, expected)
const delta = sha(git(['diff','--binary','HEAD','--','src','src-tauri/src','index.html','package.json','vite.config.*']))
if (process.env.KINORA_REVIEWED_DIFF_SHA) assert.equal(delta, process.env.KINORA_REVIEWED_DIFF_SHA)
else assert.equal(git(['status','--porcelain','--untracked-files=no']).toString(), '')
const index = await readFile(path.join(root, 'dist/index.html'))
const fetched = new Uint8Array(await (await fetch(origin)).arrayBuffer())
assert.equal(sha(fetched), sha(index), 'exact built frontend was not served')
const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
const red = process.env.KINORA_239_COUNT_RED === '1'
const req = createRequire(pw)
const { chromium } = req('playwright-core')
const mod = process.env.KINORA_CHROMIUM ? null : req('@sparticuz/chromium')
const binary = mod?.default ?? mod
await mkdir(dir, { recursive: true })
const report = { revision: head, sourceDelta: delta, builtIndex: sha(index), red, observations: [], failures: [] }


const guards={
 'src/screens/Sources.tsx':red?'dbba116c80f6b0fae88a41718142c7de1e2039b098c413ce456eb6e8cb2ddb74':'222daf74ab68ff637d65e702a3df4e86c95497bc69386688b6c436c76806da97',
 'src/lib/mediaServer/manager.ts':'e7139bc8bbc7d060a2454eeb702688d5f237adbf0a0024505d0f21d65a0d7deb',
}
if (red || process.env.KINORA_239_EXACT_HISTORIC === '1') for(const [file,hash] of Object.entries(guards))assert.equal(sha(await readFile(path.join(root,file))),hash,file)
report.actionSources=guards
const states=[
 {name:'empty',servers:0,sample:0,on:true},
 {name:'server-only',servers:1,sample:0,on:true},
 {name:'saved-tools-off',servers:1,sample:0,on:false},
 {name:'sample-plus-server',servers:1,sample:1,on:true},
 {name:'sample-only',servers:0,sample:1,on:true},
]
const widthOnly=Number(process.env.KINORA_239_COUNT_WIDTH??0)
assert([0,1440,390].includes(widthOnly))
try{
 for(const [width,height] of [[1440,900],[390,844]].filter(([w])=>!widthOnly||widthOnly===w)) for(const s of states){
  const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await binary.executablePath(),args:binary?.args,headless:true})
  const touch=width===390
  const ctx=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  const page=await ctx.newPage()
  page.setDefaultTimeout(8500)
  const blocked=[],errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  const hit=el=>touch?el.tap():el.press('Enter')
  const snap=label=>page.screenshot({path:path.join(dir,width+'-239-'+s.name+'-'+label+'.png'),animations:'disabled',timeout:5000})
  try{
   await ctx.route('**/*',r=>{
    const url=new URL(r.request().url())
    if(url.origin===origin.origin||url.protocol==='data:'||url.href.startsWith('blob:'+origin.origin+'/'))return r.continue()
    blocked.push({type:r.request().resourceType(),host:url.hostname})
    return r.abort()
   })
   await ctx.addInitScript(({version,s})=>{
    if(location.protocol!=='http:'||location.hostname!=='127.0.0.1'||localStorage.getItem('kinora.version.v1'))return
    const put=(k,v)=>localStorage.setItem(k,JSON.stringify(v))
    localStorage.setItem('kinora.version.v1',version)
    put('kinora.feature_flags.v1',{mediaServers:s.on})
    put('kinora.prefs.v2',{demoMode:s.sample>0,viewMode:'desktop',layoutMode:'standard',sidebarCollapsed:false,soundFeedback:false,refreshSchedule:'manual',contextualGuidance:false})
    put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
    put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
    put('kinora.media_servers.v1',s.servers?[{id:'fixture-239-instance',name:'Authored 239 Saved Media Server',serverType:'jellyfin',url:'https://server-239.fixture.invalid',authToken:'',libraries:[{id:'fixture-library',kind:'movies',name:'Film library',enabled:true}]}]:[])
    put('kinora.sources.v1',{sources:s.sample?[{id:'sample-239',name:'Illustrative 239 sample',kind:'m3u',url:'https://sample-239.fixture.invalid/placeholder',addedAt:1,lastChecked:null,status:'pending',streams:null,scan:null,history:[],refreshInterval:'manual'}]:[]})
   },{version,s})
   await page.goto(new URL('/sources?tab=active',origin).href)
   await page.getByRole('heading',{name:'Sources',exact:true}).waitFor()
   const read=()=>page.evaluate(()=>({
    saved:localStorage.getItem('kinora.media_servers.v1'),sample:localStorage.getItem('kinora.sources.v1'),
    pref:localStorage.getItem('kinora.prefs.v2'),flags:localStorage.getItem('kinora.feature_flags.v1'),
   }))
   const total=s.servers+s.sample
   const tabs=page.getByRole('tablist',{name:'Sources',exact:true})
   const active=tabs.getByRole('tab',{name:red&&total?'Active Sources ('+total+')':'Active Sources',exact:true})
   const personal=tabs.getByRole('tab',{name:'My Sources (0)',exact:true})
   await active.waitFor()
   assert.equal(await active.getAttribute('aria-selected'),'true')
   const panel=page.locator('#sources-panel')
   const summary=panel.getByText(/^Configured sources: /)
   const absent=panel.getByRole('heading',{name:'No sources yet',exact:true})
   const configured=panel.getByRole('heading',{name:'Media servers are configured',exact:true})
   const tools=panel.getByRole('toolbar',{name:'Source tools and connectors',exact:true})
   const manage=tools.getByRole('button',{name:'Media Servers (1)',exact:true})
   const sample=panel.getByRole('button',{name:'Illustrative 239 sample, sample demonstration source. Streams not checked. Open details',exact:true})
   if(s.sample)await sample.waitFor()
   assert.equal(await sample.count(),s.sample)
   if(red||!total)assert.equal(await summary.count(),0)
   else assert.equal((await summary.innerText()).trim(),'Configured sources: '+s.servers+(s.sample?' · Sample sources: '+s.sample:''))
   const trueEmpty=(!s.servers&&!s.sample)||(red&&!s.sample)
   if(trueEmpty)await absent.waitFor()
   assert.equal(await absent.count(),trueEmpty?1:0)
   if(!red&&s.servers&&!s.sample){
    await configured.waitFor()
    await panel.getByText(s.on?'Open Media Servers to manage these connections. Saved settings do not confirm availability.':'Media-server tools are turned off. Saved connections have not been removed.',{exact:true}).waitFor()
   }else assert.equal(await configured.count(),0)
   assert.equal(await manage.count(),s.servers&&s.on?1:0)
   const before=await read()
   if(s.servers&&s.on){
    await hit(manage)
    const dialog=page.getByRole('dialog',{name:'Personal Media Servers (Jellyfin / Emby / Plex)',exact:true})
    const card=dialog.locator('.ms-card').filter({hasText:'Authored 239 Saved Media Server'})
    await card.getByText('Configuration saved; video libraries have not been synced yet.',{exact:true}).waitFor()
    await card.getByRole('button',{name:'Sync',exact:true}).waitFor()
    if(touch)await hit(dialog.getByRole('button',{name:'Close',exact:true}).last())
    else await page.keyboard.press('Escape')
    await dialog.waitFor({state:'hidden'})
    await active.waitFor()
   }
   await snap('active')
   if(touch)await hit(personal)
   else await active.press('ArrowRight')
   await page.waitForURL(url=>url.searchParams.get('tab')==='my-sources')
   await page.locator('#sources-tab-my-sources[aria-selected=true]').waitFor()
   assert.equal(await personal.getAttribute('aria-selected'),'true')
   assert.equal(await panel.getAttribute('aria-labelledby'),'sources-tab-my-sources')
   assert.equal(await summary.count(),0,'Configured sources summary belongs to the active panel only')
   await hit(active)
   await page.waitForURL(url=>url.pathname==='/sources'&&!url.searchParams.has('tab'))
   await page.locator('#sources-tab-active[aria-selected=true]').waitFor()
   assert.equal(await active.getAttribute('aria-selected'),'true')
   if(!red&&total)await summary.waitFor()
   assert.deepEqual(await read(),before)
   assert.deepEqual(blocked.filter(r=>r.type!=='image'),[])
   assert.deepEqual(errors,[])
   report.observations.push({width,state:s.name,falseEmpty:red&&s.servers>0&&s.sample===0,configuredCount:s.servers,sampleCount:s.sample,managerReachable:!!(s.servers&&s.on),tabHandoff:true})
  }catch(e){
   await snap('failure').catch(()=>{})
   report.failures.push({width,state:s.name,error:e.stack,blocked,errors})
  }finally{await ctx.close(); await browser.close()}
 }
}finally{
 await writeFile(path.join(dir,'receipt-239-configured-count-'+(red?'red':'green')+'.json'),JSON.stringify(report,null,2)+'\n')
}
console.log(JSON.stringify(report))
assert.deepEqual(report.failures,[])
assert.equal(report.observations.length,(widthOnly?1:2)*states.length)
