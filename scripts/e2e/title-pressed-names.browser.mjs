import assert from 'node:assert/strict'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {access,readFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import path from 'node:path'
import {preview} from 'vite'

const mode=process.env.KINORA_151_TITLE_PRESSED
assert.ok(mode==='baseline'||mode==='candidate','Set KINORA_151_TITLE_PRESSED=baseline or candidate')
const menuParity=process.env.KINORA_151_MENU_PARITY==='1'
assert.ok(!menuParity||mode==='candidate','Menu parity requires the stable Detail controls')
const root=fileURLToPath(new URL('../../',import.meta.url))
const tools=path.resolve(root,process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
await access(path.join(root,'dist/index.html'))
const {chromium}=await import(pathToFileURL(path.join(tools,'playwright-core/index.mjs')))
const bin=process.env.KINORA_CHROMIUM?null:(await import(pathToFileURL(path.join(tools,'@sparticuz/chromium/build/esm/index.js')))).default
const server=await preview({root,configFile:false,preview:{host:'127.0.0.1',port:0,strictPort:true,open:false}})
const address=server.httpServer.address()
assert.ok(address && typeof address!=='string')
const base='http://127.0.0.1:'+address.port
const revision=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim()
assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
const served=await fetch(base+'/movies/sintel');assert.ok(served.ok)
const bytes=await readFile(path.join(root,'dist/index.html'));assert.deepEqual(Buffer.from(await served.arrayBuffer()),bytes)
const indexSha=createHash('sha256').update(bytes).digest('hex')
let browser
try{
 browser=await chromium.launch({headless:true,args:menuParity?bin?.args.filter(arg=>arg!=='--single-process'):bin?.args,executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath()})
 for(const [width,height,touch] of [[1440,900,false],[390,844,true]]){
 const c=await browser.newContext({viewport:{width,height},hasTouch:touch,serviceWorkers:'block'})
 try{
 await c.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort())
 const page=await c.newPage(); page.setDefaultTimeout(8500)
 await page.addInitScript(()=>{
   if(localStorage.getItem('qa151-title-pressed-seed'))return
   localStorage.setItem('qa151-title-pressed-seed','1')
   localStorage.setItem('kinora.version.v1','0.6.2')
   localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:true}))
   localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
   localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
 })
 if(menuParity){
   const slug='neon-district',label='Neon District',ref='movie:'+slug
   const listUrl=base+'/movies'
   const detailsUrl=listUrl+'/'+slug
   const title=page.getByRole('heading',{name:label,exact:true})
   const card=page.locator(`.grid-posters a[href="/movies/${slug}"]`).first()
   const detail=page.locator('.title-actions')
   const menu=page.getByRole('menu').filter({has:page.getByRole('menuitem',{name:'Open Details',exact:true})})
   const lists=()=>page.evaluate(()=>{
     const {watchlist,favourites}=JSON.parse(localStorage.getItem('kinora.demoLibrary.v1'))
     return {watchlist,favourites}
   })
   const item=name=>menu.getByRole('menuitem',{name,exact:true})
   const activate=async control=>{
     if(touch)await control.tap()
     else{await control.focus();await page.keyboard.press('Enter')}
   }
   const browse=async()=>{
     await page.goto(listUrl,{waitUntil:'domcontentloaded'})
     await activate(page.getByRole('navigation',{name:'Movies browsing sections'}).getByRole('button',{name:'A-Z',exact:true}))
     await card.waitFor()
   }
   const open=async()=>{
     await card.scrollIntoViewIfNeeded()
     if(!touch)await card.click({button:'right'})
     else{
       const b=await card.boundingBox();assert.ok(b)
       const session=await c.newCDPSession(page)
       try{
         await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)}]})
         await menu.waitFor()
         await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
       }finally{await session.detach()}
     }
     await menu.waitFor()
     assert.equal(new URL(page.url()).pathname,'/movies')
   }
   await browse()
   const initial=await lists()
   assert.ok(!initial.watchlist.includes(ref)&&!initial.favourites.includes(ref))
   await open();await activate(item('Add to Watchlist'));await menu.waitFor({state:'hidden'})
   await open();await item('Remove from Watchlist').waitFor()
   await activate(item('Add to Favourites'));await menu.waitFor({state:'hidden'})
   await open();await item('Remove from Favourites').waitFor()
   await activate(item('Open Details'))
   await page.waitForURL(detailsUrl);await title.waitFor()
   const toggles=['Watchlist','Favourites']
   for(const name of toggles)await detail.getByRole('button',{name,exact:true,pressed:true}).waitFor()
   assert.deepEqual(await lists(),{watchlist:[ref,...initial.watchlist],favourites:[ref,...initial.favourites]})
   for(const name of toggles){
     await activate(detail.getByRole('button',{name,exact:true,pressed:true}))
     await detail.getByRole('button',{name,exact:true,pressed:false}).waitFor()
   }
   await browse()
   await open()
   await item('Add to Watchlist').waitFor()
   await item('Add to Favourites').waitFor()
   assert.deepEqual(await lists(),initial)
   console.log(JSON.stringify({revision,indexSha,width,touch,mode:'menu-detail-parity',ref,verified:toggles}))
   continue
 }
 await page.goto(base+'/movies/sintel',{waitUntil:'domcontentloaded'})
 const title=page.getByRole('heading',{name:'Sintel',exact:true})
 await title.waitFor()
 const actions=page.locator('.title-actions')
 const cases=[
   ['Watchlist','.title-actions-primary > button[aria-pressed]','Watchlist','In watchlist'],
   ['Favourites','.fav-toggle','Add to favourites','Remove from favourites'],
 ]
 for(const [name,selector,oldOff,oldOn] of cases){
   const control=actions.locator(selector)
   const verify=async pressed=>{
     const expected=mode==='baseline'?(pressed?oldOn:oldOff):name
     const matching=actions.getByRole('button',{name:expected,exact:true,pressed}).and(control)
     await matching.waitFor({state:'visible'})
     if(mode==='baseline' && expected!==name){
       assert.equal(await actions.getByRole('button',{name,exact:true,pressed}).and(control).count(),0)
     }
   }
   const activate=async()=>{
     if(touch) await control.tap()
     else {await control.focus(); await page.keyboard.press('Space')}
   }
   await verify(false)
   await activate()
   await verify(true)
   if(!touch) assert.equal(await control.evaluate(e=>e===document.activeElement),true)
   await page.reload({waitUntil:'domcontentloaded'})
   await title.waitFor()
   await verify(true)
   await activate()
   await verify(false)
   await page.reload({waitUntil:'domcontentloaded'})
   await title.waitFor()
   await verify(false)
 }
 console.log(JSON.stringify({revision,indexSha,width,touch,mode,verified:cases.map(row=>row[0])}))
 } finally {await c.unrouteAll({behavior:'wait'});await c.close()}
 }
}finally{try {await browser?.close()} finally {await server.close()}}
