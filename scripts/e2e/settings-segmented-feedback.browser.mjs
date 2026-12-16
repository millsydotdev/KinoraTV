#!/usr/bin/env node
// Exercise real app-owned Segmented radios, not a standalone styled fixture.
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'

const root = path.resolve(process.env.KINORA_APP_ROOT ?? fileURLToPath(new URL('../../', import.meta.url)))
const dist = path.resolve(process.env.KINORA_APP_DIST ?? path.join(root, 'dist'))
const tools = path.resolve(process.env.KINORA_BROWSER_TOOLS)
const { preview } = await import(pathToFileURL(path.join(root, 'node_modules/vite/dist/node/index.js')))
const { chromium } = await import(pathToFileURL(path.join(tools, 'playwright-core/index.mjs')))
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
assert.equal(revision, process.env.KINORA_E2E_EXPECTED_SHA)
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const indexSha256 = digest(await readFile(path.join(dist, 'index.html')))
const sourceDiffSha256 = digest(execFileSync('git', ['diff', '--binary', 'HEAD', '--', 'src'], {cwd:root}))
const output = path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR ?? path.join(root, '.local/p219-segmented'))
await mkdir(output, {recursive:true})
const host = '127.0.0.1'
const previewServer = await preview({ root, configFile:false, build:{outDir:dist}, preview:{host,port:0,strictPort:true,open:false} })
const origin = 'http://' + host + ':' + previewServer.httpServer.address().port
const baseline = process.env.KINORA_219_BASELINE === '1'
const report = { revision, indexSha256, sourceDiffSha256, baseline, browser:'Chromium', runs:[], failures:[] }
let browser
try {
  browser = await chromium.launch({executablePath:process.env.KINORA_CHROMIUM,headless:true})
  const only = process.env.KINORA_219_CASE
  const cases = [
    {key:'desktop', width:1440,height:900,touch:false,tv:false,forcedColors:'none'},
    {key:'forced', width:1440,height:900,touch:false,tv:false,forcedColors:'active'},
    {key:'touch', width:390,height:844,touch:true,tv:false,forcedColors:'none'},
    {key:'tv', width:1920,height:1080,touch:false,tv:true,forcedColors:'none'},
  ].filter(condition => !only || condition.key === only)
  assert.ok(cases.length)
  for (const condition of cases) {
    const {key,width,height,touch,tv,forcedColors} = condition
    const context = await browser.newContext({
      viewport:{width,height}, hasTouch:touch, forcedColors, reducedMotion:'reduce', serviceWorkers:'block',
    })
    try {
      await context.route('**/*', route => {
        const u = new URL(route.request().url())
        return u.origin === origin || u.protocol === 'data:' ? route.continue() : route.abort()
      })
      await context.addInitScript(({tv}) => {
        if (localStorage.getItem('kinora.version.v1')) return
        localStorage.setItem('kinora.version.v1','0.6.2')
        localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],pendingOperations:[],unresolvedRequirements:[],startedAt:1,updatedAt:2,legacyConfigured:false}))
        localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
        localStorage.setItem('kinora.prefs.v2',JSON.stringify({viewMode:tv?'tv':'desktop',subtitleSize:'medium'}))
      }, {tv})
      const page = await context.newPage()
      const faults = []
      page.on('pageerror', error => faults.push(error.message))
      const shot = name => page.screenshot({path:path.join(output,key+'-'+name+'.png')})
      const response = await page.goto(origin+'/settings/subtitles',{waitUntil:'domcontentloaded'})
      assert.equal(response.status(),200)
      assert.equal(digest(await response.body()),indexSha256)
      await page.waitForFunction(tv => document.documentElement.dataset.mode === (tv?'tv':'desktop'),tv)
      const group = page.getByRole('radiogroup',{name:'Subtitle size',exact:true})
      const medium = group.getByRole('radio',{name:'Medium',exact:true})
      const large = group.getByRole('radio',{name:'Large',exact:true})
      const read = button => button.evaluate(e=>{
        const r=e.getBoundingClientRect(), s=getComputedStyle(e)
        return {width:r.width,height:r.height,x:r.x,y:r.y,color:s.color,background:s.backgroundColor,
          shadow:s.boxShadow,outline:s.outlineStyle,decoration:s.textDecorationLine,
          selected:e.getAttribute('aria-checked'),active:e.matches(':active')}
      })
      const persisted = () => page.evaluate(()=>JSON.parse(localStorage.getItem('kinora.prefs.v2')).subtitleSize)
      await medium.waitFor()
      assert.equal(await medium.getAttribute('aria-checked'),'true')
      assert.equal(await large.getAttribute('tabindex'),'-1')
      assert.equal(await persisted(),'medium')
      const base = await read(large)
      let hovered, held, focused, released
      if (touch || tv) {
        const target = tv ? 52 : 44
        if (baseline) assert.ok(base.height<target)
        else {
          assert.ok(base.height>=target && base.width>=target,'actual radio respects its tokenized input target')
          assert.ok(!await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth))
        }
      }
      if (!touch) {
        await large.scrollIntoViewIfNeeded()
        const box = await large.boundingBox()
        await page.mouse.move(box.x+box.width/2,box.y+box.height/2)
        hovered = await read(large)
        await page.mouse.down()
        held = await read(large)
        assert.equal(held.active,true)
        assert.equal(held.selected,'false','holding a button must not change selection')
        assert.equal(await persisted(),'medium')
        for (const measurement of ['x','y','height','width']) assert.equal(held[measurement],hovered[measurement])
        if (forcedColors==='active') {
          assert.equal(held.decoration,baseline?hovered.decoration:'underline')
        } else if (baseline) assert.equal(held.shadow,hovered.shadow)
        else assert.notEqual(held.shadow,hovered.shadow)
        await shot('held-uncommitted')
        await page.mouse.move(2,2)
        await page.mouse.up()
        released = await read(large)
        assert.equal(released.active,false)
        assert.equal(await persisted(),'medium','depressing then cancelling must not save')
        await medium.focus()
        await page.keyboard.press('ArrowRight')
        assert.equal(await large.evaluate(e=>e.matches(':focus-visible')),true)
        focused = await read(large)
        assert.equal(focused.outline,'solid')
      } else await large.tap()
      await page.waitForFunction(()=>JSON.parse(localStorage.getItem('kinora.prefs.v2')).subtitleSize==='large')
      assert.equal(await large.getAttribute('aria-checked'),'true')
      assert.equal(await medium.getAttribute('aria-checked'),'false')
      await page.reload()
      await large.waitFor()
      assert.equal(await large.getAttribute('aria-checked'),'true')
      await shot('large-selected-after-reload')
      assert.deepEqual(faults,[])
      report.runs.push({ ...condition, base, hovered, held, released, focused, selected:await read(large) })
    } catch (error) {
      report.failures.push({key,error:String(error),stack:error.stack})
    } finally { await context.close() }
  }
} finally {
  await browser?.close()
  await previewServer.close()
  await writeFile(path.join(output,'receipt.json'),JSON.stringify(report,null,2)+'\n')
}
assert.deepEqual(report.failures,[])
