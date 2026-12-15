import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const origin=new URL(process.env.KINORA_E2E_ORIGIN).origin
assert.equal(new URL(origin).hostname,'127.0.0.1')
const response=await fetch(origin+'/sources')
assert.ok(response.ok)
assert.deepEqual(Buffer.from(await response.arrayBuffer()),await readFile(resolve(process.env.KINORA_APP_DIST??'dist','index.html')))
const tools=resolve(process.env.KINORA_BROWSER_TOOLS)
const {chromium}=await import(pathToFileURL(resolve(tools,'playwright-core/index.mjs')))
const bundled=process.env.KINORA_CHROMIUM?null:(await import(pathToFileURL(resolve(tools,'@sparticuz/chromium/build/esm/index.js')))).default
for(const [width,height,touch] of [[1440,900,false],[390,844,true]]){
 const browser=await chromium.launch({headless:true,executablePath:process.env.KINORA_CHROMIUM??await bundled.executablePath(),args:bundled?.args})
 let release
 try{
  const context=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  let admitted
  const arrived=new Promise(done=>{admitted=done})
  const held=new Promise(done=>{release=done})
  const requests=[]
  await context.route('**/*',async route=>{
   const u=new URL(route.request().url())
   if(u.origin!==origin)return route.abort()
   if(!u.pathname.startsWith('/__test238/'))return route.continue()
   requests.push(u.pathname)
   assert.equal(u.pathname,'/__test238/retired/Users/fixture-user/Items')
   assert.equal(u.searchParams.get('ParentId'),'fixture-films')
   admitted()
   await held
   return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({Items:[{Id:'late-movie',Name:'Late owned fixture',Type:'Movie',MediaSources:[{}]}]})})
  })
  await context.addInitScript(()=>{
   if(localStorage.getItem('kinora.version.v1'))return
   localStorage.setItem('kinora.version.v1','0.6.2')
   localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:false,soundFeedback:false,refreshSchedule:'manual'}))
   localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
   localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
   const lib={id:'fixture-films',name:'Fixture Films',kind:'movies'}
   localStorage.setItem('kinora.media_servers.v1',JSON.stringify([
    {id:'retired',name:'Retired fixture server',serverType:'jellyfin',url:location.origin+'/__test238/retired',authToken:'',userId:'fixture-user',libraries:[lib]},
    {id:'sibling',name:'Retained fixture server',serverType:'jellyfin',url:location.origin+'/__test238/sibling',authToken:'',userId:'fixture-user',libraries:[lib]}
   ]))
   localStorage.setItem('kinora.media_server_items.v1',JSON.stringify({sibling:[{id:'kept-movie',serverId:'sibling',serverType:'jellyfin',libraryId:lib.id,kind:'movie',title:'Kept fixture',streamUrl:location.origin+'/__test238/sibling/video'}]}))
  })
  const page=await context.newPage(),errors=[]
  page.on('pageerror',e=>errors.push(String(e)))
  page.setDefaultTimeout(8500)
  const hit=target=>touch?target.tap():target.click()
  await page.goto(origin+'/sources',{waitUntil:'domcontentloaded'})
  await hit(page.getByRole('button',{name:/^Media Servers/}))
  const dialog=page.getByRole('dialog',{name:'Personal Media Servers (Jellyfin / Emby / Plex)',exact:true})
  const retired=dialog.locator('.ms-card').filter({hasText:'Retired fixture server'})
  const sibling=dialog.locator('.ms-card').filter({hasText:'Retained fixture server'})
  await retired.waitFor();await sibling.waitFor()
  const storage=()=>page.evaluate(()=>({
   saved:JSON.parse(localStorage.getItem('kinora.media_servers.v1')??'[]'),
   cache:JSON.parse(localStorage.getItem('kinora.media_server_items.v1')??'{}')
  }))
  const baseline=await storage()
  await hit(retired.getByRole('button',{name:'Sync',exact:true}))
  await Promise.race([arrived,new Promise((_,reject)=>setTimeout(()=>reject(Error('fixture request did not start')),7000))])
  await retired.getByRole('button',{name:'Syncing...',exact:true}).waitFor()
  await hit(retired.getByRole('button',{name:'Remove',exact:true}))
  await retired.waitFor({state:'hidden'})
  release()
  await page.getByText('This server was removed or changed. Its current connection was not updated.',{exact:false}).waitFor()
  await sibling.waitFor()
  const after=await storage()
  assert.deepEqual(after.saved,baseline.saved.filter(s=>s.id==='sibling'))
  assert.deepEqual(after.cache,{sibling:baseline.cache.sibling})
  assert.equal(requests.length,1)
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({width,touch,removed:true,lateCatalogueRejected:true,retainedServer:true,requests}))
 } finally {release?.();await browser.close()}
}
