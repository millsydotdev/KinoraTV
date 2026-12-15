import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
assert.equal(sha, process.env.KINORA_E2E_EXPECTED_SHA)
const origin = new URL(process.env.KINORA_E2E_ORIGIN)
assert.equal(origin.hostname,'127.0.0.1')
const index = await fetch(origin)
assert.ok(index.ok)
assert.deepEqual(Buffer.from(await index.arrayBuffer()), await readFile('dist/index.html'))
const tools = path.resolve(process.env.KINORA_BROWSER_TOOLS)
const { chromium } = await import(pathToFileURL(path.join(tools, 'playwright-core/index.mjs')))
const bin = process.env.KINORA_CHROMIUM ? null : (await import(pathToFileURL(path.join(tools, '@sparticuz/chromium/build/esm/index.js')))).default
const browser = await chromium.launch({ headless: true, args: bin?.args.filter(arg => arg !== '--single-process'), executablePath: process.env.KINORA_CHROMIUM ?? await bin.executablePath() })
try {
  const requestedWidth = Number(process.env.KINORA_164_WIDTH ?? 0)
  const sizes = [[1440,900,false,false],[1024,768,false,false],[390,844,true,false],[568,320,true,false],[1920,1080,false,true]]
    .filter(([width]) => !requestedWidth || width === requestedWidth)
  assert.ok(sizes.length, 'Use one of the maintained header widths.')
  for (const [width,height,touch,tv] of sizes) {
    const context = await browser.newContext({ viewport:{width,height},hasTouch:touch,serviceWorkers:'block',reducedMotion:'reduce' })
    try {
      await context.route('**/*', route => new URL(route.request().url()).origin === origin.origin ? route.continue() : route.abort())
      await context.addInitScript(tv => {
        if (localStorage.getItem('kinora.version.v1')) return
        localStorage.setItem('kinora.version.v1','0.6.2')
        localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
        localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
        localStorage.setItem('kinora.feature_flags.v1',JSON.stringify({dlnaCasting:true}))
        localStorage.setItem('kinora.prefs.v2',JSON.stringify({viewMode:tv?'tv':'desktop',layoutMode:tv?'tv':'standard',refreshSchedule:'manual'}))
      },tv)
      const page=await context.newPage()
      const errors=[]
      page.on('pageerror', error=>errors.push(error.message))
      page.setDefaultTimeout(8000)
      const appRoute=new URL('/library?tab=collections',origin).href
      const activate=button=>touch?button.tap():button.press('Enter')
      const header=page.locator('header.page-header')
      await page.goto(appRoute)
      const suggestions=page.locator('#header-search-dropdown')
      const search=header.locator('#header-search-input')
      await search.fill('a')
      await suggestions.waitFor()
      const red=process.env.KINORA_164_HEADER_BASELINE==='1'
      if(red){
        await search.press('ArrowDown')
        assert.equal(await search.getAttribute('aria-activedescendant'),null)
        console.log(JSON.stringify({sha,width,red,missingActiveDescendant:true}))
        continue
      }
      assert.equal(await search.getAttribute('role'),'combobox')
      assert.equal(await search.getAttribute('aria-controls'),'header-search-options')
      await page.waitForFunction(()=>{
        const popup=document.querySelector('#header-search-dropdown')
        if (!popup) return false
        const r=popup.getBoundingClientRect()
        return r.height>0 && r.left>=0 && r.right<=innerWidth+1 && r.bottom<=innerHeight-11
      })
      const option=suggestions.getByRole('option').first()
      await option.waitFor()
      await search.press('ArrowDown')
      assert.equal(await search.getAttribute('aria-activedescendant'),await option.getAttribute('id'))
      const list=suggestions.getByRole('option')
      for (let i=1;i<await list.count();i++) await search.press('ArrowDown')
      assert.equal(await search.getAttribute('aria-activedescendant'),await list.last().getAttribute('id'))
      assert.ok(await list.last().evaluate(item=>{
        const bounds=item.closest('#header-search-dropdown').getBoundingClientRect()
        const active=item.getBoundingClientRect()
        return active.top>=bounds.top-1&&active.bottom<=bounds.bottom+1
      }))
      await search.press('Escape')
      await suggestions.waitFor({state:'hidden'})
      assert.equal(await search.evaluate(el=>el===document.activeElement),true)
      assert.equal(await search.getAttribute('aria-controls'),null)
      await search.fill('noquickresultsqa164')
      await suggestions.getByRole('status').getByText('No quick results found').waitFor()
      assert.equal(await suggestions.getByRole('listbox').getByRole('button').count(),0)
      const historyBefore=await page.evaluate(()=>history.length)
      if (touch) await suggestions.getByRole('button',{name:/Search the full catalogue/}).tap()
      else await search.press('Enter')
      const exactSearch=url=>url.pathname==='/search'&&url.searchParams.get('q')==='noquickresultsqa164'
      await page.waitForURL(exactSearch)
      assert.equal(await page.evaluate(()=>history.length),historyBefore+1,'one path entry per submit')
      if(!touch){
        await activate(header.getByRole('button',{name:'Go back',exact:true}))
        await page.waitForURL(appRoute)
        await activate(header.getByRole('button',{name:'Go forward',exact:true}))
        await page.waitForURL(exactSearch)
        await activate(header.getByRole('button',{name:'Go back',exact:true}))
        await page.waitForURL(appRoute)
      }else{
        await header.getByRole('button',{name:'Open menu',exact:true}).waitFor()
        assert.equal(await header.getByRole('button',{name:'Go back',exact:true}).count(),0)
      }
      const mode=header.locator('.header-view-mode-btn')
      const bell=header.getByRole('button',{name:/Notifications and reminders, \d+ unread/})
      const cast=header.getByRole('button',{name:'Cast to device',exact:true})
      for(const control of [mode,bell,cast]){
        await control.scrollIntoViewIfNeeded()
        assert.ok(await control.evaluate(el=>{
          const r=el.getBoundingClientRect()
          const target=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)
          return r.width>0&&r.height>=35&&el.contains(target)
        }))
      }
      await activate(bell)
      const notification=page.getByRole('dialog',{name:'Notification Center',exact:true})
      await notification.waitFor()
      await activate(notification.getByRole('button',{name:'Close notification center',exact:true}))
      await notification.waitFor({state:'hidden'})
      await activate(cast)
      const unsupported=page.getByRole('heading',{name:'Casting is unavailable in this browser',exact:true})
      await unsupported.waitFor()
      await activate(page.getByRole('button',{name:'Close casting menu',exact:true}))
      await unsupported.waitFor({state:'hidden'})
      assert.deepEqual(errors,[])
      console.log(JSON.stringify({sha,width,height,touch,tv,singleUserSearch:true,focusRetained:true,safeBounds:true,inAppBackForward:!touch,statusControls:true,honestDeviceUnavailable:true}))
    } finally { await context.close() }
  }
} finally { await browser.close() }
