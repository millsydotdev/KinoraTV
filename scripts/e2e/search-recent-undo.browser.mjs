import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath,pathToFileURL } from 'node:url'
import { preview } from 'vite'

const root=fileURLToPath(new URL('../../',import.meta.url))
const revision=execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim()
const duplicateMode=process.env.KINORA_031_DUPLICATE_SAVED
const groupMode=process.env.KINORA_031_EXPAND_GROUP
assert.ok(!groupMode || ['baseline','candidate'].includes(groupMode))
assert.ok(!(duplicateMode&&groupMode))
if(duplicateMode||groupMode) assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
const tools=resolve(root,process.env.KINORA_BROWSER_TOOLS??'../.kinora-browser-tools/node_modules')
const { chromium }=await import(pathToFileURL(resolve(tools,'playwright-core/index.mjs')))
const bin=process.env.KINORA_CHROMIUM?null:(await import(pathToFileURL(resolve(tools,'@sparticuz/chromium/build/esm/index.js')))).default
const dir=resolve(root,process.env.KINORA_APP_DIST??'dist')
const server=await preview({root,configFile:false,build:{outDir:dir},preview:{host:'127.0.0.1',port:0,strictPort:true,open:false}})
const origin='http://127.0.0.1:'+server.httpServer.address().port
const original=['action','Field tape','football','Octagon','kingsmoor','Train signal','Action','Sundown']
const guest=['Guest unshared history']
try{
 const response=await fetch(origin+'/search')
 assert.ok(response.ok)
 assert.deepEqual(Buffer.from(await response.arrayBuffer()),await readFile(resolve(dir,'index.html')))
 for(const [width,height,touch] of [[1440,900,false],[390,844,true]]){
  const browser=await chromium.launch({args:bin?.args, executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath(),headless:true})
  try{
   const context=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
   await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
   await context.addInitScript(({original,guest})=>{
    if(localStorage.getItem('kinora.version.v1'))return
    localStorage.setItem('kinora.version.v1','0.6.2')
    localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
    localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
    localStorage.setItem('kinora.whats_new_seen.v2.guest',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Fixture Owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1},{id:'guest',name:'Fixture Guest',avatarColor:'#10b981',avatarIcon:'heart',isKids:false,createdAt:2}]))
    localStorage.setItem('kinora.library.v2',JSON.stringify({recentSearches:original}))
    localStorage.setItem('kinora.library.v2.guest',JSON.stringify({recentSearches:guest}))
   },{original,guest})
   const page=await context.newPage(),errors=[]
   page.on('pageerror',e=>errors.push(String(e)))
   page.setDefaultTimeout(6500)
   const activate=loc=>touch?loc.tap():loc.press('Enter')
   if(groupMode){
    const group=page.locator('.result-group').filter({has:page.getByRole('button',{name:/^All \d+$/})}).first()
    const more=group.getByRole('button',{name:/^All \d+$/})
    for(const query of ['the','a','e','action','news']){
     await page.goto(origin+'/search?q='+encodeURIComponent(query),{waitUntil:'domcontentloaded'})
     if(await more.waitFor({timeout:1800}).then(()=>true,()=>false))break
    }
    await more.waitFor()
    const headingId=await group.getByRole('heading').getAttribute('id')
    const full=Number((await more.innerText()).match(/\d+/)[0])
    assert.ok(full>8)
    const stable=page.locator('section[aria-labelledby="'+headingId+'"]')
    const rows=stable.locator('a[data-result]')
    const hrefs=()=>rows.evaluateAll(els=>els.map(e=>e.getAttribute('href')))
    const originalHrefs=await hrefs()
    const historyCount=await page.evaluate(()=>history.length)
    await activate(more)
    await page.waitForURL(u=>u.searchParams.get('type')===headingId.slice(6))
    await more.waitFor({state:'hidden'})
    assert.equal(await rows.count(),full)
    assert.deepEqual((await hrefs()).slice(0,originalHrefs.length),originalHrefs)
    assert.equal(await page.evaluate(()=>history.length),historyCount)
    const focused=await page.evaluate(()=>({id:document.activeElement?.id,tag:document.activeElement?.tagName,editable:document.activeElement?.matches('input,textarea,[contenteditable=true]')}))
    if(groupMode==='candidate'){
      assert.equal(focused.id,headingId)
      if(!touch){await page.keyboard.press('Tab');assert.ok(await rows.first().evaluate(e=>document.activeElement===e))}
    }else if(!touch){assert.notEqual(focused.id,headingId)}
    assert.equal(Boolean(focused.editable),false)
    assert.deepEqual(errors,[])
    console.log(JSON.stringify({width,touch,revision,groupMode,actualAddress:new URL(page.url()).search,shown:full,focused}))
    continue
   }
   if(duplicateMode){
    const key='kinora.saved_searches.v1', guestKey=key+'.guest'
    const duplicate=JSON.stringify([{id:'duplicate',query:'Fixture A',savedAt:1},{id:'duplicate',query:'Fixture B',savedAt:2}])
    const restored=JSON.stringify([{id:'restored',query:'Fixture restored',savedAt:3}])
    const guestSaved=JSON.stringify([{id:'guest-only',query:'Guest private',savedAt:4}])
    await page.addInitScript(({key,guestKey,duplicate,guestSaved})=>{
     if(localStorage.getItem('kinora-031-duplicate-fixture'))return
     localStorage.setItem('kinora-031-duplicate-fixture','true')
     localStorage.setItem(key,duplicate)
     localStorage.setItem(guestKey,guestSaved)
    },{key,guestKey,duplicate,guestSaved})
    await page.goto(origin+'/search',{waitUntil:'domcontentloaded'})
    const readBytes=k=>page.evaluate(k=>localStorage.getItem(k),k)
    const status=page.getByText(/Saved searches for this profile could not be loaded/)
    const retry=page.getByRole('button',{name:'Try again',exact:true})
    if(duplicateMode==='baseline'){
     await page.getByRole('button',{name:/^Fixture B/}).waitFor()
     await activate(page.getByRole('button',{name:'Remove saved search Fixture A',exact:true}))
     await page.waitForFunction(k=>localStorage.getItem(k)==='[]',key)
     assert.equal(await page.getByRole('button',{name:/^Fixture B/}).count(),0)
    }else{
     await status.waitFor()
     await activate(retry)
     await status.waitFor()
     assert.equal(await page.getByRole('button',{name:/^Remove saved search Fixture/}).count(),0)
     assert.equal(await readBytes(key),duplicate)
     await page.evaluate(({key,restored})=>localStorage.setItem(key,restored),{key,restored})
     await activate(retry)
     await status.waitFor({state:'hidden'})
     await page.getByRole('button',{name:/^Fixture restored/}).waitFor()
     assert.equal(await readBytes(key),restored)
    }
    assert.equal(await readBytes(guestKey),guestSaved)
    assert.deepEqual(errors,[])
    const compiled=createHash('sha256').update(await readFile(resolve(dir,'index.html'))).digest('hex')
    console.log(JSON.stringify({width,touch,scope:'031-duplicate-saved-search-identity',revision,compiled,mode:duplicateMode}))
    continue
   }
   const button=name=>page.getByRole('button',{name,exact:true})
   const undo=page.locator('.toasts').getByRole('button',{name:'Undo',exact:true})
   const read=key=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)).recentSearches,key)
   const check=async (expected,key='kinora.library.v2')=>{
    await page.waitForFunction(expected=>JSON.stringify([...document.querySelectorAll('#recent-h ~ .recent button[data-result], section[aria-labelledby="recent-h"] .recent button[data-result]')].map(el=>el.textContent.trim()))===JSON.stringify(expected),expected)
    assert.deepEqual(await read(key),expected)
   }
   await page.goto(origin+'/search',{waitUntil:'domcontentloaded'})
   await check(original)
   await activate(button('Clear all'))
   await check([])
   await activate(undo)
   await check(original)
   await activate(button('Clear all'))
   const input=page.getByRole('searchbox',{name:'Search the catalogue and guide',exact:true})
   for(const q of ['Action','Comedy']){
    await input.fill(q)
    await activate(page.getByRole('group',{name:'Quick suggestions'}).getByRole('button',{name:q+' Genre',exact:true}))
    await page.waitForFunction(q=>JSON.parse(localStorage.getItem('kinora.library.v2')).recentSearches[0]===q,q)
    await page.goBack({waitUntil:'domcontentloaded'})
   }
   if(await button('Clear search').isVisible())await activate(button('Clear search'))
   const newer=['Comedy','Action']
   await check(newer)
   await activate(undo)
   const merged=[...newer,...original.filter(q=>q.toLowerCase()!=='action')].slice(0,8)
   await check(merged)
   await page.reload({waitUntil:'domcontentloaded'})
   await check(merged)
   await activate(button('Clear all'))
   await activate(button('Profile: Fixture Owner'))
   await activate(page.getByRole('menuitem',{name:'Fixture Guest',exact:true}))
   await check(guest,'kinora.library.v2.guest')
   await activate(undo)
   await page.getByText('This change can no longer be undone',{exact:true}).waitFor()
   assert.deepEqual(await read('kinora.library.v2'),[])
   assert.deepEqual(await read('kinora.library.v2.guest'),guest)
   assert.deepEqual(errors,[])
   console.log(JSON.stringify({width,touch,checks:['exact restore','newer-first case-aware merge','reload','stale profile isolation']}))
  } finally { await browser.close() }
 }
} finally { await new Promise(done=>server.httpServer.close(done)) }
