import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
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
      await context.addInitScript(({tv,case031}) => {
        if (localStorage.getItem('kinora.version.v1')) return
        localStorage.setItem('kinora.version.v1','0.6.2')
        localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
        localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
        localStorage.setItem('kinora.feature_flags.v1',JSON.stringify({dlnaCasting:true}))
        localStorage.setItem('kinora.prefs.v2',JSON.stringify({viewMode:tv?'tv':'desktop',layoutMode:tv?'tv':'standard',refreshSchedule:'manual',...(case031?{demoMode:true}:{})}))
      },{tv,case031:Boolean(process.env.KINORA_031_QUICK_FORMAT)})
      const page=await context.newPage()
      const errors=[]
      page.on('pageerror', error=>errors.push(error.message))
      page.setDefaultTimeout(8000)
      const appRoute=new URL('/library?tab=collections',origin).href
      const activate=button=>touch?button.tap():button.press('Enter')
      const header=page.locator('header.page-header')
      await page.goto(appRoute)
      const back=header.getByRole('button',{name:'Go back',exact:true})
      const forward=header.getByRole('button',{name:'Go forward',exact:true})
      const activateOwnedHistory=async(label,destination)=>{
        const button=header.getByRole('button',{name:label,exact:true})
        try {
          // pushState updates the URL before a concurrent route's actual header commits.
          // locator.press does not check enabled state.
          await page.waitForFunction(label=>{
            const node=[...document.querySelectorAll('header.page-header button')].find(button=>button.getAttribute('aria-label')===label)
            return node && !node.disabled && node.getClientRects().length>0
          },label)
          await button.focus()
          assert.equal(await button.evaluate(node=>document.activeElement===node),true)
          await page.keyboard.press('Enter')
          await page.waitForURL(destination)
        } catch(error) {
          console.error(JSON.stringify(await page.evaluate(label=>({
            label,path:location.pathname+location.search,index:window.history.state?.idx??null,
            owned:typeof window.history.state?.kinoraNavigationOwner==='string',
            controls:[...document.querySelectorAll('header.page-header .header-history-btn')].map(button=>({
              label:button.getAttribute('aria-label'),disabled:button.disabled,focused:button===document.activeElement,
            })),
            heading:document.querySelector('header.page-header h1')?.textContent??null,events:window.kinoraHeaderProofEvents??[],
          }),label)))
          throw error
        }
      }
      if(!touch){
        await back.waitFor()
        await page.evaluate(()=>{
          window.kinoraHeaderProofEvents=[]
          const record=(type,label=null)=>window.kinoraHeaderProofEvents.push({
            type,label,path:location.pathname+location.search,index:window.history.state?.idx??null,
            owned:typeof window.history.state?.kinoraNavigationOwner==='string',
          })
          document.addEventListener('click',event=>{
            const owner=event.target.closest?.('.header-history-btn')
            if(owner) record('click',owner.getAttribute('aria-label'))
          },true)
          window.addEventListener('popstate',()=>record('pop'))
        })
        const redHistory=process.env.KINORA_164_HISTORY_BASELINE==='1'
        assert.equal(await back.isEnabled(),redHistory,'direct landing Back must not claim an owned entry')
        assert.equal(await forward.isEnabled(),redHistory,'direct landing Forward must not claim an owned entry')
        if(redHistory){
          console.log(JSON.stringify({sha,width,redHistory,directLandingFabricatesBothDirections:true}))
          continue
        }
      }
      const quickPhase=process.env.KINORA_031_QUICK_FORMAT
      if(quickPhase){
        assert.ok(['baseline','candidate'].includes(quickPhase))
        const opener=header.getByRole('button',{name:'Open Quick Search Modal',exact:true})
        const openQuick=async()=>{
          await header.locator('#header-search-input').waitFor({state:'attached'})
          if(await opener.isVisible()) await activate(opener)
          else {
            await header.getByRole('button',{name:'Open menu',exact:true}).waitFor()
            await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
            await page.keyboard.press('/')
          }
          const d=page.getByRole('dialog',{name:'Quick Search',exact:true})
          await d.waitFor()
          return d
        }
        let d=await openQuick()
        let input=d.getByLabel('Quick search query input',{exact:true})
        await input.fill('a')
        const options=d.getByRole('option')
        await options.nth(1).waitFor()
        await input.press('ArrowDown')
        const state=await input.evaluate(el=>{
          const id=el.getAttribute('aria-activedescendant')
          const item=id?document.getElementById(id):null
          const listId=el.getAttribute('aria-controls')
          const list=listId?document.getElementById(listId):null
          return {focused:el===document.activeElement,id,active:item?.getAttribute('aria-selected'),contained:Boolean(item&&list?.contains(item)),selected:el.closest('[role=dialog]')?.querySelectorAll('[role=option][aria-selected=true]').length}
        })
        assert.equal(state.focused,true);assert.equal(state.selected,1)
        if(quickPhase==='candidate'){assert.ok(state.id);assert.equal(state.active,'true');assert.equal(state.contained,true)}
        else assert.equal(state.id,null)
        await input.fill('qanoresult031zz')
        await options.first().waitFor({state:'hidden'})
        assert.equal(await input.getAttribute('aria-activedescendant'),null)
        await input.press('Escape')
        await d.waitFor({state:'hidden'})
        if(await opener.isVisible())assert.ok(await opener.evaluate(el=>el===document.activeElement))
        d=await openQuick()
        input=d.getByLabel('Quick search query input',{exact:true})
        await input.fill('Sintel')
        const match=d.getByRole('option').filter({hasText:'Sintel'}).first()
        await match.waitFor()
        if(touch) await match.tap()
        else {
          assert.equal(await match.getAttribute('aria-selected'),'true')
          await input.press('Enter')
        }
        await page.waitForURL(u=>u.pathname==='/movies/sintel')
        await d.waitFor({state:'hidden'})
        await page.goBack()
        await page.waitForURL(appRoute)
        d=await openQuick()
        await d.getByLabel('Quick search query input',{exact:true}).fill('a')
        await d.getByRole('option').first().waitFor()
        const unique=await d.getByRole('option').evaluateAll(items=>items.every(i=>i.id&&Array.from(document.querySelectorAll('[id]')).filter(el=>el.id===i.id).length===1))
        assert.equal(unique,quickPhase==='candidate')
        assert.deepEqual(errors,[])
        console.log(JSON.stringify({sha,width,touch,quickPhase,state,unique}))
        continue
      }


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
        await header.getByRole('heading',{name:'Search',exact:true}).waitFor()
        assert.equal(await forward.isDisabled(),true)
        await activateOwnedHistory('Go back',appRoute)
        await page.reload({waitUntil:'domcontentloaded'})
        assert.equal(await back.isDisabled(),true)
        assert.equal(await forward.isEnabled(),true,'owned Forward survives a reload of its earlier entry')
        await activateOwnedHistory('Go forward',exactSearch)
        await activateOwnedHistory('Go back',appRoute)
        await search.fill('branchqa164')
        await search.press('Enter')
        await page.waitForURL(url=>url.pathname==='/search'&&url.searchParams.get('q')==='branchqa164')
        await header.getByRole('heading',{name:'Search',exact:true}).waitFor()
        await page.waitForFunction(()=>{
          const current=window.history.state
          const saved=JSON.parse(sessionStorage.getItem('kinora.navigation-owner.v1')??'null')
          const forward=document.querySelector('header.page-header button[aria-label="Go forward"]')
          return forward?.disabled && saved?.scope===current?.kinoraNavigationOwner &&
            saved?.index===current?.idx && saved?.high===current?.idx
        },null,{timeout:5000})
        assert.equal(await forward.isDisabled(),true,'a new route prunes the prior forward path')
        await activateOwnedHistory('Go back',appRoute)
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
      let screenshot
      const evidence=process.env.KINORA_164_EVIDENCE_DIR
      if(evidence){
        mkdirSync(evidence,{recursive:true})
        const filename='header-'+width+'x'+height+'.png'
        const png=await page.screenshot({path:path.join(evidence,filename),animations:'disabled'})
        screenshot={filename,sha256:createHash('sha256').update(png).digest('hex')}
      }
      console.log(JSON.stringify({sha,width,height,touch,tv,screenshot,singleUserSearch:true,focusRetained:true,safeBounds:true,inAppBackForward:!touch,directLandingHonest:!touch,ownedForwardSurvivesReload:!touch,statusControls:true,honestDeviceUnavailable:true}))
    } finally { await context.close() }
  }
} finally { await browser.close() }
