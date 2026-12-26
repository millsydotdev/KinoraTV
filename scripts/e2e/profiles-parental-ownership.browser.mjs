#!/usr/bin/env node
// D09 Profiles: actual Settings, disposable household only; no native, provider or playback calls.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const dist = path.resolve(root, process.env.KINORA_APP_DIST ?? 'dist')
const tools = path.resolve(root, process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const require = createRequire(path.join(tools, '..', 'package.json'))
const { chromium } = require('playwright-core')
const bundled = process.env.KINORA_CHROMIUM ? null : require('@sparticuz/chromium')
const binary = bundled?.default ?? bundled
const { preview } = await import(pathToFileURL(path.join(root, 'node_modules/vite/dist/node/index.js')))
const output = path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR ?? path.join(root, '.local/profiles-273'))
const git = (args) => execFileSync('git', ['-C', root, ...args])
const sha = body => createHash('sha256').update(body).digest('hex')
const revision = git(['rev-parse','HEAD']).toString().trim()
assert.ok(process.env.KINORA_E2E_EXPECTED_SHA, 'Record the pinned compiled checkout')
assert.equal(revision, process.env.KINORA_E2E_EXPECTED_SHA)
const index = await readFile(path.join(dist,'index.html'))
const report = { revision, distIndexSha256: sha(index), sourceDiffSha256: sha(git(['diff','--binary','HEAD','--','src','src-tauri/src','index.html','package*.json','vite.config.*'])), runs: [], failures: [] }
const onlyWidth = Number(process.env.KINORA_D09_WIDTH ?? 0)
const sizes = [[1440,900],[390,844],[1920,1080]].filter(([width])=>!onlyWidth || width===onlyWidth)
assert.ok(sizes.length)
await mkdir(output,{recursive:true})
const server = await preview({ root, configFile:false, build:{outDir:dist}, preview:{host:'127.0.0.1',port:0,strictPort:true,open:false} })
const origin='http://127.0.0.1:'+server.httpServer.address().port
const fixture = { adult:'Morgan Household', child:'Rowan Kids', protected:'Avery Private', guest:'Casey Guest' }
const pin = '8306' // disposable, generated for this offline test, never recorded in screenshots outside masked fields.
let browser
try {
  const served = await fetch(origin+'/settings/profiles')
  assert.ok(served.ok)
  assert.equal(sha(Buffer.from(await served.arrayBuffer())), sha(index))
  browser = await chromium.launch({ executablePath:process.env.KINORA_CHROMIUM ?? await binary.executablePath(),args:binary?.args,headless:true })
  for (const [width,height] of sizes) {
    const touch = width === 390, tv = width === 1920
    const context = await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
    const page = await context.newPage()
    page.setDefaultTimeout(9500)
    const errors = [], outbound = [], evidence = []
    page.on('pageerror',e=>errors.push(e.message))
    await context.route('**/*',async route=>{
      const u = new URL(route.request().url())
      if(u.origin===origin || u.protocol==='data:' || u.href.startsWith('blob:'+origin+'/')) return route.continue()
      outbound.push(u.hostname)
      return route.abort()
    })
    await context.addInitScript(({fixture,pin,tv})=>{
      if(localStorage.getItem('kinora.version.v1'))return
      const put=(k,v)=>localStorage.setItem(k,JSON.stringify(v))
      localStorage.setItem('kinora.version.v1','0.6.2')
      const completed={version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}
      const seen={versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}
      put('kinora.profiles.v1',[
        {id:'default',name:fixture.adult,isKids:false,avatarIcon:'user',avatarColor:'#3b82f6',createdAt:1},
        {id:'fixture-d09-kids',name:fixture.child,isKids:true,avatarIcon:'star',avatarColor:'#10b981',createdAt:2},
        {id:'fixture-d09-protected',name:fixture.protected,isKids:false,avatarIcon:'heart',avatarColor:'#f59e0b',createdAt:3,pin},
      ])
      localStorage.setItem('kinora.active_profile.v1','default')
      for(const id of ['default','fixture-d09-kids','fixture-d09-protected']){
        const suffix=id==='default'?'':'.'+id
        put('kinora.onboarding.v2'+suffix,completed)
        put('kinora.whats_new_seen.v2.'+id,seen)
        put('kinora.prefs.v2'+suffix,{demoMode:false,soundFeedback:false,refreshSchedule:'manual',contextualGuidance:false,layoutMode:tv?'tv':'standard',viewMode:tv?'tv':'desktop'})
      }
      const actualSet=Storage.prototype.setItem
      let refuseProfileWrite=false
      window.fixtureD09RefuseProfileWrite=next=>{refuseProfileWrite=next}
      Storage.prototype.setItem=function(key,value){
        if(this===localStorage && key==='kinora.profiles.v1' && refuseProfileWrite) throw new DOMException('Authored refusal','QuotaExceededError')
        return actualSet.call(this,key,value)
      }
    },{fixture,pin,tv})
    const hit = locator=>touch?locator.tap():locator.press('Enter')
    const capture=async label=>{
      const filename=width+'-'+label+'.png'
      const bytes=await page.screenshot({path:path.join(output,filename),animations:'disabled'})
      evidence.push({filename,sha256:sha(bytes)})
    }
    const active=()=>page.evaluate(()=>localStorage.getItem('kinora.active_profile.v1'))
    const waitActive=id=>page.waitForFunction(id=>localStorage.getItem('kinora.active_profile.v1')===id,id)
    const row=name=>page.getByRole('group',{name,exact:true})
    const sw=name=>row(name).getByRole('button',{name:'Switch',exact:true})
    try {
      await page.goto(origin+'/settings/appearance')
      const search=page.getByRole('combobox',{name:'Find a setting',exact:true}).filter({visible:true})
      await search.waitFor({state:'visible'})
      await waitActive('default')
      const ownerDigest=()=>page.evaluate(async()=>{
        const keys=['kinora.profiles.v1','kinora.active_profile.v1','kinora.prefs.v2','kinora.parental_pin.v1','kinora.parental_pin_secure.v1']
        const bytes=new TextEncoder().encode(JSON.stringify(keys.map(key=>localStorage.getItem(key))))
        const digest=await crypto.subtle.digest('SHA-256',bytes)
        return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('')
      })
      const ownerBefore=await ownerDigest()
      await search.fill('parental lockout')
      const pinResult=page.getByRole('option',{name:'Parental Lock PIN',exact:true})
      await pinResult.waitFor()
      assert.equal(await page.getByRole('listbox',{name:'Matching settings',exact:true}).getByRole('option').count(),1)
      if(touch)await pinResult.tap()
      else await search.press('Enter')
      await page.waitForURL(url=>url.pathname==='/settings/profiles'&&url.searchParams.get('highlight')==='set-parental-lock-pin')
      const pinTarget=page.locator('#set-parental-lock-pin')
      await page.waitForFunction(()=>document.activeElement===document.getElementById('set-parental-lock-pin'))
      assert.equal(await pinTarget.evaluate(el=>el===document.activeElement),true)
      assert.ok((await pinTarget.textContent()).includes('Individual profile PINs and Kids content restrictions still apply.'))
      await row(fixture.adult).getByText('Active',{exact:true}).waitFor()
      assert.equal(await page.locator('dialog[open]').count(),0)
      assert.equal(await ownerDigest()===ownerBefore,true,'Search must not change profile or PIN ownership bytes')
      await search.fill('Add household profile')
      const found=page.getByRole('option',{name:'Add household profile',exact:true})
      await found.waitFor()
      if(touch) await found.tap()
      else {
        const option=await found.getAttribute('id')
        const limit=await page.getByRole('listbox',{name:'Matching settings',exact:true}).getByRole('option').count()
        for(let i=0;i<=limit && await search.getAttribute('aria-activedescendant')!==option;i++) await search.press('ArrowDown')
        assert.equal(await search.getAttribute('aria-activedescendant'),option)
        await search.press('Enter')
      }
      await page.waitForURL(url=>url.pathname==='/settings/profiles' && url.searchParams.get('highlight')==='set-add-household-profile')
      await page.waitForFunction(()=>document.activeElement===document.getElementById('set-add-household-profile'))
      assert.equal(await page.locator('#set-add-household-profile').evaluate(el=>el===document.activeElement),true)
      assert.equal(await page.locator('dialog[open]').count(),0)
      assert.equal(await ownerDigest()===ownerBefore,true,'Search must not change profile or PIN ownership bytes')
      const createTrigger=row('Add household profile').getByRole('button',{name:'New profile',exact:true})
      await createTrigger.waitFor()
      const assertFocus = async control => assert.equal(await control.evaluate(el=>el===document.activeElement),true)
      await createTrigger.focus()
      await hit(createTrigger)
      const add=page.getByRole('dialog',{name:'Add household profile',exact:true})
      const name=add.getByRole('textbox',{name:'Profile name',exact:true})
      await name.waitFor()
      await assertFocus(name)
      await name.fill(fixture.guest)
      if(tv){
        assert.equal(await page.locator('html').getAttribute('data-mode'),'tv')
        const first=add.getByRole('button',{name:'Avatar icon: user',exact:true})
        const next=add.getByRole('button',{name:'Avatar icon: heart',exact:true})
        await first.focus()
        await page.keyboard.press('ArrowRight')
        await assertFocus(next)
        assert.equal(await next.getAttribute('data-tv-focused'),'true')
        await capture('actual-mapped-tv-avatar-focus')
      }
      const star=add.getByRole('button',{name:'Avatar icon: star',exact:true})
      const cyan=add.getByRole('button',{name:'Avatar colour: Cyan',exact:true})
      for(const control of [star,cyan]){
        await hit(control)
        assert.equal(await control.getAttribute('aria-pressed'),'true')
        const box=await control.boundingBox()
        assert.ok(box && box.width>=44 && box.height>=44)
      }
      await page.evaluate(()=>window.fixtureD09RefuseProfileWrite(true))
      await hit(add.getByRole('button',{name:'Create profile',exact:true}))
      await add.getByRole('alert').filter({hasText:'Could not save this profile'}).waitFor()
      assert.equal(await name.inputValue(),fixture.guest)
      assert.equal(await row(fixture.guest).count(),0)
      await capture('household-draft-retained-on-refusal')
      await page.evaluate(()=>window.fixtureD09RefuseProfileWrite(false))
      await hit(add.getByRole('button',{name:'Create profile',exact:true}))
      await add.waitFor({state:'hidden'})
      await row(fixture.guest).waitFor()
      await assertFocus(createTrigger)
      await page.reload()
      await row(fixture.guest).waitFor()
      assert.equal(await active(),'default')

      const pinTrigger=row('Parental Lock PIN').getByRole('button',{name:'Set 4-digit PIN',exact:true})
      await hit(pinTrigger)
      const setupPin=page.getByRole('dialog',{name:'Set Parental PIN',exact:true})
      await setupPin.getByLabel('4-digit PIN',{exact:true}).fill(pin)
      await setupPin.getByLabel('Confirm PIN',{exact:true}).fill(pin)
      await hit(setupPin.getByRole('button',{name:'Activate PIN',exact:true}))
      await setupPin.waitFor({state:'hidden'})
      await row('Parental Lock PIN').getByRole('button',{name:'Change PIN',exact:true}).waitFor()
      assert.equal(await page.evaluate(()=>localStorage.getItem('kinora.parental_pin_secure.v1')!==null),true,'Actual PIN activation persisted its secure slot')
      const activePinOwner=await ownerDigest()
      await search.fill('parental lockout')
      await page.getByRole('option',{name:'Parental Lock PIN',exact:true}).waitFor()
      if(touch)await page.getByRole('option',{name:'Parental Lock PIN',exact:true}).tap()
      else await search.press('Enter')
      await page.waitForFunction(()=>document.activeElement===document.getElementById('set-parental-lock-pin'))
      assert.ok((await pinTarget.textContent()).includes('Household PIN protection is configured for switching from a Kids profile to an adult profile.'))
      await row(fixture.adult).getByText('Active',{exact:true}).waitFor()
      assert.equal(await page.locator('dialog[open]').count(),0)
      assert.equal(await ownerDigest()===activePinOwner,true,'Search must preserve active household PIN and profile ownership bytes')
      await hit(sw(fixture.protected))
      let unlock=page.getByRole('dialog',{name:'Unlock to switch to '+fixture.protected,exact:true})
      await unlock.waitFor()
      assert.equal(await active(),'default')
      assert.equal(await page.getByText('Switched to profile “'+fixture.protected+'”',{exact:true}).count(),0)
      await hit(unlock.getByRole('button',{name:'Cancel',exact:true}))
      await unlock.waitFor({state:'hidden'})

      await hit(sw(fixture.child))
      await waitActive('fixture-d09-kids')
      await row(fixture.child).getByText('Active',{exact:true}).waitFor()
      await page.reload()
      await sw(fixture.adult).waitFor()
      assert.equal(await active(),'fixture-d09-kids')
      await sw(fixture.adult).focus()
      await hit(sw(fixture.adult))
      unlock=page.getByRole('dialog',{name:'Unlock to switch to '+fixture.adult,exact:true})
      const code=unlock.getByLabel('Enter 4-digit Parental PIN',{exact:true})
      await code.waitFor()
      await assertFocus(code)
      await code.fill('0000')
      await hit(unlock.getByRole('button',{name:'Unlock & Switch',exact:true}))
      await unlock.getByRole('alert').filter({hasText:'Incorrect PIN'}).waitFor()
      assert.equal(await active(),'fixture-d09-kids')
      await capture('parental-switch-retains-active-profile-on-refusal')
      await hit(unlock.getByRole('button',{name:'Cancel',exact:true}))
      await unlock.waitFor({state:'hidden'})
      await assertFocus(sw(fixture.adult))
      await hit(sw(fixture.adult))
      await code.fill(pin)
      await hit(unlock.getByRole('button',{name:'Unlock & Switch',exact:true}))
      await unlock.waitFor({state:'hidden'})
      await waitActive('default')
      await row(fixture.adult).getByText('Active',{exact:true}).waitFor()
      assert.deepEqual(errors,[])
      assert.deepEqual(outbound,[])
      await capture('actual-parental-retry-restores-adult-profile')
      report.runs.push({width,height,touch,mappedTvDpad:tv,retainedDraft:true,persistedProfile:true,retainedOnWrongPin:true,confirmedSwitch:true,evidence})
    } catch (error) {
      report.failures.push({width,height,error:String(error),stack:error.stack,errors,outbound})
      await capture('failure').catch(()=>{})
    } finally { await context.close() }
  }
} finally {
  try { await browser?.close() } finally { await server.close() }
  await writeFile(path.join(output,'receipt.json'),JSON.stringify(report,null,2)+'\n')
}
assert.deepEqual(report.failures,[])
assert.equal(report.runs.length,sizes.length)
console.log('D09 Profiles acceptance:',report.runs.length,'actual browser runs,',output)
