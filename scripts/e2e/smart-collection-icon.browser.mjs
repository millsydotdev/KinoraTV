import assert from 'node:assert/strict'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {access,mkdir,readFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import path from 'node:path'
import {preview} from 'vite'

const root=fileURLToPath(new URL('../../',import.meta.url))
const tools=path.resolve(root,process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const revision=execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
const distIndex=path.join(root,'dist/index.html')
await access(distIndex)
const persistMode=process.env.KINORA_272_SMART_WRITE
if(persistMode) assert.ok(['red','green'].includes(persistMode))
const evidence=persistMode && process.env.KINORA_E2E_EVIDENCE_DIR
if(evidence) await mkdir(evidence,{recursive:true})
const {chromium}=await import(pathToFileURL(path.join(tools,'playwright-core/index.mjs')))
const bin=process.env.KINORA_CHROMIUM?null:(await import(pathToFileURL(path.join(tools,'@sparticuz/chromium/build/esm/index.js')))).default
const server=await preview({root,configFile:false,preview:{host:'127.0.0.1',port:0,strictPort:true,open:false}})
const address=server.httpServer.address()
assert.ok(address && typeof address!=='string')
const base='http://127.0.0.1:'+address.port
let browser
try{
 const html=await fetch(base+'/library?tab=collections')
 assert.ok(html.ok)
 const built=await readFile(distIndex)
 assert.deepEqual(Buffer.from(await html.arrayBuffer()),built)
 const indexSha=createHash('sha256').update(built).digest('hex')
 if(persistMode) assert.equal(indexSha,process.env.KINORA_E2E_DIST_INDEX_SHA)
 browser=await chromium.launch({headless:true,args:bin?.args?.filter(arg=>arg!=='--single-process'),executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath()})
 for(const [width,height,touch] of [[1440,900,false],[390,844,true]]){
 const c=await browser.newContext({viewport:{width,height},hasTouch:touch,serviceWorkers:'block'})
 try{
 await c.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort())
 const page=await c.newPage(); page.setDefaultTimeout(8500)
 await page.addInitScript(()=>{
   if(localStorage.getItem('qa157-icon-seed'))return
   localStorage.setItem('qa157-icon-seed','1')
   localStorage.setItem('kinora.version.v1','0.6.2')
   localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:true}))
   localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
   localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
 })
 const mode=process.env.KINORA_157_SMART_ICON
 if(!persistMode) assert.ok(['baseline','candidate'].includes(mode))
 const baseline=persistMode?persistMode==='red':mode==='baseline'
 const key='kinora.smart_collections.v1'
 const siblingKey=key+'.fixture-sibling'
 const items=[
   {id:'legacy-icon-fixture',name:'Legacy icon verification',icon:'legacy-collection-icon'},
   {id:'intact-icon-fixture',name:'Intact Film icon verification',icon:'film'},
 ].map(row=>({...row,matchMode:'all',rules:[{field:'genre',value:'Drama'}],createdAt:1,updatedAt:1}))
 const raw=JSON.stringify({version:1,collections:items})
 const sibling=JSON.stringify({version:1,collections:[{...items[1],name:'Sibling icon sentinel'}]})
 await page.addInitScript(({key,raw,siblingKey,sibling})=>{
   if(!localStorage.getItem(key))localStorage.setItem(key,raw)
   if(!localStorage.getItem(siblingKey))localStorage.setItem(siblingKey,sibling)
 },{key,raw,siblingKey,sibling})
 if(persistMode) await page.addInitScript(({key})=>{
   if(!localStorage.getItem('qa272-smart-seed')){
     const put=(k,value)=>localStorage.setItem(k,JSON.stringify(value))
     const preferences={demoMode:true,viewMode:'desktop',layoutMode:'standard',contextualGuidance:false,soundFeedback:false}
     const setup={version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}
     const names=[{id:'default',name:'Smart owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1},{id:'fixture-sibling',name:'Smart Guest',avatarColor:'#10b981',avatarIcon:'heart',isKids:false,createdAt:2}]
     put('kinora.profiles.v1',names)
     localStorage.setItem('kinora.active_profile.v1','default')
     for(const {id} of names){
       const suffix=id==='default'?'':'.'+id
       put('kinora.prefs.v2'+suffix,preferences)
       put('kinora.onboarding.v2'+suffix,setup)
       put('kinora.whats_new_seen.v2.'+id,{versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]})
     }
     localStorage.setItem('qa272-smart-seed','1')
   }
   const put=Storage.prototype.setItem
   const state={deny:false,refusals:0,writes:0}
   window.kinora272SmartWrite=state
   Storage.prototype.setItem=function(storageKey,value){
     if(this!==localStorage || storageKey!==key) return put.call(this,storageKey,value)
     if(state.deny){
       state.refusals++
       throw new DOMException('Authored Smart Collection refusal','QuotaExceededError')
     }
     const result=put.call(this,storageKey,value)
     state.writes++
     return result
   }
 },{key})
 const snapshot=()=>page.evaluate(keys=>keys.map(k=>localStorage.getItem(k)),[key,siblingKey])
 const hit=l=>touch?l.tap():l.press('Enter')
 const cards=page.locator('.collection-cards')
 const legacy=cards.locator('[data-smart-collection-card="legacy-icon-fixture"]');
 const known=cards.locator('[data-smart-collection-card="intact-icon-fixture"]');
 const fallbackClass=baseline?'.tabler-icon-home':'.tabler-icon-sparkles';
 await page.goto(base+'/library?tab=collections',{waitUntil:'domcontentloaded'})
 if(persistMode){
   const dialog=page.getByRole('dialog',{name:'Dynamic Smart Collections',exact:true})
   const row=(scope,name)=>scope.locator('.sc-card').filter({has:scope.page().getByText(name,{exact:true})})
   const button=(scope,name)=>scope.getByRole('button',{name,exact:true})
   const alert=dialog.getByRole('alert')
   const notice=(p,message)=>p.locator('.toasts .toast').filter({hasText:message}).last()
   const nameField=dialog.getByRole('textbox',{name:'Collection Name',exact:true})
   const descriptionField=dialog.getByRole('textbox',{name:'Description (Optional)',exact:true})
   const save=button(dialog,'Save Collection')
   const smart=button(page,'Smart Collections')
   const block=deny=>page.evaluate(deny=>{window.kinora272SmartWrite.deny=deny},deny)
   const counts=()=>page.evaluate(()=>({...window.kinora272SmartWrite}))
   const createdName='Owned draft saved once'
   const updatedName='Edited owned collection'
   const concurrentName='Second window saved version'
   const retiredDraftName='Retired first window draft'
   const original=items[0].name
   const stable=items[1].name
   const branches=[]
   const readOwned=async()=>JSON.parse((await snapshot())[0]).collections
   const retainedOtherData=()=>page.evaluate(()=>[
     localStorage.getItem('kinora.prefs.v2'),
     localStorage.getItem('kinora.prefs.v2.fixture-sibling'),
     localStorage.getItem('kinora.library.v2'),
     localStorage.getItem('kinora.library.v2.fixture-sibling'),
   ])
   const checkedRefusal=async(before,unchanged,message,oldOutcome)=>{
     await hit(unchanged)
     const result=await counts()
     assert.equal(result.refusals,before+1,'exact owner Storage.setItem must be refused once')
     if(baseline){
       await notice(page,message).waitFor()
       await oldOutcome()
     }else{
       await alert.waitFor()
       assert.match(await alert.innerText(),/Could not (save|delete) this smart collection/)
       assert.equal(await notice(page,message).count(),0)
       if(!touch) assert.equal(await unchanged.evaluate(el=>document.activeElement===el),true)
     }
   }
   await legacy.getByText(original,{exact:true}).waitFor()
   const otherBefore=await retainedOtherData()
   await hit(smart)
   await row(dialog,stable).waitFor()

   await hit(button(dialog,'Create Collection'))
   await nameField.fill(createdName)
   await descriptionField.fill('Draft details survive refusal')
   await dialog.locator('.sc-rule-value-input').fill('Drama')
   await block(true)
   const createNotice='Created smart collection "'+createdName+'"'
   await checkedRefusal(0,save,createNotice,()=>nameField.waitFor({state:'hidden'}))
   assert.deepEqual(await snapshot(),[raw,sibling])
   branches.push('create refused')
   if(!baseline){
     assert.equal(await nameField.inputValue(),createdName)
     assert.equal(await descriptionField.inputValue(),'Draft details survive refusal')
     assert.equal(await dialog.locator('.sc-rule-value-input').inputValue(),'Drama')
     await block(false)
     await hit(save)
     await row(dialog,createdName).waitFor()
     await notice(page,createNotice).waitFor()
     const added=await readOwned()
     assert.deepEqual(added.slice(0,2),items)
     assert.equal(added.length,3)
     assert.equal(added[2].description,'Draft details survive refusal')
     assert.deepEqual(added[2].rules,[{field:'genre',value:'Drama'}])
     assert.equal((await counts()).writes,1)
     branches.push('create retry')
   }

   await hit(button(row(dialog,original),'Edit'))
   await nameField.fill(updatedName)
   await descriptionField.fill('Retain the existing exact collection ID')
   await dialog.locator('.sc-rule-value-input').fill('Action')
   const beforeEdit=await snapshot()
   await block(true)
   const updateNotice='Updated smart collection "'+updatedName+'"'
   await checkedRefusal(1,save,updateNotice,()=>nameField.waitFor({state:'hidden'}))
   assert.deepEqual(await snapshot(),beforeEdit)
   branches.push('edit refused')
   if(evidence) await page.screenshot({path:path.join(evidence,'smart-'+persistMode+'-'+width+'-refused-edit.png'),animations:'disabled'})
   if(!baseline){
     assert.equal(await nameField.inputValue(),updatedName)
     assert.equal(await descriptionField.inputValue(),'Retain the existing exact collection ID')
     assert.equal(await dialog.locator('.sc-rule-value-input').inputValue(),'Action')
     await block(false)
     await hit(save)
     await row(dialog,updatedName).waitFor()
     await notice(page,updateNotice).waitFor()
     const updated=await readOwned()
     assert.equal(updated[0].id,items[0].id)
     assert.equal(updated[0].createdAt,items[0].createdAt)
     assert.ok(updated[0].updatedAt>items[0].updatedAt)
     assert.deepEqual(updated[0].rules,[{field:'genre',value:'Action'}])
     assert.deepEqual(updated[1],items[1])
     assert.equal((await counts()).writes,2)
     branches.push('edit retry')
   }

   const deletedName=baseline?original:createdName
   const remove=button(row(dialog,deletedName),'Delete '+deletedName)
   const beforeDelete=await snapshot()
   await block(true)
   const deleteNotice='Deleted collection "'+deletedName+'"'
   await checkedRefusal(2,remove,deleteNotice,()=>row(dialog,deletedName).waitFor())
   await row(dialog,deletedName).waitFor()
   assert.deepEqual(await snapshot(),beforeDelete)
   branches.push('delete refused')
   if(!baseline){
     const removed=(await readOwned()).find(item=>item.name===deletedName)
     await block(false)
     await hit(remove)
     await row(dialog,deletedName).waitFor({state:'hidden'})
     await notice(page,deleteNotice).waitFor()
     assert.equal((await counts()).writes,3)
     assert.ok((await readOwned()).every(item=>item.id!==removed.id))
     assert.deepEqual((await readOwned())[1],items[1])
     branches.push('delete retry')

     // A real second tab uses the same shared editor from Search. It saves
     // a newer version while the actual Library form retains an older draft.
     await hit(button(row(dialog,updatedName),'Edit'))
     await nameField.fill(retiredDraftName)
     const competing=await c.newPage()
     competing.setDefaultTimeout(8500)
     try {
       await competing.goto(base+'/search',{waitUntil:'domcontentloaded'})
       await hit(button(competing,'Smart Collections'))
       const search=competing.getByRole('dialog',{name:'Dynamic Smart Collections',exact:true})
       await hit(button(row(search,updatedName),'Edit'))
       await search.getByRole('textbox',{name:'Collection Name',exact:true}).fill(concurrentName)
       await hit(button(search,'Save Collection'))
       await row(search,concurrentName).waitFor()
       await notice(competing,'Updated smart collection "'+concurrentName+'"').waitFor()
     } finally {await competing.close()}
     await page.bringToFront()
     const fresh=(await snapshot())[0]
     await hit(save)
     assert.match(await alert.innerText(),/This smart collection changed/)
     assert.equal(await nameField.inputValue(),retiredDraftName)
     assert.equal(await notice(page,'Updated smart collection "'+retiredDraftName+'"').count(),0)
     assert.equal((await snapshot())[0],fresh)
     assert.equal((await counts()).writes,3,'stale Save must not write')
     await hit(button(dialog,'Cancel'))
     await row(dialog,concurrentName).waitFor()
     branches.push('real second window ownership')
   }

   await page.keyboard.press('Escape')
   await dialog.waitFor({state:'hidden'})
   const targetName=baseline?original:concurrentName
   await page.reload({waitUntil:'domcontentloaded'})
   await legacy.getByText(targetName,{exact:true}).waitFor()
   await known.getByText(stable,{exact:true}).waitFor()
   assert.equal((await snapshot())[1],sibling)
   assert.deepEqual(await retainedOtherData(),otherBefore)
   if(evidence) await page.screenshot({path:path.join(evidence,'smart-'+persistMode+'-'+width+'-cold.png'),animations:'disabled'})
   if(!baseline){
     assert.equal((await readOwned()).length,2)
     assert.equal((await readOwned())[0].id,items[0].id)
     assert.equal((await readOwned())[0].name,concurrentName)
     await hit(button(page,'Profile: Smart owner'))
     await hit(page.getByRole('menuitem',{name:'Smart Guest',exact:true}))
     await button(page,'Profile: Smart Guest').waitFor()
     await hit(smart)
     await row(dialog,'Sibling icon sentinel').waitFor()
     assert.equal(await row(dialog,concurrentName).count(),0)
     assert.equal(await row(dialog,retiredDraftName).count(),0)
     await page.keyboard.press('Escape')
     await dialog.waitFor({state:'hidden'})
     assert.equal((await snapshot())[1],sibling)
   }else{
     assert.deepEqual(await snapshot(),[raw,sibling])
   }
   console.log(JSON.stringify({revision,indexSha,scope:'272-smart-collection-durable',mode:persistMode,width,touch,branches,exactSiblingBytes:true,exactOtherPreferencesAndLibrary:true}))
   continue
 }

 await legacy.getByText(items[0].name,{exact:true}).waitFor()
 await legacy.locator(fallbackClass).waitFor();
 assert.equal(await legacy.locator(baseline?'.tabler-icon-sparkles':'.tabler-icon-home').count(),0);
 await known.locator('.tabler-icon-movie').waitFor()
 assert.deepEqual(await snapshot(),[raw,sibling])
 await hit(page.getByRole('button',{name:'Smart Collections',exact:true}))
 const dialog=page.getByRole('dialog',{name:'Dynamic Smart Collections',exact:true});
 const legacyRow=dialog.locator('.sc-card').filter({hasText:items[0].name});
 await legacyRow.locator('.sc-card-icon'+fallbackClass).waitFor()
 await hit(legacyRow.getByRole('button',{name:'Edit',exact:true}));
 const fallbackButton=dialog.getByRole('button',{name:'Icon sparkles',exact:true});
 await fallbackButton.waitFor();
 assert.equal(await fallbackButton.evaluate(e=>e.classList.contains('is-active')),!baseline);
 assert.deepEqual(await snapshot(),[raw,sibling])
 await page.keyboard.press('Escape');
 await dialog.waitFor({state:'hidden'});
 await page.reload();
 await legacy.locator(fallbackClass).waitFor();
 await known.locator('.tabler-icon-movie').waitFor();
 assert.deepEqual(await snapshot(),[raw,sibling]);
 await page.goto(base+'/search',{waitUntil:'domcontentloaded'})
 await hit(page.getByRole('button',{name:'Smart Collections',exact:true}))
 const searchCollection=page.getByRole('dialog',{name:'Dynamic Smart Collections',exact:true}).locator('.sc-card').filter({hasText:items[0].name})
 await hit(searchCollection.getByRole('button',{name:/^View \(\d+\)$/}))
 const collectionHeading=page.getByRole('heading',{name:/Smart Collection: Legacy icon verification/})
 await collectionHeading.locator(fallbackClass).waitFor()
 assert.equal(await collectionHeading.locator(baseline?'.tabler-icon-sparkles':'.tabler-icon-home').count(),0)
 assert.deepEqual(await snapshot(),[raw,sibling])
 console.log(JSON.stringify({revision,indexSha,scope:'157-smart-collection-icon',baseline,width,touch,persistedNothing:true,realSearchView:true}));
 } finally {await c.unrouteAll({behavior:'wait'}); await c.close()}
 }
}finally{try {await browser?.close()} finally {await server.close()}}
