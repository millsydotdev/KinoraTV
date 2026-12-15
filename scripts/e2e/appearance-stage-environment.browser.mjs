// Built production Appearance preview; standard local Chromium harness tools.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'

const root = fileURLToPath(new URL('../../', import.meta.url))
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const git = (...args) => execFileSync('git',args,{cwd:root})
const sha = git('rev-parse','HEAD').toString().trim()
assert.equal(sha,process.env.KINORA_E2E_EXPECTED_SHA)
const diff=git('diff','HEAD','--binary','--','src/screens/Settings.css')
if(process.env.KINORA_E2E_EXPECTED_DIFF_SHA)assert.equal(digest(diff),process.env.KINORA_E2E_EXPECTED_DIFF_SHA)
else assert.equal(diff.length,0,'Supply exact Settings CSS diff SHA for a candidate')
const modules=path.resolve(root,process.env.KINORA_BROWSER_TOOLS??'../browser-tools/node_modules')
const req=createRequire(path.join(modules,'..','package.json'))
const {chromium}=req('playwright-core')
const providedBrowser=process.env.KINORA_CHROMIUM
const loaded=providedBrowser?null:req('@sparticuz/chromium'),bin=loaded?.default??loaded
const index=path.join(root,'dist/index.html')
const output=path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR??path.join(root,'.local','p043-environment'))
const server=await preview({root,configFile:false,preview:{host:'127.0.0.1',port:0,strictPort:true}})
const origin=new URL('http://127.0.0.1:'+server.httpServer.address().port+'/')
const scenes=[['Cinema Dark','low-orbit.jpg'],['Warm Room','welcome-room.png'],['High Detail','glasshouse.jpg']]
const environments=['Mineral Smoke','Graphite Silver','Deep Petrol']
const tint={ 'Mineral Smoke':'#b59d82', 'Graphite Silver':'#8ca6cc', 'Deep Petrol':'#288992' }
async function readNavContrast(stage, page) {
 const inks=await stage.evaluate(root=>{
  const origin=root.getBoundingClientRect(), canvas=document.createElement('canvas')
  canvas.width=canvas.height=1
  const context=canvas.getContext('2d',{willReadFrequently:true})
  const targets=[...root.querySelectorAll('.appearance-studio-stage-nav-item')].map(node=>{
   const color=getComputedStyle(node).color
   context.clearRect(0,0,1,1);context.fillStyle=color;context.fillRect(0,0,1,1)
   const foreground=[...context.getImageData(0,0,1,1).data].slice(0,3)
   const label=[...node.childNodes].find(child=>child.nodeType===Node.TEXT_NODE && child.textContent.trim())
   if(!label)throw new Error('Missing real scene label')
   const range=document.createRange();range.selectNode(label)
   const boxes=[...range.getClientRects()].map(b=>({left:b.left-origin.left,top:b.top-origin.top,width:b.width,height:b.height}))
   return {label:label.textContent.trim(),color,foreground,boxes}
  })
  return {width:origin.width,height:origin.height,targets}
 })
 const hiding=await page.addStyleTag({content:'.appearance-studio-stage-nav-item {color:transparent !important;text-shadow:none !important} .appearance-studio-stage-nav-item svg {visibility:hidden !important}'})
 let bits
 try { bits=await stage.screenshot({animations:'disabled'}) }
 finally { await hiding.evaluate(node=>node.remove()) }
 return page.evaluate(async ({inks,encoded})=>{
  const image=new Image();image.src='data:image/png;base64,'+encoded;await image.decode()
  const canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight
  const context=canvas.getContext('2d',{willReadFrequently:true});context.drawImage(image,0,0)
  const data=context.getImageData(0,0,canvas.width,canvas.height).data
  const l=rgb=>rgb.map(v=>v/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0)
  const sample=(x,y)=>{
   const px=Math.max(0,Math.min(canvas.width-1,Math.round(x*canvas.width/inks.width)))
   const py=Math.max(0,Math.min(canvas.height-1,Math.round(y*canvas.height/inks.height)))
   return [...data.slice((px+py*canvas.width)*4,(px+py*canvas.width)*4+3)]
  }
  return inks.targets.map(({label,color,foreground,boxes})=>{
   let minimum=Infinity,worstBackground=null,samples=0
   for(const b of boxes)for(let row=1;row<=3;row++)for(let col=1;col<=7;col++){
    const bg=sample(b.left+b.width*col/8,b.top+b.height*row/4), a=l(foreground), c=l(bg)
    const ratio=(Math.max(a,c)+.05)/(Math.min(a,c)+.05);samples++
    if(ratio<minimum){minimum=ratio;worstBackground=bg}
   }
   return {label,color,minimum,worstBackground,samples}
  })
 },{inks,encoded:bits.toString('base64')})
}

async function run() {
 const built=await readFile(index), res=await fetch(new URL('/settings/appearance',origin));assert.ok(res.ok)
 assert.equal(digest(Buffer.from(await res.arrayBuffer())),digest(built))
 await mkdir(output,{recursive:true})
 const browser=await chromium.launch({args:bin?.args.filter(arg=>arg!=='--single-process'), executablePath:providedBrowser??await bin.executablePath(), headless:true})
 const report={sha,settingsCssDiffSha256:digest(diff),indexSha256:digest(built),browser:browser.version(),viewports:[]}
 try {
  for(const [width,height,touch] of process.env.KINORA_E2E_NARROW_ONLY==='1'?[[900,900,false]]:[[1440,900,false],[900,900,false],[390,844,true]]) {
   const ctx=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
   const p=await ctx.newPage();p.setDefaultTimeout(6500)
   const errors=[];p.on('pageerror',error=>errors.push(error.message))
   await ctx.route('**/*',route=>new URL(route.request().url()).origin===origin.origin?route.continue():route.abort())
   await ctx.addInitScript(origin=>{
     if(location.origin!==origin||localStorage.getItem('p043-seeded'))return
     localStorage.setItem('p043-seeded','1')
     localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'advanced',step:'done',interests:[],completedSteps:[],pendingOperations:[],unresolvedRequirements:[],startedAt:1,updatedAt:1,completedAt:1,legacyConfigured:false}))
     localStorage.setItem('kinora.version.v1','0.6.2')
   },origin.origin)
   const hit=l=>touch?l.tap():l.click()
   await p.goto(new URL('/settings/appearance',origin).href)
   await p.getByRole('heading',{name:'Live Spatial Studio Stage',exact:true}).waitFor()
   const group=p.getByRole('group',{name:'Preview backdrop scene',exact:true})
   const stage=p.locator('.appearance-studio-stage')
   const environment=p.getByLabel('Spatial environment',{exact:true})
   const getPrefs=()=>p.evaluate(()=>localStorage.getItem('kinora.prefs.v2'))
   const original=await getPrefs()
   const results={width,height,touch,cases:[]};report.viewports.push(results)
   const fine=p.locator('.appearance-customize > summary')
   if(!await fine.evaluate(el=>el.parentElement.open))await hit(fine)
   const draft=p.locator('.appearance-draft-bar')
   for(const theme of width===1440?['dark','light']:['light']){
    await hit(p.getByRole('radio',{name:theme==='light'?/Light Daylight/i:/Dark/i}).first())
    await p.waitForFunction(theme=>theme==='light'?document.documentElement.dataset.theme==='light':document.documentElement.dataset.theme!=='light',theme)
    const byArtwork=new Map()
    for(const env of width===1440?environments:[environments[2]]){
      await environment.selectOption({label:env})
      await draft.getByRole('button',{name:'Discard preview'}).waitFor()
      for(const [name,file] of scenes){
       const control=group.getByRole('button',{name,exact:true})
       await hit(control);assert.equal(await control.getAttribute('aria-pressed'),'true')
       await stage.locator('img').evaluate(img=>img.decode())
       const facts=await stage.evaluate(el=>{
        const a=el.getBoundingClientRect(), panel=el.querySelector('.appearance-studio-stage-panel'), roles=['sidebar','header','search','content','menu']
        const bounds=[...el.querySelectorAll('.appearance-studio-stage-nav,.appearance-studio-stage-header,.appearance-studio-stage-panel,.appearance-studio-stage-menu')].map(n=>{
         const rect=n.getBoundingClientRect();return {className:n.className,left:rect.left-a.left,right:rect.right-a.left,scrollWidth:n.scrollWidth,clientWidth:n.clientWidth}
        })
        const overflow=[...document.querySelectorAll('.settings-page *')].flatMap(n=>{
          const r=n.getBoundingClientRect()
          return r.width>0 && r.right>innerWidth+1 ? [[n.id||n.className,r.right]] : []
         }).slice(0,12)
        return { stageWidth:a.width, overflow, canvas:document.documentElement.scrollWidth, viewport:innerWidth, image:new URL(el.querySelector('img').currentSrc).pathname.split('/').pop(),
         env:getComputedStyle(el).getPropertyValue('--effective-environment-tint').trim(), titleColor:getComputedStyle(panel.querySelector('strong')).color,
         panelBackdrop:getComputedStyle(panel).backgroundColor, sceneShellColumns:getComputedStyle(el.querySelector('.appearance-studio-stage-shell')).gridTemplateColumns,
         roles:roles.map(role=>{
          const roleStyle=getComputedStyle(el.querySelector('[data-material-surface="'+role+'"]'))
          return [role,roleStyle.backgroundColor,roleStyle.backgroundImage,roleStyle.backdropFilter]
         }),bounds }
       })
       results.cases.push({theme,env,scene:name,...facts})
       if(width===900&&name==='Cinema Dark') {
        const filename='900-stage.png'
        results.cases.at(-1).screenshot={filename,sha256:digest(await stage.screenshot({path:path.join(output,filename),animations:'disabled'}))}
       }
       assert.equal(facts.image,file)
       assert.equal(facts.env,tint[env],'mounted stage did not resolve selected environmental tint')
       assert.equal(facts.canvas,facts.viewport,JSON.stringify({stageWidth:facts.stageWidth, overflow:facts.overflow}))
       assert.equal(await getPrefs(),original,'scene or preview saved profile without Apply')
       assert.ok(facts.bounds.every(r=>r.left>=-1&&r.right<=facts.stageWidth+1&&r.scrollWidth<=r.clientWidth+1),JSON.stringify(facts.bounds))
       assert.ok(width!==900 || facts.stageWidth<608, '900px control needs an effectively narrow stage: '+facts.stageWidth)
       if(facts.stageWidth<608)assert.equal(facts.sceneShellColumns.trim().split(/\s+/).length,1,'narrow stage uses two columns inside Settings ('+facts.stageWidth+'px stage)')
       const comparison=byArtwork.get(file)??[];comparison.push(facts);byArtwork.set(file,comparison)
       if(env===environments[2]&&(width===900||name!=='High Detail')){
         const filename=[width,theme,name.replaceAll(' ','-')].join('-')+'.png'
         facts.screenshot={filename,sha256:digest(await stage.screenshot({path:path.join(output,filename),animations:'disabled'}))}
       }
       if(facts.screenshot)results.cases.at(-1).screenshot=facts.screenshot
       if(env===environments[2]){
        const navContrast=await readNavContrast(stage,p)
        results.cases.at(-1).navContrast=navContrast
        assert.equal(navContrast.length,4)
        assert.ok(navContrast.every(x=>x.samples>=21),'every actual label must be sampled')
        {
         const failures=navContrast.filter(x=>x.minimum<4.5)
         assert.deepEqual(failures,[],[width,theme,name].join(' ')+' has sampled navigation contrast below 4.5:1')
        }
       }
      }
    }
    if(width===1440)for(const group of byArtwork.values()){
      assert.equal(new Set(group.map(x=>x.env)).size,3,'environment select does not send 3 unique tints')
      assert.equal(new Set(group.map(x=>x.titleColor)).size,1,'choosing environmental tint changes semantic title ink')
      assert.ok(new Set(group.map(x=>x.panelBackdrop)).size>1,'actual panel surface does not respond to lighting')
    }
   }
   await hit(draft.getByRole('button',{name:'Discard preview',exact:true}))
   assert.equal(await getPrefs(),original)
   if(width===1440){
     await environment.selectOption({label:'Deep Petrol'})
     await hit(draft.getByRole('button',{name:'Apply changes',exact:true}))
     assert.equal(JSON.parse(await getPrefs()).appearance.environmentTint,tint['Deep Petrol'])
     await p.reload({waitUntil:'domcontentloaded'})
     await environment.waitFor()
     assert.equal(await environment.locator('option:checked').textContent(),'Deep Petrol')
     results.applyAndReload=true
   }
   assert.deepEqual(errors,[])
   await ctx.close()
  }
  report.passed=true
 }finally{await writeFile(path.join(output,'receipt.json'),JSON.stringify(report,null,2)+'\n');await browser.close()}
 console.log(JSON.stringify({passed:report.passed,cases:report.viewports.map(v=>[v.width,v.cases.length])}))
}
try { await run() } finally { await server.close() }
