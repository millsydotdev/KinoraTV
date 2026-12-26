import assert from 'node:assert/strict'
export async function check126GuideFirst(p,{origin,touch,guideUrl,playlistUrl,readNative}) {
  assert.equal(new URL(origin).origin,origin)
  assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
  for(const href of [guideUrl,playlistUrl]) assert.equal(new URL(href).origin,origin)
  const hit=l=>touch?l.tap():l.press('Enter')
  const guide=p.getByRole('heading',{name:'Electronic Programme Guide (EPG)',exact:true})
  const channels=p.getByRole('heading',{name:'Add your channel source',exact:true})
  const checklist=p.locator('.setup-checklist--header')
  const openGuide=()=>hit(checklist.getByRole('button',{name:/^TV guide:/i}))
  const openChannels=()=>hit(checklist.getByRole('button',{name:/^Live TV sources:/i}))
  const missing=p.getByText('Save a channel source before matching this guide to channels.',{exact:true})
  const eligible=p.getByText('Channel source and guide saved. Check channel matches in TV Guide.',{exact:true})
  await p.goto(origin+'/setup')
  await guide.waitFor()
  assert.deepEqual(await readNative(),{sources:[],guides:[],mappings:[]})
  await p.getByRole('textbox',{name:'Add Custom XMLTV Guide URL',exact:true}).fill(guideUrl)
  await hit(p.getByRole('button',{name:'Add XMLTV Guide',exact:true}))
  await guide.waitFor({state:'hidden'})
  await openGuide()
  await p.getByText('Saved TV guides (1)',{exact:true}).waitFor()
  if(process.env.KINORA_126_BASELINE==='1') assert.equal(await missing.count(),0)
  else {
    await missing.waitFor()
    await guide.locator('..').screenshot({path:path.join(evidence,'guide-needs-playlist-'+(touch?390:1440)+'.png')})
  }
  await p.waitForFunction(()=>JSON.parse(sessionStorage.getItem('setup126.fixture.state')??'null')?.guides?.length===1)
  let saved=await readNative()
  assert.equal(saved.guides.length,1)
  assert.equal(saved.guides[0].url,guideUrl)
  assert.equal(saved.sources.length,0)
  assert.deepEqual(saved.mappings,[])
  const guideId=saved.guides[0].id
  await openChannels()
  await channels.waitFor()
  await p.getByRole('textbox',{name:'M3U / M3U8 Playlist URL',exact:true}).fill(playlistUrl)
  await p.getByRole('textbox',{name:'Name (optional)',exact:true}).fill('Owned Guide-first channels')
  await hit(p.getByRole('button',{name:'Add Playlist',exact:true}))
  await p.getByText('Added Sources (1)',{exact:true}).waitFor()
  await openGuide()
  await guide.waitFor()
  if(process.env.KINORA_126_BASELINE==='1') assert.equal(await eligible.count(),0)
  else {
    await eligible.waitFor()
    await guide.locator('..').screenshot({path:path.join(evidence,'guide-ready-to-check-'+(touch?390:1440)+'.png')})
  }
  assert.equal(await missing.count(),0)
  saved=await readNative()
  assert.equal(saved.guides.length,1)
  assert.equal(saved.guides[0].id,guideId)
  assert.equal(saved.sources.length,1)
  assert.equal(saved.sources[0].url,playlistUrl)
  assert.deepEqual(saved.guides[0].playlists,[saved.sources[0].id], 'one source linked for guide checks, not a channel match')
  assert.deepEqual(saved.mappings,[])
  const trace=()=>p.evaluate(()=>JSON.parse(sessionStorage.getItem('setup126.fixture.commands')??'[]'))
  const beforeReload=await trace()
  assert.equal(beforeReload.filter(c=>c==='fetch_guide').length,1)
  assert.equal(beforeReload.filter(c=>c==='fetch_playlist').length,1)
  await p.reload()
  await guide.waitFor()
  await p.getByText('Saved TV guides (1)',{exact:true}).waitFor()
  if(process.env.KINORA_126_BASELINE==='1') assert.equal(await eligible.count(),0)
  else await eligible.waitFor()
  const reloaded=await readNative()
  const stable=record=>({...record,sources:record.sources.map(({lastSuccess,...source})=>source)})
  assert.deepEqual(stable(reloaded),stable(saved))
  assert.ok(reloaded.sources[0].lastSuccess>=saved.sources[0].lastSuccess, 'normal URL refresh can advance its success timestamp after reload')
  return {savedGuideFirst:true,independentPlaylist:true,eligibleToCheckMatches:true,explicitMatches:0}
}

import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import path from 'node:path'
const root=process.env.REPO
const origin=process.env.KINORA_ORIGIN
const evidence=process.env.KINORA_E2E_EVIDENCE_DIR
assert(root&&origin&&evidence&&process.env.PW_REQUIRE&&process.env.KINORA_E2E_EXPECTED_SHA)
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const require=createRequire(process.env.PW_REQUIRE)
const {chromium}=require('playwright-core')
const git=(...a)=>execFileSync('git',a,{cwd:root})
const sha=b=>createHash('sha256').update(b).digest('hex')
assert.equal(git('rev-parse','HEAD').toString().trim(),process.env.KINORA_E2E_EXPECTED_SHA)
const diff=sha(git('diff','--binary','HEAD','--','src'))
assert.equal(diff,process.env.KINORA_126_SOURCE_DIFF??sha(Buffer.alloc(0)))
const index=await readFile(path.join(root,'dist/index.html'))
assert.equal(sha(Buffer.from(await (await fetch(origin)).arrayBuffer())),sha(index))
await mkdir(evidence,{recursive:true})
const guideUrl=origin+'/fixture126/guide.xml',playlistUrl=origin+'/fixture126/channels.m3u',streamUrl=origin+'/fixture126/never-open.webm'
const pack=process.env.KINORA_CHROMIUM?null:require('@sparticuz/chromium')
const bin=pack?.default??pack
const widths=process.env.KINORA_126_WIDTH?[Number(process.env.KINORA_126_WIDTH)]:[1440,390]
assert.ok(widths.every(width=>width===1440||width===390))
for(const width of widths){
 const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath(),args:bin?.args,headless:true})
 try{
  const touch=width===390
  const context=await browser.newContext({viewport:{width,height:touch?844:900},hasTouch:touch,serviceWorkers:'block'})
  await context.route('**/*',route=>{
   const u=route.request().url()
   return u.startsWith(origin+'/')&&!u.includes('/fixture126/')?route.continue():route.abort()
  })
  await context.addInitScript(({guideUrl,playlistUrl,streamUrl})=>{
   const state='setup126.fixture.state'
   const empty={sources:[],guides:[],mappings:[],xtreamSources:[]}
   const read=()=>JSON.parse(sessionStorage.getItem(state)??JSON.stringify(empty))
   const traceKey='setup126.fixture.commands'
   if(!localStorage.getItem('kinora.onboarding.v2'))localStorage.setItem('kinora.onboarding.v2',JSON.stringify({
    version:2,status:'in_progress',path:'advanced',step:'guide',interests:['tv'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,legacyConfigured:false,
   }))
   window.isTauri=true
   window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
   const now=Date.now()
   const cacheKey='setup126.fixture.guidecache'
   const summary={publication:'b'.repeat(32),channels:1,programmes:1,first:now-3600000,last:now+3600000,fetchedAt:now,skipped:0,duplicates:0,warnings:[]}
   window.__TAURI_INTERNALS__={
    metadata:{currentWindow:{label:'main'},currentWebview:{label:'main',windowLabel:'main'}},
    transformCallback:()=>0,convertFileSrc:v=>v,
    async invoke(command,args){
     sessionStorage.setItem(traceKey,JSON.stringify([...JSON.parse(sessionStorage.getItem(traceKey)??'[]'),command]))
     switch(command){
      case 'load_sources':case 'read_saved_sources_receipt':return {...read(),notice:null}
      case 'save_sources':{
       const previous=read(),added=args.saved.guides.filter(row=>!previous.guides.some(old=>old.id===row.id))
       if(added.length){const cache=JSON.parse(sessionStorage.getItem(cacheKey)||'null')
        if(added.length!==1||!args.checked||args.guidePreview?.id!==added[0].id||args.guidePreview?.publication!==cache?.summary?.publication||cache?.id!==added[0].id)throw Error('Missing exact fixture guide publication proof')}
       sessionStorage.setItem(state,JSON.stringify(args.saved));return}
      case 'fetch_guide':{
       if(args.url!==guideUrl)throw Error('Unexpected guide input')
       const row=read().guides.find(row=>row.id===args.id)
       if(row ? args.savedOwnerAddedAt!==row.addedAt : args.savedOwnerAddedAt!==undefined)throw Error('Unexpected fixture guide owner')
       sessionStorage.setItem(cacheKey,JSON.stringify({id:args.id,summary}));return summary}
      case 'load_guide':{const cache=JSON.parse(sessionStorage.getItem(cacheKey)||'null');return cache?.id===args.id?cache.summary:null}
      case 'fetch_playlist':
       if(args.url!==playlistUrl)throw Error('Unexpected playlist input')
       return {channels:[{key:'tvg:fixture-channel',tvgId:'fixture-channel',name:'Owned Guide-first Channel',group:'Owned',logo:null,language:null,country:null,chno:null,streamUrl,streamDisplay:streamUrl}],skipped:0,duplicates:0,warnings:[],host:'127.0.0.1'}
      case 'get_downloads':case 'get_local_libraries':case 'dvr_get_recordings':case 'dvr_get_rules':return []
      case 'app_info':return {name:'Kinora',version:'0.6.2',profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
      default:return null
     }
    }
   }
  },{guideUrl,playlistUrl,streamUrl})
  const page=await context.newPage()
  page.setDefaultTimeout(9000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  const readNative=()=>page.evaluate(()=>{
   const {sources,guides,mappings}=JSON.parse(sessionStorage.getItem('setup126.fixture.state')??'{"sources":[],"guides":[],"mappings":[]}')
   return {sources,guides,mappings}
  })
  const result=await check126GuideFirst(page,{origin,touch,guideUrl,playlistUrl,readNative})
  const commands=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('setup126.fixture.commands')??'[]'))
  assert.equal(commands.filter(c=>c==='fetch_guide').length,1)
  assert.ok(commands.filter(c=>c==='fetch_playlist').length>=1)
  assert.ok(commands.filter(c=>c==='load_sources').length>=2)
  assert.ok(commands.filter(c=>c==='save_sources').length>=2)
  assert.ok(!commands.includes('open_stream'))
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({width,...result}))
  await writeFile(path.join(evidence,'guide-first-'+width+'.json'),JSON.stringify({result,baseline:process.env.KINORA_126_BASELINE==='1',commands,index:sha(index),sourceDiff:diff},null,2))
 }finally{await browser.close()}
}
