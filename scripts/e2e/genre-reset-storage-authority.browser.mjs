#!/usr/bin/env node
// Real Genre reset with an authored storage refusal. No provider requests.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const repo = path.resolve(process.env.REPO || '.')
const origin = new URL(process.env.KINORA_ORIGIN || 'http://invalid.invalid')
const expected = process.env.KINORA_E2E_EXPECTED_SHA
const reviewedDiff = process.env.KINORA_REVIEWED_DIFF_SHA
const evidence = process.env.KINORA_E2E_EVIDENCE_DIR
const pw = process.env.PW_REQUIRE
const baseline = process.env.KINORA_GENRE_RESET_RED === '1'
assert.ok(origin.hostname === '127.0.0.1' && origin.protocol === 'http:' && origin.pathname === '/' && !origin.search && !origin.username && !origin.password && expected && evidence && pw)
const git = (...args) => execFileSync('git', args, { cwd: repo })
const hash = (body) => createHash('sha256').update(body).digest('hex')
const revision = git('rev-parse', 'HEAD').toString().trim()
assert.equal(revision, expected)
const delta = hash(git('diff','--binary','HEAD','--','src','src-tauri/src','index.html','package.json','vite.config.*'))
if (reviewedDiff) assert.equal(delta, reviewedDiff)
else assert.equal(git('status','--porcelain','--untracked-files=no').toString(), '')
const index = await readFile(path.join(process.env.KINORA_APP_DIST,'index.html'))
const response = await fetch(origin)
assert.ok(response.ok)
assert.equal(hash(Buffer.from(await response.arrayBuffer())), hash(index), 'live app must match built index')
const {version} = JSON.parse(await readFile(path.join(repo,'package.json'),'utf8'))
const req = createRequire(path.resolve(pw))
const { chromium } = req('playwright-core')
const supplied = process.env.KINORA_CHROMIUM
const module = supplied ? null : req('@sparticuz/chromium')
const binary = module?.default ?? module
await mkdir(evidence,{recursive:true})
const report={revision, delta, index:hash(index), baseline, cases:[]}


function boot({version}){
 const key='kinora.genreCustomizations.v1'
 const original=Storage.prototype.setItem
 function once(k,v){if(localStorage.getItem(k)===null)localStorage.setItem(k,JSON.stringify(v))}
 once('kinora.version.v1',version)
 once('kinora.prefs.v2',{viewMode:'desktop',layoutMode:'standard',demoMode:false,contextualGuidance:false})
 once('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],startedAt:1,completedAt:1,updatedAt:1,completedSteps:[],unresolvedRequirements:[],pendingOperations:[],legacyConfigured:false})
 once(key,{version:1,customArtwork:{},customNames:{action:'Fixture custom action'},customAliases:{action:['authored variation']},disabledGenreIds:[],hiddenGenreIds:[],customProviderMappings:{'fixture network': 'action'},lastRefreshedAt:null})
 once('__genre_reset_unrelated_probe',{unchanged:true})
 const observation={refuse:false,failed:0,accepted:0}
 window.__genreResetObservation=observation
 Storage.prototype.setItem=function(k,v){
   if(this===localStorage&&k===key&&Object.keys(JSON.parse(v).customNames).length===0){
    if(observation.refuse){observation.refuse=false;observation.failed++;throw new DOMException('Authored write denial','QuotaExceededError')}
    original.call(this,k,v);observation.accepted++;return
   }
   return original.call(this,k,v)
 }
}
const browser=await chromium.launch({executablePath:supplied??await binary.executablePath(),args:binary?.args,headless:true})
try{
 for(const [width,height] of [[1440,900],[390,844]]){
  const ctx=await browser.newContext({viewport:{width,height},hasTouch:width<600,serviceWorkers:'block',reducedMotion:'reduce'})
  const p=await ctx.newPage(),q={width,height,shots:[],blocked:[],errors:[]};report.cases.push(q)
  try{
   p.setDefaultTimeout(7000);p.on('pageerror',e=>q.errors.push(e.message))
   await ctx.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin===origin.origin||u.protocol==='data:'||u.protocol==='blob:')return r.continue();q.blocked.push(u.origin);return r.abort()})
   await ctx.addInitScript(boot,{version})
   const hit=l=>width<600?l.tap():l.click()
   const panel=p.locator('.genre-settings-wrap')
   const custom=panel.locator('.genre-settings-card-title').filter({hasText:/^Fixture custom action/})
   const button=panel.locator('.genre-settings-topbar').getByRole('button',{name:'Reset',exact:true})
   const dialog=p.getByRole('dialog',{name:'Reset Genre Customisations',exact:true})
   const commit=dialog.getByRole('button',{name:'Reset to Defaults',exact:true})
   const toast=p.getByText('All genre customisations have been reset to factory defaults',{exact:true})
   const data=()=>p.evaluate(()=>({row:localStorage.getItem('kinora.genreCustomizations.v1'),unrelated:localStorage.getItem('__genre_reset_unrelated_probe')}))
   const stats=()=>p.evaluate(()=>({...window.__genreResetObservation}))
   const snap=async tag=>{const b=await p.screenshot();await writeFile(path.join(evidence,width+'-'+tag+'.png'),b);q.shots.push({tag,sha256:hash(b)})}
   await p.goto(new URL('/settings/genres',origin).href)
   await custom.waitFor()
   const old=await data()
   await hit(button);await dialog.waitFor()
   await p.evaluate(()=>{window.__genreResetObservation.refuse=true})
   await hit(commit)
   assert.equal((await stats()).failed,1)
   assert.equal((await stats()).accepted,0)
   assert.deepEqual(await data(),old)
   if(baseline){
    await dialog.waitFor({state:'hidden'});await toast.waitFor();await custom.waitFor({state:'hidden'})
    await snap('false-success')
    await p.reload();await custom.waitFor();assert.deepEqual(await data(),old)
    await snap('old-customisation-returns')
    await hit(button);await dialog.waitFor()
   }else{
    await dialog.getByRole('alert').filter({hasText:/Could not save the genre reset/}).waitFor()
    assert.equal(await custom.count(),1)
    assert.equal(await toast.count(),0)
    await snap('failure-keeps-draft')
   }
   await hit(commit)
   await dialog.waitFor({state:'hidden'});await custom.waitFor({state:'hidden'});await toast.waitFor()
   assert.equal((await stats()).accepted,1)
   const after=await data();assert.equal(after.unrelated,old.unrelated)
   assert.deepEqual(JSON.parse(after.row).customNames,{})
   assert.deepEqual(JSON.parse(after.row).customAliases,{})
   assert.deepEqual(JSON.parse(after.row).customProviderMappings,{})
   await p.reload();await panel.waitFor();assert.deepEqual(await data(),after)
   await custom.waitFor({state:'hidden'});await snap('accepted-cold-readback')
   assert.deepEqual(q.errors,[])
  }finally{await ctx.close()}
 }
}finally{await browser.close();await writeFile(path.join(evidence,'158-genre-reset-report.json'),JSON.stringify(report,null,2))}
