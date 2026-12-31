// #216: actual authored profile, native browser range and reset interactions.
// No product state injection beyond the initial disposable saved profile.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import path from 'node:path'

const git=args=>execFileSync('git',args,{encoding:'utf8'}).trim()
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const revision=git(['rev-parse','HEAD'])
assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
assert.equal(git(['status','--porcelain','--untracked-files=no']),'')
const origin=new URL(process.env.KINORA_ORIGIN)
assert.match(origin.origin,/^http:\/\/127\.0\.0\.1:\d+$/)
assert.equal(origin.pathname,'/')
assert.ok(!origin.username&&!origin.password&&!origin.search&&!origin.hash)
const out=path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
const width=Number(process.env.KINORA_216_WIDTH)
assert.ok([1440,390,320].includes(width))
const touch=width!==1440
assert.ok(process.env.KINORA_CHROMIUM&&process.env.PW_REQUIRE)
const buildSha=sha(await readFile('dist/index.html'))
const response=await fetch(origin.origin+'/settings/appearance',{redirect:'error'})
assert.ok(response.ok)
assert.equal(sha(Buffer.from(await response.arrayBuffer())),buildSha)
const version=JSON.parse(await readFile('package.json','utf8')).version
const paths=['src/screens/Settings.tsx','src/screens/Settings.css','src/lib/theme.ts','src/lib/typography.ts','src/state/store.tsx','scripts/e2e/appearance-colour-role-reset.browser.mjs']
const source=Object.fromEntries(paths.map(file=>[file,git(['rev-parse',revision+':'+file])]))
const report={revision,tree:git(['rev-parse','HEAD^{tree}']),buildSha,source,width,locale:'de-DE',scope:'Actual Chromium UI with authored saved profiles; not native performance, AT or translated UI certification',phases:[],shots:[],externalAborted:[],errors:[],failure:null}
await mkdir(out,{recursive:true})
const require=createRequire(process.env.PW_REQUIRE)
const {chromium}=require('playwright-core')
let browser,page
const appearance={accentDistribution:'custom',accentIntensity:.75,secondaryAccentMode:'custom',secondaryAccent:'#2659a1',environmentTint:'#345678',roleOverrides:{navigationSelection:.75,contentSelection:1}}
const peerAppearance={accentDistribution:'balanced',accentIntensity:.55,secondaryAccentMode:'automatic',secondaryAccent:null,environmentTint:null,roleOverrides:{navigationSelection:.45}}
const peerId='qa-216-colour-peer'
try {
 browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM,headless:true,chromiumSandbox:true})
 const ctx=await browser.newContext({viewport:{width,height:touch?844:900},deviceScaleFactor:1,hasTouch:touch,locale:'de-DE',reducedMotion:'reduce',serviceWorkers:'block'})
 await ctx.route('**/*',route=>{
   const url=new URL(route.request().url())
   if(url.origin===origin.origin||url.protocol==='data:'||url.href.startsWith('blob:'+origin.origin+'/'))return route.continue()
   report.externalAborted.push({origin:url.origin,type:route.request().resourceType()})
   return route.abort()
 })
 await ctx.addInitScript(({appearance,peerAppearance,peerId,version})=>{
   const put=(key,value)=>{if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(value))}
   const onboarding={version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],pendingOperations:[],unresolvedRequirements:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}
   put('kinora.profiles.v1',[{id:'default',name:'Authored colour owner',avatarColor:'#e50d24',avatarIcon:'user',isKids:false,createdAt:1},{id:peerId,name:'Authored colour peer',avatarColor:'#0b7d74',avatarIcon:'user',isKids:false,createdAt:2}])
   if(localStorage.getItem('kinora.active_profile.v1')===null)localStorage.setItem('kinora.active_profile.v1','default')
   if(localStorage.getItem('kinora.version.v1')===null)localStorage.setItem('kinora.version.v1',version)
   put('kinora.onboarding.v2',onboarding);put('kinora.onboarding.v2.'+peerId,onboarding)
   for(const id of ['default',peerId])put('kinora.whats_new_seen.v2.'+id,{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
   const prefs={appearanceVersion:3,theme:'slate',themeMode:'slate',accent:'teal',customAccent:'#0b7d74',demoMode:false,soundFeedback:false,refreshSchedule:'manual',showMediaRatings:false,guideZoom:2}
   put('kinora.prefs.v2',{...prefs,appearance})
   put('kinora.prefs.v2.'+peerId,{...prefs,theme:'light',themeMode:'light',guideZoom:4,appearance:peerAppearance})
 },{appearance,peerAppearance,peerId,version})
 page=await ctx.newPage()
 page.on('pageerror',error=>report.errors.push(error.message))
 page.setDefaultTimeout(12000)
 const hit=el=>touch?el.tap():el.click()
 const heading=page.getByRole('heading',{name:'Live Spatial Studio Stage',exact:true})
 const summary=page.locator('.appearance-customize > summary')
 const section=page.locator('#set-colour-environment')
 const role=(id)=>section.locator('#accent-role-'+id)
 const row=(id)=>section.locator('.settings-appearance-role:has(#accent-role-'+id+')')
 const nav=role('navigationSelection'),content=role('contentSelection')
 const reset=(name)=>section.getByRole('button',{name,exact:true})
 const bar=page.getByRole('region',{name:'Appearance Studio preview status',exact:true})
 const dirty=bar.getByText('Preview has unapplied changes',{exact:true})
 const clean=bar.getByText('Current profile appearance',{exact:true})
 const snapshot=()=>page.evaluate(peerId=>({
   owner:localStorage.getItem('kinora.prefs.v2'),
   peer:localStorage.getItem('kinora.prefs.v2.'+peerId),
   active:localStorage.getItem('kinora.active_profile.v1'),
   looks:localStorage.getItem('kinora.appearance.looks.v1'),
   peerLooks:localStorage.getItem('kinora.appearance.looks.v1.'+peerId)
 }),peerId)
 const tokens=()=>page.evaluate(()=>{const root=document.documentElement,s=getComputedStyle(root)
   return {selection:s.getPropertyValue('--selection-bg').trim(),navigation:s.getPropertyValue('--nav-selected-bg').trim(),surface:s.getPropertyValue('--surface').trim(),radius:s.getPropertyValue('--r-m').trim(),opacity:s.getPropertyValue('--material-opacity-effective-global').trim(),scale:Number(s.getPropertyValue('--type-scale-body').trim()),fontSize:parseFloat(s.fontSize),locale:navigator.language,lang:root.lang}
 })
 const geometry=()=>section.evaluate(root=>{
   const rect=e=>{const b=e.getBoundingClientRect();return {left:b.left,top:b.top,right:b.right,bottom:b.bottom,width:b.width,height:b.height}}
   const nodes=[...root.querySelectorAll('.settings-appearance-role')]
   const rootRect=rect(root),rootStyle=getComputedStyle(root)
   const content={left:rootRect.left+root.clientLeft+parseFloat(rootStyle.paddingLeft),right:rootRect.left+root.clientLeft+root.clientWidth-parseFloat(rootStyle.paddingRight)}
   // Retain concrete non-role descendant/row boxes, not only the card's
   // aggregate scrollWidth. This distinguishes flex min-content, button
   // wrapping, or a native control from the independently checked roles.
   const other=[...root.querySelectorAll('.settings-toggle-row,.settings-toggle-row > *, .settings-toggle-info > *, .settings-appearance-roles-heading,.settings-appearance-roles-heading > *')].map(e=>{
     const b=rect(e),style=getComputedStyle(e),range=document.createRange()
     range.selectNodeContents(e);const text=range.getBoundingClientRect()
     return {tag:e.tagName,id:e.id,classes:e.className,text:e.textContent.trim().slice(0,200),rect:b,client:e.clientWidth,scroll:e.scrollWidth,
       glyphs:{left:text.left,right:text.right,width:text.width},css:{display:style.display,minWidth:style.minWidth,maxWidth:style.maxWidth,flex:style.flex,whiteSpace:style.whiteSpace,overflowWrap:style.overflowWrap},
       exceedsContent:b.left<content.left-.6||b.right>content.right+.6}
   })
   return {viewport:[innerWidth,innerHeight],documentWidth:document.documentElement.scrollWidth,section:rootRect,sectionWidth:[root.clientWidth,root.scrollWidth],content,other,rows:nodes.map(r=>{
     const items=[...r.children].map(e=>{
       const range=document.createRange();range.selectNodeContents(e)
       const bounds=range.getBoundingClientRect(),style=getComputedStyle(e)
       return {tag:e.tagName,text:e.textContent.trim(),id:e.id,rect:rect(e),glyphs:{left:bounds.left,right:bounds.right,top:bounds.top,bottom:bounds.bottom,width:bounds.width,height:bounds.height},visible:style.display!=='none'&&style.visibility==='visible'&&Number(style.opacity)>0,client:e.clientWidth,scroll:e.scrollWidth}
     })
     return {id:r.querySelector('input')?.id,rect:rect(r),items,client:r.clientWidth,scroll:r.scrollWidth}
   })}
 })
 const checkGeometry=async label=>{
   const witness=await geometry()
   report.phases.push({label,geometry:witness,tokens:await tokens()})
   assert.equal(witness.rows.length,17)
   assert.ok(witness.documentWidth<=width+1&&witness.sectionWidth[1]<=witness.sectionWidth[0]+1,JSON.stringify(witness))
   const within=(a,b)=>a.width>0&&a.height>0&&a.left>=b.left-.6&&a.right<=b.right+.6&&a.top>=b.top-.6&&a.bottom<=b.bottom+.6
   for(const r of witness.rows){
     assert.ok(r.scroll<=r.client+1&&r.rect.left>=-.6&&r.rect.right<=width+.6,JSON.stringify(r))
     for(const item of r.items){
       assert.ok(item.visible&&within(item.rect,r.rect),JSON.stringify(r))
       assert.ok(item.scroll<=item.client+1,JSON.stringify(item))
       if(item.tag==='INPUT'||item.tag==='BUTTON')assert.ok(item.rect.width>=43.5&&item.rect.height>=43.5,JSON.stringify(item))
       if(item.tag!=='INPUT'&&item.glyphs.width>0)assert.ok(within(item.glyphs,r.rect),JSON.stringify(item))
     }
     for(let i=0;i<r.items.length;i++)for(let j=i+1;j<r.items.length;j++){
       const a=r.items[i].rect,b=r.items[j].rect
       assert.ok(a.right<=b.left+.6||b.right<=a.left+.6||a.bottom<=b.top+.6||b.bottom<=a.top+.6,JSON.stringify(r))
     }
   }
 }
 const shot=async label=>{
   const fonts=await page.evaluate(async()=>{await document.fonts.ready;const canvas=document.createElement('canvas').getContext('2d');canvas.font='20px Arial';return {metric:canvas.measureText('Kinora typography').width,loaded:[...document.fonts].filter(f=>f.family.includes('Hanken Grotesk')&&f.status==='loaded').length}})
   assert.ok(fonts.metric>0&&fonts.loaded>0,'Qualified font prerequisite failed')
   const file=width+'-216-'+label+'.png',bytes=await page.screenshot({path:path.join(out,file),animations:'disabled'})
   report.shots.push({file,sha256:sha(bytes),fonts})
 }
 const activateReset=async(button,receiver,mode,label)=>{
   await button.waitFor()
   // Only observe the actual user interaction. No synthetic click or focus.
   if(await dirty.isVisible()){
     // Use browser block-start alignment, which must honor the measured
     // product scroll-padding; no arbitrary centering or manual offset.
     // Playwright's if-needed viewport check alone cannot see a sticky overlay.
     await page.waitForFunction(()=>parseFloat(getComputedStyle(document.scrollingElement).getPropertyValue('--appearance-draft-scroll-padding'))>0)
     await button.evaluate(el=>el.scrollIntoView({block:'start',inline:'nearest',behavior:'instant'}))
   }else await button.scrollIntoViewIfNeeded()
   const actual=await button.evaluate(el=>{const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,hit=document.elementFromPoint(x,y)
     window.__216ResetProbe={target:el,clicks:0,keys:0}
     el.addEventListener('keydown',ev=>{if(ev.isTrusted&&ev.key==='Enter')window.__216ResetProbe.keys++},{capture:true,once:true})
     el.addEventListener('click',ev=>{if(ev.isTrusted)window.__216ResetProbe.clicks++},{capture:true,once:true})
     const draft=document.querySelector('.appearance-draft-bar.is-dirty'),bar=draft?.getBoundingClientRect()
     const padding=parseFloat(getComputedStyle(document.scrollingElement).scrollPaddingBlockStart)||0
     const inset=draft?parseFloat(getComputedStyle(draft).top):0
     return {width:r.width,height:r.height,top:r.top,bottom:r.bottom,hit:!!hit&&(hit===el||el.contains(hit)),within:r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1,padding,bar:bar?{top:bar.top,bottom:bar.bottom,height:bar.height,inset}:null,scrollY:scrollY}
   })
   assert.ok(actual.width>=43.5&&actual.height>=43.5&&actual.within&&actual.hit,JSON.stringify(actual))
   if(actual.bar){assert.ok(actual.padding>=actual.bar.height+actual.bar.inset+7,JSON.stringify(actual));assert.ok(actual.top>=actual.bar.bottom-.6,JSON.stringify(actual))}
   if(mode==='keyboard')await button.press('Enter');else await hit(button)
   await button.waitFor({state:'detached'})
   const focus=await receiver.evaluate(el=>{
     const r=el.getBoundingClientRect(),bar=document.querySelector('.appearance-draft-bar.is-dirty')?.getBoundingClientRect()
     return {owned:document.activeElement===el,rect:{top:r.top,bottom:r.bottom,left:r.left,right:r.right,width:r.width,height:r.height},bar:bar?{top:bar.top,bottom:bar.bottom,left:bar.left,right:bar.right}:null,
       obscured:!!bar&&r.left<bar.right&&r.right>bar.left&&r.top<bar.bottom&&r.bottom>bar.top}
   })
   assert.ok(focus.owned,'Reset must restore exact surviving receiver focus')
   assert.ok(!focus.obscured,JSON.stringify(focus))
   const probe=await page.evaluate(()=>({clicks:window.__216ResetProbe.clicks,keys:window.__216ResetProbe.keys}))
   assert.equal(probe.clicks,1);if(mode==='keyboard')assert.equal(probe.keys,1)
   report.phases.push({label,mode,actual,probe,focus:await receiver.getAttribute('id'),focusGeometry:focus,tokens:await tokens()})
   await shot(label)
 }
 const open=async()=>{await heading.waitFor();if(!await summary.evaluate(el=>el.parentElement.open))await hit(summary);await nav.waitFor()}
 const expectRole=async(id,value,status)=>{
   assert.equal(await role(id).inputValue(),String(value))
   assert.equal(await role(id).getAttribute('aria-valuetext'),value+' percent accent influence')
   assert.equal(await row(id).locator('output').innerText(),value+'%')
   assert.equal(await row(id).locator('label small').innerText(),status)
 }
 const intensity=()=>section.getByRole('slider',{name:'Accent intensity',exact:true}).inputValue()
 const beforeToken=async expected=>assert.match((await tokens()).selection,new RegExp('(?:^|\\s)'+expected+'%'))
 await page.goto(origin.origin+'/settings/appearance',{waitUntil:'domcontentloaded'})
 await open();await clean.waitFor()
 const baseline=await snapshot(),initial=await tokens()
 assert.equal(baseline.active,'default')
 assert.deepEqual(JSON.parse(baseline.owner).appearance,appearance)
 assert.deepEqual(JSON.parse(baseline.peer).appearance,peerAppearance)
 await expectRole('navigationSelection',75,'Custom');await expectRole('contentSelection',100,'Custom')
 assert.equal(Number(await intensity()),.75)
 await beforeToken(21)
 await checkGeometry('01-default-geometry')
 await activateReset(reset('Reset Navigation selection to inherited'),nav,'keyboard','02-keyboard-role-reset')
 await dirty.waitFor()
 await expectRole('navigationSelection',35,'Inherited');await expectRole('contentSelection',100,'Custom')
 assert.notEqual((await tokens()).navigation,initial.navigation)
 await beforeToken(21);assert.deepEqual(await snapshot(),baseline)

 // Actual native range keyboard ownership at the inherited receiver.
 await nav.press('ArrowRight')
 assert.equal(await nav.getAttribute('step'),'1')
 await expectRole('navigationSelection',36,'Custom')
 await expectRole('contentSelection',100,'Custom')
 await activateReset(reset('Reset Navigation selection to inherited'),nav,'pointer','03-pointer-role-reset')
 await expectRole('navigationSelection',35,'Inherited');await beforeToken(21)
 await activateReset(reset('Reset Content selection to inherited'),content,'pointer','04-content-reset')
 await expectRole('contentSelection',30,'Inherited')
 await beforeToken(6);assert.equal(Number(await intensity()),.75)
 assert.deepEqual(await snapshot(),baseline)
 await hit(bar.getByRole('button',{name:'Discard preview',exact:true}));await clean.waitFor()
 await expectRole('navigationSelection',75,'Custom');await expectRole('contentSelection',100,'Custom');await beforeToken(21)
 assert.deepEqual(await tokens(),initial);assert.deepEqual(await snapshot(),baseline)

 // Enlarged actual app typography with non-default browser locale. The UI
 // currently has English labels; do not simulate translation or claim it.
 const scale=page.getByRole('slider',{name:'Global text scale',exact:true})
 await scale.press('End')
 assert.equal(await scale.inputValue(),'150')
 await page.waitForFunction(()=>Number(getComputedStyle(document.documentElement).getPropertyValue('--type-scale-body').trim())===1.5)
 const enlarged=await tokens()
 assert.ok(enlarged.fontSize>initial.fontSize);assert.match(enlarged.locale,/^de-DE$/i)
 assert.deepEqual(await snapshot(),baseline)
 await checkGeometry('05-enlarged-locale-geometry')
 await nav.scrollIntoViewIfNeeded();await shot('05-enlarged-locale-geometry')
 await activateReset(reset('Reset all roles'),nav,'pointer','06-all-reset-enlarged')
 await expectRole('navigationSelection',35,'Inherited');await expectRole('contentSelection',30,'Inherited');await beforeToken(6)
 assert.equal(await reset('Reset all roles').count(),0)
 assert.equal(Number(await intensity()),.75)
 assert.deepEqual(await snapshot(),baseline)
 await checkGeometry('07-enlarged-inherited-geometry')
 // Draft-only enlargement is discarded, then identical resets applied at
 // baseline size; keep unrelated typography, geometry and material.
 await hit(bar.getByRole('button',{name:'Discard preview',exact:true}));await clean.waitFor()
 assert.deepEqual(await tokens(),initial);assert.deepEqual(await snapshot(),baseline)
 await expectRole('navigationSelection',75,'Custom');await expectRole('contentSelection',100,'Custom')
 await activateReset(reset('Reset all roles'),nav,'keyboard','08-all-reset-keyboard')
 await beforeToken(6)
 const colourSource=section.getByRole('combobox',{name:'Secondary accent source',exact:true})
 const tint=section.getByLabel('Environmental tint colour',{exact:true})
 await activateReset(reset('Reset to Automatic'),colourSource,'keyboard','09-secondary-reset')
 assert.equal(await colourSource.inputValue(),'automatic')
 assert.equal(await tint.inputValue(),'#345678')
 await activateReset(reset('Clear tint'),tint,'pointer','10-tint-reset')
 assert.equal(await tint.inputValue(),'#37758c')
 assert.match(await section.locator('#appearance-tint-status').innerText(),/Inherited from the secondary accent \(#37758C\)/)
 assert.equal(await reset('Clear tint').count(),0)
 assert.equal(Number(await intensity()),.75);await beforeToken(6)
 assert.deepEqual(await snapshot(),baseline)
 await hit(bar.getByRole('button',{name:'Apply changes',exact:true}));await clean.waitFor()
 const committed=await snapshot(),saved=JSON.parse(committed.owner)
 assert.deepEqual(saved.appearance,{...appearance,roleOverrides:{},secondaryAccentMode:'automatic',secondaryAccent:null,environmentTint:null})
 for(const k of ['active','peer','looks','peerLooks'])assert.equal(committed[k],baseline[k])
 for(const k of ['theme','themeMode','accent','customAccent','demoMode','showMediaRatings','guideZoom'])assert.equal(saved[k],JSON.parse(baseline.owner)[k])
 assert.equal(saved.typography.textScale,100)
 const committedTokens=await tokens()
 for(const k of ['radius','opacity','scale','fontSize'])assert.equal(committedTokens[k],initial[k])
 await page.reload({waitUntil:'domcontentloaded'});await open();await clean.waitFor()
 await expectRole('navigationSelection',35,'Inherited');await expectRole('contentSelection',30,'Inherited')
 await beforeToken(6);assert.equal(Number(await intensity()),.75)
 assert.equal(await reset('Reset all roles').count(),0)
 assert.deepEqual(await tokens(),committedTokens)
 assert.deepEqual(await snapshot(),committed)
 await checkGeometry('11-cold-saved-geometry');await nav.scrollIntoViewIfNeeded();await shot('11-cold-saved')
 assert.deepEqual(report.errors,[])
 report.saved={appearance:saved.appearance,peerUnchanged:true,baselineTokens:initial,committedTokens,coldReload:true}
}catch(error){report.failure=String(error?.stack??error);if(page){try{const file=width+'-216-failure.png',bytes=await page.screenshot({path:path.join(out,file),animations:'disabled'});report.shots.push({file,sha256:sha(bytes),failure:true})}catch{}}throw error}
finally{await browser?.close();await writeFile(path.join(out,width+'-216-colour-role-reset.json'),JSON.stringify(report,null,2)+'\n')}
