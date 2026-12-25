#!/usr/bin/env node
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import path from 'node:path'
const root=path.resolve(process.env.REPO||'.'),origin=new URL(process.env.KINORA_ORIGIN),out=process.env.KINORA_E2E_EVIDENCE_DIR
assert.ok(out&&origin.protocol==='http:'&&origin.hostname==='127.0.0.1'&&origin.pathname==='/')
const sha=b=>createHash('sha256').update(b).digest('hex')
// These exact pre-existing public catalogue image URLs may be attempted by Home; abort them all.
const presentationImages=new Set(['https://archive.org/services/img/LInferno1911', 'https://archive.org/services/img/LeVoyageDansLaLune1902', 'https://archive.org/services/img/Nosferatu1922', 'https://archive.org/services/img/TheGreatTrainRobbery1903', 'https://upload.wikimedia.org/wikipedia/commons/1/1b/Bunny-bow.png', 'https://upload.wikimedia.org/wikipedia/commons/7/70/Tears_of_Steel_poster.jpg', 'https://upload.wikimedia.org/wikipedia/commons/8/8f/Sintel_poster.jpg', 'https://upload.wikimedia.org/wikipedia/commons/c/c5/Big_buck_bunny_poster_big.jpg', 'https://upload.wikimedia.org/wikipedia/commons/e/e8/Elephants_Dream_s5_both.jpg'])
const git=(...a)=>execFileSync('git',a,{cwd:root}).toString().trim()
const head=git('rev-parse','HEAD');assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA);const srcDelta=git('diff','--binary','HEAD','--','src');if(process.env.KINORA_119_SOURCE_DIFF_SHA)assert.equal(sha(srcDelta),process.env.KINORA_119_SOURCE_DIFF_SHA);else assert.equal(srcDelta,'')
const index=await readFile(path.join(root,'dist/index.html'))
assert.equal(sha(Buffer.from(await(await fetch(origin,{redirect:'error'})).arrayBuffer())),sha(index))
assert.equal(sha(await readFile(path.join(root,'src/screens/Setup.tsx'))),'497892d63208e72b98ae51415df934fe77edcb4ced1ed8881d0493fbb90e627d')
const req=createRequire(process.env.PW_REQUIRE),{chromium}=req('playwright-core')
const browser=await chromium.launch({headless:true,executablePath:process.env.KINORA_CHROMIUM})
await mkdir(out,{recursive:true})
const report={head,tree:git('rev-parse','HEAD^{tree}'),index:sha(index),observations:[],failures:[]}
try{
 for(const [width,height] of [[1440,900],[390,844]]){
  const touch=width===390,ctx=await browser.newContext({viewport:{width,height},hasTouch:touch,serviceWorkers:'block',reducedMotion:'reduce'})
  const requests=[],errors=[],events=[],shots=[]
  await ctx.route('**/*',r=>{let u=new URL(r.request().url());if(u.origin===origin.origin||u.protocol==='data:'||u.href.startsWith('blob:'+origin.origin+'/'))return r.continue();requests.push({origin:u.origin,path:u.pathname,type:r.request().resourceType(),search:u.search});return r.abort()})
  await ctx.addInitScript(()=>{window.a12DeferDocument=crypto.randomUUID()})
  const p=await ctx.newPage();p.setDefaultTimeout(10000);p.on('pageerror',e=>errors.push(e.message))
  const b=(name,parent=p)=>parent.getByRole('button',{name,exact:true})
  const hit=async(l,label)=>{await l.scrollIntoViewIfNeeded();const r=await l.evaluate(n=>{const r=n.getBoundingClientRect(),h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return{x:r.x,y:r.y,right:r.right,bottom:r.bottom,hit:!!h&&n.contains(h)}});assert.ok(r.hit&&r.x>=-1&&r.right<=width+1&&r.y>=-1&&r.bottom<=height+1,JSON.stringify(r));events.push({label,rect:r});if(touch)await l.tap();else await l.press('Enter')}
  const read=()=>p.evaluate(()=>({record:JSON.parse(localStorage.getItem('kinora.onboarding.v2')||'null'),registry:JSON.parse(localStorage.getItem('kinora.profiles.v1')||'[]'),active:localStorage.getItem('kinora.active_profile.v1'),sources:localStorage.getItem('kinora.sources.v1'),library:localStorage.getItem('kinora.library.v2'),doc:window.a12DeferDocument}))
  const snap=async label=>{await p.evaluate(()=>document.fonts.ready);assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));const png=await p.screenshot({animations:'disabled'}),file=width+'-defer-'+label+'.png';await writeFile(path.join(out,file),png);shots.push({file,label,sha256:sha(png)})}
  try{
   await p.goto(new URL('/setup',origin).href);await p.getByRole('heading',{name:'Welcome to Kinora',exact:true,level:1}).waitFor()
   await p.waitForFunction(()=>localStorage.getItem('kinora.active_profile.v1')==='default'&&JSON.parse(localStorage.getItem('kinora.profiles.v1')||'[]').length===1)
   let before=await read();assert.equal(before.registry[0].id,'default');assert.equal(before.registry[0].name,'Primary User');assert.equal(before.registry[0].isKids,false);assert.ok(Number.isFinite(before.registry[0].createdAt));assert.equal(before.active,'default')
   const interest=p.locator('[data-interest="Podcasts"]')
   await hit(interest,'select-podcasts-before-defer');assert.equal(await interest.getAttribute('aria-pressed'),'true');await snap('selected')
   await hit(b('Set up later'),'defer');await p.waitForURL(u=>u.pathname==='/')
   await p.waitForFunction(()=>JSON.parse(localStorage.getItem('kinora.onboarding.v2')||'null')?.status==='deferred')
   let deferred=await read();assert.equal(deferred.doc,before.doc);assert.deepEqual(deferred.record.interests,['podcasts']);assert.equal(deferred.record.step,'welcome');assert.deepEqual(deferred.record.completedSteps,[]);assert.deepEqual(deferred.registry,before.registry);assert.equal(deferred.active,before.active);assert.equal(deferred.sources,before.sources)
   await snap('home')
   const menu=b('Open menu')
   if(await menu.isVisible()){await hit(menu,'open-menu');await p.getByRole('dialog',{name:'Navigation menu',exact:true}).waitFor()}
   await hit(p.locator('aside.sidebar:visible').getByRole('link',{name:'Settings',exact:true}),'settings');await p.waitForURL(u=>u.pathname==='/settings')
   const select=p.getByRole('combobox',{name:'Settings category',exact:true})
   if(touch){await select.waitFor();await select.selectOption('data')}
   else await hit(b('Advanced',p.getByRole('navigation',{name:'Settings sub navigation',exact:true})),'advanced')
   await p.waitForURL(u=>u.pathname==='/settings/data')
   await hit(p.getByRole('link',{name:'Resume setup',exact:true}),'resume');await p.waitForURL(u=>u.pathname==='/setup');await p.getByRole('heading',{name:'Welcome to Kinora',exact:true,level:1}).waitFor()
   assert.equal(await interest.getAttribute('aria-pressed'),'true');let resumed=await read();assert.equal(resumed.doc,before.doc);assert.deepEqual(resumed.record.interests,['podcasts']);assert.deepEqual(resumed.record.completedSteps,[]);await snap('resumed')
   await hit(b('Easy Setup'),'easy');await p.getByRole('heading',{name:'Podcasts',exact:true,level:1}).waitFor()
   let final=await read();assert.equal(final.doc,before.doc);assert.equal(final.record.status,'in_progress');assert.equal(final.record.step,'podcasts');assert.deepEqual(final.record.interests,['podcasts']);assert.deepEqual(final.record.completedSteps,[]);assert.equal(final.sources,before.sources);assert.equal(final.active,before.active);assert.deepEqual(final.registry,before.registry)
   await snap('podcasts');assert.deepEqual(errors,[]);assert.deepEqual(requests.filter(x=>x.type!=='image'||x.search!==''||!presentationImages.has(x.origin+x.path)),[],'No unexpected provider, source, draft or other external request even attempted')
   report.observations.push({width,height,events,shots,blockedPresentationOnly:requests,before,deferred,resumed,final})
  }catch(e){try{await snap('failure')}catch{}report.failures.push({width,error:String(e),requests,errors,events,shots,terminal:await read().catch(()=>null)});throw e}
  finally{await ctx.close()}
 }
}finally{await browser.close();await writeFile(path.join(out,'a12-defer-current.json'),JSON.stringify(report,null,2))}
assert.equal(report.observations.length,2);assert.deepEqual(report.failures,[])
