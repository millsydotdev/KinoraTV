#!/usr/bin/env node
// P14: verified app-linked archive authority and honest sample recommendations.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync,mkdirSync} from 'node:fs'
import {createRequire} from 'node:module'
import path from 'node:path'

const origin=new URL(process.env.KINORA_E2E_ORIGIN).origin
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const head=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA)
const diffSha=sha(execFileSync('git',['diff','--binary','HEAD','--','src','src-tauri/src','package.json','index.html']))
assert.equal(diffSha,process.env.KINORA_263_ARCHIVE_DELTA??sha(''))
const compiled=sha(readFileSync(path.join(process.env.KINORA_APP_DIST??'dist','index.html')))
const version=JSON.parse(readFileSync('package.json','utf8')).version
const width=Number(process.env.KINORA_263_ARCHIVE_WIDTH)
assert.ok([1440,390].includes(width))
const out=process.env.KINORA_E2E_EVIDENCE_DIR
if(out)mkdirSync(out,{recursive:true})
const require=createRequire(process.env.PW_REQUIRE)
const {chromium}=require('playwright-core')
const bundle=process.env.KINORA_CHROMIUM?null:require('@sparticuz/chromium')
const engine=bundle?.default??bundle
const browser=await chromium.launch({headless:true,args:engine?.args.filter(arg=>arg!=='--single-process'),executablePath:process.env.KINORA_CHROMIUM??await engine.executablePath()})
const id='res-arc-internet-archive',name='Internet Archive (archive.org)'
const archivePath='/archives?source='+id
try {
 const touch=width===390
 const context=await browser.newContext({viewport:{width,height:touch?844:900},hasTouch:touch,serviceWorkers:'block',reducedMotion:'reduce'})
 const externalNavigation=[],faults=[]
 await context.route('**/*',route=>{
  const url=route.request().url()
  if(url.startsWith(origin+'/')||url.startsWith('data:')||url.startsWith('blob:'+origin+'/'))return route.continue()
  if(route.request().isNavigationRequest())externalNavigation.push(url)
  return route.abort()
 })
 await context.addInitScript(version=>{
  localStorage.setItem('kinora.version.v1',version)
  localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:true,contextualGuidance:false,soundFeedback:false}))
  localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed'}))
  localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:[version],features:[],pendingVersions:[],deferredVersions:[]}))
 },version)
 const page=await context.newPage()
 page.on('pageerror',e=>faults.push(e.message))
 page.setDefaultTimeout(10_000)
 const hit=loc=>touch?loc.tap():loc.press('Enter')
 const response=await page.goto(origin+'/')
 assert.ok(response?.ok())
 assert.equal(sha(await response.body()),compiled)
 const cinematic=page.locator('.home-hero-cinematic')
 await cinematic.getByRole('heading',{level:1,name:'Low Orbit'}).waitFor()
 const recommendations=page.getByRole('region',{name:'Sample Recommendations',exact:true})
 await recommendations.getByText('Curated sample titles, separate from your ratings and viewing history',{exact:true}).waitFor()
 assert.equal(await page.getByText('Personalised based on your ratings and library',{exact:true}).count(),0)
 const rail=page.getByRole('region',{name:'Archive Sources',exact:true})
 const card=rail.getByRole('link',{name:new RegExp('^Internet Archive \\(archive\\.org\\)')})
 await card.waitFor()
 assert.equal(await card.getAttribute('href'),archivePath)
 const links=await rail.locator('.card-poster').evaluateAll(a=>a.map(node=>node.getAttribute('href')))
 assert.ok(links.length>0&&links.every(href=>href.startsWith('/archives?source=')),'Source cards must never route into a cinematic title.')
 if(out)await page.screenshot({path:path.join(out,'archive-source-rail-'+width+'.png'),animations:'disabled'})
 await hit(card)
 await page.waitForURL(url=>url.pathname==='/archives'&&url.searchParams.get('source')===id)
 const details=page.getByRole('dialog',{name,exact:true})
 await details.waitFor()
 assert.equal(await details.getByRole('button',{name:/play stream|watch/i}).count(),0)
 assert.equal(await page.locator('.audio-player-bar audio,video.pip-video-element').count(),0)
 assert.deepEqual(externalNavigation,[])
 if(out)await page.screenshot({path:path.join(out,'archive-source-details-'+width+'.png'),animations:'disabled'})
 await page.keyboard.press('Escape')
 await details.waitFor({state:'hidden'})
 assert.equal(new URL(page.url()).searchParams.has('source'),false)
 await page.goto(origin+'/archives?source=res-mov-internet-archive-features')
 await page.getByRole('status').filter({hasText:'This archive source is not available in your current profile.'}).waitFor()
 assert.equal(await page.getByRole('dialog',{name:'Internet Archive Feature Films',exact:true}).count(),0)
 assert.deepEqual(faults,[])
 console.log(JSON.stringify({head,diffSha,compiled,width,registrySources:links.length,archivePath,sampleNotPersonalized:true,exactSourceDetail:true,noMediaAdmission:true,wrongCategoryRejected:true,externalProviderContact:false}))
}finally{await browser.close()}
