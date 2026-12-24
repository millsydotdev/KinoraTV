import assert from 'node:assert/strict'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {access,readFile,mkdir} from 'node:fs/promises'
import path from 'node:path'
import {preview} from 'vite'

const root=fileURLToPath(new URL('../../',import.meta.url))
const currentVersion=JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).version
assert.ok(currentVersion)
const currentRelease=JSON.parse(await readFile(path.join(root,'src/data/changelog.json'),'utf8')).releases.find(release=>release.version===currentVersion)
assert.ok(currentRelease)
const userEntries=currentRelease.entries.filter(entry=>entry.audience!=='developer'&&entry.availability!=='native-app')
const engineeringEntries=currentRelease.entries.filter(entry=>entry.audience==='developer'&&entry.availability!=='native-app')
const output=process.env.KINORA_RELEASE_TOUR_OUTPUT ? path.resolve(process.env.KINORA_RELEASE_TOUR_OUTPUT) : null
if(output) await mkdir(output,{recursive:true})
const capture=async(page,width,label)=>{
 if(output) await page.screenshot({path:path.join(output,width+'-'+label+'.png'),animations:'disabled'})
}
const tools=path.resolve(root,process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
await access(path.join(root,'dist/index.html'))
const {chromium}=await import(pathToFileURL(path.join(tools,'playwright-core/index.mjs')))
const bin=process.env.KINORA_CHROMIUM?null:(await import(pathToFileURL(path.join(tools,'@sparticuz/chromium/build/index.js')))).default
const server=await preview({root,configFile:false,preview:{host:'127.0.0.1',port:0,strictPort:true,open:false}})
const address=server.httpServer.address()
assert.ok(address && typeof address!=='string')
const base='http://127.0.0.1:'+address.port
let b
try {
 b=await chromium.launch({headless:true,args:bin?.args,executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath()})
 for(const [width,height,touch,version,feature] of [[1440,900,false,'0.6.0','v060-virtualized-epg'],[390,844,true,'0.6.1','v061-live-tv-overhaul']]){
  const c=await b.newContext({viewport:{width,height},hasTouch:touch,serviceWorkers:'block',reducedMotion:'reduce'})
  const p=await c.newPage();p.setDefaultTimeout(9000)
  try {
   await c.route('**/*', r=>new URL(r.request().url()).origin===base?r.continue():r.abort())
   await p.addInitScript((currentVersion)=>{
    if(localStorage.getItem('qa185-seed'))return
    localStorage.setItem('qa185-seed','yes')
    // Authored disposable existing installation. Its registry and exact active
    // owner must satisfy the production admission gate; never bypass that gate.
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Release QA owner',isKids:false,avatarIcon:'user',avatarColor:'#e50914',createdAt:1}]))
    localStorage.setItem('kinora.active_profile.v1','default')
    localStorage.setItem('kinora.version.v1',currentVersion)
    localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
    localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:[currentVersion,'0.6.1','0.6.0'],features:[],pendingVersions:[],deferredVersions:[]}))
   },currentVersion)
   const hit=loc=>touch?loc.tap():loc.press('Enter')
   await p.goto(base+'/settings/about',{waitUntil:'domcontentloaded'})
   await hit(p.getByRole('button',{name:"What's New & History",exact:true}))
   const dialog=p.locator('dialog.whats-new-backdrop[open]')
   await dialog.waitFor()
   await dialog.getByRole('heading',{name:'Kinora v'+currentVersion,exact:true}).waitFor()
   assert.equal(await p.evaluate(()=>localStorage.getItem('kinora.active_profile.v1')),'default')
   if(currentRelease.channel==='development'){
    assert.ok(userEntries.length>0,'development candidate must include detailed reviewed user notes')
    assert.ok(engineeringEntries.length>0,'development candidate must include reviewed engineering notes')
    await dialog.getByText('Unreleased development snapshot: '+currentRelease.releaseDate,{exact:true}).waitFor()
    assert.equal(await dialog.getByText('Released '+currentRelease.releaseDate+' (development)',{exact:true}).count(),0)
   }
   const ids=()=>dialog.locator('[data-feature-id]').evaluateAll(cards=>cards.map(card=>card.getAttribute('data-feature-id')).sort())
   const expected=entries=>entries.map(entry=>entry.id).sort()
   assert.deepEqual(await ids(),expected(userEntries),'default notes match every browser-available reviewed user entry')
   const checkNotes=async(entries)=>{
    for(const entry of entries){
     const card=dialog.locator('[data-feature-id="'+entry.id+'"]')
     await card.getByRole('heading',{name:entry.title,exact:true}).waitFor()
     await card.getByText(entry.description,{exact:true}).waitFor()
     if(entry.details){
      const more=card.getByRole('button',{name:'More details',exact:true})
      await more.scrollIntoViewIfNeeded()
      if(touch){
       // Observe genuine pointer/focus/click events and actual hit geometry;
       // never dispatch events or mutate application state through the observer.
       await p.evaluate(featureId=>{
        const key='qaReleaseTouchEvents';
        window[key]=[];
        const card=document.querySelector('[data-feature-id="'+featureId+'"]');
        const button=Array.from(card.querySelectorAll('button')).find(x=>x.textContent.trim()==='More details');
        const listen=event=>{
         const r=button.getBoundingClientRect()
         window[key].push({type:event.type,trusted:event.isTrusted,target:event.target?.textContent?.trim().slice(0,80),sameButton:event.target===button,rect:{x:r.x,y:r.y,width:r.width,height:r.height}})
        }
        for(const type of ['pointerdown','pointerup','focusin','click']) document.addEventListener(type,listen,true)
        window.qaReleaseTouchCleanup=()=>{for(const type of ['pointerdown','pointerup','focusin','click']) document.removeEventListener(type,listen,true)}
       },entry.id)
      }
      try{
       await hit(more)
       await card.getByText(entry.details,{exact:true}).waitFor()
       if(touch){
        const events=await p.evaluate(()=>window.qaReleaseTouchEvents)
        assert.ok(events.some(e=>e.type==='pointerdown'&&e.trusted&&e.sameButton),'trusted pointerdown lands on exact details button')
        assert.ok(events.some(e=>e.type==='click'&&e.trusted&&e.sameButton),'trusted click lands on exact details button')
       }
      } catch(e){
       if(touch) console.error(JSON.stringify({feature:entry.id,touchEvents:await p.evaluate(()=>window.qaReleaseTouchEvents)}))
       throw e
      } finally {
       if(touch) await p.evaluate(()=>window.qaReleaseTouchCleanup())
      }
      assert.equal(await card.getByRole('button',{name:'Hide details',exact:true}).getAttribute('aria-expanded'),'true')
     }
    }
   }
   await capture(p,width,'default-user-notes')
   await checkNotes(userEntries)
   await capture(p,width,'user-note-detail')
   const technical=dialog.getByRole('checkbox',{name:'Engineering notes',exact:true})
   await technical.check()
   assert.deepEqual(await ids(),expected([...userEntries,...engineeringEntries]))
   await checkNotes(engineeringEntries)
   await capture(p,width,'engineering-note-detail')
   await technical.uncheck()
   assert.deepEqual(await ids(),expected(userEntries),'engineering toggle does not expose hidden entries after disabling')
   console.log(JSON.stringify({width,release:currentVersion,channel:currentRelease.channel,reviewedUserEntries:userEntries.length,reviewedEngineeringEntries:engineeringEntries.length,allDetailsDisplayed:true}))
   const action=dialog.getByRole('button',{name:'Start the Live TV tour',exact:true})
   assert.equal(await action.count(),0)
   await hit(dialog.getByRole('tab',{name:'v'+version,exact:true}))
   const featureItem=dialog.locator('[data-feature-id="'+feature+'"]')
   await featureItem.waitFor()
   assert.equal(await action.count(),1)
   assert.equal(await featureItem.getByRole('button',{name:'Start the Live TV tour',exact:true}).count(),1)
   await p.evaluate(()=>{
    window.qa185=[];
    document.addEventListener('click',e=>window.qa185.push([e.isTrusted,e.target.textContent?.trim().slice(0,80)]),true);
    window.addEventListener('kinora:start-tour',e=>window.qa185.push(e.detail));
   })
   await action.scrollIntoViewIfNeeded()
   await hit(action)
   assert.deepEqual(await p.evaluate(()=>window.qa185),[
    [true,'Start the Live TV tour'],{tourId:'live-tv',profileId:'default'},
   ])
   await dialog.waitFor({state:'hidden'})
   await p.waitForURL(u=>u.pathname==='/live')
   await p.getByRole('heading',{name:'Find a channel',exact:true}).waitFor()
   await p.waitForFunction(()=>document.activeElement?.matches('[data-tour="live-filter"]'))
   await hit(p.getByRole('button',{name:'Pause tour',exact:true}))
   await p.goto(base+'/help',{waitUntil:'domcontentloaded'})
   await p.getByRole('button',{name:'Resume Live TV tour',exact:true}).waitFor()
   console.log(JSON.stringify({width,version,feature,noCurrentReleaseAction:true,exactFeatureAction:true,realGuideTourFocus:true,registeredInHelp:true}))
  } catch(e) { console.error((await p.locator('body').innerText()).slice(-1700)); throw e }
  finally {await c.close()}
 }

 // Dismiss is an explicit own-profile decision, not Continue or Later.
 for (const [width,height,touch] of [[1440,900,false],[390,844,true]]) {
  const c=await b.newContext({viewport:{width,height},hasTouch:touch,serviceWorkers:'block',reducedMotion:'reduce'})
  const p=await c.newPage();p.setDefaultTimeout(9000)
  try {
   await c.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort())
   await p.addInitScript((currentVersion)=>{
    if(localStorage.getItem('qa185-dismiss-seed'))return
    localStorage.setItem('qa185-dismiss-seed','yes')
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Release QA owner',isKids:false,avatarIcon:'user',avatarColor:'#e50914',createdAt:1},{id:'dismiss-sibling',name:'Release QA peer',isKids:false,avatarIcon:'heart',avatarColor:'#10b981',createdAt:2}]))
    localStorage.setItem('kinora.active_profile.v1','default')
    localStorage.setItem('kinora.version.v1','0.5.0')
    localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
    localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.5.0'],features:[],pendingVersions:[],deferredVersions:[]}))
    localStorage.setItem('kinora.whats_new_seen.v2.dismiss-sibling',JSON.stringify({versions:['0.5.0'],features:[],pendingVersions:[currentVersion],deferredVersions:[]}))
   },currentVersion)
   const dialog=p.locator('dialog.whats-new-backdrop[open]')
   const hit=loc=>touch?loc.tap():loc.press('Enter')
   await p.goto(base+'/',{waitUntil:'domcontentloaded'})
   await dialog.getByRole('heading',{name:'Kinora v'+currentVersion,exact:true}).waitFor()
   const journal=()=>p.evaluate(()=>[JSON.parse(localStorage.getItem('kinora.whats_new_seen.v2.default')),localStorage.getItem('kinora.whats_new_seen.v2.dismiss-sibling')])
   const [before,sibling]=await journal()
   assert.ok(before.pendingVersions.includes(currentVersion),'announce current migration first')
   await hit(dialog.getByRole('button',{name:'Dismiss',exact:true}))
   await dialog.waitFor({state:'hidden'})
   const [after,siblingAfter]=await journal()
   assert.ok(after.dismissedVersions.includes(currentVersion))
   for(const key of ['versions','pendingVersions','deferredVersions']) assert.ok(!after[key].includes(currentVersion),key)
   assert.equal(siblingAfter,sibling)
   await p.reload({waitUntil:'domcontentloaded'})
   await p.locator('.header-notif-btn').first().waitFor()
   assert.equal(await dialog.count(),0)
   assert.ok(!(await journal())[0].pendingVersions.includes(currentVersion))
   // A real about/history action remains after dismiss; there was no auto reopen.
   await p.goto(base+'/settings/about',{waitUntil:'domcontentloaded'})
   const history=p.getByRole('button',{name:"What's New & History",exact:true})
   await history.waitFor()
   assert.equal(await dialog.count(),0)
   assert.equal((await journal())[1],sibling)
   assert.ok((await journal())[0].dismissedVersions.includes(currentVersion))
   await hit(history)
   await dialog.getByRole('heading',{name:'Kinora v'+currentVersion,exact:true}).waitFor()
   console.log(JSON.stringify({width,ownDismissed:true,notAcknowledgedOrDeferred:true,persistsOnReload:true,manualHistory:true,siblingIntact:true}))
  } catch(e) {console.error((await p.locator('body').innerText()).slice(-1500));throw e}
  finally {await c.close()}
 }
} finally {try {await b?.close()} finally {await server.close()}}
