#!/usr/bin/env node
// Real shared host on action-heavy, tabbed and artwork-backed app routes.
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'

const root = path.resolve(process.env.KINORA_APP_ROOT ?? fileURLToPath(new URL('../../', import.meta.url)))
const origin = new URL(process.env.KINORA_E2E_ORIGIN)
assert.equal(origin.hostname,'127.0.0.1')
const dist = path.resolve(process.env.KINORA_APP_DIST ?? path.join(root,'dist'))
const bins = path.resolve(process.env.KINORA_BROWSER_TOOLS)
const { chromium } = await import(pathToFileURL(path.join(bins,'playwright-core/index.mjs')))
const revision = execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim()
assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
const hash=buffer=>createHash('sha256').update(buffer).digest('hex')
const indexSha256=hash(await readFile(path.join(dist,'index.html')))
const bundledBackdrop=await readFile(path.join(root,'public/art/ninth-ward.jpg'))
const backdropFixture={id:'series:ninth-ward',contentId:'series:ninth-ward',title:'The Ninth Ward',artworkType:'series-backdrop',aspectRatio:'16:9',dataUrl:'data:image/jpeg;base64,'+bundledBackdrop.toString('base64'),fileName:'ninth-ward.jpg',fileSize:bundledBackdrop.length,width:1920,height:1072,mimeType:'image/jpeg',assignedAt:1,updatedAt:1}
const sourceDiffSha256=hash(execFileSync('git',['diff','--binary','HEAD','--','src'],{cwd:root}))
const out=path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR??path.join(root,'.local/p217-header'))
await mkdir(out,{recursive:true})
const report={revision,indexSha256,sourceDiffSha256,browser:'Chromium',runs:[],failures:[]}
const themes=['spatial','classic'].filter(theme=>!process.env.KINORA_217_THEME || process.env.KINORA_217_THEME===theme)
const widths=[[1440,900,false],[390,844,true]].filter(([width])=>!process.env.KINORA_217_WIDTH || Number(process.env.KINORA_217_WIDTH)===width)
const force=process.env.KINORA_217_FORCED==='1'
assert.ok(themes.length&&widths.length)
const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM,headless:true})
try {
  for(const appearance of themes) for(const [width,height,touch] of widths) {
    const context=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',forcedColors:force?'active':'none',serviceWorkers:'block'})
    try {
      await context.route('**/*',route=>{
        const url=new URL(route.request().url())
        return url.origin===origin.origin||url.protocol==='data:'?route.continue():route.abort()
      })
      await context.addInitScript(backdrop=>{
        if(localStorage.getItem('kinora.version.v1'))return
        localStorage.setItem('kinora.version.v1','0.6.2')
        localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],pendingOperations:[],unresolvedRequirements:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
        localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
        localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:true,refreshSchedule:'manual'}))
        // The sample title supplies a poster only, so use its bundled landscape
        // image as an explicit disposable custom backdrop, not a made-up provider.
        localStorage.setItem('kinora.custom_artwork.v1',JSON.stringify({[backdrop.contentId]:backdrop}))
      },backdropFixture)
      const page=await context.newPage()
      page.setDefaultTimeout(9000)
      const errors=[]
      page.on('pageerror',error=>errors.push(error.message))
      const hit=el=>touch?el.tap():el.click()
      const capture=label=>page.screenshot({path:path.join(out,appearance+'-'+width+'-'+label+'.png')})
      const open=async route=>{
        const response=await page.goto(new URL(route,origin).href,{waitUntil:'domcontentloaded'})
        assert.equal(response.status(),200)
        assert.equal(hash(await response.body()),indexSha256)
      }
      await open('/settings/appearance')
      const preset=page.locator('.appearance-product-preset.is-'+appearance)
      await preset.waitFor()
      if(await preset.getAttribute('aria-pressed')!=='true'){
        await hit(preset)
        await hit(page.getByRole('button',{name:'Apply changes',exact:true}))
      }
      await page.waitForFunction(expected=>document.documentElement.dataset.materialStyle===expected,appearance==='classic'?'solid':'optical')
      const header=page.locator('header.page-header')
      const measure=()=>header.evaluate(el=>{
        const style=node=>{
          if(!node)return null
          const s=getComputedStyle(node),r=node.getBoundingClientRect()
          return {surface:node.getAttribute('data-material-surface'),bg:s.backgroundColor,backdrop:s.backdropFilter,
            backgroundImage:s.backgroundImage,shadow:s.boxShadow,border:s.borderTopColor,
            x:r.x,y:r.y,right:r.right,bottom:r.bottom,w:r.width,h:r.height}
        }
        return {materialTier:document.documentElement.dataset.materialTier,transparency:document.documentElement.dataset.transparency,outer:style(el),history:style(el.querySelector('.header-history-nav')),
          system:style(el.querySelector('.header-system-controls')),search:style(el.querySelector('.search-pill-form')),
          tabs:style(el.querySelector('.page-header-tabs-row')),actions:style(el.querySelector('.header-page-actions')),
          heading:style(el.querySelector('h1')),documentWidth:document.documentElement.scrollWidth}
      })
      const transparent=color=>color==='transparent'||/rgba\(.*?,\s*0(?:\.0+)?\)$/.test(color)||/\/\s*0(?:%|\.0+)?\s*\)$/.test(color)
      const normal=async route=>{
        const m=await measure()
        assert.equal(m.outer.surface,null,route+' normal banner is layout, never a material owner')
        assert.ok(transparent(m.outer.bg),m.outer.bg)
        assert.equal(m.outer.backgroundImage,'none')
        assert.equal(m.outer.backdrop,'none')
        assert.equal(m.outer.shadow,'none')
        assert.equal(m.history.surface,'header')
        assert.equal(m.system.surface,'header')
        assert.equal(m.search.surface,'search')
        assert.ok(m.heading.w>50 && m.heading.h<=54,'readable real heading, not glyph-wrapping')
        assert.equal(m.documentWidth,width)
        for(const item of [m.history,m.system,m.search,m.heading,m.tabs,m.actions].filter(item=>item?.w>0)){
          assert.ok(item.x>=m.outer.x-1 && item.right<=m.outer.right+1,route+' header row remains contained')
        }
        if(force){
          for(const group of [m.history,m.system,m.search]){
            assert.equal(group.backdrop,'none')
            assert.ok(!transparent(group.bg),'usable forced-color control backing')
          }
        }
        return m
      }
      const persisted=await page.evaluate(()=>localStorage.getItem('kinora.prefs.v2'))
      await open('/recordings')
      await header.getByRole('heading',{name:'Recordings & DVR',exact:true}).waitFor()
      const recordings=await normal('recordings')
      const actions=header.getByRole('group',{name:'Page actions',exact:true})
      assert.ok(await actions.getByRole('button',{name:'New Series Rule',exact:true}).isVisible())
      const guide=actions.getByRole('button',{name:'Open TV Guide',exact:true})
      assert.ok(await guide.isVisible())
      await capture('recordings')
      await hit(guide)
      await page.waitForURL(url=>url.pathname==='/live')
      await open('/library?tab=collections')
      await header.getByRole('heading',{name:'Library',exact:true}).waitFor()
      const library=await normal('library')
      const tabs=header.getByRole('tablist',{name:'Library sections',exact:true})
      assert.equal(await tabs.getByRole('tab',{name:'Collections',exact:true}).getAttribute('aria-selected'),'true')
      const art=tabs.getByRole('tab',{name:'Artwork',exact:true})
      await hit(art)
      await page.waitForURL(url=>url.searchParams.get('tab')==='artwork')
      await tabs.getByRole('tab',{name:'Artwork',exact:true,selected:true}).waitFor()
      const search=header.getByRole('combobox',{name:'Search',exact:true})
      await search.fill('ninth ward')
      const list=page.getByRole('listbox',{name:'Quick search results',exact:true})
      await list.waitFor()
      await search.press('Escape')
      await list.waitFor({state:'hidden'})
      assert.equal(await search.evaluate(el=>document.activeElement===el),true)
      await capture('library-tabs-search')
      await open('/series/ninth-ward')
      await page.getByRole('heading',{name:'The Ninth Ward',exact:true}).waitFor()
      await page.waitForFunction(source=>[...document.querySelectorAll('.detail-hero .detail-backdrop img')]
        .some(img=>img.complete&&img.naturalWidth===1920&&img.currentSrc===source),backdropFixture.dataUrl)
      const overlay=await measure()
      assert.equal(overlay.outer.surface,'header','immersive owner remains explicit')
      assert.equal(overlay.system.surface,null,'do not double-fill the artwork header')
      assert.equal(overlay.history.surface,null)
      assert.equal(overlay.search.surface,'search')
      assert.equal(overlay.outer.backdrop,'none')
      if(force || overlay.materialTier==='solid' || overlay.transparency==='reduced') assert.ok(!transparent(overlay.outer.bg),'preserve backing over artwork in solid and forced colors')
      else assert.ok(transparent(overlay.outer.bg),'retain art-first overlay in the optical design')
      const actualArt={bundledSha256:hash(bundledBackdrop),width:1920,height:1072,customFixture:true}
      await capture('actual-series-artwork')
      assert.equal(await page.evaluate(()=>localStorage.getItem('kinora.prefs.v2')),persisted,'search, tabs and layout never rewrite appearance')
      assert.deepEqual(errors,[])
      report.runs.push({appearance,width,touch,forcedColors:force,recordings,library,overlay,actualArt})
    } catch(error) { report.failures.push({appearance,width,error:String(error),stack:error.stack}) }
    finally { await context.close() }
  }
} finally {
  await browser.close()
  await writeFile(path.join(out,'receipt.json'),JSON.stringify(report,null,2)+'\n')
}
assert.deepEqual(report.failures,[])
