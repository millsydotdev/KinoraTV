#!/usr/bin/env node
// Original #264 B03: owned browser media-server Film decode and cold Resume.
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
const red = false
const req = createRequire(pw)
const { chromium } = req('playwright-core')
const mod = process.env.KINORA_CHROMIUM ? null : req('@sparticuz/chromium')
const binary = mod?.default ?? mod
await mkdir(dir, { recursive: true })
const report = { revision: head, sourceDelta: delta, builtIndex: sha(index), red, observations: [], failures: [] }


import {mkdtemp,rm} from 'node:fs/promises'
import os from 'node:os'
const guards={
 'src/screens/MovieDetail.tsx':'cb6ab6dbbbb91e0cdd5e06fe06a4cbc8af8abe6bb24e760655b967f2e0c0883b',
 'src/screens/Player.tsx':'73287b9f2d4f7928810465c3f183b4b75b663fb4d2bf8e33b55bdaad3b75d695',
 'src/lib/mediaServer/manager.ts':'eccdd057a647ed7180e9eb654a1056e1875bf62f983b0a19ef2e02c24481a44a',
 'src/lib/mediaServer/jellyfin.ts':'776902600b2e0560e876429b5c7da0a32914faf6112a4a2bb37497ebca00745f',
 'src/lib/mediaServer/transport.ts':'77b55c3bfe530984548bfa10f099dcee44f53c292062113acc301b2a4edcdf75',
 'src/lib/playback.ts':'2fe6c9055282d48486434a58a09e4ef98426fb1bca2fa48f8ef5819cc98bb987',
 'src/state/playbackContext.tsx':'aa7eabf200875249e8aad19ae99134924db5c8759b1b93c293f2a16f7c830673',
 'src/data/refs.ts':'43659480b8d04888ae0132d07cc468b197228f46f7466a65ea6498a11e355dd9',
}
for(const [name,digest] of Object.entries(guards))assert.equal(sha(await readFile(path.join(root,name))),digest,name)
report.actionSources=guards
const w=Number(process.env.KINORA_264_WIDTH)
assert([1440,390].includes(w))
assert.match(expected,/^[0-9a-f]{40}$/)
const clipPath=process.env.KINORA_079_CLIP_ALPHA
assert.ok(clipPath,'Use the exact signed #271 #079-derived alpha-loop.webm')
const clip=await readFile(clipPath), clipSha='e0f70a6b8fb783a1bdd15f6cd8563c08f5f3aa9ea8613c2be2d8df9bae86f7d0'
assert.equal(sha(clip),clipSha)
assert.equal(clip.length,1378004)
assert.deepEqual(clip.subarray(0,4),Buffer.from([0x1a,0x45,0xdf,0xa3]))
const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_name,codec_type,width,height:format=duration','-of','json',clipPath],{encoding:'utf8'}))
assert.deepEqual(probe.streams.map(({codec_name,codec_type,width,height})=>({codec_name,codec_type,width,height})),[{codec_name:'vp9',codec_type:'video',width:640,height:360}])
assert.equal(Number(probe.format.duration),15.998)
report.fixture={sha256:clipSha,bytes:clip.length,dim:[640,360],duration:15.998}
const fixture='/__264-owned-jellyfin', id='264-ms-film', title='Harbour Survey - Authored Film'
const own={id:'ms-264-one',user:'author-owner',name:'Authored Harbour Server',plot:'Exact owner server film synopsis.'}
const sibling={id:'ms-264-two',user:'author-sibling',name:'Authored Sibling Server',plot:'Sibling has the same bare item ID, not this film.'}
const pathFor=owner=> fixture+'/'+owner.id
const ownPath=pathFor(own)
const detail='/movies/'+encodeURIComponent('ms:'+own.id+':'+id)
const siblingRef='movie:ms:'+sibling.id+':'+id, ref='movie:ms:'+own.id+':'+id, storage='kinora.library.v2'
function boot({version,fixture,id,title,own,sibling,joined}){
 if(location.protocol!=='http:'||location.hostname!=='127.0.0.1')return
 if(!localStorage.getItem('kinora.version.v1')){
  const put=(key,data)=>localStorage.setItem(key,JSON.stringify(data))
  localStorage.setItem('kinora.version.v1',version)
  put('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',layoutMode:'standard',contextualGuidance:false,soundFeedback:false,keepHistory:false,refreshSchedule:'manual'})
  put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
  put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
  if(joined){
   put('kinora.profiles.v1',[{id:'default',name:'Rail owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1},{id:'guest',name:'Rail guest',avatarColor:'#10b981',avatarIcon:'heart',isKids:false,createdAt:2}])
   localStorage.setItem('kinora.active_profile.v1','default')
   for(const key of ['kinora.prefs.v2','kinora.onboarding.v2'])localStorage.setItem(key+'.guest',localStorage.getItem(key))
   put('kinora.whats_new_seen.v2.guest',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
  }
  put('kinora.feature_flags.v1',{mediaServers:true})
  const path=owner=>location.origin+fixture+'/'+owner.id
  const libraryId='same-local-library-id-for-both'
  put('kinora.media_servers.v1',[own,sibling].map(owner=>({
   id:owner.id,name:owner.name,url:path(owner),serverType:'jellyfin',userId:owner.user,authToken:'',
   lastConnected:'2026-01-01T00:00:00.000Z',libraries:[{id:libraryId,name:'Fixture Films',kind:'movies',enabled:true}],
  })))
  put('kinora.media_server_items.v1',Object.fromEntries([own,sibling].map(owner=>[owner.id,[{
   id,title,kind:'movie',serverType:'jellyfin',serverId:owner.id,libraryId,width:640,height:360,durationMs:15998,
   overview:owner.plot,streamUrl:path(owner)+'/cached-do-not-open/'+id,
  }]])))
 }
 window.kinora264Server={seeked:[],input:[]}
 window.addEventListener('seeked',e=>{
  if(e.isTrusted&&e.target instanceof HTMLVideoElement&&e.target.classList.contains('pip-video-element'))
   window.kinora264Server.seeked.push({time:e.target.currentTime,ready:e.target.readyState})
 },true)
 window.addEventListener('pointerdown',e=>{if(e.isTrusted)window.kinora264Server.input.push(e.pointerType)},true)
 window.addEventListener('keydown',e=>{if(e.isTrusted&&e.key==='Enter')window.kinora264Server.input.push('Enter')},true)
}
const userDir=await mkdtemp(path.join(os.tmpdir(),'kinora-owned-ms-264-'))
const args=binary?.args?.filter(x=>!['--single-process','--incognito','--in-process-gpu'].includes(x)&&!x.startsWith('--user-data-dir='))
const readProgress=({key,ref})=>JSON.parse(localStorage.getItem(key)??'{}').progress?.[ref]??null
const touch=w===390
async function runProcess(phase,run){
 const ctx=await chromium.launchPersistentContext(userDir,{executablePath:process.env.KINORA_CHROMIUM??await binary.executablePath(),
  args,headless:true,viewport:{width:w,height:touch?844:900},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
 const page=ctx.pages()[0]??await ctx.newPage()
 const trace={playbackInfo:[],starts:[],stream:[],stops:[],progress:[],bad:[],blocked:[],errors:[]}
 const playSessionId='owned-authored-'+phase, mediaSourceId='owned-source-'+phase
 const isSession=b=>b?.ItemId===id&&b.MediaSourceId===mediaSourceId&&b.PlaySessionId===playSessionId
 page.setDefaultTimeout(12000)
 page.on('pageerror',e=>trace.errors.push(e.message))
 try{
  await ctx.route('**/*',route=>{
   const req=route.request(),u=new URL(req.url()),method=req.method()
   const deny=label=>{trace.bad.push(label);return route.abort()}
   if(u.origin!==origin.origin){
    if(u.protocol==='data:'||u.href.startsWith('blob:'+origin.origin+'/'))return route.continue()
    trace.blocked.push(req.resourceType())
    return route.abort()
   }
   if(!u.pathname.startsWith(fixture+'/')){
    if(req.resourceType()==='media')return deny('non-fixture media')
    return route.continue()
   }
   if(!u.pathname.startsWith(ownPath+'/'))return deny('unexpected server instance')
   const p=u.pathname.slice(ownPath.length)
   if(method==='POST'&&p==='/Items/'+id+'/PlaybackInfo'){
    const b=req.postDataJSON()
    if(b?.UserId!==own.user||u.searchParams.get('UserId')!==own.user||b.EnableDirectPlay!==true||b.EnableDirectStream!==true)return deny('bad PlaybackInfo identity or method')
    trace.playbackInfo.push({item:id,user:own.user,direct:true,startTicks:b.StartTimeTicks})
    return route.fulfill({status:200,json:{PlaySessionId:playSessionId,MediaSources:[{Id:mediaSourceId,SupportsDirectPlay:true}]},headers:{'Cache-Control':'no-store'}})
   }
   if(method==='POST'&&p==='/Sessions/Playing'){
    const b=req.postDataJSON()
    if(!isSession(b)||b.PlayMethod!=='DirectPlay')return deny('bad DirectPlay start identity')
    trace.starts.push({item:id,session:playSessionId,mediaSource:mediaSourceId,positionTicks:b.PositionTicks})
    return route.fulfill({status:204,body:''})
   }
   if(method==='POST'&&p==='/Sessions/Playing/Stopped'){
    const b=req.postDataJSON()
    if(!isSession(b))return deny('bad stop receipt identity')
    trace.stops.push({item:id,session:playSessionId,positionTicks:b.PositionTicks})
    return route.fulfill({status:204,body:''})
   }
   if(method==='POST'&&p==='/Sessions/Playing/Progress'){
    const b=req.postDataJSON()
    if(b?.ItemId!==id)return deny('wrong item progress')
    trace.progress.push({item:id,positionTicks:b.PositionTicks})
    return route.fulfill({status:204,body:''})
   }
   if((method==='GET'||method==='HEAD')&&p==='/Videos/'+id+'/stream'){
    if(trace.starts.length!==1||u.searchParams.get('static')!=='true'||u.searchParams.get('MediaSourceId')!==mediaSourceId||
       (u.searchParams.get('api_key')??'')!=='')return deny('unnegotiated, wrong-source or credential-bearing media URL')
    const range=req.headers().range
    let lo=0,hi=clip.length-1
    if(range){
     const m=range.match(/^bytes=(\d+)-(\d*)$/)
     if(!m)return deny('unsupported browser range shape')
     lo=Number(m[1]); hi=m[2]?Math.min(Number(m[2]),clip.length-1):hi
     if(!Number.isSafeInteger(lo)||!Number.isSafeInteger(hi)||lo>hi||lo<0)
      return route.fulfill({status:416,headers:{'Content-Range':'bytes */'+clip.length}})
    }
    const len=hi-lo+1
    const headers={'Cache-Control':'no-store','Accept-Ranges':'bytes','Content-Length':String(len)}
    if(range)headers['Content-Range']='bytes '+lo+'-'+hi+'/'+clip.length
    trace.stream.push({method,lo,hi,bytes:method==='GET'?len:0})
    return route.fulfill({status:range?206:200,body:method==='HEAD'?Buffer.alloc(0):clip.subarray(lo,hi+1),contentType:'video/webm',headers})
   }
   return deny('unexpected fixture path or method')
  })
  await ctx.addInitScript(boot,{version,fixture,id,title,own,sibling,joined:process.env.KINORA_201_POPULATED_RAIL==="1"})
  const output=await run(page)
  const input=await page.evaluate(()=>window.kinora264Server.input)
  assert.ok(input.includes(touch?'touch':'Enter'))
  assert.deepEqual(trace.playbackInfo,[{item:id,user:own.user,direct:true,startTicks:0}])
  assert.deepEqual(trace.starts,[{item:id,session:playSessionId,mediaSource:mediaSourceId,positionTicks:0}])
  assert.ok(trace.stream.some(x=>x.method==='GET'&&x.bytes>0))
  assert.deepEqual(trace.bad,[])
  assert.deepEqual(trace.errors,[])
  assert.deepEqual(trace.blocked.filter(t=>t!=='image'),[])
  return {...output,trace}
 }catch(e){report.failures.push({phase,w,error:e.stack,trace});throw e}
 finally{await ctx.close()}
}
async function explicitPlay(page,label){
 const movie=page.locator('article.detail')
 const action=movie.getByRole('link',{name:label,exact:true})
 await action.waitFor()
 assert.equal(decodeURIComponent(await action.getAttribute('href')),'/watch/'+ref)
 if(touch)await action.tap()
 else await action.press('Enter')
 await page.waitForURL(u=>decodeURIComponent(u.pathname)==='/watch/'+ref)
}
async function titleReady(page){
 await page.goto(new URL(detail,origin).href)
 const movie=page.locator('article.detail')
 await movie.getByRole('heading',{name:title,exact:true}).waitFor()
 await movie.getByText(own.plot,{exact:true}).waitFor()
 assert.equal(await movie.getByText(sibling.plot,{exact:true}).count(),0)
 assert.equal(await page.evaluate(()=>Boolean(window.__TAURI_INTERNALS__)),false,'Use the real browser branch, not a simulated native shell')
}
async function observeFrames(page,min,max){
 const v=await page.waitForFunction(({ref,min,max})=>{
  const el=document.querySelector('video.pip-video-element')
  if(!el||el.paused||el.ended||el.readyState<2||el.videoWidth!==640||el.videoHeight!==360||
     el.currentTime<=min||el.currentTime>=max||el.getVideoPlaybackQuality().totalVideoFrames<4||
     window.__kinoraPlayback?.activeStream?.ref!==ref)return false
  return {time:el.currentTime,frames:el.getVideoPlaybackQuality().totalVideoFrames,width:el.videoWidth,height:el.videoHeight}
 },{ref,min,max})
 return v.jsonValue()
}
try{
 const first=await runProcess('first',async page=>{
  await titleReady(page)
  assert.equal(await page.evaluate(readProgress,{key:storage,ref}),null)
  assert.equal(await page.evaluate(readProgress,{key:storage,ref:siblingRef}),null)
  await explicitPlay(page,'Play')
  const decoded=await observeFrames(page,.2,3)
  await page.screenshot({path:path.join(dir,w+'-264-server-initial.png'),animations:'disabled'})
  await page.waitForFunction(({key,ref})=>JSON.parse(localStorage.getItem(key)??'{}').progress?.[ref]?.pos===5,{key:storage,ref})
  const checkpoint=await page.evaluate(readProgress,{key:storage,ref})
  assert.ok(checkpoint.pos===5&&checkpoint.dur>=15&&Number.isFinite(checkpoint.at))
  assert.equal(await page.evaluate(readProgress,{key:storage,ref:siblingRef}),null)
  return {decoded,checkpoint}
 })
 const cold=await runProcess('cold',async page=>{
  const joined=process.env.KINORA_201_POPULATED_RAIL==='1'
  const hit=l=>touch?l.tap():l.press('Enter')
  const rail=page.locator('[data-rail-id="continue-watching"]')
  const card=rail.locator('a[data-rail-primary]').filter({hasText:title})
  const ownerPath='/watch/'+ref
  const progress=()=>page.evaluate(readProgress,{key:storage,ref})
  const assertRail=async()=>{
    await rail.waitFor()
    await card.waitFor()
    assert.equal(await card.count(),1)
    assert.equal(decodeURIComponent(new URL(await card.getAttribute('href'),origin).pathname),ownerPath)
    assert.deepEqual(await progress(),first.checkpoint)
  }
  if(joined){
    const goHome=async()=>{
     const homeNav=page.locator('[data-tour="nav-home"]:visible').first()
     if(!await homeNav.isVisible()&&await page.locator('[data-tour="nav-toggle"]:visible').first().isVisible())await hit(page.locator('[data-tour="nav-toggle"]:visible').first())
     await hit(homeNav)
     await page.waitForURL(u=>u.pathname==='/')
    }
    await titleReady(page)
    await goHome()
    await assertRail()
    await page.screenshot({path:path.join(dir,w+'-201-owner-continue-watching.png'),animations:'disabled'})
    const editor=page.getByRole('dialog',{name:'Personalise Home Screen',exact:true})
    const open=page.getByRole('button',{name:'Personalise Home',exact:true})
    const switchTo=async(from,to)=>{
      await hit(page.getByRole('button',{name:'Profile: '+from,exact:true}))
      await hit(page.getByRole('menu',{name:'Profile Switcher',exact:true}).getByRole('menuitem',{name:to,exact:true}))
      await page.waitForFunction(id=>localStorage.getItem('kinora.active_profile.v1')===id,to==='Rail guest'?'guest':'default')
      await page.getByRole('button',{name:'Profile: '+to,exact:true}).waitFor()
    }
    await hit(open)
    await hit(editor.getByRole('button',{name:'Hide Continue Watching',exact:true}))
    await editor.getByRole('button',{name:'Show Continue Watching',exact:true}).waitFor()
    await hit(editor.getByRole('button',{name:'Close',exact:true}))
    await rail.waitFor({state:'detached'})
    assert.deepEqual(await progress(),first.checkpoint)
    await page.reload()
    await hit(open)
    await editor.getByRole('button',{name:'Show Continue Watching',exact:true}).waitFor()
    await hit(editor.getByRole('button',{name:'Show Continue Watching',exact:true}))
    await editor.getByRole('button',{name:'Hide Continue Watching',exact:true}).waitFor()
    await hit(editor.getByRole('button',{name:'Close',exact:true}))
    await assertRail()
    await page.reload()
    await assertRail()
    await switchTo('Rail owner','Rail guest')
    assert.equal(await page.evaluate(()=>localStorage.getItem('kinora.active_profile.v1')),'guest')
    await page.reload()
    await page.getByRole('button',{name:'Profile: Rail guest',exact:true}).waitFor()
    await hit(open)
    await editor.getByRole('button',{name:'Hide Continue Watching',exact:true}).waitFor()
    await hit(editor.getByRole('button',{name:'Close',exact:true}))
    await rail.waitFor({state:'detached'})
    assert.deepEqual(await progress(),first.checkpoint,'Guest must not write owner progress')
    await switchTo('Rail guest','Rail owner')
    await assertRail()
  }
  if(!joined) await titleReady(page)
  assert.equal(await page.evaluate(()=>window.__kinoraPlayback?.activeStream?.ref??null),null)
  assert.deepEqual(await page.evaluate(readProgress,{key:storage,ref}),first.checkpoint)
  assert.equal(await page.evaluate(readProgress,{key:storage,ref:siblingRef}),null)
  if(joined){await hit(card); await page.waitForURL(u=>decodeURIComponent(u.pathname)===ownerPath)} else await explicitPlay(page,'Resume')
  await page.waitForFunction(t=>window.kinora264Server.seeked.some(e=>Math.abs(e.time-t)<.75),first.checkpoint.pos)
  const resumed=await observeFrames(page,first.checkpoint.pos+.12,first.checkpoint.pos+2.5)
  const seeked=await page.evaluate(()=>window.kinora264Server.seeked)
  assert.equal(await page.evaluate(readProgress,{key:storage,ref:siblingRef}),null)
  await page.screenshot({path:path.join(dir,w+'-264-server-cold-resume.png'),animations:'disabled'})
  return {resumed,seeked,...(joined ? {continueWatchingRail:{persistedHideAndShow:true,emptyEnabledGuestAfterReload:true,exactOwnerCheckpointAndDestination:true}} : {})}
 })
 report.observations.push({w,first,cold,realAppBrowserAdapter:true,separateLocalTestServer:true,serverSideResumeClaim:false,externalProvider:false,nativeVerified:false})
}finally{
 await rm(userDir,{recursive:true,force:true})
 await writeFile(path.join(dir,w+'-264-server-decode-resume.json'),JSON.stringify(report,null,2)+'\n')
}
console.log(JSON.stringify(report))
assert.deepEqual(report.failures,[])
assert.equal(report.observations.length,1)
