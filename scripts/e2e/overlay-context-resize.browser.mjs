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
const hashDiff = sha(execFileSync('git', ['diff', '--binary', 'HEAD', '--', 'src/components/design-system/ContextMenu.tsx']))
if(process.env.KINORA_204_EXACT_HOSTED==='1'){
  assert.equal(execFileSync('git',['status','--porcelain','--untracked-files=all'],{encoding:'utf8'}).trim(),'','Required hosted replay must use committed exact source')
  assert.equal(hashDiff,sha(''),'Required hosted candidate must have no product delta')
}
const response = await fetch(origin + '/')
assert.ok(response.ok, 'Use the corresponding running application preview')
const index = sha(Buffer.from(await response.arrayBuffer()))
assert.equal(index,sha(await readFile(path.resolve(process.env.KINORA_096_DIST_INDEX??'dist/index.html'))),'Use exact running compiled index')
const red = process.env.KINORA_096_OLD === '1'
const submenuAudit = process.env.KINORA_189_SUBMENU
const artworkAuthority=process.env.KINORA_098_ENRICH==='1'
const ownedPoster=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAHgAAAC0CAIAAADQLH9KAAABTElEQVR4nO3QMRHAIAAAMRxUHwJYqqIaUYQLhm/uoiBjvfua55u/NUSLThEtukW06BbRoltEi24RLbpFtOgW0aJbRItuES26RbToFtGiW0SLbhEtukW06BbRoltEi24RLbpFtOgW0aJbRItuES26RbToFtGiW0SLbhEtukW06BbRoltEi24RLbpFtOgW0aJbRItuES26RbToFtGiW0SLbhEtukW06BbRoltEi24RLbpFtOgW0aJbRItuES26RbToFtGiW0SLbhEtukW06BbRoltEi24RLbpFtOgW0aJbRItuES26RbToFtGiW0SLbhEtukW06BbRoltEi24RLbpFtOgW0aJbRItuES26RbToFtGiW0SLbhEtukW06BbRoltEi24RLbpFtOgW0aJbRItuES26RbToFtGiW0SLbhEtukW06BbRoltEi24RfckB03zHUwh0qxsAAAAASUVORK5CYII=','base64')
assert.ok(!artworkAuthority||!submenuAudit)
assert.ok(!submenuAudit || ['baseline','verify'].includes(submenuAudit))
await mkdir(out, { recursive: true })
const launch = () => chromium.launch({
  executablePath: process.env.KINORA_CHROMIUM,
  chromiumSandbox: true,
  headless: true,
})
const anchors = Object.fromEntries(['src/App.tsx','src/lib/overlayFocus.ts','src/components/design-system/ContextMenu.tsx','src/components/design-system/ContextMenu.css','src/components/Tiles.tsx','src/screens/Movies.tsx','src/components/ArtworkDiagnosticsModal.tsx','src/screens/Settings.tsx','src/screens/Settings.css'].map(file=>[file,execFileSync('git',['rev-parse',head+':'+file],{encoding:'utf8'}).trim()]))
const result = { head, tree: execFileSync('git',['rev-parse',head+'^{tree}'],{encoding:'utf8'}).trim(), anchors, hashDiff, index, version, red, fonts: [], records: [], failures: [], screenshots: {} }
const seed = ({submenuAudit,version}) => {
  if (submenuAudit && localStorage.getItem('kinora.189-submenu-seeded')) return
  if (localStorage.getItem('kinora.version.v1')) return
  if (submenuAudit) localStorage.setItem('kinora.189-submenu-seeded','1')
  const put = (key, value) => localStorage.setItem(key, JSON.stringify(value))
  const owner={id:'default',name:'Context fixture owner',avatarColor:'#e50d24',avatarIcon:'user',isKids:false,createdAt:1}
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
const roles = (submenu, parentOpacity) => submenu.evaluate((node,parentOpacity)=>{
 const effective=getComputedStyle(node)
 const root=getComputedStyle(document.documentElement)
 return {
   role:node.getAttribute('data-material-surface'), visibleOpacity:effective.getPropertyValue('--material-opacity-effective').trim(),
   submenuToken:root.getPropertyValue('--material-submenu-opacity-effective').trim(),
   parentToken:root.getPropertyValue('--material-contextMenu-opacity-effective').trim(), parentOpacity,
 }
},parentOpacity)
async function proveMountedRole(submenu, parentOpacity, scene) {
 if(submenuAudit!=='verify')return
 const proof=await roles(submenu,parentOpacity)
 assert.deepEqual(proof,{role:'submenu',visibleOpacity:'100%',submenuToken:'100%',parentToken:parentOpacity,parentOpacity})
 result.records.push({scene,isolatedSubmenuAppearance:proof})
}
// Separate current-app negative-side-fit scene. No fake viewport rectangle,
// disabled control, DOM relocation, or synthetic resize/event is injected.
async function proveWideNoSideFit(page, cards, initialRoot, initialChild) {
  await page.setViewportSize({width:1440,height:900})
  await frame(page)
  const width=620
  // Use measured production pane sizes to find a real pointer anchor that
  // can leave the root contained while neither full side pane can fit.
  const lower=Math.max(12,Math.ceil(width-8-initialRoot.width-4-initialChild.width+2))
  const upper=Math.min(Math.floor(initialChild.width+10),Math.floor(width-8-initialRoot.width))
  assert.ok(lower<upper,JSON.stringify({wideNoSideFitImpossible:{width,lower,upper,initialRoot,initialChild}}))
  const point=await cards.evaluateAll((elements,{lower,upper})=>{
    for(const el of elements){
      const r=el.getBoundingClientRect()
      const lo=Math.max(lower,Math.ceil(r.left+8)),hi=Math.min(upper,Math.floor(r.right-8))
      if(lo>hi||r.bottom<100||r.top>innerHeight-30)continue
      const x=Math.round((lo+hi)/2),top=Math.max(90,Math.ceil(r.top+8)),bottom=Math.min(innerHeight-8,Math.floor(r.bottom-8))
      if(top>bottom)continue
      const title=el.querySelector('.card-caption strong')?.textContent?.trim(),href=el.getAttribute('href')
      if(!title||!href)continue
      for(let y=top;y<=bottom;y+=12){
        const hit=document.elementFromPoint(x,y)
        if(hit?.closest('.grid-posters a.card-poster')===el&&!hit.closest('button,input,select,textarea,[role="button"]'))return {x,y,title,href}
      }
    }
    return null
  },{lower,upper})
  assert.ok(point,JSON.stringify({noActualPosterHit:{lower,upper}}))
  const anchor=cards.and(page.locator('[href='+JSON.stringify(point.href)+']')).first()
  await anchor.evaluate(el=>el.focus({preventScroll:true}))
  assert.equal(await anchor.evaluate((el,{x,y})=>document.activeElement===el&&document.elementFromPoint(x,y)?.closest('.grid-posters a.card-poster')===el,point),true)
  const unchanged=await readData(page),url=page.url()
  await page.mouse.click(point.x,point.y,{button:'right'})
  const root=page.locator('.ds-context-menu.is-media-card-menu:not(.ds-context-submenu)').and(page.locator('[aria-label='+JSON.stringify('Options for '+point.title)+']'))
  const parent=root.locator('[data-menu-item-id="more-actions"]')
  await parent.press('ArrowRight')
  const child=children(page)
  await child.waitFor()
  await frame(page)
  const first=child.locator('[role="menuitem"]:not([disabled]):not(.ds-context-back)').first()
  const firstNode=await first.elementHandle(),parentNode=await parent.elementHandle()
  assert.ok(firstNode&&parentNode)
  assert.equal(await firstNode.evaluate(el=>document.activeElement===el),true)
  const initial=await root.evaluate(el=>{
    const v=visualViewport,r=el.getBoundingClientRect()
    const s=document.querySelector('.ds-context-submenu')?.getBoundingClientRect()
    const toBox=b=>({left:b.left,right:b.right,top:b.top,bottom:b.bottom,width:b.width,height:b.height})
    if(!v||!s)throw Error('Actual visual viewport and submenu required')
    return {viewport:{left:v.offsetLeft,top:v.offsetTop,width:v.width,height:v.height},root:toBox(r),child:toBox(s),inert:el.inert}
  })
  assert.equal(initial.inert,false)
  assert.ok(initial.child.left>=initial.root.right+3.99,'Actual wide child must initially be on the right')
  await page.setViewportSize({width,height:900})
  await frame(page)
  const compact=await root.evaluate(el=>{
    const v=visualViewport,r=el.getBoundingClientRect(),sub=document.querySelector('.ds-context-submenu')
    const s=sub?.getBoundingClientRect()
    const back=sub?.querySelector('.ds-context-back')
    const b=back?.getBoundingClientRect()
    if(!v||!s||!b)throw Error('Actual wider-than-breakpoint compact submenu and Back required')
    const toBox=q=>({left:q.left,right:q.right,top:q.top,bottom:q.bottom,width:q.width,height:q.height})
    return {viewport:{left:v.offsetLeft,top:v.offsetTop,width:v.width,height:v.height},root:toBox(r),child:toBox(s),back:toBox(b),
      inert:el.inert,hidden:el.getAttribute('aria-hidden'),backHit:back.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2))}
  })
  assert.ok(compact.viewport.width>=600,'This is measured no-side-fit at a wide visual viewport, not the compact breakpoint')
  const v=compact.viewport,edgeRight=v.left+v.width-8,edgeBottom=v.top+v.height-8
  assert.ok(compact.root.left>=v.left+7.99&&compact.root.right<=edgeRight+.01)
  assert.ok(compact.root.right+4+compact.child.width>edgeRight&&compact.root.left-4-compact.child.width<v.left+8,'Both measured sides must actually be impossible')
  assert.equal(compact.inert,true)
  assert.equal(compact.hidden,'true')
  assert.ok(compact.child.left>=v.left+7.99&&compact.child.right<=edgeRight+.01&&compact.child.top>=v.top+7.99&&compact.child.bottom<=edgeBottom+.01)
  assert.equal(compact.backHit,true)
  assert.equal(await page.getByRole('menu').count(),1,'Only the actual child menu is exposed while root is inert')
  assert.equal(await firstNode.evaluate(el=>document.activeElement===el),true,'Existing exact enabled child retains focus across resize')
  const back=child.getByRole('menuitem',{name:'Back to card options',exact:true})
  const backNode=await back.elementHandle()
  assert.ok(backNode)
  await page.keyboard.press('Home')
  assert.equal(await backNode.evaluate(el=>document.activeElement===el),true)
  await snap(page,'620-actual-no-side-fit-compact-back')
  await page.setViewportSize({width:1440,height:900})
  await frame(page)
  assert.equal(await root.evaluate(el=>el.inert||el.hasAttribute('aria-hidden')),false)
  assert.equal(await backNode.evaluate(el=>el.isConnected),false,'The actual compact Back row retires on widening')
  assert.equal(await firstNode.evaluate(el=>document.activeElement===el),true,'A real enabled child, not body, receives retired Back focus')
  const widenedRoot=await box(root),widenedChild=await box(child)
  assert.ok(widenedChild.x>=widenedRoot.x+widenedRoot.width+3.99||widenedChild.x+widenedChild.width<=widenedRoot.x-3.99)
  await snap(page,'1440-restored-side-pane-after-back-retired')
  await page.keyboard.press('Escape')
  await child.waitFor({state:'hidden'})
  assert.equal(await parentNode.evaluate(el=>document.activeElement===el),true)
  await page.keyboard.press('Escape')
  await root.waitFor({state:'hidden'})
  assert.equal(await anchor.evaluate(el=>document.activeElement===el),true,'Root dismissal returns to exact opened poster')
  assert.equal(page.url(),url)
  assert.deepEqual(await readData(page),unchanged)
  return {scene:'actual-wide-measured-no-side-fit-compact-back',point,initial,compact,widenedRoot,widenedChild,
    enabledChildBackFallback:true,exactParentAndPosterRestored:true,readOnly:true,
    coverage:'Actual production More actions has an enabled Artwork Diagnostics action. This is not an all-disabled production caller.'}
}

try {
 for (const scene of red ? ['desktop'] : ['desktop', 'compact']) {
  const browser = await launch()
  const touch = scene === 'compact'
  const context = await browser.newContext({ viewport: touch ? { width: 390, height: 844 } : { width: 1440, height: 900 }, hasTouch: touch, reducedMotion: 'reduce', serviceWorkers: 'block' })
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  const faults = [], foreign = []
  const ledger=await createOverlayAssetLedger(origin,index)
  page.on('pageerror', e => faults.push(e.message))
  try {
    let expectedArtworkTitle, releaseArtworkRequest, armedArtworkOperation
    const artworkRequests=[], backgroundFixtureRequests=[]
    const titleKey=text=>(text??'').replace(/[._-]+/g,' ').replace(/\s+/g,' ').trim().toLowerCase()
    await context.route('**/*', async route => {
      const url = new URL(route.request().url())
      if(await ledger.handleLocal(route))return
      if(url.protocol==='data:')return route.continue()
      if(artworkAuthority && expectedArtworkTitle &&
        url.origin==='https://api.themoviedb.org'&&url.pathname==='/3/search/movie'&&
        url.searchParams.get('api_key')==='owned-098-browser-fixture'){
        ledger.noteForeign(route,'authored-fixture')
        const query=url.searchParams.get('query')
        const year=url.searchParams.get('year')
        const apiReply=results=>route.fulfill({status:200,contentType:'application/json',
          headers:{'Access-Control-Allow-Origin':origin},body:JSON.stringify({results})})
        // The diagnostics dialog uses a title-only explicit lookup. Mounted card
        // enrichment can separately request year-qualified or unrelated titles.
        // No background request may receive the explicitly selected artwork.
        if(!armedArtworkOperation||year!==null||titleKey(query)!==titleKey(expectedArtworkTitle)){
          backgroundFixtureRequests.push({query,year})
          return apiReply([])
        }
        const operation=armedArtworkOperation
        armedArtworkOperation=undefined
        artworkRequests.push({operation,query})
        if(operation==='held-refusal')await new Promise(resolve=>{releaseArtworkRequest=resolve})
        return apiReply([{id:83098,title:expectedArtworkTitle,release_date:'2024-01-01',poster_path:'/owned-098-poster.png'}])
      }
      if(artworkAuthority&&url.origin==='https://image.tmdb.org'&&/^\/t\/p\/w\d+\/owned-098-poster\.png$/.test(url.pathname)){
        ledger.noteForeign(route,'authored-fixture')
        return route.fulfill({status:200,contentType:'image/png',body:ownedPoster})
      }
      foreign.push(url.origin)
      ledger.noteForeign(route,'blocked')
      return route.abort()
    })
    await page.addInitScript(seed,{submenuAudit,version})
    let parentOpacity
    if(submenuAudit){
      await page.goto(origin+'/settings/appearance')
      const activate=control=>touch?control.tap():control.click()
      const fine=page.locator('details.appearance-customize')
      const fineSummary=fine.locator(':scope > summary[data-tour="appearance-fine-tune"]')
      await fineSummary.waitFor()
      result.fonts.push({scene,route:'settings/appearance',...await captureOverlayFonts(page)})
      if(!await fine.evaluate(node=>node.open))await activate(fineSummary)
      const section=fine.locator('details#set-material-glass')
      const summary=section.locator(':scope > summary')
      await summary.waitFor()
      if(!await section.evaluate(node=>node.open))await activate(summary)
      const select=section.getByRole('combobox',{name:/^Application surface/})
      await select.waitFor()
      const option=select.locator('option[value="submenu"]')
      if(submenuAudit==='baseline'){
        assert.equal(await option.count(),0)
        result.records.push({scene,submenuMissingFromRealAppearance:true,assetAuthority:await ledger.receipt()})
        continue
      }
      parentOpacity=await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--material-contextMenu-opacity-effective').trim())
      assert.ok(parentOpacity&&parentOpacity!=='100%')
      await select.selectOption('submenu')
      const opacity=section.getByRole('slider',{name:/^Surface opacity/})
      await opacity.press('End')
      const apply=page.locator('.appearance-draft-bar').getByRole('button',{name:'Apply changes',exact:true})
      await activate(apply)
      await page.waitForFunction(()=>JSON.parse(localStorage.getItem('kinora.prefs.v2')??'{}').material?.surfaces?.submenu?.opacity===1)
    }
    await page.goto(origin + '/movies')
    const browse = page.getByRole('button', { name: 'A-Z', exact: true })
    await browse.waitFor()
    result.fonts.push({scene,route:'movies',...await captureOverlayFonts(page)})
    if (touch) await browse.tap()
    else await browse.click()
    const cards = page.locator('.grid-posters a.card-poster[href^="/movies/"]')
    await cards.first().waitFor()
    const candidates = await cards.evaluateAll(elements => elements.map(el => ({
      elHref: el.getAttribute('href'),
      title: el.querySelector('.card-caption strong')?.textContent,
      x: el.getBoundingClientRect().left + Math.min(60, el.clientWidth / 2),
    })).filter(e => e.title && e.elHref))
    const candidate = touch ? candidates[0] : candidates.find(({x}) => x >= 410 && x <= 510) ?? candidates.find(({x}) => x >= 380 && x <= 570)
    assert.ok(candidate, 'Fixture must have a naturally hittable real movie card between x=380 and x=570')
    const card = cards.and(page.locator('[href=' + JSON.stringify(candidate.elHref) + ']')).first()
    await card.scrollIntoViewIfNeeded()
    const press = await box(card)
    const data = await readData(page)
    const pageURL = page.url()
    const menu = opener(page, candidate.title)
    if(artworkAuthority){
      if(touch){
        const cdp=await context.newCDPSession(page)
        const x=Math.round(press.x+press.width/2), y=Math.round(press.y+Math.min(52,press.height/2))
        await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]})
        try{await menu.waitFor()}finally{await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})}
      }else await card.click({button:'right',position:{x:Math.min(60,press.width/2),y:Math.min(45,press.height/2)}})
      const activate=control=>touch?control.tap():control.click()
      await activate(menu.getByRole('menuitem',{name:'More actions',exact:true}))
      await activate(children(page).getByRole('menuitem',{name:'Artwork Details and Diagnostics...',exact:true}))
      const dialog=page.getByRole('dialog',{name:'Artwork Diagnostics and Provenance',exact:true})
      const refresh=dialog.getByRole('button',{name:'Re-enrich',exact:true})
      await refresh.waitFor()
      expectedArtworkTitle=candidate.title
      await page.evaluate(()=>{
        const native=Storage.prototype.setItem
        window.owned098Refusal=true
        window.owned098Writes=0
        Storage.prototype.setItem=function(key,value){
          if(this===localStorage&&key==='kinora.artwork_registry.v1'&&window.owned098Refusal){
            window.owned098Writes++
            throw new DOMException('Owned artwork registry write refusal','QuotaExceededError')
          }
          return Reflect.apply(native,this,[key,value])
        }
        localStorage.setItem('kinora.metadataConfig.v1',JSON.stringify({
          tmdbEnabled:true, tmdbApiKey:'owned-098-browser-fixture',movieProviderPriority:['tmdb'],tvmazeEnabled:false, tvdbEnabled:false,
        }))
      })
      assert.deepEqual(artworkRequests,[],'No explicit request before the user action')
      armedArtworkOperation='held-refusal'
      await activate(refresh)
      await dialog.getByRole('button',{name:'Refreshing...',exact:true}).waitFor()
      for(let i=0;i<100&&!releaseArtworkRequest;i++)await new Promise(resolve=>setTimeout(resolve,30))
      assert.ok(releaseArtworkRequest,'Own bounded mock search endpoint was requested.')
      assert.equal(await dialog.getByRole('status').count(),0,'Held operation cannot claim success.')
      releaseArtworkRequest()
      await dialog.getByRole('status').filter({hasText:'No artwork was added.'}).waitFor()
      assert.equal(await page.evaluate(()=>window.owned098Writes),1)
      const owns=()=>page.evaluate(()=>Object.values(JSON.parse(localStorage.getItem('kinora.artwork_registry.v1')??'{}'))
        .filter(entry=>entry.sourceUrl.endsWith('/owned-098-poster.png')).map(entry=>entry.contentId))
      assert.deepEqual(await owns(),[])
      await page.evaluate(()=>{window.owned098Refusal=false})
      armedArtworkOperation='explicit-retry'
      await activate(refresh)
      await dialog.getByRole('status').filter({hasText:'Artwork updated for '+candidate.title}).waitFor()
      const stored=await owns()
      assert.equal(stored.length,1)
      assert.equal(stored[0],'movie:'+decodeURIComponent(candidate.elHref.split('/').at(-1)))
      const ownedPreview=dialog.locator('.art-diag-candidate-img img[src$="/owned-098-poster.png"]').first()
      await ownedPreview.waitFor()
      assert.deepEqual(await ownedPreview.evaluate(async img=>{await img.decode();return [img.naturalWidth,img.naturalHeight]}),[120,180])
      assert.deepEqual(artworkRequests.map(({operation})=>operation),['held-refusal','explicit-retry'])
      assert.ok(artworkRequests.every(({query})=>titleKey(query)===titleKey(expectedArtworkTitle)))
      assert.equal(armedArtworkOperation,undefined)
      assert.deepEqual(faults,[])
      await snap(page,scene+'-098-owned-enrichment-refused-then-accepted')
      result.records.push({scene,title:candidate.title,refused:true,retried:true,stored,artworkRequests,backgroundFixtureRequests,blockedExternalOrigins:[...new Set(foreign)],authoredAssetSha256:sha(ownedPoster),assetAuthority:await ledger.receipt()})
      continue
    }
    if (touch) {
      const cdp = await context.newCDPSession(page)
      const x = Math.round(press.x + press.width / 2), y = Math.round(press.y + Math.min(52, press.height / 2))
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
      try { await menu.waitFor() }
      finally { await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }) }
      assert.equal(page.url(), pageURL, 'Release of actual held touch does not open the card')
      await menu.getByRole('menuitem', {name:'More actions',exact:true}).tap()
      const sub = children(page)
      await sub.waitFor()
      await proveMountedRole(sub,parentOpacity,scene)
      assert.equal(await page.locator('.ds-context-menu.is-media-card-menu[aria-hidden="true"][inert]').count(),1)
      assert.equal(await page.getByRole('menu').count(),1)
      const compact = await box(sub)
      assert.ok(compact.x >= 7 && compact.x + compact.width <= 383 && compact.y >= 7 && compact.y + compact.height <= 837)
      await snap(page, '390-touch-hold-submenu')
      await sub.getByRole('menuitem', { name: 'Back to card options', exact: true }).tap()
      assert.equal(await menu.getByRole('menuitem', {name:'More actions',exact:true}).evaluate(el => el === document.activeElement),true)
      await page.keyboard.press('Escape')
      await menu.waitFor({state:'hidden'})
      result.records.push({scene, movie:candidate.title, compact, pathRestored:page.url()===pageURL})
    } else {
      const cx = Math.round(Math.min(60, press.width / 2))
      await card.click({button:'right',position:{x:cx,y:Math.min(45,press.height/2)}})
      const more = menu.getByRole('menuitem',{name:'More actions',exact:true})
      await more.press('ArrowRight')
      const sub = children(page)
      await sub.waitFor()
      await proveMountedRole(sub,parentOpacity,scene)
      await frame(page)
      const root0 = await box(menu), sub0 = await box(sub)
      assert.ok(sub0.x >= root0.x + root0.width - 16, 'Must start on the right: '+JSON.stringify({root0,sub0}))
      const target = Math.max(610,Math.ceil(root0.x + root0.width+17))
      assert.ok(target < sub0.x + sub0.width - 65, 'Unchanged root will still fit when old submenu would clip substantially')
      await snap(page, '1440-before-viewport-narrows')
      await page.setViewportSize({width:target,height:900})
      await frame(page)
      const root1 = await box(menu), sub1 = await box(sub)
      const control = sub.getByRole('menuitem',{name:'Artwork Details and Diagnostics...',exact:true})
      const a = await box(control)
      const hit = await control.evaluate(el => {
        const b = el.getBoundingClientRect(), x=b.x+b.width/2, y=b.y+b.height/2
        const hitEl = document.elementFromPoint(x,y)
        return Boolean(hitEl && el.contains(hitEl))
      })
      assert.ok(Math.abs(root1.x-root0.x)<1 && Math.abs(root1.y-root0.y)<1, 'Need measured stable parent anchor; do not accept product changing both positions')
      await snap(page, 'narrow-'+target+(red?'-red':'-green'))
      if (red) {
        assert.ok(sub1.x>root1.x && sub1.x+sub1.width>target+30, 'RED requires observed clipping at stale right placement')
      } else {
        assert.ok(sub1.x>=7 && sub1.x+sub1.width<=target-7,'Flipped submenu must be inside actual viewport')
        assert.ok(sub1.x<root1.x && hit,'Real diagnostic action is physically reachable at its center')
        await page.setViewportSize({width:1440,height:900})
        await frame(page)
        const restored = await box(sub)
        assert.ok(Math.abs(restored.x-sub0.x)<1 && Math.abs(restored.y-sub0.y)<1,'Growing returns to the original preferred side')
        await page.setViewportSize({width:target,height:900});await frame(page)
        await control.click()
        const dialog = page.getByRole('dialog',{name:'Artwork Diagnostics and Provenance',exact:true})
        await dialog.waitFor()
        assert.equal(await dialog.evaluate(el=>el.matches(':modal')),true)
        await snap(page, 'narrow-'+target+'-real-native-dialog')
        await page.keyboard.press('Escape')
        await dialog.waitFor({state:'hidden'})
      }
      result.records.push({scene,movie:candidate.title,root0,sub0,target,root1,sub1,control:a,hit})
      if(!red)result.records.push(await proveWideNoSideFit(page,cards,root0,sub0))
    }
    assert.equal(page.url(),pageURL)
    assert.deepEqual(await readData(page),data,'Placement proof is read-only: no media history or saved data changes')
    assert.deepEqual(faults,[])
    result.records.push({scene,assetAuthority:await ledger.receipt()})
  } catch (error) {
    await snap(page,'failed-'+scene).catch(()=>{})
    result.failures.push({scene,error:error.stack,faults,foreignAttemptedOrigins:[...new Set(foreign)],assetAuthority:ledger.diagnostics()})
  } finally { await browser.close() }
 }
} finally {
 await writeFile(path.join(out,'096-context-submenu-resize-receipt.json'),JSON.stringify(result,null,2)+'\n')
}
assert.deepEqual(result.failures,[])
console.log(JSON.stringify(result))
