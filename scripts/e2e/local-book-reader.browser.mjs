#!/usr/bin/env node
// Opt-in local Chromium E2E for the local-book import -> read -> bookshelf resume journey.
// Uses the workspace's preinstalled browser tools; does not add app dependencies or contact external services.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import path from 'node:path'

const root = process.cwd()
const browserModules = path.resolve(process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const port = Number(process.env.KINORA_E2E_PORT ?? 4177)
const baseUrl = `http://127.0.0.1:${port}`
const tourReader=process.env.KINORA_178_READER==='1'
const mode=process.env.KINORA_146_MODE
const usePreview=Boolean(mode||tourReader)
if(mode)assert(['normal','forced','reduced','app-reduced','combined'].includes(mode))
const cascade=process.env.KINORA_153_READER_CASCADE==='1'
const width=Number(process.env.KINORA_153_READER_WIDTH??1440)
if(cascade)assert.ok([1440,390].includes(width) && mode)
const forced=mode==='forced'||mode==='combined'
const systemReduced=mode==='reduced'||mode==='combined'
const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', ...(usePreview?['preview']:[]), '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
  cwd: root,
  stdio: 'ignore',
})

let browser
try {
  const { chromium: playwright } = await import(pathToFileURL(path.join(browserModules, 'playwright-core/index.mjs')))
  const chromium = process.env.KINORA_CHROMIUM
    ? null
    : (await import(pathToFileURL(path.join(browserModules, '@sparticuz/chromium/build/esm/index.js')))).default

  let ready = false
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (vite.exitCode !== null) throw new Error(`Vite exited early with code ${vite.exitCode}`)
    try {
      const response = await fetch(`${baseUrl}/books`)
      if (response.ok) { ready = true; break }
    } catch { /* Vite is still starting. */ }
    await delay(250)
  }
  if (!ready) throw new Error('Vite did not become ready at /books')
  if(usePreview)assert.deepEqual(Buffer.from(await (await fetch(baseUrl+'/books')).arrayBuffer()),readFileSync(path.join(root,'dist/index.html')))

  browser = await playwright.launch({
    args: chromium?.args,
    executablePath: process.env.KINORA_CHROMIUM ?? await chromium.executablePath(),
    headless: true,
  })
  const context=await browser.newContext({viewport:{width,height:width===390?844:900},hasTouch:width===390,
   forcedColors:forced?'active':'none',serviceWorkers:'block'})
  await context.route('**/*',r=>r.request().url().startsWith(baseUrl+'/')?r.continue():r.abort())
  if(mode==='app-reduced')await context.addInitScript(()=>{
   const k='kinora.prefs.v2';localStorage.setItem(k,JSON.stringify({...JSON.parse(localStorage.getItem(k)??'{}'),reduceTransparency:true}))
  })
  const page=await context.newPage()
  if(systemReduced){
   const cdp=await context.newCDPSession(page);
   await cdp.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-transparency',value:'reduce'},...(forced?[{name:'forced-colors',value:'active'}]:[])]})
  }
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const tourProgress = () => page.evaluate(() => localStorage.getItem('kinora.guided_tour.v2.default.books-basics'))
  let initialTour
  if(tourReader){
   const version=JSON.parse(readFileSync(path.join(root,'package.json'),'utf8')).version
   await page.addInitScript(version=>{
    localStorage.setItem('kinora.version.v1',version)
    localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
    localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:[version],features:[],pendingVersions:[],deferredVersions:[]}))
   },version)
   await page.goto(`${baseUrl}/help`)
   await page.getByRole('button',{name:'Guided tour: Books and reading',exact:true}).click()
   await page.waitForURL('**/books')
   await page.locator('.guided-tour-callout').getByRole('heading',{name:'Open a local book',exact:true}).waitFor()
   initialTour=await tourProgress()
   assert.deepEqual(JSON.parse(initialTour),{step:0,stepId:'open-local-book',status:'in_progress'})
  } else {
   await page.goto(`${baseUrl}/books`,{waitUntil:'domcontentloaded'})
  }
  await page.getByRole('button', { name: 'Open a local book' }).waitFor()

  const fixture = Buffer.from([
    '# Chapter 1',
    '',
    'A generated local fixture tests importing, reading, and resuming without any network source.',
    '',
    '# Chapter 2',
    '',
    'The second chapter confirms that reader navigation works in the real browser.',
  ].join('\n'))
  await page.locator('input[type="file"]').setInputFiles({
    name: 'browser-e2e-fixture.txt',
    mimeType: 'text/plain',
    buffer: fixture,
  })

  const reader = page.getByRole('dialog', { name: 'Reading: browser e2e fixture' })
  await reader.waitFor()
  await reader.getByRole('heading', { name: 'Chapter 1' }).waitFor()
  if(tourReader){
   const guidance=reader.locator('.guided-tour-callout')
   await guidance.getByRole('heading',{name:'Find your place in the reader',exact:true}).waitFor()
   await reader.locator('[data-tour-spotlight]').waitFor()
   await page.waitForFunction(()=>document.activeElement?.matches('[data-tour="reader-contents"]'))
   const contents=reader.getByRole('button',{name:/^Contents/})
   assert.equal(await contents.getAttribute('aria-expanded'),'false')
   const hit=await contents.evaluate(el=>{
    const r=el.getBoundingClientRect()
    return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
   })
   assert.ok(hit,'the displayed top-layer guidance must not cover Contents')
   assert.equal(await reader.getByRole('searchbox',{name:'Search this book'}).count(),0)
   await contents.click()
   const search=reader.getByRole('searchbox',{name:'Search this book'})
   await search.waitFor()
   await page.waitForFunction(()=>document.activeElement?.matches('[data-tour="reader-find"]'))
   await search.fill('generated local fixture')
   assert.equal(await search.inputValue(),'generated local fixture')
   assert.equal(await tourProgress(),initialTour)
   await search.fill('')
   await contents.click()
   await page.keyboard.press('Escape')
   await reader.waitFor({state:'hidden'})
   await page.locator('.guided-tour-callout').getByRole('heading',{name:'Open a local book',exact:true}).waitFor()
   assert.equal(await tourProgress(),initialTour)
   await page.locator('.guided-tour-callout').getByRole('button',{name:'Next',exact:true}).click()
   await page.locator('.guided-tour-callout').getByRole('heading',{name:'Find a saved book',exact:true}).waitFor()
   await page.locator('.guided-tour-callout').getByRole('button',{name:'Finish tour',exact:true}).click()
   assert.equal(JSON.parse(await tourProgress()).status,'completed')
   assert.deepEqual(errors,[])
   console.log('PASS: Books tour moved into the actual native HTML dialog, followed Contents to mounted Reader search, and resumed the original Books step after Escape.')
  }else {
  await page.keyboard.press('ArrowRight')
  await reader.getByRole('heading', { name: 'Chapter 2' }).waitFor()

  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('kinora.bookshelf.v1.default') ?? '[]'))
  if (!saved.some((entry) => entry.title === 'browser e2e fixture' && entry.format === 'txt')) {
    throw new Error('Imported text book was not persisted to the active profile bookshelf')
  }

  await reader.getByRole('button', { name: 'Close reader' }).click()
  await page.getByRole('button', { name: 'browser e2e fixture (TXT)' }).click()
  const text=reader.getByText('The second chapter confirms that reader navigation works in the real browser.',{exact:true})
  await text.waitFor()
  await page.waitForFunction(()=>{
    const d=document.querySelector('dialog.book-reader-overlay[open]')
    return d && Number(getComputedStyle(d).opacity)>=0.999
  })
  if(mode){
   const result=await text.evaluate(node=>{
     const dialog=node.closest('dialog.book-reader-overlay');
     const read=e=>{const s=getComputedStyle(e);return {background:s.backgroundColor,color:s.color,backdrop:s.backdropFilter||s.webkitBackdropFilter,opacity:s.opacity}}
     const frame=dialog.querySelector('.book-reader-content-wrap'), body=dialog.querySelector('.book-reader-surface');
     const bounds=frame.getBoundingClientRect(),range=document.createRange();
     range.selectNodeContents(node)
     return {forced:matchMedia('(forced-colors: active)').matches,systemReduced:matchMedia('(prefers-reduced-transparency: reduce)').matches,
       appReduced:document.documentElement.dataset.transparency==='reduced',outer:read(dialog),inner:read(body),content:read(frame),text:read(node),
       glyphs:[...range.getClientRects()].map(r=>({width:r.width,height:r.height,inside:r.left>=bounds.left-1&&r.right<=bounds.right+1})),
       opened:dialog.matches('dialog:modal')};
   })
   assert.equal(result.forced,forced)
   if(systemReduced)assert.equal(result.systemReduced,true,'actual media-query emulation required')
   if(mode==='app-reduced')assert.equal(result.appReduced,true)
   assert.ok(result.opened && result.glyphs.length && result.glyphs.every(r=>r.inside&&r.width>0&&r.height>0))
   assert.equal(result.inner.backdrop,'none')
   assert.equal(result.content.backdrop,'none')
   const luminance=color=>{
     const values=String(color).match(/[\d.]+/g).map(Number)
     assert.equal(values.length,3,'Precision text and reading surface must be solid RGB')
     const rgb=values.map(v=>v/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4)
     return rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722
   }
   const levels=[luminance(result.inner.background),luminance(result.text.color)].sort((a,b)=>a-b)
   result.contrast=(levels[1]+0.05)/(levels[0]+0.05)
   assert.ok(result.contrast>=4.5,'Normal body text contrast must be at least 4.5:1')
   if(mode==='normal')assert.match(result.outer.backdrop,/^blur\([1-9]/,'Preserve ordinary backdrop; do not blur reading content')
   else if(process.env.KINORA_146_BASELINE!=='1')assert.equal(result.outer.backdrop,'none')
   if(cascade){
    const before=await reader.evaluate(el=>({w:el.clientWidth,h:el.clientHeight}))
    assert.deepEqual(before,{w:width,h:width===390?844:900},'Reader stays a full-viewport exception independent of material.')
    const chromaticContrast=result.contrast
    const innerTransparent=await reader.locator('.book-reader-surface').evaluate(el=>getComputedStyle(el).backgroundColor==='rgba(0, 0, 0, 0)')
    assert.equal(innerTransparent,false,'Precision text must retain its own solid background.')
    assert.ok(chromaticContrast>=4.5)
   }
   console.log(JSON.stringify({scope:cascade?'153-reader-cascade':'146-reader-precision',mode,width,result}))
   if(process.env.KINORA_146_CAPTURE)await page.screenshot({path:process.env.KINORA_146_CAPTURE,animations:'disabled'})
  }
  if (errors.length) throw new Error(`Browser console exceptions: ${errors.join('; ')}`)

  process.stdout.write('PASS: local text book imported, read, persisted, and reopened in Chromium.\n')
  }
} finally {
  await browser?.close()
  vite.kill('SIGTERM')
}
