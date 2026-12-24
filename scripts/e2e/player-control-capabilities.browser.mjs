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
  'src/screens/Player.css',
  'src/styles/presentation.css',
  'src/lib/geometry.ts',
  'src/components/PlayerControlHub.tsx',
  'src/components/PlayerControlHub.css',
  'src/data/refs.ts',
  'src/lib/mediaServer/jellyfin.ts',
  'src/lib/playback.ts',
  'src/lib/audioEnhancer.ts',
  'src/state/playbackContext.tsx',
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
const b06Position = process.env.KINORA_078_POSITION === '1'
const qualityTiming = process.env.KINORA_065_SCENE === 'd11-quality-timing'
assert.ok(!b06Position || qualityTiming,'B06 position piggybacks the bounded authored caption scene only')
const files = new Map()
for (const file of (await readdir(fixture)).sort()){
  if(!/^A-(master|video|english|german)(-init|-\d+)?\.(m3u8|mp4|m4s)$/.test(file) &&
     !(qualityTiming && /^B-video(-init|-\d+)?\.(m3u8|mp4|m4s)$/.test(file))) continue
  files.set(file,await readFile(path.join(fixture,file)))
}
for(const file of ['A-master.m3u8','A-video.m3u8','A-english.m3u8','A-german.m3u8','A-video-init.mp4','A-english-init.mp4','A-german-init.mp4','A-video-10.m4s'])assert.ok(files.get(file)?.length,file)
const input = files.get('A-master.m3u8').toString('utf8')
assert.equal(input.split('#EXT-X-STREAM-INF:').length,2)
files.set('A-master.m3u8', Buffer.from(input.replace('#EXT-X-STREAM-INF:', '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="owned-sub",NAME="Owned captions",LANGUAGE="en",DEFAULT=NO,AUTOSELECT=YES,FORCED=NO,URI="A-caption.m3u8"\n#EXT-X-STREAM-INF:').replace(',AUDIO="owned-a"', ',AUDIO="owned-a",SUBTITLES="owned-sub"')))
if(qualityTiming){
 for(const file of ['B-video.m3u8','B-video-init.mp4','B-video-10.m4s'])assert.ok(files.get(file)?.length,file)
 const manifest=files.get('A-master.m3u8').toString('utf8')
 files.set('A-master.m3u8',Buffer.from(manifest+'#EXT-X-STREAM-INF:BANDWIDTH=700000,RESOLUTION=480x270,FRAME-RATE=24,CODECS="avc1.42c01e,mp4a.40.2",AUDIO="owned-a",SUBTITLES="owned-sub"\nB-video.m3u8\n'))
}
const cue = 'C19 owned northern berth'
files.set('A-caption.m3u8',Buffer.from('#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:44\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:44.0,\nA-caption.vtt\n#EXT-X-ENDLIST\n'))
files.set('A-caption.vtt',Buffer.from('WEBVTT\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:0\n\n00:00:02.000 --> 00:00:42.000\n'+cue+'\n'))
for(const [name,bytes] of files)receipts.authored[name]=sha(bytes)
const typeProbe=process.env.KINORA_154_PLAYER_TYPE
assert.ok(!typeProbe||['baseline','candidate'].includes(typeProbe))
const title=typeProbe?'The northern expedition · 航海者の記録 · البحث عن الضوء في البحر · A multilingual field journal':'Owned C19 Chapter Signal'
const id='c19-motion'
const server='owned-c19'
const base='/__kinora065'
const routeId='ms:'+server+':'+id
const watch='/watch/movie:'+routeId
const detail='/movies/'+encodeURIComponent(routeId)
const available = [[1440,900,'normal'],[390,844,'denied'],[1440,900,'chapter-held'],[390,844,'chapter-held'],[1440,900,'eq'],[390,844,'eq'],[1440,900,'d11-quality-timing'],[390,844,'d11-quality-timing']]
const eqExpectation = process.env.KINORA_078_EXPECT ?? 'candidate'
const fftMode = process.env.KINORA_078_FFT ?? 'off'
const checkLipSync = process.env.KINORA_078_LIP_SYNC === '1'
assert.ok(!checkLipSync||process.env.KINORA_065_SCENE==='eq','Lip sync is scoped to the measured audio graph')
assert.ok(['candidate','old-v394'].includes(eqExpectation))
assert.ok(['off','observe','required'].includes(fftMode))
const testGeometry=process.env.KINORA_155_CINEMATIC_GEOMETRY
assert.ok(!testGeometry||['baseline','candidate'].includes(testGeometry))
const geometryScenes=[[1440,900,'refined'],[1440,900,'rounded'],[390,844,'refined'],[390,844,'rounded'],[844,390,'refined'],[844,390,'rounded'],[1920,1080,'refined'],[1920,1080,'rounded']]
const typeScenes=[[1440,900,'base'],[1440,900,'large-roles'],[390,844,'base'],[390,844,'large-roles'],[1920,1080,'large-roles']]
const proofScenes = (typeProbe?typeScenes:testGeometry?geometryScenes:available).filter(([w,,s])=>{
  if(process.env.KINORA_065_WIDTH&&w!==Number(process.env.KINORA_065_WIDTH))return false
  if(testGeometry||typeProbe)return !process.env.KINORA_065_SCENE||s===process.env.KINORA_065_SCENE
  return process.env.KINORA_065_SCENE ? s===process.env.KINORA_065_SCENE : (s!=='eq'&&s!=='d11-quality-timing'&&(s!=='chapter-held'||w===1440))
})
const holdExpectation = process.env.KINORA_065_CHAPTER_EXPECT ?? 'currently-unavailable'
assert.ok(['observe','currently-unavailable','enabled-no-op'].includes(holdExpectation))
assert.ok(proofScenes.length)
const launch=async()=>chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await chrome.executablePath(),args:chrome?.args,headless:true})
try{
 for(const [w,h,scenario] of proofScenes){
  const blocked=scenario==='denied', chapterHeld=scenario==='chapter-held', touch=w===390||(Boolean(testGeometry)&&w===844)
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
  if(scenario==='eq')await ctx.addInitScript(() => {
   // Real objects and methods, recording observations only. Never set a gain,
   // replace media/decoder, mute audio, or change the rendered route.
   const sources = [], outgoing = new Map(), observers = new WeakMap()
   const sourceMethod = AudioContext.prototype.createMediaElementSource
   const nativeConnect = AudioNode.prototype.connect
   AudioContext.prototype.createMediaElementSource = function (...args) {
    const source = Reflect.apply(sourceMethod,this,args)
    sources.push({source,media:args[0]})
    return source
   }
   AudioNode.prototype.connect = function (...args) {
    const result = Reflect.apply(nativeConnect,this,args)
    if (args[0] instanceof AudioNode) {
     if (!outgoing.has(this)) outgoing.set(this,new Set())
     outgoing.get(this).add(args[0])
    }
    return result
   }
   window.b06ReadEq = (fft=false) => {
    const video = window.c19decoder?.video
    const owners = sources.filter(e=>e.media === video)
    if (!video || owners.length !== 1) return {owners:owners.length, total:sources.length, status:'waiting'}
    const nodeChain=[], seen=new Set(), entry=owners[0].source
    const ctx=entry.context, destination=ctx.destination
    let node=entry
    while(node && !seen.has(node)) {
     seen.add(node)
     nodeChain.push(node)
     if(node===destination)break
     const next=[...(outgoing.get(node)??[])]
     if(next.length!==1)return {owners:owners.length,total:sources.length,status:'unexpected-path',fanOut:next.length}
     node=next[0]
    }
    const allFilters=nodeChain.filter(n=>n instanceof BiquadFilterNode)
    const filterNodes=allFilters.filter(n=>[60,250,1000,4000,12000].includes(n.frequency.value)).sort((a,b)=>a.frequency.value-b.frequency.value)
    const terminal=nodeChain.at(-2)
    const base={
     owners:owners.length,total:sources.length,
     status:node===destination&&terminal instanceof GainNode&&filterNodes.length===5&&allFilters.length===6?'connected':'wrong-chain',
     context:ctx.state,sampleRate:ctx.sampleRate,
     frequencies:filterNodes.map(n=>n.frequency.value),gains:filterNodes.map(n=>n.gain.value),
     types:filterNodes.map(n=>n.type),terminalGain:terminal instanceof GainNode?terminal.gain.value:null,
     delayNodes:nodeChain.filter(n=>n instanceof DelayNode).map(n=>n.delayTime.value),
     videoTime:video.currentTime, audioNotMuted:!video.muted&&video.volume>0,
    }
    if(!fft||base.status!=='connected')return base
    // Extra read-only tap for the test, no outgoing observer connection. It is
    // deliberately not added to outgoing, which still proves the product path.
    try {
     let analyser=observers.get(terminal)
     if(!analyser) {
      analyser=ctx.createAnalyser()
      analyser.fftSize=16384
      analyser.smoothingTimeConstant=0
      Reflect.apply(nativeConnect,terminal,[analyser])
      observers.set(terminal,analyser)
     }
     const signal=new Float32Array(analyser.frequencyBinCount)
     analyser.getFloatFrequencyData(signal)
     const bandFrequencies=Float32Array.from(base.frequencies)
     const sum=new Float32Array(bandFrequencies.length)
     for(const filter of allFilters) {
      const magnitude=new Float32Array(bandFrequencies.length), phase=new Float32Array(bandFrequencies.length)
      filter.getFrequencyResponse(bandFrequencies,magnitude,phase)
      magnitude.forEach((v,i)=>{sum[i]+=20*Math.log10(v)})
     }
     return {...base,
      theoreticalDb:[...sum],
      toneDb:base.frequencies.map(hz=>{
       const bin=Math.round(hz/ctx.sampleRate*analyser.fftSize)
       const value=Math.max(...signal.slice(bin-2,bin+3))
       return Number.isFinite(value)?value:null
      }),
     }
    }catch(error){return {...base,observerError:String(error)}}
   }
  })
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
   await ctx.addInitScript(({origin,title,id,server,base,blocked,testGeometry,typeProbe,tv,b06Position})=>{
    if((testGeometry||typeProbe)&&localStorage.getItem('kinora.p155-fixture'))return
    if(testGeometry||typeProbe)localStorage.setItem('kinora.p155-fixture','1')
    const put=(k,v)=>localStorage.setItem(k,JSON.stringify(v))
    const version='0.6.2'
    localStorage.setItem('kinora.version.v1',version)
    put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:['films'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
    put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
    put('kinora.prefs.v2',{demoMode:false,viewMode:tv?'tv':'desktop',layoutMode:tv?'tv':'standard',refreshSchedule:'manual',subtitles:false,soundFeedback:false,keepHistory:false,audioLanguage:'en'})
    if(b06Position) put('kinora.feature_flags.v1',{dlnaCasting:true})
    put('kinora.media_servers.v1',[{id:server,serverType:'jellyfin',name:'Owned C19 Fixture',url:origin+base,userId:'owned-local',authToken:'',lastConnected:new Date().toISOString(),libraries:[{id:'owned-films',name:'Owned Films',kind:'movies',enabled:true}]}])
    put('kinora.media_server_items.v1',{[server]:[{id,serverId:server,serverType:'jellyfin',libraryId:'owned-films',kind:'movie',title,year:2026,durationMs:44000,width:640,height:360,streamUrl:origin+base+'/A-master.m3u8',chapters:blocked?undefined:[{title:'Opening Signal',startSec:0},{title:'Harbour Approach',startSec:12},{title:'Berth Arrival',startSec:24}]}]})
   },{origin,title,id,server,base,blocked,testGeometry,typeProbe,tv:w===1920,b06Position})
   if(testGeometry){
    await p.goto(origin+'/settings/appearance')
    const fine=p.locator('details.appearance-customize')
    const summary=fine.locator(':scope > summary[data-tour="appearance-fine-tune"]')
    await summary.waitFor()
    if(!await fine.evaluate(el=>el.open))await hit(summary)
    const select=p.getByLabel('Geometry preset',{exact:true})
    await select.waitFor()
    if(await select.inputValue()!==scenario){
     await select.selectOption(scenario)
     await hit(p.getByRole('button',{name:'Apply changes',exact:true}))
    }
    if(scenario==='rounded')await p.waitForFunction(()=>JSON.parse(localStorage.getItem('kinora.prefs.v2')??'{}').geometry?.preset==='rounded')
    assert.equal(await select.inputValue(),scenario)
   }
   if(typeProbe&&scenario==='large-roles'){
    await p.goto(origin+'/settings/appearance')
    const fine=p.locator('details.appearance-customize')
    const summary=fine.locator(':scope > summary[data-tour="appearance-fine-tune"]')
    await summary.waitFor()
    if(!await fine.evaluate(el=>el.open))await hit(summary)
    const typography=fine.locator('details.appearance-foundation-advanced').filter({has:p.getByText('Typography details',{exact:true})})
    if(!await typography.evaluate(el=>el.open))await hit(typography.locator(':scope > summary'))
    for(const label of ['Heading scale','Supporting text scale','Text line height'])await typography.getByRole('slider',{name:label,exact:true}).press('End')
    await typography.getByRole('combobox',{name:'Font weight',exact:true}).selectOption('strong')
    await hit(p.getByRole('button',{name:'Apply changes',exact:true}))
    await p.waitForFunction(()=>{
     const saved=JSON.parse(localStorage.getItem('kinora.prefs.v2')??'{}').typography
     return saved?.headingScale===130&&saved.supportingScale===150&&saved.weight==='strong'&&Math.abs(saved.lineHeight-1.8)<.001
    })
   }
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
   await p.waitForFunction(multi=>Array.from(document.querySelectorAll('video')).some(v=>(v.videoWidth===640&&v.videoHeight===360||multi&&v.videoWidth===480&&v.videoHeight===270)&&!v.paused&&v.currentTime>.7&&v.getVideoPlaybackQuality().totalVideoFrames>5),qualityTiming)
   await p.evaluate(multi=>{
    const video=Array.from(document.querySelectorAll('video')).find(v=>(v.videoWidth===640&&v.videoHeight===360||multi&&v.videoWidth===480&&v.videoHeight===270)&&v.currentTime>.7&&!v.paused)
    const x=window.c19decoder={video,src:video.currentSrc,events:[]}
    for(const name of ['seeking','seeked','ratechange','play','pause','emptied','enterpictureinpicture','leavepictureinpicture']) video.addEventListener(name,()=>x.events.push(name))
   },qualityTiming)
   const initial=await measure('advance-owned-source')
   if(qualityTiming){
    const visual=await category('video')
    const dims=()=>p.evaluate(()=>{const v=window.c19decoder.video;return {height:v.videoHeight,width:v.videoWidth,time:v.currentTime,frames:v.getVideoPlaybackQuality().totalVideoFrames}})
    const levels=[]
    await visual.getByRole('button',{name:'270p',exact:true}).waitFor()
    await visual.getByRole('button',{name:'360p',exact:true}).waitFor()
    const initialDims=await dims()
    for(const target of initialDims.height===360?[270,360]:[360,270]){
     const before=await dims()
     const named=visual.getByRole('button',{name:target+'p',exact:true})
     await hit(named)
     await named.and(visual.locator('button[aria-pressed="true"]')).waitFor()
     await p.waitForFunction(({target,before})=>{
      const v=window.c19decoder.video
      return v.isConnected&&!v.paused&&v.videoHeight===target&&v.getVideoPlaybackQuality().totalVideoFrames>before.frames
     },{target,before})
     assert.equal(await named.getAttribute('aria-pressed'),'true','manual choice stays authoritative after actual rendition decode')
     levels.push({requested:target,...await dims(),...await measure('decoded-quality-'+target)})
    }
    assert.ok(requests.some(r=>r.method==='GET'&&/^A-video-\d+\.m4s$/.test(r.leaf)))
    assert.ok(requests.some(r=>r.method==='GET'&&/^B-video-\d+\.m4s$/.test(r.leaf)))
    const submenu=await category('subtitles')
    const add= submenu.getByRole('button',{name:'+250ms',exact:true})
    const remove= submenu.getByRole('button',{name:'-250ms',exact:true})
    const raised=submenu.getByRole('group',{name:'Subtitle position',exact:true}).getByRole('button',{name:'Raised',exact:true})
    await hit(submenu.getByRole('button',{name:'Owned captions',exact:true}))
    await p.waitForFunction(text=>Array.from(window.c19decoder.video.textTracks).some(t=>t.mode==='showing'&&[...(t.activeCues??[])].some(c=>c.text===text)),cue)
    assert.equal(await add.isDisabled(),true,'engine-owned HLS captions are real but not retimed by the file tool')
    assert.equal(await remove.isDisabled(),true)
    if(b06Position)assert.equal(await raised.isDisabled(),true,'engine-owned caption placement is not exposed as supported')
    await hit(submenu.getByRole('button',{name:'Off',exact:true}))
    const choose=p.waitForEvent('filechooser')
    await hit(submenu.getByRole('button',{name:'Load .srt / .vtt File',exact:true}))
    const file=await choose
    const marker='D11 authored external timing boundary'
    const caption=Buffer.from('WEBVTT\n\n00:00:06.875 --> 00:00:08.750\n'+marker+'\n\n')
    receipts.authored.d11TimingCaption=sha(caption)
    await file.setFiles({name:'d11-owned-sync.vtt',mimeType:'text/vtt',buffer:caption})
    const read=()=>p.evaluate(text=>{
     const v=window.c19decoder.video, t=[...v.textTracks].find(t=>t.label==='d11-owned-sync')
     const cue=[...(t?.cues??[])].find(c=>c.text===text)
     return cue?{start:cue.startTime,end:cue.endTime,active:[...(t.activeCues??[])].some(c=>c.text===text),clock:v.currentTime,mode:t.mode,line:cue.line,snapToLines:cue.snapToLines,lineAlign:cue.lineAlign}:null
    },marker)
    await p.waitForFunction(()=>[...window.c19decoder.video.textTracks].some(t=>t.label==='d11-owned-sync'&&t.cues?.length&&t.mode==='showing'))
    const original=await read()
    if(b06Position){
     await submenu.getByRole('group',{name:'Loaded external captions',exact:true})
      .getByText('d11-owned-sync.vtt',{exact:true}).waitFor()
     assert.equal(await submenu.getByRole('button',{name:'Off',exact:true}).getAttribute('aria-pressed'),'false')
     assert.equal(await submenu.getByRole('button',{name:'Owned captions',exact:true}).getAttribute('aria-pressed'),'false')
    }
    assert.equal(original.start,6.875)
    assert.equal(original.end,8.75)
    assert.equal(await add.isEnabled(),true)
    await hit(add)
    await p.waitForFunction(()=>[...window.c19decoder.video.textTracks].some(t=>t.label==='d11-owned-sync'&&[...(t.cues??[])].some(c=>Math.abs(c.startTime-7.125)<.001)))
    const delayed=await read()
    assert.equal(delayed.end,9)
    await closeHub()
    await reveal()
    const control=dock.getByRole('group',{name:'Primary playback',exact:true})
    await hit(control.getByRole('button',{name:'Pause',exact:true}))
    await p.waitForFunction(()=>window.c19decoder.video.paused)
    const seek=dock.getByRole('slider',{name:'Resume point',exact:true})
    await seek.fill('7')
    await p.waitForFunction(()=>{const v=window.c19decoder.video;return !v.seeking&&Math.abs(v.currentTime-7)<.06})
    assert.equal((await read()).active,false,'the delayed real cue is absent at 7s')
    const resetSubmenu=await category('subtitles')
    await hit(resetSubmenu.getByRole('button',{name:'-250ms',exact:true}))
    await p.waitForFunction(text=>[...window.c19decoder.video.textTracks].some(t=>t.label==='d11-owned-sync'&&[...(t.activeCues??[])].some(c=>c.text===text&&Math.abs(c.startTime-6.875)<.001)),marker)
    const restored=await read()
    assert.equal(restored.end,8.75)
    assert.equal(restored.mode,'showing')
    assert.equal(restored.active,true,'same paused media point exposes the retimed cue only when its new interval covers it')
    await save('actual-external-timing')
    let position
    if(b06Position){
     const placement=resetSubmenu.getByRole('group',{name:'Subtitle position',exact:true})
     const preview=resetSubmenu.getByTestId('pch-subtitle-sample')
     const previewY=()=>preview.evaluate(el=>{
      const box=el.getBoundingClientRect(),parent=el.parentElement.getBoundingClientRect()
      return(box.top+box.height/2-parent.top)/parent.height
     })
     const automatic=await previewY()
     const owner=await p.evaluateHandle(text=>{
      const t=[...window.c19decoder.video.textTracks].find(t=>t.label==='d11-owned-sync')
      return [...(t?.activeCues??[])].find(c=>c.text===text)
     },marker)
     assert.ok(await owner.evaluate(c=>c instanceof VTTCue),'real active browser cue is the placement owner')
     await hit(placement.getByRole('button',{name:'Raised',exact:true}))
     await p.waitForFunction(text=>[...window.c19decoder.video.textTracks].some(t=>t.label==='d11-owned-sync'&&
      [...(t.activeCues??[])].some(c=>c.text===text&&c.line===68&&!c.snapToLines&&c.lineAlign==='center')),marker)
     assert.ok(await owner.evaluate((cue)=>{
      const t=[...window.c19decoder.video.textTracks].find(t=>t.label==='d11-owned-sync')
      return [...(t?.activeCues??[])].includes(cue)
     }), 'position changes the same showing cue without a track load or media event')
     const shifted=await read()
     const still=await p.evaluate(()=>{
      const video=window.c19decoder.video
      const stage=document.querySelector('.player')
      const style=getComputedStyle(video)
      return {hasArtwork:Boolean(stage.querySelector('.player-art')),paused:video.paused,
       ready:video.readyState,width:video.videoWidth,opacity:Number(style.opacity),visibility:style.visibility}
     })
     assert.ok(!still.hasArtwork && still.paused && still.ready>=2 && still.width>0 &&
       still.opacity===1 && still.visibility==='visible',JSON.stringify(still))
     assert.deepEqual([shifted.start,shifted.end],[restored.start,restored.end],'position must not change cue timing')
     assert.equal(shifted.clock,restored.clock,'unchanged paused decoder position')
     const raisedMove=await p.waitForFunction(base=>{
      const sample=document.querySelector('[data-testid="pch-subtitle-sample"]')
      if(!sample||sample.parentElement.dataset.placement!=='raised')return false
      const a=sample.getBoundingClientRect(),b=sample.parentElement.getBoundingClientRect()
      const center=(a.top+a.height/2-b.top)/b.height
      return center<base-.05 ? center : false
     },automatic)
     const raisedY=await raisedMove.jsonValue()
     assert.ok(raisedY<automatic-.05,'illustrative preview rises along with actual native cue placement')
     assert.equal(await placement.getByRole('button',{name:'Raised',exact:true}).getAttribute('aria-pressed'),'true')
     await save('actual-caption-raised-preview')
     await hit(placement.getByRole('button',{name:'Automatic',exact:true}))
     await p.waitForFunction(text=>[...window.c19decoder.video.textTracks].some(t=>t.label==='d11-owned-sync'&&[...(t.activeCues??[])].some(c=>c.text===text&&c.line==='auto')),marker)
     assert.equal(await owner.evaluate(c=>c.line), 'auto', 'Automatic restores the same browser cue position')
     await owner.dispose()
     const external=resetSubmenu.getByRole('group',{name:'Loaded external captions',exact:true})
     await hit(external.getByRole('button',{name:'Remove loaded file',exact:true}))
     await external.waitFor({state:'hidden'})
     await p.waitForFunction(text=>{
      const video=window.c19decoder.video
      return ![...video.querySelectorAll('track')].some(t=>t.label==='d11-owned-sync')&&
       ![...video.textTracks].some(t=>t.mode==='showing'&&[...(t.activeCues??[])].some(c=>c.text===text))
     },marker)
     assert.equal(await resetSubmenu.getByRole('button',{name:'Off',exact:true}).getAttribute('aria-pressed'),'true')
     assert.equal(await resetSubmenu.getByRole('button',{name:'+250ms',exact:true}).isDisabled(),true)
     assert.ok(await resetSubmenu.getByRole('button',{name:'Load .srt / .vtt File',exact:true})
      .evaluate(e=>e===document.activeElement),'focus returns to Load after its neighbouring remove control leaves')
     const removedClock=await p.evaluate(()=>window.c19decoder.video.currentTime)
     assert.equal(removedClock,restored.clock,'removal keeps the paused decoder position')
     const devices=await category('devices')
     await devices.getByText('Route unknown',{exact:true}).waitFor()
     await devices.getByText(/Receiver discovery is unavailable in this browser/i).waitFor()
     assert.equal(await devices.getByRole('button',{name:'Open Video Cast Targets',exact:true}).count(),0)
     await save('truthful-casting-capability')
     await closeHub()
     await reveal()
     await hit(p.getByRole('button',{name:'Cast to device',exact:true}))
     const castDialog=p.getByRole('dialog',{name:'Cast to Device',exact:true})
     await castDialog.getByText('Casting is unavailable in this browser',{exact:true}).waitFor()
     assert.equal(await castDialog.getByText(/Ready to cast:/).count(),0)
     await hit(castDialog.getByRole('button',{name:'Close casting menu',exact:true}))
     position={shifted,automatic,raisedY,still,removedClock,castInBrowser:'unavailable',activeAudioRoute:'unknown'}
    }
    assert.equal(requests.filter(x=>x.leaf==='Items/'+id+'/PlaybackInfo').length,1)
    assert.equal(requests.filter(x=>x.leaf==='A-master.m3u8').length,1)
    assert.deepEqual(faults,[])
    assert.deepEqual(unexpected,[])
    receipts.records.push({width:w,scenario,initial,levels,caption:{original,delayed,restored,position},final:await measure('retained-media'),requests})
    continue
   }
   if(typeProbe){
    await reveal()
    const name=p.getByRole('heading',{name:title,exact:true})
    await name.waitFor()
    const paint=await name.evaluate(el=>{
     const frame=el.closest('.player-header-capsule'), supporting=frame.querySelector('.player-heading-sub')
     const css=getComputedStyle(el), root=getComputedStyle(document.documentElement), rect=el.getBoundingClientRect()
     const normalizedFont=parseFloat(css.fontSize)/parseFloat(root.fontSize)
     const bounds=frame.getBoundingClientRect(), actions=frame.closest('.player-top').querySelector('.player-top-actions')?.getBoundingClientRect()
     return {normalizedFont,usedWeight:Number(css.fontWeight),lineHeight:parseFloat(css.lineHeight),fontSize:parseFloat(css.fontSize),
      headingToken:Number(root.getPropertyValue('--type-scale-heading')),weightToken:Number(root.getPropertyValue('--type-weight-heading')),
      supportingToken:Number(root.getPropertyValue('--type-scale-supporting')),
      supportingFont:supporting?parseFloat(getComputedStyle(supporting).fontSize)/parseFloat(root.fontSize):null,
      name:el.textContent, height:rect.height, width:rect.width, rect:rect.toJSON(),
      viewportWidth:innerWidth, pageWidth:document.documentElement.scrollWidth, frame:bounds.toJSON(),
      actions:actions?.toJSON()??null,
      lineClamp:css.webkitLineClamp, wrap:css.overflowWrap, independentLineToken:Number(root.getPropertyValue('--type-line-body'))}
    })
    phases.push({label:'154-type',paint})
    assert.equal(paint.name,title)
    if(scenario==='large-roles'){
     assert.equal(paint.headingToken,1.3);assert.equal(paint.supportingToken,1.5);assert.equal(paint.independentLineToken,1.8)
     if(typeProbe==='baseline')assert.ok(Math.abs(paint.normalizedFont-1.1)<.02,'baseline ignores the real Heading scale')
    }
    if(typeProbe==='candidate'){
     assert.ok(Math.abs(paint.normalizedFont-1.1*paint.headingToken)<.02)
     assert.equal(paint.usedWeight,paint.weightToken+100)
     if(paint.supportingFont!==null)assert.ok(Math.abs(paint.supportingFont-.875*paint.supportingToken)<.02)
     assert.ok(paint.width>40&&paint.frame.x>=0&&paint.frame.right<=w+.5&&paint.pageWidth<=w)
     assert.ok(paint.lineHeight>paint.fontSize)
     if(touch){
      assert.equal(paint.lineClamp,'2');assert.equal(paint.wrap,'anywhere')
      assert.ok(paint.height>=paint.lineHeight*1.8&&paint.height<=paint.lineHeight*2+.5)
      if(paint.actions&&paint.actions.width>0)assert.ok(paint.actions.y>=paint.frame.bottom-.5)
     }
    }
    await save('154-active-player-type')
    await p.waitForFunction(t=>window.c19decoder.video.currentTime>t+.3&&!window.c19decoder.video.paused,initial.t)
    const final=await measure('154-same-decoder')
    assert.ok(final.frames>=initial.frames&&!final.events.includes('emptied'))
    assert.deepEqual(faults,[])
    assert.deepEqual(unexpected,[])
    receipts.records.push({width:w,scenario,paint,initial,final})
    continue
   }
   if(testGeometry){
    await reveal()
    const primary=dock.locator('.dock-hero-play')
    const dockControl=p.getByTestId('player-control-hub-btn')
    const view=async()=>dock.evaluate(panel=>{
     const read=(el)=>{
      const r=el.getBoundingClientRect(),s=getComputedStyle(el)
      return {width:r.width,height:r.height,x:r.x,y:r.y,right:r.right,bottom:r.bottom,radius:parseFloat(s.borderTopLeftRadius)}
     }
     const tokens=getComputedStyle(document.documentElement),slider=panel.querySelector('.scrub input[type=range]')
     if(!slider)throw new Error('The actual VOD seek slider is required')
     const trackRule=[...document.styleSheets].flatMap(sheet=>Array.from(sheet.cssRules)).find(rule=>
      rule.selectorText==='.player .range::-webkit-slider-runnable-track')
     return {panel:read(panel),primary:read(panel.querySelector('.dock-hero-play')),seek:read(slider),
      token:parseFloat(tokens.getPropertyValue('--geometry-radius-player-dock')),
      declaredTrackRadius:trackRule?.style.borderTopLeftRadius,
      video:read(window.c19decoder.video),mode:document.documentElement.dataset.mode}
    })
    const ordinary=await view()
    assert.ok(ordinary.panel.x>=0&&ordinary.panel.y>=0&&ordinary.panel.right<=w+.5&&ordinary.panel.bottom<=h+.5,'real dock is fully in viewport')
    assert.ok(ordinary.primary.radius<ordinary.panel.radius,'main action is optically nested inside the more rounded dock')
    assert.equal(ordinary.declaredTrackRadius,'999px','loaded stylesheet retains intentional seek-pill geometry')
    assert.ok(ordinary.seek.width>44,'the visible real VOD slider remains usable')
    assert.equal(ordinary.mode,w===1920?'tv':'desktop')
    const expected=ordinary.token+(w===1920?6:w===844?-2:touch?0:4)
    if(testGeometry==='candidate'){
     assert.equal(ordinary.panel.radius,expected,'active dock radius uses actual resolved Player geometry and retained optical outset')
     if(touch)assert.ok(ordinary.primary.width>=43.9&&ordinary.primary.height>=43.9,'primary transport target stays at least 44×44 on touch')
    }else{
     if(scenario==='rounded')assert.notEqual(ordinary.panel.radius,expected,'historical fixed dock radius does not follow Rounded')
     if(touch)assert.ok(ordinary.primary.width<44||ordinary.primary.height<44,'baseline primary target was undersized')
    }
    await save('155-standard')
    if(process.env.KINORA_107_PLAYBACK_TOOLTIP==='1'){
     const cinema=dock.getByRole('button',{name:'Toggle Cinema Mode',exact:true})
     await p.mouse.move(1,1)
     await p.keyboard.press('Tab')
     await dockControl.focus()
     const readTip=control=>control.evaluate(el=>({
      keyboard:el.matches(':focus-visible'), content:getComputedStyle(el,'::after').content,
     }))
     const dockTip=await readTip(dockControl)
     assert.equal(dockTip.keyboard,true)
     assert.match(dockTip.content,/Control Centre/)
     await cinema.focus()
     const switched=await readTip(cinema)
     assert.equal(switched.keyboard,true)
     assert.match(switched.content,/Cinema Mode/)
     assert.doesNotMatch((await readTip(dockControl)).content,/Control Centre/)
     await dockControl.focus()
    }
    await hit(dockControl)
    await hub.waitFor()
    const menu=hub.getByTestId('pch-cat-playback')
    await menu.waitFor()
    const tileGeometry=control=>control.evaluate(el=>{
     const tile=el.getBoundingClientRect(), drawer=el.closest('.player-drawer').getBoundingClientRect()
     const centerX=tile.left+tile.width/2,centerY=tile.top+tile.height/2
     // A pill's corner is intentionally transparent; probe usable interior edges.
     const hits=[[centerX,tile.top+5],[centerX,tile.bottom-5],[tile.left+8,centerY],[tile.right-8,centerY]].map(([x,y])=>el.contains(document.elementFromPoint(x,y)))
     return {bounds:tile.toJSON(),outer:drawer.toJSON(),hits}
    })
    const verifyVisibleTarget=({bounds,outer,hits})=>{
     const geometry=JSON.stringify({bounds,outer,hits})
     assert.ok(bounds.width>=44&&bounds.height>=44,geometry)
     assert.ok(bounds.x>=outer.x-.5&&bounds.right<=outer.right+.5&&bounds.y>=outer.y-.5&&bounds.bottom<=outer.bottom+.5&&hits.every(Boolean),geometry)
    }
    // Short landscape must show a complete first choice without scrolling.
    // Later categories may scroll, but remain real reachable focus targets.
    if(w===844)verifyVisibleTarget(await tileGeometry(hub.locator('.pch-category-tile').first()))
    await p.keyboard.press('Tab')
    await menu.focus()
    const focus=await tileGeometry(menu)
    verifyVisibleTarget(focus)
    const outline=await menu.evaluate(el=>({focused:el.matches(':focus-visible'),width:parseFloat(getComputedStyle(el).outlineWidth)}))
    assert.ok(outline.focused&&outline.width>=2,'mounted hub navigation retains visible keyboard focus')
    await save('155-control-hub')
    await closeHub()
    await reveal()
    const stillPlaying=await measure('155-before-cinema')
    await hit(dock.getByRole('button',{name:'Toggle Cinema Mode',exact:true}))
    await p.waitForFunction(()=>document.querySelector('.player')?.classList.contains('is-cinema-mode'))
    const cinematic=await dock.evaluate(el=>({
     hidden:Number(getComputedStyle(el.closest('.player-bottom')).opacity)===0
      &&getComputedStyle(el.closest('.player-bottom')).pointerEvents==='none',
     player:el.closest('.player').classList.contains('force-dark'),
     stage:window.c19decoder.video.getBoundingClientRect().toJSON(),
    }))
    assert.equal(cinematic.hidden,true,'cinematic presentation keeps the transport chrome out of the video')
    assert.equal(cinematic.player,true,'cinema preserves its intentional dark media context')
    assert.ok(cinematic.stage.width>=ordinary.video.width-.5&&cinematic.stage.height>=ordinary.video.height-.5)
    await p.waitForFunction(t=>window.c19decoder.video.currentTime>t+.26&&!window.c19decoder.video.paused,stillPlaying.t)
    await save('155-cinema')
    await p.keyboard.press('Shift+h')
    await p.waitForFunction(()=>!document.querySelector('.player')?.classList.contains('is-cinema-mode'))
    await reveal()
    assert.equal(await primary.isVisible(),true)
    assert.equal((await view()).panel.radius,ordinary.panel.radius)
    const final=await measure('155-same-decoder')
    assert.ok(final.frames>initial.frames&&!final.events.includes('emptied'))
    assert.equal(requests.filter(x=>x.leaf==='Items/'+id+'/PlaybackInfo').length,1)
    assert.equal(requests.filter(x=>x.leaf==='A-master.m3u8').length,1)
    assert.deepEqual(faults,[])
    assert.deepEqual(unexpected,[])
    receipts.records.push({width:w,scenario,ordinary,focus,outline,cinematic,initial,final,phases})
    continue
   }
   if(scenario==='eq'){
    const hz=[60,250,1000,4000,12000]
    const labels=['60Hz','250Hz','1kHz','4kHz','12kHz']
    const want={Vocal:[-2,0,3,4,1],Bass:[6,3,0,0,-1],Treble:[-2,0,1,4,6],Flat:[0,0,0,0,0]}
    const oldVisible={Vocal:[-2,1,4,5,1],Bass:[6,3,0,0,1],Treble:[0,0,1,4,6],Flat:want.Flat}
    const old=eqExpectation==='old-v394'
    const comparisons=[]
    let audio=await category('audio')
    const scan=()=>p.evaluate(()=>{
     const inputs=[...document.querySelectorAll('[data-testid="pch-sub-audio"] .pch-eq-faders input[type=range]')]
     const buttons=[...document.querySelectorAll('[data-testid="pch-sub-audio"] .pch-eq-console button')]
     const text=document.querySelector('[data-testid="pch-sub-audio"]')?.textContent??''
     return {
      values:inputs.map(e=>Number(e.value)),labels:inputs.map(e=>e.getAttribute('aria-label')),
      claimedCurve:text.includes('Live Response Curve'),
      illustrative:text.includes('Requested band gains (illustrative, not measured)'),
      custom:text.includes('Equaliser: Custom'),
      active:buttons.filter(e=>e.classList.contains('is-active')).map(e=>e.textContent.trim()),
      pressed:buttons.filter(e=>e.getAttribute('aria-pressed')==='true').map(e=>e.textContent.trim()),
     }
    })
    const waitForGains=expected=>p.waitForFunction(expected=>{
     const reading=window.b06ReadEq()
     return reading.status==='connected'&&expected.every((v,i)=>reading.gains[i]===v)
    },expected)
    const graph=async (name,expected,captureFft=false)=>{
     await waitForGains(expected)
     if(captureFft&&fftMode!=='off'){
      await p.evaluate(()=>window.b06ReadEq(true))
      const stamp=(await state()).t
      await p.waitForFunction(t=>window.c19decoder.video.currentTime>=t+.38,stamp)
     }
     const reading=await p.evaluate(wantFft=>window.b06ReadEq(wantFft),captureFft&&fftMode!=='off')
     assert.deepEqual(reading.frequencies,hz,name)
     assert.deepEqual(reading.types,['lowshelf','peaking','peaking','peaking','highshelf'],name)
     assert.deepEqual(reading.gains,expected,name)
     assert.equal(reading.owners,1,name)
     assert.equal(reading.total,1,name)
     assert.equal(reading.context,'running',name)
     assert.equal(reading.terminalGain,1,name)
     assert.ok(reading.audioNotMuted,name)
     await measure(name)
     return reading
    }
    let lipSync
    if(checkLipSync){
     const delay=audio.getByRole('slider',{name:/Lip-Sync Delay/i})
     const waitDelay=ms=>p.waitForFunction(ms=>{
      const x=window.b06ReadEq()
      return x.status==='connected'&&x.owners===1&&x.delayNodes.length===1&&Math.abs(x.delayNodes[0]-ms/1000)<.0001?x:null
     },ms).then(h=>h.jsonValue())
     // A neutral graph may be suspended until a real DSP action. The same
     // audio source must then stay joined through DelayNode and destination.
     await delay.press('ArrowRight')
     const delayed=await waitDelay(25)
     assert.equal(await delay.inputValue(),'25')
     await delay.press('ArrowLeft')
     const reset=await waitDelay(0)
     assert.equal(await delay.inputValue(),'0')
     lipSync={delayed,reset}
     await measure('connected-lip-sync-applied-and-reset')
    }
    for(const name of ['Vocal','Bass','Treble','Flat']){
     await hit(audio.getByRole('button',{name,exact:true}))
     const reading=await graph('hub-'+name,want[name],true)
     const ui=await scan()
     assert.deepEqual(ui.values,old?oldVisible[name]:want[name],name)
     assert.deepEqual(ui.labels,labels.map(label=>label+' band gain'),name)
     assert.equal(ui.claimedCurve,old,name)
     assert.equal(ui.illustrative,!old,name)
     assert.deepEqual(ui.active,[name],name)
     assert.deepEqual(ui.pressed,old?[]:[name],name)
     comparisons.push({name,ui,reading})
    }
    await hit(audio.getByRole('button',{name:'Vocal',exact:true}))
    await waitForGains(want.Vocal)
    const prior=(await scan()).values
    const manual=audio.getByRole('slider',{name:'250Hz band gain',exact:true})
    // A trusted keyboard adjustment, also on the phone with keyboard input.
    await manual.press('ArrowUp')
    const after=await scan()
    assert.equal(Math.abs(after.values[1]-prior[1]),1,'A real one-step range action is required')
    const custom=old?[...oldVisible.Vocal]:[...want.Vocal]
    custom[1]=after.values[1]
    const customGraph=await graph('manual-250Hz',custom)
    assert.deepEqual(after.values,custom)
    assert.equal(after.custom,!old)
    assert.deepEqual(after.active,old?['Flat']:[])
    assert.deepEqual(after.pressed,[])
    comparisons.push({name:'manual',ui:after,reading:customGraph})
    await save('manual-graph-and-mode')

    await closeHub()
    const openOptions=async()=>{
     await reveal()
     const trigger=dock.getByRole('button',{name:'Playback options',exact:true})
     await hit(trigger)
     return dock.getByRole('group',{name:'Playback options',exact:true})
    }
    let options=await openOptions()
    const quick=options.getByRole('button',{name:old?'Equalizer: Flat':'Equalizer: Custom',exact:true})
    await quick.waitFor()
    await save('quick-mode')
    await hit(quick)
    await graph('quick-menu-next',old?want.Vocal:want.Flat)
    if(!old){
     audio=await category('audio')
     const sharedFlat=await scan()
     assert.deepEqual(sharedFlat.values,want.Flat)
     assert.deepEqual(sharedFlat.pressed,['Flat'])
     await closeHub()
     options=await openOptions()
     await hit(options.getByRole('button',{name:'Equalizer: Flat',exact:true}))
     await graph('quick-menu-flat-to-vocal',want.Vocal)
    }
    audio=await category('audio')
    const quickVocal=await scan()
    assert.deepEqual(quickVocal.values,old?custom:want.Vocal)
    assert.deepEqual(quickVocal.active,['Vocal'])
    await save('quick-to-hub-same-owner')
    await closeHub()
    options=await openOptions()
    await hit(options.getByRole('button',{name:'Stream Info & Diagnostics (D)',exact:true}))
    const calibration=p.getByRole('region',{name:'Playback Diagnostics and Technical Info',exact:true})
    const reset=calibration.getByRole('button',{name:'Reset Flat',exact:true})
    await reset.waitFor()
    const inlineLabels=(await calibration.locator('input[type=range][aria-label$=" gain"]').evaluateAll(nodes=>nodes.map(e=>e.getAttribute('aria-label'))))
    assert.deepEqual(inlineLabels,old
     ?['Bass (80Hz) gain','Low-Mid (250Hz) gain','Mid (1kHz) gain','Presence (3.5kHz) gain','Treble (10kHz) gain']
     :['Bass (60Hz) gain','Low-Mid (250Hz) gain','Mid (1kHz) gain','Presence (4kHz) gain','Treble (12kHz) gain'])
    await hit(reset)
    await graph('diagnostics-reset-same-context',want.Flat)
    await save('inline-reset-flat')
    // Normal drawer dismissal; no direct application state or focus writes.
    await hit(calibration.getByRole('button',{name:'Close diagnostics',exact:true}))
    await calibration.waitFor({state:'hidden'})
    audio=await category('audio')
    const resetUI=await scan()
    assert.deepEqual(resetUI.values,want.Flat)
    assert.deepEqual(resetUI.active,['Flat'])
    const devices=await category('devices')
    await devices.getByText('Operating-system audio',{exact:true}).waitFor()
    await devices.getByText('Route unknown',{exact:true}).waitFor()
    await devices.getByText(/Kinora cannot read the active endpoint/i).waitFor()
    await save('device-route-unknown')
    if(process.env.KINORA_203_TELEMETRY){
     const candidate=process.env.KINORA_203_TELEMETRY==='candidate'
     assert.ok(candidate||process.env.KINORA_203_TELEMETRY==='baseline')
     const tools=await category('tools')
     const toggle=tools.getByRole('button',{name:'Telemetry HUD (Shift+D)',exact:true})
     const surface=p.getByRole('region',{name:'Stream Telemetry Diagnostics',exact:true})
     await toggle.waitFor()
     await surface.waitFor({state:'detached'})
     assert.equal(await toggle.getAttribute('aria-pressed'),candidate?'false':null)
     const prefs=()=>p.evaluate(()=>localStorage.getItem('kinora.prefs.v2'))
     const before=await prefs()
     for(let n=0;n<2;n++){
      const time=await p.evaluate(()=>window.c19decoder.video.currentTime)
      await hit(toggle)
      await surface.waitFor()
      assert.equal(await toggle.getAttribute('aria-pressed'),candidate?'true':null)
      await surface.getByText('Frame Health',{exact:true}).waitFor()
      await p.waitForFunction(t=>{
       const {video,src}=window.c19decoder
       return video.isConnected&&video.currentSrc===src&&!video.paused&&video.currentTime>t
      },time)
      await hit(toggle)
      await surface.waitFor({state:'detached'})
      assert.equal(await toggle.getAttribute('aria-pressed'),candidate?'false':null)
     }
     assert.equal(await prefs(),before)
     console.log(JSON.stringify({scope:'203-telemetry',candidate,toggles:2,sameDecodedSource:true,sessionOnly:true}))
    }

    const fftReceipt={mode:fftMode,claim:'none'}
    if(fftMode!=='off'){
     const good = item=>item?.reading?.toneDb?.length===5&&item.reading.toneDb.every(value=>Number.isFinite(value)&&value>-95)
     const base=comparisons.find(item=>item.name==='Flat')
     const active=comparisons.find(item=>item.name==='Vocal')
     if(good(base)&&good(active)){
      const measured=active.reading.toneDb.map((value,i)=>value-base.reading.toneDb[i])
      const model=active.reading.theoreticalDb.map((value,i)=>value-base.reading.theoreticalDb[i])
      const largest=model.indexOf(Math.max(...model))
      const supported=model[largest]>2.5&&measured[largest]>1.5&&Math.abs(measured[largest]-model[largest])<2.5
      Object.assign(fftReceipt,{claim:supported?'Connected browser graph nonzero signal and strongest Vocal uplift (pre-OS)':'Nonzero connected browser graph, response delta inconclusive',measuredVocalVsFlatDb:measured,webAudioTransferModelDb:model,checkedHz:hz[largest],supported})
     }
     if(fftMode==='required')assert.equal(fftReceipt.supported,true,JSON.stringify(fftReceipt))
    }
    const last=await measure('same-advancing-video-at-exit')
    assert.ok(last.frames>initial.frames+5&&!last.paused&&!last.events.includes('emptied'))
    assert.equal(requests.filter(x=>x.leaf==='Items/'+id+'/PlaybackInfo').length,1)
    assert.equal(requests.filter(x=>x.leaf==='A-master.m3u8').length,1)
    assert.deepEqual(unexpected,[])
    assert.deepEqual(faults,[])
    receipts.records.push({width:w,scenario,eqExpectation,initial,comparisons,quickVocal,inlineLabels,resetUI,fftReceipt,lipSync,phases,requests})
    continue
   }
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
    if(process.env.KINORA_107_PLAYBACK_TOOLTIP==='1'){
     const fullscreen=dock.getByRole('button',{name:'Exit full screen',exact:true})
     assert.equal(await fullscreen.getAttribute('data-tip'),'Exit full screen (F)')
    }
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
 await writeFile(path.join(out,typeProbe?'154-player-typography.json':testGeometry?'155-cinematic-geometry.json':proofScenes.some(([, ,scene])=>scene==='eq')?'078-b06-eq-actual-controls.json':'065-c19-actual-controls.json'),JSON.stringify(receipts,null,2)+'\n')
}
assert.deepEqual(receipts.failures,[])
console.log(JSON.stringify(receipts))
