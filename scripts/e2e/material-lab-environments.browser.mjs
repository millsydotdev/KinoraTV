import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {execFileSync} from 'node:child_process'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import path from 'node:path'
const require=createRequire(process.env.PW_REQUIRE)
const {chromium}=require('playwright-core')
const pack=process.env.KINORA_CHROMIUM?null:require('@sparticuz/chromium');const bin=pack?.default??pack
const origin=new URL(process.env.KINORA_DEV_ORIGIN)
const width=Number(process.env.KINORA_141_WIDTH||1440)
assert.ok([1440,390].includes(width))
const out=process.env.KINORA_CAPTURE_DIR
assert.equal(origin.hostname,'127.0.0.1')
assert.equal(origin.protocol,'http:')
assert.equal(origin.pathname+origin.search+origin.hash,'/')
assert.ok(out&&process.env.REPO&&process.env.KINORA_EXPECTED_SHA)
const rev=execFileSync('git',['rev-parse','HEAD'],{cwd:process.env.REPO,encoding:'utf8'}).trim()
assert.equal(rev,process.env.KINORA_EXPECTED_SHA)
const tracked=execFileSync('git',['diff','--binary','HEAD'],{cwd:process.env.REPO})
if(process.env.KINORA_141_REVIEWED_DIFF_SHA)assert.equal(createHash('sha256').update(tracked).digest('hex'),process.env.KINORA_141_REVIEWED_DIFF_SHA)
else assert.equal(tracked.length,0)
await mkdir(out,{recursive:true})
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const videoFixture=await readFile(path.join(process.env.REPO,'src/components/prism-controls/assets/lab-motion-owned.webm'))
assert.equal(sha(videoFixture),'378f197f641c5b6fc0163e8c69ba8c4147f726da4e6063236a2f4945d6f5e93b')
const version=JSON.parse(await readFile(path.join(process.env.REPO,'package.json'),'utf8')).version
const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath(),args:bin?.args?.filter(a=>a!=='--single-process'),headless:true})
const report={rev,width,sourceDelta:sha(tracked),fixtureSha:sha(videoFixture), browser:browser.version(), cases:[], limits:'Actual silent local Chromium video, CSS motion, owned art and semantic layers. Not native/GPU/physical device acceptance.'}
const cases=['graphite','mineral','smoked','warm','cool','light','oled','detail','texture','highlights','gradient','artwork','amber-room','blue-hour-room','video','overlap']
try {
const c=await browser.newContext({viewport:{width,height:width===390?844:960},hasTouch:width===390,reducedMotion:'no-preference',serviceWorkers:'block'})
try {
 const errors=[];const external=[]
 await c.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin===origin.origin||u.protocol==='data:')return r.continue();external.push(u.origin);return r.abort()})
 const page=await c.newPage()
 page.on('pageerror',e=>errors.push(e.message))
 page.setDefaultTimeout(12000)
 await page.addInitScript(({version})=>{
  if(localStorage.getItem('kinora.version.v1'))return
  localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Material QA owner',isKids:false,avatarIcon:'user',avatarColor:'#0b7d74',createdAt:1}]))
  localStorage.setItem('kinora.active_profile.v1','default')
  localStorage.setItem('kinora.version.v1',version)
  localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:false,refreshSchedule:'manual',soundFeedback:false,reduceMotion:false,animatedTransitions:true,motion:{version:1,intensity:'refined'}}))
  localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:[version],features:[],pendingVersions:[],deferredVersions:[]}))
  localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:1,legacyConfigured:false}))
 },{version})
 await page.goto(new URL('/dev/material-lab',origin).href)
 await page.getByRole('heading',{name:'Material Lab',exact:true}).waitFor()
 await page.evaluate(()=>document.fonts.ready)
 const saved=()=>page.evaluate(()=>Object.fromEntries(['kinora.prefs.v2','kinora.active_profile.v1'].map(k=>[k,localStorage.getItem(k)])))
 const start=await saved()
 const picker=page.getByLabel('Test environment')
 const backdrop=page.locator('.material-lab-backdrop')
 const section=page.locator('section.material-lab-environment')
 assert.deepEqual(await picker.locator('option').evaluateAll(nodes=>nodes.map(el=>el.value)),cases)
 const pause=page.getByRole('button',{name:'Pause environment motion',exact:true})
 const resume=page.getByRole('button',{name:'Resume environment motion',exact:true})
 if(await pause.isVisible()) await pause.click()
 const clipShot=async (name, area=section)=>{
   const rect=await area.evaluate(el=>{el.scrollIntoView({block:'start',behavior:'instant'});const r=el.getBoundingClientRect();return {x:Math.ceil(Math.max(0,r.left+2)),y:Math.ceil(Math.max(0,r.top+2)),width:Math.floor(Math.min(r.width-4,innerWidth-r.left-4)),height:Math.floor(Math.min(r.height-4,innerHeight-Math.max(0,r.top)-4,440))}})
   assert.ok(rect.width>30&&rect.height>30)
   const pic=await page.screenshot({clip:rect})
   if(name) await writeFile(path.join(out,name+'.png'),pic)
   return sha(pic)
 }
 const style=()=>backdrop.evaluate(el=>{const s=getComputedStyle(el);return {image:s.backgroundImage,background:s.backgroundColor,transform:s.transform,animation:s.animationName}})
 for(const id of cases){
   await picker.selectOption(id)
   assert.match(await section.getAttribute('data-lab-scenario'),new RegExp('^'+id+'-'))
   const st=await style()
   assert.equal(st.animation,'none')
   if(id==='artwork'||id.endsWith('-room')){
    const paths=[...st.image.matchAll(/url\(["']?([^"')]+)["']?\)/g)].map(m=>m[1])
    assert.ok(paths.length>=1,id+' has an actual asset')
    for(const asset of paths){
     const im=await page.evaluate(async src=>{const i=new Image();i.src=src;await i.decode();return {w:i.naturalWidth,h:i.naturalHeight,path:new URL(src,location.href).pathname}},asset)
     assert.ok(im.w>100&&im.h>100);report.cases.push({id,asset:im})
    }
   }
   assert.equal(await section.locator('[data-lab-state="resting"][data-lab-variant="baseline"]').count(),2)
   assert.equal(await section.locator('[data-lab-state="resting"][data-lab-variant="candidate"]').count(),2)
   report.cases.push({id,style:st,raster:await clipShot(id)})
 }
 assert.ok(new Set(report.cases.filter(x=>x.raster).map(x=>x.raster)).size>=12)
 const nested=section.locator('[data-material-surface="sidebar"]').filter({hasText:'Navigation surface'})
 assert.equal(await nested.locator('[data-material-surface="popover"]').count(),1)
 assert.ok(await nested.locator('[data-material-surface="popover"]').isVisible())
 report.nested={roles:['sidebar','popover'],raster:await clipShot('nested-sidebar-popover',nested)}
 await picker.selectOption('amber-room')
 const tone=page.getByLabel('Artwork color')
 const before=await section.evaluate(el=>getComputedStyle(el).getPropertyValue('--lab-art-tone'))
 await tone.selectOption('warn')
 const after=await section.evaluate(el=>getComputedStyle(el).getPropertyValue('--lab-art-tone'))
 assert.notEqual(before,after)
 report.artTone={before,after,raster:await clipShot('inherited-warn-tone')}
 await resume.click()
 await section.evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}))
 const first=await style()
 assert.notEqual(first.animation,'none')
 const f1=await clipShot('motion-start')
 await page.waitForTimeout(650)
 const second=await style()
 const f2=await clipShot('motion-next-frame')
 assert.notEqual(first.transform,second.transform)
 assert.notEqual(f1,f2)
 await pause.click()
 await page.waitForTimeout(350)
 const pausedStart=await style()
 const pausedCapture=await clipShot('motion-paused')
 await page.waitForTimeout(350)
 const pausedEnd=await style()
 assert.equal(pausedEnd.animation,'none')
 assert.deepEqual(pausedStart,pausedEnd,'the backdrop itself must stop changing, irrespective of other interactive states')
 report.motion={first,second,frames:[f1,f2],pausedBackdropStable:true,pausedCapture}
 await picker.selectOption('video')
 const v=section.locator('video.material-lab-video')
 await v.waitFor()
 assert.equal(await v.count(),1)
 assert.equal(await v.evaluate(e=>e.paused&&e.muted&&e.loop&&e.playsInline),true)
 assert.equal((await style()).animation,'none')
 const hit=async e=>width===390?e.tap():e.press('Enter')
 const playing=()=>page.waitForFunction(()=>{const e=document.querySelector('video.material-lab-video');return e&&!e.paused&&e.readyState>=2&&e.videoWidth>0&&e.getVideoPlaybackQuality().totalVideoFrames>=3})
 await hit(resume)
 await playing()
 const sample=()=>v.evaluate(e=>{
  const c=document.createElement('canvas');c.width=64;c.height=36
  const ctx=c.getContext('2d');ctx.drawImage(e,0,0,64,36)
  return {time:e.currentTime,frames:e.getVideoPlaybackQuality().totalVideoFrames,pixels:[...ctx.getImageData(0,0,64,36).data],w:e.videoWidth,h:e.videoHeight,src:e.currentSrc}
 })
 const beforeVideo=await sample()
 const shot1=await clipShot('decoded-video-a')
 await page.waitForFunction(n=>document.querySelector('video.material-lab-video')?.getVideoPlaybackQuality().totalVideoFrames>n+3,beforeVideo.frames)
 const afterVideo=await sample()
 const shot2=await clipShot('decoded-video-b')
 assert.notDeepEqual(beforeVideo.pixels,afterVideo.pixels)
 assert.notEqual(beforeVideo.time,afterVideo.time)
 assert.notEqual(shot1,shot2)
 assert.equal(new URL(afterVideo.src).origin,origin.origin)
 assert.match(afterVideo.src,/lab-motion-owned(?:-[A-Za-z0-9_-]+)?\.webm(?:\?|$)/)
 // The pinned clip has coded 340x180 pixels, sample aspect ratio 353:340.
 assert.deepEqual([afterVideo.w,afterVideo.h],[353,180])
 await section.getByRole('status').filter({hasText:'Playing silent local video.'}).waitFor()
 await hit(pause)
 const stable=async()=>{
  await page.waitForFunction(()=>document.querySelector('video.material-lab-video')?.paused)
  const time=await v.evaluate(e=>e.currentTime)
  await page.waitForTimeout(350)
  assert.ok(Math.abs((await v.evaluate(e=>e.currentTime))-time)<.03)
 }
 await stable()
 await hit(resume);await playing()
 await page.emulateMedia({reducedMotion:'reduce'});await stable()
 assert.equal((await style()).animation,'none')
 await page.getByText('Motion limited by application or system accessibility settings.',{exact:true}).waitFor()
 await clipShot('video-reduced-motion')
 await page.emulateMedia({reducedMotion:'no-preference'});await playing()
 await v.evaluate(e=>{window.qa141FormerVideo=e})
 await picker.selectOption('graphite')
 assert.equal(await v.count(),0)
 assert.equal(await page.evaluate(()=>window.qa141FormerVideo.paused),true)
 report.video={src:afterVideo.src,dimensions:[afterVideo.w,afterVideo.h],time:[beforeVideo.time,afterVideo.time],frames:[beforeVideo.frames,afterVideo.frames],frameRaster:[shot1,shot2],pause:true,reducedMotion:true,environmentCleanup:true}
 // Independent profile-policy and local-asset failure replays, no mocked decoder.
 await picker.selectOption('video');await playing()
 await v.evaluate(e=>{window.qa141FormerVideo=e})
 const destination=page.getByRole('link',{name:'Settings',exact:true})
 if(!await destination.isVisible())await page.getByRole('button',{name:'Open menu',exact:true}).click()
 await destination.click();await page.waitForURL(u=>u.pathname.startsWith('/settings'))
 // URL changes before React commits the new route. Require the prior element
 // to be detached and actually paused, not merely a new location.
 await page.waitForFunction(()=>window.qa141FormerVideo?.paused&&!window.qa141FormerVideo.isConnected)
 assert.equal(await v.count(),0)
 report.video.routeCleanup=true
 assert.deepEqual(await saved(),start,'Lab must not change saved preferences before explicit test mutation')
 await page.evaluate(()=>{const p=JSON.parse(localStorage.getItem('kinora.prefs.v2')||'{}');p.reduceMotion=true;localStorage.setItem('kinora.prefs.v2',JSON.stringify(p))})
 await page.goto(new URL('/dev/material-lab',origin).href)
 await picker.selectOption('video')
 const profilePolicyStart=await saved()
 await stable()
 await page.getByText('Motion limited by application or system accessibility settings.',{exact:true}).waitFor()
 assert.deepEqual(await saved(),profilePolicyStart,'Lab must not change reduced-motion profile settings')
 report.video.profileReducedMotion=true
 // Restore only authored test preference before checking original no-write assertion.
 await page.evaluate(saved=>{for(const [key,value] of Object.entries(saved))if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,value)},start)
 await page.route('**/lab-motion-owned*.webm*',r=>r.request().resourceType()==='media'?r.abort():r.continue())
 await page.goto(new URL('/dev/material-lab',origin).href)
 await picker.selectOption('video')
 await section.getByRole('status').filter({hasText:'Local video unavailable; showing still artwork.'}).waitFor()
 assert.equal(await v.evaluate(e=>e.paused&&getComputedStyle(e).visibility==='hidden'),true)
 assert.match((await style()).image,/low-orbit/)
 await clipShot('video-error-still-fallback')
 report.video.honestUnavailable=true
 assert.deepEqual(await saved(),start)
 assert.deepEqual(errors,[])
 assert.deepEqual(external,[])
 report.noSavedPreferenceWrites=true
 report.noExternalRequests=true
}finally{await c.close()}
}finally{
 await browser.close()
 await writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n')
}
