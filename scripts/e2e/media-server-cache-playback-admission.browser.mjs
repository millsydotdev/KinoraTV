#!/usr/bin/env node
// Original #238: media-server revalidation, storage refusal and exact catalogue recovery.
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
const index = await readFile(path.join(process.env.KINORA_APP_DIST || path.join(root,'dist'), 'index.html'))
const fetched = new Uint8Array(await (await fetch(origin)).arrayBuffer())
assert.equal(sha(fetched), sha(index), 'exact built frontend was not served')
const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
const req = createRequire(pw)
const { chromium } = req('playwright-core')
const mod = process.env.KINORA_CHROMIUM ? null : req('@sparticuz/chromium')
const binary = mod?.default ?? mod
await mkdir(dir, { recursive: true })
const report = { revision: head, sourceDelta: delta, builtIndex: sha(index), observations: [], failures: [] }

const owner='s238-owned-server', fixture='/__s238-cache-retirement'
const enabled={id:'s238-active',name:'Authored retained file',libraryId:'s238-enabled-lib',enabled:true}
const recovered={id:'s238-recovered',name:'Authored recovered file',libraryId:enabled.libraryId,enabled:true}
const widthOnly=Number(process.env.KINORA_238_WIDTH??0)
assert([1440,390].includes(widthOnly),'Run one viewport per browser process')
const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await binary.executablePath(),args:binary?.args.filter(arg=>arg!=='--single-process'),headless:true})
try{
 for(const [width,height] of [[1440,900],[390,844]].filter(([w])=>!widthOnly||widthOnly===w)){
  const touch=width===390
  const ctx=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  const page=await ctx.newPage()
  page.setDefaultTimeout(10000)
  const foreign=[],issues=[],requests=[],pageErrors=[]
  let responseStatus=401
  page.on('pageerror',e=>pageErrors.push(e.message))
  const hit=el=>touch?el.tap():el.press('Enter')
  const button=(name,node=page)=>node.getByRole('button',{name,exact:true})
  const title=(name,node=page)=>node.getByRole('heading',{name,exact:true})
  const capture=label=>page.screenshot({path:path.join(dir,width+'-238-cache-admission-'+label+'.png'),animations:'disabled',timeout:6000})
  const detailRoute=item=>'/movies/'+encodeURIComponent('ms:'+owner+':'+item.id)
  try{
   await ctx.route('**/*',r=>{
    const u=new URL(r.request().url())
    if(u.origin===origin.origin&&u.pathname===fixture+'/Users/local-test-238/Items'){
     const libraryId=u.searchParams.get('ParentId')
     if(r.request().method()==='GET'&&libraryId===enabled.libraryId){
      requests.push({status:responseStatus,libraryId})
      const body=responseStatus===200?{Items:[{Id:recovered.id,Name:recovered.name,Type:'Movie',Overview:'Owned payload',MediaSources:[]}]}:{message:'Do not show this authored response body'}
      return r.fulfill({status:responseStatus,json:body,headers:{'cache-control':'no-store'}})
     }
    }
    if(u.origin===origin.origin && [
      fixture+'/Items/'+recovered.id+'/Images/Primary',
      fixture+'/Items/'+recovered.id+'/Images/Backdrop/0',
    ].includes(u.pathname) && r.request().resourceType()==='image'){
     return r.fulfill({status:204, body:''})
    }
    if(u.origin===origin.origin&&u.pathname.startsWith(fixture+'/')){
     issues.push({pathname:u.pathname,type:r.request().resourceType()})
     return r.abort()
    }
    if(u.origin===origin.origin||u.protocol==='data:'||u.href.startsWith('blob:'+origin.origin+'/'))return r.continue()
    foreign.push({host:u.hostname,type:r.request().resourceType()})
    return r.abort()
   })
   await ctx.addInitScript(({version,owner,enabled,fixture})=>{
    if(location.protocol!=='http:'||location.hostname!=='127.0.0.1')return
    window.kinora238Cache={deny:false,refusals:0}
    const setItem=Storage.prototype.setItem
    Storage.prototype.setItem=function(key,value){
     if(this===localStorage&&key==='kinora.media_server_items.v1'&&window.kinora238Cache.deny){
      window.kinora238Cache.refusals++
      throw new DOMException('Owned fixture cache refused','QuotaExceededError')
     }
     return setItem.call(this,key,value)
    }
    if(localStorage.getItem('kinora.version.v1'))return
    const put=(k,v)=>localStorage.setItem(k,JSON.stringify(v))
    localStorage.setItem('kinora.version.v1',version)
    put('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',layoutMode:'standard',sidebarCollapsed:false,soundFeedback:false,refreshSchedule:'manual',keepHistory:false})
    put('kinora.feature_flags.v1',{mediaServers:true})
    put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
    put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
    const items=[enabled]
    put('kinora.media_servers.v1',[{
     id:owner,url:location.origin+fixture,serverType:'jellyfin',name:'Authored 238 source receipt',userId:'local-test-238',authToken:'',
     lastConnected:'2025-01-01T00:00:00.000Z',
     libraries:items.map(item=>({id:item.libraryId,name:item.name+' library',kind:'movies',enabled:item.enabled})),
    }])
    put('kinora.media_server_items.v1',{[owner]:items.map(item=>({
     id:item.id,libraryId:item.libraryId,serverId:owner,serverType:'jellyfin',kind:'movie',title:item.name,
     overview:'Retained authored catalogue record.',streamUrl:location.origin+fixture+'/no-playback/'+item.id,
    }))})
   },{version,owner,enabled,fixture})
   await page.goto(new URL('/movies',origin).href)
   const rail=page.getByRole('region',{name:'Personal Media Servers (1)',exact:true})
   await rail.waitFor()
   const openOf=item=>rail.locator('a[href='+JSON.stringify(detailRoute(item))+']')
   await openOf(enabled).waitFor()
   assert.equal(await openOf(recovered).count(),0)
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
   const syncWord=card.getByText(/Last successful video sync: .*1 cached video item$/)
   await syncWord.waitFor()
   const lastSuccess=await syncWord.innerText()
   const sync=async(message)=>{
    await hit(button('Sync',card))
    await page.getByText(message,{exact:true}).waitFor()
    await page.waitForFunction(()=>[...document.querySelectorAll('.ms-card button')].some(btn=>btn.textContent.trim()==='Sync'&&!btn.disabled))
   }
   await sync('Media server sign-in required. Sign in again on your media server. Cached items were kept.')
   assert.equal(await syncWord.innerText(),lastSuccess)
   assert.deepEqual(await read(),before)
   await capture('auth-required')
   const inspect = await ctx.newPage()
   inspect.setDefaultTimeout(10000)
   try {
    await inspect.goto(new URL(detailRoute(enabled),origin).href)
    await title(enabled.name,inspect).waitFor()
    await inspect.getByText(/^Cached information only/).waitFor()
    assert.equal(await inspect.getByRole('link',{ name:'Play', exact:true }).count(),0)
    assert.equal(await inspect.getByRole('button',{ name:'Download', exact:true }).count(),0)
    await inspect.getByRole('link',{ name:'Manage sources', exact:true }).waitFor()
    await inspect.goto(new URL('/watch/'+encodeURIComponent('movie:ms:'+owner+':'+enabled.id),origin).href)
    await title('Media server playback unavailable',inspect).waitFor()
    assert.equal(await inspect.locator('video').count(),0)
    assert.equal(await inspect.getByRole('link',{ name:'Manage sources', exact:true }).count(),1)
   } finally { await inspect.close() }

   responseStatus=403
   await sync('Media server library access denied. Check permissions on your media server. Cached items were kept.')
   assert.equal(await syncWord.innerText(),lastSuccess)
   assert.deepEqual(await read(),before)
   assert.equal(await page.getByText('Do not show this authored response body',{exact:true}).count(),0)
   responseStatus=200
   await page.evaluate(()=>{window.kinora238Cache.deny=true})
   await sync('Could not save the refreshed media catalogue. The previous catalogue was not changed. Check storage and try again.')
   assert.equal(await syncWord.innerText(),lastSuccess)
   assert.deepEqual(await read(),before)
   assert.equal(await page.evaluate(()=>window.kinora238Cache.refusals),1)
   await capture('storage-refused')
   await page.evaluate(()=>{window.kinora238Cache.deny=false})
   await sync('Synced 1 video item from 1 library.')
   const after=await read()
   assert.notEqual(JSON.parse(after.source)[0].lastConnected,JSON.parse(before.source)[0].lastConnected)
   assert.deepEqual(JSON.parse(after.cache)[owner].map(item=>item.id),[recovered.id])
   await page.goto(new URL('/movies',origin).href)
   await openOf(recovered).waitFor()
   assert.equal(await openOf(enabled).count(),0)
   await hit(openOf(recovered))
   await title(recovered.name).waitFor()
   const exactPlay=page.getByRole('link',{name:'Play',exact:true})
   await exactPlay.waitFor()
   assert.equal(decodeURIComponent(await exactPlay.getAttribute('href')),'/watch/movie:ms:'+owner+':'+recovered.id)
   await capture('recovered-exact-detail')
   assert.deepEqual(requests,[401,403,200,200].map(status=>({status,libraryId:enabled.libraryId})))
   assert.deepEqual(issues,[])
   assert.deepEqual(foreign.filter(r=>r.type!=='image'),[])
   assert.deepEqual(pageErrors,[])
   report.observations.push({width,auth401:true,access403:true,writeRefusalUnchanged:true,recoveryExactRef:true,readOnlyAndDirectWatchBlocked:true,requests})
  }catch(error){
   await capture('failure').catch(()=>{})
   report.failures.push({width,error:error.stack,requests,foreign,issues,pageErrors})
  }finally{await ctx.close()}
 }
}finally{
 await browser.close()
 await writeFile(path.join(dir,'receipt-238-media-cache-admission-'+widthOnly+'.json'),JSON.stringify(report,null,2)+'\n')
}
console.log(JSON.stringify(report))
assert.deepEqual(report.failures,[])
assert.equal(report.observations.length,widthOnly?1:2)
