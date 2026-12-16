#!/usr/bin/env node
// Production Setup/Help proof using only disposable Chromium profiles.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root=fileURLToPath(new URL('../../',import.meta.url))
const sha=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim()
assert.equal(sha,process.env.KINORA_E2E_EXPECTED_SHA)
const origin=new URL(process.env.KINORA_ORIGIN).origin
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const index=await readFile(path.resolve(root,process.env.KINORA_221_DIST_INDEX??'dist/index.html'))
assert.deepEqual(Buffer.from(await (await fetch(origin+'/setup')).arrayBuffer()),index)
const evidence=process.env.KINORA_E2E_EVIDENCE_DIR
if(evidence)await mkdir(evidence,{recursive:true})
const req=createRequire(path.resolve(root,process.env.KINORA_BROWSER_PACKAGE??'../browser-tools/package.json'))
const {chromium}=req('playwright-core')
const loaded=process.env.KINORA_CHROMIUM?null:req('@sparticuz/chromium')
const packed=loaded?.default??loaded
const browser=await chromium.launch({headless:true,executablePath:process.env.KINORA_CHROMIUM??await packed.executablePath(),args:packed?.args.filter(arg=>arg!=='--single-process')})
const profiles=[
 {id:'default',name:'Returning review profile'},
 {id:'paused-221',name:'Paused review profile'},
 {id:'fresh-221',name:'New review profile'},
]
const profileKey='kinora.active_profile.v1'
const setupKey=id=>'kinora.onboarding.v2'+(id==='default'?'':'.'+id)
const tourKey=id=>'kinora.guided_tour.v2.'+id+'.first-run'
const watched=['kinora.prefs.v2','kinora.prefs.v2.paused-221','kinora.prefs.v2.fresh-221','kinora.library.v2','kinora.library.v2.paused-221','kinora.library.v2.fresh-221']
try{
 for(const [width,height,touch] of [[1440,900,false],[390,844,true]]){
  const ctx=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  const errors=[],effects=[],egress=[]
  try{
   const version=JSON.parse(await readFile(path.join(root,'package.json'))).version
   await ctx.route('**/*',r=>{
    const url=new URL(r.request().url())
    if(url.origin===origin||url.protocol==='data:')return r.continue()
    if(r.request().resourceType()!=='image')egress.push(r.request().resourceType())
    return r.abort()
   })
   await ctx.addInitScript(({origin,profiles,profileKey,version})=>{
    if(location.origin!==origin||localStorage.getItem('kinora.221-disposable-seed'))return
    localStorage.setItem('kinora.221-disposable-seed','true')
    localStorage.setItem('kinora.version.v1',version)
    localStorage.setItem(profileKey,'default')
    localStorage.setItem('kinora.profiles.v1',JSON.stringify(profiles.map((p,i)=>({...p,avatarColor:'#0b7d74',avatarIcon:'user',isKids:false,createdAt:i+1}))))
    for(const {id} of profiles){
     const prefs={demoMode:false,contextualGuidance:false,soundFeedback:false,refreshSchedule:'manual',viewMode:'desktop'}
     localStorage.setItem(id==='default'?'kinora.prefs.v2':'kinora.prefs.v2.'+id,JSON.stringify(prefs))
     localStorage.setItem(id==='default'?'kinora.library.v2':'kinora.library.v2.'+id,JSON.stringify({favourites:[],watchlist:id==='fresh-221'?[]:['movie:221-'+id],progress:{},watched:[],history:[],collections:[],reminders:[],recentSearches:[]}))
     localStorage.setItem('kinora.whats_new_seen.v2.'+id,JSON.stringify({versions:[version],features:[],pendingVersions:[],deferredVersions:[]}))
    }
    const shape={version:2,interests:['tv'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:null,legacyConfigured:false}
    localStorage.setItem('kinora.onboarding.v2',JSON.stringify({...shape,status:'completed',path:'easy',step:'done',completedAt:3}))
    localStorage.setItem('kinora.onboarding.v2.paused-221',JSON.stringify({...shape,status:'paused',path:'advanced',step:'guide',unresolvedRequirements:['guide']}))
   },{origin,profiles,profileKey,version})
   const page=await ctx.newPage()
   page.setDefaultTimeout(10000)
   page.on('pageerror',e=>errors.push(e.message))
   page.on('filechooser',()=>effects.push('file chooser'))
   page.on('download',()=>effects.push('download'))
   const hit=l=>touch?l.tap():l.press('Enter')
   const button=name=>page.getByRole('button',{name,exact:true})
   const heading=name=>page.getByRole('heading',{name,exact:true})
   const at=path=>page.waitForURL(u=>u.origin===origin&&u.pathname===path)
   const raw=key=>page.evaluate(key=>localStorage.getItem(key),key)
   const state=async id=>JSON.parse(await raw(setupKey(id)))
   const protectedState=()=>page.evaluate(keys=>keys.map(key=>localStorage.getItem(key)),watched)
   const tourState=async id=>JSON.parse(await raw(tourKey(id)))
   const go=async route=>{
    const link=page.locator(`.sidebar a[href="${route}"]`).filter({visible:true})
    if(touch&&!await page.locator('.sidebar.is-open').count())await hit(button('Open menu'))
    await hit(link.first())
    if(route==='/settings')await page.waitForURL(u=>u.pathname.startsWith('/settings'))
    else await at(route)
   }
   const switchTo=async(from,to)=>{
    await hit(button('Profile: '+from.name))
    const menu=page.getByRole('menu',{name:'Profile Switcher',exact:true})
    await hit(menu.getByRole('menuitem',{name:to.name,exact:true}))
    await page.waitForFunction(({id,key})=>localStorage.getItem(key)===id,{id:to.id,key:profileKey})
   }
   const [owner,paused,fresh]=profiles
   const panel=page.locator('.guided-tour-callout')
   const searchStep=panel.getByRole('heading',{name:'Search Kinora',exact:true})
   const resume=button('Resume Your Kinora tour')
   const start=button('Guided tour: Your Kinora')
   const guide=heading('Electronic Programme Guide (EPG)')
   await page.goto(origin+'/')
   await button('Profile: '+owner.name).waitFor()
   await at('/')
   assert.equal(await page.locator('.setup').count(),0)
   const ownerSetup=await raw(setupKey(owner.id))
   const ownerInitial=await protectedState()
   const pausedInitial=await raw(setupKey(paused.id))
   assert.equal(await raw(setupKey(fresh.id)),null)
   await go('/help')
   const helpSearch=page.getByRole('searchbox',{name:'Search Help and Learning',exact:true})
   await helpSearch.fill('your kinora')
   await hit(start)
   await panel.getByRole('heading',{name:'Home',exact:true}).waitFor()
   await hit(panel.getByRole('button',{name:'Next',exact:true}))
   await searchStep.waitFor()
   await hit(panel.getByRole('button',{name:'Pause tour',exact:true}))
   await panel.waitFor({state:'hidden'})
   const ownerTour=await raw(tourKey(owner.id))
   assert.deepEqual(await tourState(owner.id),{step:1,stepId:'search',status:'paused',context:'tv'})
   await switchTo(owner,paused)
   await button('Profile: '+paused.name).waitFor()
   await at('/')
   assert.equal(await raw(setupKey(paused.id)),pausedInitial,'Switching profile must not automatically resume a deliberate Setup pause')
   await go('/help')
   await page.locator('.help-guide-static').filter({hasText:'Guided tour: Your Kinora'}).getByText('Available after setup',{exact:true}).waitFor()
   assert.equal(await resume.count(),0)
   assert.equal(await raw(tourKey(paused.id)),null)
   await go('/settings')
   if(touch)await page.getByRole('combobox',{name:'Settings category',exact:true}).selectOption('data')
   else await hit(page.getByRole('navigation',{name:'Settings sub navigation',exact:true}).getByRole('button',{name:'Advanced',exact:true}))
   await at('/settings/data')
   await hit(page.getByRole('link',{name:'Resume setup',exact:true}))
   await at('/setup')
   await guide.waitFor()
   const inProgress=await state(paused.id)
   assert.deepEqual({status:inProgress.status,step:inProgress.step,path:inProgress.path,requirements:inProgress.unresolvedRequirements},{status:'in_progress',step:'guide',path:'advanced',requirements:['guide']})
   await hit(button('Save and leave'))
   await at('/')
   await page.reload()
   await button('Profile: '+paused.name).waitFor()
   await at('/')
   const pausedSaved=await raw(setupKey(paused.id))
   assert.deepEqual({status:(await state(paused.id)).status,step:(await state(paused.id)).step},{status:'paused',step:'guide'})
   await switchTo(paused,fresh)
   await at('/setup')
   await heading('Welcome to Kinora').waitFor()
   const untouchedWelcome=await state(fresh.id)
   assert.deepEqual({status:untouchedWelcome.status,step:untouchedWelcome.step,path:untouchedWelcome.path,interests:untouchedWelcome.interests,pending:untouchedWelcome.pendingOperations},{status:'not_started',step:'welcome',path:null,interests:[],pending:[]})
   await hit(button('Set up later'))
   await at('/')
   await button('Profile: '+fresh.name).waitFor()
   const freshState=await state(fresh.id)
   assert.deepEqual({status:freshState.status,step:freshState.step,interests:freshState.interests},{status:'deferred',step:'welcome',interests:[]})
   await go('/help')
   await start.waitFor()
   assert.equal(await resume.count(),0)
   assert.equal(await raw(tourKey(fresh.id)),null)
   await switchTo(fresh,owner)
   await resume.waitFor()
   await page.reload()
   await resume.waitFor()
   assert.equal(await raw(tourKey(owner.id)),ownerTour)
   await hit(resume)
   await searchStep.waitFor()
   assert.equal((await tourState(owner.id)).stepId,'search')
   if(evidence)await page.screenshot({path:path.join(evidence,'221-owner-resumed-'+width+'.png'),animations:'disabled'})
   await hit(panel.getByRole('button',{name:'Pause tour',exact:true}))
   await panel.waitFor({state:'hidden'})
   assert.equal(await raw(tourKey(owner.id)),ownerTour)
   assert.equal(await raw(setupKey(owner.id)),ownerSetup)
   assert.equal(await raw(setupKey(paused.id)),pausedSaved)
   assert.deepEqual(await protectedState(),ownerInitial)
   assert.deepEqual(effects,[])
   assert.deepEqual(egress,[])
   assert.deepEqual(errors,[])
   console.log(JSON.stringify({sha,index:digest(index),width,height,touch,ownerStartup:'home',pausedStartup:'home',pausedManualResume:'guide',freshStartup:'welcome',freshDefer:'home',ownerGuideAfterColdSwitch:'search',profileDataIsolated:true,externalFunctionalRequests:0}))
  }finally{await ctx.close()}
 }
}finally{await browser.close()}
