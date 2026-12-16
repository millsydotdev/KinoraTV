#!/usr/bin/env node
// Original #236: saved discovery title cannot inherit another item playback and rights.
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
const red = process.env.KINORA_236_ACCESS_RED === '1'
const req = createRequire(pw)
const { chromium } = req('playwright-core')
const mod = process.env.KINORA_CHROMIUM ? null : req('@sparticuz/chromium')
const binary = mod?.default ?? mod
await mkdir(dir, { recursive: true })
const report = { revision: head, sourceDelta: delta, builtIndex: sha(index), red, observations: [], failures: [] }


const guards={
 'src/screens/MovieDetail.tsx':red?'7d55ca863d5cef1c8dd52759a2a92b24324a461b54160b07ebabc3b71262b8ea':'f3a68ac2ca0acb9fab23d3f0b90650a0627106a0fcfdc07ccaefdbdcf5fd4809',
 'src/screens/Movies.tsx':'92018be89cb5dbdd8119800d507a22397e293ac0b5348680cb432a86a7ee1878',
 'src/components/TrailerPlayerModal.tsx':red?'7efff7f265b46c476985de4e6eb69d76db4d8f618215a2c060308e1466294aa9':'f15a615163fa70a7a79d2387f538fa8f0573f70a4c080c079a4454d29988571c',
 'src/data/openCatalogue.ts':'6d8f27499b5e26492c423a6c3da21d0c1cac7f645d508cf9f4621dbb4570457c',
}
for(const [file,digest] of Object.entries(guards))assert.equal(sha(await readFile(path.join(root,file))),digest,file)
report.actionSources=guards
const storage='kinora.personalMediaLibrary.v1'
const clipPath='/__s236-owned-preview/refused-authored-preview.mp4'
const references=[
 {id:'custom-res-s236-archive-no-preview',title:'Big Buck Bunny',canonical:'big-buck-bunny',text:'Authored archive finding aid with a matching label, no playback or access declaration.'},
 {id:'custom-res-s236-archive-explicit-preview',title:'Elephants Dream',canonical:'elephants-dream',text:'Authored archive finding aid with its own approved test preview URL.',licence:'Access only at the archive, subject to edition terms.',trailer:true},
]
const widthOnly=Number(process.env.KINORA_236_WIDTH??0)
assert([0,1440,390].includes(widthOnly))
const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await binary.executablePath(),args:binary?.args,headless:true})
try{
 for(const [width,height] of [[1440,900],[390,844]].filter(([width])=>!widthOnly||widthOnly===width)){
  const touch=width===390
  const ctx=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  const page=await ctx.newPage()
  page.setDefaultTimeout(10000)
  const errors=[],foreign=[],preview=[],popups=[],checks=[]
  const hit=el=>touch?el.tap():el.press('Enter')
  const capture=label=>page.screenshot({path:path.join(dir,width+'-236-'+label+'.png'),animations:'disabled',timeout:6000})
  page.on('pageerror',error=>errors.push(error.message))
  page.on('popup',p=>popups.push(p.url()))
  try{
   await ctx.route('**/*',r=>{
    const u=new URL(r.request().url())
    if(u.protocol==='data:'||u.href.startsWith('blob:'+origin.origin+'/'))return r.continue()
    if(u.origin!==origin.origin){foreign.push({type:r.request().resourceType(),host:u.hostname});return r.abort()}
    if(u.pathname===clipPath){
     preview.push({path:u.pathname,method:r.request().method(),type:r.request().resourceType()})
     return r.fulfill({status:503,headers:{'cache-control':'no-store'},contentType:'text/plain',body:'Authored access refusal; never media'})
    }
    return r.continue()
   })
   await ctx.addInitScript(({version,storage,references,clipPath})=>{
    if(location.hostname!=='127.0.0.1'||localStorage.getItem('kinora.version.v1'))return
    const put=(key,data)=>localStorage.setItem(key,JSON.stringify(data))
    localStorage.setItem('kinora.version.v1',version)
    put('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',layoutMode:'standard',keepHistory:false,refreshSchedule:'manual',contextualGuidance:false,soundFeedback:false})
    put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
    put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
    const records=references.map(v=>({
     id:v.id,name:v.title,description:v.text,resourceType:'archive',category:'movies',subcategory:'film-archives',provider:'Private authored film archive',
     url:'https://archive-s236.fixture.invalid/'+v.id,discoveryUrl:'https://archive-s236.fixture.invalid/'+v.id,
     dateDiscovered:'2025-12-01',lastVerified:'2025-12-01',verificationStatus:'discovered',provides:'Non-playable archive finding aid',supportedByKinora:false,tags:['archive','personal'],
     ...(v.licence?{licence:v.licence}:{}),...(v.trailer?{trailerUrl:location.origin+clipPath}:{}),
    }))
    put(storage,{version:1,lastUpdated:1,items:Object.fromEntries(records.map(r=>[r.id,{resourceId:r.id,addedAt:1,enabled:true,isFavourite:false}])),customResources:Object.fromEntries(records.map(r=>[r.id,r]))})
   },{version,storage,references,clipPath})
   await page.goto(new URL('/movies',origin).href)
   const list=page.getByRole('region',{name:'My List',exact:true})
   await list.waitFor()
   const bytes=()=>page.evaluate(key=>localStorage.getItem(key),storage)
   const baseline=await bytes()
   for(const v of references){
    const href='/movies/'+encodeURIComponent(v.id)
    const entry=list.locator('a[href='+JSON.stringify(href)+']')
    await Promise.all([page.waitForURL(url=>url.pathname===href,{waitUntil:'domcontentloaded'}),touch?entry.tap():entry.click()])
    const article=page.locator('article.detail')
    await article.getByRole('heading',{name:v.title,exact:true}).waitFor()
    await article.getByText(v.text,{exact:true}).waitFor()
    assert.equal((await article.locator('.res-provenance-pill').textContent()).trim(),'Personal Source')
    assert.equal((await article.locator('.res-cap-pill').textContent()).trim(),'Public Archive Portal')
    await article.getByRole('button',{name:'Explore Archive Portal',exact:true}).waitFor()
    const access=article.getByText('This page describes the source record. Check access and rights for the exact item at its source.',{exact:true})
    assert.equal(await access.count(),red?0:1)
    const terms=v.licence??(red?'Public Service / Cultural Preservation':'Access terms not specified')
    await article.getByText(terms,{exact:true}).waitFor()
    assert.equal(await article.locator('a[href^="/watch/"]').count(),0)
    const teaser=article.getByRole('button',{name:red?'Preview Trailer':'View Source Preview',exact:true})
    assert.equal(await teaser.count(),red||v.trailer?1:0)
    if(v.trailer){
     const count=preview.length
     await hit(teaser)
     const dialog=page.getByRole('dialog',{name:(red?'Official Trailer: ':'Source preview: ')+v.title,exact:true})
     await dialog.waitFor()
     assert.equal(await dialog.getByText('Source preview',{exact:true}).count(),red?0:1)
     await dialog.getByRole('heading',{name:red?'Trailer Preview Unavailable':'Source Preview Unavailable',exact:true}).waitFor()
     assert.ok(preview.length>count,'The explicit local authored preview actually requested its own address')
     const full=dialog.getByRole('link',{name:'Watch Full Feature',exact:true})
     if(red)assert.equal(decodeURIComponent(await full.getAttribute('href')),'/watch/movie:'+v.canonical)
     else assert.equal(await full.count(),0)
     await capture('preview-refused')
     if(touch)await hit(dialog.getByRole('button',{name:red?'Close trailer':'Close preview',exact:true}))
     else await page.keyboard.press('Escape')
     await dialog.waitFor({state:'hidden'})
    }else{
     assert.equal(preview.length,0,'Do not activate the borrowed trailer in the baseline')
     await capture('source-no-access-terms')
    }
    assert.equal(await bytes(),baseline)
    checks.push({source:v.id,role:'archive listing',explicitPreview:v.trailer===true,borrowedTrailer:!v.trailer&&red,borrowedFullFilm:v.trailer===true&&red,terms})
    await page.goBack({waitUntil:'domcontentloaded'})
    await page.waitForURL(u=>u.pathname==='/movies',{waitUntil:'domcontentloaded'})
    await list.waitFor()
   }
   await page.goto(new URL('/movies/'+references[0].canonical,origin).href)
   const canonical=page.locator('article.detail')
   await canonical.getByRole('heading',{name:references[0].title,exact:true}).waitFor()
   await canonical.getByRole('button',{name:'Trailer',exact:true}).waitFor()
   assert.equal(await canonical.getByText('Private authored film archive',{exact:true}).count(),0)
   assert.equal(await canonical.getByRole('button',{name:'Explore Archive Portal',exact:true}).count(),0)
   assert.equal(await bytes(),baseline)
   assert.ok(preview.length>=1&&preview.every(r=>r.path===clipPath&&r.method==='GET'&&r.type==='media'))
   assert.deepEqual(foreign.filter(x=>x.type!=='image'),[])
   assert.deepEqual(popups,[])
   assert.deepEqual(errors,[])
   report.observations.push({width,checks,explicitTestPreviewRequests:preview.length,canonicalTrailerStillAvailable:true,foreignProviderRequests:0})
  }catch(error){
   await capture('failure').catch(()=>{})
   report.failures.push({width,error:error.stack,checks,preview,foreign,errors})
  }finally{await ctx.close()}
 }
}finally{
 await browser.close()
 await writeFile(path.join(dir,'receipt-236-archive-rights-'+(red?'red':'green')+'.json'),JSON.stringify(report,null,2)+'\n')
}
console.log(JSON.stringify(report))
assert.deepEqual(report.failures,[])
assert.equal(report.observations.length,widthOnly?1:2)
