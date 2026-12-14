import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {execFileSync} from 'node:child_process'
import {mkdir,writeFile} from 'node:fs/promises'
import path from 'node:path'
const require=createRequire(process.env.PW_REQUIRE)
const {chromium}=require('playwright-core')
const pack=require('@sparticuz/chromium');const bin=pack.default??pack
const origin=new URL(process.env.KINORA_DEV_ORIGIN)
const out=process.env.KINORA_CAPTURE_DIR
assert.equal(origin.hostname,'127.0.0.1')
assert.ok(out&&process.env.REPO&&process.env.KINORA_EXPECTED_SHA)
const rev=execFileSync('git',['rev-parse','HEAD'],{cwd:process.env.REPO,encoding:'utf8'}).trim()
assert.equal(rev,process.env.KINORA_EXPECTED_SHA)
assert.equal(execFileSync('git',['diff','--name-only','HEAD','--','src','public'],{cwd:process.env.REPO,encoding:'utf8'}),'')
await mkdir(out,{recursive:true})
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath(),args:bin.args,headless:true})
const report={rev, browser:browser.version(), cases:[], limits:'Local CSS motion, owned art and semantic layers. Not video, GPU, or physical device acceptance.'}
const cases=['graphite','mineral','smoked','warm','cool','light','oled','detail','texture','highlights','gradient','artwork','amber-room','blue-hour-room','overlap']
try {
const c=await browser.newContext({viewport:{width:1440,height:960},reducedMotion:'no-preference',serviceWorkers:'block'})
try {
 const errors=[];const external=[]
 await c.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin===origin.origin||u.protocol==='data:')return r.continue();external.push(u.origin);return r.abort()})
 const page=await c.newPage()
 page.on('pageerror',e=>errors.push(e.message))
 page.setDefaultTimeout(12000)
 await page.addInitScript(()=>localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:1,legacyConfigured:false})))
 await page.goto(new URL('/dev/material-lab',origin).href)
 await page.getByRole('heading',{name:'Material Lab',exact:true}).waitFor()
 await page.evaluate(()=>document.fonts.ready)
 const saved=()=>page.evaluate(()=>Object.fromEntries(['kinora.prefs.v2','kinora.active_profile.v1'].map(k=>[k,localStorage.getItem(k)])))
 const start=await saved()
 const picker=page.getByLabel('Test environment')
 const backdrop=page.locator('.material-lab-backdrop')
 const section=page.locator('section.material-lab-environment')
 assert.deepEqual(await picker.locator('option').evaluateAll(nodes=>nodes.map(el=>el.value)),cases)
 const pause=page.getByRole('button',{name:'Pause environment motion',exact:true})
 const resume=page.getByRole('button',{name:'Resume environment motion',exact:true})
 if(await pause.isVisible()) await pause.click()
 const clipShot=async (name, area=section)=>{
   const rect=await area.evaluate(el=>{el.scrollIntoView({block:'start',behavior:'instant'});const r=el.getBoundingClientRect();return {x:Math.ceil(Math.max(0,r.left+2)),y:Math.ceil(Math.max(0,r.top+2)),width:Math.floor(Math.min(r.width-4,innerWidth-r.left-4)),height:Math.floor(Math.min(r.height-4,innerHeight-Math.max(0,r.top)-4,440))}})
   assert.ok(rect.width>30&&rect.height>30)
   const pic=await page.screenshot({clip:rect})
   if(name) await writeFile(path.join(out,name+'.png'),pic)
   return sha(pic)
 }
 const style=()=>backdrop.evaluate(el=>{const s=getComputedStyle(el);return {image:s.backgroundImage,background:s.backgroundColor,transform:s.transform,animation:s.animationName}})
 for(const id of cases){
   await picker.selectOption(id)
   assert.match(await section.getAttribute('data-lab-scenario'),new RegExp('^'+id+'-'))
   const st=await style()
   assert.equal(st.animation,'none')
   if(id==='artwork'||id.endsWith('-room')){
    const paths=[...st.image.matchAll(/url\(["']?([^"')]+)["']?\)/g)].map(m=>m[1])
    assert.ok(paths.length>=1,id+' has an actual asset')
    for(const asset of paths){
     const im=await page.evaluate(async src=>{const i=new Image();i.src=src;await i.decode();return {w:i.naturalWidth,h:i.naturalHeight,path:new URL(src,location.href).pathname}},asset)
     assert.ok(im.w>100&&im.h>100);report.cases.push({id,asset:im})
    }
   }
   assert.equal(await section.locator('[data-lab-state="resting"][data-lab-variant="baseline"]').count(),2)
   assert.equal(await section.locator('[data-lab-state="resting"][data-lab-variant="candidate"]').count(),2)
   report.cases.push({id,style:st,raster:await clipShot(id)})
 }
 assert.ok(new Set(report.cases.filter(x=>x.raster).map(x=>x.raster)).size>=12)
 const nested=section.locator('[data-material-surface="sidebar"]').filter({hasText:'Navigation surface'})
 assert.equal(await nested.locator('[data-material-surface="popover"]').count(),1)
 assert.ok(await nested.locator('[data-material-surface="popover"]').isVisible())
 report.nested={roles:['sidebar','popover'],raster:await clipShot('nested-sidebar-popover',nested)}
 await picker.selectOption('amber-room')
 const tone=page.getByLabel('Artwork color')
 const before=await section.evaluate(el=>getComputedStyle(el).getPropertyValue('--lab-art-tone'))
 await tone.selectOption('warn')
 const after=await section.evaluate(el=>getComputedStyle(el).getPropertyValue('--lab-art-tone'))
 assert.notEqual(before,after)
 report.artTone={before,after,raster:await clipShot('inherited-warn-tone')}
 await resume.click()
 await section.evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}))
 const first=await style()
 assert.notEqual(first.animation,'none')
 const f1=await clipShot('motion-start')
 await page.waitForTimeout(650)
 const second=await style()
 const f2=await clipShot('motion-next-frame')
 assert.notEqual(first.transform,second.transform)
 assert.notEqual(f1,f2)
 await pause.click()
 await page.waitForTimeout(350)
 const pausedStart=await style()
 const pausedCapture=await clipShot('motion-paused')
 await page.waitForTimeout(350)
 const pausedEnd=await style()
 assert.equal(pausedEnd.animation,'none')
 assert.deepEqual(pausedStart,pausedEnd,'the backdrop itself must stop changing, irrespective of other interactive states')
 report.motion={first,second,frames:[f1,f2],pausedBackdropStable:true,pausedCapture}
 assert.deepEqual(await saved(),start)
 assert.deepEqual(errors,[])
 assert.deepEqual(external,[])
 report.noSavedPreferenceWrites=true
 report.noExternalRequests=true
}finally{await c.close()}
}finally{
 await browser.close()
 await writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n')
}
