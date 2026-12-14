// Run against the local production preview using disposable profile storage.
// The failed playlist is authored locally; no provider or source URL is contacted.
// KINORA_188_EXPECT_RED=1 verifies the known optimistic behavior on the old build.
import assert from 'node:assert/strict'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
const origin=new URL(process.env.KINORA_E2E_ORIGIN??'http://127.0.0.1:4191').origin
assert.equal(new URL(origin).hostname,'127.0.0.1')
const tools=path.resolve(process.env.KINORA_BROWSER_TOOLS??'../.kinora-browser-tools/node_modules')
const {chromium}=await import(pathToFileURL(path.join(tools,'playwright-core/index.mjs')))
const bin=process.env.KINORA_CHROMIUM?null:(await import(pathToFileURL(path.join(tools,'@sparticuz/chromium/build/index.js')))).default
const expectRed=process.env.KINORA_188_EXPECT_RED==='1'
const b=await chromium.launch({headless:true,args:bin?.args,executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath()})
try{
for(const [width,height,touch] of [[1440,900,false],[390,844,true]]){
 const c=await b.newContext({viewport:{width,height},hasTouch:touch,serviceWorkers:'block',reducedMotion:'reduce'})
 const p=await c.newPage();p.setDefaultTimeout(9000)
 try{
  let playlistRequests=0
  await c.route('**/*',r=>{
   const url=new URL(r.request().url())
   if(url.hostname==='source-fixture.invalid')playlistRequests++
   return url.origin===origin?r.continue():r.abort()
  })
  await p.addInitScript(()=>{
   if(localStorage.getItem('qa-188-initialized'))return
   localStorage.setItem('qa-188-initialized','yes')
   localStorage.setItem('kinora.version.v1','0.6.2')
   localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:false,contextualGuidance:true,refreshSchedule:'manual'}))
   localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
   localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
  })
  const hit=l=>touch?l.tap():l.click()
  const libTip='If you’re browsing first, save one title to your watchlist. There is no need to connect a folder to use the watchlist.'
  const sourceTip='Start with channels if you want to watch Live TV. A programme guide supplies schedule information, not channels.'
  async function checkContext(on){
   await p.goto(origin+'/library')
   await p.getByRole('heading',{name:'Your library is empty',exact:true}).waitFor()
   await p.getByRole('button',{name:'Manage local folders',exact:true}).waitFor()
   await p.getByText(libTip,{exact:true}).waitFor({state:on?'visible':'hidden'})
   await p.goto(origin+'/sources')
   await p.getByRole('heading',{name:'No sources yet',exact:true}).waitFor()
   await p.getByRole('link',{name:'Add Source',exact:true}).last().waitFor()
   await p.getByText(sourceTip,{exact:true}).waitFor({state:on?'visible':'hidden'})
  }
  await checkContext(true)
  await p.goto(origin+'/help')
  const box=p.getByRole('checkbox',{name:'Show contextual tips',exact:true})
  const error=p.getByRole('alert').getByText('Could not save your tips setting. Check storage and try again.',{exact:true})
  const savedValue=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('kinora.prefs.v2')).contextualGuidance)
  assert.equal(await box.isChecked(),true)
  await p.evaluate(()=>{
   const save=Storage.prototype.setItem
   window.end188Refusal=()=>{Storage.prototype.setItem=save}
   Storage.prototype.setItem=function(k,v){
    if(this===localStorage&&k==='kinora.prefs.v2'&&JSON.parse(v).contextualGuidance===false)throw new DOMException('fixture refusal','QuotaExceededError')
    return save.call(this,k,v)
   }
  })
  await hit(box)
  assert.equal(await savedValue(),true)
  if(expectRed){
   await p.waitForFunction(()=>document.querySelector('.help-contextual-guidance input')?.checked===false)
   assert.equal(await error.count(),0)
   await p.reload();await box.waitFor()
   assert.equal(await box.isChecked(),true,'refused optimistic state disappeared')
  }else{
   await error.waitFor()
   assert.equal(await box.isChecked(),true)
   assert.equal(await box.getAttribute('aria-describedby'),'help-contextual-guidance-error')
   await p.evaluate(()=>window.end188Refusal())
   await hit(box)
   await error.waitFor({state:'hidden'})
   assert.equal(await box.isChecked(),false)
   assert.equal(await savedValue(),false)
   await checkContext(false)
   // Authored saved failure, no real network activity. The operational alert and recovery
   // action must remain while only its optional explanatory tip follows the preference.
   await p.evaluate(()=>{
    localStorage.setItem('kinora.browser_playlists.v1',JSON.stringify([{
     id:'qa-188-failed',name:'Authored failed playlist',origin:'url',
     url:'https://source-fixture.invalid/lineup.m3u',label:'https://source-fixture.invalid/…',
     addedAt:1,status:'failed',op:1,lastAttempt:1,lastSuccess:null,channels:[],entries:[],
     skipped:0,duplicates:0,warnings:[],error:'The authored playlist check timed out.'
    }]))
   })
   const failedTip='Check whether this playlist still opens at its original location before refreshing it again.'
   const failureDetails=async(on)=>{
    await p.goto(origin+'/sources')
    await hit(p.getByRole('button',{name:/^Authored failed playlist, .*Open details$/}))
    const dialog=p.getByRole('dialog',{name:'Authored failed playlist',exact:true})
    await dialog.getByRole('alert').getByText('The authored playlist check timed out.',{exact:true}).waitFor()
    await dialog.getByRole('button',{name:'Refresh now',exact:true}).waitFor()
    await dialog.getByText(failedTip,{exact:true}).waitFor({state:on?'visible':'hidden'})
   }
   await failureDetails(false)
   await p.goto(origin+'/help')
   assert.equal(await box.isChecked(),false)
   await hit(box);assert.equal(await savedValue(),true)
   await failureDetails(true)
   assert.equal(playlistRequests,0)
   await p.goto(origin+'/help')
   assert.equal(await box.isChecked(),true)
   await p.getByRole('searchbox',{name:'Search Help and Learning',exact:true}).waitFor()
   await hit(p.getByRole('button',{name:'Guided tour: Appearance and accessibility',exact:true}))
   await p.waitForURL(u=>u.pathname==='/settings/appearance')
   await p.getByRole('heading',{name:'Choose a coordinated look',exact:true}).waitFor()
  }
  console.log(JSON.stringify({width,scope:'188 interaction optional contextual Help/Sources/Library',expected:expectRed?'known RED':'GREEN'}))
 }finally{await c.close()}
}
}finally{await b.close()}

