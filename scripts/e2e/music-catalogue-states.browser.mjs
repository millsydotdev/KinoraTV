import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const revision = execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
const hash = data => createHash('sha256').update(data).digest('hex')
const delta = hash(execFileSync('git',['diff','--binary','HEAD','--','src','src-tauri/src','package.json','index.html']))
assert.equal(delta,process.env.KINORA_097_REVIEWED_DIFF ?? hash(''))
const dist = path.resolve(process.env.KINORA_APP_DIST ?? 'dist')
const origin = new URL(process.env.KINORA_E2E_ORIGIN).origin
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const mode = process.env.KINORA_097_MUSIC_MODE
assert.ok(['red','green'].includes(mode))
const red = mode === 'red'
const width = Number(process.env.KINORA_097_MUSIC_WIDTH)
assert.ok([1440,390].includes(width))
const touch = width === 390
const height = touch ? 844 : 900
const evidence = path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
mkdirSync(evidence,{recursive:true})
const index = hash(readFileSync(path.join(dist,'index.html')))
const require = createRequire(path.join(path.resolve(process.env.KINORA_BROWSER_TOOLS),'package.json'))
const { chromium } = require('playwright-core')
const pkg = process.env.KINORA_CHROMIUM ? null : require('@sparticuz/chromium')
const bundled = pkg?.default ?? pkg
const version = JSON.parse(readFileSync('package.json','utf8')).version
const folderId = 'music-proof-097'
const title = 'Authored Practice Tone'

const browser = await chromium.launch({headless:true,args:bundled?.args.filter(arg=>arg!=='--single-process'),
  executablePath:process.env.KINORA_CHROMIUM??await bundled.executablePath()})
try {
 const results = []
 for (const folder of [false,true]) {
   const context = await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
   try {
    await context.route('**/*',route=>{
      const u=route.request().url()
      return u.startsWith('data:')||u.startsWith('blob:'+origin+'/')||new URL(u).origin===origin ?route.continue():route.abort()
    })
    await context.addInitScript(({version,folderId,title})=>{
      if(location.hostname!=='127.0.0.1')return
      const set=(key,value)=>localStorage.setItem(key,JSON.stringify(value))
      localStorage.setItem('kinora.version.v1',version)
      set('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
      set('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:['music'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
      set('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',layoutMode:'standard',refreshSchedule:'manual',soundFeedback:false,contextualGuidance:false})
      const empty={movies:[],series:[],music:[],totalMediaBytes:0}
      const populated={...empty,music:[{id:'la_PracticeTone',libraryId:folderId,title,artist:'Authored session',
        album:'Loopback catalogue fixture',trackNumber:1,durationSecs:12,format:'wav'}]}
      const state=window.music097={reads:0,pending:[],actions:[],settlements:[],
        finish(type){
          if(!state.pending.length)throw Error('Fixture did not receive a catalogue read')
          state.settlements.push(type)
          for(const {resolve,reject} of state.pending.splice(0)){
            if(type==='refused')reject({code:'unavailable',message:'/private-fixture-not-UI/owned-music'})
            else resolve(type==='empty'?empty:populated)
          }
        }
      }
      window.isTauri=true
      window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
      window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 0},unregisterCallback(){},convertFileSrc:x=>x,
        async invoke(cmd,args){
          switch(cmd){
            case 'app_info':return {name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
            case 'get_platform_mode':return {mode:'desktop',serverUrl:null,isServerActive:false,trustedDevicesCount:0,activeConnections:0}
            case 'load_sources':return {sources:[],guides:[],mappings:[],xtreamSources:[]}
            case 'get_local_libraries':return [{id:folderId,mediaType:'music',name:'Owned Music',folders:['/private-fixture-not-UI/owned-music'],lastScannedAt:1,autoScan:false,scanIntervalHours:24}]
            case 'get_local_media_catalogue':
              state.reads++
              return new Promise((resolve,reject)=>state.pending.push({resolve,reject}))
            case 'check_local_media_changes':case 'dvr_get_recordings':case 'dvr_get_rules':case 'get_downloads':return []
            case 'open_stream':case 'open_local_media_stream':case 'scan_local_library':case 'select_local_media_folder':case 'delete_local_library':case 'save_local_library':
              state.actions.push(cmd);throw Error('Catalogue checking must not cause a native action')
            default:return null
          }
        }}
    },{version,folderId,title})
    const page=await context.newPage(),errors=[]
    page.on('pageerror',error=>errors.push(error.message))
    page.setDefaultTimeout(8500)
    const response=await page.goto(origin+'/music'+(folder?'?folder='+folderId:''),{waitUntil:'domcontentloaded'})
    assert.equal(response.status(),200)
    assert.equal(hash(await response.body()),index)
    const panel=page.getByRole('region',{name:'Local Music',exact:true})
    await panel.waitFor()
    const retry=panel.getByRole('button',{name:'Refresh music catalogue',exact:true})
    const row=panel.getByRole('button',{name:'Play '+title,exact:true})
    const empty=panel.getByText(folder?'No local music tracks indexed in this folder.':'No local music tracks indexed yet. Connect a music folder to get started.',{exact:true})
    const loading=panel.getByText('Checking the music catalogue…',{exact:true})
    const failed=panel.getByText(/^Could not load the music catalogue\./)
    const capture=label=>page.screenshot({path:path.join(evidence,[mode,width,folder?'folder':'all',label].join('-')+'.png')})
    const waitRead=()=>page.waitForFunction(()=>window.music097.pending.length>0)
    const finish=kind=>page.evaluate(kind=>window.music097.finish(kind),kind)
    const readCount=()=>page.evaluate(()=>window.music097.reads)
    const clickRetry=async()=>{
      const before=await readCount()
      if(touch)await retry.tap()
      else await retry.press('Enter')
      await waitRead()
      assert.equal(await readCount(),before+1)
    }
    await waitRead()
    if(red){
      await empty.waitFor()
      await capture('held-shown-as-empty')
      await finish('refused')
      await empty.waitFor()
      assert.equal(await failed.count(),0)
      assert.equal(await retry.count(),0)
      await capture('failure-shown-as-empty')
    }else{
      await loading.waitFor()
      assert.equal(await empty.count(),0)
      await capture('held-not-empty')
      await finish('refused')
      await failed.waitFor()
      assert.equal(await empty.count(),0)
      assert.equal(await panel.getByText(/private-fixture-not-UI/).count(),0)
      await capture('cold-failure-honest')
      await clickRetry()
      await loading.waitFor()
      assert.equal(await retry.getAttribute('aria-disabled'),'true')
      await finish('populated')
      await row.waitFor()
      assert.equal(await failed.count(),0)
      assert.equal(await empty.count(),0)
      if(!touch)assert.ok(await retry.evaluate(el=>document.activeElement===el))
      await clickRetry()
      await loading.waitFor()
      await row.waitFor()
      await finish('refused')
      await failed.waitFor()
      assert.match(await failed.textContent(),/Showing the last checked tracks/)
      await row.waitFor()
      assert.equal(await empty.count(),0)
      await capture('failure-keeps-usable-catalogue')
      await clickRetry()
      await finish('populated')
      await row.waitFor()
      await loading.waitFor({state:'hidden'})
      await panel.getByRole('searchbox',{name:'Filter local tracks',exact:true}).fill('no-match-097')
      await panel.getByText('No local tracks match your search.',{exact:true}).waitFor()
      assert.equal(await empty.count(),0)
      await panel.getByRole('searchbox',{name:'Filter local tracks',exact:true}).fill('')
      await row.waitFor()
      await clickRetry()
      await finish('empty')
      await empty.waitFor()
      assert.equal(await row.count(),0)
      assert.equal(await failed.count(),0)
      await capture('confirmed-empty-only-after-read')
    }
    const log=await page.evaluate(()=>({reads:window.music097.reads,actions:[...window.music097.actions],settlements:[...window.music097.settlements]}))
    assert.deepEqual(log.actions,[])
    assert.deepEqual(log.settlements,red?['refused']:['refused','populated','refused','populated','empty'])
    assert.deepEqual(errors,[])
    results.push({folder,...log})
   } finally {await context.close()}
 }
 const report={revision,delta,index,mode,width,height,touch,results,scope:'Actual built Music screen against controlled Tauri catalogue reads; no real files, scan, provider or decoder claim'}
 writeFileSync(path.join(evidence,'music097-'+mode+'-'+width+'.json'),JSON.stringify(report,null,2)+'\n')
 console.log(JSON.stringify(report))
}finally{await browser.close()}
