#!/usr/bin/env node
// Original #236: distinguish adapter definition, configured instances and exact consuming items.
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
assert.equal(git(['status','--porcelain','--untracked-files=all']).toString(), '', 'instance identity capture requires the exact clean reviewed candidate')
const index = await readFile(path.join(root, 'dist/index.html'))
const fetched = new Uint8Array(await (await fetch(origin)).arrayBuffer())
assert.equal(sha(fetched), sha(index), 'exact built frontend was not served')
const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
const red = false
const req = createRequire(pw)
const { chromium } = req('playwright-core')
const mod = process.env.KINORA_CHROMIUM ? null : req('@sparticuz/chromium')
const binary = mod?.default ?? mod
await mkdir(dir, { recursive: true })
const report = { revision: head, sourceDelta: delta, builtIndex: sha(index), red, observations: [], failures: [] }


const guards={
 'src/lib/mediaServer/manager.ts':'870c808b3625c4933fac0aec454c9ec7afd638954001b5aae967fa9d0b8e46a2',
 'src/lib/mediaServer/jellyfin.ts':'296d4ceb261cf3312f5b3a317c374795477e6512653d4cd59d7a4a000ad6b8b2',
 'src/components/MediaServerModal.tsx':'9383e588cf429522b3ad37812fa3c9a4e40ef401bb7a5f8339f9d16f5d196278',
 'src/screens/Movies.tsx':'d8ea69600b44fbb8137d4a605102279789349b5a5702f38edd164118e6fc52c9',
 'src/screens/MovieDetail.tsx':'ac36c71aba26d31118dcf58aca4910dc8503541720980e58a761e83f02ef7cec',
}
for(const [file,hash] of Object.entries(guards))assert.equal(sha(await readFile(path.join(root,file))),hash,file)
report.actionSources=guards
const groups=[
 {id:'s236-alfa',name:'Author fixture chamber A',user:'p236-a',token:'KINORA_AUTHORED_NONSECRET_A_236',filmLibrary:'f236-shared',overview:'Fixture synopsis A: East pier lantern.',year:2021,artWidth:160,artHeight:240,color:'#146868',canDownload:true},
 {id:'s236-beta',name:'Author fixture chamber B',user:'p236-b',token:'KINORA_AUTHORED_NONSECRET_B_236',filmLibrary:'f236-shared',overview:'Fixture synopsis B: Inland survey lamps.',year:2023,artWidth:180,artHeight:270,color:'#933300',canDownload:false},
]
const prefix='/__s236-owned/'
const clip='s236-same-provider-id'
const title='Matched Catalogue Title'
const widthOnly=Number(process.env.KINORA_236_WIDTH??0)
assert([0,1440,390].includes(widthOnly))
const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await binary.executablePath(),args:binary?.args.filter(arg=>arg!=='--single-process'),headless:true})
try{
 for(const [width,height] of [[1440,900],[390,844]].filter(([w])=>!widthOnly||widthOnly===w)){
  const touch=width===390
  const ctx=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  const page=await ctx.newPage()
  page.setDefaultTimeout(11000)
  page.setDefaultNavigationTimeout(11000)
  const requests=[],details=[],unexpected=[],faults=[],foreign=[]
  page.on('pageerror',e=>faults.push(e.message))
  const hit=el=>touch?el.tap():el.press('Enter')
  const button=(name,scope=page)=>scope.getByRole('button',{name,exact:true})
  const key='kinora.media_servers.v1',cached='kinora.media_server_items.v1'
  const read=()=>page.evaluate(({key,cached})=>({
   configs:JSON.parse(localStorage.getItem(key)??'[]'),
   cache:JSON.parse(localStorage.getItem(cached)??'{}'),
  }),{key,cached})
  try{
   await ctx.route('**/*',async r=>{
    const u=new URL(r.request().url())
    if(u.protocol==='data:'||u.href.startsWith('blob:'+origin.origin+'/'))return r.continue()
    if(u.origin!==origin.origin){
     foreign.push({type:r.request().resourceType(),host:u.hostname})
     return r.abort()
    }
    if(!u.pathname.startsWith(prefix))return r.continue()
    const g=groups.find(g=>u.pathname.startsWith(prefix+g.id+'/'))
    const local=g?u.pathname.slice(prefix.length+g.id.length):''
    if(g&&r.request().method()==='GET'&&local==='/Users/'+g.user+'/Items'){
     const tokenCorrect=(await r.request().allHeaders())['x-mediabrowser-token']===g.token
     const libraryCorrect=u.searchParams.get('ParentId')===g.filmLibrary&&u.searchParams.get('IncludeItemTypes')==='Movie,Series'
     requests.push({id:g.id,tokenCorrect,libraryCorrect})
     if(!tokenCorrect||!libraryCorrect)return r.fulfill({status:403,json:{}})
     return r.fulfill({json:{Items:[{Id:clip,Type:'Movie',Name:title,Overview:g.overview,ProductionYear:g.year,RunTimeTicks:6000000000,CanDownload:g.canDownload,UserData:{}}]},headers:{'cache-control':'no-store'}})
    }
    if(g&&r.request().method()==='GET'&&r.request().resourceType()==='image'){
     if(local==='/Items/'+clip+'/Images/Backdrop/0')return r.fulfill({status:404})
     if(local==='/Items/'+clip+'/Images/Primary')return r.fulfill({
      status:200,contentType:'image/svg+xml',
      body:'<svg xmlns="http://www.w3.org/2000/svg" width="'+g.artWidth+'" height="'+g.artHeight+'"><rect width="100%" height="100%" fill="'+g.color+'"/></svg>',
     })
    }
    // No other app-to-fixture requests, media, session creation or configured music library.
    // Never serialize query, headers, tokens or body into reports.
    unexpected.push({type:r.request().resourceType(),fixture:g?.id??'unrecognized',pathname:local})
    return r.abort()
   })
   await ctx.addInitScript(({groups,prefix,key,version})=>{
    if(location.protocol!=='http:'||location.hostname!=='127.0.0.1')return
    if(localStorage.getItem('kinora.version.v1'))return
    const put=(k,v)=>localStorage.setItem(k,JSON.stringify(v))
    localStorage.setItem('kinora.version.v1',version)
    put('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',layoutMode:'standard',sidebarCollapsed:false,soundFeedback:false,refreshSchedule:'manual',keepHistory:false})
    put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
    put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
    put('kinora.sidebar.sections.v2',{live:true,'movies-series':true,discover:false})
    put('kinora.feature_flags.v1',{mediaServers:true})
    put(key,groups.map(g=>({
     id:g.id,serverType:'jellyfin',name:g.name,userId:g.user,url:location.origin+prefix+g.id,authToken:g.token,
     libraries:[{id:g.filmLibrary,name:'Fixture feature films',kind:'movies',enabled:true},{id:'music-'+g.id,name:'Fixture audio library',kind:'music',enabled:true}],
    })))
   },{groups,prefix,key,version})
   await page.goto(new URL('/sources',origin).href,{waitUntil:'domcontentloaded'})
   await hit(button('Media Servers (2)'))
   const dial=page.getByRole('dialog',{name:'Personal Media Servers (Jellyfin / Emby / Plex)',exact:true})
   await dial.waitFor()
   const form=dial.locator('form.ms-form')
   await button('Jellyfin',form).waitFor()
   await button('Emby',form).waitFor()
   await button('Plex',form).waitFor()
   assert.equal(await dial.locator('.ms-list .ms-card').count(),2)
   for(const [index,g] of groups.entries()){
    const card=dial.locator('.ms-list .ms-card').filter({has:page.getByText(g.name,{exact:true})})
    await card.getByText('Configuration saved; video libraries have not been synced yet.',{exact:true}).waitFor()
    const before=await read()
    await hit(button('Sync',card))
    await card.getByText(/Last successful video sync: .+1 cached video item.+1 library of unsupported types/).waitFor()
    const after=await read()
    const sibling=groups.find(s=>s.id!==g.id)
    const publicConfig=({authToken, ...record})=>{ assert.ok(authToken===undefined||authToken===''); return record }
    assert.deepEqual(publicConfig(after.configs.find(s=>s.id===sibling.id)),publicConfig(before.configs.find(s=>s.id===sibling.id)))
    assert.deepEqual(after.cache[sibling.id],before.cache[sibling.id])
    if(index===0){
     const inactive=dial.locator('.ms-list .ms-card').filter({has:page.getByText(sibling.name,{exact:true})})
     await inactive.getByText('Configuration saved; video libraries have not been synced yet.',{exact:true}).waitFor()
    }
    const item=after.cache[g.id]?.[0]
    assert.equal(after.cache[g.id]?.length,1)
    assert.equal(item.id,clip);assert.equal(item.serverId,g.id);assert.equal(item.libraryId,g.filmLibrary)
    assert.equal(item.title,title);assert.equal(item.overview,g.overview);assert.equal(item.year,g.year)
    assert.equal(item.downloadPermission,g.canDownload?'allowed':'denied')
    assert.equal(new URL(item.streamUrl).searchParams.has('api_key'),false)
    assert.ok(groups.every(s=>!JSON.stringify(after).includes(s.token)),'Only fixture-local runtime transport uses its token, never persisted config/catalogue')
   }
   const dialText=await dial.innerText()
   assert.ok(groups.every(g=>!dialText.includes(g.token)))
   await page.screenshot({path:path.join(dir,width+'-236-manager-instances.png'),animations:'disabled'})
   if(touch)await hit(button('Close',dial).last())
   else await page.keyboard.press('Escape')
   await dial.waitFor({state:'hidden'})
   const nav=touch?page.getByRole('dialog',{name:'Navigation menu',exact:true}):page.locator('aside.sidebar')
   if(touch)await hit(button('Open menu'))
   const group=button('Movies & Series',nav)
   if(await group.getAttribute('aria-expanded')!=='true')await hit(group)
   await hit(nav.getByRole('link',{name:'Movies',exact:true}))
   await page.waitForURL(u=>u.pathname==='/movies')
   if(touch)await nav.waitFor({state:'hidden'})
   const rail=page.getByRole('region',{name:'Personal Media Servers (2)',exact:true})
   const matched=rail.locator('a[href^="/movies/"]')
   await rail.waitFor()
   const pathFor=g=>'/movies/'+encodeURIComponent('ms:'+g.id+':'+clip)
   const allPaths=await matched.evaluateAll(els=>els.map(el=>el.getAttribute('href')).sort())
   assert.deepEqual(allPaths,groups.map(pathFor).sort(),'Same title and raw provider ID are not deduplicated across configured instances')
   for(const g of groups){
    const src=rail.locator('a[href='+JSON.stringify(pathFor(g))+']')
    if(touch){
      const cardArt=src.locator('img').first()
      await cardArt.scrollIntoViewIfNeeded()
      await cardArt.waitFor({state:'visible'})
      const image=await cardArt.elementHandle()
      assert.ok(image)
      await page.waitForFunction(({image,w,h,expectedPath})=>image.isConnected&&image.complete&&
        image.naturalWidth===w&&image.naturalHeight===h&&new URL(image.currentSrc).pathname===expectedPath,
        {image,w:g.artWidth,h:g.artHeight,expectedPath:prefix+g.id+'/Items/'+clip+'/Images/Primary'})
    }
    await Promise.all([page.waitForURL(u=>u.pathname===pathFor(g),{waitUntil:'domcontentloaded'}),touch?src.tap():src.click()])
    const detail=page.locator('article.detail')
    await detail.getByRole('heading',{name:title,exact:true}).waitFor()
    await detail.getByText(g.overview,{exact:true}).waitFor()
    await detail.getByText(g.name+' (jellyfin)',{exact:true}).waitFor()
    await detail.getByText(g.canDownload
      ? 'The last provider catalogue reported download availability, but secure media-server downloads are not supported in Kinora yet.'
      : 'The provider does not permit downloading this item.',{exact:true}).waitFor()
    assert.equal(await detail.getByRole('button',{name:'Download',exact:true}).count(),0)
    const poster=detail.getByAltText(title+' poster',{exact:true})
    await poster.waitFor({state:touch?'attached':'visible'})
    assert.equal(await poster.isVisible(),!touch)
    await page.waitForFunction(({name,w,h,expectedPath})=>[...document.images].some(image=>
      image.alt===name&&image.complete&&image.naturalWidth===w&&image.naturalHeight===h&&new URL(image.currentSrc).pathname===expectedPath),
      {name:title+' poster',w:g.artWidth,h:g.artHeight,expectedPath:prefix+g.id+'/Items/'+clip+'/Images/Primary'})
    assert.equal(new URL(await poster.getAttribute('src'),origin).pathname,prefix+g.id+'/Items/'+clip+'/Images/Primary')
    const link=detail.getByRole('link',{name:'Play',exact:true})
    const href=await link.getAttribute('href')
    assert.equal(decodeURIComponent(href),'/watch/movie:ms:'+g.id+':'+clip)
    const rendered=await detail.innerText()
    assert.ok(!rendered.includes(groups.find(s=>s.id!==g.id).overview))
    assert.ok(groups.every(s=>!rendered.includes(s.token)))
    await page.screenshot({path:path.join(dir,width+'-236-detail-'+g.id+'.png'),animations:'disabled'})
    details.push({id:g.id,decodedPoster:[g.artWidth,g.artHeight],visiblePosterSurface:touch?'movies rail':'detail',unavailableBackdropNotAReplacement:true,exactPlayRef:true})
    await page.goBack({waitUntil:'domcontentloaded',timeout:8500})
    await page.waitForURL(u=>u.pathname==='/movies',{waitUntil:'domcontentloaded'})
    await rail.waitFor()
   }
   const seeAll=button('See All',rail)
   await Promise.all([page.waitForURL(u=>u.pathname==='/sources',{waitUntil:'domcontentloaded'}),touch?seeAll.tap():seeAll.click()])
   assert.deepEqual(requests,groups.map(g=>({id:g.id,tokenCorrect:true,libraryCorrect:true})))
   assert.deepEqual(unexpected,[])
   assert.deepEqual(foreign,[],'the offline fixture must issue no external requests')
   assert.deepEqual(faults,[])
   report.observations.push({width,requests,details,verifiedNative:false,allowedExternalRequests:0,unsupportedKindsExcluded:true})
  }catch(e){
   await page.screenshot({path:path.join(dir,width+'-236-failed.png'),animations:'disabled'}).catch(()=>{})
   report.failures.push({width,error:groups.reduce((stack,g)=>stack.replaceAll(g.token,'[fixture redacted]'),e.stack),requests,details,unexpected,foreign,faults})
  }finally{await Promise.race([ctx.close(),new Promise(resolve=>setTimeout(resolve,2500).unref())])}
 }
}finally{
 await writeFile(path.join(dir,'receipt-236-typed-instance-selected-item.json'),JSON.stringify(report,null,2)+'\n')
 await Promise.race([browser.close(),new Promise(resolve=>setTimeout(resolve,2500).unref())])
}
console.log(JSON.stringify(report))
assert.deepEqual(report.failures,[])
assert.equal(report.observations.length,widthOnly?1:2)
