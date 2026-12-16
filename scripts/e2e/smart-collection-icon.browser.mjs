import assert from 'node:assert/strict'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {access,readFile} from 'node:fs/promises'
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
 browser=await chromium.launch({headless:true,args:bin?.args,executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath()})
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
 assert.ok(['baseline','candidate'].includes(mode))
 const baseline=mode==='baseline'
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
 const snapshot=()=>page.evaluate(keys=>keys.map(k=>localStorage.getItem(k)),[key,siblingKey])
 const hit=l=>touch?l.tap():l.press('Enter')
 const cards=page.locator('.collection-cards')
 const legacy=cards.locator('[data-smart-collection-card="legacy-icon-fixture"]');
 const known=cards.locator('[data-smart-collection-card="intact-icon-fixture"]');
 const fallbackClass=baseline?'.tabler-icon-home':'.tabler-icon-sparkles';
 await page.goto(base+'/library?tab=collections',{waitUntil:'domcontentloaded'})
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
