import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const anchor='4ae1bc43c93bffb5b627783bf11de9742c66c7d5' // exact post-#098 baseline
const origin=new URL(process.env.KINORA_ORIGIN).origin
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const git=args=>execFileSync('git',args,{encoding:'utf8'}).trim()
const head=git(['rev-parse','HEAD'])
assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA)
assert.equal(git(['merge-base','--is-ancestor',anchor,head]),'')
const before={
 'src/screens/Sources.tsx':'b0eb66abd790419749703ebb9aca115e94512304',
 'src/state/playlists.ts':'33fa2a104cc5b7750adc0cd3728e1662d3cd6e57',
 'src/state/store.tsx':'e20c3b471ffb99188591082b2248ba922575b915',
 'src/lib/native.ts':'425279074d6cbfaaeae9fbea472fd956e1d6af89',
 'src/components/BackgroundTaskCenter.tsx':'0cf4f76dd5c5871c3702a2a17cd53a9e26470119',
}
const red=process.env.KINORA_089_REMOUNT_OLD==='1'
const actorMode=process.env.KINORA_089_ACTOR_EVIDENCE==='1'
const warningMode=process.env.KINORA_089_WARNING_EVIDENCE==='1'
const epgMode=process.env.KINORA_098_EPG_ALERTS==='1'
if(epgMode)assert.ok(!red&&!actorMode&&!warningMode)
if(warningMode)assert.ok(!red,'Use the exact candidate path for the import warning proof')
if(red)assert.ok(!actorMode,'Run ordinary RED independently; use Technical actor evidence on GREEN')
for(const [file,expected] of Object.entries(before))assert.equal(git(['rev-parse',anchor+':'+file]),expected,file)
const working=Object.fromEntries(await Promise.all(Object.keys(before).map(async p=>[p,sha(await readFile(p))])))
if(red){
 for(const [file,expected] of Object.entries(before)){
  assert.equal(git(['rev-parse',head+':'+file]),expected,file)
  assert.equal(git(['hash-object',file]),expected,'Do not run RED with candidate edits: '+file)
 }
}
const served=await fetch(origin+'/sources')
assert.ok(served.ok)
const index=sha(Buffer.from(await served.arrayBuffer()))
assert.equal(index,sha(await readFile(path.resolve(process.env.KINORA_089_DIST_INDEX??'dist/index.html'))))
const req=createRequire(process.env.PW_REQUIRE)
const {chromium}=req('playwright-core')
const bundled=process.env.KINORA_CHROMIUM?null:req('@sparticuz/chromium')
const lambda=bundled?.default??bundled
const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await lambda.executablePath(),args:lambda?.args,headless:true})
const out=path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
await mkdir(out,{recursive:true})
const widthOnly=Number(process.env.KINORA_089_WIDTH)
assert.ok([1440,390].includes(widthOnly),'Run one viewport per Chromium process')
const widths=[widthOnly]
const result={anchor,head,index,before,working,red,actorMode,warningMode,epgMode,records:[],failures:[]}
const src='pl-owned-089-remount', label='Owned queued playlist', trackTask='Refreshing '+label
const guideId='gd-owned-098', guideName='Owned weather listings', guideUrl='https://owned-remount.invalid/listings.xml'
const owner='Fixture source owner', guest='Fixture source Guest', guestId='qa-089-guest'
try{
 for(const width of widths){
  const touch=width===390
  const ctx=await browser.newContext({viewport:{width,height:touch?844:900},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  const page=await ctx.newPage()
  page.setDefaultTimeout(11000)
  const errors=[],foreign=[],phases=[]
  page.on('pageerror',e=>errors.push(e.message))
  const hit=l=>touch?l.tap():l.click()
  const shot=name=>page.screenshot({path:path.join(out,width+'-'+name+'.png'),animations:'disabled'})
  try{
   await ctx.route('**/*',request=>{
    const u=new URL(request.request().url())
    if(u.origin===origin||u.protocol==='data:')return request.continue()
    foreign.push(u.origin);return request.abort()
   })
   await ctx.addInitScript(({src,label,owner,guest,guestId,actorMode,warningMode,epgMode,guideId,guideName,guideUrl})=>{
    if(location.hostname!=='127.0.0.1')return
    const version='0.6.2', now=Date.now(), sourceURL='https://owned-remount.invalid/playlist.m3u'
    const put=(k,v)=>{if(localStorage.getItem(k)===null)localStorage.setItem(k,JSON.stringify(v))}
    const prefs={demoMode:false,viewMode:'desktop',layoutMode:'standard',sidebarCollapsed:false,soundFeedback:false,refreshSchedule:'manual',contextualGuidance:false,...(actorMode||epgMode?{taskFeedbackDetail:'technical'}:{}),...(epgMode?{refreshAlerts:true}:{})}
    const setup={version:2,status:'completed',path:'easy',step:'done',interests:['tv'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}
    put('kinora.profiles.v1',[
     {id:'default',name:owner,avatarColor:'#ae2733',avatarIcon:'user',isKids:false,createdAt:1},
     {id:guestId,name:guest,avatarColor:'#15658e',avatarIcon:'user',isKids:false,createdAt:2},
    ])
    if(localStorage.getItem('kinora.active_profile.v1')===null)localStorage.setItem('kinora.active_profile.v1','default')
    if(localStorage.getItem('kinora.version.v1')===null)localStorage.setItem('kinora.version.v1',version)
    put('kinora.prefs.v2',prefs)
    put('kinora.prefs.v2.'+guestId,prefs)
    put('kinora.onboarding.v2',setup)
    put('kinora.onboarding.v2.'+guestId,setup)
    for(const p of ['default',guestId])put('kinora.whats_new_seen.v2.'+p,{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})

    const source=(group,count)=>Array.from({length:count},(_,i)=>({
     key:'owned-'+group+'-'+i,name:'Owned '+group+' '+(i+1),tvgId:null,group:'Fixture channels',
     logo:null,language:null,country:null,chno:i+1,
     streamUrl:'https://owned-remount.invalid/no-playback/'+group+'/'+i,
     streamDisplay:'https://owned-remount.invalid/…',
    }))
    const show={A:source('A',1),B:source('B',2),C:source('C',3)}
    const report=type=>({channels:show[type],skipped:warningMode&&type==='C'?1:0,duplicates:0,warnings:warningMode&&type==='C'?['Line 8: skipped a missing stream address.']:[],host:'owned-remount.invalid'})
    const savedFormat=type=>({
     sources:[{id:src,origin:'url',url:sourceURL,label:'Owned fixture address',name:label,addedAt:now-10000,lastSuccess:now-5000,
      skipped:0,duplicates:0,channels:show[type].map(({key,tvgId,name,group,chno,logo})=>({key,tvgId,name,group,chno,logo}))}],
     guides:epgMode?[{id:guideId,name:guideName,origin:'url',url:guideUrl,label:'Owned guide address',addedAt:now-10000,lastSuccess:now-5000,playlists:[src]}]:[],
     mappings:[],xtreamSources:[],notice:null,
    })
    window.isTauri=true
    window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
    const data=window.__089={holds:new Map(),calls:[],dispatches:0,finished:[],saves:[],unexpected:[],flipProbe:false,legal:'A'}
    data.release=(n,type)=>{
     const settle=data.holds.get(n)
     if(!settle||!(n===2&&type==='B'||n===3&&type==='C'))throw Error('Unplanned playlist fixture settlement')
     data.holds.delete(n)
     settle(type)
    }
    const guideSummary=(programmes,warnings=[])=>({channels:1,programmes,
     first:programmes?now-3600000:null,last:programmes?now+3600000:null,
     fetchedAt:Date.now(),skipped:warnings.length,duplicates:0,warnings})
    const epg=window.__098Guide={calls:[],holds:new Map(),finished:[]}
    epg.release=(n)=>{
     const settle=epg.holds.get(n)
     if(!settle)throw Error('Unknown authored XMLTV operation.')
     epg.holds.delete(n)
     settle(n===1?guideSummary(5,['Owned parser warning: omitted one malformed listing.']):
       n===2?{...guideSummary(0),warnings:'invalid receipt type'}:guideSummary(0))
    }
    window.__TAURI_INTERNALS__={
     metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},
     transformCallback(){return 1},unregisterCallback(){},convertFileSrc:v=>v,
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
       case 'app_info':return {name:'Kinora',version,os:'linux',arch:'x86_64',profile:'release',tauriVersion:'2.0.0'}
       case 'get_platform_mode':return {mode:'desktop',serverUrl:null,isServerActive:false,trustedDevicesCount:0,activeConnections:0}
       case 'load_sources':return savedFormat(data.legal)
       case 'plugin:event|listen':return 1
       case 'get_local_libraries':case 'check_local_media_changes':case 'dvr_get_recordings':case 'dvr_get_rules':case 'get_downloads':return []
       case 'get_local_media_catalogue':return {movies:[],series:[],music:[],totalMediaBytes:0}
       case 'save_sources': {
        const saved=args.saved?.sources?.find(item=>item.id===src)
        if(!saved||!Array.isArray(saved.channels)){data.unexpected.push('save_sources shape');throw Error('Unexpected authored source save')}
        data.saves.push({keys:saved.channels.map(({key})=>key),count:saved.channels.length})
        return null
       }
       case 'fetch_playlist': {
        if(args.url!==sourceURL){data.unexpected.push('playlist target');throw Error('Only the owned configured playlist is authorized')}
        const n=++data.dispatches, actor=localStorage.getItem('kinora.active_profile.v1')
        data.calls.push({n,actor,phase:n===1?'startup':data.flipProbe?'optional profile switch':n===2?'manual original':n===3?'manual retry':'unexpected'})
        if(n===1){data.finished.push({n,type:'A'});return report('A')}
        if(data.flipProbe){data.finished.push({n,type:data.legal});return report(data.legal)}
        if(n!==2&&n!==3){data.unexpected.push('extra playlist request');throw Error('Unplanned playlist request')}
        const type=await new Promise(resolve=>data.holds.set(n,resolve))
        if(type==='C')data.legal='C'
        data.finished.push({n,type})
        return report(type)
       }
       case 'load_guide': {
        if(epgMode&&args.id===guideId)return guideSummary(2)
        data.unexpected.push(cmd);throw Error('Only the authored XMLTV guide may be loaded.')
       }
       case 'fetch_guide': {
        if(!epgMode||args.id!==guideId||args.url!==guideUrl||epg.calls.length>=3){
         data.unexpected.push(cmd);throw Error('Only the authored XMLTV refresh may be fetched.')
        }
        const n=epg.calls.push({id:args.id,sequence:epg.calls.length+1})
        const response=await new Promise(resolve=>epg.holds.set(n,resolve))
        epg.finished.push(n)
        return response
       }
       case 'open_stream':case 'open_local_media_stream':case 'start_download':case 'scan_local_library':
        data.unexpected.push(cmd);throw Error('No playback, native scan or download requested')
       default:return null
      }
     }
    }
   },{src,label,owner,guest,guestId,actorMode,warningMode,epgMode,guideId,guideName,guideUrl})

   await page.goto(origin+'/sources',{waitUntil:'domcontentloaded'})
   const btn=(name,scope=page)=>scope.getByRole('button',{name,exact:true})
   const escaped=label
   const sourceRow=page.getByRole('button',{name:new RegExp('^'+escaped+', .*Open details$')})
   const details=page.getByRole('dialog',{name:label,exact:true})
   const refresh=details.getByRole('button',{name:'Refresh now',exact:true})
   const cancel=details.getByRole('button',{name:'Cancel',exact:true})
   const pop=page.getByRole('group',{name:'Background Tasks',exact:true})
   const trigger=page.getByRole('button',{name:/^Background tasks, \d+ running$/})
   const taskRows=()=>pop.locator('.ds-task-item').filter({has:page.getByText(trackTask,{exact:true})})
   const badge=(row,text)=>row.locator('.ds-task-status-pill').filter({hasText:new RegExp('^'+text+'$')})
   const state=()=>page.evaluate(guestId=>({
    actor:localStorage.getItem('kinora.active_profile.v1'),guestPrefs:localStorage.getItem('kinora.prefs.v2.'+guestId),
    calls:window.__089.calls.slice(),holds:[...window.__089.holds.keys()],finished:window.__089.finished.slice(),
    saves:window.__089.saves.slice(),unexpected:window.__089.unexpected.slice(),
   }),guestId)
   const note=async label=>{const all=await state();phases.push({label,actor:all.actor,requests:all.calls,holds:all.holds,finished:all.finished,saves:all.saves})}
   const settled=async n=>{
    await page.waitForFunction(n=>window.__089.finished.some(r=>r.n===n),n)
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
   }
   const release=(n,type)=>page.evaluate(({n,type})=>window.__089.release(n,type),{n,type})
   const openSheet=async ()=>{
    await hit(sourceRow)
    await details.waitFor()
   }
   const closeSheet=async ()=>{
    await hit(btn('Close',details))
    await details.waitFor({state:'hidden'})
    assert.equal(await page.locator('.playlist-detail').count(),0,'Require actual content unmount, not hiding an existing detail instance')
   }
   const openTasks=async ()=>{
    await trigger.waitFor()
    if(await trigger.getAttribute('aria-expanded')!=='true')await hit(trigger)
    await pop.waitFor()
   }
   const closeTasks=async ()=>{
    if(await pop.isVisible())await hit(trigger)
    await pop.waitFor({state:'hidden'})
   }
   const originalId=async row=>{
    const ids=await row.getByText(/Operation ID:/).locator('code').allTextContents()
    assert.equal(ids.length,1,'Technical actor claimant must have a real current operation ID')
    assert.match(ids[0],/^task-/)
    return ids[0]
   }
   const waitHold=n=>page.waitForFunction(n=>window.__089.holds.has(n),n)
   const rowsNow=async count=>page.waitForFunction(({count,title})=>
    [...document.querySelectorAll('.ds-task-pop .ds-task-item-name')].filter(el=>el.textContent===title).length===count,
    {count,title:trackTask})

   if(epgMode){
    const guideButton=page.getByRole('button',{name:new RegExp('^'+guideName+', programme guide, .*Open details$')})
    const sheet=page.getByRole('dialog',{name:guideName,exact:true})
    const notices=page.getByRole('dialog',{name:'Notification Center',exact:true})
    const center=page.getByRole('button',{name:/^Notifications and reminders,/})
    const update=sheet.getByRole('button',{name:'Update now',exact:true})
    const tasks=()=>pop.locator('.ds-task-item').filter({has:page.getByText('Updating '+guideName,{exact:true})})
    const openGuide=async()=>{await hit(guideButton);await sheet.waitFor()}
    const closeGuide=async()=>{await hit(btn('Close',sheet));await sheet.waitFor({state:'hidden'})}
    const receipts=[]
    await guideButton.waitFor()
    await page.waitForFunction(name=>Array.from(document.querySelectorAll('.source-main'))
     .some(el=>el.getAttribute('aria-label')?.includes(name+', programme guide, Saved · 2 programmes')),guideName)
    const cycle=async (n,outcome,title,body,level)=>{
     await openGuide()
     await hit(update)
     await page.waitForFunction(n=>window.__098Guide.holds.has(n),n)
     await closeGuide()
     await openTasks()
     // A Playwright has locator is re-rooted inside each row. Do not search
     // for the parent Background Tasks group inside its own child row.
     const active=tasks().filter({has:page.locator('.ds-task-status-pill').filter({hasText:/^Active$/})})
     await active.waitFor()
     const id=await originalId(active)
     const owned=tasks().filter({has:page.locator('code').getByText(id,{exact:true})})
     await hit(trigger)
     await pop.waitFor({state:'hidden'})
     await page.evaluate(n=>window.__098Guide.release(n),n)
     await openTasks()
     await badge(owned,outcome).waitFor()
     assert.equal(await originalId(owned),id)
     await closeTasks()
     await hit(center)
     const notice=notices.locator('.ds-notif-item').filter({has:page.getByText(title,{exact:true})})
     await notice.getByText(body,{exact:true}).waitFor()
     assert.ok((await notice.getAttribute('class')).includes('ds-notif-item-'+level))
     assert.equal(await notice.count(),1)
     assert.equal(await notices.getByText('TV Guide updated: '+guideName,{exact:true}).count(),0)
     assert.equal(await notices.getByText('Owned parser warning: omitted one malformed listing.',{exact:true}).count(),0)
     await shot('098-epg-'+n)
     await hit(btn('Close notification center',notices))
     await notices.waitFor({state:'hidden'})
     receipts.push({id,outcome,title,level})
    }
    await cycle(1,'Done with warnings','TV Guide updated with warnings: '+guideName,
     '5 programmes loaded. 1 import warning. Check Sources for details.','warning')
    await cycle(2,'Failed','TV Guide update failed: '+guideName,
     'Previously loaded listings are still shown. Check Sources for the failure.','warning')
    assert.match(await guideButton.getAttribute('aria-label'),/Refresh failed · 5 programmes kept/)
    await cycle(3,'Done','TV Guide update returned no listings: '+guideName,'No programmes were returned.','info')
    assert.match(await guideButton.getAttribute('aria-label'),/No programmes listed/)
    assert.equal(new Set(receipts.map(x=>x.id)).size,3)
    assert.deepEqual(await page.evaluate(()=>window.__098Guide.finished),[1,2,3])
    assert.deepEqual((await state()).unexpected,[])
    assert.deepEqual(errors,[])
    result.records.push({width,receipts,blockedOrigins:[...new Set(foreign)]})
    continue
   }
   await sourceRow.waitFor()
   await settled(1)
   await page.waitForFunction(name=>[...document.querySelectorAll('.source-main')].some(e=>e.getAttribute('aria-label')?.startsWith(name+', Parsed · 1 channel.')) ,label)
   const initial=await state()
   assert.equal(initial.actor,'default')
   assert.deepEqual(initial.calls,[{n:1,actor:'default',phase:'startup'}])
   assert.equal(await trigger.count(),0,'No task receipt was emitted for automatic startup fetch')
   await openSheet()
   await details.getByText('1 in 1 group',{exact:true}).waitFor()
   await hit(refresh)
   await waitHold(2)
   await cancel.waitFor()
   await closeSheet()

   await openTasks();await rowsNow(1)
   const first=taskRows().first()
   await badge(first,'Active').waitFor()
   const progress=first.getByRole('progressbar')
   await progress.waitFor()
   assert.equal(await progress.getAttribute('aria-valuenow'),null)
   const firstId=actorMode?await originalId(first):null
   await note('held-first-manual-task-after-unmount')
   await shot('held-task-after-detail-unmount')
   await closeTasks()

   await openSheet()
   await cancel.waitFor()
   assert.deepEqual((await state()).holds,[2])
   await hit(cancel)
   await details.getByText('Refresh cancelled',{exact:true}).waitFor()
   await details.getByText('The last imported channels are unchanged.',{exact:true}).waitFor()
   await details.getByText('1 in 1 group',{exact:true}).waitFor()
   await shot('sources-acknowledged-cancel')
   await closeSheet()

   await openTasks()
   await badge(first,red?'Active':'Cancelled').waitFor()
   if(!red)assert.equal(await first.getByRole('progressbar').count(),0)
   await note('task-immediately-after-real-cancel')
   await shot('task-just-after-cancel')
   await release(2,'B')
   await settled(2)
   await badge(first,red?'Done':'Cancelled').waitFor()
   if(actorMode)assert.equal(await originalId(first),firstId)
   await note('late-discarded-bytes-must-not-publish-task-success')
   await shot('late-transport-settled')
   await closeTasks()

   await openSheet()
   await details.getByText('Refresh cancelled',{exact:true}).waitFor()
   await details.getByText('1 in 1 group',{exact:true}).waitFor()
   assert.ok((await state()).saves.every(x=>x.keys.every(key=>!key.startsWith('owned-B-'))),'Never persist cancelled playlist B')
   await hit(refresh)
   await waitHold(3)
   await cancel.waitFor()
   await closeSheet()
   await openTasks();await rowsNow(2)
   const fresh=taskRows().first(),oldTask=taskRows().nth(1)
   await badge(fresh,'Active').waitFor()
   await badge(oldTask,red?'Done':'Cancelled').waitFor()
   const freshId=actorMode?await originalId(fresh):null
   if(actorMode){assert.notEqual(freshId,firstId);assert.equal(await originalId(oldTask),firstId)}
   await release(3,'C')
   await settled(3)
   await badge(fresh,warningMode?'Done with warnings':'Done').waitFor()
   if(warningMode){
    assert.equal(await badge(fresh,'Done').count(),0,'A warning-bearing success must not appear clean')
    assert.equal(await fresh.getByText('Line 8: skipped a missing stream address.',{exact:true}).count(),0,'Keep raw parser details in the source view')
    if(actorMode)await fresh.getByText('1 import warning. See source details.',{exact:true}).waitFor()
   }
   await badge(oldTask,red?'Done':'Cancelled').waitFor()
   if(actorMode)assert.equal(await originalId(fresh),freshId)
   await note('fresh-accepted-retry')
   await shot('fresh-retry-terminal-distinct')
   await closeTasks()

   await openSheet()
   await details.getByText('3 in 1 group',{exact:true}).waitFor()
   if(warningMode){
    await hit(details.getByText('Import notes (1)',{exact:true}))
    await details.getByText('Line 8: skipped a missing stream address.',{exact:true}).waitFor()
   }
   assert.equal(await details.getByText('Refresh cancelled',{exact:true}).count(),0)
   await page.waitForFunction(()=>window.__089.saves.some(entry=>entry.keys.join(',')==='owned-C-0,owned-C-1,owned-C-2'))
   await shot('fresh-accepted-source-readback')
   await closeSheet()
   const final=await state()
   assert.equal(final.actor,'default')
   assert.deepEqual(final.calls.map(x=>[x.n,x.actor,x.phase]),[[1,'default','startup'],[2,'default','manual original'],[3,'default','manual retry']])
   assert.deepEqual(final.finished,[{n:1,type:'A'},{n:2,type:'B'},{n:3,type:'C'}])
   assert.deepEqual(final.holds,[])
   assert.deepEqual(final.unexpected,[])
   assert.equal(final.guestPrefs,initial.guestPrefs,'Owner’s operations cannot write Guest prefs')
   assert.ok(final.saves.every(x=>x.keys.every(key=>!key.startsWith('owned-B-'))))

   // Optional *only* after technical owner projection is present. Separate
   // from the 3-request owner witness; extra automatic source refresh after
   // switching actor is permitted only to re-read the harmless confirmed C.
   if(actorMode){
    await page.evaluate(()=>{window.__089.flipProbe=true})
    await hit(btn('Profile: '+owner))
    const other=page.getByRole('menu',{name:'Profile Switcher',exact:true})
    await hit(other.getByRole('menuitem',{name:guest,exact:true}))
    await btn('Profile: '+guest).waitFor()
    await page.waitForFunction(id=>localStorage.getItem('kinora.active_profile.v1')===id,guestId)
    if(await trigger.isVisible()){
     await openTasks()
     assert.equal(await pop.getByText(firstId,{exact:true}).count(),0)
     assert.equal(await pop.getByText(freshId,{exact:true}).count(),0)
     await closeTasks()
    }
    assert.equal((await state()).guestPrefs,initial.guestPrefs)
   }
   assert.deepEqual(errors,[])
   assert.deepEqual((await state()).unexpected,[])
   result.records.push({width,firstId,freshId,phases,blockedOrigins:[...new Set(foreign)]})
  }catch(error){
   await shot('failed').catch(()=>{})
   result.failures.push({width,error:error.stack,phases,errors,blockedOrigins:[...new Set(foreign)]})
  }finally{await ctx.close()}
 }
}finally{
 await browser.close()
 await writeFile(path.join(out,'089-playlist-remount-cancel-retry.json'),JSON.stringify(result,null,2)+'\n')
}
assert.deepEqual(result.failures,[])
