#!/usr/bin/env node
// S07.3: exact application DASH decoder through an authored, audio-only, single-origin fixture.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { preview } from 'vite'

const env=process.env
const root=fileURLToPath(new URL('../../',import.meta.url))
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const revision=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim()
assert.match(env.KINORA_E2E_EXPECTED_SHA??'',/^[0-9a-f]{40}$/)
assert.equal(revision,env.KINORA_E2E_EXPECTED_SHA)
const sourceDelta=sha(execFileSync('git',['diff','--binary','HEAD','--','src','src-tauri/src','package.json','index.html'],{cwd:root}))
assert.equal(sourceDelta,env.KINORA_250_PRODUCT_DELTA??sha(''))
const index=await readFile(path.join(root,'dist/index.html'))
const version=JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).version
const evidence=env.KINORA_E2E_EVIDENCE_DIR
if(evidence)await mkdir(evidence,{recursive:true})
const target=env.KINORA_250_WIDTH
assert.ok(!target||['1440','390'].includes(target))
const tools=path.resolve(root,env.KINORA_BROWSER_TOOLS??'../.kinora-browser-tools/node_modules')
const {chromium}=await import(pathToFileURL(path.join(tools,'playwright-core/index.mjs')))
const bin=env.KINORA_CHROMIUM?null:(await import(pathToFileURL(path.join(tools,'@sparticuz/chromium/build/esm/index.js')))).default
const fixtureDir=await mkdtemp(path.join(tmpdir(),'kinora-dash-audio-250-'))
const prefix='/__kinora250-audio'
const heldPath=prefix+'/held/manifest.mpd'
const positivePath=prefix+'/positive/manifest.mpd'
const directPath=prefix+'/owned.wav'
const wavSeconds=22
const tonesHz={dash:523,direct:349}
const names={held:'Held authored DASH audio',positive:'Verified authored DASH audio',direct:'Independent owned PCM'}
const sourceEvents=['playing','pause','ended','error','emptied','seeking','seeked']
const direct=new Uint8Array(44+12000*wavSeconds*2)
const pcm=Buffer.from(direct.buffer)
pcm.write('RIFF')
pcm.writeUInt32LE(pcm.length-8,4)
pcm.write('WAVEfmt ',8)
pcm.writeUInt32LE(16,16);pcm.writeUInt16LE(1,20);pcm.writeUInt16LE(1,22)
pcm.writeUInt32LE(12000,24);pcm.writeUInt32LE(24000,28)
pcm.writeUInt16LE(2,32);pcm.writeUInt16LE(16,34)
pcm.write('data',36);pcm.writeUInt32LE(pcm.length-44,40)
for(let offset=44;offset<pcm.length;offset+=2){
 const n=(offset-44)/2
 pcm.writeInt16LE(Math.round(1400*Math.sin(n*2*Math.PI*tonesHz.direct/12000)),offset)
}
let previewServer,browser
try{
 // Different authored audio from the direct PCM, encoded for Chromium's WebM/Opus MSE path.
 execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i',
  'sine=frequency='+tonesHz.dash+':sample_rate=48000','-t','9','-c:a','libopus','-b:a','48k','-f','dash',
  '-dash_segment_type','webm','-seg_duration','2','-use_timeline','1','-use_template','1',
  '-init_seg_name','init-$RepresentationID$.webm','-media_seg_name','chunk-$RepresentationID$-$Number%05d$.webm',
  path.join(fixtureDir,'manifest.mpd')],{stdio:'pipe',timeout:20000})
 const fixtures=new Map()
 for(const filename of await readdir(fixtureDir)){
  assert.match(filename,/^(?:manifest\.mpd|init-[0-9]+\.webm|chunk-[0-9]+-[0-9]{5}\.webm)$/)
  const bytes=await readFile(path.join(fixtureDir,filename))
  assert.ok(bytes.length>0&&bytes.length<2*1024*1024)
  fixtures.set(filename,{body:bytes,hash:sha(bytes)})
 }
 const manifest=fixtures.get('manifest.mpd')
 assert.ok(manifest)
 const mpd=manifest.body.toString('utf8')
 assert.match(mpd,/<MPD\b/)
 assert.match(mpd,/\btype="static"/)
 assert.match(mpd,/\bmimeType="audio\/webm"/)
 assert.match(mpd,/\bcodecs="opus"/)
 assert.doesNotMatch(mpd,/<(?:BaseURL|Location|PatchLocation|UTCTiming|ContentProtection)\b/)
 assert.match(mpd,/<SegmentTemplate\b/)
 const chunks=[...fixtures.keys()].filter(k=>k.startsWith('chunk-'))
 assert.ok(chunks.length>=2)
 assert.equal(fixtures.get('init-0.webm').body.subarray(0,4).toString('hex'),'1a45dfa3')
 const fixtureHashes=Object.fromEntries([...fixtures].map(([name,file])=>[name,file.hash]))
 previewServer=await preview({root,configFile:false,preview:{host:'127.0.0.1',port:0,strictPort:true,open:false}})
 const address=previewServer.httpServer.address()
 assert.ok(address&&typeof address!=='string')
 const base='http://127.0.0.1:'+address.port
 const app=await fetch(base+'/radio',{redirect:'error'})
 assert.equal(app.status,200)
 assert.deepEqual(Buffer.from(await app.arrayBuffer()),index)
 browser=await chromium.launch({headless:true,args:bin?.args.filter(arg=>arg!=='--single-process'),executablePath:env.KINORA_CHROMIUM??await bin.executablePath()})
 for(const [width,height,touch] of [[1440,900,false],[390,844,true]].filter(([w])=>!target||String(w)===target)){
  const context=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  const network=[],failed=[],deniedPresentation=[],unexpected=[],pageErrors=[]
  let heldArrived,releaseHeld,settledHeld
  const arrived=new Promise(resolve=>{heldArrived=resolve})
  const held=new Promise(resolve=>{releaseHeld=resolve})
  const settled=new Promise(resolve=>{settledHeld=resolve})
  let page
  try{
   await context.route('**/*',async route=>{
    const req=route.request(),raw=req.url(),u=new URL(raw)
    if(u.protocol==='data:'||raw.startsWith('blob:'+base+'/'))return route.continue()
    if(u.origin!==base){
     const denied={origin:u.origin,pathname:u.pathname,resource:req.resourceType()}
     // The existing shell avatar is not part of the media journey. Still abort it;
     // no cross-origin media/manifest/segment and no other cross-origin image is exempt.
     if(denied.origin==='https://avatars.githubusercontent.com'&&denied.pathname==='/u/124433817'&&denied.resource==='image')deniedPresentation.push(denied)
     else unexpected.push({kind:'off-origin',...denied})
     return route.abort()
    }
    if(!u.pathname.startsWith(prefix+'/'))return route.continue()
    if(req.method()!=='GET'){unexpected.push('non-get media');return route.abort()}
    if(u.pathname===directPath){
     const range=req.headers().range
     const match=range?.match(/^bytes=(\d+)-(\d*)$/)
     if(range&&!match){unexpected.push('invalid PCM range');return route.abort()}
     const lo=Number(match?.[1]??0),hi=Math.min(Number(match?.[2]||pcm.length-1),pcm.length-1)
     const headers={'Cache-Control':'no-store','Accept-Ranges':'bytes'}
     if(lo>hi)return route.fulfill({status:416,headers:{...headers,'Content-Range':'bytes */'+pcm.length}})
     if(match)headers['Content-Range']='bytes '+lo+'-'+hi+'/'+pcm.length
     const body=pcm.subarray(lo,hi+1)
     network.push({owner:'direct',asset:'owned.wav',bytes:body.length,hash:sha(body),range:[lo,hi]})
     return route.fulfill({status:match?206:200,headers,contentType:'audio/wav',body})
    }
    const match=u.pathname.slice(prefix.length).match(/^\/(held|positive)\/([^/]+)$/)
    if(!match||!fixtures.has(match[2])){unexpected.push(u.pathname);return route.abort()}
    const [,owner,asset]=match
    const file=fixtures.get(asset)
    const range=req.headers().range
    const span=range?.match(/^bytes=(\d+)-(\d*)$/)
    if(range&&!span){unexpected.push('invalid DASH asset range');return route.abort()}
    const lo=Number(span?.[1]??0),hi=Math.min(Number(span?.[2]||file.body.length-1),file.body.length-1)
    const headers={'Cache-Control':'no-store','Accept-Ranges':'bytes'}
    if(lo>hi)return route.fulfill({status:416,headers:{...headers,'Content-Range':'bytes */'+file.body.length}})
    if(span)headers['Content-Range']='bytes '+lo+'-'+hi+'/'+file.body.length
    const bytes=file.body.subarray(lo,hi+1)
    network.push({owner,asset,bytes:bytes.length,hash:sha(bytes),range:[lo,hi]})
    const response={status:span?206:200,headers,
     contentType:asset.endsWith('.mpd')?'application/dash+xml':'audio/webm',body:bytes}
    if(u.pathname===heldPath){
     heldArrived()
     await held
     try{await route.fulfill(response);settledHeld('response supplied')}
     catch{settledHeld('request already retired')}
     return
    }
    return route.fulfill(response)
   })
   await context.addInitScript(({version,sourceEvents})=>{
    if(location.protocol!=='http:'||location.hostname!=='127.0.0.1')return
    const put=(key,value)=>localStorage.setItem(key,JSON.stringify(value))
    localStorage.setItem('kinora.version.v1',version)
    put('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',layoutMode:'standard',soundFeedback:false,contextualGuidance:false,refreshSchedule:'manual'})
    put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:['radio'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
    put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
    window.kinora250Audio=[]
    for(const name of sourceEvents)document.addEventListener(name,event=>{
     if(event.target instanceof HTMLAudioElement){
      const el=event.target
      window.kinora250Audio.push({name,trusted:event.isTrusted,src:el.currentSrc,time:el.currentTime,bytes:el.webkitAudioDecodedByteCount??0})
     }
    },true)
   },{version,sourceEvents})
   page=await context.newPage()
   page.setDefaultTimeout(11000)
   page.on('pageerror',e=>pageErrors.push(e.message))
   page.on('requestfailed',r=>{
    const url=new URL(r.url())
    if(url.origin===base&&url.pathname.startsWith(prefix+'/'))failed.push({path:url.pathname,reason:r.failure()?.errorText})
   })
   await page.goto(base+'/radio',{waitUntil:'domcontentloaded'})
   const mse=await page.evaluate(()=>({mediaSource:typeof MediaSource!=='undefined',
    opusWebM:typeof MediaSource!=='undefined'&&MediaSource.isTypeSupported('audio/webm; codecs="opus"')}))
   assert.deepEqual(mse,{mediaSource:true,opusWebM:true},'This browser must actually support the authored audio fixture; no test fallback')
   assert.equal(await page.evaluate(()=>typeof window.__TAURI_INTERNALS__), 'undefined','The single-origin browser witness never claims a native bridge')
   const activate=control=>touch?control.tap():control.press('Enter')
   const button=(scope,name)=>scope.getByRole('button',{name,exact:true})
   const bar=page.getByRole('complementary',{name:'Audio Playback Bar',exact:true})
   const selected=page.getByRole('region',{name:'Selected radio station',exact:true})
   const media=page.locator('.audio-player-bar audio')
   const playing=async name=>{
    await selected.getByText(name,{exact:true}).waitFor()
    await selected.getByText('Now playing:',{exact:true}).waitFor()
   }
   const tune=async (name,pathname)=>{
    await activate(button(page,'Tune Custom Radio URL'))
    const form=page.getByRole('form',{name:'Tune a custom station',exact:true})
    await form.getByRole('textbox',{name:/^Station name/}).fill(name)
    await form.getByRole('textbox',{name:'Radio stream URL',exact:true}).fill(base+pathname)
    await activate(button(form,'Play Stream'))
    await form.waitFor({state:'hidden'})
    await selected.getByText(name,{exact:true}).waitFor()
   }
   const shot=async step=>{if(evidence)await page.screenshot({path:path.join(evidence,'250-dash-'+width+'-'+step+'.png'),animations:'disabled'})}
   const bounded=async (promise,what)=>{
    let timer
    try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(what)),6500)})])}
    finally{clearTimeout(timer)}
   }
   const sample=async (kind,prior=0)=>{
    const handle=await page.waitForFunction(({kind,base,directPath,prior})=>{
     const el=document.querySelector('.audio-player-bar audio')
     if(!el||el.paused||el.readyState<2||el.currentTime<=prior+.19||!el.webkitAudioDecodedByteCount)return false
     const src=el.currentSrc
     if(kind==='direct'?src!==base+directPath:!src.startsWith('blob:'+base+'/'))return false
     return {src,time:el.currentTime,bytes:el.webkitAudioDecodedByteCount,
      duration:el.duration,buffered:el.buffered.length,seekable:el.seekable.length}
    },{kind,base,directPath,prior})
    return handle.jsonValue()
   }
   await tune(names.held,heldPath)
   await bounded(arrived,'The real dash.js manifest request did not start')
   assert.equal(await selected.getByText('Now playing:',{exact:true}).count(),0)
   assert.ok(!(await media.evaluate(el=>!el.paused&&el.currentTime>.05)))
   assert.deepEqual(network.map(({owner,asset})=>[owner,asset]),[['held','manifest.mpd']])
   await shot('held-before-retirement')

   await tune(names.direct,directPath)
   const directBefore=await sample('direct')
   await playing(names.direct)
   assert.equal(directBefore.duration,wavSeconds)
   releaseHeld()
   const releaseOutcome=await bounded(settled,'The held manifest did not settle')
   const directAfter=await sample('direct',directBefore.time)
   assert.equal(directAfter.src,directBefore.src)
   assert.ok(directAfter.bytes>=directBefore.bytes)
   await playing(names.direct)
   assert.equal(await bar.getByRole('alert').count(),0)
   assert.deepEqual(network.filter(r=>r.owner==='held').map(r=>r.asset),['manifest.mpd'])
   await shot('direct-owned-after-late-response')

   await tune(names.positive,positivePath)
   const dashBefore=await sample('dash')
   const dashLater=await sample('dash',dashBefore.time)
   await playing(names.positive)
   assert.equal(dashBefore.src,dashLater.src)
   assert.ok(dashLater.bytes>=dashBefore.bytes&&dashLater.buffered>0)
   assert.ok(dashLater.duration>7&&dashLater.duration<11)
   assert.ok(network.some(r=>r.owner==='positive'&&r.asset==='manifest.mpd'&&r.hash===manifest.hash))
   assert.ok(network.some(r=>r.owner==='positive'&&r.asset.startsWith('init-')))
   assert.ok(network.some(r=>r.owner==='positive'&&r.asset.startsWith('chunk-')))
   assert.equal(await bar.getByRole('slider',{name:'Seek audio position',exact:true}).count(),0,'A radio UI must not invent on-demand seek from a finite fixture')
   if(touch){
    await activate(button(bar,'More audio controls'))
    await activate(bar.getByRole('menuitem',{name:'Up Next',exact:true}))
   }else await activate(button(bar,'Audio queue'))
   await page.getByText('Queue is empty. Add audio from your library or catalogue.',{exact:true}).waitFor()
   await shot('positive-decoder-and-empty-queue')
   await page.waitForFunction(src=>window.kinora250Audio.some(event=>event.name==='ended'&&event.trusted&&event.src===src),dashBefore.src,{timeout:15000})
   await bar.getByText('Audio playback ended.',{exact:true}).waitFor()
   const finished=await media.evaluate(el=>({src:el.currentSrc,ended:el.ended,paused:el.paused,time:el.currentTime,duration:el.duration,bytes:el.webkitAudioDecodedByteCount}))
   assert.ok(finished.ended&&finished.paused&&finished.bytes>0&&Math.abs(finished.time-finished.duration)<.3)
   assert.equal(finished.src,dashBefore.src)
   assert.equal(await selected.getByText('Now playing:',{exact:true}).count(),0)
   assert.deepEqual(network.filter(r=>r.owner==='held').map(r=>r.asset),['manifest.mpd'])
   assert.ok(network.filter(r=>r.owner==='positive'&&r.asset.startsWith('chunk-')).length>=2)
   if(touch){
    const pane=page.getByRole('dialog',{name:'Up Next',exact:true})
    if(await pane.isVisible()){await activate(button(pane,'Close Up Next'));await pane.waitFor({state:'hidden'})}
    await activate(button(bar,'More audio controls'))
    await activate(bar.getByRole('menuitem',{name:'Stop playback',exact:true}))
   }else await activate(button(bar,'Stop playback'))
   await bar.waitFor({state:'hidden'})
   const events=await page.evaluate(()=>window.kinora250Audio.filter(event=>event.trusted&&['playing','ended'].includes(event.name)))
   assert.ok(events.some(e=>e.name==='playing'&&e.src===directAfter.src))
   assert.ok(events.some(e=>e.name==='playing'&&e.src===dashBefore.src))
   assert.ok(events.every(e=>e.src===directAfter.src||e.src===dashBefore.src),'No other decoder may announce itself here')
   assert.equal(await media.count(),0)
   assert.equal(await selected.count(),0)
   assert.deepEqual(unexpected,[])
   assert.deepEqual(pageErrors,[])
   const viewport=await page.evaluate(()=>[document.documentElement.scrollWidth,document.documentElement.clientWidth])
   assert.ok(viewport[0]<=viewport[1]+1)
   const receipt={revision,sourceDelta,indexSha:sha(index),width,touch,mse,fixtureHashes,directHash:sha(pcm),network,failed,deniedPresentation,
    releaseOutcome,directBefore,directAfter,dashBefore,dashLater,finished,events,native:false,external:false,drm:false}
   if(evidence)await writeFile(path.join(evidence,'250-dash-'+width+'.json'),JSON.stringify(receipt,null,2)+'\n')
   console.log(JSON.stringify(receipt))
  }catch(error){
   const live=page?await page.evaluate(()=>({route:location.pathname,status:[...document.querySelectorAll('[role=status],[role=alert]')].map(e=>e.textContent).slice(0,10),
    audio:[...document.querySelectorAll('audio')].map(a=>({ready:a.readyState,paused:a.paused,time:a.currentTime,err:a.error?.code}))})).catch(()=>null):null
   console.error(JSON.stringify({revision,width,network,unexpected,deniedPresentation,failed,pageErrors,live}))
   throw error
  }finally{releaseHeld();await context.close()}
 }
}finally{
 try{await browser?.close()}finally{
  try{await previewServer?.close()}finally{await rm(fixtureDir,{recursive:true,force:true})}
 }
}
