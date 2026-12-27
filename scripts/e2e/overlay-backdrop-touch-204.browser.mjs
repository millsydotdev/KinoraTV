import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdir, readFile, writeFile, lstat, readdir } from 'node:fs/promises'
import path from 'node:path'
import { captureOverlayFonts } from './overlay-204-browser-fonts.mjs'

const head=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA)
const tree=execFileSync('git',['rev-parse','HEAD^{tree}'],{encoding:'utf8'}).trim()
assert.match(tree,/^[a-f0-9]{40}$/)
function verifySource(){
  assert.equal(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),head)
  assert.equal(execFileSync('git',['status','--porcelain','--untracked-files=all'],{encoding:'utf8'}).trim(),'','No uncommitted or untracked repository inputs')
  const ignored=execFileSync('git',['ls-files','--others','--ignored','--exclude-standard','-z','--','src','public','scripts','.github','.githooks','*.config.*','package*.json','tsconfig*.json','.env*',':(exclude,glob)node_modules/**',':(exclude,glob)**/node_modules/**'],{encoding:'utf8'})
  assert.equal(ignored,'','No ignored source/config inputs')
}
verifySource()
const origin=new URL(process.env.KINORA_ORIGIN??process.env.KINORA_E2E_ORIGIN).origin
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const out=path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
await mkdir(out,{recursive:true})
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const manifestPath=process.env.KINORA_E2E_DIST_MANIFEST
const manifestDigest=process.env.KINORA_E2E_DIST_MANIFEST_SHA256
assert.ok(manifestPath&&path.isAbsolute(manifestPath)&&/^[a-f0-9]{64}$/.test(manifestDigest??''),
  'Use the independently generated qualified build manifest and exact digest')
const manifest=await readFile(manifestPath)
assert.equal(sha(manifest),manifestDigest)
const expected=new Map()
for(const line of manifest.toString('utf8').trimEnd().split('\n')){
  const match=/^([a-f0-9]{64})  (dist\/[^\\]+)$/.exec(line)
  assert.ok(match,'Malformed qualified build manifest row')
  const file=match[2]
  assert.ok(file.split('/').every(part=>part&&part!=='.'&&part!=='..')&&!expected.has(file),'Invalid or duplicate build path')
  expected.set(file,match[1])
}
assert.ok(expected.has('dist/index.html'))
async function verifyDist(){
  assert.equal(sha(await readFile(manifestPath)),manifestDigest)
  const actual=[]
  async function walk(dir){
    const stat=await lstat(dir)
    assert.ok(stat.isDirectory()&&!stat.isSymbolicLink(),'Build directory must be ordinary')
    for(const name of await readdir(dir)){
      const file=path.posix.join(dir,name)
      const entry=await lstat(file)
      if(entry.isDirectory()&&!entry.isSymbolicLink())await walk(file)
      else{
        assert.ok(entry.isFile()&&!entry.isSymbolicLink()&&expected.has(file),'Unexpected/nonregular build path')
        assert.equal(sha(await readFile(file)),expected.get(file),'Exact built bytes changed')
        const after=await lstat(file)
        assert.equal(after.ino,entry.ino);assert.equal(after.dev,entry.dev);assert.equal(after.size,entry.size)
        assert.equal(after.mtimeMs,entry.mtimeMs);assert.equal(after.ctimeMs,entry.ctimeMs)
        actual.push(file)
      }
    }
  }
  await walk('dist')
  assert.deepEqual(actual.sort(),[...expected.keys()].sort())
}
await verifyDist()
const index=await readFile('dist/index.html')
const served=await fetch(origin+'/')
assert.equal(served.ok,true)
assert.deepEqual(Buffer.from(await served.arrayBuffer()),index)
const version=JSON.parse(await readFile('package.json','utf8')).version
const require=createRequire(process.env.PW_REQUIRE)
const {chromium}=require('playwright-core')
assert.ok(process.env.KINORA_CHROMIUM,'Use the integrity-verified, sandboxed hosted browser')
const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.KINORA_CHROMIUM})
const report={head,tree,distIndexSha256:sha(index),qualifiedDistManifestSha256:manifestDigest,records:[],failures:[],screenshots:{}}
const snap=async(page,name)=>{
  const bytes=await page.screenshot({path:path.join(out,name+'.png'),animations:'disabled'})
  report.screenshots[name]=sha(bytes)
  return bytes
}
try {
  for(const [width,height] of [[1440,900],[390,844],[568,320]]) {
    const context=await browser.newContext({viewport:{width,height},hasTouch:width!==1440,reducedMotion:'reduce',serviceWorkers:'block'})
    const page=await context.newPage()
    const errors=[]
    const foreignAttempts=[]
    const fonts=[]
    const servedAssets=new Map()
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(10_000)
    try {
      await context.route('**/*',async route=>{
        const request=route.request(),url=new URL(request.url())
        if(url.origin!==origin){
          if(url.protocol==='data:'||(url.protocol==='blob:'&&url.href.startsWith('blob:'+origin+'/')))return route.continue()
          assert.ok(foreignAttempts.length<1000,'Foreign request accounting bound exceeded')
          foreignAttempts.push({origin:url.origin,pathname:url.pathname,type:request.resourceType(),action:'blocked'})
          return route.abort()
        }
        if(!['script','stylesheet','font'].includes(request.resourceType()))return route.continue()
        try{
          const file='dist'+decodeURIComponent(url.pathname)
          assert.ok(expected.has(file)&&request.method()==='GET','Unexpected executable/style/font request')
          const response=await route.fetch({maxRedirects:0})
          assert.equal(response.status(),200)
          const body=await response.body(),digest=sha(body)
          assert.equal(digest,expected.get(file),'Actual served executable/style/font bytes differ from build manifest')
          servedAssets.set(file,{file,digest,type:request.resourceType()})
          await route.fulfill({response,body})
        }catch(error){errors.push(String(error));await route.abort().catch(()=>{})}
      })
      await context.addInitScript(version=>{
        // The production profile-recovery path rejects an existing version
        // and onboarding marker without a valid disposable profile registry.
        if(localStorage.getItem('kinora.version.v1'))return
        const put=(key,value)=>localStorage.setItem(key,JSON.stringify(value))
        const owner={id:'default',name:'Overlay fixture owner',avatarColor:'#e50d24',avatarIcon:'user',isKids:false,createdAt:1}
        put('kinora.profiles.v1',[owner])
        localStorage.setItem('kinora.active_profile.v1',owner.id)
        localStorage.setItem('kinora.last_session.v1','/library?tab=collections')
        localStorage.setItem('kinora.version.v1',version)
        put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
        put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
        put('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',refreshSchedule:'manual',soundFeedback:false})
      },version)
      await page.goto(origin+'/library?tab=collections')
      const header=page.locator('header.page-header')
      const opener=header.getByRole('button',{name:'Open Quick Search Modal',exact:true})
      await header.locator('#header-search-input').waitFor({state:'attached'})
      const openerVisible=await opener.isVisible()
      const restore=openerVisible?opener:header.getByRole('button',{name:'Open menu',exact:true})
      await restore.waitFor({state:'visible'})
      fonts.push({route:'library',...await captureOverlayFonts(page)})
      await restore.focus()
      assert.equal(await restore.evaluate(el=>el===document.activeElement),true)
      if(openerVisible)await opener.press('Enter')
      else await page.keyboard.press('/')
      const dialog=page.getByRole('dialog',{name:'Quick Search',exact:true})
      await dialog.waitFor()
      const input=dialog.getByLabel('Quick search query input',{exact:true})
      const query='Owned overlay selection'
      await input.fill(query)
      assert.equal(await input.inputValue(),query)
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
      const points=await dialog.evaluate(backdrop=>{
        const panel=backdrop.querySelector('.quick-search-modal')
        if(!panel)throw Error('Real Quick Search panel missing')
        const b=panel.getBoundingClientRect()
        const x=Math.floor(b.left+b.width/2), y=Math.floor(b.top)-2
        const innerY=Math.ceil(b.top)+3
        const outside=document.elementFromPoint(x,y),inside=document.elementFromPoint(x,innerY)
        if(outside!==backdrop||!panel.contains(inside))throw Error('No exact backdrop-to-inner boundary usable for captured-touch proof')
        return {x,y,innerY,panel:{left:b.left,top:b.top,width:b.width,height:b.height}}
      })
      await dialog.evaluate(backdrop=>{
        window.owned204Backdrop=backdrop
        window.owned204Gestures=[]
        for(const type of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture','click'])document.addEventListener(type,event=>{
          const current=window.owned204Backdrop,panel=current.querySelector('.quick-search-modal')
          const hit=document.elementFromPoint(event.clientX,event.clientY)
          if(window.owned204Gestures.length>=200)throw Error('Gesture trace exceeds bounded inventory')
          window.owned204Gestures.push({type,trusted:event.isTrusted,pointerType:event.pointerType??null,pointerId:event.pointerId??null,
            targetBackdrop:event.target===current,hitBackdrop:hit===current,hitInside:panel?.contains(hit)===true,
            x:event.clientX,y:event.clientY,detail:event.detail??0})
        },true)
      })
      const assetReceipt=()=> {
        const assets=[...servedAssets.values()]
        assert.ok(assets.some(asset=>asset.type==='script')&&assets.some(asset=>asset.type==='stylesheet')&&
          assets.some(asset=>asset.type==='font'&&/hanken[-_]?grotesk/i.test(path.basename(asset.file))),
          'Actual browser executable, CSS and Hanken font responses required')
        return assets
      }
      if(width===1440){
        await page.mouse.click(points.x,points.y)
        await dialog.waitFor({state:'hidden'})
        const mouse=await page.evaluate(()=>window.owned204Gestures)
        const admitted=mouse.filter(e=>e.trusted&&e.hitBackdrop&&['pointerdown','pointerup','click'].includes(e.type))
        assert.deepEqual(admitted.map(e=>e.type),['pointerdown','pointerup','click'])
        assert.ok(admitted.every(e=>e.pointerType==='mouse'&&e.pointerId===admitted[0].pointerId))
        assert.equal(await restore.evaluate(el=>el===document.activeElement),true)
        const create=page.getByRole('button',{name:'New collection',exact:true})
        await create.focus()
        await create.click()
        const nativeDialog=page.getByRole('dialog',{name:'New collection',exact:true})
        await nativeDialog.waitFor()
        const nativePoint=await nativeDialog.evaluate(el=>{
          if(!el.matches(':modal')||document.querySelectorAll(':modal').length!==1)throw Error('One actual native modal required')
          const b=el.getBoundingClientRect(),x=Math.floor(b.left+b.width/2),y=Math.floor(b.top)-4
          if(y<0||document.elementFromPoint(x,y)!==el)throw Error('No genuine native backdrop hit')
          window.owned204Backdrop=el
          window.owned204Gestures.length=0
          return {x,y,rect:{left:b.left,top:b.top,right:b.right,bottom:b.bottom}}
        })
        await snap(page,'1440-native-dialog-open')
        await page.mouse.click(nativePoint.x,nativePoint.y)
        await nativeDialog.waitFor({state:'hidden'})
        const nativeMouse=await page.evaluate(()=>window.owned204Gestures)
        const nativeAdmitted=nativeMouse.filter(e=>e.trusted&&e.targetBackdrop&&['pointerdown','pointerup','click'].includes(e.type))
        assert.deepEqual(nativeAdmitted.map(e=>e.type),['pointerdown','pointerup','click'])
        assert.ok(nativeAdmitted.every(e=>e.pointerType==='mouse'&&e.pointerId===nativeAdmitted[0].pointerId))
        assert.equal(await create.evaluate(el=>el===document.activeElement),true)
        assert.deepEqual(errors,[])
        report.records.push({width,height,mouse,nativePoint,nativeMouse,assets:assetReceipt(),nativeAndCustomMouseDismissal:true,openerRestored:true,fonts,foreignAttempts})
        continue
      }
      const cdp=await context.newCDPSession(page)
      const start=async (x,y)=>cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1,radiusX:1,radiusY:1}]})
      const move=async (x,y)=>cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y,id:1,radiusX:1,radiusY:1}]})
      const end=async ()=>cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
      await snap(page,width+'-open')
      // This 5–6 px boundary crossing is less than the product's tap slop:
      // the actual point, not movement rejection, must protect this case.
      await start(points.x,points.y)
      await move(points.x,points.innerY)
      await end()
      await page.waitForFunction(()=>window.owned204Gestures.some(e=>e.type==='click'&&e.trusted),undefined,{timeout:2500})
      const trace=await page.evaluate(()=>window.owned204Gestures)
      const capture=trace.find(e=>e.type==='pointerup'&&e.trusted&&e.pointerType==='touch'&&e.targetBackdrop&&e.hitInside)
      const click=trace.find(e=>e.type==='click'&&e.trusted&&e.targetBackdrop&&e.detail>0)
      assert.ok(trace.some(e=>e.type==='pointerdown'&&e.trusted&&e.pointerType==='touch'&&e.targetBackdrop&&e.hitBackdrop),'real touch began on exact backdrop')
      assert.ok(capture&&click,'browser did not reproduce captured touch pointerup and click; not a product pass')
      assert.equal(await dialog.isVisible(),true,'captured touch released inside must not dismiss')
      assert.equal(await input.inputValue(),query)
      await snap(page,width+'-captured-release-retained')
      // The next real keyboard step must remain inside the same still-open
      // modal, even if the OS/browser blurred the input during the touch.
      await page.keyboard.press('Tab')
      assert.equal(await dialog.evaluate(el=>el.contains(document.activeElement)),true)
      // The native pointerup commits before window's bubble listener.
      // An intervening synthetic click or foreign pointerdown must retire
      // that release; the following genuine CDP click must not adopt it.
      const interposed=[]
      for(const kind of ['synthetic','foreign','same-node-aba']){
        await page.evaluate(kind=>{
          window.owned204Gestures.length=0
          window.addEventListener('pointerup',event=>{
            if(!event.isTrusted||event.target!==window.owned204Backdrop)throw Error('Wrong native release source')
            if(kind==='same-node-aba'){
              const backdrop=window.owned204Backdrop,parent=backdrop.parentNode,next=backdrop.nextSibling
              if(!parent||!backdrop.isConnected)throw Error('No exact live Quick Search backdrop for ABA')
              parent.removeChild(backdrop)
              parent.insertBefore(backdrop,next)
              if(!backdrop.isConnected||backdrop!==window.owned204Backdrop)throw Error('Same physical backdrop required')
              window.owned204Gestures.push({type:kind,trusted:false,targetBackdrop:true})
              return
            }
            const target=kind==='synthetic'?window.owned204Backdrop:window.owned204Backdrop.querySelector('.quick-search-modal')
            target.dispatchEvent(new PointerEvent(kind==='synthetic'?'click':'pointerdown',{
              bubbles:true,cancelable:true,pointerId:event.pointerId,pointerType:event.pointerType,isPrimary:true,
              button:0,detail:1,clientX:event.clientX,clientY:event.clientY,
            }))
          },{once:true})
        },kind)
        await start(points.x,points.y)
        await end()
        await page.waitForFunction(()=>window.owned204Gestures.some(e=>e.type==='click'&&e.trusted),undefined,{timeout:2500})
        const events=await page.evaluate(()=>window.owned204Gestures)
        const release=events.findIndex(e=>e.type==='pointerup'&&e.trusted&&e.targetBackdrop&&e.hitBackdrop)
        const inserted=events.findIndex(e=>!e.trusted&&(kind.endsWith('-aba')?e.type===kind:e.type===(kind==='synthetic'?'click':'pointerdown')&&e.targetBackdrop===(kind==='synthetic')))
        const final=events.findIndex(e=>e.type==='click'&&e.trusted&&e.targetBackdrop)
        assert.ok(release>=0&&inserted>release&&final>inserted,'Intervening event must precede the actual native click')
        assert.equal(await dialog.isVisible(),true)
        assert.equal(await input.inputValue(),query)
        interposed.push({kind,events})
      }
      // Retire the actual physical DOM owner while a genuine touch is
      // held, open a successor through real keyboard actions, then release
      // the old pointer. The new renderer must remain live.
      await page.evaluate(()=>{window.owned204Gestures.length=0})
      await start(points.x,points.y)
      await input.focus()
      await page.keyboard.press('Escape')
      await dialog.waitFor({state:'hidden'})
      await restore.focus()
      if(openerVisible)await opener.press('Enter')
      else await page.keyboard.press('/')
      await dialog.waitFor()
      const replaced=await dialog.evaluate(backdrop=>{
        const previous=window.owned204Backdrop
        window.owned204Backdrop=backdrop
        return previous!==backdrop&&!previous.isConnected&&backdrop.isConnected
      })
      assert.equal(replaced,true,'New physical overlay occurrence required')
      await input.fill(query)
      await end()
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
      assert.equal(await dialog.isVisible(),true)
      assert.equal(await input.inputValue(),query)
      const replacementTrace=await page.evaluate(()=>window.owned204Gestures)
      assert.ok(replacementTrace.some(e=>e.type==='pointerdown'&&e.trusted&&e.targetBackdrop),'Old physical owner had a genuine held touch')
      await snap(page,width+'-retired-owner-retained')
      await page.evaluate(()=>{window.owned204Gestures.length=0})
      await start(points.x,points.y)
      await end()
      await dialog.waitFor({state:'hidden'})
      const accepted=await page.evaluate(()=>window.owned204Gestures)
      const down=accepted.find(e=>e.type==='pointerdown'&&e.trusted&&e.hitBackdrop)
      const up=accepted.find(e=>e.type==='pointerup'&&e.trusted&&e.hitBackdrop)
      const clicked=accepted.find(e=>e.type==='click'&&e.trusted&&e.hitBackdrop)
      assert.ok(down&&up&&clicked&&down.pointerId===up.pointerId&&up.pointerId===clicked.pointerId&&
        down.pointerType==='touch'&&up.pointerType==='touch'&&clicked.pointerType==='touch',
        'genuine tap closure must use exact trusted native pointer association')
      assert.equal(await restore.evaluate(el=>el===document.activeElement),true,'after true dismissal, restore exact opener focus')
      assert.deepEqual(errors,[])
      await snap(page,width+'-true-dismissal')
      // Quick Search is a direct document.body portal: its only ancestor
      // would be body or html, not a disposable actual overlay owner. Use
      // the real nested Artwork Library page and its actual upload modal
      // (no file selected or assignment committed) for ancestor retirement.
      await page.goto(origin+'/artwork')
      const artworkOpener=page.getByRole('button',{name:'Upload & Assign Artwork',exact:true})
      await artworkOpener.tap()
      const artwork=page.getByRole('dialog',{name:'Upload & Assign Custom Artwork',exact:true})
      await artwork.waitFor()
      fonts.push({route:'artwork',...await captureOverlayFonts(page)})
      const artPoint=await artwork.evaluate(card=>{
        const backdrop=card.closest('.artwork-modal-backdrop'),owner=backdrop?.parentElement
        if(!backdrop||!owner?.matches('.artwork-library-page')||!owner.isConnected)throw Error('No exact production nested artwork overlay owner')
        const b=card.getBoundingClientRect(),x=Math.floor(b.left+b.width/2),y=Math.floor(b.top)-3
        if(y<0||document.elementFromPoint(x,y)!==backdrop)throw Error('No actual artwork backdrop hit')
        window.owned204Backdrop=backdrop
        window.owned204Gestures=[]
        for(const type of ['pointerdown','pointerup','click'])document.addEventListener(type,event=>{
          if(window.owned204Gestures.length>=200)throw Error('Gesture trace exceeds bounded inventory')
          window.owned204Gestures.push({type,trusted:event.isTrusted,pointerType:event.pointerType??null,pointerId:event.pointerId??null,
            targetBackdrop:event.target===backdrop,hitBackdrop:document.elementFromPoint(event.clientX,event.clientY)===backdrop,detail:event.detail??0})
        },true)
        window.addEventListener('pointerup',event=>{
          if(!event.isTrusted||event.target!==backdrop||document.elementFromPoint(event.clientX,event.clientY)!==backdrop)throw Error('Wrong native nested backdrop release')
          const parent=owner.parentNode,next=owner.nextSibling
          if(!parent||!owner.contains(backdrop))throw Error('Nested ancestor ownership retired unexpectedly')
          parent.removeChild(owner)
          parent.insertBefore(owner,next)
          if(!owner.isConnected||!backdrop.isConnected||backdrop.parentElement!==owner)throw Error('Same physical nested ancestor and backdrop required')
          window.owned204Gestures.push({type:'ancestor-aba',trusted:false,targetBackdrop:true})
        },{once:true})
        return {x,y,ownerClass:owner.className}
      })
      await start(artPoint.x,artPoint.y)
      await end()
      await page.waitForFunction(()=>window.owned204Gestures.some(e=>e.type==='click'&&e.trusted),undefined,{timeout:2500})
      const ancestor=await page.evaluate(()=>window.owned204Gestures)
      const ancestorDown=ancestor.find(e=>e.type==='pointerdown'&&e.trusted&&e.targetBackdrop&&e.hitBackdrop)
      const ancestorRelease=ancestor.findIndex(e=>e.type==='pointerup'&&e.trusted&&e.targetBackdrop&&e.hitBackdrop&&e.pointerId===ancestorDown?.pointerId)
      const ancestorInserted=ancestor.findIndex(e=>e.type==='ancestor-aba')
      const ancestorClick=ancestor.findIndex(e=>e.type==='click'&&e.trusted&&e.targetBackdrop&&e.pointerId===ancestorDown?.pointerId)
      assert.ok(ancestorDown?.pointerType==='touch'&&ancestorRelease>=0&&ancestorInserted>ancestorRelease&&ancestorClick>ancestorInserted,
        'Actual nested ancestor retirement must intervene in the same native touch association, before its click')
      assert.equal(await artwork.isVisible(),true,'Same physical ancestor ABA must not dismiss the live upload overlay')
      await snap(page,width+'-nested-ancestor-retained')
      await page.evaluate(()=>{window.owned204Gestures.length=0})
      await start(artPoint.x,artPoint.y)
      await end()
      await artwork.waitFor({state:'hidden'})
      const artworkAccepted=await page.evaluate(()=>window.owned204Gestures)
      const artworkDown=artworkAccepted.find(e=>e.type==='pointerdown'&&e.trusted&&e.hitBackdrop)
      const artworkUp=artworkAccepted.find(e=>e.type==='pointerup'&&e.trusted&&e.hitBackdrop)
      const artworkClick=artworkAccepted.find(e=>e.type==='click'&&e.trusted&&e.hitBackdrop)
      assert.ok(artworkDown&&artworkUp&&artworkClick&&artworkDown.pointerId===artworkUp.pointerId&&artworkDown.pointerId===artworkClick.pointerId&&
        artworkDown.pointerType==='touch'&&artworkUp.pointerType==='touch'&&artworkClick.pointerType==='touch','Fresh real nested-backdrop tap must remain usable')
      assert.deepEqual(errors,[])
      report.records.push({width,height,points,trace,interposed,replacementTrace,replaced,accepted,nestedArtwork:{artPoint,ancestor,artworkAccepted},assets:assetReceipt(),retainedThenDismissed:true,openerRestored:true,fonts,foreignAttempts})
    } catch(error) {
      report.failures.push({width,height,message:String(error),stack:error.stack,errors,fonts,foreignAttempts,servedAssets:[...servedAssets.values()],trace:await page.evaluate(()=>window.owned204Gestures??[]).catch(()=>[])})
      await page.screenshot({path:path.join(out,width+'-failure.png'),animations:'disabled'}).catch(()=>{})
    } finally { await context.close() }
  }
} finally {
  await browser.close()
  try{verifySource();await verifyDist()}catch(error){report.failures.push({kind:'source-or-build-drift',message:String(error)})}
  await writeFile(path.join(out,'receipt.json'),JSON.stringify(report,null,2)+'\n')
}
assert.deepEqual(report.failures,[])
assert.equal(report.records.length,3)
console.log('Overlay #204: '+report.records.length+' exact captured-touch cases passed.')
