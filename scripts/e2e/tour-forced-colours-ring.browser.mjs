#!/usr/bin/env node
// Real tour guidance material in a loopback preview; no native or hardware claims.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
const version = JSON.parse(readFileSync(new URL('../../package.json',import.meta.url),'utf8')).version
const browserModules = path.resolve(process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const { chromium } = await import(pathToFileURL(path.join(browserModules,'playwright-core/index.mjs')))
const binary = process.env.KINORA_CHROMIUM ? null : (await import(pathToFileURL(path.join(browserModules,'@sparticuz/chromium/build/esm/index.js')))).default
const base = new URL(process.env.KINORA_E2E_ORIGIN ?? 'http://127.0.0.1:4191').origin
assert.equal(new URL(base).hostname,'127.0.0.1')
const rev=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
const hash=b=>createHash('sha256').update(b).digest('hex')
const served=await fetch(base+'/settings/appearance')
assert.equal(served.status,200)
const index=hash(readFileSync('dist/index.html'))
assert.equal(hash(Buffer.from(await served.arrayBuffer())),index)
console.log(JSON.stringify({rev,index,sourceDiff:hash(execFileSync('git',['diff','--binary','HEAD','--','src'])),baseline:process.env.KINORA_177_BASELINE==='1'}))
for(const [width,height,touch] of [[1440,900,false],[390,844,true]]) {
 const browser = await chromium.launch({headless:true,args:binary?.args,executablePath:process.env.KINORA_CHROMIUM ?? await binary.executablePath()})
 try{
 const c=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'no-preference',forcedColors:'none',serviceWorkers:'block'})
 try{
  await c.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort())
  await c.addInitScript(version=>{
   if(location.protocol!=='http:'||location.hostname!=='127.0.0.1'||localStorage.getItem('kinora.version.v1'))return
   localStorage.setItem('kinora.version.v1',version)
   localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
   localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:[version],features:[],pendingVersions:[],deferredVersions:[]}))
  },version)
  const p=await c.newPage()
  await p.goto(base+'/help')
  const entry=p.getByRole('button',{name:'Guided tour: Appearance and accessibility',exact:true})
  if(touch)await entry.tap();else await entry.click()
  await p.waitForURL('**/settings/appearance')
  await p.locator('.guided-tour-callout').getByRole('heading',{name:'Choose a coordinated look',exact:true}).waitFor()
  const ring=p.locator('.guided-tour-ring')
  const read=(selector='[data-tour="appearance-product-preset"]')=>ring.evaluate((e,selector)=>{
   const s=getComputedStyle(e),host=e.closest('svg'),cut=host.querySelector('mask rect[fill="black"]');
   const wash=host.querySelector('.guided-tour-focus-wash');
   const target=document.querySelector(selector).getBoundingClientRect();
   const expected=[Math.max(0,target.left-10),Math.max(0,target.top-10),target.width+20,target.height+20];
   const geom=['x','y','width','height'].map(k=>Number(e.getAttribute(k)));
   const color=document.createElement('span');color.style.color='Highlight';document.body.append(color);
   const highlight=getComputedStyle(color).color;color.remove();
   return {stroke:s.stroke,strokeWidth:s.strokeWidth,highlight,animation:s.animationName,filter:s.filter,wash:getComputedStyle(wash).display,pointer:getComputedStyle(host).pointerEvents,
    local:geom.every((n,i)=>Math.abs(n-expected[i])<1)&&['x','y','width','height'].every(k=>e.getAttribute(k)===cut.getAttribute(k)),
    hidden:host.getAttribute('aria-hidden'),motion:matchMedia('(forced-colors: active)').matches};
  },selector)
  await ring.waitFor()
  const settled=async(selector)=>{
   for(let i=0;i<60;i++){
    const geometry=await read(selector);
    if(geometry.local)return geometry;
    await p.evaluate(()=>new Promise(ok=>requestAnimationFrame(ok)));
   }
   assert.fail('Target geometry did not settle with the mask');
  }
  const profile=()=>p.evaluate(()=>Object.fromEntries(Object.keys(localStorage).filter(k=>/tour/i.test(k)).sort().map(k=>[k,localStorage.getItem(k)])));
  const first=await settled();
  const before=await profile();assert.ok(first.local&&first.pointer==='none'&&first.hidden==='true')
  assert.notEqual(first.animation,'none')
  const evidence=process.env.KINORA_E2E_EVIDENCE_DIR
  if(evidence){mkdirSync(evidence,{recursive:true});await p.screenshot({path:path.join(evidence,'177-regular-'+width+'.png')})}
  await p.emulateMedia({forcedColors:'active'})
  await p.waitForFunction(()=>matchMedia('(forced-colors: active)').matches)
  const forced=await settled()
  if(process.env.KINORA_177_BASELINE==='1'){
   assert.ok(forced.wash!=='none'||forced.filter!=='none'||forced.animation!=='none','Baseline leaves the optical-only layer enabled');
  }else{
   assert.equal(forced.animation,'none');assert.equal(forced.stroke,forced.highlight);assert.equal(forced.strokeWidth,'2px')
   assert.equal(forced.wash,'none');assert.equal(forced.filter,'none');
  }
  assert.ok(forced.local&&forced.pointer==='none'&&forced.hidden==='true')
  assert.deepEqual(await profile(),before)
  if(evidence)await p.screenshot({path:path.join(evidence,'177-forced-'+width+'.png')})
  await p.emulateMedia({forcedColors:'none'})
  await p.waitForFunction(()=>!matchMedia('(forced-colors: active)').matches&&getComputedStyle(document.querySelector('.guided-tour-ring')).animationName!=='none')
  assert.deepEqual(await profile(),before)
  let sourceGroup=null;
  if(process.env.KINORA_177_BASELINE!=='1'){
   const hit=l=>touch?l.tap():l.click();
   const callout=p.locator('.guided-tour-callout');
   await hit(callout.getByRole('button',{name:'End tour',exact:true}));
   await callout.waitFor({state:'hidden'});
   await p.goto(base+'/help');
   await hit(p.getByRole('button',{name:'Guided tour: getting started',exact:true}));
   await callout.getByRole('heading',{name:'Open Sources',exact:true}).waitFor();
   const nav=p.locator('[data-tour="nav-sources"]:visible').first();
   if(!await nav.isVisible())await hit(p.locator('[data-tour="nav-toggle"]:visible').first());
   await hit(nav);
   await callout.getByRole('heading',{name:'Add a source',exact:true}).waitFor();
   await hit(p.locator('[data-tour="source-add"]:visible').first());
   await callout.getByRole('heading',{name:'Choose a source type',exact:true}).waitFor();
   const selector='[data-tour="source-type"] .type-picker';
   const group=p.locator(selector).first();
   await group.waitFor();
   assert.ok(await group.getByRole('radio').count()>1);
   sourceGroup=await settled(selector);
   assert.ok(sourceGroup.local&&sourceGroup.pointer==='none');
   if(evidence)await p.screenshot({path:path.join(evidence,'177-source-group-'+width+'.png')});
  }
  console.log(JSON.stringify({width,touch,regular:first,forced,restored:true,sourceGroup}))
 }finally{await c.close()}
 }finally{await browser.close()}
 }
