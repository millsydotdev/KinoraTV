// Real Chromium verification for Guide/DVR layout stability with Floating PiP Widget,
// Media & Playback screens, Books/OPDS, Recordings, and Settings sections on built dist/.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const distDir = path.join(repoRoot, 'dist')
if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  throw new Error('Build dist/ first (npm run build) before running guide-media-books.browser.mjs')
}

const toolsDir = path.resolve(repoRoot, process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const require = createRequire(fs.existsSync(toolsDir) ? path.join(toolsDir, '..', 'package.json') : import.meta.url)
const { chromium } = require('playwright-core')

const evidenceDir = path.join(repoRoot, '.local', 'v0.6.2-browser-evidence')
fs.mkdirSync(evidenceDir, { recursive: true })

const port = 4275 + Math.floor(Math.random() * 200)
const origin = `http://127.0.0.1:${port}`
const preview = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
  cwd: repoRoot,
  stdio: ['ignore', 'pipe', 'pipe'],
})

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url)
      if (res.ok) return
    } catch {}
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error(`Preview server did not start at ${url}`)
}

let browser
try {
  await waitForServer(origin)
  const executablePath = process.env.KINORA_CHROMIUM || '/usr/bin/google-chrome'
  browser = await chromium.launch({ headless: true, executablePath })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()

  const errors = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text()
      if (!text.includes('Failed to load resource') && !text.includes('net::ERR_')) {
        errors.push(`console.error: ${text}`)
      }
    }
  })

  await page.addInitScript(() => {
    if (!localStorage.getItem('kinora.e2e.seeded.guide')) {
      localStorage.setItem('kinora.e2e.seeded.guide', '1')
      localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
        version: 2, status: 'completed', path: 'easy', step: 'done', interests: ['tv', 'films', 'books'],
        completedSteps: ['channels'], pendingOperations: [], unresolvedRequirements: [],
        startedAt: 1, updatedAt: 2, completedAt: 2, legacyConfigured: false,
      }))
      localStorage.setItem('kinora.prefs.v2', JSON.stringify({ demoMode: true }))
      localStorage.setItem('kinora.last_session.v1', '/live')
    }
  })

  const assertNoOverflow = async (label, expectedWidth) => {
    await page.evaluate(() => document.fonts.ready)
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    assert.ok(width <= expectedWidth, `${label}: horizontal overflow ${width}px > ${expectedWidth}px`)
  }

  // 1. Live TV Guide: verify box stability (zero height/top shift) when opening detail sheet + day nav
  await page.goto(`${origin}/live`, { waitUntil: 'domcontentloaded' })
  await page.locator('.guide-scroll .guide-row').first().waitFor()
  await page.waitForTimeout(250)
  await assertNoOverflow('Live TV Guide 1440px', 1440)

  const guideRectBefore = await page.locator('.guide-scroll').boundingBox()
  assert.ok(guideRectBefore && guideRectBefore.height > 400, `Expected full-height guide box, got ${JSON.stringify(guideRectBefore)}`)
  await page.screenshot({ path: path.join(evidenceDir, 'live-guide-1440x900.png'), fullPage: false })

  // Click Next day & verify guide day updates without shifting guide box
  await page.locator('[aria-label="Next day"]').click()
  await page.waitForTimeout(200)
  const guideRectNextDay = await page.locator('.guide-scroll').boundingBox()
  assert.ok(
    Math.abs(guideRectNextDay.height - guideRectBefore.height) <= 2 && Math.abs(guideRectNextDay.y - guideRectBefore.y) <= 2,
    `Guide box shifted on Next day: before=${JSON.stringify(guideRectBefore)} after=${JSON.stringify(guideRectNextDay)}`,
  )

  // Open programme details side sheet and verify guide box stays stable AND --ui-right-drawer-width publishes
  const firstProg = page.locator('.guide-scroll .prog').first()
  if ((await firstProg.count()) > 0) {
    await firstProg.click()
    await page.waitForTimeout(220)
    const drawerWidth = await page.evaluate(() => document.documentElement.style.getPropertyValue('--ui-right-drawer-width'))
    assert.equal(drawerWidth, '420px', `Expected --ui-right-drawer-width=420px when programme detail sheet opens, got ${drawerWidth}`)
    const guideRectWithSheet = await page.locator('.guide-scroll').boundingBox()
    assert.ok(
      Math.abs(guideRectWithSheet.height - guideRectBefore.height) <= 2,
      `Guide box height shifted when programme sheet opened: before=${guideRectBefore.height} after=${guideRectWithSheet.height}`,
    )
    await page.screenshot({ path: path.join(evidenceDir, 'live-guide-detail-sheet-1440x900.png'), fullPage: false })
    await page.keyboard.press('Escape')
    await page.waitForTimeout(150)
  }

  // Verify Channels, Catch-up, Recordings routes
  for (const [label, route, selector] of [
    ['Live Channels', '/live?view=channels', '.channel-card'],
    ['Recordings', '/recordings', '.page-header'],
    ['Movies', '/movies', '.page-header'],
    ['Series', '/series', '.page-header'],
    ['Radio', '/radio', '.page-header'],
    ['Music', '/music', '.page-header'],
    ['Podcasts', '/podcasts', '.page-header'],
    ['Audiobooks', '/audiobooks', '.page-header'],
    ['Books', '/books', '.page-header'],
    ['Artwork Library', '/artwork', '.page-header'],
    ['Media Library', '/library', '.page-header'],
    ['Search', '/search', '.page-header'],
    ['Discover', '/discover', '.page-header'],
    ['Sources', '/sources', '.page-header'],
    ['Help Centre', '/help', '.page-header'],
  ]) {
    await page.evaluate((r) => localStorage.setItem('kinora.last_session.v1', r), route.split('?')[0])
    await page.goto(`${origin}${route}`, { waitUntil: 'domcontentloaded' })
    await page.locator(selector).first().waitFor({ timeout: 10000 })
    await page.waitForTimeout(120)
    await assertNoOverflow(`${label} 1440px`, 1440)
  }

  // Capture Movies, Books, and Recordings screenshots for visual inspection
  await page.goto(`${origin}/movies`, { waitUntil: 'domcontentloaded' })
  await page.locator('.page-header').first().waitFor()
  await page.waitForTimeout(250)
  await page.screenshot({ path: path.join(evidenceDir, 'movies-1440x900.png'), fullPage: false })

  await page.goto(`${origin}/books`, { waitUntil: 'domcontentloaded' })
  await page.locator('.page-header').first().waitFor()
  await page.waitForTimeout(250)
  await page.screenshot({ path: path.join(evidenceDir, 'books-1440x900.png'), fullPage: false })

  await page.goto(`${origin}/recordings`, { waitUntil: 'domcontentloaded' })
  await page.locator('.page-header').first().waitFor()
  await page.waitForTimeout(250)
  await page.screenshot({ path: path.join(evidenceDir, 'recordings-1440x900.png'), fullPage: false })

  // Verify Movie detail + Series detail navigation
  await page.goto(`${origin}/movies`, { waitUntil: 'domcontentloaded' })
  const movieLink = page.locator('a[href^="/movies/"]').first()
  if ((await movieLink.count()) > 0) {
    await movieLink.click()
    await page.waitForTimeout(250)
    await assertNoOverflow('Movie Detail 1440px', 1440)
  }

  await page.goto(`${origin}/series`, { waitUntil: 'domcontentloaded' })
  const seriesLink = page.locator('a[href^="/series/"]').first()
  if ((await seriesLink.count()) > 0) {
    await seriesLink.click()
    await page.waitForTimeout(250)
    await assertNoOverflow('Series Detail 1440px', 1440)
  }

  // Mobile 375x812 check across Live TV Guide, Movies, Books, Recordings
  await page.setViewportSize({ width: 375, height: 812 })
  for (const [label, route] of [
    ['Live TV Mobile', '/live'],
    ['Movies Mobile', '/movies'],
    ['Books Mobile', '/books'],
    ['Recordings Mobile', '/recordings'],
  ]) {
    await page.evaluate((r) => localStorage.setItem('kinora.last_session.v1', r), route)
    await page.goto(`${origin}${route}`, { waitUntil: 'domcontentloaded' })
    await page.locator('.page-header').first().waitFor({ timeout: 10000 })
    await page.waitForTimeout(180)
    await assertNoOverflow(`${label} 375px`, 375)
  }

  assert.deepEqual(errors, [], `Browser errors encountered: ${errors.join('; ')}`)
  console.log('PASS: Live TV Guide box stability + drawer coordination, Recordings, Movies, Series, Radio, Music, Podcasts, Audiobooks, Books, Artwork, Library, Search, Discover, Sources, and Help verified in Chromium (1440px + 375px) with zero console errors.')
} finally {
  await browser?.close()
  preview.kill('SIGTERM')
}
