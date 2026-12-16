#!/usr/bin/env node
// S01 optics: real bundled landscape, owned portrait negative control, OLED and separate Appearance variant.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'

const base=new URL(process.env.KINORA_E2E_ORIGIN).origin
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/)
const sha=data=>createHash('sha256').update(data).digest('hex')
const revision=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
const productDelta=sha(execFileSync('git',['diff','--binary','HEAD','--','src','src-tauri/src','package.json','index.html']))
assert.equal(productDelta,process.env.KINORA_225_PRODUCT_DELTA??sha(''))
const compiled=sha(readFileSync(path.join(process.env.KINORA_APP_DIST??'dist','index.html')))
const preview=await fetch(base+'/',{redirect:'error'})
assert.ok(preview.ok)
assert.equal(sha(Buffer.from(await preview.arrayBuffer())),compiled)
const require=createRequire(process.env.PW_REQUIRE)
const {chromium}=require('playwright-core')
const packed=process.env.KINORA_CHROMIUM?null:require('@sparticuz/chromium')
const engine=packed?.default??packed
const width=Number(process.env.KINORA_225_WIDTH)
assert.ok([390,1440,3840].includes(width))
const height=width===390?844:width===1440?900:2160
const out=process.env.KINORA_E2E_EVIDENCE_DIR
if(out)mkdirSync(out,{recursive:true})
const version=JSON.parse(readFileSync('package.json','utf8')).version
const portrait=execFileSync(process.env.FFMPEG??'ffmpeg',[
 '-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=yellow:s=120x180','-frames:v','1',
 '-threads','1','-vcodec','png','-f','image2pipe','pipe:1',
])
assert.deepEqual([portrait.readUInt32BE(16),portrait.readUInt32BE(20)],[120,180])
const asset='/art/low-orbit.jpg'
const landscape=readFileSync(path.join('public',asset))
assert.equal(sha(Buffer.from(await (await fetch(base+asset,{redirect:'error'})).arrayBuffer())),sha(landscape))
const browser=await chromium.launch({headless:true,args:engine?.args.filter(arg=>arg!=='--single-process'),executablePath:process.env.KINORA_CHROMIUM??await engine.executablePath()})
try{
 const context=await browser.newContext({viewport:{width,height},hasTouch:width===390,reducedMotion:'reduce',serviceWorkers:'block'})
 try{
 let usePortrait=false
 await context.route('**/*',route=>{
  const url=new URL(route.request().url())
  if(usePortrait&&url.origin===base&&url.pathname===asset)return route.fulfill({status:200,contentType:'image/png',body:portrait})
  return url.origin===base||url.protocol==='data:'||url.href.startsWith('blob:'+base+'/')?route.continue():route.abort()
 })
 await context.addInitScript(version=>{
  if(location.hostname!=='127.0.0.1')return
  const seed=(key,value)=>{if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(value))}
  localStorage.removeItem('kinora.last_session.v1')
  localStorage.setItem('kinora.version.v1',version)
  seed('kinora.prefs.v2',{demoMode:true,theme:'oled',themeMode:'oled',accent:'red',reduceTransparency:true,contextualGuidance:false,soundFeedback:false})
  seed('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
  seed('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],pendingOperations:[],unresolvedRequirements:[]})
 },version)
 const page=await context.newPage()
 const faults=[]
 page.setDefaultTimeout(9000)
 page.on('pageerror',error=>faults.push(error.message))
 const hero=page.locator('.home-hero-cinematic')
 const image=hero.locator('.home-hero-art-layer img:not(.art-ambient-blur)').first()
 const wait=async()=>{
  await hero.getByRole('heading',{name:'Low Orbit',exact:true}).waitFor()
  await image.waitFor({state:'attached'})
  await image.evaluate(img=>img.decode())
  await hero.getByRole('link',{name:'View title',exact:true}).waitFor()
  return hero.evaluate(node=>{
   const artwork=node.querySelector('.home-hero-art-layer img:not(.art-ambient-blur)')
   const duplicate=node.querySelector('.home-hero-art-layer .art-ambient-blur')
   const styles=getComputedStyle(artwork),nav=document.querySelector('.sidebar'), mark=nav.querySelector('.logo-mark')
   const rootStyles=getComputedStyle(document.documentElement)
   return {decoded:[artwork.naturalWidth,artwork.naturalHeight],fit:styles.objectFit,visibility:styles.visibility,
    duplicatePainted:duplicate?getComputedStyle(duplicate).display!=='none'&&getComputedStyle(duplicate).visibility!=='hidden':false,
    logoFilter:getComputedStyle(mark).filter,beam:getComputedStyle(nav,'::after').display,sidebarToken:rootStyles.getPropertyValue('--sidebar-bg').trim(),sidebarPaint:getComputedStyle(nav).backgroundColor,
    accent:rootStyles.getPropertyValue('--accent').trim(),theme:document.documentElement.dataset.theme,
    tablerIcons:nav.querySelectorAll('svg.tabler-icon').length,horizontalOverflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
   }
  })
 }
 await page.goto(base+'/')
 const panorama=await wait()
 assert.ok(panorama.decoded[0]>panorama.decoded[1],JSON.stringify(panorama))
 if(width>760)assert.equal(panorama.visibility,'visible')
 assert.equal(panorama.fit,'cover')
 assert.equal(panorama.duplicatePainted,false)
 assert.equal(panorama.logoFilter,'none')
 assert.equal(panorama.beam,'none')
 assert.equal(panorama.sidebarToken,'#000000')
 assert.equal(panorama.sidebarPaint,'rgb(0, 0, 0)')
 assert.equal(panorama.accent,'#e50d24')
 assert.ok(panorama.tablerIcons>0)
 assert.equal(panorama.horizontalOverflow,0)
 if(out)await page.screenshot({path:path.join(out,`shell-optics-${width}-landscape.png`),animations:'disabled'})
 usePortrait=true
 await page.reload({waitUntil:'domcontentloaded'})
 // Natural aspect is set by the real decoded image before this class becomes observable.
 await hero.locator('.home-hero-art-layer .is-portrait-art').waitFor({state:'attached'})
 const rejected=await wait()
 assert.deepEqual(rejected.decoded,[120,180])
 assert.equal(rejected.visibility,'hidden')
 assert.equal(rejected.duplicatePainted,false)
 assert.equal(rejected.horizontalOverflow,0)
 if(out)await page.screenshot({path:path.join(out,`shell-optics-${width}-portrait-rejected.png`),animations:'disabled'})
 await page.evaluate(()=>{
  const key='kinora.prefs.v2', prefs=JSON.parse(localStorage.getItem(key))
  localStorage.setItem(key,JSON.stringify({...prefs,theme:'light',themeMode:'light',accent:'violet'}))
 })
 usePortrait=false
 await page.reload({waitUntil:'domcontentloaded'})
 const alternate=await wait()
 assert.equal(alternate.theme,'light')
 assert.equal(alternate.accent,'#7c4ddb')
 assert.notEqual(alternate.sidebarToken,'#000000','The pure black approved base cannot override saved Light.')
 assert.notEqual(alternate.sidebarPaint,'rgb(0, 0, 0)')
 assert.ok(alternate.decoded[0]>alternate.decoded[1])
 assert.deepEqual(faults,[])
 const receipt={revision,productDelta,compiled,width,landscapeSha:sha(landscape),portraitSha:sha(portrait),panorama,rejected,alternate,
  authoredPortraitIsNegativeControl:true,realProvider:false,nativeWebview:false}
 if(out)writeFileSync(path.join(out,`shell-optics-${width}.json`),JSON.stringify(receipt,null,2)+'\n')
 console.log(JSON.stringify(receipt))
 }finally{await context.close()}
}finally{await browser.close()}
