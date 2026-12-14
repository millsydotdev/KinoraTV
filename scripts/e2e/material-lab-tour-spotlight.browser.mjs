import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {verifyLabSpotlight} from './material-lab-tour-spotlight-check.mjs'
const origin=new URL(process.env.KINORA_DEV_ORIGIN).origin
assert.equal(origin,'http://127.0.0.1:4197')
const req=createRequire(process.env.PW_REQUIRE)
const {chromium}=req('playwright-core')
const pack=req('@sparticuz/chromium');const bin=pack.default??pack
const touch=process.env.KINORA_LAB_PHONE==='1'
const b=await chromium.launch({executablePath:await bin.executablePath(),args:bin.args,headless:true})
try {
 const c=await b.newContext({viewport:touch?{width:390,height:844}:{width:1440,height:900},isMobile:touch,hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
 await c.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
 const page=await c.newPage(),faults=[];page.on('pageerror',e=>faults.push(e.message));page.setDefaultTimeout(10000)
 await page.addInitScript(()=>localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:1,completedAt:1,legacyConfigured:false})))
 const result=await verifyLabSpotlight(page,{origin,mode:process.env.KINORA_LAB_MODE,touch})
 assert.deepEqual(faults,[])
 console.log(JSON.stringify({result,touch,mode:process.env.KINORA_LAB_MODE}))
} finally {await b.close()}
