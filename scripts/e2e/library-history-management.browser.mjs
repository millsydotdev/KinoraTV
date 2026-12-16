#!/usr/bin/env node
// D07 scoped paired acceptance: real Library controls & profile persistence, no playback/provider claim.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const origin = new URL(process.env.KINORA_E2E_ORIGIN).origin
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const sha = data => createHash('sha256').update(data).digest('hex')
const head = execFileSync('git', ['rev-parse','HEAD'], { encoding:'utf8' }).trim()
assert.equal(head, process.env.KINORA_E2E_EXPECTED_SHA)
const delta = sha(execFileSync('git', ['diff','--binary','HEAD','--','src','src-tauri/src','package.json','index.html']))
assert.equal(delta, process.env.KINORA_272_PRODUCT_DELTA ?? sha(''))
const collectionMode = process.env.KINORA_272_COLLECTION_DELETE === '1'
const collectionReorder = process.env.KINORA_272_COLLECTION_REORDER === '1'
const collectionRemove = process.env.KINORA_272_COLLECTION_REMOVE === '1'
assert([collectionMode,collectionReorder,collectionRemove].filter(Boolean).length<=1)
const route = collectionMode || collectionReorder || collectionRemove ? '/library?tab=collections' : '/library?tab=history'
const indexHash = sha(readFileSync(path.join(process.env.KINORA_APP_DIST ?? 'dist','index.html')))
const preview = await fetch(origin + route, { redirect: 'error' })
assert.equal(preview.status,200)
assert.equal(sha(Buffer.from(await preview.arrayBuffer())),indexHash)

const width = Number(process.env.KINORA_272_WIDTH)
assert.ok([1440,390].includes(width))
const touch = width === 390
const height = touch ? 844 : 900
const require = createRequire(process.env.PW_REQUIRE)
const { chromium } = require('playwright-core')
const engineModule = process.env.KINORA_CHROMIUM ? null : require('@sparticuz/chromium')
const engine = engineModule?.default ?? engineModule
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
const collection = { id:'owned-272',name:'Watch later together',items:(collectionReorder||collectionRemove)?[b.ref,unavailableRef,a.ref]:[b.ref],createdAt:1 }
const receipts = {}, screenshots = {}
const browser = await chromium.launch({ headless:true, args:engine?.args.filter(arg=>arg!=='--single-process'), executablePath:process.env.KINORA_CHROMIUM ?? await engine.executablePath() })
try {
  const context = await browser.newContext({ viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block' })
  try {
    await context.route('**/*', route => {
      const url = route.request().url()
      return url.startsWith('data:') || url.startsWith('blob:' + origin + '/') || new URL(url).origin === origin ? route.continue() : route.abort()
    })
    await context.addInitScript(({version,ownerKey,guestKey,ownerHistory,guestHistory,continuePoint,watchlist,collection,collectionRemove}) => {
      if (location.hostname !== '127.0.0.1') return
      const setItem = Storage.prototype.setItem
      window.kinora272Storage = { deny:false, refusals:0 }
      Storage.prototype.setItem = function(key,value) {
        if (this === localStorage && key === ownerKey && window.kinora272Storage.deny) {
          window.kinora272Storage.refusals++
          throw new DOMException('Owned Library fixture blocked a local write','QuotaExceededError')
        }
        return setItem.call(this,key,value)
      }
      if (localStorage.getItem('kinora.version.v1')) return
      const put = (key,value) => localStorage.setItem(key, JSON.stringify(value))
      localStorage.setItem('kinora.version.v1',version)
      const prefs = { demoMode:false, viewMode:'desktop', layoutMode:'standard', keepHistory:true, contextualGuidance:false, soundFeedback:false, refreshSchedule:'manual' }
      const setup = {version:2,status:'completed',path:'easy',step:'done',interests:['library'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}
      const seen = { versions:[version], features:[], pendingVersions:[], deferredVersions:[] }
      put('kinora.profiles.v1', [{ id:'default',name:'History owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1 },{ id:'guest',name:'History guest',avatarColor:'#10b981',avatarIcon:'heart',isKids:false,createdAt:2 }])
      for (const [id,suffix] of [['default',''],['guest','.guest']]) {
        put('kinora.prefs.v2'+suffix,prefs)
        put('kinora.onboarding.v2'+suffix,setup)
        put('kinora.whats_new_seen.v2.'+id,seen)
      }
      put(ownerKey,{history:ownerHistory,progress:continuePoint,watchlist,collections:[collection]})
      put(guestKey,{favourites:[],watchlist:[],progress:{},watched:[],history:guestHistory,collections:collectionRemove?[{...collection,name:'Guest exact-ID collection',items:['movie:sintel']}]:[],reminders:[],recentSearches:[]})
    }, {version,ownerKey,guestKey,ownerHistory,guestHistory,continuePoint,watchlist,collection,collectionRemove})
    const page = await context.newPage(), errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.setDefaultTimeout(6500)
    const activate = locator => touch ? locator.tap() : locator.press('Enter')
    const named = (name,scope=page) => scope.getByRole('button',{name,exact:true})
    const title = name => page.locator('.history-row strong').filter({hasText:name})
    const remove = item => named('Remove '+item.title+' from history')
    const toast = message => page.locator('.toasts .toast').filter({hasText:message})
    const read = key => page.evaluate(key=>JSON.parse(localStorage.getItem(key)??'{}'),key)
    const checkOwner = async (history, progress=continuePoint) => {
      const stored = await read(ownerKey)
      assert.deepEqual(stored.history,history)
      assert.deepEqual(stored.progress,progress)
      assert.deepEqual(stored.watchlist,watchlist)
      assert.deepEqual(stored.collections,[collection])
    }
    const refuse = value => page.evaluate(value=>{window.kinora272Storage.deny=value},value)
    const shot = async label => {
      if (out) screenshots[label]=sha(await page.screenshot({path:path.join(out,`history-272-${width}-${label}.png`),animations:'disabled'}))
    }
    const clearOpen = async () => {
      await activate(named('Clear history'))
      const dialog = page.getByRole('dialog',{name:'Clear viewing history?'})
      await dialog.waitFor()
      return dialog
    }
    const switchTo = async (from,to) => {
      await activate(named('Profile: '+from))
      await activate(page.getByRole('menuitem',{name:to,exact:true}))
      await named('Profile: '+to).waitFor()
    }
    await page.goto(origin+route,{waitUntil:'domcontentloaded'})
    if (collectionRemove) {
      const card = page.locator('[data-collection-card="owned-272"]')
      await activate(card)
      await page.waitForURL(url => url.searchParams.get('c') === collection.id)
      const removeItem = named('Remove '+b.title,page.locator('.item-grid'))
      const removedMessage = 'Removed '+b.title+' from '+collection.name
      const restoredMessage = 'Restored '+b.title+' to '+collection.name
      await removeItem.waitFor()
      await checkOwner(ownerHistory)
      const initial = await read(ownerKey)
      const guestInitial = await page.evaluate(key=>localStorage.getItem(key),guestKey)
      await refuse(true)
      await activate(removeItem)
      if(process.env.KINORA_272_REMOVE_BASELINE==='1'){
        await toast(removedMessage).waitFor()
        await removeItem.waitFor({state:'hidden'})
        assert.deepEqual(await read(ownerKey),initial)
        assert.ok(await page.evaluate(()=>window.kinora272Storage.refusals)>0)
        await page.reload({waitUntil:'domcontentloaded'})
        await removeItem.waitFor()
        assert.deepEqual(await read(ownerKey),initial)
        receipts.collectionRemoval='baseline: false Removed and Undo with title returning after reload'
      } else {
        await toast('Could not remove this title from the collection').waitFor()
        assert.equal(await toast(removedMessage).count(),0)
        assert.equal(await removeItem.isVisible(),true)
        assert.deepEqual(await read(ownerKey),initial)
        assert.ok(await page.evaluate(()=>window.kinora272Storage.refusals)>0)
        await refuse(false)
        await activate(removeItem)
        await toast(removedMessage).waitFor()
        await removeItem.waitFor({state:'hidden'})
        const removed = {...initial,collections:[{...collection,items:[unavailableRef,a.ref]}]}
        assert.deepEqual(await read(ownerKey),removed)
        await refuse(true)
        await activate(named('Undo',toast(removedMessage).last()))
        const failed=toast('Could not restore this title to the collection').last()
        const retry=named('Retry Undo',failed)
        await retry.waitFor()
        assert.equal(await removeItem.count(),0)
        assert.equal(await toast(restoredMessage).count(),0)
        assert.deepEqual(await read(ownerKey),removed)
        await shot('collection-remove-undo-refused')
        await refuse(false)
        await activate(retry)
        await toast(restoredMessage).waitFor()
        await removeItem.waitFor()
        assert.deepEqual(await read(ownerKey),initial)
        await activate(removeItem)
        await removeItem.waitFor({state:'hidden'})
        await toast(removedMessage).last().waitFor()
        await switchTo('History owner','History guest')
        const stale=named('Undo',toast(removedMessage).last())
        if(await stale.isVisible()){
          await activate(stale)
          await toast('This collection removal can no longer be undone.').waitFor()
          receipts.collectionGuestUndo='refused'
        } else {
          receipts.collectionGuestUndo='no stale action exposed'
        }
        assert.equal(await page.evaluate(key=>localStorage.getItem(key),guestKey),guestInitial)
        assert.deepEqual(await read(ownerKey),removed)
        await switchTo('History guest','History owner')
        if(!new URL(page.url()).searchParams.has('c')){
          await activate(card)
          await page.waitForURL(url => url.searchParams.get('c') === collection.id)
        }
        await page.reload({waitUntil:'domcontentloaded'})
        await named('Remove '+a.title,page.locator('.item-grid')).waitFor()
        assert.equal(await removeItem.count(),0)
        assert.deepEqual(await read(ownerKey),removed)
        assert.deepEqual(errors,[])
        await shot('collection-remove-owner-reloaded')
        receipts.collectionRemoval='refusal leaves item intact; genuine removal and retryable exact Undo; stale profile Undo cannot alter same-ID Guest or retired Owner; cold reload remains correct'
      }
    } else if (collectionReorder) {
      const card = page.locator('[data-collection-card="owned-272"]')
      await activate(card)
      await page.waitForURL(url => url.searchParams.get('c') === collection.id)
      const move = named('Move '+b.title+' down')
      await move.waitFor()
      await page.locator('.collection-head').getByText(/^2 titles available · 1 unavailable/).waitFor()
      const actualOrder = () => page.locator('.item-grid button[data-move-direction="up"]').evaluateAll(buttons =>
        buttons.map(button => button.getAttribute('aria-label')))
      const beforeOrder = ['Move '+b.title+' up','Move '+a.title+' up']
      assert.deepEqual(await actualOrder(),beforeOrder)
      await checkOwner(ownerHistory)
      const initial = await read(ownerKey)
      const guestInitial = await page.evaluate(key=>localStorage.getItem(key),guestKey)
      await refuse(true)
      await activate(move)
      if(process.env.KINORA_272_REORDER_BASELINE==='1'){
        await toast('Updated collection order').waitFor()
        assert.deepEqual(await actualOrder(),[beforeOrder[1],beforeOrder[0]])
        assert.deepEqual(await read(ownerKey),initial)
        assert.ok(await page.evaluate(()=>window.kinora272Storage.refusals)>0)
        await page.reload({waitUntil:'domcontentloaded'})
        await move.waitFor()
        assert.deepEqual(await actualOrder(),beforeOrder)
        assert.deepEqual(await read(ownerKey),initial)
        assert.equal(await page.evaluate(key=>localStorage.getItem(key),guestKey),guestInitial)
        receipts.collectionReorder='baseline: falsely updated visible order and confirmation; durable order returns after reload'
      }else{
      await toast('Could not save the collection order').waitFor()
      assert.equal(await toast('Updated collection order').count(),0)
      assert.deepEqual(await actualOrder(),beforeOrder)
      if (!touch) assert.equal(await move.evaluate(node=>document.activeElement===node),true)
      assert.deepEqual(await read(ownerKey),initial)
      assert.ok(await page.evaluate(()=>window.kinora272Storage.refusals)>0)
      await shot('collection-reorder-refused')
      await refuse(false)
      await activate(move)
      await toast('Updated collection order').waitFor()
      const newOrder = [beforeOrder[1],beforeOrder[0]]
      assert.deepEqual(await actualOrder(),newOrder)
      const movedUp = named('Move '+b.title+' up')
      if (!touch) assert.equal(await movedUp.evaluate(node=>document.activeElement===node),true)
      const expected = {...initial,collections:[{...collection,items:[a.ref,unavailableRef,b.ref]}]}
      assert.deepEqual(await read(ownerKey),expected)
      await page.reload({waitUntil:'domcontentloaded'})
      await movedUp.waitFor()
      assert.deepEqual(await actualOrder(),newOrder)
      assert.deepEqual(await read(ownerKey),expected)
      assert.equal(await page.evaluate(key=>localStorage.getItem(key),guestKey),guestInitial)
      assert.deepEqual(errors,[])
      await shot('collection-reorder-reloaded')
      receipts.collectionReorder='real move refused safely, committed only on retry; keys of both visible slots swapped, unavailable entry retained, exact owner/Guest checked against reload'
      }
    } else if (collectionMode) {
      const card = page.locator('[data-collection-card="owned-272"]')
      const open = async () => {
        await activate(card)
        await page.waitForURL(url => url.searchParams.get('c') === 'owned-272')
        await named('Delete',page.locator('.collection-head')).waitFor()
      }
      const askDelete = async () => {
        await activate(named('Delete',page.locator('.collection-head')))
        const modal = page.getByRole('dialog',{name:'Delete this collection?',exact:true})
        await modal.waitFor()
        return modal
      }
      const guestInitial = await page.evaluate(key=>localStorage.getItem(key),guestKey)
      await open()
      await checkOwner(ownerHistory)
      const ownerInitial = await read(ownerKey)
      let modal = await askDelete()
      await refuse(true)
      await activate(named('Delete collection',modal))
      if(process.env.KINORA_272_COLLECTION_BASELINE==='1'){
        await modal.waitFor({state:'hidden'})
        await toast('Deleted “'+collection.name+'”').waitFor()
        await page.waitForURL(url=>!url.searchParams.has('c'))
        await checkOwner(ownerHistory)
        assert.ok(await page.evaluate(()=>window.kinora272Storage.refusals)>0)
        await page.reload({waitUntil:'domcontentloaded'})
        await card.waitFor()
        assert.deepEqual(await read(ownerKey),ownerInitial)
        assert.equal(await page.evaluate(key=>localStorage.getItem(key),guestKey),guestInitial)
        receipts.collectionDeletion='baseline: false Deleted notice and durable collection returns after reload'
      }else{
      await modal.getByRole('alert').getByText(/Your collection and other lists are unchanged/).waitFor()
      assert.equal(await toast('Deleted “'+collection.name+'”').count(),0)
      assert.equal(new URL(page.url()).searchParams.get('c'),collection.id)
      await checkOwner(ownerHistory)
      assert.ok(await page.evaluate(()=>window.kinora272Storage.refusals)>0)
      await shot('collection-storage-refused')
      await activate(named('Keep it',modal))
      await modal.waitFor({state:'hidden'})
      await page.reload({waitUntil:'domcontentloaded'})
      await named('Delete',page.locator('.collection-head')).waitFor()
      await checkOwner(ownerHistory)
      modal = await askDelete()
      await activate(named('Delete collection',modal))
      await page.waitForURL(url => !url.searchParams.has('c'))
      await toast('Deleted “'+collection.name+'”').waitFor()
      assert.deepEqual(await read(ownerKey),{...ownerInitial,collections:[]})
      assert.equal(await page.evaluate(key=>localStorage.getItem(key),guestKey),guestInitial)
      await page.reload({waitUntil:'domcontentloaded'})
      await page.getByRole('tab',{name:'Collections',selected:true,exact:true}).waitFor()
      assert.equal(await card.count(),0)
      assert.deepEqual(await read(ownerKey),{...ownerInitial,collections:[]})
      assert.deepEqual(errors,[])
      await shot('collection-delete-saved')
      receipts.collectionDeletion = 'real modal refusal, cancel/reload, durable retry; other saved activity and Guest unchanged'
      }
    } else {
    await remove(a).waitFor()
    assert.deepEqual(await page.locator('.history-row strong').allTextContents(),[a.title,b.title])
    await checkOwner(ownerHistory)
    const guestInitial = await page.evaluate(key=>localStorage.getItem(key),guestKey)

    await refuse(true)
    await activate(remove(a))
    await toast('Could not remove this viewing history item').waitFor()
    assert.equal(await toast('Removed '+a.title+' from history').count(),0)
    await remove(a).waitFor()
    await checkOwner(ownerHistory)
    let confirmation = await clearOpen()
    await activate(named('Clear history',confirmation))
    assert.match(await confirmation.getByRole('alert').innerText(),/history and resume points are unchanged/)
    await checkOwner(ownerHistory)
    receipts.refusedWrites = await page.evaluate(()=>window.kinora272Storage.refusals)
    assert.ok(receipts.refusedWrites>=2)
    await shot('storage-refused')

    await activate(named('Cancel',confirmation))
    await refuse(false)
    await activate(remove(a))
    await title(a.title).waitFor({state:'hidden'})
    await checkOwner([pick(b)])
    await activate(named('Undo',toast('Removed '+a.title+' from history')))
    await toast('Restored '+a.title+' to history').waitFor()
    assert.deepEqual(await page.locator('.history-row strong').allTextContents(),[a.title,b.title])
    await checkOwner(ownerHistory)

    await activate(remove(a))
    await switchTo('History owner','History guest')
    await remove(g).waitFor()
    assert.deepEqual(await page.locator('.history-row strong').allTextContents(),[g.title])
    const oldUndo = named('Undo',toast('Removed '+a.title+' from history'))
    if (await oldUndo.isVisible()) {
      await activate(oldUndo)
      await toast('This history removal can no longer be undone.').waitFor()
      receipts.staleProfileUndo = 'refused'
    } else {
      // A profile-local notification may be dismissed on switch; no stale action can run here.
      receipts.staleProfileUndo = 'not exposed after switch'
    }
    assert.equal(await page.evaluate(key=>localStorage.getItem(key),guestKey), guestInitial)
    await checkOwner([pick(b)])
    await switchTo('History guest','History owner')
    await remove(b).waitFor()
    const remainingUndo = named('Undo',toast('Removed '+a.title+' from history'))
    await activate(remove(b))
    await checkOwner([])
    confirmation = await clearOpen()
    await activate(named('Clear history',confirmation))
    await toast('Viewing history cleared').waitFor()
    await checkOwner([], {})
    await page.getByText('Nothing watched yet',{exact:true}).waitFor()
    const staleAfterClear = named('Undo',toast('Removed '+b.title+' from history'))
    await activate(staleAfterClear)
    await toast('This history removal can no longer be undone.').last().waitFor()
    await checkOwner([], {})
    if (await remainingUndo.isVisible()) await activate(remainingUndo)
    await checkOwner([], {})
    await shot('durably-cleared')
    await page.reload({waitUntil:'domcontentloaded'})
    await page.getByText('Nothing watched yet',{exact:true}).waitFor()
    await checkOwner([], {})
    assert.equal(await page.evaluate(key=>localStorage.getItem(key),guestKey),guestInitial)
    assert.deepEqual(errors,[])
    receipts.savedRemovals = 'reloaded with same watchlist and collection; Guest byte-identical'
    }
  } finally { await context.close() }
} finally { await browser.close() }
const result = {head,delta,indexHash,width,height,touch,receipts,screenshots}
if (out) writeFileSync(path.join(out,`history-272-${width}.json`),JSON.stringify(result,null,2)+'\n')
console.log(JSON.stringify(result))
