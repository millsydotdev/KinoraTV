#!/usr/bin/env node
// Run against a built preview on loopback. PW_REQUIRE points to the browser-tools package.json.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const requireBrowser=createRequire(process.env.PW_REQUIRE)
const {chromium}=requireBrowser('playwright-core')
const packed=requireBrowser('@sparticuz/chromium'); const binary=packed.default??packed
const origin=new URL(process.env.KINORA_ORIGIN).origin
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname))
const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM||await binary.executablePath(),args:binary.args,headless:true})
try{
 for(const [width,height,touch,forcedColors] of [[1440,900,false,'none'],[390,844,true,'active']]){
  const ctx=await browser.newContext({viewport:{width,height},hasTouch:touch,forcedColors,reducedMotion:'reduce',serviceWorkers:'block'})
  try {
   await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
   const p=await ctx.newPage();p.setDefaultTimeout(6500)
   await p.addInitScript(()=>{
    const item=(id,name)=>({id,name,avatarColor:'#117976',avatarIcon:'user',isKids:false,createdAt:1})
    const seed=(key,value)=>{if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(value))}
    seed('kinora.profiles.v1',[item('default','Authored Legacy A'),item('legacy-fixture-b','Authored Legacy B')])
    if(localStorage.getItem('kinora.active_profile.v1')===null)localStorage.setItem('kinora.active_profile.v1','default')
    const setup={version:2,status:'in_progress',step:'appearance',path:'advanced',interests:[],completedSteps:[],pendingOperations:[],unresolvedRequirements:[],startedAt:1,updatedAt:1,completedAt:null,legacyConfigured:false}
    seed('kinora.onboarding.v2',setup);seed('kinora.onboarding.v2.legacy-fixture-b',setup)
    seed('kinora.prefs.v2',{
     theme:'dark',themeMode:'dark',accent:'red',customAccent:'#f20d24',appearanceVersion:1,keepHistory:false,
     appearance:{accentDistribution:'balanced',accentIntensity:1,secondaryAccent:'#ff253b',environmentTint:null},
    })
    seed('kinora.prefs.v2.legacy-fixture-b',{
     theme:'light',themeMode:'light',accent:'violet',customAccent:'#7c4ddb',appearanceVersion:2,keepHistory:true,
     appearance:{roleOverrides:{focus:0.75,unknown:1},secondaryAccentMode:'custom',secondaryAccent:'#3366cc'},
     material:{preset:'spatial',values:{opacity:0.2,tier:'lightweight'},surfaces:{sidebar:{opacity:0.4},unknown:{blur:30},header:{blur:'invalid'}}},
     geometry:{preset:'soft',intensity:100,version:1,overrides:{}},
    })
   })
   const heading=name=>p.getByRole('heading',{name,exact:true})
   const hit=l=>touch?l.tap():l.click()
   const read=()=>p.evaluate(()=>({a:localStorage.getItem('kinora.prefs.v2'),b:localStorage.getItem('kinora.prefs.v2.legacy-fixture-b'),owner:localStorage.getItem('kinora.active_profile.v1'),theme:document.documentElement.dataset.theme,tier:document.documentElement.dataset.materialTier,geometry:document.documentElement.dataset.geometryPreset,forced:matchMedia('(forced-colors: active)').matches}))
   await p.goto(origin+'/setup')
   await heading('Make Kinora yours').waitFor()
   await p.waitForFunction(()=>document.documentElement.dataset.theme==='dark')
   const before=await read()
   assert.equal(JSON.parse(before.a).appearanceVersion,1)
   assert.equal(JSON.parse(before.b).appearanceVersion,2)
   await hit(p.getByRole('button',{name:'Keep current look & Continue',exact:true}))
   await heading('Profiles and household').waitFor()
   const aAccepted=await read(),a=JSON.parse(aAccepted.a)
   assert.equal(a.appearanceVersion,3)
   assert.equal(a.appearance.secondaryAccentMode,'inherited')
   assert.equal(a.appearance.secondaryAccent,null)
   assert.equal(a.keepHistory,false)
   assert.equal(aAccepted.b,before.b)
   await p.keyboard.press('Control+k')
   await p.getByRole('combobox').fill('Switch Profile: Authored Legacy B')
   await hit(p.getByRole('option',{name:/^Switch Profile: Authored Legacy B/}))
   await heading('Make Kinora yours').waitFor()
   await p.waitForFunction(()=>document.documentElement.dataset.theme==='light'&&document.documentElement.dataset.geometryPreset==='soft')
   const switched=await read()
   assert.equal(switched.owner,'legacy-fixture-b')
   assert.equal(switched.a,aAccepted.a);assert.equal(switched.b,before.b)
   assert.equal(switched.forced,forcedColors==='active')
   if(forcedColors==='active')assert.equal(switched.tier,'solid')
   await hit(p.getByRole('button',{name:'Keep current look & Continue',exact:true}))
   await heading('Profiles and household').waitFor()
   const bAccepted=await read(),b=JSON.parse(bAccepted.b)
   assert.equal(b.appearanceVersion,3)
   assert.deepEqual(b.appearance.roleOverrides,{focus:0.75})
   assert.equal(b.appearance.secondaryAccent,'#3366cc')
   assert.equal(b.material.values.opacity,0.35)
   assert.equal(b.material.values.tier,'lightweight')
   assert.deepEqual(b.material.surfaces,{sidebar:{opacity:0.4}})
   assert.equal(b.keepHistory,true)
   assert.equal(bAccepted.a,aAccepted.a)
   await p.reload()
   await heading('Profiles and household').waitFor()
   await p.waitForFunction(()=>document.documentElement.dataset.theme==='light'&&document.documentElement.dataset.geometryPreset==='soft')
   assert.deepEqual(await read(),bAccepted)
   console.log(JSON.stringify({width,forcedColors,readonlyMigration:true,exactA:true,exactB:true,roundtrip:true,requestedTier:b.material.values.tier,effectiveTier:bAccepted.tier}))
  }finally{await ctx.close()}
 }
}finally{await browser.close()}

