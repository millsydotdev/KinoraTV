import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const root=path.resolve(process.env.KINORA_VISUAL_ROOT??'.')
assert.equal(process.cwd(),root,'Run the hosted checker in the exact repository')
const input=new URL(process.env.KINORA_ORIGIN)
const origin=input.origin
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
assert.equal(input.pathname,'/')
assert.ok(!input.username&&!input.password&&!input.search&&!input.hash)
const git=args=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim()
const head=git(['rev-parse','HEAD'])
assert.match(head,/^[0-9a-f]{40}$/)
assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA)
assert.equal(git(['status','--porcelain','--untracked-files=no']),'')
const version=JSON.parse(await readFile('package.json','utf8')).version
const sha=x=>createHash('sha256').update(x).digest('hex')
const srcs=['src/components/BackgroundTaskCenter.tsx','src/components/BackgroundTaskCenter.css','src/lib/taskReceipts.ts','src/lib/useProfileFeedbackOwner.ts','src/screens/LocalMediaTab.tsx','src/state/localMedia.tsx','src/state/profiles.tsx','src/lib/native.ts','src/state/store.tsx','src/lib/useCheckedClipboardWrite.ts','src/components/RemoteControlModal.tsx','src/components/VirtualKeyboard.tsx','src/screens/Settings.tsx','scripts/e2e/task-feedback-083.browser.mjs']
const actualSource=Object.fromEntries(await Promise.all(srcs.map(async p=>[p,sha(await readFile(p))])))
const source=Object.fromEntries(srcs.map(p=>[p,git(['rev-parse',head+':'+p])]))
for(const p of srcs) assert.equal(actualSource[p],sha(execFileSync('git',['show',head+':'+p])),'Working source differs from reviewed commit: '+p)
const response=await fetch(origin+'/',{redirect:'error'})
assert.ok(response.ok)
const index=sha(Buffer.from(await response.arrayBuffer()))
assert.equal(index,sha(await readFile(path.resolve(process.env.KINORA_DIST_INDEX??'dist/index.html'))))
const out=path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
await mkdir(out,{recursive:true})
const width=Number(process.env.KINORA_083_WIDTH)
assert.ok([1440,390].includes(width))
const touch=width===390
const req=createRequire(process.env.PW_REQUIRE)
const {chromium}=req('playwright-core')
assert.ok(process.env.KINORA_CHROMIUM,'Qualified hosted Chrome is required; no substitute or sandbox bypass')
let browser,ctx,page
try {
 browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM,headless:true,chromiumSandbox:true})
 ctx=await browser.newContext({viewport:{width,height:touch?844:900},deviceScaleFactor:1,hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
 page=await ctx.newPage()
 page.setDefaultTimeout(12000)
} catch(error) {
 await browser?.close()
 await writeFile(path.join(out,'083-task-receipts-'+width+'.json'),JSON.stringify({head,tree:git(['rev-parse','HEAD^{tree}']),index,source,actualSource,width,failure:String(error),stage:'qualified-browser-launch'},null,2)+'\n')
 throw error
}
const owner='Owned Task Tester',guest='Guest Task Tester',guestId='qa-task-guest'
const library={id:'lib_098_fd',name:'Owned Task Scan Folder',mediaType:'movies',folders:['/fixture-owned-task098/media'],lastScannedAt:null,autoScan:false,scanIntervalHours:24}
const sentinel='owned-failure-private-sentinel'
const prefsStorageSlot='kinora.prefs.v2'
const phases=[],errors=[],foreign=[]
const report={head,tree:git(['rev-parse','HEAD^{tree}']),index,source,actualSource,width,authoredNativeFixture:true,phases,errors,foreign,shots:[],failure:null}
page.on('pageerror',e=>errors.push(e.message))
const fontProof=()=>page.evaluate(async()=>{
 await document.fonts.ready
 const canvas=document.createElement('canvas').getContext('2d')
 canvas.font='20px Arial'
 return {width:canvas.measureText('Kinora typography').width,loaded:[...document.fonts].filter(font=>font.family.includes('Hanken Grotesk')&&font.status==='loaded').length}
})
const shot=async name=>{
 const fonts=await fontProof()
 assert.ok(fonts.width>0&&fonts.loaded>0,'Qualified font prerequisite failed: '+JSON.stringify(fonts))
 const geometry=await page.evaluate(()=>{
  const panel=document.querySelector('.ds-task-pop')
  if(!panel)return null
  const r=panel.getBoundingClientRect(),buttons=[...panel.querySelectorAll('button')].map(button=>{
   const b=button.getBoundingClientRect();return {width:b.width,height:b.height,label:button.textContent.trim()}
  })
  return {x:r.x,y:r.y,width:r.width,height:r.height,viewportWidth:innerWidth,viewportHeight:innerHeight,scrollWidth:document.documentElement.scrollWidth,buttons}
 })
 if(geometry){
  assert.ok(geometry.x>=-1&&geometry.y>=-1&&geometry.x+geometry.width<=geometry.viewportWidth+1&&geometry.y+geometry.height<=geometry.viewportHeight+1,JSON.stringify(geometry))
  assert.ok(geometry.scrollWidth<=geometry.viewportWidth+1)
  assert.ok(geometry.buttons.every(b=>b.width>=43&&b.height>=43),JSON.stringify(geometry))
 }
 const file=width+'-'+name+'.png'
 const bytes=await page.screenshot({animations:'disabled'})
 await writeFile(path.join(out,file),bytes)
 report.shots.push({file,sha256:sha(bytes),fonts,geometry})
}
const hit=loc=>touch?loc.tap():loc.click()
try{
 await ctx.route('**/*',r=>{
  const u=new URL(r.request().url())
  if(u.origin===origin||u.protocol==='data:'||u.href.startsWith('blob:'+origin+'/'))return r.continue()
  foreign.push(u.origin);return r.abort()
 })
   await ctx.addInitScript(({owner,guest,guestId,library,sentinel,prefsStorageSlot,version})=>{
    if(location.hostname!=='127.0.0.1')return
    const put=(key,value)=>{if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(value))}
    const prefs={viewMode:'desktop',layoutMode:'standard',sidebarCollapsed:false,demoMode:false,soundFeedback:false,refreshSchedule:'manual',taskFeedbackDetail:'technical'}
    const onboarding={version:2,status:'completed',path:'easy',step:'done',interests:['films'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}
    put('kinora.profiles.v1',[
     {id:'default',name:owner,avatarColor:'#b9182b',avatarIcon:'user',isKids:false,createdAt:1},
     {id:guestId,name:guest,avatarColor:'#176d93',avatarIcon:'user',isKids:false,createdAt:2},
    ])
    if(localStorage.getItem('kinora.active_profile.v1')===null)localStorage.setItem('kinora.active_profile.v1','default')
    if(localStorage.getItem('kinora.version.v1')===null)localStorage.setItem('kinora.version.v1',version)
    put(prefsStorageSlot,prefs)
    put(prefsStorageSlot+'.'+guestId,{...prefs,taskFeedbackDetail:'technical'})
    put('kinora.onboarding.v2',onboarding)
    put('kinora.onboarding.v2.'+guestId,onboarding)
    for(const id of ['default',guestId])put('kinora.whats_new_seen.v2.'+id,{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})

    // Contract used by the checked local catalogue / earlier held-task fixtures.
    // Only IPC system boundary is supplied; React app, task store, preferences,
    // profile switching, rendered actions and control events remain real.
    window.isTauri=true
    window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
    const seen=window.__098={pending:new Map(),calls:[],resolutions:[],refuse:false,refusals:[],clearRefusals:[],refuseClear:false,unexpected:[],loads:0,remote:{running:true,port:5198,localIp:'127.0.0.1',pairingPin:'7492',serverUrl:'https://127.0.0.1:5198',tlsFingerprint:'AA'.repeat(32),connectedClients:0,mode:'server',trustedDevicesCount:0}}
    const originalRemove=Storage.prototype.removeItem
    Storage.prototype.removeItem=function(key){
      if(this===localStorage&&seen.refuseClear&&key.startsWith('kinora.task_receipt.v1.')){seen.clearRefusals.push(key);throw new DOMException('Authored history removal refusal','QuotaExceededError')}
      return originalRemove.call(this,key)
    }
    const original=Storage.prototype.setItem
    Storage.prototype.setItem=function(key,value) {
     if(this===localStorage&&seen.refuse&&key.startsWith('kinora.task_receipt.v1.')){
      seen.refusals.push(key)
      throw new DOMException('Authored task receipt write refused','QuotaExceededError')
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
       case 'app_info': return {name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0',commitHash:'12345678'}
       case 'get_platform_mode': return {mode:'standalone',serverUrl:null,isServerActive:false,trustedDevicesCount:0,activeConnections:0}
       case 'get_remote_server_status':return seen.remote
       case 'get_trusted_devices':case 'get_audit_log':return []
       case 'read_saved_sources_receipt':case 'load_sources':return {sources:[],guides:[],mappings:[],xtreamSources:[]}
       case 'get_backup_local_libraries':case 'get_local_libraries':return [library]
       case 'get_local_media_catalogue':seen.loads++;return {movies:[],series:[],music:[],totalMediaBytes:0}
       case 'get_storage_volumes_info':return {volumes:[],totalDiskBytes:0,availableDiskBytes:0,usedDiskBytes:0,percentUsed:0,mediaIndexedBytes:0,mediaItemCount:0}
       case 'check_local_media_changes':case 'dvr_get_recordings':case 'dvr_get_rules':case 'get_downloads':return []
       case 'scan_local_library': {
        if(args?.libraryId!==library.id){seen.unexpected.push(cmd+' invalid id');throw Error('Only one authored folder is authorized')}
        const n=seen.calls.length+1
        seen.calls.push({n,libraryId:args.libraryId,actor:localStorage.getItem('kinora.active_profile.v1')})
        return await new Promise((resolve,reject)=>seen.pending.set(n,{resolve,reject}))
       }
       case 'save_sources':case 'connect_xtream':case 'connect_stalker':case 'open_stream':case 'open_local_media_stream':case 'start_download':case 'save_local_library':case 'delete_local_library':case 'start_remote_server':case 'stop_remote_server':case 'revoke_trusted_device':
        seen.unexpected.push(cmd);throw Error('No playback, download or path mutation in this fixture')
       case 'plugin:event|listen':return 1
       default:return null
      }
     }
    }
   },{owner,guest,guestId,library,sentinel,prefsStorageSlot,version})
 const direct=origin+'/sources?section=local-folders'
 await page.goto(direct,{waitUntil:'domcontentloaded'})
 const button=(name,within=page)=>within.getByRole('button',{name,exact:true})
 const drawer=page.getByRole('group',{name:'Background Tasks',exact:true})
 const trigger=page.getByRole('button',{name:/^Background tasks, \d+ running$/})
 const scan=()=>button('Scan Now',page.locator('.local-library-card').filter({has:page.getByRole('heading',{name:library.name,exact:true})}))
 const rows=()=>drawer.locator('.ds-task-item')
 const status=(row,name)=>row.locator('.ds-task-status-pill').filter({hasText:new RegExp('^'+name+'$')})
 const show=async()=>{await trigger.waitFor();if(await trigger.getAttribute('aria-expanded')!=='true')await hit(trigger);await drawer.waitFor()}
 const close=async()=>{if(await drawer.isVisible())await hit(trigger);await drawer.waitFor({state:'hidden'})}
 const switchProfile=async(from,to,id)=>{await close();await hit(button('Profile: '+from));await hit(page.getByRole('menu',{name:'Profile Switcher',exact:true}).getByRole('menuitem',{name:to,exact:true}));await page.waitForFunction(id=>localStorage.getItem('kinora.active_profile.v1')===id,id);await button('Profile: '+to).waitFor()}
 const facts=()=>page.evaluate(()=>({
    profile:localStorage.getItem('kinora.active_profile.v1'),
    receipts:Object.keys(localStorage).filter(k=>k.startsWith('kinora.task_receipt.v1.')).sort().map(k=>[k,JSON.parse(localStorage.getItem(k))]),
    pending:[...window.__098.pending.keys()],calls:window.__098.calls.slice(),unexpected:window.__098.unexpected.slice(),
    refusals:window.__098.refusals.slice(),clearRefusals:window.__098.clearRefusals.slice()
 }))
 const log=async label=>{const values=await facts();assert.deepEqual(values.unexpected,[],'No unauthorized native operation for '+label);phases.push({label,...values});await shot(label)}
 const waitPending=n=>page.waitForFunction(n=>window.__098.pending.has(n),n)
 const finish=(n,outcome)=>page.evaluate(({n,outcome})=>window.__098.settle(n,outcome),{n,outcome})
 const start=async n=>{await close();await scan().waitFor();await hit(scan());await waitPending(n);await show()}
 const privateName='Scanning '+library.name

 await scan().waitFor()
 const initialFont=await fontProof()
 assert.ok(initialFont.width>0&&initialFont.loaded>0,'Qualified initial font prerequisite failed: '+JSON.stringify(initialFont))
 report.initialFont=initialFont
 await start(1)
 const running=rows().filter({has:page.getByText(privateName,{exact:true})})
 await status(running,'Active').waitFor()
 assert.equal(await running.getByRole('progressbar').getAttribute('aria-valuenow'),null)
 assert.equal((await facts()).receipts.length,1)
 const first=(await facts()).receipts[0]
 assert.equal(first[1].status,'running')
 await log('01-real-scan-pending')
 await switchProfile(owner,guest,guestId)
 assert.equal(await trigger.count(),0,'No private receipt belongs to the guest')
 assert.equal(await page.getByText(privateName,{exact:true}).count(),0)
 await log('02-guest-no-owner-task')
 await switchProfile(guest,owner,'default')
 await show()
 const retired=rows().filter({has:page.getByText('Local folder scan',{exact:true})})
 await status(retired,'Not confirmed').waitFor()
 assert.equal(await retired.getByRole('progressbar').count(),0)
 assert.equal(await button('Clear finished',drawer).count(),0)
 await finish(1,'accepted')
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
 assert.equal((await facts()).receipts[0][1].status,'running','Retired result does not overwrite the prior receipt')
 assert.equal(await status(retired,'Done').count(),0)
 assert.equal(await page.getByText(/Scan complete:/).count(),0)
 await log('03-returned-owner-late-success-retired')

 await start(2);await finish(2,'refused')
 const failed=rows().filter({has:page.getByText(privateName,{exact:true})})
 await status(failed,'Failed').waitFor()
 assert.equal(await failed.getByText(sentinel,{exact:true}).count(),0)
 assert.equal((await facts()).receipts.filter(([,r])=>r.status==='failed').length,1)
 await log('04-current-scan-refused')

 await start(3);await finish(3,'accepted')
 const done=rows().filter({has:page.getByText('0 indexed, 0 removed',{exact:true})})
 await status(done,'Done').waitFor()
 assert.equal((await facts()).receipts.filter(([,r])=>r.status==='completed').length,1)
 await log('05-explicit-retry-confirmed')

 await page.evaluate(()=>{window.__098.refuse=true})
 await start(4)
 const unsaved=rows().filter({has:page.getByText('This outcome is session only. Task history could not be saved.',{exact:true})})
 await status(unsaved,'Active').waitFor()
 await finish(4,'accepted')
 await status(unsaved,'Done').waitFor()
 const beforeReload=await facts()
 assert.equal(beforeReload.receipts.length,3)
 assert.ok(beforeReload.refusals.length>0)
 assert.ok(!JSON.stringify(beforeReload.receipts).includes(library.name))
 assert.ok(!JSON.stringify(beforeReload.receipts).includes(library.folders[0]))
 await log('06-write-refusal-session-only')

 await page.reload({waitUntil:'domcontentloaded'});await show()
 assert.equal(await rows().count(),3)
 assert.equal(await rows().getByText(privateName,{exact:true}).count(),0)
 assert.equal(await rows().getByText('Not confirmed',{exact:true}).count(),1)
 assert.equal(await rows().getByText('Done',{exact:true}).count(),1)
 assert.equal(await rows().getByText('Failed',{exact:true}).count(),1)
 assert.ok(!JSON.stringify((await facts()).receipts).includes(sentinel))
 await log('07-cold-generic-history')
 await page.evaluate(()=>{window.__098.refuseClear=true})
 const preserved=(await facts()).receipts
 await hit(button('Clear finished',drawer))
 await drawer.getByText('Some task history could not be read or cleared. Check storage before trying again.',{exact:true}).waitFor()
 assert.deepEqual((await facts()).receipts,preserved)
 assert.ok((await facts()).clearRefusals.length>=1)
 assert.equal(await rows().count(),3)
 await log('08-clear-storage-refusal-preserves')
 await page.evaluate(()=>{window.__098.refuseClear=false})
 await hit(button('Clear finished',drawer))
 await show()
 assert.equal(await drawer.getByText('Some task history could not be read or cleared. Check storage before trying again.',{exact:true}).count(),0)
 assert.equal(await rows().count(),1)
 assert.equal(await rows().getByText('Not confirmed',{exact:true}).count(),1)
 const remaining=(await facts()).receipts
 assert.equal(remaining.length,1);assert.equal(remaining[0][0],first[0]);assert.equal(remaining[0][1].status,'running')
 assert.deepEqual((await facts()).unexpected,[])
 await log('09-clear-retry-only-finished-retain-unconfirmed')
 const callsBeforeForget=(await facts()).calls
 await hit(button('Check saved receipt',drawer))
 await drawer.getByText(/still has no confirmed outcome/).waitFor()
 await hit(button('Forget receipt',drawer))
 await drawer.getByText(/does not stop or cancel any operation/).waitFor()
 await hit(button('Keep receipt',drawer))
 assert.equal((await facts()).receipts.length,1)
 await hit(button('Forget receipt',drawer))
 await hit(button('Confirm forget receipt',drawer))
 assert.equal((await facts()).receipts.length,0)
 assert.deepEqual((await facts()).calls,callsBeforeForget,'Forgetting a history receipt never invokes native cancellation or a new scan')
 await log('10-explicit-forget-history-only')
 await page.reload({waitUntil:'domcontentloaded'})
 await scan().waitFor()
 assert.equal(await trigger.count(),0)
 assert.equal((await facts()).receipts.length,0)
 await log('11-cold-history-cleared')

 // Actual clipboard permission and readback, driven by the real Connected Devices Hub.
 // The device status is an authored native-shaped fixture, not a live LAN server.
 await ctx.grantPermissions(['clipboard-read','clipboard-write'],{origin})
 await page.goto(origin+'/settings/data',{waitUntil:'domcontentloaded'})
 const hub=button('Connected Devices Hub')
 await hub.waitFor();await hit(hub)
 const remote=page.getByRole('dialog',{name:'Wireless Remote Control & Connected Devices',exact:true})
 await remote.waitFor()
 const copy=remote.locator('button[title="Copy URL"]')
 const oldUrl='https://127.0.0.1:5198',freshUrl='https://127.0.0.1:5199'
 const readActual=()=>page.evaluate(()=>navigator.clipboard.readText())
 const seedActual=text=>page.evaluate(text=>navigator.clipboard.writeText(text),text)
 const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
 const restoreWrite=()=>page.evaluate(()=>{
   const descriptor=window.__083WriteDescriptor
   if(descriptor)Object.defineProperty(navigator.clipboard,'writeText',descriptor)
   else delete navigator.clipboard.writeText
   delete window.__083WriteDescriptor
 })
 await copy.waitFor()
 assert.equal(await remote.getByLabel('Browser address',{exact:true}).inputValue(),oldUrl)
 await seedActual('083 authored clipboard sentinel')
 await hit(copy)
 await remote.getByRole('button',{name:'Copied',exact:true}).waitFor()
 assert.equal(await readActual(),oldUrl)
 phases.push({label:'12-actual-clipboard-permission-write-readback',expected:oldUrl,actual:await readActual(),fixture:'authored remote status; actual browser clipboard'})
 await shot('12-actual-clipboard-permission-write-readback')

 // Reject one exact requested write without changing the actual browser clipboard.
 await page.evaluate(()=>{
  window.__083WriteDescriptor=Object.getOwnPropertyDescriptor(navigator.clipboard,'writeText')
  Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:()=>Promise.reject(new DOMException('Authored clipboard refusal','NotAllowedError'))})
 })
 await hit(copy)
 await remote.getByText('Clipboard access unavailable',{exact:true}).waitFor()
 assert.equal(await readActual(),oldUrl)
 assert.equal(await remote.getByRole('button',{name:'Copied',exact:true}).count(),0)
 phases.push({label:'13-controlled-clipboard-write-refusal',actual:await readActual(),boundary:'explicit controlled refusal; no substitute read'})
 await shot('13-controlled-clipboard-write-refusal')
 await restoreWrite()

 // A held old-address response is not a real clipboard write, and cannot confirm a newer displayed address.
 await page.evaluate(()=>{
  window.__083WriteDescriptor=Object.getOwnPropertyDescriptor(navigator.clipboard,'writeText')
  Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:text=>new Promise(resolve=>{window.__083Held={text,resolve}})})
 })
 await hit(copy)
 await remote.getByRole('button',{name:'Copying…',exact:true}).waitFor()
 assert.equal(await copy.getAttribute('aria-busy'),'true')
 assert.equal(await copy.isDisabled(),true)
 assert.equal(await page.evaluate(()=>window.__083Held.text),oldUrl)
 await page.evaluate(fresh=>{window.__098.remote={...window.__098.remote,port:5199,serverUrl:fresh,tlsFingerprint:'BB'.repeat(32)}},freshUrl)
 await hit(button('Refresh',remote))
 await remote.getByLabel('Browser address',{exact:true}).waitFor()
 await page.waitForFunction(url=>document.querySelector('[aria-label="Browser address"]')?.value===url,freshUrl)
 await page.evaluate(()=>{const held=window.__083Held;delete window.__083Held;held.resolve()})
 await settle()
 assert.equal(await remote.getByRole('button',{name:'Copied',exact:true}).count(),0)
 assert.equal(await readActual(),oldUrl)
 phases.push({label:'14-held-old-copy-retired-on-refresh',oldUrl,freshUrl,actual:await readActual(),boundary:'controlled hold, no clipboard write'})
 await shot('14-held-old-copy-retired-on-refresh')
 await restoreWrite()
 await hit(copy)
 await remote.getByRole('button',{name:'Copied',exact:true}).waitFor()
 assert.equal(await readActual(),freshUrl)
 phases.push({label:'15-fresh-actual-copy-readback',actual:await readActual(),expected:freshUrl})
 await shot('15-fresh-actual-copy-readback')
 await hit(button('Close',remote));await remote.waitFor({state:'hidden'})
 assert.deepEqual((await facts()).unexpected,[],'No native mutation during copying the authored server address')

 // Actual on-screen Paste in a separate plain-browser disposable profile. Do
 // not pretend the native-shaped Remote fixture is the source of browser Paste support.
 await ctx.close()
 ctx=await browser.newContext({viewport:{width,height:touch?844:900},deviceScaleFactor:1,hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
 await ctx.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin===origin||u.protocol==='data:'||u.href.startsWith('blob:'+origin+'/'))return r.continue();foreign.push(u.origin);return r.abort()})
 await ctx.grantPermissions(['clipboard-read','clipboard-write'],{origin})
 await ctx.addInitScript(({version})=>{
  if(location.hostname!=='127.0.0.1'||localStorage.length!==0)return
  localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Authored clipboard browser profile',avatarColor:'#117976',avatarIcon:'user',isKids:false,createdAt:1}]))
  localStorage.setItem('kinora.active_profile.v1','default')
  localStorage.setItem('kinora.version.v1',version)
  localStorage.setItem('kinora.prefs.v2',JSON.stringify({viewMode:'desktop',demoMode:false,soundFeedback:false,refreshSchedule:'manual'}))
  localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
  localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:[version],features:[],pendingVersions:[],deferredVersions:[]}))
 },{version})
 page=await ctx.newPage()
 page.setDefaultTimeout(12000)
 page.on('pageerror',e=>errors.push(e.message))
 await page.goto(origin+'/search?q=orbit&type=films',{waitUntil:'domcontentloaded'})
 const opener=button('Open on-screen keyboard')
 const kb=page.getByRole('dialog',{name:'Search Catalogue & Guide',exact:true})
 const paste=button('Paste',kb)
 const pasteStatus=kb.getByRole('status')
 await opener.waitFor()
 const historyLength=await page.evaluate(()=>history.length)
 await seedActual(' cinema')
 await hit(opener);await kb.waitFor();await hit(paste)
 await pasteStatus.filter({hasText:/^Pasted from clipboard$/}).waitFor()
 await page.waitForFunction(({historyLength})=>{const p=new URLSearchParams(location.search);return p.get('q')==='orbit cinema'&&p.get('type')==='films'&&history.length===historyLength},{historyLength})
 assert.equal(await readActual(),' cinema')
 phases.push({label:'16-actual-clipboard-paste-query-preserved',actual:await readActual(),query:'orbit cinema',type:'films',fixture:'plain-browser disposable profile'})
 await shot('16-actual-clipboard-paste-query-preserved')
 await seedActual('')
 await hit(paste)
 await pasteStatus.filter({hasText:/^Clipboard is empty$/}).waitFor()
 assert.equal(await page.evaluate(()=>new URLSearchParams(location.search).get('q')),'orbit cinema')
 phases.push({label:'17-empty-real-clipboard-no-query-mutation'})
 await shot('17-empty-real-clipboard-no-query-mutation')
 assert.deepEqual(errors,[])
 assert.deepEqual(foreign,[])
}catch(err){report.failure=err instanceof Error?err.message:String(err);try{const bytes=await page.screenshot({animations:'disabled'});const file=width+'-failure.png';await writeFile(path.join(out,file),bytes);report.shots.push({file,sha256:sha(bytes),failure:true})}catch{};throw err}
finally {await browser.close();await writeFile(path.join(out,'083-task-receipts-'+width+'.json'),JSON.stringify(report,null,2)+'\n')}
