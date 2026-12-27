import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { captureOverlayFonts } from './overlay-204-browser-fonts.mjs'
import { createOverlayAssetLedger } from './overlay-204-browser-assets.mjs'

const origin = new URL(process.env.KINORA_ORIGIN).origin
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const out = path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
const req = createRequire(process.env.PW_REQUIRE)
const { chromium } = req('playwright-core')
assert.ok(process.env.KINORA_CHROMIUM, 'Use an integrity-qualified Chromium binary; no unsandboxed fallback')
const version = JSON.parse(await readFile('package.json','utf8')).version
assert.match(version, /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/)
const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
assert.equal(head, process.env.KINORA_E2E_EXPECTED_SHA)
const sha = (data) => createHash('sha256').update(data).digest('hex')
const files = ['src/App.tsx','src/lib/overlayFocus.ts','src/components/design-system/ContextMenu.tsx','src/components/design-system/ContextMenu.css','src/components/design-system/CommandPalette.tsx','src/components/design-system/CommandPalette.css','src/components/MediaCategoryPage.tsx','src/components/ResourceCard.tsx','src/components/ResourceDetailModal.tsx'];
const anchors = Object.fromEntries(files.map(file=>[file,execFileSync('git',['rev-parse',head+':'+file],{encoding:'utf8'}).trim()]));
const hashDiff = sha(execFileSync('git', ['diff','--binary','HEAD','--',...files]));
if(process.env.KINORA_204_EXACT_HOSTED==='1'){
  assert.equal(execFileSync('git',['status','--porcelain','--untracked-files=all'],{encoding:'utf8'}).trim(),'','Required hosted replay must use committed exact source')
  assert.equal(hashDiff,sha(''),'Required hosted candidate must have no product delta')
}
const response = await fetch(origin + '/')
assert.ok(response.ok, 'Use the corresponding running application preview')
const index = sha(Buffer.from(await response.arrayBuffer()))
assert.equal(index,sha(await readFile(path.resolve(process.env.KINORA_096_DIST_INDEX??'dist/index.html'))),'Use exact running compiled index');
const red = process.env.KINORA_096_PRIORITY_OLD === '1'
const hoverRed = process.env.KINORA_096_HOVER_OLD === '1'
await mkdir(out, { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.KINORA_CHROMIUM,
  chromiumSandbox: true,
  headless: true,
})
const result = { head, tree: execFileSync('git',['rev-parse',head+'^{tree}'],{encoding:'utf8'}).trim(), anchors, hashDiff, index, version, red, fonts: [], records: [], failures: [], screenshots: {} }
const seed = version => {
  if(localStorage.getItem('kinora.version.v1'))return
  const put = (key, value) => localStorage.setItem(key, JSON.stringify(value))
  const owner={id:'default',name:'Context priority fixture owner',avatarColor:'#e50d24',avatarIcon:'user',isKids:false,createdAt:1}
  put('kinora.profiles.v1',[owner])
  localStorage.setItem('kinora.active_profile.v1',owner.id)
  localStorage.setItem('kinora.last_session.v1','/movies')
  localStorage.setItem('kinora.version.v1', version)
  put('kinora.prefs.v2', { demoMode: true, sidebarCollapsed: true, soundFeedback: false, refreshSchedule: 'manual' })
  put('kinora.onboarding.v2', { version: 2, status: 'completed', path: 'easy', step: 'done', interests: ['films'], completedSteps: [], unresolvedRequirements: [], pendingOperations: [], startedAt: 1, updatedAt: 2, completedAt: 2, legacyConfigured: false })
  put('kinora.whats_new_seen.v2.default', { versions: [version], features: [], pendingVersions: [], deferredVersions: [] })
}
const readData = (page) => page.evaluate(() => {
  return Object.fromEntries(['kinora.demoLibrary.v1', 'kinora.library.v2', 'kinora.active_profile.v1'].map(key => [key, localStorage.getItem(key)]))
})
const snap = async (page, name) => {
  const bytes = await page.screenshot({ path: path.join(out, name + '.png'), animations: 'disabled' })
  result.screenshots[name] = sha(bytes)
  return bytes
}
const frame = (page) => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
const children = (page) => page.getByRole('menu', { name: 'More actions submenu', exact: true })
const box = async (locator) => {
  const data = await locator.boundingBox()
  assert.ok(data)
  return data
}
const opener = (page, name) => page.getByRole('menu', { name: 'Options for ' + name, exact: true })
try {
 const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'})
 const page=await context.newPage()
 page.setDefaultTimeout(12000)
 const faults=[],foreign=[],phases=[]
 const ledger=await createOverlayAssetLedger(origin,index)
 page.on('pageerror',error=>faults.push(error.message))
 try {
  await context.route('**/*',async r=>{
   const reqUrl=new URL(r.request().url())
   if(await ledger.handleLocal(r))return
   if(reqUrl.protocol==='data:')return r.continue()
   foreign.push(reqUrl.origin)
   ledger.noteForeign(r,'blocked')
   return r.abort()
  })
  await page.addInitScript(seed,version)
  await page.goto(origin + '/movies')
  await page.getByRole('button',{name:'A-Z',exact:true}).waitFor()
  result.fonts.push({route:'movies',...await captureOverlayFonts(page)})
  await page.getByRole('button',{name:'A-Z',exact:true}).click()
  const card=page.locator('.grid-posters a.card-poster[href^="/movies/"]').first()
  await card.waitFor()
  await card.scrollIntoViewIfNeeded()
  const title=(await card.locator('.card-caption strong').textContent()).trim()
  const initialURL=page.url(), saved=await readData(page)
  await card.click({button:'right',position:{x:40,y:40}})
  const menu=opener(page,title), submenu=children(page)
  await menu.getByRole('menuitem',{name:'More actions',exact:true}).press('ArrowRight')
  await submenu.waitFor()
  const palette=page.getByRole('dialog',{name:'Command Palette',exact:true})
  const search=palette.getByRole('combobox',{name:'Search commands',exact:true})
  const menuFocus=()=>submenu.evaluate(el=>el.contains(document.activeElement))
  assert.equal(await menuFocus(),true,'Trusted keyboard entered the card submenu')
  await page.keyboard.press('Control+k')
  if(red){
   await palette.waitFor()
   await search.waitFor()
   await frame(page)
   assert.equal(await submenu.isVisible(),true)
   const leak=await submenu.evaluate(el=>{
    const control=el.querySelector('[role="menuitem"]:not([disabled])')
    const r=control.getBoundingClientRect()
    const x=r.left+r.width/2,y=r.top+r.height/2
    const top=document.elementFromPoint(x,y)
    return {hitIsSubmenu:el.contains(top),x,y,paletteContainsFocus:!!document.activeElement?.closest('[aria-label="Command Palette"]')}
   })
   assert.ok(leak.hitIsSubmenu&&leak.paletteContainsFocus,'RED must show a focused modal and an actual background menu hit target still above its scrim')
   phases.push({label:'competing-palette-with-background-hit-target',...leak})
   await snap(page,'1440-red-palette-and-card-submenu')
   result.records.push({scene:'1440-priority-red',title,phases})
  } else {
   const appeared=await palette.waitFor({state:'visible',timeout:800}).then(()=>true,err=>{
    if(err.name!=='TimeoutError')throw err
    return false
   })
   assert.equal(appeared,false,'A focused context popup does not allow a competing modal')
   assert.equal(await menuFocus(),true,'No global focus is stolen from the current submenu')
   const before=await submenu.evaluate(el=>el.querySelector('[role="menuitem"]:focus')?.textContent)
   await page.keyboard.press('ArrowDown')
   const after=await submenu.evaluate(el=>el.querySelector('[role="menuitem"]:focus')?.textContent)
   assert.ok(after&&after!==before,'The already-open submenu still owns its normal input')
   phases.push({label:'protected-modal-shortcut-with-working-submenu-navigation',before,after})
   await snap(page,'1440-current-submenu-retains-ownership')
  }
  if (!red) {
  // Safe actual outside pointer press. Do not click a title/link/setting.
  const point=await page.evaluate(()=>{
   for(let y=80;y<innerHeight-40;y+=25) for(let x=innerWidth-35;x>70;x-=29) {
    const el=document.elementFromPoint(x,y)
    if(el?.closest('main,[role="main"],#main')&&!el.closest('a,button,input,select,textarea,[role="button"],[role="menu"],[role="dialog"],[contenteditable="true"],label')) return {x,y}
   }
   return null
  })
  assert.ok(point,'Require an outside, non-interactive hit target')
  await page.mouse.click(point.x,point.y)
  await submenu.waitFor({state:'hidden'})
  await menu.waitFor({state:'hidden'})
  assert.equal(page.url(),initialURL,'Outside dismissal did not activate a title or navigate')
  const launch=page.getByRole('button',{name:'Command Palette (Ctrl+K)',exact:true})
  await launch.waitFor()
  // Open via ordinary keyboard on focusable trigger to prove Ctrl+K remains supported.
  await launch.press('Control+k')
  await palette.waitFor()
  await search.waitFor()
  await search.evaluate(async el=>{
   if(el===document.activeElement)return
   await new Promise((resolve,reject)=>{
    const onFocus=()=>{if(el===document.activeElement){clearTimeout(timer); document.removeEventListener('focusin',onFocus);resolve()}}
    const timer=setTimeout(()=>{document.removeEventListener('focusin',onFocus);reject(new Error('Search did not acquire actual focus'))},2000)
    document.addEventListener('focusin',onFocus);onFocus()
   })
  })
  await page.keyboard.press('Escape')
  await palette.waitFor({state:'hidden'})
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Command Palette (Ctrl+K)')
  assert.deepEqual(await readData(page),saved)
  assert.equal(page.url(),initialURL)
  assert.deepEqual(faults,[])
  result.records.push({scene:'1440-priority-and-outside',title,phases,outside:point,blockedForeignOrigins:[...new Set(foreign)]})
  await card.click({button:'right',position:{x:40,y:40}})
  const more = menu.getByRole('menuitem',{name:'More actions',exact:true})
  await more.hover()
  await submenu.waitFor()
  assert.equal(await menuFocus(),false,'Hover must not steal keyboard focus into the child')
  await page.keyboard.press('Escape')
  await submenu.waitFor({state:'hidden'})
  const rootRetained=await menu.isVisible()
  assert.equal(rootRetained,!hoverRed,'One Escape should dismiss the top hovered child only')
  if(rootRetained) {
   assert.equal(await more.evaluate(el=>el===document.activeElement),true)
   await page.keyboard.press('Escape')
   await menu.waitFor({state:'hidden'})
  }
  result.records.push({scene:'hover-escape',rootRetained})
  if (!hoverRed && process.env.KINORA_096_NATIVE_NESTED !== '0') {
  // Native-over-native without contacting any provider or opening a browser tab.
  await page.goto(origin+'/archives')
  const resourceName='Internet Archive (archive.org)'
  const detail=page.getByRole('button',{name:'Open details for '+resourceName,exact:true}).first()
  await detail.waitFor()
  result.fonts.push({route:'archives',...await captureOverlayFonts(page)})
  const authBefore=await readData(page), archiveURL=page.url(), tabs=context.pages().length
  const openOuter=page.getByRole('dialog',{name:resourceName,exact:true})
  const launchConfirm=openOuter.getByRole('button',{name:/^Open Resource Portal(?: External)?$/})
  const confirm=page.getByRole('dialog',{name:'Open External Resource?',exact:true})
  const inspectDialogs=()=>page.evaluate(()=>{
   const dialogs=[...document.querySelectorAll('dialog[open]')]
   const active=document.activeElement
   return {names:dialogs.map(el=>el.querySelector('h2')?.textContent?.trim()),modal:dialogs.map(el=>el.matches(':modal')),
     material:dialogs.map(el=>el.getAttribute('data-material-surface')),activeDialog:active?.closest('dialog')?.querySelector('h2')?.textContent?.trim()??null}
  })
  await detail.press('Enter')
  await openOuter.waitFor()
  await launchConfirm.click()
  await confirm.waitFor()
  const layers=await inspectDialogs()
  assert.deepEqual(layers.names,[resourceName,'Open External Resource?'])
  assert.deepEqual(layers.modal,[true,true])
  assert.equal(layers.activeDialog,'Open External Resource?')
  assert.deepEqual(layers.material,['dialog','dialog'],'Both actual native surfaces retain their designated material')
  // Native modal opening order is not DOM/z-index order. With two actual
  // :modal owners the backdrop gesture policy is intentionally conservative;
  // verify a real trusted backdrop tap cannot dismiss either unexpectedly,
  // then retain the original keyboard/explicit close path below.
  const nestedBackdrop=await confirm.evaluate(el=>{
    const r=el.getBoundingClientRect(),v=visualViewport
    if(!v||!el.matches(':modal'))throw Error('Actual native modal viewport required')
    const inside=x=>x>=v.offsetLeft&&x<v.offsetLeft+v.width
    const insideY=y=>y>=v.offsetTop&&y<v.offsetTop+v.height
    const candidates=[
      {x:Math.floor(r.left+r.width/2),y:Math.floor(r.top)-4},
      {x:Math.floor(r.left)-4,y:Math.floor(r.top+r.height/2)},
      {x:Math.ceil(r.right)+4,y:Math.floor(r.top+r.height/2)},
    ]
    const hit=candidates.find(({x,y})=>inside(x)&&insideY(y)&&document.elementFromPoint(x,y)===el&&
      (x<r.left||x>=r.right||y<r.top||y>=r.bottom))
    if(!hit)throw Error('No actual top native backdrop point')
    window.owned204NestedMouse=[]
    for(const type of ['pointerdown','pointerup','click'])document.addEventListener(type,event=>{
      window.owned204NestedMouse.push({type,trusted:event.isTrusted,targetOwner:event.target===el,
        pointerType:event.pointerType??null,pointerId:event.pointerId??null,x:event.clientX,y:event.clientY})
    },true)
    return {...hit,rect:{left:r.left,right:r.right,top:r.top,bottom:r.bottom}}
  })
  await page.mouse.click(nestedBackdrop.x,nestedBackdrop.y)
  await frame(page)
  const nestedMouse=await page.evaluate(()=>window.owned204NestedMouse)
  assert.deepEqual(nestedMouse.map(e=>e.type),['pointerdown','pointerup','click'])
  assert.ok(nestedMouse.every(e=>e.trusted&&e.targetOwner&&e.pointerType==='mouse'&&e.pointerId===nestedMouse[0].pointerId))
  assert.deepEqual((await inspectDialogs()).names,[resourceName,'Open External Resource?'],'Ambiguous nested backdrop must retain both actual native modal owners')
  assert.equal(page.url(),archiveURL)
  assert.equal(context.pages().length,tabs)
  await snap(page,'1440-nested-native-backdrop-retained')
  const focusWalk=[]
  for(const movement of ['Tab','Tab','Tab','Tab','Shift+Tab','Shift+Tab']){
   await page.keyboard.press(movement)
   const focus=await page.evaluate(()=>{
    const a=document.activeElement
    return a===document.body?{document:true}:{dialog:a?.closest('dialog')?.querySelector('h2')?.textContent?.trim()??null}
   })
   if(!focus.document)assert.equal(focus.dialog,'Open External Resource?','Tab never reaches outer native dialog or underlying Archives actions')
   focusWalk.push(focus)
  }
  await snap(page,'1440-two-actual-native-dialogs')
  // Restore focus to known inner safe control through a normal key if the
  // browser's previous tab temporarily traversed outside its document.
  await confirm.getByRole('button',{name:'Cancel',exact:true}).press('Backspace')
  await confirm.waitFor({state:'hidden'})
  await openOuter.waitFor()
  assert.equal(await launchConfirm.evaluate(el=>el===document.activeElement),true,'Restore the exact outer-dialog trigger')
  const mappedExit=await inspectDialogs()
  assert.deepEqual(mappedExit.names,[resourceName],'Mapped Back closes only the top native dialog')
  assert.equal(mappedExit.activeDialog,resourceName)
  assert.equal(page.url(),archiveURL)
  await launchConfirm.click()
  await confirm.waitFor()
  await confirm.getByRole('button',{name:'Cancel',exact:true}).click()
  await confirm.waitFor({state:'hidden'})
  await openOuter.waitFor()
  assert.equal(await launchConfirm.evaluate(el=>el===document.activeElement),true,'Restore the exact outer-dialog trigger')
  await page.keyboard.press('Escape')
  await openOuter.waitFor({state:'hidden'})
  const outerReturn = await page.evaluate(() => ({
    label: document.activeElement?.getAttribute('aria-label'),
    tag: document.activeElement?.tagName
  }))
  result.records.push({scene:'outer-return', outerReturn})
  assert.equal(outerReturn.label,'Open details for '+resourceName,JSON.stringify(outerReturn))
  assert.equal(context.pages().length,tabs,'No actual external portal was opened')
  assert.equal(page.url(),archiveURL)
  assert.deepEqual(await readData(page),authBefore)
  assert.deepEqual(faults,[])
  result.records.push({scene:'native-dialog-over-native-dialog',layers,nestedBackdrop,nestedMouse,focusWalk,mappedExit})

  }
  }
  result.assetAuthority=await ledger.receipt()
 }catch(error){
  await snap(page,'failed-1440-priority').catch(()=>{})
  result.failures.push({scene:'1440-priority',error:error.stack,phases,faults,foreign:[...new Set(foreign)],assetAuthority:ledger.diagnostics()})
 }finally{await context.close()}
}finally{
 await browser.close()
 await writeFile(path.join(out,'096-context-palette-priority.json'),JSON.stringify(result,null,2)+'\n')
}
assert.deepEqual(result.failures,[])
console.log(JSON.stringify(result))
