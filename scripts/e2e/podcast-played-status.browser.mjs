#!/usr/bin/env node
// Actual Podcasts manual mark flow, authored RSS and isolated browser storage only.
import { subscribePodcastThroughSources, openPodcastSources, returnToPodcasts } from './fixtures/podcast-source-navigation.mjs'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import path from 'node:path'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {fileURLToPath,pathToFileURL} from 'node:url'
const root = process.env.KINORA_BROWSER_TOOLS
const app = fileURLToPath(new URL('../../',import.meta.url))
const sha = data => createHash('sha256').update(data).digest('hex')
const git = (...args) => execFileSync('git',['-C',app,...args])
const revision = git('rev-parse','HEAD').toString().trim()
if(process.env.KINORA_E2E_EXPECTED_SHA) assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
const build = {revision,indexSha256:sha(await readFile(path.join(app,'dist/index.html'))),
  sourceDiffSha256:sha(git('diff','--binary','HEAD','--','src','src-tauri/src','package*.json','index.html','vite.config.*'))}
const evidence = process.env.KINORA_E2E_EVIDENCE_DIR && path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
if(!root||!process.env.KINORA_ORIGIN) throw Error('Set KINORA_BROWSER_TOOLS (node_modules) and loopback KINORA_ORIGIN')
const origin=new URL(process.env.KINORA_ORIGIN)
assert.equal(origin.hostname,'127.0.0.1')
assert.equal(origin.protocol,'http:')
assert(!origin.username&&!origin.password&&origin.pathname==='/'&&!origin.search&&!origin.hash)
const {chromium}=await import(pathToFileURL(path.join(root,'playwright-core/index.mjs')))
const lambda=process.env.KINORA_CHROMIUM?null:(await import(pathToFileURL(path.join(root,'@sparticuz/chromium/build/esm/index.js')))).default
const feedUrl='https://fixture.invalid/owned-podcast.xml'
const opmlMode=process.env.KINORA_245_OPML==='1'
const atomUrl='https://fixture.invalid/owned-atom.xml'
const atomCover='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAMAAAADACAIAAADdvvtQAAAB6klEQVR4nO3SQQkAIADAQFtY13ymsoN7iHBwAfbYmGvDtfG8gK8ZiMRAJAYiMRCJgUgMRGIgEgORGIjEQCQGIjEQiYFIDERiIBIDkRiIxEAkBiIxEImBSAxEYiASA5EYiMRAJAYiMRCJgUgMRGIgEgORGIjEQCQGIjEQiYFIDERiIBIDkRiIxEAkBiIxEImBSAxEYiASA5EYiMRAJAYiMRCJgUgMRGIgEgORGIjEQCQGIjEQiYFIDERiIBIDkRiIxEAkBiIxEImBSAxEYiASA5EYiMRAJAYiMRCJgUgMRGIgEgORGIjEQCQGIjEQiYFIDERiIBIDkRiIxEAkBiIxEImBSAxEYiASA5EYiMRAJAYiMRCJgUgMRGIgEgORGIjEQCQGIjEQiYFIDERiIBIDkRiIxEAkBiIxEImBSAxEYiASA5EYiMRAJAYiMRCJgUgMRGIgEgORGIjEQCQGIjEQiYFIDERiIBIDkRiIxEAkBiIxEImBSAxEYiASA5EYiMRAJAYiMRCJgUgMRGIgEgORGIjEQCQGIjEQiYFIDERiIBIDkRiIxEAkBiIxEImBSAxEYiASA5EYiMRAJAYiMRCJgUgMRGIgEgORGIjEQCQGIjEQiYFIDERiIBIDkRiIxEAkBiIxEImBSAxEcgD52JubIrAtGAAAAABJRU5ErkJggg=='
const atom='<feed xmlns="http://www.w3.org/2005/Atom"><title>Owned Atom digest</title><logo>'+atomCover+'</logo>'+
 '<entry><id>owned-atom-entry</id><title>Owned Atom episode</title><updated>2026-12-09T12:00:00Z</updated>'+
 '<link rel="enclosure" href="https://fixture.invalid/owned-atom.wav" type="audio/wav"/></entry></feed>'
const enclosure='https://fixture.invalid/owned-episode.wav'
const title='Owned test episode'
const width=Number(process.env.KINORA_083_WIDTH ?? 390)
assert([390,1440].includes(width))
const old=process.env.KINORA_083_EXPECT_OLD==='1'
const admission=process.env.KINORA_089_PODCAST_ADMISSION==='1'
const clipboard=process.env.KINORA_083_PODCAST_CLIPBOARD==='1'
const artwork=process.env.KINORA_266_ARTWORK
assert.ok(!artwork||['baseline','candidate'].includes(artwork))
const cover='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAMAAAADACAIAAADdvvtQAAAB6klEQVR4nO3SQQkAIADAQFtY13ymsoN7iHBwAfbYmGvDtfG8gK8ZiMRAJAYiMRCJgUgMRGIgEgORGIjEQCQGIjEQiYFIDERiIBIDkRiIxEAkBiIxEImBSAxEYiASA5EYiMRAJAYiMRCJgUgMRGIgEgORGIjEQCQGIjEQiYFIDERiIBIDkRiIxEAkBiIxEImBSAxEYiASA5EYiMRAJAYiMRCJgUgMRGIgEgORGIjEQCQGIjEQiYFIDERiIBIDkRiIxEAkBiIxEImBSAxEYiASA5EYiMRAJAYiMRCJgUgMRGIgEgORGIjEQCQGIjEQiYFIDERiIBIDkRiIxEAkBiIxEImBSAxEYiASA5EYiMRAJAYiMRCJgUgMRGIgEgORGIjEQCQGIjEQiYFIDERiIBIDkRiIxEAkBiIxEImBSAxEYiASA5EYiMRAJAYiMRCJgUgMRGIgEgORGIjEQCQGIjEQiYFIDERiIBIDkRiIxEAkBiIxEImBSAxEYiASA5EYiMRAJAYiMRCJgUgMRGIgEgORGIjEQCQGIjEQiYFIDERiIBIDkRiIxEAkBiIxEImBSAxEYiASA5EYiMRAJAYiMRCJgUgMRGIgEgORGIjEQCQGIjEQiYFIDERiIBIDkRiIxEAkBiIxEImBSAxEcgD52JubIrAtGAAAAABJRU5ErkJggg=='
const broken='data:image/png;base64,YnJva2Vu'
let feedHash=0xcbf29ce484222325n
for(const byte of new TextEncoder().encode(feedUrl)) feedHash=BigInt.asUintN(64,(feedHash ^ BigInt(byte))*0x100000001b3n)
const artworkId='podcast:pod-'+feedHash.toString(36)
if(clipboard){
 assert.ok(!admission&&!artwork&&!opmlMode&&!old&&process.env.KINORA_E2E_EXPECTED_SHA&&process.env.KINORA_CHROMIUM&&evidence,'Exact qualified browser and evidence are required for clipboard acceptance')
 assert.equal(git('status','--porcelain','--untracked-files=no').toString().trim(),'')
}
if(admission||artwork||opmlMode||clipboard){
 assert.ok(!old&&process.env.KINORA_E2E_EXPECTED_SHA)
 const served=await fetch(origin.origin+'/podcasts')
 assert.equal(sha(Buffer.from(await served.arrayBuffer())),build.indexSha256)
}
const rss='<?xml version="1.0"?><rss version="2.0"><channel><title>Owned progress fixture</title><link>'+origin.origin+'</link><description>Authored feed</description>'+(artwork?'<image><url>'+cover+'</url></image>':'')+'<item><title>'+title+'</title><guid isPermaLink="false">owned-played-mark</guid><pubDate>Mon, 07 Dec 2026 10:00:00 GMT</pubDate><enclosure url="'+enclosure+'" length="80000" type="audio/wav"/></item></channel></rss>'
const b=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await lambda.executablePath(),args:lambda?.args,headless:true,...(clipboard?{chromiumSandbox:true}:{})})
try{
 const p=await b.newPage({viewport:{width,height:width===390?844:900},hasTouch:width===390,reducedMotion:'reduce'})
 const errors=[], mediaRequests=[]
 p.on('pageerror',e=>errors.push(e.message))
 await p.route('**/*',r=>{
  const url=r.request().url()
  if(url.endsWith('/owned-episode.wav'))mediaRequests.push(new URL(url).pathname)
  if(url.startsWith(origin.origin+'/')||url.startsWith('blob:'+origin.origin+'/'))return r.continue()
  return r.abort()
 })
 await p.addInitScript(({feedUrl,rss,admission,enclosure,title,artwork,artworkId,broken,opmlMode,atomUrl,atom})=>{
   const seed=(k,v)=>{if(localStorage.getItem(k)===null)localStorage.setItem(k,JSON.stringify(v))}
   seed('kinora.profiles.v1',[{id:'default',name:'Owned Podcast QA',avatarColor:'#e32643',avatarIcon:'user',isKids:false,createdAt:1}])
   localStorage.setItem('kinora.active_profile.v1','default')
   seed('kinora.prefs.v2',{themeMode:'dark',demoMode:false})
   seed('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[]})
   if(artwork)seed('kinora.custom_artwork.v1',{[artworkId]:{
    contentId:artworkId,id:'owned-broken-art',title:'Owned progress fixture',artworkType:'podcast-artwork',
    aspectRatio:'1:1',dataUrl:broken,fileName:'owned-broken.png',fileSize:6,width:192,height:192,
    mimeType:'image/png',assignedAt:1,updatedAt:1,
   }})
   seed('kinora.whats_new_seen.v2.default' ,{versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]})
   window.isTauri=true
   window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
   const vaultKey=profileId=>'fixture-083-vault:'+profileId
   const progressKey='kinora.podcast.progress.v1'
   seed(progressKey,{'owner-sentinel':{positionMs:31000,isFinished:false,updatedAt:'2026-01-01'}})
   seed(progressKey+'.guest',{'guest-sentinel':{positionMs:57000,isFinished:false,updatedAt:'2026-01-01'}})
   window.__083denied=[]
   const nativeSetItem=Storage.prototype.setItem
   Storage.prototype.setItem=function(key,value){
    if(this===localStorage&&window.__083Refuse&&key===progressKey){
     window.__083denied.push(key)
     throw new DOMException('Owned progress storage refusal','QuotaExceededError')
    }
    return nativeSetItem.call(this,key,value)
   }
   window.__083vault={reads:0,writes:0,matchedReadbacks:0,subscribed:false,unexpected:[]}
   let awaitingReadback=null
   window.__089start={attempts:[],release:null}
   window.__245={calls:[],recover:false}
   window.__TAURI_INTERNALS__={
    metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},
    transformCallback(){return 1},unregisterCallback(){},
    async invoke(cmd,args){
     if(cmd==='load_sources')return {sources:[],guides:[],mappings:[],xtreamSources:[]}
     if(cmd==='get_platform_mode')return {mode:'desktop',serverUrl:null,isServerActive:false,trustedDevicesCount:0,activeConnections:0}
     if(cmd==='load_podcast_profile'){
      const data=sessionStorage.getItem(vaultKey(args.profileId))
      window.__083vault.reads++
      if(awaitingReadback===args.profileId&&data!==null){window.__083vault.matchedReadbacks++;awaitingReadback=null}
      return data
     }
     if(cmd==='save_podcast_profile'){
      if(typeof args.data!=='string')throw Error('Unexpected podcast fixture IPC shape')
      const data=JSON.parse(args.data)
      if(data.subscriptions.some(item=>item.feedUrl===feedUrl)) window.__083vault.subscribed=true
      sessionStorage.setItem(vaultKey(args.profileId),args.data)
      window.__083vault.writes++
      awaitingReadback=args.profileId
      return null
     }
     if(cmd==='fetch_feed_xml'&&opmlMode){
      const state=window.__245
      state.calls.push(args.url)
      if(args.url===atomUrl && state.recover) return atom
      if(args.url!==feedUrl) throw Error('Authored Feed request unavailable until explicitly retried.')
     }
     if(cmd==='fetch_feed_xml'&&args.url===feedUrl)return rss
     if(cmd==='start_download'&&admission){
      const trace=window.__089start
      if(args.url!==enclosure||args.title!==title||args.kind!=='audio'||args.extension!=='wav'){
       window.__083vault.unexpected.push('wrong download identity')
       throw Error('Only the authored podcast episode is authorized.')
      }
      const n=trace.attempts.push([args.url,args.kind,args.extension])
      if(n===1){
       await new Promise(resolve=>{trace.release=resolve})
       trace.release=null
      }
      if(n>3)throw Error('An unexpected fourth admission was attempted.')
      return {id:'owned-podcast-download-'+n,url:n===1?'https://fixture.invalid/unrelated.wav':args.url,title,
       kind:'audio',extension:'wav',status:n===2?'failed':'queued',downloadedBytes:0,totalBytes:0}
     }
     if(cmd==='open_stream'||cmd==='start_download'){
      window.__083vault.unexpected.push(cmd)
      throw new Error('No playback or download authorized for this status test')
     }
     return null
    },
   }
 },{feedUrl,rss,admission,enclosure,title,artwork,artworkId,broken,opmlMode,atomUrl,atom})
 const hit=loc=>width===390?loc.tap():loc.click()
 const saved=()=>p.evaluate(()=>({owner:localStorage.getItem('kinora.podcast.progress.v1'),guest:localStorage.getItem('kinora.podcast.progress.v1.guest')}))
 const denied=()=>p.evaluate(()=>window.__083denied.length)
 const refuse=on=>p.evaluate(on=>{window.__083Refuse=on},on)
 const markInbox=p.getByRole('button',{name:'Mark '+title+' as played',exact:true})
 const show=p.getByRole('button',{name:'Owned progress fixture (1)',exact:true})
 const sheet=p.getByRole('dialog',{name:'Owned progress fixture',exact:true})
 const mark=verb=>sheet.getByRole('button',{name:'Mark '+title+' '+verb,exact:true})
 const t=text=>p.getByText(text,{exact:true})
 const snapshot=async(name)=>{
  if(!evidence)return
  await mkdir(evidence,{recursive:true})
  await p.screenshot({path:path.join(evidence,width+'-'+name+'.png')})
 }
 await p.goto(origin.origin+'/podcasts')
 await subscribePodcastThroughSources(p,hit,feedUrl)
 await p.waitForFunction(()=>window.__083vault.subscribed&&window.__083vault.matchedReadbacks>0)
 await markInbox.waitFor()
 if(clipboard){
  // Exact authored RSS is selected through Sources and opened via the real
  // Podcasts route. Only refusal/held clipboard replies are controlled.
  await p.context().grantPermissions(['clipboard-read','clipboard-write'],{origin:origin.origin})
  const readActual=()=>p.evaluate(()=>navigator.clipboard.readText())
  const seedActual=value=>p.evaluate(value=>navigator.clipboard.writeText(value),value)
  const copy=sheet.locator('button[title="Copy podcast feed URL"]')
  const good=t('Copied RSS Feed URL'),bad=t('Could not access clipboard')
  const phases=[],screens=[]
  const record=async(label)=>{
   const file=width+'-083-podcast-copy-'+label+'.png'
   await mkdir(evidence,{recursive:true})
   const bytes=await p.screenshot({path:path.join(evidence,file),animations:'disabled'})
   screens.push({file,sha256:sha(bytes)})
   phases.push({label,actual:await readActual(),dialogVisible:await sheet.isVisible(),copiedFeedback:await good.count(),refusedFeedback:await bad.count()})
  }
  const installBoundary=mode=>p.evaluate(mode=>{
   if(window.__083CopyBoundary)throw Error('One authored boundary only')
   const clipboard=navigator.clipboard
   const prior=Object.getOwnPropertyDescriptor(clipboard,'writeText')
   const boundary={prior,calls:[],settlement:null}
   window.__083CopyBoundary=boundary
   Object.defineProperty(clipboard,'writeText',{configurable:true,value:value=>{
    boundary.calls.push(value)
    if(mode==='deny')return Promise.reject(new DOMException('Authored clipboard refusal','NotAllowedError'))
    return new Promise((resolve,reject)=>{boundary.settlement={resolve,reject}})
   }})
  },mode)
  const restoreBoundary=()=>p.evaluate(()=>{
   const {prior}=window.__083CopyBoundary
   if(prior)Object.defineProperty(navigator.clipboard,'writeText',prior)
   else delete navigator.clipboard.writeText
   delete window.__083CopyBoundary
  })
  const exactCall=()=>p.evaluate(()=>window.__083CopyBoundary.calls.slice())
  const settleBoundary=outcome=>p.evaluate(outcome=>{
   const pending=window.__083CopyBoundary.settlement
   if(!pending)throw Error('Expected exactly one held clipboard request')
   window.__083CopyBoundary.settlement=null
   if(outcome==='success')pending.resolve()
   else pending.reject(new DOMException('Authored held refusal','NotAllowedError'))
  },outcome)
  const settled=()=>p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  const open=async()=>{await hit(show);await sheet.waitFor();await copy.waitFor()}
  const close=async()=>{await hit(sheet.getByRole('button',{name:'Close',exact:true}));await sheet.waitFor({state:'hidden'})}
  const initial=await saved()
  const sentinel='083 authored podcast clipboard sentinel'
  await seedActual(sentinel)
  await open()
  assert.equal(await copy.innerText(),'Copy Feed Address')
  await installBoundary('deny')
  await hit(copy)
  await bad.waitFor()
  assert.deepEqual(await exactCall(),[feedUrl])
  assert.equal(await readActual(),sentinel)
  assert.equal(await good.count(),0)
  assert.equal(await copy.isEnabled(),true)
  await record('01-refused-no-success')
  await restoreBoundary()
  await bad.waitFor({state:'hidden'})
  await hit(copy)
  await sheet.getByRole('button',{name:'Copied',exact:true}).waitFor()
  await good.waitFor()
  assert.equal(await readActual(),feedUrl)
  await record('02-real-retry-readback')
  await good.waitFor({state:'hidden'})
  await p.waitForFunction(()=>document.querySelector('button[title="Copy podcast feed URL"]')?.textContent?.trim()==='Copy Feed Address')

  for(const outcome of ['success','failure']){
   await seedActual(sentinel)
   await installBoundary('hold')
   await hit(copy)
   await sheet.getByRole('button',{name:'Copying…',exact:true}).waitFor()
   assert.equal(await copy.getAttribute('aria-busy'),'true')
   assert.equal(await copy.isDisabled(),true)
   assert.deepEqual(await exactCall(),[feedUrl])
   await record('03-held-'+outcome+'-pending')
   await close()
   await open()
   await sheet.getByRole('button',{name:'Copy Feed Address',exact:true}).waitFor()
   await settleBoundary(outcome)
   await settled()
   assert.equal(await readActual(),sentinel)
   assert.equal(await good.count(),0,'Retired clipboard reply must not toast success')
   assert.equal(await bad.count(),0,'Retired clipboard reply must not toast failure')
   assert.equal(await copy.getAttribute('aria-busy'),'false')
   assert.equal(await copy.isEnabled(),true)
   await record('04-retired-'+outcome+'-no-feedback')
   await restoreBoundary()
  }
  await hit(copy)
  await sheet.getByRole('button',{name:'Copied',exact:true}).waitFor()
  await good.waitFor()
  assert.equal(await readActual(),feedUrl)
  await record('05-fresh-real-copy')
  await close()
  assert.deepEqual(await saved(),initial,'Clipboard actions cannot change podcast progress')
  assert.equal(mediaRequests.length,0)
  assert.deepEqual(await p.evaluate(()=>window.__083vault.unexpected),[])
  assert.deepEqual(errors,[])
  const result={...build,width,source:git('rev-parse',revision+':scripts/e2e/podcast-played-status.browser.mjs').toString().trim(),scope:'Actual Chromium clipboard; authored RSS and native-shaped podcast vault; controlled refusal/hold do not write clipboard; no installed native clipboard claim',phases,screens,mediaRequests,errors}
  await writeFile(path.join(evidence,width+'-083-podcast-clipboard.json'),JSON.stringify(result,null,2)+'\n')
  console.log(JSON.stringify(result))
 }else if(artwork){
  await hit(show)
  const frame=sheet.locator('.podcast-feed-cover.art')
  await frame.waitFor()
  if(artwork==='baseline'){
   await frame.locator('.art-fallback-branded').waitFor()
   assert.equal(await frame.locator('img').count(),0)
  }else{
   const img=frame.locator('img.is-loaded')
   await img.waitFor()
   const decoded=await img.evaluate(async el=>{
    await el.decode()
    const box=el.parentElement.getBoundingClientRect()
    return {src:el.currentSrc,w:el.naturalWidth,h:el.naturalHeight,frameRatio:box.width/box.height}
   })
   assert.deepEqual([decoded.src,decoded.w,decoded.h],[cover,192,192])
   assert.ok(Math.abs(decoded.frameRatio-1)<0.02,JSON.stringify(decoded))
   assert.equal(await frame.locator('.art-fallback-branded').count(),0)
  }
  const retained=await p.evaluate(id=>JSON.parse(localStorage.getItem('kinora.custom_artwork.v1')??'{}')[id]?.dataUrl,artworkId)
  assert.equal(retained,broken,'Runtime fallback must not silently delete the assignment')
  assert.deepEqual(errors,[])
  await snapshot('266-authored-artwork-'+artwork)
  console.log(JSON.stringify({build,width,artwork,authoredCover:sha(cover),customRetained:retained===broken,externalMediaRequests:mediaRequests}))
 }else if(opmlMode){
  await openPodcastSources(p,hit)
  const importFile=async entries=>{
   const selected=p.waitForEvent('filechooser')
   await hit(p.getByRole('button',{name:'Import OPML',exact:true}))
   const chooser=await selected
   const xml='<opml version="2.0"><body><outline text="Owned feeds">'+
    entries.map(url=>'<outline type="rss" xmlUrl="'+url+'" />').join('')+'</outline></body></opml>'
   await chooser.setFiles({name:'owned-list.opml',mimeType:'text/x-opml',buffer:Buffer.from(xml)})
  }
  await importFile([feedUrl+'#duplicate',atomUrl,'file:///not-a-feed'])
  await t('Imported 0 podcast feeds from OPML; 1 already subscribed; 1 could not be imported.').waitFor()
  assert.deepEqual(await p.evaluate(()=>window.__245.calls),[feedUrl,atomUrl])
  await p.evaluate(()=>{window.__245.recover=true})
  await importFile([atomUrl])
  await t('Imported 1 podcast feed from OPML.').waitFor()
  assert.deepEqual(await p.evaluate(()=>window.__245.calls),[feedUrl,atomUrl,atomUrl])
  const download=p.waitForEvent('download')
  await hit(p.getByRole('button',{name:'Export OPML',exact:true}))
  const exported=await download
  assert.equal(exported.suggestedFilename(),'kinora-podcasts.opml')
  const xml=await readFile(await exported.path(),'utf8')
  const urls=await p.evaluate(text=>Array.from(new DOMParser().parseFromString(text,'application/xml')
    .querySelectorAll('outline[xmlUrl]'),node=>node.getAttribute('xmlUrl')),xml)
  assert.deepEqual([...urls].sort(),[atomUrl,feedUrl].sort())
  await returnToPodcasts(p,hit)
  await p.getByRole('button',{name:'Mark Owned Atom episode as played',exact:true}).waitFor()
  await p.reload()
  const atomShow=p.getByRole('button',{name:'Owned Atom digest (1)',exact:true})
  await hit(atomShow)
  const atomSheet=p.getByRole('dialog',{name:'Owned Atom digest',exact:true})
  const atomArt=atomSheet.locator('.podcast-feed-cover img.is-loaded')
  await atomArt.waitFor()
  assert.deepEqual(await atomArt.evaluate(async img=>{
   await img.decode()
   return [img.naturalWidth,img.naturalHeight,img.currentSrc]
  }),[192,192,atomCover])
  await hit(atomSheet.getByRole('button',{name:'Queue Owned Atom episode',exact:true}))
  await t('Added to queue: Owned Atom episode').waitFor()
  const queue=()=>JSON.parse(sessionStorage.getItem('fixture-083-vault:default')??'{}').queue??[]
  await p.waitForFunction(()=>JSON.parse(sessionStorage.getItem('fixture-083-vault:default')??'{}').queue?.length===1)
  const queued=await p.evaluate(queue)
  assert.deepEqual(queued.map(item=>[item.name,item.mediaType,item.streamUrl]),
    [['Owned Atom episode','podcast','https://fixture.invalid/owned-atom.wav']])
  await p.reload()
  await p.getByRole('button',{name:'Owned Atom digest (1)',exact:true}).waitFor()
  assert.deepEqual(await p.evaluate(queue),queued)
  assert.deepEqual(errors,[])
  assert.deepEqual(mediaRequests,[])
  await snapshot('245-atom-feed-and-queue')
  console.log(JSON.stringify({build,width,ownedShowArt:sha(atomCover),urls,partialImportRecovery:true,atomQueueAction:true}))
 }else if(admission){
  const trigger=p.getByRole('button',{name:/^Background tasks, \d+ running$/})
  const tasks=p.getByRole('group',{name:'Background Tasks',exact:true})
  const startTask=()=>tasks.locator('.ds-task-item').filter({has:p.getByText('Start download',{exact:true})}).first()
  const showTasks=async()=>{
   if(await trigger.getAttribute('aria-expanded')!=='true')await hit(trigger)
   await tasks.waitFor()
  }
  const startEpisode=async()=>{
   if(await tasks.isVisible())await hit(trigger)
   await hit(show)
   await hit(sheet.getByRole('button',{name:'Download '+title,exact:true}))
  }
  const closeEpisode=async()=>{
   await hit(sheet.getByRole('button',{name:'Close',exact:true}))
   await sheet.waitFor({state:'hidden'})
  }
  await startEpisode()
  await p.waitForFunction(()=>typeof window.__089start.release==='function')
  await closeEpisode()
  await showTasks()
  await startTask().getByText('Active',{exact:true}).waitFor()
  assert.equal(await startTask().getByRole('progressbar').getAttribute('aria-valuenow'),null)
  assert.doesNotMatch(await startTask().innerText(),/fixture\.invalid|Owned test episode/)
  await snapshot('admission-indeterminate')
  await p.evaluate(()=>window.__089start.release())
  await startTask().getByText('Not confirmed',{exact:true}).waitFor()
  assert.equal(await t('Downloading episode: '+title).count(),0)
  await startEpisode()
  await sheet.getByRole('button',{name:'Download '+title,exact:true}).waitFor()
  await closeEpisode()
  await showTasks()
  await startTask().getByText('Failed',{exact:true}).waitFor()
  assert.equal(await t('Downloading episode: '+title).count(),0)
  await startEpisode()
  await t('Downloading episode: '+title).waitFor()
  await closeEpisode()
  await showTasks()
  await startTask().getByText('Download queued. Follow the transfer in Downloads.',{exact:true}).waitFor()
  assert.doesNotMatch(await startTask().innerText(),/file is complete/)
  const attempts=await p.evaluate(()=>window.__089start.attempts)
  assert.deepEqual(attempts,Array.from({length:3},()=>[enclosure,'audio','wav']))
  assert.equal(mediaRequests.length,0)
  assert.deepEqual(await p.evaluate(()=>window.__083vault.unexpected),[])
  assert.deepEqual(errors,[])
  await snapshot('confirmed-queue-admission')
  const result={...build,width,admission:true,attempts,mediaRequests}
  if(evidence)await writeFile(path.join(evidence,width+'-podcast-download-admission.json'),JSON.stringify(result,null,2)+'\n')
  console.log(JSON.stringify(result))
 } else {
 const initial=await saved()
 const retainedOwnerItem=JSON.parse(initial.owner)['owner-sentinel']
 assert.equal(retainedOwnerItem.positionMs,31000)
 await refuse(true)
 await hit(markInbox)
 await p.waitForFunction(()=>window.__083denied.length===1)
 assert.deepEqual(await saved(),initial)
 assert(await markInbox.isVisible())
 const inboxError=t('Could not mark this episode as played. Try again.')
 if(old)assert.equal(await inboxError.count(),0)
 else await inboxError.waitFor()
 await snapshot('inbox-refused')
 await refuse(false)
 await hit(markInbox)
 await markInbox.waitFor({state:'hidden'})
 const markedFocus=p.getByRole('heading',{name:'Podcasts & Audio Series',exact:true})
 const focusPreserved=await markedFocus.evaluate(el=>el===document.activeElement)
 const expectedFocus=process.env.KINORA_274_PODCAST_FOCUS
 if(expectedFocus)assert.equal(focusPreserved,expectedFocus==='candidate','Successful last-row removal should focus the stable heading without opening the mobile keyboard')
 const played=await saved()
 assert.equal(played.guest,initial.guest)
 const parsed=JSON.parse(played.owner)
 const [[episodeId,entry]]=Object.entries(parsed).filter(([id])=>id!=='owner-sentinel')
 assert.equal(Object.keys(parsed).length,2)
 assert.deepEqual(parsed['owner-sentinel'],retainedOwnerItem)
 assert.equal(entry.isFinished,true)
 await hit(show)
 await sheet.waitFor()
 await mark('unplayed').waitFor()
 await refuse(true)
 await hit(mark('unplayed'))
 await p.waitForFunction(()=>window.__083denied.length===2)
 assert.deepEqual(await saved(),played)
 assert(await mark('unplayed').isVisible())
 const falseMessage=t('Marked "'+title+'" as unplayed')
 const failedMessage=t('Could not save the played status. Try again.')
 if(old) await falseMessage.waitFor()
 else {
  await failedMessage.waitFor()
  assert.equal(await falseMessage.count(),0)
 }
 await snapshot(old?'modal-false-success':'modal-refused')
 await refuse(false)
 await hit(mark('unplayed'))
 await mark('played').waitFor()
 assert.equal((await saved()).guest,initial.guest)
 assert.equal(JSON.parse((await saved()).owner)[episodeId].isFinished,false)
 assert.equal(await denied(),2)
 await hit(sheet.getByRole('button',{name:'Close',exact:true}))
 await markInbox.waitFor()
 await p.reload()
 await markInbox.waitFor()
 assert.equal(JSON.parse((await saved()).owner)[episodeId].isFinished,false)
 assert.equal((await saved()).guest,initial.guest)
 assert.deepEqual(JSON.parse((await saved()).owner)['owner-sentinel'],retainedOwnerItem)
 assert.equal(mediaRequests.length,0,'Episode status update may not fetch media')
 assert.deepEqual(await p.evaluate(()=>window.__083vault.unexpected),[],'No native media admission or download')
 assert.deepEqual(errors,[])
 await snapshot('after-confirmed-reload')
 const result={...build,width,old,episodeId,focusPreserved,refusedInbox:true,refusedModal:true,receiptPreserved:true,confirmedReload:true,guestUnchanged:true,audioRequests:mediaRequests.length}
 if(evidence)await writeFile(path.join(evidence,width+'-podcast-played-status.json'),JSON.stringify(result,null,2)+'\n')
 console.log(JSON.stringify(result))
 }
}finally{await b.close()}
