import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const origin=new URL(process.env.KINORA_ORIGIN).origin
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const git=args=>execFileSync('git',args,{encoding:'utf8'}).trim()
const head=git(['rev-parse','HEAD'])
assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA)
const srcs=['src/components/BackgroundTaskCenter.tsx','src/components/PageHeader.tsx','src/screens/settings/SettingsSystemSections.tsx','src/screens/LocalMediaTab.tsx','src/state/localMedia.tsx','src/lib/native.ts','src/state/store.tsx','src/screens/Settings.tsx']
const source=Object.fromEntries(srcs.map(p=>[p,git(['rev-parse',head+':'+p])]))
const expectedBoundary={'src/state/localMedia.tsx':'839b2790d0b699985042524726e207d506b55bfc','src/lib/native.ts':'425279074d6cbfaaeae9fbea472fd956e1d6af89'}
for(const [p,hash] of Object.entries(expectedBoundary))assert.equal(source[p],hash,'Review transport anchors before replay: '+p)
const old=process.env.KINORA_098_TASK_OLD==='1'
if(old){
 assert.equal(source[srcs[0]],'9fe72631f326860aa573d29b528755594b60c410')
 assert.equal(source[srcs[2]],'b664ecb0c08db425a44ae13c7a0247bca84602c5')
 assert.equal(source[srcs[3]],'f3b852160e8e1c5fc5ddb870c485dbe6570ac8c7')
}
const sha=x=>createHash('sha256').update(x).digest('hex')
const actualSource=Object.fromEntries(await Promise.all(srcs.map(async p=>[p,sha(await readFile(p))])))
const response=await fetch(origin+'/')
assert.ok(response.ok)
const index=sha(Buffer.from(await response.arrayBuffer()))
assert.equal(index,sha(await readFile(path.resolve(process.env.KINORA_098_DIST_INDEX??'dist/index.html'))),'Need actual exact compiled loopback dist')
const out=path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
await mkdir(out,{recursive:true})
const width=Number(process.env.KINORA_098_WIDTH)
assert.ok([1440,390].includes(width),'Set KINORA_098_WIDTH to 1440 or 390; run one browser process per width')
const targets=[width]
const req=createRequire(process.env.PW_REQUIRE)
const { chromium }=req('playwright-core')
const bundled=process.env.KINORA_CHROMIUM?null:req('@sparticuz/chromium')
const executable=bundled?.default??bundled
const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await executable.executablePath(),args:executable?.args,headless:true})
const summary={head,index,source,actualSource,old,records:[],failures:[]}
const owner='Owned Task Tester', guest='Guest Task Tester', guestId='qa-task-guest'
const library={id:'lib_098_fd',name:'Owned Task Scan Folder',mediaType:'movies',folders:['/fixture-owned-task098/media'],lastScannedAt:null,autoScan:false,scanIntervalHours:24}
const sentinel='owned-failure-private-sentinel'
const prefsKey='kinora.prefs.v2', settingsURL='/settings/notifications'
try{
 for(const width of targets){
  const touch=width===390
  const ctx=await browser.newContext({viewport:{width,height:touch?844:900},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  const page=await ctx.newPage()
  page.setDefaultTimeout(12000)
  const errors=[],foreign=[],phases=[]
  page.on('pageerror',e=>errors.push(e.message))
  const shot=name=>page.screenshot({path:path.join(out,width+'-'+name+'.png'),animations:'disabled'})
  const hit=loc=>touch?loc.tap():loc.click()
  try{
   await ctx.route('**/*',r=>{
    const u=new URL(r.request().url())
    if(u.origin===origin||u.protocol==='data:')return r.continue()
    foreign.push(u.origin);return r.abort()
   })
   await ctx.addInitScript(({owner,guest,guestId,library,sentinel,prefsKey})=>{
    if(location.hostname!=='127.0.0.1')return
    const put=(key,value)=>{if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(value))}
    const version='0.6.2'
    const prefs={viewMode:'desktop',layoutMode:'standard',sidebarCollapsed:false,demoMode:false,soundFeedback:false,refreshSchedule:'manual'}
    const onboarding={version:2,status:'completed',path:'easy',step:'done',interests:['films'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}
    put('kinora.profiles.v1',[
     {id:'default',name:owner,avatarColor:'#b9182b',avatarIcon:'user',isKids:false,createdAt:1},
     {id:guestId,name:guest,avatarColor:'#176d93',avatarIcon:'user',isKids:false,createdAt:2},
    ])
    if(localStorage.getItem('kinora.active_profile.v1')===null)localStorage.setItem('kinora.active_profile.v1','default')
    if(localStorage.getItem('kinora.version.v1')===null)localStorage.setItem('kinora.version.v1',version)
    put(prefsKey,prefs)
    put(prefsKey+'.'+guestId,{...prefs,taskFeedbackDetail:'technical'})
    put('kinora.onboarding.v2',onboarding)
    put('kinora.onboarding.v2.'+guestId,onboarding)
    for(const id of ['default',guestId])put('kinora.whats_new_seen.v2.'+id,{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})

    // Contract used by the checked local catalogue / earlier held-task fixtures.
    // Only IPC system boundary is supplied; React app, task store, preferences,
    // profile switching, rendered actions and control events remain real.
    window.isTauri=true
    window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
    const seen=window.__098={pending:new Map(),calls:[],resolutions:[],refuse:false,refusals:[],unexpected:[],loads:0}
    const original=Storage.prototype.setItem
    Storage.prototype.setItem=function(key,value) {
     if(this===localStorage&&seen.refuse&&key===prefsKey&&JSON.parse(value).taskFeedbackDetail==='technical'){
      seen.refusals.push(key)
      throw new DOMException('Authored task detail write refused','QuotaExceededError')
     }
     return original.call(this,key,value)
    }
    seen.settle=(n,outcome)=>{
     const done=seen.pending.get(n)
     if(!done||!['refused','accepted'].includes(outcome))throw Error('Unexpected author-owned scan settlement')
     seen.pending.delete(n);seen.resolutions.push({n,outcome})
     if(outcome==='refused')done.reject(new Error(sentinel))
     else done.resolve({libraryId:library.id,itemsIndexed:0,itemsRemoved:0,errors:[],durationMs:33})
    }
    window.__TAURI_INTERNALS__={
     metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},
     transformCallback(){return 1},unregisterCallback(){},convertFileSrc:v=>v,
     async invoke(cmd,args){
      switch(cmd){
       case 'app_info': return {name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
       case 'get_platform_mode': return {mode:'desktop',serverUrl:null,isServerActive:false,trustedDevicesCount:0,activeConnections:0}
       case 'load_sources':return {sources:[],guides:[],mappings:[],xtreamSources:[]}
       case 'get_local_libraries':return [library]
       case 'get_local_media_catalogue':seen.loads++;return {movies:[],series:[],music:[],totalMediaBytes:0}
       case 'get_storage_volumes_info':return {volumes:[],totalDiskBytes:0,availableDiskBytes:0,usedDiskBytes:0,percentUsed:0,mediaIndexedBytes:0,mediaItemCount:0}
       case 'check_local_media_changes':case 'dvr_get_recordings':case 'dvr_get_rules':case 'get_downloads':return []
       case 'scan_local_library': {
        if(args?.libraryId!==library.id){seen.unexpected.push(cmd+' invalid id');throw Error('Only one authored folder is authorized')}
        const n=seen.calls.length+1
        seen.calls.push({n,libraryId:args.libraryId,actor:localStorage.getItem('kinora.active_profile.v1')})
        return await new Promise((resolve,reject)=>seen.pending.set(n,{resolve,reject}))
       }
       case 'open_stream':case 'open_local_media_stream':case 'start_download':case 'save_local_library':case 'delete_local_library':
        seen.unexpected.push(cmd);throw Error('No playback, download or path mutation in this fixture')
       case 'plugin:event|listen':return 1
       default:return null
      }
     }
    }
   },{owner,guest,guestId,library,sentinel,prefsKey})

   await page.goto(origin+settingsURL,{waitUntil:'domcontentloaded'})
   const button=(name,within=page)=>within.getByRole('button',{name,exact:true})
   const detail=page.getByRole('combobox',{name:'Background task detail',exact:true})
   const drawer=page.getByRole('group',{name:'Background Tasks',exact:true})
   const trigger=page.getByRole('button',{name:/^Background tasks, \d+ running$/})
   const visibleTask=(caption)=>drawer.locator('.ds-task-item').filter({has:page.getByText(caption,{exact:true})})
   const status=(row,name)=>row.locator('.ds-task-status-pill').filter({hasText:new RegExp('^'+name+'$')})
   const warnings=page.getByRole('alert').filter({hasText:'Could not save the background task detail'})
   const taskName='Scanning '+library.name
   const scan=()=>button('Scan Now',page.locator('.local-library-card').filter({has:page.getByRole('heading',{name:library.name,exact:true})}))
   const facts=()=>page.evaluate(({prefsKey,guestId})=>({
    owner:localStorage.getItem(prefsKey),guest:localStorage.getItem(prefsKey+'.'+guestId),profile:localStorage.getItem('kinora.active_profile.v1'),
    calls:window.__098.calls.slice(),pending:[...window.__098.pending.keys()],refusals:window.__098.refusals.slice(),resolutions:window.__098.resolutions.slice(),
    unexpected:window.__098.unexpected.slice(),loads:window.__098.loads,
   }),{prefsKey,guestId})
   const frame=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
   const log=async label=>{const f=await facts();phases.push({label,profile:f.profile,calls:f.calls,pending:f.pending,resolutions:f.resolutions,refusals:f.refusals,loads:f.loads})}
   const noScan=async()=>assert.deepEqual((await facts()).calls,[])
   const navigateShell=async name=>{
    const sidebar=page.getByRole('link',{name,exact:true}).filter({visible:true})
    if(!(await sidebar.count()))await hit(button('Open menu'))
    await hit(sidebar.first())
   }
   const getLibrary=async()=>{
    if(new URL(page.url()).pathname!=='/library'){
     await navigateShell('Media Library')
     await page.waitForURL(u=>u.pathname==='/library')
    }
    if(new URL(page.url()).searchParams.get('tab')!=='local'){
     await hit(page.getByRole('tab',{name:'Local Media',exact:true}))
     await page.waitForURL(u=>u.pathname==='/library'&&u.searchParams.get('tab')==='local')
    }
    await scan().waitFor()
   }
   const getSettings=async()=>{
    if(!new URL(page.url()).pathname.startsWith('/settings')){
     await navigateShell('Settings')
     await page.waitForURL(u=>u.pathname.startsWith('/settings'))
    }
    if(new URL(page.url()).pathname!==settingsURL){
     if(touch)await page.getByRole('combobox',{name:'Settings category',exact:true}).selectOption('notifications')
     else await hit(button('Notifications',page.getByRole('navigation',{name:'Settings sub navigation',exact:true})))
     await page.waitForURL(u=>u.pathname===settingsURL)
    }
    await page.getByRole('heading',{name:'Notifications',exact:true}).waitFor()
   }
   const openTasks=async()=>{
    await trigger.waitFor()
    if(await trigger.getAttribute('aria-expanded')!=='true')await hit(trigger)
    await drawer.waitFor()
   }
   const closeTasks=async()=>{
    if(await drawer.isVisible())await hit(trigger)
    await drawer.waitFor({state:'hidden'})
   }
   const switchProfile=async (from,to,id)=>{
    await closeTasks()
    await hit(button('Profile: '+from))
    const menu=page.getByRole('menu',{name:'Profile Switcher',exact:true})
    await hit(menu.getByRole('menuitem',{name:to,exact:true}))
    await button('Profile: '+to).waitFor()
    await page.waitForFunction(id=>localStorage.getItem('kinora.active_profile.v1')===id,id)
   }
   const waitTask=()=>visibleTask(taskName).first().waitFor()
   const running=()=>drawer.locator('.ds-task-item-running').filter({has:page.getByText(taskName,{exact:true})})
   const failed=()=>drawer.locator('.ds-task-item-failed').filter({has:page.getByText(taskName,{exact:true})})
   const completed=()=>drawer.locator('.ds-task-item-completed').filter({has:page.getByText(taskName,{exact:true})})
   const ref=async row=>{
    const value=(await row.locator('code').allTextContents()).map(x=>x.trim())
    assert.equal(value.length,1)
    assert.match(value[0],/^task-/)
    return value[0]
   }
   const waitPending=n=>page.waitForFunction(n=>window.__098.pending.has(n),n)
   const finish=(n,outcome)=>page.evaluate(({n,outcome})=>window.__098.settle(n,outcome),{n,outcome})
   async function assertHeld(label){
    await openTasks(); await waitTask()
    const row=running()
    await status(row,'Active').waitFor()
    const prog=row.getByRole('progressbar')
    await prog.waitFor()
    assert.equal(await prog.getAttribute('aria-valuenow'),null,'The actual scan supplied no percentage; keep indeterminate')
    assert.deepEqual((await facts()).pending,[1])
    assert.equal((await facts()).calls.length,1,'Same scan object across navigation and Settings changes')
    await log(label)
    return row
   }
   await getSettings()
   await noScan()
   const initial=await facts()
   if(old)assert.equal(await detail.count(),0,'Old Settings must lack this control')
   else {
    await detail.waitFor()
    assert.equal(await detail.inputValue(),'detailed','Legacy profile uses backward-compatible Detailed')
    assert.deepEqual(await detail.locator('option').allTextContents(),['Essential','Detailed','Technical'])
   }
   await getLibrary()
   await hit(scan())
   await waitPending(1)
   const first=await assertHeld('initial-detailed-operation-held')
   await first.getByText('Indexing local media files',{exact:true}).waitFor()
   assert.equal(await first.getByText(/Operation ID:/).count(),0)
   await shot('initial-detailed-held')

   if(old){
    await finish(1,'refused')
    await status(failed(),'Failed').waitFor()
    await failed().getByText(sentinel,{exact:true}).waitFor()
    assert.equal(await failed().getByText(/Operation ID:/).count(),0)
    await shot('old-failed-forwarded-raw-error')
   }else{
    await closeTasks()
    await getSettings()
    await detail.selectOption('essential')
    await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).taskFeedbackDetail==='essential',prefsKey)
    assert.equal(await detail.inputValue(),'essential')
    const basic=await assertHeld('essential-same-operation-held')
    assert.equal(await basic.getByText('Indexing local media files',{exact:true}).count(),0)
    assert.equal(await basic.locator('code').count(),0)
    await shot('essential-not-hidden-or-invented-percentage')
    await closeTasks()

    const prior=(await facts()).owner
    await page.evaluate(()=>{window.__098.refuse=true})
    await detail.selectOption('technical')
    await warnings.waitFor()
    assert.equal(await detail.inputValue(),'essential')
    assert.equal((await facts()).owner,prior,'Refusal does not publish preference before accepted persistence')
    assert.deepEqual((await facts()).refusals,[prefsKey])
    const remains=await assertHeld('refused-technical-stays-essential-on-same-hold')
    assert.equal(await remains.getByText('Indexing local media files',{exact:true}).count(),0)
    assert.equal(await remains.locator('code').count(),0)
    await closeTasks()
    await shot('actual-settings-storage-refusal')

    await page.evaluate(()=>{window.__098.refuse=false})
    await detail.selectOption('technical')
    await warnings.waitFor({state:'hidden'})
    await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).taskFeedbackDetail==='technical',prefsKey)
    const own=await assertHeld('technical-on-the-same-running-operation')
    await own.getByText('Indexing local media files',{exact:true}).waitFor()
    const firstId=await ref(own)
    await shot('original-owner-operation-reference')
    await switchProfile(owner,guest,guestId)
    assert.equal(await detail.inputValue(),'technical','Guest independently uses Technical; missing ID cannot be a lower presentation setting')
    const guestTask=await assertHeld('guest-cannot-read-owners-reference')
    assert.equal(await guestTask.locator('code').count(),0)
    assert.equal(await guestTask.getByText(/Operation ID:/).count(),0)
    assert.equal((await facts()).guest,initial.guest,'Guest preference was not written by owner changes')
    await shot('guest-technical-no-owner-reference')
    await switchProfile(guest,owner,'default')
    const returning=await assertHeld('owner-same-reference-after-real-profile-transition')
    assert.equal(await ref(returning),firstId)
    await finish(1,'refused')
    await status(failed(),'Failed').waitFor()
    await failed().getByText('Local scan did not complete. Try Scan Now again.',{exact:true}).waitFor()
    assert.equal(await failed().getByText(sentinel,{exact:true}).count(),0)
    assert.equal(await failed().getByRole('progressbar').count(),0)
    assert.equal(await ref(failed()),firstId,'A terminal refusal is still the same operation, not a fresh fabricated ID')
    await log('first-real-task-terminal-failure')
    await shot('same-reference-terminal-failure-safe-copy')

    await closeTasks();await getLibrary()
    await hit(scan());await waitPending(2)
    await openTasks()
    await status(running(),'Active').waitFor()
    const secondId=await ref(running())
    assert.notEqual(secondId,firstId,'Retry of an operation creates a fresh owned task')
    assert.equal(await running().getByRole('progressbar').getAttribute('aria-valuenow'),null)
    await finish(2,'accepted')
    await status(completed(),'Done').waitFor()
    await completed().getByText('0 indexed, 0 removed',{exact:true}).waitFor()
    assert.equal(await completed().getByText('Indexing local media files',{exact:true}).count(),0)
    assert.equal(await completed().getByRole('progressbar').count(),0)
    assert.equal(await ref(completed()),secondId)
    assert.equal(await ref(failed()),firstId)
    await log('genuine-accepted-zero-result-no-fabricated-percentage')
    await shot('fresh-reference-real-terminal-zero-result')

    await closeTasks();await getSettings()
    await page.reload({waitUntil:'domcontentloaded'})
    await detail.waitFor();await frame()
    assert.equal(await detail.inputValue(),'technical','True browser reload reads the accepted setting')
    assert.equal(JSON.parse((await facts()).owner).taskFeedbackDetail,'technical')
    assert.equal((await facts()).guest,initial.guest)
    assert.equal(await trigger.count(),0,'Task rows are session-only in this implementation; do not claim durable operations')
    await shot('accepted-mode-survives-reload')
   }
   assert.deepEqual(errors,[])
   assert.deepEqual((await facts()).unexpected,[])
   summary.records.push({width,phases,blockedForeignOrigins:[...new Set(foreign)]})
  }catch(error){
   await shot('failure').catch(()=>{})
   summary.failures.push({width,error:error.stack,phases,errors,blockedForeignOrigins:[...new Set(foreign)]})
  }finally{await ctx.close()}
 }
}finally{
 await browser.close()
 await writeFile(path.join(out,'098-task-feedback-detail.json'),JSON.stringify(summary,null,2)+'\n')
}
assert.deepEqual(summary.failures,[])
