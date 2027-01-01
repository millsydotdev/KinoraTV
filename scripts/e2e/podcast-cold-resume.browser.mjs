#!/usr/bin/env node
// S07.6: authored podcast decode, exact cold resume and independent checkpoints for the same episode.
import { subscribePodcastThroughSources } from './fixtures/podcast-source-navigation.mjs'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'

const base=new URL(process.env.KINORA_E2E_ORIGIN).origin
const offline245=process.env.KINORA_245_OFFLINE==='1'
const ui=offline245?'http://tauri.localhost':base
const downloadId='owned-podcast-245'
const savedHandle='http://kstream.localhost/downloads/'+downloadId+'/video.wav'
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/)
const sha=data=>createHash('sha256').update(data).digest('hex')
const revision=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
const productDelta=sha(execFileSync('git',['diff','--binary','HEAD','--','src','src-tauri/src','package.json','index.html']))
assert.equal(productDelta,process.env.KINORA_253_PRODUCT_DELTA??sha(''))
const compiled=sha(readFileSync(path.join(process.env.KINORA_APP_DIST??'dist','index.html')))
const preview=await fetch(base+'/',{redirect:'error'})
assert.ok(preview.ok)
assert.equal(sha(Buffer.from(await preview.arrayBuffer())),compiled)
const require=createRequire(process.env.PW_REQUIRE)
const {chromium}=require('playwright-core')
const packed=process.env.KINORA_CHROMIUM?null:require('@sparticuz/chromium')
const engine=packed?.default??packed
const width=Number(process.env.KINORA_253_WIDTH)
assert.ok([1440,390].includes(width),'Use one viewport per browser process.')
const touch=width===390
const out=process.env.KINORA_E2E_EVIDENCE_DIR
if(out)mkdirSync(out,{recursive:true})
const version=JSON.parse(readFileSync('package.json','utf8')).version
const fixture='https://authored-resume-253.invalid', feed=fixture+'/rss.xml', enclosure=fixture+'/main.wav', sibling=fixture+'/sibling.wav'
const title='Northern Compass', siblingTitle='Harbour Forecast'
const duration=65
const dataBytes=duration*24000
const wav=Buffer.alloc(44+dataBytes)
wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16)
wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(12000,24);wav.writeUInt32LE(24000,28)
wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(dataBytes,40)
for(let i=0;i<dataBytes/2;i++)wav.writeInt16LE(Math.round(1600*Math.sin(i*2*Math.PI*319/12000)),44+i*2)
const item=(name,guid,url,date)=>`<item><title>${name}</title><guid isPermaLink="false">${guid}</guid><pubDate>${date}</pubDate><enclosure url="${url}" length="${wav.length}" type="audio/wav"/></item>`
const rss=`<?xml version="1.0"?><rss version="2.0"><channel><title>Authored Resume Show</title><link>${fixture}</link><description>Two authored recordings</description>`+
 item(title,'resume-253',enclosure,'Mon, 07 Dec 2026 10:00:00 GMT')+
 item(siblingTitle,'untouched-253',sibling,'Sun, 06 Dec 2026 10:00:00 GMT')+'</channel></rss>'
const browser=await chromium.launch({headless:true,args:engine?.args.filter(arg=>arg!=='--single-process'),executablePath:process.env.KINORA_CHROMIUM??await engine.executablePath()})
try{
 const context=await browser.newContext({viewport:{width,height:touch?844:900},hasTouch:touch,serviceWorkers:'block',reducedMotion:'reduce'})
 const responses=[],wrongNetwork=[], faults=[]
 await context.route('**/*',async route=>{
  const url=route.request().url()
  if(offline245&&new URL(url).origin===ui){
   const target=new URL(url)
   return route.fulfill({response:await route.fetch({url:base+target.pathname+target.search,maxRedirects:0})})
  }
  if((offline245&&url===savedHandle)||/^http:\/\/kstream\.localhost\/0253[0-9a-f]{28}$/.test(url)){
   const [,a,b]=route.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/)||[]
   const start=Number(a??0),end=Math.min(b?Number(b):wav.length-1,wav.length-1)
   const headers={'Access-Control-Allow-Origin':ui,'Accept-Ranges':'bytes','Cache-Control':'no-store'}
   if(route.request().method()==='HEAD'){
    assert.equal(url,savedHandle)
    responses.push({url,method:'HEAD'})
    return route.fulfill({status:200,headers:{...headers,'Content-Length':String(wav.length)},contentType:'audio/wav'})
   }
   assert.equal(route.request().method(),'GET')
   if(start>end)return route.fulfill({status:416,headers:{...headers,'Content-Range':'bytes */'+wav.length}})
   if(a)headers['Content-Range']=`bytes ${start}-${end}/${wav.length}`
   responses.push({url,start,size:end-start+1})
   return route.fulfill({status:a?206:200,headers,contentType:'audio/wav',body:wav.subarray(start,end+1)})
  }
  if(url.startsWith('data:')||url.startsWith('blob:'+ui+'/')||new URL(url).origin===base)return route.continue()
  if(url.startsWith(fixture)||url.includes('kstream.localhost'))wrongNetwork.push(url)
  return route.abort()
 })
 await context.addInitScript(({version,feed,enclosure,rss,offline245,downloadId,title,waveBytes})=>{
  if(location.hostname!==(offline245?'tauri.localhost':'127.0.0.1'))return
  const write=(key,value)=>{if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(value))}
  const owner={id:'default',name:'Podcast Owner',avatarColor:'#335775',avatarIcon:'user',isKids:false,createdAt:1}
  const guest={...owner,id:'podcast-guest-253',name:'Podcast Guest'}
  localStorage.setItem('kinora.version.v1',version)
  write('kinora.profiles.v1',[owner,guest])
  if(!localStorage.getItem('kinora.active_profile.v1'))localStorage.setItem('kinora.active_profile.v1','default')
  const defaults={version:2,status:'completed',path:'easy',step:'done',interests:['podcasts'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}
  for(const profile of [owner,guest]){
   const suffix=profile.id==='default'?'':'.'+profile.id
   write('kinora.prefs.v2'+suffix,{demoMode:false,soundFeedback:false,contextualGuidance:false})
   write('kinora.onboarding.v2'+suffix,defaults)
   write('kinora.whats_new_seen.v2.'+profile.id,{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
  }
  const trace={feed:[],open:[],close:[],wrong:[],seeked:[]}
  window.resume253=trace
  const downloadKey='fixture-245-offline-status'
  const downloads=()=> {
   const status=localStorage.getItem(downloadKey)
   if(!status)return []
   return [{id:downloadId,url:enclosure,title,kind:'audio',extension:'wav',artworkUrl:null,status,
    downloadedBytes:status==='completed'?waveBytes:0,totalBytes:waveBytes,speedBps:0,etaSeconds:null,errorMessage:null,
    filePath:status==='completed'?'/fixture/owned-episode.wav':null,createdAt:1,completedAt:status==='completed'?2:null}]
  }
  window.offline245Trace={
   reads:[], starts:[],
   complete(){
    if(localStorage.getItem(downloadKey)!=='queued')throw Error('No admitted queue item to complete.')
    localStorage.setItem(downloadKey,'completed')
   }
  }
  document.addEventListener('seeked',event=>{
   if(event.target instanceof HTMLAudioElement)trace.seeked.push({time:event.target.currentTime,trusted:event.isTrusted,url:event.target.currentSrc})
  },true)
  window.isTauri=true
  window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
  const sources=new Set()
  const key=profile=>'fixture-253-vault:'+profile
  const valid=profile=>profile==='default'||profile==='podcast-guest-253'
  const deny=(cmd,args)=>{trace.wrong.push({cmd,args});throw {code:'blocked',message:'Operation is out of the authored podcast fixture scope.'}}
  window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 0},unregisterCallback(){},convertFileSrc:value=>value,
   async invoke(cmd,args={}){
    if (cmd === 'update_remote_media') {
      const state = window.__kinoraProfileMediaFixture ??= { owner: null, generation: 0, media: [] }
      const update = args?.update
      if (update?.action === 'bind') {
        if (update.owner !== undefined && update.owner !== null && typeof update.owner !== 'string') return null
        const owner = typeof update.owner === 'string'
          && update.owner.length > 0
          && new TextEncoder().encode(update.owner).length <= 256
          ? update.owner : null
        if (owner === null || state.owner !== owner) state.media = []
        state.owner = null
        if (!Number.isSafeInteger(state.generation + 1)) return null
        state.generation += 1
        state.owner = owner
        return owner === null ? 0 : state.generation
      }
      if (update?.action === 'replace' && state.owner !== null
        && Number.isSafeInteger(update.generation) && update.generation === state.generation
        && Array.isArray(update.media)) {
        state.media = update.media.slice(0, 10_000)
        return state.generation
      }
      return null
    }
    switch(cmd){
     case 'app_info':return{name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
     case 'get_platform_mode':return{mode:'desktop',serverUrl:null,isServerActive:false,activeConnections:0,trustedDevicesCount:0}
     case 'load_sources':return{sources:[],guides:[],mappings:[],xtreamSources:[],notice:null}
     case 'get_local_libraries':case 'dvr_get_recordings':case 'dvr_get_rules':return[]
     case 'get_downloads': {
      const items=offline245?downloads():[]
      window.offline245Trace.reads.push(items[0]?.status??'none')
      return items
     }
     case 'get_download_storage_capacity': return {status:'unsupported'}
     case 'start_download': {
      if(!offline245||args.url!==enclosure||args.title!==title||args.kind!=='audio'||args.extension!=='wav'||
        localStorage.getItem('kinora.active_profile.v1')!=='default'||downloads().length)return deny(cmd,args)
      window.offline245Trace.starts.push({url:args.url,title:args.title})
      localStorage.setItem(downloadKey,'queued')
      return downloads()[0]
     }
     case 'load_podcast_profile':
      if(!valid(args.profileId))return deny(cmd,args)
      return localStorage.getItem(key(args.profileId))
     case 'save_podcast_profile':
      if(!valid(args.profileId)||typeof args.data!=='string')return deny(cmd,args)
      if(JSON.parse(args.data).subscriptions.some(item=>item.feedUrl!==feed))return deny(cmd,args)
      localStorage.setItem(key(args.profileId),args.data)
      return null
     case 'fetch_feed_xml':
      if(args.url!==feed)return deny(cmd,args)
      trace.feed.push(args.url)
      return rss
     case 'open_stream':{
      const profile=localStorage.getItem('kinora.active_profile.v1')
      if(offline245||args.url!==enclosure||!valid(profile))return deny(cmd,args)
      const serial=Number(localStorage.getItem('fixture-253-open-serial')??'0')+1
      localStorage.setItem('fixture-253-open-serial',String(serial))
      const session=25300+serial, url='http://kstream.localhost/0253'+serial.toString(16).padStart(28,'0')
      sources.add(session)
      trace.open.push({profile,session,url})
      return {url,session,format:'direct'}
     }
     case 'close_stream':
      if(!sources.has(args.session))return deny(cmd,args)
      sources.delete(args.session);trace.close.push(args.session)
      return null
     default:return null
    }
   }
  }
 },{version,feed,enclosure,rss,offline245,downloadId,title,waveBytes:wav.length})
 let page
 const btn=(name,scope=page)=>scope.getByRole('button',{name,exact:typeof name==='string'})
 const hit=loc=>touch?loc.tap():loc.press('Enter')
 const bar=()=>page.getByRole('complementary',{name:'Audio Playback Bar'})
 const record=profile=>page.evaluate(profile=>JSON.parse(localStorage.getItem('kinora.podcast.progress.v1'+(profile==='default'?'':'.'+profile))??'{}'),profile)
 const trace=()=>page.evaluate(()=>window.resume253)
 const fresh=async()=>{
  page=await context.newPage()
  page.setDefaultTimeout(9000)
  page.on('pageerror',error=>faults.push(error.message))
  await page.goto(ui+'/podcasts')
 }
 const capture=async label=>{if(out)await page.screenshot({path:path.join(out,`podcast-${label}-${width}.png`),animations:'disabled'})}
 const subscribe=async()=>{
  await subscribePodcastThroughSources(page,hit,feed)
  await btn('Play '+title).waitFor()
  await btn('Play '+siblingTitle).waitFor()
 }
 const play=async()=>{
  await hit(btn('Play '+title))
  await page.waitForFunction(duration=>{const a=document.querySelector('.audio-player-bar audio');return a&&a.duration===duration&&a.currentTime>.35&&!a.paused&&a.webkitAudioDecodedByteCount>0},duration)
  return (await trace()).open.at(-1)
 }
 const at=async(min,max)=>page.waitForFunction(([min,max])=>{
  const a=document.querySelector('.audio-player-bar audio')
  return a&&a.currentTime>=min&&a.currentTime<=max&&!a.seeking&&a.webkitAudioDecodedByteCount>0?
   {time:a.currentTime,bytes:a.webkitAudioDecodedByteCount,handle:a.currentSrc}:null
 },[min,max]).then(handle=>handle.jsonValue())
 const waitCheckpoint=async(profile,min,max)=>page.waitForFunction(({profile,min,max})=>{
  const entries=Object.entries(JSON.parse(localStorage.getItem('kinora.podcast.progress.v1'+(profile==='default'?'':'.'+profile))??'{}'))
  return entries.length===1&&entries[0][1].positionMs>=min&&entries[0][1].positionMs<=max&&!entries[0][1].isFinished?
    {id:entries[0][0],positionMs:entries[0][1].positionMs}:null
 },{profile,min,max}).then(handle=>handle.jsonValue())
 const paused=async()=>{await hit(btn('Pause audio',bar()));await page.waitForFunction(()=>document.querySelector('.audio-player-bar audio')?.paused===true)}
 const switchProfile=async(from,to,id)=>{
  await hit(btn('Profile: '+from))
  await hit(page.getByRole('menuitem',{name:to,exact:true}))
  await page.waitForFunction(value=>localStorage.getItem('kinora.active_profile.v1')===value,id)
  await btn('Profile: '+to).waitFor()
 }
 await fresh()
 await subscribe()
 if(offline245){
  await hit(btn('Authored Resume Show (2)'))
  const sheet=page.getByRole('dialog',{name:'Authored Resume Show',exact:true})
  await hit(btn('Download '+title,sheet))
  await page.waitForFunction(()=>window.offline245Trace.starts.length===1)
  const admission=await page.evaluate(()=>window.offline245Trace.starts)
  assert.deepEqual(admission,[{url:enclosure,title}])
  assert.deepEqual((await trace()).wrong,[],'Only the exact Podcast download is admitted')
  // Native modal owns the top layer; a global toast behind it must not be used
  // as an input target. Close the show, then open Downloads from the Library.
  await hit(btn('Close',sheet))
  await sheet.waitFor({state:'hidden'})
  await page.goto(ui+'/library')
  await hit(btn('Downloads'))
  const downloads=()=>page.getByRole('dialog',{name:'Downloads & Offline Playback',exact:true})
  await downloads().waitFor()
  await page.waitForFunction(()=>window.offline245Trace.reads.includes('queued'))
  const row=()=>downloads().locator('.download-row').filter({has:page.getByText(title,{exact:true})})
  await row().waitFor()
  assert.equal(await downloads().getByText(siblingTitle,{exact:true}).count(),0)
  assert.equal(await btn('Play',downloads()).count(),0,'Queued is not ready to play.')
  assert.equal(responses.length,0)
  await capture('245-queued-not-playable')
  await page.evaluate(()=>window.offline245Trace.complete())
  await row().getByText(/Ready for offline playback/).waitFor()
  await hit(btn('Play',row()))
  await downloads().waitFor({state:'hidden'})
  const record=await at(.45,4)
  assert.equal(record.handle,savedHandle)
  assert.ok(record.bytes>0)
  assert.deepEqual((await trace()).open,[],'Saved playback must not open the online enclosure or sibling.')
  assert.deepEqual((await trace()).wrong,[])
  const first=await page.evaluate(()=>window.offline245Trace)
  assert.deepEqual(first.starts,[],'Library navigation must not redownload the queued file')
  assert.ok(first.reads.includes('queued')&&first.reads.includes('completed'))
  assert.ok(responses.some(event=>event.url===savedHandle&&event.method==='HEAD'))
  assert.ok(responses.some(event=>event.url===savedHandle&&event.size>0))
  await capture('245-completed-decoded-exact-owner')
  await page.close()
  page=await context.newPage()
  page.on('pageerror',error=>faults.push(error.message))
  page.setDefaultTimeout(12000)
  await page.goto(ui+'/library')
  await hit(btn('Downloads'))
  await downloads().getByText(title,{exact:true}).waitFor()
  await hit(btn('Play',downloads()))
  const reopened=await at(.45,4)
  assert.equal(reopened.handle,savedHandle)
  assert.deepEqual((await trace()).open,[])
  assert.deepEqual((await trace()).feed,[])
  const warm=await page.evaluate(()=>window.offline245Trace)
  assert.deepEqual(warm.starts,[])
  assert.ok(warm.reads.includes('completed'))
  assert.deepEqual(wrongNetwork,[])
  assert.deepEqual(faults,[])
  const receipt={revision,compiled,productDelta,width,ownedSavedWaveSha256:sha(wav),savedHandle,admission,record,reopened,first,warm,responses,nativeEngine:false,realProvider:false}
  if(out)writeFileSync(path.join(out,`podcast-offline-245-${width}.json`),JSON.stringify(receipt,null,2)+'\n')
  console.log(JSON.stringify(receipt))
 }else{
 const owner=await play()
 assert.equal(owner.profile,'default')
 if(process.env.KINORA_245_SPEED==='1'){
  const scope=touch ? page.getByRole('dialog') : bar()
  if(touch){
   await hit(btn('Open Now Playing: '+title,bar()))
   await hit(scope.locator('summary').filter({hasText:'Listening tools'}))
  }
  await hit(btn(touch?'Playback speed: 1×':'Playback speed 1x',scope))
  await btn(touch?'Playback speed: 1.25×':'Playback speed 1.25x',scope).waitFor()
  await page.waitForFunction(handle=>{
   const audio=document.querySelector('.audio-player-bar audio')
   return audio?.currentSrc===handle&&audio.playbackRate===1.25&&!audio.paused&&audio.webkitAudioDecodedByteCount>0
  },owner.url)
  await capture('245-actual-speed')
  if(touch){
   await page.keyboard.press('Escape')
   await scope.waitFor({state:'hidden'})
  }
 }
 if(touch){
  await hit(btn('Open Now Playing: '+title,bar()))
  const player=page.getByRole('dialog')
  await hit(btn('Skip forward 30 seconds',player))
  await page.keyboard.press('Escape')
  await player.waitFor({state:'hidden'})
 }else await hit(btn('Skip forward 30 seconds',bar()))
 await at(30,40)
 await paused()
 const mark=await waitCheckpoint('default',30000,40000)
 await capture('owned-checkpoint')
 assert.deepEqual(await record('podcast-guest-253'),{})
 assert.deepEqual((await trace()).wrong,[])
 await page.close()
 await fresh()
 const cold=await play()
 assert.equal(cold.profile,'default')
 assert.notEqual(owner.url,cold.url)
 const restore=await at(mark.positionMs/1000-.25,mark.positionMs/1000+3)
 assert.equal(restore.handle,cold.url)
 assert.ok((await trace()).seeked.some(event=>event.trusted&&event.url===cold.url&&Math.abs(event.time-mark.positionMs/1000)<.5))
 await paused()
 await capture('cold-resumed')
 await switchProfile('Podcast Owner','Podcast Guest','podcast-guest-253')
 await bar().waitFor({state:'hidden'})
 await btn('Play '+title).waitFor({state:'hidden'})
 // Retirement can legitimately flush the owner's final paused position.
 // Freeze the owner snapshot after that boundary and before any Guest action.
 const beforeGuest=await record('default')
 assert.ok(beforeGuest[mark.id]?.positionMs>=mark.positionMs-250)
 assert.ok(beforeGuest[mark.id]?.positionMs<=mark.positionMs+5000)
 assert.deepEqual(await record('podcast-guest-253'),{})
 await subscribe()
 const guest=await play()
 assert.equal(guest.profile,'podcast-guest-253')
 assert.notEqual(guest.url,cold.url)
 await at(.35,4)
 await paused()
 const guestMark=await waitCheckpoint('podcast-guest-253',250,4500)
 assert.equal(guestMark.id,mark.id,'Both profiles used the very same authored feed and exact episode.')
 assert.deepEqual(await record('default'),beforeGuest)
 assert.deepEqual((await trace()).wrong,[])
 assert.deepEqual(wrongNetwork,[])
 assert.deepEqual(faults,[])
 for(const owned of [owner,cold,guest])assert.ok(responses.some(response=>response.url===owned.url&&response.size>0))
 await capture('guest-separate')
 const receipt={revision,productDelta,compiled,width,touch,duration,fixtureSha:sha(Buffer.concat([Buffer.from(rss),wav])),originalCheckpointMs:mark.positionMs,
  coldRestoreSeconds:restore.time,realDecodedBytes:restore.bytes,guestCheckpointMs:guestMark.positionMs,sameEpisodeDifferentProfile:true,
  untouchedSibling:true,ownerUnaffected:true,nativeEngine:false,realProvider:false}
 if(out)writeFileSync(path.join(out,`podcast-resume-${width}.json`),JSON.stringify(receipt,null,2)+'\n')
 console.log(JSON.stringify(receipt))
 }
}finally{await browser.close()}
