import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
const origin = new URL(process.env.KINORA_ORIGIN).origin
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const git = (args) => execFileSync('git',args,{encoding:'utf8'}).trim()
const head = git(['rev-parse','HEAD'])
assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA)
const paths = [
  'src/screens/Player.tsx',
  'src/components/PlayerControlHub.tsx',
  'src/components/PlayerControlHub.css',
  'src/data/refs.ts',
  'src/lib/mediaServer/jellyfin.ts',
  'src/lib/playback.ts',
  'scripts/e2e/fixtures/author-playback-track-attempt.sh',
]
const anchors = Object.fromEntries(paths.map(file=>[file,git(['rev-parse',head+':'+file])]))
const sha = x => createHash('sha256').update(x).digest('hex')
const out = path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
const fixture = path.resolve(process.env.KINORA_065_HLS_DIR)
const req = createRequire(process.env.PW_REQUIRE)
const { chromium } = req('playwright-core')
const bundle = process.env.KINORA_CHROMIUM ? null : req('@sparticuz/chromium')
const chrome = bundle?.default ?? bundle
await mkdir(out,{recursive:true})
const entry = await fetch(origin+'/')
assert.ok(entry.ok)
const servedIndex = sha(Buffer.from(await entry.arrayBuffer()))
const distIndex = sha(await readFile(path.resolve(process.env.KINORA_065_DIST_INDEX ?? 'dist/index.html')))
assert.equal(servedIndex,distIndex,'The loopback page must serve the actual exact compiled artifact')
const receipts = { head, reviewedSourceAnchors:anchors, sourceDiff:sha(execFileSync('git',['diff','--binary','HEAD','--','src','index.html','package*.json','vite.config.*'])), index:servedIndex, authored:{}, records:[], failures:[] }
const files = new Map()
for (const file of (await readdir(fixture)).sort()){
  if(!/^A-(master|video|english|german)(-init|-\d+)?\.(m3u8|mp4|m4s)$/.test(file)) continue
  files.set(file,await readFile(path.join(fixture,file)))
}
for(const file of ['A-master.m3u8','A-video.m3u8','A-english.m3u8','A-german.m3u8','A-video-init.mp4','A-english-init.mp4','A-german-init.mp4','A-video-10.m4s'])assert.ok(files.get(file)?.length,file)
const input = files.get('A-master.m3u8').toString('utf8')
assert.equal(input.split('#EXT-X-STREAM-INF:').length,2)
files.set('A-master.m3u8', Buffer.from(input.replace('#EXT-X-STREAM-INF:', '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="owned-sub",NAME="Owned captions",LANGUAGE="en",DEFAULT=NO,AUTOSELECT=YES,FORCED=NO,URI="A-caption.m3u8"\n#EXT-X-STREAM-INF:').replace(',AUDIO="owned-a"', ',AUDIO="owned-a",SUBTITLES="owned-sub"')))
const cue = 'C19 owned northern berth'
files.set('A-caption.m3u8',Buffer.from('#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:44\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:44.0,\nA-caption.vtt\n#EXT-X-ENDLIST\n'))
files.set('A-caption.vtt',Buffer.from('WEBVTT\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:0\n\n00:00:02.000 --> 00:00:42.000\n'+cue+'\n'))
for(const [name,bytes] of files)receipts.authored[name]=sha(bytes)
const title='Owned C19 Chapter Signal'
const id='c19-motion'
const server='owned-c19'
const base='/__kinora065'
const routeId='ms:'+server+':'+id
const watch='/watch/movie:'+routeId
const detail='/movies/'+encodeURIComponent(routeId)
const available = [[1440,900,'normal'],[390,844,'denied'],[1440,900,'chapter-held'],[390,844,'chapter-held']]
const proofScenes = available.filter(([w,,s])=>{
  if(process.env.KINORA_065_WIDTH&&w!==Number(process.env.KINORA_065_WIDTH))return false
  return process.env.KINORA_065_SCENE ? s===process.env.KINORA_065_SCENE : (s!=='chapter-held'||w===1440)
})
const holdExpectation = process.env.KINORA_065_CHAPTER_EXPECT ?? 'currently-unavailable'
assert.ok(['observe','currently-unavailable','enabled-no-op'].includes(holdExpectation))
assert.ok(proofScenes.length)
const launch=async()=>chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await chrome.executablePath(),args:chrome?.args,headless:true})
try{
 for(const [w,h,scenario] of proofScenes){
  const blocked=scenario==='denied', chapterHeld=scenario==='chapter-held', touch=w===390
  let releaseManifest, observeManifest
  const manifestArrived = new Promise(resolve=>{observeManifest=resolve})
  const manifestRelease = new Promise(resolve=>{releaseManifest=resolve})
  const browser=await launch()
  const ctx=await browser.newContext({viewport:{width:w,height:h},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  const p=await ctx.newPage()
  p.setDefaultTimeout(12000)
  const phases=[],requests=[],faults=[],unexpected=[],replies=[]
  const save=name=>p.screenshot({path:path.join(out,w+'-'+scenario+'-'+name+'.png'),animations:'disabled'})
  const hit=l=>touch?l.tap():l.click()
  p.on('pageerror',e=>faults.push(e.message))
  const state=()=>p.evaluate(()=> {
    const x=window.c19decoder, v=x.video
    return { t:v.currentTime,paused:v.paused,rate:v.playbackRate,volume:v.volume,muted:v.muted,frames:v.getVideoPlaybackQuality().totalVideoFrames,same:v.isConnected&&v.currentSrc===x.src,events:x.events.slice(),fullscreen:document.fullscreenElement===document.documentElement,pip:document.pictureInPictureElement===v,enabled:{fullscreen:document.fullscreenEnabled,pip:document.pictureInPictureEnabled,hasPip:typeof v.requestPictureInPicture==='function'} }
  })
  const measure=async label=>{const result=await state();assert.ok(result.same,label);phases.push({label,...result});return result}
  try{
   await ctx.route('**/*',async r=>{
    const url=new URL(r.request().url())
    if(url.protocol==='data:'||url.href.startsWith('blob:'+origin+'/'))return r.continue()
    if(url.origin!==origin)return r.abort()
    if(blocked&&r.request().isNavigationRequest()){
     const res=await r.fetch({maxRedirects:0})
     return r.fulfill({response:res,headers:{...res.headers(),'permissions-policy':'fullscreen=(), picture-in-picture=()'}})
    }
    if(!url.pathname.startsWith(base+'/')) return r.continue()
    const leaf=url.pathname.slice(base.length+1), method=r.request().method()
    requests.push({leaf,method})
    if(leaf==='Items/'+id+'/PlaybackInfo'&&method==='POST'){
     replies.push(JSON.parse(r.request().postData()))
     return r.fulfill({json:{PlaySessionId:'c19-authored-session',MediaSources:[{Id:'c19-authored-motion',SupportsDirectPlay:false,TranscodingUrl:'/A-master.m3u8'}]}})
    }
    if((/^Sessions\/Playing(?:\/(?:Progress|Stopped))?$/.test(leaf)&&method==='POST')||(leaf==='Videos/ActiveEncodings'&&method==='DELETE'))return r.fulfill({status:204})
    const body=files.get(leaf)
    if(!body){unexpected.push(leaf);return r.fulfill({status:404})}
    if(chapterHeld&&leaf==='A-master.m3u8'){
      observeManifest()
      await manifestRelease
    }
    const contentType=leaf.endsWith('.m3u8')?'application/vnd.apple.mpegurl':leaf.endsWith('.vtt')?'text/vtt':'video/mp4'
    return r.fulfill({body,contentType,headers:{'cache-control':'no-store'}})
   })
   await ctx.addInitScript(({origin,title,id,server,base,blocked})=>{
    const put=(k,v)=>localStorage.setItem(k,JSON.stringify(v))
    const version='0.6.2'
    localStorage.setItem('kinora.version.v1',version)
    put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:['films'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
    put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
    put('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',layoutMode:'standard',refreshSchedule:'manual',subtitles:false,soundFeedback:false,keepHistory:false,audioLanguage:'en'})
    put('kinora.media_servers.v1',[{id:server,serverType:'jellyfin',name:'Owned C19 Fixture',url:origin+base,userId:'owned-local',authToken:'',lastConnected:new Date().toISOString(),libraries:[{id:'owned-films',name:'Owned Films',kind:'movies',enabled:true}]}])
    put('kinora.media_server_items.v1',{[server]:[{id,serverId:server,serverType:'jellyfin',libraryId:'owned-films',kind:'movie',title,year:2026,durationMs:44000,width:640,height:360,streamUrl:origin+base+'/A-master.m3u8',chapters:blocked?undefined:[{title:'Opening Signal',startSec:0},{title:'Harbour Approach',startSec:12},{title:'Berth Arrival',startSec:24}]}]})
   },{origin,title,id,server,base,blocked})
   await p.goto(origin+detail,{waitUntil:'domcontentloaded'})
   await p.getByRole('heading',{name:title,exact:true}).waitFor()
   const mse=await p.evaluate(()=>typeof MediaSource!=='undefined' &&
    MediaSource.isTypeSupported('video/mp4; codecs="avc1.42c01e"') &&
    MediaSource.isTypeSupported('audio/mp4; codecs="mp4a.40.2"'))
   assert.equal(mse,true,'This browser lacks the owned H.264/AAC MSE format; use a supported build, not a pass')
   await hit(p.locator('.detail-actions').getByRole('link',{name:'Play',exact:true}))
   await p.waitForURL(u=>decodeURIComponent(u.pathname)===watch)
   const dock=p.getByTestId('player-control-dock'),hub=p.getByTestId('player-control-hub')
   const reveal=async()=>{
    const stage=p.locator('.player')
    await stage.waitFor()
    if(!(await stage.evaluate(e=>e.classList.contains('controls-hidden'))))return
    const {width,height}=p.viewportSize()
    if(touch)await stage.tap({position:{x:Math.floor(width/2),y:Math.floor(height/2)}})
    else{await p.mouse.move(width/2,height/2);await p.mouse.move(width/2+2,height/2)}
    await p.waitForFunction(()=>!document.querySelector('.player')?.classList.contains('controls-hidden'))
   }
   const category=async name=>{
    const button=p.getByTestId('player-control-hub-btn')
    if(!(await hub.isVisible())){await reveal();await hit(button)}
    const back=hub.getByTestId('pch-back-btn')
    if(await back.isVisible())await hit(back)
    await hit(hub.getByTestId('pch-cat-'+name))
    return hub.getByTestId('pch-sub-'+name)
   }
   const closeHub=async()=>{await hit(hub.getByRole('button',{name:'Close Playback Control Hub',exact:true}));await hub.waitFor({state:'hidden'})}
   if(chapterHeld){
    await Promise.race([manifestArrived,p.waitForResponse(r=>r.url().endsWith('/A-master.m3u8'),{timeout:10000}).then(()=>{throw Error('Manifest advanced without the intended held checkpoint')})])
    const playback=await category('playback')
    const heldButton=playback.getByRole('button',{name:/^Berth Arrival/})
    await heldButton.waitFor()
    const pending=()=>p.locator('.pip-dock-container video').evaluate(v=>({seekable:v.seekable.length,time:v.currentTime,frames:v.getVideoPlaybackQuality().totalVideoFrames}))
    assert.deepEqual(await pending(),{seekable:0,time:0,frames:0})
    const enabled=await heldButton.isEnabled()
    if(holdExpectation==='currently-unavailable'){
     assert.equal(enabled,false,'Chapter metadata is not an available seek action without a media window')
     await playback.getByText(/Chapter times are available.*does not currently support seeking/i).waitFor()
    }else if(holdExpectation==='enabled-no-op'){
     assert.equal(enabled,true,'Require an actual apparently actionable chapter before treating as baseline regression')
    }
    if(enabled)await hit(heldButton)
    assert.deepEqual(await pending(),{seekable:0,time:0,frames:0})
    assert.equal(await dock.getByTestId('vod-dual-timeline').count(),0,'Player itself has not exposed a seek timeline')
    phases.push({label:'real-chapters-with-held-media',enabled})
    await save('chapter-held-before-seekability')
    releaseManifest()
   }
   await p.waitForFunction(()=>Array.from(document.querySelectorAll('video')).some(v=>v.videoWidth===640&&v.videoHeight===360&&!v.paused&&v.currentTime>.7&&v.getVideoPlaybackQuality().totalVideoFrames>5))
   await p.evaluate(()=>{
    const video=Array.from(document.querySelectorAll('video')).find(v=>v.videoWidth===640&&v.videoHeight===360&&v.currentTime>.7&&!v.paused)
    const x=window.c19decoder={video,src:video.currentSrc,events:[]}
    for(const name of ['seeking','seeked','ratechange','play','pause','emptied','enterpictureinpicture','leavepictureinpicture']) video.addEventListener(name,()=>x.events.push(name))
   })
   const initial=await measure('advance-owned-source')
   if(chapterHeld){
    // The same drawer remains active while real media takes ownership; no reopen hides lost context.
    const chapter=hub.getByTestId('pch-sub-playback').getByRole('button',{name:/^Berth Arrival/})
    await p.waitForFunction(()=>[...document.querySelectorAll('[data-testid="pch-sub-playback"] button')].some(b=>b.textContent.includes('Berth Arrival')&&!b.disabled))
    await hit(chapter)
    await p.waitForFunction(()=>window.c19decoder.events.includes('seeked')&&Math.abs(window.c19decoder.video.currentTime-24)<2)
    await measure('same-hub-real-seek-after-release')
    assert.equal(requests.filter(x=>x.leaf==='Items/'+id+'/PlaybackInfo').length,1)
    assert.equal(requests.filter(x=>x.leaf==='A-master.m3u8').length,1)
    assert.deepEqual(unexpected,[])
    assert.deepEqual(faults,[])
    await save('chapter-available-after-release')
    receipts.records.push({width:w,scenario,initial,phases,requests})
    continue
   }
   await reveal()
   const timeline=dock.getByTestId('vod-dual-timeline'),seek=timeline.getByRole('slider',{name:'Resume point',exact:true})
   await seek.waitFor()
   const maximum=Number(await seek.getAttribute('max'))
   assert.ok(maximum>=42&&maximum<=45,'Use decoded 44-second local stream, not a guessed catalogue length')
   const rect=await seek.boundingBox()
   assert.ok(rect&&rect.width>150)
   const x=Math.round(rect.x+rect.width*15/maximum), y=Math.round(rect.y+rect.height/2)
   if(!blocked){
    assert.equal(await timeline.locator('.chapter-tick-mark').count(),2)
    await p.mouse.move(x,y)
    await timeline.locator('.scrub-hover-tip').filter({hasText:/Harbour Approach · 0:1[4-6]/}).waitFor({state:'visible'})
    const preview=await measure('hover-is-not-a-seek')
    assert.equal(preview.events.filter(e=>e==='seeking').length,0)
    assert.equal(await timeline.locator('.scrub-hover-preview img').count(),0,'No storyboard was supplied; only time/chapter, not an invented frame')
    await save('timeline-hover')
   }else assert.equal(await timeline.locator('.chapter-tick-mark').count(),0,'No caller-supplied chapters, no fabricated marks')
   if(touch)await p.touchscreen.tap(x,y)
   else await p.mouse.click(x,y)
   await p.waitForFunction(()=>{const x=window.c19decoder;return x.events.includes('seeked')&&x.video.currentTime>=13&&x.video.currentTime<=19})
   await measure('actual-scrub-seek')
   if(!blocked){
    const playback=await category('playback')
    await hit(playback.getByRole('button',{name:/^Berth Arrival/}))
    await p.waitForFunction(()=>Math.abs(window.c19decoder.video.currentTime-24)<2)
    await measure('chapter-real-seek')
    await hit(playback.getByRole('button',{name:'1.5x',exact:true}))
    await p.waitForFunction(()=>window.c19decoder.video.playbackRate===1.5&&window.c19decoder.events.includes('ratechange'))
    const faster=await measure('rate-1.5')
    await p.waitForFunction(t=>window.c19decoder.video.currentTime>t+.8,faster.t)
    const after=await measure('rate-advances')
    assert.ok(after.frames>faster.frames)
    await hit(playback.getByRole('button',{name:'1x',exact:true}))
    await p.waitForFunction(()=>window.c19decoder.video.playbackRate===1)
    await closeHub()
    await reveal()
    const vol=dock.getByRole('slider',{name:'Volume',exact:true})
    const vb=await vol.boundingBox();assert.ok(vb)
    await vol.click({position:{x:Math.floor(vb.width*.4),y:Math.floor(vb.height/2)}})
    await p.waitForFunction(()=>window.c19decoder.video.volume>=.30&&window.c19decoder.video.volume<=.50)
    await measure('actual-volume')
    const audio=await category('audio')
    assert.ok(requests.some(r=>r.leaf==='A-english.m3u8'),'Default switched neither source nor language')
    const german=audio.getByRole('button',{name:'Owned A German',exact:true})
    await Promise.all([
     p.waitForResponse(r=>r.url().includes('/A-german-')&&r.url().includes('.m4s')&&r.ok(),{timeout:12000}),
     hit(german),
    ])
    await p.waitForFunction(()=>window.c19decoder.video.readyState>=2)
    assert.match(await german.getAttribute('class'),/\bis-active\b/)
    await measure('selected-real-alternate-rendition')
    const sub=await category('subtitles')
    await hit(sub.getByRole('button',{name:'Owned captions',exact:true}))
    await p.waitForFunction(cue=>Array.from(window.c19decoder.video.textTracks).some(t=>t.mode==='showing'&&Array.from(t.activeCues??[]).some(c=>c.text===cue)),cue)
    await measure('real-hls-subtitle-selected')
    await save('actual-caption')
    await hit(sub.getByRole('button',{name:'Off',exact:true}))
    await p.waitForFunction(()=>!Array.from(window.c19decoder.video.textTracks).some(t=>t.mode==='showing'&&t.activeCues?.length))
    await measure('real-hls-subtitle-off')
    await closeHub()
    await reveal()
    const resume=await seek.boundingBox()
    assert.ok(resume)
    await p.mouse.click(Math.round(resume.x+resume.width*.20),Math.round(resume.y+resume.height/2))
    await p.waitForFunction(()=>window.c19decoder.video.currentTime<13&&!window.c19decoder.video.seeking)
   }else{
    await reveal()
    const mute=dock.getByRole('button',{name:'Mute',exact:true})
    await hit(mute)
    await p.waitForFunction(()=>window.c19decoder.video.muted)
    await hit(dock.getByRole('button',{name:'Unmute',exact:true}))
    await p.waitForFunction(()=>!window.c19decoder.video.muted)
    await measure('touch-mute-unmute')
   }
   const caps=(await state()).enabled
   let display=await category('display')
   await hit(display.getByRole('button',{name:'Fullscreen (F)',exact:true}))
   if(blocked){
    assert.equal(caps.fullscreen,false,'Real document permission policy must deny fullscreen')
    await p.locator('.toasts .kinora-notice-message').filter({hasText:/^Full screen is not available in this window$/}).waitFor()
    assert.equal((await measure('fullscreen-denied-truth')).fullscreen,false)
   }else{
    assert.equal(caps.fullscreen,true,'Full permission browser must allow fullscreen in this run')
    await p.waitForFunction(()=>document.fullscreenElement===document.documentElement)
    await measure('actual-browser-fullscreen')
    await hit(display.getByRole('button',{name:'Exit Fullscreen',exact:true}))
    await p.waitForFunction(()=>document.fullscreenElement===null)
   }
   const pipBefore=await measure('pip-before')
   await hit(display.getByRole('button',{name:'Picture-in-Picture',exact:true}))
   await p.waitForFunction(()=>document.pictureInPictureElement===window.c19decoder.video||Boolean(document.querySelector('.pip-dock-container.is-docked')))
   if((await state()).pip){
    assert.equal(blocked,false)
    const floating=await measure('actual-browser-native-pip')
    assert.ok(floating.events.includes('enterpictureinpicture'))
    await hit(display.getByRole('button',{name:'Picture-in-Picture',exact:true}))
    await p.waitForFunction(()=>document.pictureInPictureElement===null&&window.c19decoder.events.includes('leavepictureinpicture'))
   }else{
    if(blocked)assert.equal(caps.pip,false,'Genuine Permissions-Policy PiP refusal; no monkeypatch')
    else assert.ok(caps.pip===false||caps.hasPip===false,'Advertised native capability with no real browser positive remains unverified; do not hide it behind fallback')
    await p.locator('.toasts .kinora-notice-message').filter({hasText:/^Minimised to floating dock$/}).waitFor()
    const mini=p.locator('.pip-dock-container.is-docked')
    await mini.waitFor()
    await p.waitForURL(u=>decodeURIComponent(u.pathname)===decodeURIComponent(detail))
    await p.waitForFunction(t=>window.c19decoder.video.currentTime>t+.3&&!window.c19decoder.video.paused,pipBefore.t)
    await measure('same-decoder-real-floating-dock')
    if(touch)await mini.tap({position:{x:10,y:10}})
    else await mini.hover()
    await p.waitForFunction(()=>{
      const e=document.querySelector('.pip-dock-container.is-docked .pip-dock-overlay')
      return e&&getComputedStyle(e).pointerEvents==='auto'&&Number(getComputedStyle(e).opacity)>.95
    })
    await hit(mini.getByRole('button',{name:'Expand to full player',exact:true}))
    await p.waitForURL(u=>decodeURIComponent(u.pathname)===watch)
    await measure('restored-exact-full-player')
   }
   await save('player-final')
   assert.equal(requests.filter(x=>x.leaf==='Items/'+id+'/PlaybackInfo').length,1,'All actions use one original playback admission')
   assert.equal(requests.filter(x=>x.leaf==='A-master.m3u8').length,1)
   assert.ok(replies[0]?.DeviceProfile?.MaxStreamingBitrate>0)
   const last=await measure('final-same-media-owner')
   assert.ok(last.frames>initial.frames&&!last.events.includes('emptied'))
   assert.deepEqual(faults,[])
   assert.deepEqual(unexpected,[])
   receipts.records.push({width:w,scenario,initial,phases,requests})
  }catch(error){
   await save('failed').catch(()=>{})
   receipts.failures.push({width:w,scenario,error:error.stack,phases,requests,faults,unexpected})
  }finally{releaseManifest();await browser.close()}
 }
}finally{
 await writeFile(path.join(out,'065-c19-actual-controls.json'),JSON.stringify(receipts,null,2)+'\n')
}
assert.deepEqual(receipts.failures,[])
console.log(JSON.stringify(receipts))
