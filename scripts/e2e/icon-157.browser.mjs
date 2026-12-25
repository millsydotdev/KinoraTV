#!/usr/bin/env node
// #157: exact real Guide/manager and tile menu with explicitly fictional sample data.
// No native, physical TV/remote, or whole icon-library visual superiority claim.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import path from 'node:path'

const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim()
const head=git('rev-parse','HEAD'),tree=git('rev-parse','HEAD^{tree}')
assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA)
assert.equal(git('status','--porcelain','--untracked-files=no'),'')
const origin=new URL(process.env.KINORA_ORIGIN).origin
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const index=sha(await readFile('dist/index.html'))
for(const route of ['/live','/movies?year=2025']){
 const r=await fetch(origin+route,{redirect:'error'})
 assert.equal(r.status,200)
 assert.equal(sha(Buffer.from(await r.arrayBuffer())),index)
}
const version=JSON.parse(await readFile('package.json','utf8')).version
const source={}
for(const file of ['src/components/Icon.tsx','src/components/BouquetManagerModal.tsx','src/components/CategoryDrawer.tsx','src/components/Tiles.tsx','src/components/StreamingComponents.tsx','src/components/design-system/ContextMenu.tsx','src/screens/Movies.tsx','src/data/catalog.ts','src/data/openCatalogue.ts','src/screens/LiveTV.tsx','src/lib/bouquetManager.ts','src/state/profileRegistry.ts','src/state/store.tsx','scripts/e2e/icon-157.browser.mjs']){
 source[file]=sha(await readFile(file))
 assert.equal(source[file],sha(execFileSync('git',['show',head+':'+file])))
}
const out=path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
await mkdir(out,{recursive:true})
assert.ok(process.env.PW_REQUIRE&&process.env.KINORA_CHROMIUM)
const {chromium}=createRequire(process.env.PW_REQUIRE)('playwright-core')
const bouquetStorageSlot='kinora.bouquets.v1.default', libraryStorageSlot='kinora.demoLibrary.v1'
const initial=JSON.stringify({version:1,hiddenCategories:[],categoryOrder:[],bouquets:[
 {id:'raw-legacy',name:'Imported unknown mark',channelIds:['northlight-one'],icon:'constructor',createdAt:1,updatedAt:1},
 {id:'retained-home',name:'Imported home mark',channelIds:['pitchside'],icon:'home',createdAt:2,updatedAt:2}
]})
const collection={id:'fixture-collection',name:'Owned collection',items:[],createdAt:1}
const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.KINORA_CHROMIUM})
const failures=[]
try {
 for(const [width,height,touch] of [[1440,900,false],[390,844,true]]){
  const ctx=await browser.newContext({viewport:{width,height},hasTouch:touch,serviceWorkers:'block',reducedMotion:'reduce'})
  const outside=[],errors=[],shots=[],checks=[]
  await ctx.route('**/*',r=>{
   const u=new URL(r.request().url())
   if(u.origin===origin||u.protocol==='data:'||u.href.startsWith('blob:'+origin+'/'))return r.continue()
   outside.push(u.origin);return r.abort()
  })
  await ctx.addInitScript(({version,bouquetStorageSlot,libraryStorageSlot,initial,collection})=>{
   if(sessionStorage.getItem('icon-157-seeded'))return
   sessionStorage.setItem('icon-157-seeded','1')
   const put=(k,v)=>localStorage.setItem(k,JSON.stringify(v))
   // Existing preferences/library bytes without an exact registry are
   // an unknown owner, not a usable sample profile.
   put('kinora.profiles.v1',[{id:'default',name:'Authored icon fixture',avatarColor:'#117976',avatarIcon:'user',isKids:false,createdAt:1}])
   localStorage.setItem('kinora.active_profile.v1','default')
   localStorage.setItem('kinora.version.v1',version)
   put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:['live','movies'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
   put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
   put('kinora.prefs.v2',{demoMode:true,viewMode:'desktop',layoutMode:'standard',soundFeedback:false,contextualGuidance:false})
   localStorage.setItem(bouquetStorageSlot,initial)
   put(libraryStorageSlot,{favourites:[],watchlist:[],progress:{},watched:[],history:[],collections:[collection],reminders:[],recentSearches:[]})
  },{version,bouquetStorageSlot,libraryStorageSlot,initial,collection})
  const page=await ctx.newPage();page.setDefaultTimeout(12000)
  page.on('pageerror',e=>errors.push(e.message))
  const button=(scope,name)=>scope.getByRole('button',{name,exact:true})
  const hit=loc=>touch?loc.tap():loc.click()
  const raw=()=>page.evaluate(k=>localStorage.getItem(k),bouquetStorageSlot)
  const collections=()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)).collections,libraryStorageSlot)
  const mark=async(loc,name)=>{
   const svg=loc.locator('svg.tabler-icon-'+name)
   await svg.waitFor({state:'visible'})
   assert.equal(await svg.count(),1)
   const rect=await svg.boundingBox()
   assert.ok(rect&&rect.width>=12&&rect.height>=12,JSON.stringify(rect))
   return rect
  }
  const capture=async(label,scope)=>{
   const rect=await scope.boundingBox()
   assert.ok(rect&&rect.width>0&&rect.x>=-1&&rect.x+rect.width<=width+1,JSON.stringify(rect))
   const bytes=await page.screenshot({animations:'disabled'})
   const name=width+'-'+label+'.png';await writeFile(path.join(out,name),bytes)
   shots.push({name,sha256:sha(bytes),rect})
  }
  const report={head,tree,index,source,width,height,touch,version,scope:'Real app sample data Guide, bouquet editor and tile context menu; actual browser input and storage; not physical or native',outside,errors,shots,checks,failure:null}
  try {
   await page.goto(origin+'/live',{waitUntil:'domcontentloaded'})
   const trigger=button(page,'Open Category Drawer')
   await trigger.waitFor()
   const fonts=await page.evaluate(async()=>{
    await document.fonts.ready
    const ctx=document.createElement('canvas').getContext('2d');ctx.font='16px sans-serif'
    return {metric:ctx.measureText('Kinora').width,loaded:[...document.fonts].filter(f=>f.status==='loaded').length}
   })
   assert.ok(fonts.metric>10&&fonts.loaded>0,JSON.stringify(fonts));report.fonts=fonts
   await hit(trigger)
   const drawer=page.getByRole('dialog',{name:'Channel Categories and Bouquets'})
   const row=name=>drawer.locator('.category-item-btn').filter({hasText:name})
   await mark(row('Imported unknown mark'),'sparkles');await mark(row('Imported home mark'),'home')
   assert.equal(await raw(),initial)
   await capture('drawer-semantic-identities',drawer)
   await hit(button(drawer,'Manage Bouquets & Categories'))
   const manager=page.getByRole('dialog',{name:'Category & Bouquet Manager',exact:true})
   await hit(manager.getByRole('tab',{name:'Custom Bouquets (2)',exact:true}))
   const card=name=>manager.locator('.bouquet-card').filter({hasText:name})
   const edit=name=>hit(button(card(name),'Edit'))
   await mark(card('Imported unknown mark'),'sparkles');await mark(card('Imported home mark'),'home')
   await edit('Imported home mark')
   const retained=button(manager,'Retained icon: home'), sports=button(manager,'Sports')
   assert.equal(await retained.getAttribute('aria-pressed'),'true')
   await mark(retained,'home');await hit(sports);assert.equal(await retained.getAttribute('aria-pressed'),'false')
   await hit(retained);assert.equal(await retained.getAttribute('aria-pressed'),'true')
   await capture('retained-known-picker',manager)
   await hit(button(manager,'Cancel'));assert.equal(await raw(),initial)
   await edit('Imported unknown mark')
   const fallback=button(manager,'Sparkles');assert.equal(await fallback.getAttribute('aria-pressed'),'true')
   await manager.getByRole('textbox',{name:'Bouquet Name'}).fill('Imported renamed mark')
   await hit(button(manager,'Save Bouquet'))
   await card('Imported renamed mark').waitFor()
   let saved=JSON.parse(await raw())
   assert.equal(saved.bouquets.find(b=>b.id==='raw-legacy').icon,'constructor')
   assert.deepEqual(saved.bouquets.find(b=>b.id==='retained-home'),JSON.parse(initial).bouquets[1])
   await mark(card('Imported renamed mark'),'sparkles')
   await capture('unrelated-save-keeps-raw',manager)
   await edit('Imported renamed mark');await hit(button(manager,'Sparkles'))
   await hit(button(manager,'Save Bouquet'))
   await card('Imported renamed mark').waitFor()
   saved=JSON.parse(await raw())
   assert.equal(saved.bouquets.find(b=>b.id==='raw-legacy').icon,'sparkles')
   assert.deepEqual(saved.bouquets.find(b=>b.id==='retained-home'),JSON.parse(initial).bouquets[1])
   await capture('explicit-save-replaces-only-owned-mark',manager)
   await hit(button(manager,'Close'));await manager.waitFor({state:'hidden'})
   checks.push('Actual guide drawer, retained picker identity, unrelated rename preserves unknown raw icon, explicit selection changes only that owner')
   // Real URL filter selects only the three authored fictional 2025 films.
   // The full catalogue intentionally includes unrelated archive/Wikimedia
   // artwork; this isolated icon scenario is not an online artwork test.
   // Do not stub the catalogue/network state or exempt any external request.
   await page.goto(origin+'/movies?year=2025',{waitUntil:'domcontentloaded'})
   const browsing=page.getByRole('navigation',{name:'Movies browsing sections',exact:true})
   const allMovies=button(browsing,'All Movies'),az=button(browsing,'A-Z')
   await allMovies.waitFor({state:'visible'})
   assert.equal(await allMovies.getAttribute('aria-pressed'),'true')
   const tile=page.locator('.grid-posters a.card-poster[href="/movies/low-orbit"]')
   const assertAuthoredCatalogue=async()=>{
    await tile.waitFor({state:'visible'})
    const rows=await page.locator('.grid-posters a.card-poster').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('href')).sort())
    assert.deepEqual(rows,['/movies/low-orbit','/movies/paper-kingdoms','/movies/salt-meridian'])
    assert.equal(new URL(page.url()).searchParams.get('year'),'2025')
    assert.match(await tile.getAttribute('aria-label'),/^Low Orbit(?:,|$)/)
   }
   await assertAuthoredCatalogue()
   report.moviesNetwork=await page.evaluate(()=>({browserOnline:navigator.onLine,offlineNotice:document.querySelector('.offline-banner')?.textContent??null}))
   assert.equal(typeof report.moviesNetwork.browserOnline,'boolean')
   await hit(az)
   assert.equal(await az.getAttribute('aria-pressed'),'true')
   assert.equal(await allMovies.getAttribute('aria-pressed'),'false')
   await assertAuthoredCatalogue()
   assert.equal(await tile.count(),1)
   assert.equal(new URL(page.url()).pathname,'/movies')
   await tile.scrollIntoViewIfNeeded()
   checks.push('Actual 2025 Movies filter and A-Z selection preserve exact authored catalogue and unique Low Orbit PosterCard')
   // Observe only the exact sample-library storage slot over the actual menu
   // and destination operation. Same-value writes are still counted; preserve
   // the browser's real Storage method outcomes and all unrelated keys.
   const originalLibrary=await page.evaluate(k=>{
    const raw=localStorage.getItem(k)
    const set=Storage.prototype.setItem,remove=Storage.prototype.removeItem,clear=Storage.prototype.clear
    const calls={set:0,remove:0,clear:0}
    window.icon157CollectionWrites=calls
    Storage.prototype.setItem=function(key,value){
     if(this===localStorage&&String(key)===k)calls.set++
     return set.call(this,key,value)
    }
    Storage.prototype.removeItem=function(key){
     if(this===localStorage&&String(key)===k)calls.remove++
     return remove.call(this,key)
    }
    Storage.prototype.clear=function(){
     if(this===localStorage&&localStorage.getItem(k)!==null)calls.clear++
     return clear.call(this)
    }
    return raw
   },libraryStorageSlot)
   assert.ok(originalLibrary)
   assert.deepEqual(JSON.parse(originalLibrary).collections,[collection])
   const main=page.locator('[data-menu-item-id="collection"]')
   if(touch){
    const cdp=await ctx.newCDPSession(page)
    const box=await tile.boundingBox();assert.ok(box)
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:box.x+box.width/2,y:box.y+box.height/2}]})
    try {await main.waitFor()} finally {await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await cdp.detach()}
   }else await tile.click({button:'right'})
   await main.waitFor();assert.equal(await main.getAttribute('aria-haspopup'),'menu')
   await hit(main)
   const submenu=page.getByRole('menu',{name:'Add to Collection... submenu',exact:true})
   const manage=submenu.getByRole('menuitem',{name:'Manage Collections...',exact:true})
   await mark(manage,'adjustments-horizontal')
   assert.equal(await manage.locator('.tabler-icon-home,.tabler-icon-help-circle').count(),0)
   await capture('tile-management-semantic-mark',submenu)
   await hit(manage)
   const collectionDialog=page.getByRole('dialog',{name:'Add to a collection',exact:true})
   await collectionDialog.getByText('Owned collection',{exact:true}).waitFor()
   assert.deepEqual(await collections(),[collection])
   await capture('tile-management-destination',collectionDialog)
   // Let the actual destination's effects finish before claiming zero writes.
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
   const exactLibrary=await page.evaluate(k=>({raw:localStorage.getItem(k),calls:window.icon157CollectionWrites}),libraryStorageSlot)
   assert.equal(exactLibrary.raw,originalLibrary)
   assert.deepEqual(exactLibrary.calls,{set:0,remove:0,clear:0})
   checks.push({name:'Actual tile right-click or held touch opens correct icon submenu and collection destination without mutation',libraryRawSha:sha(originalLibrary),storageCalls:exactLibrary.calls})
   assert.deepEqual(outside,[]);assert.deepEqual(errors,[])
  }catch(e){
   report.failure=String(e);failures.push({width,error:String(e)})
   try{const bytes=await page.screenshot({animations:'disabled'});const name=width+'-failure.png';await writeFile(path.join(out,name),bytes);shots.push({name,sha256:sha(bytes)})}catch{}
  }finally{
   await writeFile(path.join(out,width+'.json'),JSON.stringify(report,null,2)+'\n')
   await ctx.close()
  }
 }
}finally{await browser.close()}
assert.deepEqual(failures,[])
