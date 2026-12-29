#!/usr/bin/env node
// #204 scoped paired acceptance: compact Notification Center versus transient Undo.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { captureOverlayFonts } from './overlay-204-browser-fonts.mjs'
import { createOverlayAssetLedger } from './overlay-204-browser-assets.mjs'
import { assertNoticeCapturedBoundary, noticeBoundaryY } from './overlay-204-notice-gesture.mjs'

const origin = new URL(process.env.KINORA_E2E_ORIGIN).origin
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const sha = data => createHash('sha256').update(data).digest('hex')
const head = execFileSync('git', ['rev-parse','HEAD'], { encoding:'utf8' }).trim()
assert.equal(head, process.env.KINORA_E2E_EXPECTED_SHA)
const delta = sha(execFileSync('git', ['diff','--binary','HEAD','--','src','src-tauri/src','package.json','index.html']))
assert.equal(delta, process.env.KINORA_204_PRODUCT_DELTA ?? sha(''))
if(process.env.KINORA_204_EXACT_HOSTED==='1'){
  assert.equal(execFileSync('git',['status','--porcelain','--untracked-files=all'],{encoding:'utf8'}).trim(),'','Required hosted replay must use committed exact source')
  assert.equal(delta,sha(''),'Required hosted candidate must have no product delta')
}
const route = '/library?tab=collections'
const indexHash = sha(readFileSync(path.join(process.env.KINORA_APP_DIST ?? 'dist','index.html')))
const preview = await fetch(origin + route, { redirect: 'error' })
assert.equal(preview.status,200)
assert.equal(sha(Buffer.from(await preview.arrayBuffer())),indexHash)

const width = Number(process.env.KINORA_204_WIDTH)
assert.ok([1440,390].includes(width))
const touch = width === 390
const height = touch ? 844 : 900
const require = createRequire(process.env.PW_REQUIRE)
const { chromium } = require('playwright-core')
assert.ok(process.env.KINORA_CHROMIUM,'Use an integrity-qualified Chromium binary; no unsandboxed fallback')
const version = JSON.parse(readFileSync('package.json','utf8')).version
const out = process.env.KINORA_E2E_EVIDENCE_DIR
if (out) mkdirSync(out, { recursive:true })
const ownerKey = 'kinora.library.v2', guestKey = ownerKey + '.guest'
const a = { title:'Elephants Dream', ref:'movie:elephants-dream', at:Date.now()-5*60_000 }
const b = { title:'Big Buck Bunny', ref:'movie:big-buck-bunny', at:a.at-60*60_000 }
const g = { title:'Sintel', ref:'movie:sintel', at:a.at-180*60_000 }
const pick = ({ref,at}) => ({ref,at})
const ownerHistory = [a,b].map(pick), guestHistory = [g].map(pick)
const continuePoint = { [b.ref]:{ pos:18, dur:120, at:b.at } }
const watchlist = [b.ref]
const unavailableRef = 'local-movie:owned-272-retired'
const collection = { id:'owned-272',name:'Watch later together',items:[b.ref,unavailableRef,a.ref],createdAt:1 }
const screenshots = {}
const tree=execFileSync('git',['rev-parse',head+'^{tree}'],{encoding:'utf8'}).trim()
const anchors=Object.fromEntries(['src/App.tsx','src/components/Notifications.tsx','src/components/Notifications.css','src/components/Toast.tsx','src/lib/useBackdropDismiss.ts','src/lib/backdropStackOwner.ts','src/lib/overlayFocus.ts','src/screens/Library.tsx','src/screens/Library.css','src/state/uiState.tsx'].map(file=>[file,execFileSync('git',['rev-parse',head+':'+file],{encoding:'utf8'}).trim()]))
const report={head,tree,anchors,delta,indexHash,width,height,version,touch,screenshots,fonts:null,drawerGeometry:[],backdrop:null,bellFocusDiagnostic:null,failure:null}
const browser = await chromium.launch({ headless:true,chromiumSandbox:true,executablePath:process.env.KINORA_CHROMIUM })
try {
  const context = await browser.newContext({ viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block' })
  const ledger=await createOverlayAssetLedger(origin,indexHash)
  try {
    await context.route('**/*', async route => {
      const url = route.request().url()
      if(await ledger.handleLocal(route))return
      if(url.startsWith('data:')||url.startsWith('blob:'+origin+'/'))return route.continue()
      ledger.noteForeign(route,'blocked')
      return route.abort()
    })
    await context.addInitScript(({version,ownerKey,guestKey,ownerHistory,guestHistory,continuePoint,watchlist,collection}) => {
      if (location.hostname !== '127.0.0.1') return
      if (localStorage.getItem('kinora.version.v1')) return
      const put = (key,value) => localStorage.setItem(key, JSON.stringify(value))
      localStorage.setItem('kinora.version.v1',version)
      const prefs = { demoMode:false, viewMode:'desktop', layoutMode:'standard', keepHistory:true, contextualGuidance:false, soundFeedback:false, refreshSchedule:'manual' }
      const setup = {version:2,status:'completed',path:'easy',step:'done',interests:['library'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}
      const seen = { versions:[version], features:[], pendingVersions:[], deferredVersions:[] }
      put('kinora.profiles.v1', [{ id:'default',name:'History owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1 },{ id:'guest',name:'History guest',avatarColor:'#10b981',avatarIcon:'heart',isKids:false,createdAt:2 }])
      localStorage.setItem('kinora.active_profile.v1','default')
      localStorage.setItem('kinora.last_session.v1','/library?tab=collections')
      for (const [id,suffix] of [['default',''],['guest','.guest']]) {
        put('kinora.prefs.v2'+suffix,prefs)
        put('kinora.onboarding.v2'+suffix,setup)
        put('kinora.whats_new_seen.v2.'+id,seen)
      }
      put(ownerKey,{favourites:[],watchlist,progress:continuePoint,watched:[],history:ownerHistory,collections:[collection],reminders:[],recentSearches:[]})
      put(guestKey,{favourites:[],watchlist:[],progress:{},watched:[],history:guestHistory,collections:[{...collection,name:'Guest exact-ID collection',items:['movie:sintel']}],reminders:[],recentSearches:[]})
    }, {version,ownerKey,guestKey,ownerHistory,guestHistory,continuePoint,watchlist,collection})
    const page = await context.newPage(), errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.setDefaultTimeout(6500)
    const activate = locator => touch ? locator.tap() : locator.press('Enter')
    const named = (name,scope=page) => scope.getByRole('button',{name,exact:true})
    const read = key => page.evaluate(key=>JSON.parse(localStorage.getItem(key)??'{}'),key)
    const shot = async label => {
      if (out) screenshots[label]=sha(await page.screenshot({path:path.join(out,`notice-204-${width}-${label}.png`),animations:'disabled'}))
    }
    await page.goto(origin+route,{waitUntil:'domcontentloaded'})
    const card = page.locator('[data-collection-card="owned-272"]')
    await card.waitFor()
    // Qualify actual local font rendering before the time-limited Undo.
    report.fonts=await captureOverlayFonts(page)
    await activate(card)
    await page.waitForURL(url => url.searchParams.get('c') === collection.id)
    const removeButton = named('Remove '+b.title,page.locator('.item-grid'))
    const message = 'Removed '+b.title+' from '+collection.name
    const transient = page.locator('.ds-toast-stack .kinora-glass-notice').filter({hasText:message})
    const floatUndo = named('Undo',transient)
    const bell=page.getByRole('button',{name:/^Notifications and reminders,/})
    const drawer=page.getByRole('dialog',{name:'Notification Center',exact:true})
    const close=named('Close notification center',drawer)
    // ToastProvider publishes the exact Kinora title; the drawer exposes that
    // receipt in its accessible name, not just a generic action label.
    const historyUndoName='Undo: Kinora: '+message
    const historyUndo=named(historyUndoName,drawer.locator('.ds-notif-item').filter({hasText:message}))
    const red=process.env.KINORA_204_EXPECT_DUPLICATE==='1'
    const backdropRed=process.env.KINORA_204_NOTICE_BACKDROP_RED==='1'
    const ownerAbaRed=process.env.KINORA_204_NOTICE_OWNER_ABA_RED
    assert.ok(!backdropRed||(!red&&touch&&!ownerAbaRed),'Captured-touch RED has a separate exact compact scene')
    assert.ok(!ownerAbaRed||(!red&&touch&&!backdropRed&&['child','foreign'].includes(ownerAbaRed)),'Owner ABA RED is a separately scoped compact gesture')
    const measureDrawer=async()=>{
      const receipt=await drawer.evaluate(el=>{
        const v=visualViewport,r=el.getBoundingClientRect(),style=getComputedStyle(el)
        if(!v)throw Error('Actual visual viewport not available')
        return {viewport:{left:v.offsetLeft,top:v.offsetTop,width:v.width,height:v.height},rect:{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height},
          material:el.getAttribute('data-material-surface'),role:el.getAttribute('role'),modal:el.getAttribute('aria-modal'),
          padding:{left:style.paddingLeft,right:style.paddingRight,top:style.paddingTop,bottom:style.paddingBottom}}
      })
      assert.equal(receipt.material,'drawer')
      assert.equal(receipt.role,'dialog');assert.equal(receipt.modal,'true')
      const v=receipt.viewport,r=receipt.rect
      assert.ok(r.width>0&&r.height>0&&r.left>=v.left-1&&r.right<=v.left+v.width+1&&r.top>=v.top-1&&r.bottom<=v.top+v.height+1,JSON.stringify(receipt))
      report.drawerGeometry.push(receipt)
    }
    if(!touch){
      report.bellFocusDiagnostic={installed:false,snapshots:{},tabTraversal:null}
      await page.evaluate(()=>{
        const ids=new WeakMap();let nextId=0
        const id=node=>{
          if(!(node instanceof Node))return null
          if(!ids.has(node))ids.set(node,`focus-node-${++nextId}`)
          return ids.get(node)
        }
        const describe=node=>{
          if(!(node instanceof Element))return node?{nodeType:node.nodeType,nodeName:node.nodeName}:null
          const style=getComputedStyle(node),rect=node.getBoundingClientRect(),ancestors=[]
          for(let parent=node;parent instanceof Element;parent=parent.parentElement){
            const parentStyle=getComputedStyle(parent),parentRect=parent.getBoundingClientRect()
            ancestors.push({id:id(parent),tag:parent.tagName,role:parent.getAttribute('role'),
              className:typeof parent.className==='string'?parent.className:null,disabled:parent.matches(':disabled'),inert:parent.inert===true,
              hidden:parent.hidden===true,ariaHidden:parent.getAttribute('aria-hidden'),display:parentStyle.display,visibility:parentStyle.visibility,
              rect:{x:parentRect.x,y:parentRect.y,width:parentRect.width,height:parentRect.height}})
          }
          return {id:id(node),tag:node.tagName,role:node.getAttribute('role'),
            className:typeof node.className==='string'?node.className:null,
            connected:node.isConnected,disabled:node.matches(':disabled'),tabIndex:node instanceof HTMLElement?node.tabIndex:null,
            inert:node.inert===true,hidden:node.hidden===true,ariaHidden:node.getAttribute('aria-hidden'),
            display:style.display,visibility:style.visibility,rect:{x:rect.x,y:rect.y,width:rect.width,height:rect.height},ancestors}
        }
        const events=[]
        const record=event=>{
          if(events.length>=1024)return
          if((event.type==='keydown'||event.type==='keyup')&&!['Enter','Tab','Shift'].includes(event.key))return
          events.push({type:event.type,trusted:event.isTrusted,key:event.key??null,shift:event.shiftKey??false,detail:event.detail??null,
            observedAt:performance.now(),target:describe(event.target),relatedTarget:describe(event.relatedTarget??null),
            active:describe(document.activeElement),hasFocus:document.hasFocus()})
        }
        for(const type of ['focusin','focusout','keydown','keyup','click'])document.addEventListener(type,record,true)
        window.__notice204BellFocus={id,describe,events}
      })
      report.bellFocusDiagnostic.installed=true
    }
    const captureBellFocus=async(label,removeButton)=>{
      const snapshot=await page.evaluate(()=>{
        const diag=window.__notice204BellFocus
        if(!diag)throw Error('Bell focus diagnostic was not installed before removal')
        const describe=diag.describe
        const bellNodes=[...document.querySelectorAll('button[aria-label^="Notifications and reminders,"]')]
        const visible=element=>Boolean(element.isConnected&&element.getClientRects().length&&getComputedStyle(element).display!=='none'&&getComputedStyle(element).visibility!=='hidden')
        const modalNodes=[...document.querySelectorAll('dialog[open], [role="dialog"], [aria-modal="true"], .modal-backdrop, .ds-command-backdrop, .ds-context-menu[role="menu"]')]
          .filter(visible).map(describe)
        const overlaySelector=[
          'dialog[open]','[role="dialog"]','[role="alertdialog"]','[role="menu"]','[role="listbox"]','#header-search-dropdown',
          '.modal-backdrop','.ds-command-backdrop','[data-voice-interaction="active"]','.ds-notif-drawer','.ds-task-center.is-open',
          '.header-profile-dropdown','.ds-drawer-panel','.ds-bottom-sheet','.player-drawer.is-open','.epg-drawer.is-open',
          '.qcd-drawer.is-open','.home-side-hub:not(.is-collapsed)','.audio-now-playing-overlay','.ambient-screensaver',
          '.ambient-screensaver-backdrop',
        ].join(', ')
        let topOverlay=null,topLayer=-Infinity
        for(const candidate of document.querySelectorAll(overlaySelector)){
          if(candidate.closest('[hidden], [inert], [aria-hidden="true"]'))continue
          let layer=0,candidateVisible=true
          for(let node=candidate;node&&node!==document.body;node=node.parentElement){
            const style=getComputedStyle(node)
            if(style.display==='none'||style.visibility==='hidden'){candidateVisible=false;break}
            if(node instanceof HTMLDialogElement&&node.open){layer=Infinity;break}
            layer=Math.max(layer,Number.parseInt(style.zIndex,10)||0)
          }
          if(candidateVisible&&layer>=topLayer){topOverlay=candidate;topLayer=layer}
        }
        const undoNodes=[...document.querySelectorAll('button')].filter(button=>/^Undo(?:\b|:)/.test(button.getAttribute('aria-label')??button.textContent?.trim()??'')).map(describe)
        const toastNodes=[...document.querySelectorAll('.ds-toast-stack, .ds-toast-container, .kinora-glass-notice')].map(element=>({visible:visible(element),...describe(element)}))
        const bell=bellNodes.length===1?bellNodes[0]:null,rect=bell?.getBoundingClientRect()
        const hit=rect?document.elementsFromPoint(rect.x+rect.width/2,rect.y+rect.height/2).slice(0,8).map(describe):[]
        return {observedAt:performance.now(),hasFocus:document.hasFocus(),active:describe(document.activeElement),bellCount:bellNodes.length,
          bell:describe(bell),bellHitStack:hit,topOverlay:describe(topOverlay),visibleModalOrMenu:modalNodes,undoButtons:undoNodes,toastNodes,trustedEvents:diag.events.slice()}
      })
      snapshot.removeButton=await page.evaluate(()=>{
        const diag=window.__notice204BellFocus
        return diag?.describe(diag.removeButton)??null
      })
      report.bellFocusDiagnostic.snapshots[label]=snapshot
      return snapshot
    }
    await removeButton.waitFor()
    if(!touch)await removeButton.evaluate(element=>{window.__notice204BellFocus.removeButton=element})
    const owner = await read(ownerKey), guest = await read(guestKey)
    const recordRemoval=async()=>{
      if(!touch)await captureBellFocus('before-removal',removeButton)
      await activate(removeButton)
      await floatUndo.waitFor({state:'visible'})
      await removeButton.waitFor({state:'hidden'})
      if(!touch)await captureBellFocus('after-removal-before-bell-focus',removeButton)
      assert.deepEqual((await read(ownerKey)).collections,[{...collection,items:[unavailableRef,a.ref]}])
      await bell.waitFor({state:'visible'})
      const bellCount=await page.locator('button[aria-label^="Notifications and reminders,"]').count()
      const bellBefore=await bell.evaluate(el=>{const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return {connected:el.isConnected,disabled:el.disabled,expanded:el.getAttribute('aria-expanded'),active:document.activeElement===el,
        rect:{x:r.x,y:r.y,width:r.width,height:r.height},centerHit:{tag:hit?.tagName??null,exact:hit===el,inside:!!hit&&el.contains(hit)}}})
      assert.ok(bellCount===1&&bellBefore.connected&&!bellBefore.disabled&&bellBefore.rect.width>0&&bellBefore.rect.height>0&&bellBefore.centerHit.inside,
        'Unique notification bell must be connected, enabled, visible and hit-owned before activation')
      if(touch){
        await activate(bell)
      }else{
        await bell.focus()
        const focused=await bell.evaluate(el=>document.activeElement===el)
        const afterFocus=await captureBellFocus('after-programmatic-focus-attempt',removeButton)
        report.bellActivationTrace={before:{count:bellCount,...bellBefore},focused,events:[],after:null,pageErrors:[...errors]}
        if(!focused){
          // Diagnostic only: trusted Tab evidence never satisfies this direct-focus precondition.
          const tabStart=afterFocus.active?.id??null
          const tabCount=await page.evaluate(()=>[...document.querySelectorAll('a[href],area[href],button,input,select,textarea,[tabindex]')]
            .filter(element=>element.tabIndex>=0&&!element.matches(':disabled')&&!element.closest('[hidden],[inert],[aria-hidden="true"]')&&
              getComputedStyle(element).display!=='none'&&getComputedStyle(element).visibility!=='hidden'&&element.getClientRects().length).length)
          const tab={start:afterFocus.active,tabStopCount:tabCount,steps:[],stopReason:null}
          if(!afterFocus.hasFocus)tab.stopReason='document-not-focused'
          else if(afterFocus.visibleModalOrMenu.length)tab.stopReason='visible-modal-or-menu-present'
          else if(!tabStart)tab.stopReason='no-active-element-identity'
          else if(tabCount===0)tab.stopReason='no-native-tab-stops'
          else if(tabCount>200)tab.stopReason='tab-stop-count-exceeds-diagnostic-bound'
          else{
            const seen=new Set([tabStart])
            for(let index=0;index<Math.max(1,tabCount+1);index++){
              const eventOffset=await page.evaluate(()=>window.__notice204BellFocus.events.length)
              await page.keyboard.press('Tab')
              const state=await page.evaluate(eventOffset=>{
                const diag=window.__notice204BellFocus
                const bellNodes=[...document.querySelectorAll('button[aria-label^="Notifications and reminders,"]')]
                const active=document.activeElement,bell=bellNodes.length===1?bellNodes[0]:null
                return {hasFocus:document.hasFocus(),active:diag.describe(active),bellCount:bellNodes.length,bell:diag.describe(bell),events:diag.events.slice(eventOffset)}
              },eventOffset)
              const trustedTabEvents=state.events.filter(event=>event.trusted&&event.key==='Tab'&&['keydown','keyup'].includes(event.type))
              const step={index:index+1,active:state.active,bell:state.bell,bellFocused:Boolean(state.bell&&state.active?.id===state.bell.id),
                hasFocus:state.hasFocus,trustedTabEvents}
              tab.steps.push(step)
              if(step.bellFocused){tab.stopReason='exact-bell-reached-by-trusted-tab';break}
              if(!state.hasFocus){tab.stopReason='document-lost-focus';break}
              if(!state.active?.id||seen.has(state.active.id)){tab.stopReason='focus-cycle-or-no-change';break}
              seen.add(state.active.id)
            }
            tab.stopReason??='native-tab-stop-bound-reached'
          }
          tab.trustedEvents=await page.evaluate(()=>window.__notice204BellFocus.events.slice())
          report.bellFocusDiagnostic.tabTraversal=tab
        }
        assert.equal(focused,true,'Exact notification bell must hold focus before keyboard activation')
        await page.evaluate(()=>{
          const bell=document.querySelector('button[aria-label^="Notifications and reminders,"]')
          window.ownedNotice204BellEvents=[]
          window.ownedNotice204BellController?.abort()
          const controller=new AbortController();window.ownedNotice204BellController=controller
          const record=event=>{
            const path=event.composedPath()
            if(event.type==='click'&&!path.includes(bell))return
            const dialogs=[...document.querySelectorAll('[role="dialog"][aria-label="Notification Center"]')]
            const dialog=dialogs.length===1?dialogs[0]:null
            const dialogClose=dialog?.querySelector('button[aria-label="Close notification center"]')??null
            window.ownedNotice204BellEvents.push({type:event.type,trusted:event.isTrusted,key:event.key??null,detail:event.detail??null,targetExact:event.target===bell,bellInPath:path.includes(bell),
              targetTag:event.target instanceof Element?event.target.tagName:null,
              dialogCount:dialogs.length,dialogVisible:!!dialog&&!!dialog.getClientRects().length&&getComputedStyle(dialog).visibility!=='hidden',closeExact:event.target===dialogClose,activeCloseExact:document.activeElement===dialogClose,
              activeTag:document.activeElement instanceof Element?document.activeElement.tagName:null})
          }
          for(const type of ['keydown','keyup','click'])window.addEventListener(type,record,{capture:true,signal:controller.signal})
        })
        await page.keyboard.press('Enter')
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
        report.bellActivationTrace={...report.bellActivationTrace,
          events:await page.evaluate(()=>{const events=window.ownedNotice204BellEvents??[];window.ownedNotice204BellController?.abort();delete window.ownedNotice204BellController;return events}),
          after:await page.evaluate(()=>({dialogCount:document.querySelectorAll('[role="dialog"][aria-label="Notification Center"]').length,
            dialogVisible:!![...document.querySelectorAll('[role="dialog"][aria-label="Notification Center"]')].find(el=>el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden'),
            bellExpanded:document.querySelector('button[aria-label^="Notifications and reminders,"]')?.getAttribute('aria-expanded')??null,
            activeTag:document.activeElement instanceof Element?document.activeElement.tagName:null,
            alertCount:document.querySelectorAll('[role="alert"]').length})),
          pageErrors:[...errors]}
        const bellEvents=report.bellActivationTrace.events
        const enterDownIndex=bellEvents.findIndex(event=>event.type==='keydown'&&event.trusted&&event.key==='Enter'&&event.targetExact)
        const trustedKeyboardClickIndex=bellEvents.findIndex(event=>event.type==='click'&&event.trusted&&event.targetExact&&event.bellInPath&&event.detail===0)
        const enterUpIndex=bellEvents.findIndex((event,index)=>index>trustedKeyboardClickIndex&&event.type==='keyup'&&event.trusted&&event.key==='Enter'&&
          (event.targetExact||(event.dialogCount===1&&event.dialogVisible&&event.closeExact&&event.activeCloseExact)))
        const trustedKeyboardClick=trustedKeyboardClickIndex>enterDownIndex
        const trustedEnterUpAfterOwnedOpen=enterUpIndex>trustedKeyboardClickIndex&&report.bellActivationTrace.after.dialogVisible
        report.bellActivationTrace.keyboardActivation={trustedEnterDown:enterDownIndex>=0,trustedClick:trustedKeyboardClick,
          trustedEnterUpAfterOwnedOpen,enterDownIndex,trustedKeyboardClickIndex,enterUpIndex}
        assert.ok(enterDownIndex>=0&&trustedKeyboardClick&&trustedEnterUpAfterOwnedOpen,
          'Exact bell must receive trusted Enter down, its trusted keyboard-generated click, then Enter up on the bell or the newly focused Close control: '+JSON.stringify(report.bellActivationTrace))
      }
      await drawer.waitFor()
      await historyUndo.waitFor()
      assert.equal(await historyUndo.count(),1,'exactly one contextual history Undo for this receipt')
      assert.equal(await named(historyUndoName,drawer).count(),1,'drawer has no ambiguous contextual Undo')
      assert.equal(await transient.getByRole('button',{name:'Undo',exact:true,includeHidden:true}).count(),1,'one exact transient Undo DOM identity for this receipt')
      await measureDrawer()
      assert.ok(await close.evaluate(el=>el===document.activeElement))
      const visible=[]
      for(const button of await page.getByRole('button',{name:/^Undo(?::|$)/}).all()){
        if(await button.isVisible())visible.push(await button.evaluate(node=>({
          owner:node.closest('.ds-toast-stack')?'transient':node.closest('.ds-notif-drawer')?'history':'foreign',
          name:node.getAttribute('aria-label')??node.textContent?.trim(),
        })))
      }
      const duplicate=red||!touch
      assert.equal(await floatUndo.isVisible(),duplicate,'modal transient Undo visibility')
      assert.equal(visible.length,duplicate?2:1,'only the in-drawer Undo should be available on compact view')
      assert.deepEqual(visible.sort((a,b)=>a.owner.localeCompare(b.owner)),[
        {owner:'history',name:historyUndoName},
        ...(duplicate?[{owner:'transient',name:'Undo'}]:[]),
      ],'exact history and transient action ownership, without foreign or duplicate Undo controls')
      report.undoVisibility=visible
      assert.ok(await historyUndo.evaluate(button=>{
        const r=button.getBoundingClientRect()
        return button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
      }),'history Undo must actually receive a pointer')
      return duplicate
    }
    await recordRemoval()
    await shot('204-drawer-open')
    if(!red){
      // On desktop the genuine toast remains interactive behind this custom
      // modal. On compact it is deliberately hidden; exercise recovery from
      // the actual bell instead. Focus loss is introduced, but the following
      // Tab / Shift+Tab / Escape are genuine browser keyboard actions.
      const outside = touch ? bell : floatUndo
      await outside.focus()
      assert.equal(await outside.evaluate(el=>document.activeElement===el),true)
      await page.keyboard.press('Tab')
      assert.equal(await close.evaluate(el=>document.activeElement===el),true,'recover forward Tab into notification top owner')
      await outside.focus()
      await page.keyboard.press('Shift+Tab')
      assert.equal(await drawer.evaluate(el=>document.activeElement===[...el.querySelectorAll('button:not([disabled])')].at(-1)),true,'recover reverse Tab without leaking to page')
      await shot('204-recovered-modal-focus')
      const beforeEscape = page.url()
      // The modal can be dismissed without consuming the transient or giving it a new timer.
      await page.keyboard.press('Escape')
      assert.equal(page.url(),beforeEscape,'Escape must not also navigate away')
      await drawer.waitFor({state:'hidden'})
      await floatUndo.waitFor()
      assert.ok(await bell.evaluate(el=>el===document.activeElement),'close restores the original bell')
      await activate(bell)
      await drawer.waitFor()
      await transient.waitFor({state:'detached',timeout:6500})
      await historyUndo.waitFor()
      await activate(historyUndo)
      await drawer.waitFor({state:'hidden'})
      await removeButton.waitFor()
      assert.deepEqual(await read(ownerKey),owner,'original collection restored once in original order')
      assert.deepEqual(await read(guestKey),guest,'sibling profile unchanged')
      assert.ok(await bell.evaluate(el=>el===document.activeElement),'action restores bell')
      await activate(bell)
      await drawer.waitFor()
      assert.equal(await historyUndo.count(),0,'consumed Undo must not recur when reopening')
      await activate(close)
      // A separate fresh center has no pending Undo and does not extend any
      // earlier timer. Actual touch capture can retain a backdrop event
      // target after the visible pointer entered the real drawer.
      await activate(bell)
      await drawer.waitFor()
      await measureDrawer()
      const notificationBytes=()=>page.evaluate(()=>localStorage.getItem('kinora.notifications.v1'))
      const beforeNotificationBytes=await notificationBytes()
      assert.ok(beforeNotificationBytes!==null,'Current durable notification history must exist')
      const persisted=JSON.parse(beforeNotificationBytes)
      assert.ok(Array.isArray(persisted))
      const unread=persisted.filter(n=>!n.read).length
      const beforeBell=await bell.getAttribute('aria-label')
      const badge=drawer.locator('.ds-notif-unread-badge')
      const expectedBadge=unread?unread+' new':null
      const checkNotificationAuthority=async(phase,retained)=>{
        assert.equal(await notificationBytes(),beforeNotificationBytes,'Gesture must preserve byte-identical notifications.v1: '+phase)
        assert.equal(await bell.getAttribute('aria-label'),beforeBell,'Gesture must preserve actual bell unread state: '+phase)
        if(retained)assert.equal(await badge.count()?await badge.textContent():null,expectedBadge,'Retained actual drawer unread badge: '+phase)
        assert.deepEqual(await read(ownerKey),owner);assert.deepEqual(await read(guestKey),guest)
        report.notificationAuthority??=[]
        report.notificationAuthority.push({phase,receiptSha256:sha(beforeNotificationBytes),unread,bell:beforeBell,drawerBadge:retained?expectedBadge:null,unchanged:true})
      }
      await checkNotificationAuthority('before-physical-gesture',true)
      const measuredTop=await drawer.evaluate(async el=>{
        const backdrop=el.closest('.ds-notif-backdrop')
        if(!backdrop||el.parentElement!==backdrop)throw Error('No exact physical Notification Center owner')
        await Promise.all([el,backdrop].flatMap(node=>node.getAnimations())
          .filter(animation=>Number.isFinite(animation.effect?.getComputedTiming().endTime))
          .map(animation=>animation.finished.catch(()=>{})))
        return el.getBoundingClientRect().top
      })
      const boundary=noticeBoundaryY(measuredTop,touch)
      const points=await drawer.evaluate(async(el,{touch,measuredTop,boundary})=>{
        const backdrop=el.closest('.ds-notif-backdrop')
        if(!backdrop||el.parentElement!==backdrop)throw Error('No exact physical Notification Center owner')
        // A visible locator can precede the native drawer entrance settling.
        // Observe the actual finite animations, then two real frames; do not
        // inject CSS, reposition the drawer or repeat a failed touch.
        await Promise.all([el,backdrop].flatMap(node=>node.getAnimations())
          .filter(animation=>Number.isFinite(animation.effect?.getComputedTiming().endTime))
          .map(animation=>animation.finished.catch(()=>{})))
        const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve))
        const rect=node=>{const r=node.getBoundingClientRect();return [r.left,r.top,r.right,r.bottom]}
        await frame()
        const before=[...rect(el),...rect(backdrop)]
        await frame()
        const after=[...rect(el),...rect(backdrop)]
        const settled=el.isConnected&&backdrop.isConnected&&el.parentElement===backdrop&&
          before.every((value,i)=>Number.isFinite(value)&&Math.abs(value-after[i])<=.01)
        if(!settled)throw Error('Actual drawer/backdrop geometry did not settle before input')
        const r=el.getBoundingClientRect(),scrim=backdrop.getBoundingClientRect()
        const x=Math.floor(r.left+r.width/2)
        // Maximize distance from the sheet at touch-down while retaining
        // one CSS pixel of interior clearance and the original 12px limit.
        if(Math.abs(r.top-measuredTop)>.01)throw Error('Drawer moved after boundary measurement')
        const {y,innerY}=boundary
        const boundarySpan=innerY-y
        if(y<0||boundarySpan<=0||boundarySpan>12||document.elementFromPoint(x,y)!==backdrop||
            !el.contains(document.elementFromPoint(x,innerY)))throw Error('No actual Notification Center backdrop-to-drawer boundary within tap slop')
        // A fresh outside tap and an interposed-owner ABA do not need to be
        // near the sheet edge. Use the same physical scrim with a clear
        // interior contact region, not a touch adjusted to drawer content.
        const positive={x,y:touch?Math.floor((Math.max(scrim.top,visualViewport?.offsetTop??0)+r.top)/2):y}
        if(touch){
          for(const dx of [-16,0,16])for(const dy of [-16,0,16]){
            if(document.elementFromPoint(positive.x+dx,positive.y+dy)!==backdrop)throw Error('No isolated actual interior scrim contact region')
          }
        }
        const trace=window.ownedNotice204=[]
        window.ownedNotice204Drawer=el
        window.ownedNotice204Backdrop=backdrop
        const describe=node=>node instanceof Element?{tag:node.tagName,role:node.getAttribute('role'),id:node.id.slice(0,120),
          classes:[...node.classList].slice(0,12),backdrop:node===backdrop,drawer:node===el,inDrawer:el.contains(node)}:
          {tag:node===document?'#document':node===window?'#window':'#other',backdrop:false,drawer:false,inDrawer:false}
        const hasCapture=(node,id)=>node instanceof Element&&Number.isSafeInteger(id)&&id>=0&&node.hasPointerCapture(id)
        for(const type of ['pointerdown','gotpointercapture','pointermove','pointerup','pointercancel','lostpointercapture','click'])document.addEventListener(type,event=>{
          const hit=document.elementFromPoint(event.clientX,event.clientY),eventPath=event.composedPath(),id=event.pointerId??null
          if(trace.length>=100)throw Error('Notification gesture trace too large')
          trace.push({type,trusted:event.isTrusted,pointerType:event.pointerType??null,pointerId:id,
            targetBackdrop:event.target===backdrop,hitBackdrop:hit===backdrop,hitDrawer:el.contains(hit),x:event.clientX,y:event.clientY,detail:event.detail??0,
            button:event.button,primary:event.isPrimary??null,observedAt:performance.now(),
            ownerCurrent:el.isConnected&&backdrop.isConnected&&el.parentElement===backdrop&&
              document.querySelectorAll('.ds-notif-backdrop').length===1&&document.querySelector('.ds-notif-backdrop')===backdrop&&
              document.querySelectorAll('.ds-notif-drawer[aria-label="Notification Center"]').length===1&&document.querySelector('.ds-notif-drawer[aria-label="Notification Center"]')===el,
            target:describe(event.target),hit:describe(hit),targetPath:eventPath.slice(0,16).map(describe),
            pathStartsAtTarget:eventPath[0]===event.target,pathIncludesBackdrop:eventPath.includes(backdrop),pathIncludesDrawer:eventPath.includes(el),
            capture:{backdrop:hasCapture(backdrop,id),drawer:hasCapture(el,id),target:hasCapture(event.target,id),
              pathOwners:eventPath.filter(node=>hasCapture(node,id)).map(describe)}})
        },true)
        return {x,y,innerY,boundarySpan,positive,settled,drawerTop:r.top,scrimTop:scrim.top}
      },{touch,measuredTop,boundary})
      report.backdrop={points,captured:[],retained:await drawer.isVisible()}
      let cdp
      const trace=()=>page.evaluate(()=>window.ownedNotice204)
      const waitClick=()=>page.waitForFunction(()=>window.ownedNotice204.some(e=>e.type==='click'&&e.trusted),undefined,{timeout:2500})
      if(touch){
        cdp=await context.newCDPSession(page)
        let captured
        try{
          await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:points.x,y:points.y,id:1,radiusX:1,radiusY:1}]})
          await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:points.x,y:points.innerY,id:1,radiusX:1,radiusY:1}]})
          await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
          await waitClick()
          await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
        }finally{
          captured=await trace()
          report.backdrop={points,captured,retained:await drawer.isVisible()}
        }
        const down=captured.find(e=>e.type==='pointerdown'&&e.trusted&&e.pointerType==='touch'&&e.targetBackdrop&&e.hitBackdrop)
        const up=captured.find(e=>e.type==='pointerup'&&e.trusted&&e.pointerType==='touch'&&e.targetBackdrop&&e.hitDrawer)
        const click=captured.find(e=>e.type==='click'&&e.trusted&&e.targetBackdrop)
        assert.ok(down&&up&&click&&down.pointerId===up.pointerId&&down.pointerId===click.pointerId,
          'Require actual touch capture crossing inside the drawer before its trusted click, not a synthetic event')
        report.backdrop.captureWitness=assertNoticeCapturedBoundary(captured,points)
        if(backdropRed){
          assert.equal(report.backdrop.retained,false,'RED requires observed improper dismissal from the actual captured-inside touch')
          await drawer.waitFor({state:'hidden'})
          report.backdrop.redObserved=true
          await checkNotificationAuthority('captured-inside-red-retained-bytes',false)
          await shot('204-red-captured-touch-drawer-dismissed')
        }else{
          assert.equal(report.backdrop.retained,true,'Captured touch released inside the real drawer must not dismiss it')
          await page.keyboard.press('Tab')
          assert.equal(await drawer.evaluate(el=>el.contains(document.activeElement)),true)
          await shot('204-captured-touch-drawer-retained')
          await checkNotificationAuthority('captured-inside-retained',true)
          // A distinct ordinary touch wholly inside the drawer must also stay
          // open. The boundary-crossing click above targets its captured
          // backdrop; this receipt proves an in-drawer press/up/click route.
          const innerPoint=await drawer.evaluate(el=>{
            const r=el.getBoundingClientRect(),x=Math.floor(r.right-6),y=Math.floor(r.top+r.height/2)
            const hit=document.elementFromPoint(x,y)
            if(!el.contains(hit)||hit.closest('button,a,input,select,textarea,[role="button"]'))
              throw Error('No safe non-interactive physical point inside the real drawer')
            return {x,y}
          })
          await page.evaluate(()=>{
            window.ownedNotice204Focus=[]
            const describe=node=>{
              if(!(node instanceof Element))return null
              const drawer=document.querySelector('.ds-notif-drawer')
              const focusable=node.matches('a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"])')
              return {tag:node.tagName,hasId:Boolean(node.id),role:node.getAttribute('role'),
                tabIndex:node instanceof HTMLElement?node.tabIndex:null,focusable,inDrawer:Boolean(drawer?.contains(node))}
            }
            for(const type of ['focusout','focusin'])document.addEventListener(type,event=>{
              window.ownedNotice204Focus.push({type,target:describe(event.target),related:describe(event.relatedTarget),active:describe(document.activeElement)})
            },true)
          })
          await page.evaluate(()=>{window.ownedNotice204.length=0})
          await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:innerPoint.x,y:innerPoint.y,id:2,radiusX:1,radiusY:1}]})
          await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
          await waitClick()
          await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
          const innerEvents=await trace()
          const innerDownIndex=innerEvents.findIndex(e=>e.type==='pointerdown'&&e.trusted&&e.pointerType==='touch'&&e.primary&&e.button===0&&e.ownerCurrent&&e.hitDrawer&&!e.targetBackdrop&&e.target?.inDrawer)
          const innerDown=innerEvents[innerDownIndex]
          const innerUpIndex=innerEvents.findIndex((e,i)=>i>innerDownIndex&&e.type==='pointerup'&&e.trusted&&e.pointerType==='touch'&&e.primary&&e.button===0&&e.ownerCurrent&&e.hitDrawer&&!e.targetBackdrop&&e.target?.inDrawer&&e.pointerId===innerDown?.pointerId)
          const innerUp=innerEvents[innerUpIndex]
          const innerClickIndex=innerEvents.findIndex((e,i)=>i>innerUpIndex&&e.type==='click'&&e.trusted&&e.pointerType==='touch'&&e.button===0&&e.detail>0&&e.ownerCurrent&&e.hitDrawer&&!e.targetBackdrop&&e.target?.inDrawer&&e.pointerId===innerDown?.pointerId)
          const innerClick=innerEvents[innerClickIndex]
          assert.ok(innerDownIndex>=0&&innerUpIndex>innerDownIndex&&innerClickIndex>innerUpIndex&&
              innerDown.pointerId===innerUp.pointerId&&innerDown.pointerId===innerClick.pointerId,
            'A separate plain drawer touch must produce same-pointer trusted down, up, and click inside the drawer')
          assert.equal(innerEvents.filter(e=>e.type==='pointerdown').length,1,'Plain drawer tap has exactly one physical press')
          assert.ok(innerEvents.every(e=>e.trusted&&e.pointerType==='touch'&&e.pointerId===innerDown.pointerId&&e.ownerCurrent),
            'Every plain drawer tap event belongs to the same current trusted touch owner')
          assert.ok([innerDown,innerUp].every(e=>Math.abs(e.x-innerPoint.x)<=1&&Math.abs(e.y-innerPoint.y)<=1),
            'Plain drawer touch down and release match the measured safe interior point')
          assert.equal(await drawer.isVisible(),true,'A plain inside-drawer touch must not dismiss the Notification Center')
          const focusEvidence=await page.evaluate(()=>{
            const node=document.activeElement,drawer=document.querySelector('.ds-notif-drawer')
            const focusable=node instanceof Element&&node.matches('a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"])')
            return {active:node instanceof Element?{tag:node.tagName,hasId:Boolean(node.id),role:node.getAttribute('role'),
              tabIndex:node instanceof HTMLElement?node.tabIndex:null,focusable,inDrawer:Boolean(drawer?.contains(node))}:null,
              transitions:window.ownedNotice204Focus??[]}
          })
          report.backdrop.innerTap={point:innerPoint,events:innerEvents,focus:focusEvidence,retained:true}
          assert.equal(await drawer.evaluate(el=>el.contains(document.activeElement)),true,'Plain inside touch must keep focus in the modal')
          await checkNotificationAuthority('plain-drawer-touch-retained',true)
          report.backdrop.aba=[]
          // Exact mounted drawer/backdrop remain the real Notification route.
          // These bounded adversarial mutations occur only after a genuine
          // pointerup and before its actual subsequent native click. The
          // temporary native modal is an explicit authored stack adversary,
          // not another claimed production route or a mocked trusted event.
          for(const kind of ownerAbaRed?[ownerAbaRed]:['child','foreign']){
            await page.evaluate(kind=>{
              window.ownedNotice204.length=0
              window.addEventListener('pointerup',event=>{
                const drawer=window.ownedNotice204Drawer,backdrop=window.ownedNotice204Backdrop
                if(!event.isTrusted||event.target!==backdrop||document.elementFromPoint(event.clientX,event.clientY)!==backdrop||
                  !drawer.isConnected||drawer.parentElement!==backdrop)throw Error('Wrong exact physical drawer backdrop release')
                if(kind==='child'){
                  const before=drawer.nextSibling
                  backdrop.removeChild(drawer);backdrop.insertBefore(drawer,before)
                  if(!drawer.isConnected||drawer.parentElement!==backdrop)throw Error('Same exact live drawer child required after ABA')
                }else{
                  const foreign=document.createElement('dialog')
                  foreign.textContent='Authored temporary modal stack adversary'
                  try{
                    document.body.appendChild(foreign)
                    foreign.showModal()
                    const hit=document.elementFromPoint(event.clientX,event.clientY)
                    if(!foreign.matches(':modal')||!(hit===foreign||foreign.contains(hit)))throw Error('Actual temporary higher native modal admission required')
                    foreign.close()
                  }finally{if(foreign.open)foreign.close();foreign.remove()}
                  if(!drawer.isConnected||drawer.parentElement!==backdrop)throw Error('Original drawer must remain after foreign retirement')
                }
                window.ownedNotice204.push({type:'stack-aba-'+kind,trusted:false,targetBackdrop:true})
              },{once:true})
            },kind)
            await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:points.positive.x,y:points.positive.y,id:1,radiusX:1,radiusY:1}]})
            await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
            await waitClick()
            await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
            const records=await trace()
            const began=records.find(e=>e.type==='pointerdown'&&e.trusted&&e.pointerType==='touch'&&e.targetBackdrop&&e.hitBackdrop)
            const released=records.findIndex(e=>e.type==='pointerup'&&e.trusted&&e.pointerType==='touch'&&e.targetBackdrop&&e.hitBackdrop&&e.pointerId===began?.pointerId)
            const inserted=records.findIndex(e=>e.type==='stack-aba-'+kind)
            const clicked=records.findIndex(e=>e.type==='click'&&e.trusted&&e.pointerType==='touch'&&e.targetBackdrop&&e.pointerId===began?.pointerId)
            const retained=await drawer.isVisible()
            report.backdrop.aba.push({kind,records,retained})
            assert.ok(began&&released>=0&&inserted>released&&clicked>inserted,'Actual intervening owner ABA must precede the same trusted native click')
            if(ownerAbaRed){
              assert.equal(retained,false,'Owner ABA RED requires actually observed improper dismissal of this drawer')
              await drawer.waitFor({state:'hidden'})
              await checkNotificationAuthority('owner-aba-'+kind+'-red-unchanged-bytes',false)
              await shot('204-owner-aba-'+kind+'-red-dismissed')
            }else{
              assert.equal(retained,true,'Same physical backdrop must not consume retired stack owner gesture')
              assert.equal(await drawer.evaluate(el=>el===window.ownedNotice204Drawer&&el.parentElement===window.ownedNotice204Backdrop),true)
              await checkNotificationAuthority('owner-aba-'+kind+'-retained',true)
              await page.keyboard.press('Tab')
              assert.equal(await drawer.evaluate(el=>el.contains(document.activeElement)),true)
              await shot('204-owner-aba-'+kind+'-retained')
            }
          }
          if(!ownerAbaRed){
            await page.evaluate(()=>{window.ownedNotice204.length=0})
            await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:points.positive.x,y:points.positive.y,id:1,radiusX:1,radiusY:1}]})
            await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
          }
        }
      }else await page.mouse.click(points.x,points.y)
      if(!backdropRed&&!ownerAbaRed){
        await drawer.waitFor({state:'hidden'})
        const admitted=await trace(),positive=admitted.filter(e=>e.trusted&&e.targetBackdrop&&e.hitBackdrop&&['pointerdown','pointerup','click'].includes(e.type))
        assert.deepEqual(positive.map(e=>e.type),['pointerdown','pointerup','click'])
        assert.ok(positive.every(e=>e.pointerType===(touch?'touch':'mouse')&&e.pointerId===positive[0].pointerId))
        report.backdrop={...(report.backdrop??{points}),positive:admitted,freshDismissal:true}
        assert.equal(await bell.evaluate(el=>document.activeElement===el),true,'Fresh actual backdrop dismissal restores exact bell')
        await checkNotificationAuthority('fresh-physical-dismissal',false)
        await shot('204-fresh-actual-backdrop-dismissal')
      }
      await cdp?.detach()
    }
    assert.deepEqual(errors,[])
    report.assetAuthority=await ledger.receipt()
    report.red=red
    report.backdropRed=backdropRed
    report.ownerAbaRed=ownerAbaRed??null
    report.receipt=ownerAbaRed?'RED: actual '+ownerAbaRed+' stack-owner ABA incorrectly dismissed the drawer':backdropRed?'RED: actual captured-inside touch incorrectly dismissed the drawer':red?'duplicate reproduced':'modal owner, natural expiry, exact one-use Undo, focus and profile verified'
    console.log(JSON.stringify(report))
  } catch(error) {
    report.failure=error instanceof Error?error.stack:String(error)
    report.assetAuthority=ledger.diagnostics()
    if(out){
      const failedPage=context.pages()[0]
      if(failedPage){
        report.observedFailureTrace=await failedPage.evaluate(()=>window.ownedNotice204??[]).catch(()=>[])
        const bytes=await failedPage.screenshot({path:path.join(out,'notice-204-'+width+'-failure.png'),animations:'disabled'}).catch(()=>null)
        if(bytes)screenshots.failure=sha(bytes)
      }
    }
    throw error
  } finally { await context.close() }
} finally {
  await browser.close()
  if(out)writeFileSync(path.join(out,'notice-204-'+width+'-receipt.json'),JSON.stringify(report,null,2)+'\n')
}
