#!/usr/bin/env node
// Original #238: disabled media-server library stays out of cached film browsing and derived availability.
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
const red = process.env.KINORA_238_DISABLED_RED === '1'
const req = createRequire(pw)
const { chromium } = req('playwright-core')
const mod = process.env.KINORA_CHROMIUM ? null : req('@sparticuz/chromium')
const binary = mod?.default ?? mod
await mkdir(dir, { recursive: true })
const report = { revision: head, sourceDelta: delta, builtIndex: sha(index), red, observations: [], failures: [] }


const guards={
 'src/lib/mediaServer/manager.ts':red?'0a86b7bf240a796ac5165451c6b92c38dae95c5b66d25e22d378ea725b1d607d':'e7139bc8bbc7d060a2454eeb702688d5f237adbf0a0024505d0f21d65a0d7deb',
 'src/components/MediaServerModal.tsx':'e6f34e644031577d8218fb50f52285a26c30983d0471ff65919f36eeed1de044',
 'src/screens/MovieDetail.tsx':'d7b4b21be7f8dc8db14e884addf8e0c563a5537ea602cdeedc26f7390d584aaf',
 'src/screens/Movies.tsx':'963e6f2ad4bad39dad0727f5e10e4d33b5ba3de578160368d166511019e62665',
 'src/data/refs.ts':'1de1ab19238524277c6dada3abc9ea4607bb9c98f305c9539967fa4ffacb50e4',
}
for(const [file,digest] of Object.entries(guards))assert.equal(sha(await readFile(path.join(root,file))),digest,file)
report.actionSources=guards
const owner='s238-owned-server', fixture='/__s238-cache-retirement'
const enabled={id:'s238-active',name:'Authored retained file',libraryId:'s238-enabled-lib',enabled:true}
const disabled={id:'s238-hidden',name:'Authored disabled file',libraryId:'s238-disabled-lib',enabled:false}
const widthOnly=Number(process.env.KINORA_238_WIDTH??0)
assert([1440,390].includes(widthOnly),'Run one viewport per browser process')
const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await binary.executablePath(),args:binary?.args,headless:true})
try{
 for(const [width,height] of [[1440,900],[390,844]].filter(([w])=>!widthOnly||widthOnly===w)){
  const touch=width===390
  const ctx=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  const page=await ctx.newPage()
  page.setDefaultTimeout(10000)
  const foreign=[],issues=[],requests=[],pageErrors=[]
  page.on('pageerror',e=>pageErrors.push(e.message))
  const hit=el=>touch?el.tap():el.press('Enter')
  const button=(name,node=page)=>node.getByRole('button',{name,exact:true})
  const title=(name,node=page)=>node.getByRole('heading',{name,exact:true})
  const capture=label=>page.screenshot({path:path.join(dir,width+'-238-disabled-'+label+'.png'),animations:'disabled',timeout:6000})
  const detailRoute=item=>'/movies/'+encodeURIComponent('ms:'+owner+':'+item.id)
  try{
   await ctx.route('**/*',r=>{
    const u=new URL(r.request().url())
    if(u.origin===origin.origin&&u.pathname===fixture+'/Users/local-test-238/Items'){
     const libraryId=u.searchParams.get('ParentId')
     requests.push(libraryId)
     if(r.request().method()==='GET'&&libraryId===enabled.libraryId)return r.fulfill({status:503,json:{message:'Authored enabled library temporarily unavailable'},headers:{'cache-control':'no-store'}})
    }
    if(u.origin===origin.origin&&u.pathname.startsWith(fixture+'/')){
     issues.push({pathname:u.pathname,type:r.request().resourceType()})
     return r.abort()
    }
    if(u.origin===origin.origin||u.protocol==='data:'||u.href.startsWith('blob:'+origin.origin+'/'))return r.continue()
    foreign.push({host:u.hostname,type:r.request().resourceType()})
    return r.abort()
   })
   await ctx.addInitScript(({version,owner,enabled,disabled,fixture})=>{
    if(location.protocol!=='http:'||location.hostname!=='127.0.0.1'||localStorage.getItem('kinora.version.v1'))return
    const put=(k,v)=>localStorage.setItem(k,JSON.stringify(v))
    localStorage.setItem('kinora.version.v1',version)
    put('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',layoutMode:'standard',sidebarCollapsed:false,soundFeedback:false,refreshSchedule:'manual',keepHistory:false})
    put('kinora.feature_flags.v1',{mediaServers:true})
    put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
    put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
    const items=[enabled,disabled]
    put('kinora.media_servers.v1',[{
     id:owner,url:location.origin+fixture,serverType:'jellyfin',name:'Authored 238 source receipt',userId:'local-test-238',authToken:'',
     lastConnected:'2025-01-01T00:00:00.000Z',
     libraries:items.map(item=>({id:item.libraryId,name:item.name+' library',kind:'movies',enabled:item.enabled})),
    }])
    put('kinora.media_server_items.v1',{[owner]:items.map(item=>({
     id:item.id,libraryId:item.libraryId,serverId:owner,serverType:'jellyfin',kind:'movie',title:item.name,
     overview:'Retained authored catalogue record.',streamUrl:location.origin+fixture+'/no-playback/'+item.id,
    }))})
   },{version,owner,enabled,disabled,fixture})
   await page.goto(new URL('/movies',origin).href)
   const rail=page.getByRole('region',{name:'Personal Media Servers (1)',exact:true})
   await rail.waitFor()
   const openOf=item=>rail.locator('a[href='+JSON.stringify(detailRoute(item))+']')
   await openOf(enabled).waitFor()
   assert.equal(await openOf(disabled).count(),red?1:0)
   await capture('cold-rail')
   await hit(button('See All',rail))
   await page.waitForURL(u=>u.pathname==='/sources')
   const read=()=>page.evaluate(()=>({
    source:localStorage.getItem('kinora.media_servers.v1'),
    cache:localStorage.getItem('kinora.media_server_items.v1'),
   }))
   const before=await read()
   await hit(button('Media Servers (1)'))
   const modal=page.getByRole('dialog',{name:'Personal Media Servers (Jellyfin / Emby / Plex)',exact:true})
   const card=modal.locator('.ms-card').filter({hasText:'Authored 238 source receipt'})
   const visibleCount=red?'2 cached video items':'1 cached video item'
   const syncWord=card.getByText(new RegExp('Last successful video sync: .*'+visibleCount+'$'))
   await syncWord.waitFor()
   const lastSuccess=await syncWord.innerText()
   await hit(button('Sync',card))
   await page.getByText('Could not sync any media libraries. Cached items were kept.',{exact:true}).waitFor()
   await button('Sync',card).waitFor()
   assert.equal(await syncWord.innerText(),lastSuccess)
   assert.deepEqual(await read(),before,'Failure cannot publish a new timestamp or remove persisted cached metadata')
   await capture('failed-refresh')
   await page.goto(new URL(detailRoute(disabled),origin).href)
   await title(red?disabled.name:'Film not found').waitFor()
   assert.equal(await page.getByRole('link',{name:'Play',exact:true}).count(),red?1:0)
   await capture('disabled-exact-detail')
   await page.goto(new URL(detailRoute(enabled),origin).href)
   await title(enabled.name).waitFor()
   assert.equal(decodeURIComponent(await page.getByRole('link',{name:'Play',exact:true}).getAttribute('href')),'/watch/movie:ms:'+owner+':'+enabled.id)
   await capture('enabled-exact-detail')
   assert.deepEqual(await read(),before,'Cold detail cannot alter stored retained records')
   assert.deepEqual(requests,[enabled.libraryId])
   assert.deepEqual(issues,[])
   assert.deepEqual(foreign.filter(r=>r.type!=='image'),[])
   assert.deepEqual(pageErrors,[])
   report.observations.push({width,disabledInColdRail:red,disabledDetailAdvertisesPlay:red,enabledExactRef:true,storedCacheUnchanged:true,lastSuccessfulSyncUnchanged:true,requests})
  }catch(error){
   await capture('failure').catch(()=>{})
   report.failures.push({width,error:error.stack,requests,foreign,issues,pageErrors})
  }finally{await ctx.close()}
 }
}finally{
 await browser.close()
 await writeFile(path.join(dir,'receipt-238-disabled-catalogue-'+(red?'red':'green')+'.json'),JSON.stringify(report,null,2)+'\n')
}
console.log(JSON.stringify(report))
assert.deepEqual(report.failures,[])
assert.equal(report.observations.length,widthOnly?1:2)
