#!/usr/bin/env node
// Run after npm run build: node scripts/e2e/guided-tour.browser.mjs
// Uses existing Playwright/Chromium tooling and a fresh local profile, never a real source.
// Set KINORA_BROWSER_TOOLS to the browser tooling's node_modules directory if needed.
// Set KINORA_TOUR_LANDSCAPE=1 to exercise the same keyboard journey at 568 by 320.
// Set KINORA_CHROMIUM to use an installed Chromium binary, or KINORA_E2E_EVIDENCE_DIR to save captures.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const appRequire = createRequire(import.meta.url)
const browserModules = path.resolve(root, process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const browserRequire = existsSync(browserModules) ? createRequire(path.join(browserModules, '..', 'package.json')) : appRequire
const port = Number(process.env.KINORA_E2E_PORT ?? 4188)
const baseUrl = `http://127.0.0.1:${port}`
const timeout = 8000
const progressKey = 'kinora.guided_tour.v2.default.getting-started'
const evidenceDirectory = process.env.KINORA_E2E_EVIDENCE_DIR
const landscape = process.env.KINORA_TOUR_LANDSCAPE === '1'
const semanticNav = process.env.KINORA_178_SHELL ?? ''
assert.ok(['', 'collapsed', 'tv'].includes(semanticNav))
const viewport = semanticNav === 'tv' ? {width:1920,height:1080}
  : semanticNav === 'collapsed' ? {width:1440,height:900}
  : landscape ? { width: 568, height: 320 } : { width: 375, height: 812 }

assert.ok(existsSync(path.join(root, 'dist/index.html')), 'Production preview is missing; run npm run build first')
const { chromium: playwright } = browserRequire('playwright-core')
const chromiumModule = process.env.KINORA_CHROMIUM ? undefined : browserRequire('@sparticuz/chromium')
const chromium = chromiumModule?.default ?? chromiumModule
const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] })

async function waitForPreview() {
  for (let count = 0; count < 80; count += 1) {
    if (vite.exitCode !== null) throw new Error(`Vite preview exited with code ${vite.exitCode}`)
    try {
      if ((await fetch(`${baseUrl}/help`)).ok && vite.exitCode === null) return
    } catch { /* Preview is starting. */ }
    await delay(125)
  }
  throw new Error('Production preview did not start')
}

async function waitForFocus(page, selector) {
  await page.waitForFunction((query) => document.activeElement?.matches(query), selector)
}

async function waitForStep(page, number, title) {
  const progress = page.getByRole('progressbar', { name: 'Tour progress' })
  await progress.waitFor()
  await page.waitForFunction((step) => document.querySelector('[aria-label="Tour progress"]')?.getAttribute('aria-valuenow') === String(step), number)
  await page.getByRole('heading', { name: title, exact: true }).waitFor()
  if(title==='Home'){
    await page.locator('[data-tour="home-cinematic-guide"] .guided-tour-callout[data-placement="cinematic"]').waitFor()
  }else await page.locator('[data-tour-spotlight]').waitFor()
}

async function screenshot(page, name) {
  if (!evidenceDirectory) return
  mkdirSync(evidenceDirectory, { recursive: true })
  await page.screenshot({ path: path.join(evidenceDirectory, `${name}${landscape ? '-landscape' : ''}.png`), animations: 'disabled' })
}

async function assertTargetAndCalloutFit(page) {
  const { focus, callout, width, height, canClickTarget } = await page.evaluate(() => {
    const target = document.activeElement
    const focus = target.getBoundingClientRect().toJSON()
    const callout = document.querySelector('[data-material-surface="tourGuidance"]').getBoundingClientRect().toJSON()
    const hit = document.elementFromPoint(focus.left + focus.width / 2, focus.top + focus.height / 2)
    return { focus, callout, width: innerWidth, height: innerHeight, canClickTarget: target.contains(hit) }
  })
  assert.ok(focus.left >= 0 && focus.top >= 0 && focus.right <= width && focus.bottom <= height, 'Focused tour target is out of the compact viewport')
  assert.ok(callout.left >= 0 && callout.top >= 0 && callout.right <= width && callout.bottom <= height, 'Guidance panel is out of the compact viewport')
  assert.ok(canClickTarget, 'Guidance or another overlay covers the centre of the focused target')
}

async function verifySemanticShell(page, shell) {
  const panel=page.locator('.guided-tour-callout')
  const key='kinora.guided_tour.v2.default.first-run'
  const read=()=>page.evaluate(k=>localStorage.getItem(k),key)
  const readAssets=()=>page.evaluate(()=>Object.fromEntries(
    Object.entries(localStorage).filter(([name])=>name.startsWith('kinora.sources')||name.startsWith('kinora.library'))))
  const assets=await readAssets()
  await page.getByRole('button',{name:'Guided tour: Your Kinora',exact:true}).press('Enter')
  await page.waitForURL(url=>url.pathname==='/')
  await waitForStep(page,1,'Home')
  await panel.getByRole('button',{name:'Next',exact:true}).click()
  await waitForStep(page,2,'Search Kinora')
  await panel.getByRole('button',{name:'Next',exact:true}).click()
  await waitForStep(page,3,'Open Films')
  const checkpoint=await read()
  assert.equal(JSON.parse(checkpoint).stepId,'open-films')
  const unchanged=async()=>{
    assert.equal(await read(),checkpoint)
    assert.equal(new URL(page.url()).pathname,'/')
    assert.deepEqual(await readAssets(),assets)
    assert.equal(await page.evaluate(()=>[...document.querySelectorAll('video,audio')].some(e=>!e.paused)),false)
  }
  if(shell==='collapsed'){
    const parent='[data-tour="nav-group-films"]'
    const child='.sidebar-flyout [data-tour="nav-films"]'
    const flyout=page.locator('.sidebar-flyout').filter({has:page.locator('[data-tour="nav-films"]')})
    await page.waitForFunction(()=>document.documentElement.dataset.sidebar==='collapsed')
    await waitForFocus(page,parent)
    await page.keyboard.press('Enter')
    await flyout.waitFor()
    await waitForFocus(page,child)
    // The sidebar's layout effect focuses the new child before the guided
    // resolver measures it. Sample from frames, then require a disjoint menu.
    const measured = await page.waitForFunction(selector=>{
      const el=document.activeElement, guide=document.querySelector('.guided-tour-callout'), menu=el?.closest('.sidebar-flyout')
      if(!el?.matches(selector)||!guide||!menu||getComputedStyle(guide).visibility!=='visible')return
      const g=guide.getBoundingClientRect(), m=menu.getBoundingClientRect()
      return g.right<=m.left || g.left>=m.right || g.bottom<=m.top || g.top>=m.bottom
    },child)
    await measured.dispose()
    await assertTargetAndCalloutFit(page)
    await unchanged()
    await page.keyboard.press('ArrowDown')
    await page.waitForFunction(()=>document.activeElement?.closest('.sidebar-flyout') && !document.activeElement?.matches('[data-tour="nav-films"]'))
    assert.equal(await page.locator(child).count(),1)
    await unchanged()
    // Escape closes only the flyout; the same semantic step selects its parent again.
    await page.keyboard.press('Escape')
    await flyout.waitFor({state:'hidden'})
    await waitForFocus(page,parent)
    await waitForStep(page,3,'Open Films')
    await unchanged()
    await page.keyboard.press('Enter')
    await waitForFocus(page,child)
    await screenshot(page,'178-collapsed-flyout-film-target')
  }else{
    await page.waitForFunction(()=>document.documentElement.dataset.mode==='tv')
    const child='.home-quick-jump [data-tour-ribbon-target="nav-films"]'
    await waitForFocus(page,child)
    await assertTargetAndCalloutFit(page)
    await unchanged()
    await page.keyboard.press('ArrowRight')
    await waitForFocus(page,'.home-quick-jump a[href="/series"]')
    assert.equal(await page.locator(child).count(),1)
    await unchanged()
    await page.keyboard.press('ArrowLeft')
    await waitForFocus(page,child)
    await screenshot(page,'178-tv-ribbon-film-target')
  }
  await page.keyboard.press('Enter')
  await page.waitForURL(url=>url.pathname==='/movies')
  await waitForStep(page,4,'Explore Films')
  assert.equal(JSON.parse(await read()).stepId,'explore-films')
  assert.deepEqual(await readAssets(),assets)
  console.log(JSON.stringify({id:'178',shell,navigation:true,checkpointRetained:true,noMediaWrite:true}))
}

let browser
try {
  await waitForPreview()
  browser = await playwright.launch({ args: chromium?.args, executablePath: process.env.KINORA_CHROMIUM ?? await chromium.executablePath(), headless: true })
  const page = await browser.newPage({
    viewport,
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(timeout)
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    return url.origin === baseUrl ? route.continue() : route.abort()
  })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  // Minimum first-run fixture: this profile has already completed onboarding.
  await page.addInitScript((shell) => {
    if (localStorage.getItem('kinora.tour.replay-seeded')) return
    localStorage.setItem('kinora.tour.replay-seeded', 'yes')
    localStorage.setItem('kinora.version.v1', '0.6.2')
    if(shell){
      localStorage.setItem('kinora.prefs.v2',JSON.stringify({viewMode:shell==='tv'?'tv':'desktop',layoutMode:shell==='tv'?'tv':'standard',sidebarCollapsed:shell==='collapsed',demoMode:false,contextualGuidance:false}))
      localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
    }
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'completed', path: 'easy', step: 'done', interests: shell ? ['films'] : [], completedSteps: [], unresolvedRequirements: [],
      pendingOperations: [], startedAt: 1, updatedAt: 2, completedAt: 2, legacyConfigured: false,
    }))
  },semanticNav)

  await page.goto(`${baseUrl}/help`, { waitUntil: 'domcontentloaded' })
  if(semanticNav){
    await verifySemanticShell(page,semanticNav)
    assert.deepEqual(errors,[])
  } else {
  const helpSearch = page.getByRole('searchbox', { name: 'Search Help and Learning' })
  const releaseGuide = page.getByRole('button', { name: 'What’s New and version history', exact: true })
  for (const spelling of ['whats new', "what's new", 'what’s new']) {
    await helpSearch.fill(spelling)
    await releaseGuide.waitFor({ state: 'visible' })
  }
  await releaseGuide.click()
  const releaseClose = page.getByRole('button', { name: 'Close release notes', exact: true })
  await releaseClose.waitFor({ state: 'visible' })
  await releaseClose.click()
  await releaseClose.waitFor({ state: 'hidden' })
  await helpSearch.fill('zzzz-no-such-article')
  await page.getByText('No matching guides', { exact: true }).waitFor({ state: 'visible' })

  const startFromHelp = async () => {
    await page.goto(`${baseUrl}/help`, { waitUntil: 'domcontentloaded' })
    const startButton = page.getByRole('button', { name: /^(?:Guided tour: getting started|Resume getting started tour)$/i })
    await startButton.press('Enter')
  }

  await startFromHelp()
  await page.waitForURL((url) => url.pathname === '/')
  await waitForStep(page, 1, 'Open Sources')
  await waitForFocus(page, '[data-tour="nav-toggle"]')
  await assertTargetAndCalloutFit(page)
  await page.keyboard.press('Enter')
  // With the drawer open, the real Sources link replaces the menu toggle as the tour target.
  await page.getByRole('link', { name: 'Sources', exact: true }).waitFor()
  await waitForFocus(page, '[data-tour="nav-sources"]')
  await assertTargetAndCalloutFit(page)
  await screenshot(page, 'guided-tour-compact-drawer')
  await page.keyboard.press('Enter')
  await page.waitForURL((url) => url.pathname === '/sources')
  await waitForStep(page, 2, 'Add a source')
  await waitForFocus(page, '[data-tour="source-add"]')
  await assertTargetAndCalloutFit(page)

  await page.keyboard.press('Escape')
  await page.getByRole('progressbar', { name: 'Tour progress' }).waitFor({ state: 'detached' })
  const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null'), progressKey)
  assert.deepEqual(saved, { step: 1, stepId: 'add-source', status: 'paused' })
  await waitForFocus(page, '#main')

  // A full trip back through Help (new document) verifies persistent rather than in-memory resume.
  await startFromHelp()
  await page.waitForURL((url) => url.pathname === '/sources')
  await waitForStep(page, 2, 'Add a source')
  await waitForFocus(page, '[data-tour="source-add"]')
  await screenshot(page, 'guided-tour-compact-resumed')
  await page.keyboard.press('Enter')
  await page.waitForURL((url) => url.pathname === '/sources/add')
  await waitForStep(page, 3, 'Choose a source type')
  await waitForFocus(page, '[data-tour="source-type"] .type-picker button')
  const callout = page.locator('.guided-tour-callout')
  const stateBeforeExploring = await page.evaluate(() => localStorage.getItem('kinora.sources.v1'))
  const type = page.locator('[data-tour="source-type"]').getByRole('radio', { name: 'XMLTV Guide', exact: true })
  await type.click()
  assert.equal(await type.getAttribute('aria-checked'), 'true', 'The real selector must change')
  assert.equal(new URL(page.url()).pathname, '/sources/add', 'Inspecting a type must not navigate or start admission')
  assert.equal(await page.getByRole('progressbar', { name: 'Tour progress' }).getAttribute('aria-valuenow'), '3')
  assert.equal(await page.evaluate(() => localStorage.getItem('kinora.sources.v1')), stateBeforeExploring, 'Inspecting a type must not save a source')
  await page.waitForFunction(() => document.activeElement?.matches('[data-tour="source-type"] button[aria-checked="true"]'))
  await assertTargetAndCalloutFit(page)
  await callout.getByRole('button', { name: 'Next', exact: true }).click()
  await page.waitForURL((url) => url.pathname === '/settings/appearance')
  await waitForStep(page, 4, 'Choose your look')
  assert.equal(await page.evaluate(() => localStorage.getItem('kinora.sources.v1')), stateBeforeExploring, 'Continuing the tour must not save a source')
  assert.deepEqual(errors, [], 'Unexpected browser exceptions')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), viewport.width, 'Page overflows the compact viewport')
  process.stdout.write('PASS: compact keyboard tour followed real drawer/Sources targets, paused, then resumed after navigation.\n')
  }
} finally {
  await browser?.close()
  vite.kill('SIGTERM')
}
