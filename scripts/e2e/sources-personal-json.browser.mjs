#!/usr/bin/env node
// Independent A08 navigation and failure-honesty acceptance of the built app.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const root = path.resolve(process.env.REPO || '')
const origin = new URL(process.env.KINORA_ORIGIN ?? 'http://invalid.invalid')
const dir = process.env.KINORA_E2E_EVIDENCE_DIR
const expected = process.env.KINORA_E2E_EXPECTED_SHA
const pw = process.env.PW_REQUIRE
assert.ok(origin.hostname === '127.0.0.1' && origin.protocol === 'http:' && origin.pathname === '/' && dir && expected && pw)
const git = (args) => execFileSync('git', args, { cwd: root })
const sha = (body) => createHash('sha256').update(body).digest('hex')
const head = git(['rev-parse','HEAD']).toString().trim()
assert.equal(head, expected)
const delta = sha(git(['diff','--binary','HEAD','--','src','src-tauri/src','index.html','package.json','vite.config.*']))
if (process.env.KINORA_REVIEWED_DIFF_SHA) assert.equal(delta, process.env.KINORA_REVIEWED_DIFF_SHA)
else assert.equal(git(['status','--porcelain','--untracked-files=no']).toString(), '')
const index = await readFile(path.join(root, 'dist/index.html'))
const fetched = new Uint8Array(await (await fetch(origin)).arrayBuffer())
assert.equal(sha(fetched), sha(index), 'exact built frontend was not served')
const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
const red = process.env.KINORA_240_TRANSFER_RED === '1'
const req = createRequire(pw)
const { chromium } = req('playwright-core')
const mod = process.env.KINORA_CHROMIUM ? null : req('@sparticuz/chromium')
const binary = mod?.default ?? mod
await mkdir(dir, { recursive: true })
const report = { revision: head, sourceDelta: delta, builtIndex: sha(index), red, observations: [], failures: [] }


const target='src/screens/SourcesPersonalTab.tsx'
assert.equal(sha(await readFile(path.join(root,target))),red?'43d66640fef048404cc4d4565e66eafbe4c0c57ddcfa7638209029352b30bb92':'2f80acc2aaeeb20d0c6f42370f26b3cc5bd51d8dbd39723577f7b4315325f908')
const personal='kinora.personalMediaLibrary.v1'
const sent='custom-res-240-archive', stale='custom-res-240-retired-archive', guestSentinel='res-arc-loc-digital'
const glossary='Authored private archive finding aid'
const titleBefore='Retired transfer sentinel'
const fixture=(id,name)=>({id,name,description:'Locally authored catalogue record only.',resourceType:'archive',category:'archives',subcategory:'historical-film-archives',provider:'Authored 240 fixture',url:'https://archive-transfer.fixture.invalid/'+id,discoveryUrl:'https://archive-transfer.fixture.invalid/'+id,verificationStatus:'discovered',dateDiscovered:'2025-12-01',lastVerified:'2025-12-01',provides:'Directory only',supportedByKinora:false,tags:['archival']})
const file=(id,name)=>{const r=fixture(id,name);return {app:'Kinora',version:1,items:{[id]:{resourceId:id,addedAt:1,isFavourite:false,enabled:true,notes:'Authored private note',customResource:r}},customResources:{[id]:r}}}
const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await binary.executablePath(),args:binary?.args,headless:true})
try{
 for(const width of [Number(process.env.KINORA_240_TRANSFER_WIDTH)]){
  assert.ok([1440,390].includes(width)); const touch=width===390, ctx=await browser.newContext({viewport:{width,height:touch?844:900},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block',acceptDownloads:true})
  const page=await ctx.newPage();page.setDefaultTimeout(9500)
  const errors=[],blocked=[];page.on('pageerror',e=>errors.push(e.message))
  const hit=l=>touch?l.tap():l.press('Enter')
  const btn=name=>page.getByRole('button',{name,exact:true})
  const snapshot=()=>page.evaluate(key=>[localStorage.getItem(key),localStorage.getItem(key+'.s240-guest')],personal)
  const readFileViaUI=async(name,raw)=>{
   const [chosen]=await Promise.all([page.waitForEvent('filechooser'),hit(btn('Import JSON'))])
   await chosen.setFiles({name,mimeType:'application/json',buffer:raw})
  }
  const switchTo=async(from,to,id)=>{
   await hit(btn('Profile: '+from))
   const menu=page.getByRole('menu',{name:'Profile Switcher',exact:true})
   await hit(menu.getByRole('menuitem',{name:to,exact:true}))
   await btn('Profile: '+to).waitFor()
   await page.waitForFunction(id=>localStorage.getItem('kinora.active_profile.v1')===id,id)
  }
  try{
   await ctx.route('**/*',r=>{
    const u=new URL(r.request().url())
    if(u.origin===origin.origin||u.protocol==='data:'||u.href.startsWith('blob:'+origin.origin+'/'))return r.continue()
    blocked.push(r.request().resourceType());return r.abort()
   })
   await ctx.addInitScript(({version,personal,owner,guestSentinel})=>{
    if(location.protocol!=='http:'||location.hostname!=='127.0.0.1')return
    if(!localStorage.getItem('kinora.version.v1')){
     const put=(k,v)=>localStorage.setItem(k,JSON.stringify(v))
     localStorage.setItem('kinora.version.v1',version)
     localStorage.setItem('kinora.active_profile.v1','default')
     put('kinora.profiles.v1',[{id:'default',name:'Transfer Fixture Owner',avatarColor:'#003399',avatarIcon:'user',isKids:false,createdAt:1},{id:'s240-guest',name:'Transfer Fixture Guest',avatarColor:'#007755',avatarIcon:'user',isKids:false,createdAt:2}])
     for(const id of ['default','s240-guest']){
      const suf=id==='default'?'':'.'+id
      put('kinora.prefs.v2'+suf,{demoMode:false,viewMode:'desktop',layoutMode:'standard',refreshSchedule:'manual',soundFeedback:false,contextualGuidance:false})
      put('kinora.whats_new_seen.v2.'+id,{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
      put('kinora.onboarding.v2'+suf,{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
     }
     put(personal,{version:1,lastUpdated:1,items:owner.items,customResources:owner.customResources})
     put(personal+'.s240-guest',{version:1,lastUpdated:1,items:{[guestSentinel]:{resourceId:guestSentinel,addedAt:1,isFavourite:true,notes:'Guest-private note'}},customResources:{}})
    }
    // Only delay the selected authored file; use the real parser and original file read in both images.
    const read=FileReader.prototype.readAsText, text=File.prototype.text
    window.transfer240={started:false,completed:false,release:null}
    const gate=()=>{window.transfer240.started=true;return new Promise(resolve=>window.transfer240.release=resolve)}
    FileReader.prototype.readAsText=function(chosen,...args){
     if(chosen.name!=='retired-source-roundtrip.json')return read.call(this,chosen,...args)
     this.addEventListener('loadend',()=>{window.transfer240.completed=true},{once:true})
     void gate().then(()=>read.call(this,chosen,...args))
    }
    File.prototype.text=async function(){
     if(this.name!=='retired-source-roundtrip.json')return text.call(this)
     await gate()
     const bytes=await text.call(this)
     window.transfer240.completed=true
     return bytes
    }
   },{version,personal,owner:file(sent,glossary),guestSentinel})
   await page.goto(new URL('/sources?tab=my-sources',origin).href)
   await btn('Open details for '+glossary).waitFor()
   const initial=await snapshot()
   const [download]=await Promise.all([page.waitForEvent('download'),hit(btn('Export JSON'))])
   assert.match(download.suggestedFilename(),/^kinora-personal-library-\d{4}-\d{2}-\d{2}\.json$/)
   const stream=await download.createReadStream(), chunks=[]
   for await(const chunk of stream)chunks.push(chunk)
   const bytes=Buffer.concat(chunks), payload=JSON.parse(bytes.toString('utf8'))
   assert.deepEqual(payload.items,file(sent,glossary).items)
   assert.deepEqual(payload.customResources,file(sent,glossary).customResources)
   assert.ok(!bytes.toString('utf8').includes(guestSentinel))
   await readFileViaUI('retired-source-roundtrip.json',Buffer.from(JSON.stringify(file(stale,titleBefore))))
   await page.waitForFunction(()=>window.transfer240.started)
   await switchTo('Transfer Fixture Owner','Transfer Fixture Guest','s240-guest')
   await page.evaluate(()=>window.transfer240.release())
   await page.waitForFunction(()=>window.transfer240.completed)
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
   const stopped=await snapshot()
   assert.equal(stopped[1],initial[1])
   if(red)assert.equal(JSON.parse(stopped[0]).items[stale].resourceId,stale)
   else assert.equal(stopped[0],initial[0])
   assert.equal(await btn('Open details for '+titleBefore).count(),0)
   if(!red)await page.getByText('Source JSON transfers this profile’s personal resources. Exports can include private addresses and notes.',{exact:true}).waitFor()
   await readFileViaUI('selected-source-roundtrip.json',bytes)
   await page.getByText('Successfully imported 1 personal resources.',{exact:true}).waitFor()
   await btn('Open details for '+glossary).waitFor()
   const imported=await snapshot()
   assert.equal(imported[0],stopped[0])
   assert.deepEqual(JSON.parse(imported[1]).items,{...JSON.parse(initial[1]).items,...payload.items})
   assert.deepEqual(JSON.parse(imported[1]).customResources,payload.customResources)
   await page.reload();await btn('Open details for '+glossary).waitFor()
   assert.deepEqual(await snapshot(),imported)
   await page.screenshot({path:path.join(dir,width+'-240-source-transfer.png'),animations:'disabled'})
   assert.deepEqual(blocked.filter(t=>t!=='image'),[])
   assert.deepEqual(errors,[])
   report.observations.push({width,explicitRoundTrip:true,retiredOwnerWasWritten:red,activeGuestUnaffectedByRetiredRead:true,successfulGuestImportPersisted:true})
  }catch(e){report.failures.push({width,error:e.stack,errors,blocked})}
  finally{await ctx.close()}
 }
}finally{
 await browser.close()
 await writeFile(path.join(dir,'receipt-240-personal-source-transfer-'+(red?'red':'green')+'.json'),JSON.stringify(report,null,2)+'\n')
}
assert.deepEqual(report.failures,[])
assert.equal(report.observations.length,1)
console.log(JSON.stringify(report))
