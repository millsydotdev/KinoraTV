#!/usr/bin/env node
// #204 scoped paired acceptance: compact Notification Center versus transient Undo.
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
assert.equal(delta, process.env.KINORA_204_PRODUCT_DELTA ?? sha(''))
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
const collection = { id:'owned-272',name:'Watch later together',items:[b.ref,unavailableRef,a.ref],createdAt:1 }
const screenshots = {}
const browser = await chromium.launch({ headless:true, args:engine?.args.filter(arg=>arg!=='--single-process'), executablePath:process.env.KINORA_CHROMIUM ?? await engine.executablePath() })
try {
  const context = await browser.newContext({ viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block' })
  try {
    await context.route('**/*', route => {
      const url = route.request().url()
      return url.startsWith('data:') || url.startsWith('blob:' + origin + '/') || new URL(url).origin === origin ? route.continue() : route.abort()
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
      for (const [id,suffix] of [['default',''],['guest','.guest']]) {
        put('kinora.prefs.v2'+suffix,prefs)
        put('kinora.onboarding.v2'+suffix,setup)
        put('kinora.whats_new_seen.v2.'+id,seen)
      }
      put(ownerKey,{history:ownerHistory,progress:continuePoint,watchlist,collections:[collection]})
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
    await activate(card)
    await page.waitForURL(url => url.searchParams.get('c') === collection.id)
    const removeButton = named('Remove '+b.title,page.locator('.item-grid'))
    const message = 'Removed '+b.title+' from '+collection.name
    const transient = page.locator('.ds-toast-stack .kinora-glass-notice').filter({hasText:message})
    const floatUndo = named('Undo',transient)
    const bell=page.getByRole('button',{name:/^Notifications and reminders,/})
    const drawer=page.getByRole('dialog',{name:'Notification Center',exact:true})
    const close=named('Close notification center',drawer)
    const historyUndo=named('Undo',drawer.locator('.ds-notif-item').filter({hasText:message}).first())
    const red=process.env.KINORA_204_EXPECT_DUPLICATE==='1'
    await removeButton.waitFor()
    const owner = await read(ownerKey), guest = await read(guestKey)
    const recordRemoval=async()=>{
      await activate(removeButton)
      await floatUndo.waitFor({state:'visible'})
      await removeButton.waitFor({state:'hidden'})
      assert.deepEqual((await read(ownerKey)).collections,[{...collection,items:[unavailableRef,a.ref]}])
      await activate(bell)
      await drawer.waitFor()
      await historyUndo.waitFor()
      assert.ok(await close.evaluate(el=>el===document.activeElement))
      const visible=[]
      for(const button of await page.getByRole('button',{name:'Undo',exact:true}).all()){
        if(await button.isVisible())visible.push(await button.evaluate(node=>Boolean(node.closest('.ds-toast-stack'))))
      }
      const duplicate=red||!touch
      assert.equal(await floatUndo.isVisible(),duplicate,'modal transient Undo visibility')
      assert.equal(visible.length,duplicate?2:1,'only the in-drawer Undo should be available on compact view')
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
    }
    assert.deepEqual(errors,[])
    console.log(JSON.stringify({head,width,red,receipt:red?'duplicate reproduced':'modal owner, natural expiry, exact one-use Undo, focus and profile verified',screenshots}))
  } finally { await context.close() }
} finally { await browser.close() }
