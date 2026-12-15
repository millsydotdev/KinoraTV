#!/usr/bin/env node
// Actual Podcasts manual mark flow, authored RSS and isolated browser storage only.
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
const enclosure='https://fixture.invalid/owned-episode.wav'
const title='Owned test episode'
const width=Number(process.env.KINORA_083_WIDTH ?? 390)
assert([390,1440].includes(width))
const old=process.env.KINORA_083_EXPECT_OLD==='1'
const admission=process.env.KINORA_089_PODCAST_ADMISSION==='1'
if(admission){
 assert.ok(!old&&process.env.KINORA_E2E_EXPECTED_SHA)
 const served=await fetch(origin.origin+'/podcasts')
 assert.equal(sha(Buffer.from(await served.arrayBuffer())),build.indexSha256)
}
const rss='<?xml version="1.0"?><rss version="2.0"><channel><title>Owned progress fixture</title><link>'+origin.origin+'</link><description>Authored feed</description><item><title>'+title+'</title><guid isPermaLink="false">owned-played-mark</guid><pubDate>Mon, 07 Dec 2026 10:00:00 GMT</pubDate><enclosure url="'+enclosure+'" length="80000" type="audio/wav"/></item></channel></rss>'
const b=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await lambda.executablePath(),args:lambda?.args,headless:true})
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
 await p.addInitScript(({feedUrl,rss,admission,enclosure,title})=>{
   const seed=(k,v)=>{if(localStorage.getItem(k)===null)localStorage.setItem(k,JSON.stringify(v))}
   seed('kinora.profiles.v1',[{id:'default',name:'Owned Podcast QA',avatarColor:'#e32643',avatarIcon:'user',isKids:false,createdAt:1}])
   localStorage.setItem('kinora.active_profile.v1','default')
   seed('kinora.prefs.v2',{themeMode:'dark',demoMode:false})
   seed('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[]})
   seed('kinora.whats_new_seen.v2.default',{versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]})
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
 },{feedUrl,rss,admission,enclosure,title})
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
 await p.getByRole('textbox',{name:'Podcast RSS feed URL',exact:true}).fill(feedUrl)
 await hit(p.getByRole('button',{name:'Subscribe Feed',exact:true}))
 await p.waitForFunction(()=>window.__083vault.subscribed&&window.__083vault.matchedReadbacks>0)
 await markInbox.waitFor()
 if(admission){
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
 const result={...build,width,old,episodeId,refusedInbox:true,refusedModal:true,receiptPreserved:true,confirmedReload:true,guestUnchanged:true,audioRequests:mediaRequests.length}
 if(evidence)await writeFile(path.join(evidence,width+'-podcast-played-status.json'),JSON.stringify(result,null,2)+'\n')
 console.log(JSON.stringify(result))
 }
}finally{await b.close()}
