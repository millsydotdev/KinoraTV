#!/usr/bin/env node
// S05.5: one existing Sources owner; controlled desktop bridge, not OS picker or disk acceptance.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'
const origin=new URL(process.env.KINORA_E2E_ORIGIN).origin
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const sha=body=>createHash('sha256').update(body).digest('hex')
const head=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA)
const delta=sha(execFileSync('git',['diff','--binary','HEAD','--','src','src-tauri/src','package.json','index.html']))
assert.equal(delta,process.env.KINORA_240_LOCAL_DELTA??sha(''))
const route='/sources?section=local-folders'
const index=sha(readFileSync(path.join(process.env.KINORA_APP_DIST??'dist','index.html')))
const served=await fetch(origin+route,{redirect:'error'})
assert.equal(served.status,200)
assert.equal(sha(Buffer.from(await served.arrayBuffer())),index)
assert.equal(sha(readFileSync('src/screens/LocalMediaTab.tsx')),'094432ef630db98822105e2e5e1921cf0d720f8a6d5184acb3d722b388955fd4')
const width=Number(process.env.KINORA_240_LOCAL_WIDTH)
assert.ok([390,1440].includes(width))
const touch=width===390
const height=touch?844:900
const require=createRequire(process.env.PW_REQUIRE)
const {chromium}=require('playwright-core')
const module=process.env.KINORA_CHROMIUM?null:require('@sparticuz/chromium')
const chrome=module?.default??module
const version=JSON.parse(readFileSync('package.json','utf8')).version
const dir=process.env.KINORA_E2E_EVIDENCE_DIR
if(dir)mkdirSync(dir,{recursive:true})
const folder='/mnt/owned-240-share/Field Tape Collection'
const name='Field Tape Collection'
const film='Authored Field Tape'
const browser=await chromium.launch({headless:true,args:chrome?.args.filter(arg=>arg!=='--single-process'),executablePath:process.env.KINORA_CHROMIUM??await chrome.executablePath()})
try{
 const ctx=await browser.newContext({viewport:{width,height},hasTouch:touch,serviceWorkers:'block',reducedMotion:'reduce'})
 await ctx.route('**/*',r=>{
  const u=r.request().url()
  return u.startsWith('data:')||u.startsWith('blob:'+origin+'/')||new URL(u).origin===origin?r.continue():r.abort()
 })
 await ctx.addInitScript(({version,folder,name,film})=>{
  if(location.hostname!=='127.0.0.1')return
  const seed=(k,v)=>{if(localStorage.getItem(k)===null)localStorage.setItem(k,JSON.stringify(v))}
  const key='owned240-folder-fixture'
  const log=event=>sessionStorage.setItem(key,JSON.stringify([...JSON.parse(sessionStorage.getItem(key)??'[]'),event]))
  localStorage.setItem('kinora.version.v1',version)
  seed('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
  seed('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:['films'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
  seed('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',layoutMode:'standard',refreshSchedule:'manual',soundFeedback:false,contextualGuidance:false})
  let picked=false
  const read=()=>JSON.parse(localStorage.getItem(key)??'null')
  window.isTauri=true
  window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
  window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 0},unregisterCallback(){},convertFileSrc:x=>x,
   async invoke(cmd,args){
    const lib=read()
    switch(cmd){
     case 'app_info':return {name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
     case 'get_platform_mode':return {mode:'desktop',serverUrl:null,isServerActive:false,trustedDevicesCount:0,activeConnections:0}
     case 'load_sources':return {sources:[],guides:[],mappings:[],xtreamSources:[]}
     case 'get_local_libraries':return lib?[lib]:[]
     case 'get_local_media_catalogue':return {movies:lib?.lastScannedAt?[{id:'lm_240fixture',libraryId:lib.id,title:film,filePath:folder+'/field-tape.webm',year:2023,resolution:'640×360',container:'webm',fileSizeBytes:12345,durationSecs:42,artPath:null,backdropPath:null,discoveredAt:1,modifiedAt:1}]:[],series:[],music:[],totalMediaBytes:lib?.lastScannedAt?12345:0}
     case 'select_local_media_folder':
      if(lib||picked)throw Error('Unexpected duplicate folder picker')
      picked=true;log(['pick']);return folder
     case 'save_local_library':
      if(args.library.folders[0]==='smb://scope-only.fixture.invalid/films'){log(['path-refused']);throw Error('A mounted local path is required')}
      if(lib||!picked||args.library.name!==name||args.library.mediaType!=='movies'||JSON.stringify(args.library.folders)!==JSON.stringify([folder]))throw Error('Wrong folder configuration')
      localStorage.setItem(key,JSON.stringify(args.library));log(['save',args.library.id]);return args.library
     case 'scan_local_library':
      if(!lib||lib.id!==args.libraryId)throw Error('Wrong folder scan')
      localStorage.setItem(key,JSON.stringify({...lib,lastScannedAt:Date.now()}));log(['scan',lib.id]);return {libraryId:lib.id,itemsIndexed:1,itemsRemoved:0,errors:[],durationMs:25}
     case 'delete_local_library':
      if(!lib||lib.id!==args.libraryId)throw Error('Wrong folder disconnect')
      localStorage.removeItem(key);log(['disconnect',lib.id]);return true
     case 'check_local_media_changes':case 'dvr_get_recordings':case 'dvr_get_rules':case 'get_downloads':return []
     case 'open_stream':case 'open_local_media_stream':case 'open_local_media_folder':log([cmd]);throw Error('Unexpected native operation')
     default:return null
    }
   }}
 },{version,folder,name,film})
 const page=await ctx.newPage(), errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 page.setDefaultTimeout(9000)
 const act=loc=>touch?loc.tap():loc.press('Enter')
 const named=(role,name,scope=page)=>scope.getByRole(role,{name,exact:true})
 const atRoute=()=>page.waitForURL(u=>u.pathname==='/sources'&&u.searchParams.get('section')==='local-folders')
 const audit=()=>page.evaluate(()=>JSON.parse(sessionStorage.getItem('owned240-folder-fixture')??'[]'))
 await page.goto(origin+'/library?tab=local',{waitUntil:'domcontentloaded'})
 const migrate=named('link','Manage local folders in Sources')
 await migrate.waitFor()
 assert.equal(await named('button','Connect Folder').count(),0)
 await act(migrate)
 await atRoute()
 await act(page.getByTestId('add-local-folder-btn'))
 const add=named('dialog','Connect Local Media Folder')
 await add.getByText('For a network share, mount it in your operating system first, then choose that folder here.',{exact:true}).waitFor()
 await add.getByLabel('Media Folder Path',{exact:true}).fill('smb://scope-only.fixture.invalid/films')
 await act(named('button','Connect & Scan',add))
 await page.getByText('Failed to save library. Ensure folder is accessible.',{exact:true}).waitFor()
 await add.waitFor()
 assert.deepEqual(await audit(),[['path-refused']])
 assert.equal(await page.evaluate(()=>localStorage.getItem('owned240-folder-fixture')),null)
 await act(named('button','Browse',add))
 assert.equal(await add.getByLabel('Media Folder Path',{exact:true}).inputValue(),folder)
 assert.equal(new URL(page.url()).search.includes('Field'),false)
 await act(named('button','Connect & Scan',add))
 await add.waitFor({state:'hidden'})
 await named('heading',name).waitFor()
 await page.getByText('Configured sources: 1',{exact:true}).waitFor()
 await page.waitForFunction(()=>JSON.parse(sessionStorage.getItem('owned240-folder-fixture')??'[]').some(e=>e[0]==='scan'))
 const first=await audit()
 assert.deepEqual(first.map(e=>e[0]),['path-refused','pick','save','scan'])
 assert.equal(first[2][1],first[3][1])
 await page.goto(origin+'/library?tab=local',{waitUntil:'domcontentloaded'})
 await page.getByText(film,{exact:true}).first().waitFor()
 assert.equal(await named('button','Disconnect').count(),0)
 await act(migrate)
 await atRoute()
 await act(named('button','Disconnect'))
 const confirm=named('dialog','Disconnect Local Folder')
 await act(named('button','Disconnect Folder',confirm))
 await confirm.waitFor({state:'hidden'})
 await named('heading','No Local Folders Connected').waitFor()
 const receipt=await audit()
 assert.deepEqual(receipt.map(e=>e[0]),['path-refused','pick','save','scan','disconnect'])
 assert.equal(receipt[2][1],receipt[4][1])
 await page.goto(origin+'/library?tab=local&addFolder=1&mediaType=music',{waitUntil:'domcontentloaded'})
 await atRoute()
 await add.waitFor()
 assert.equal(await named('button','Music',add).getAttribute('aria-pressed'),'true')
 assert.equal(await page.evaluate(()=>localStorage.getItem('owned240-folder-fixture')),null)
 assert.deepEqual(await audit(),receipt)
 assert.deepEqual(errors,[])
 const result={head,delta,index,width,height,touch,scope:'existing Sources manager owns folder controls; Library shows scan-created content; legacy link honored; controlled bridge',receipt}
 if(dir)writeFileSync(path.join(dir,`source-local-folder-${width}.json`),JSON.stringify(result,null,2)+'\n')
 console.log(JSON.stringify(result))
 await ctx.close()
} finally { await browser.close() }
