// Real Chromium visual and layout proof for Kinora's UI State Manager and Floating Widget System:
// 1. Live TV Guide box stays 100% stationary when the floating PiP player appears (zero shrink/jump).
// 2. Floating PiP supports 4-corner placement, compact/standard sizing, and atomic localStorage persistence.
// 3. Opening a right-hand drawer shifts right-corner PiP left without overlapping the drawer or shrinking the Guide.
// 4. Rapid/identical channel-switch notifications deduplicate cleanly (zero stacked duplicate toast pills).
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const distDir = path.join(repoRoot, 'dist')
if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  throw new Error('Build dist/ first (npm run build) before running ui-widget-system.browser.mjs')
}

const toolsDir = path.resolve(repoRoot, process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const require = createRequire(fs.existsSync(toolsDir) ? path.join(toolsDir, '..', 'package.json') : import.meta.url)
const { chromium } = require('playwright-core')

const evidenceDir = path.join(repoRoot, '.local', 'v0.6.2-browser-evidence')
fs.mkdirSync(evidenceDir, { recursive: true })

const port = 4480 + Math.floor(Math.random() * 200)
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

  await page.addInitScript(() => {
    if (!localStorage.getItem('kinora.e2e.seeded.widgets')) {
      localStorage.setItem('kinora.e2e.seeded.widgets', '1')
      localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
        version: 2, status: 'completed', path: 'easy', step: 'done', interests: ['tv', 'films'],
        completedSteps: ['channels'], pendingOperations: [], unresolvedRequirements: [],
        startedAt: 1, updatedAt: 2, completedAt: 2, legacyConfigured: false,
      }))
      localStorage.setItem('kinora.prefs.v2', JSON.stringify({ demoMode: false, viewMode: 'desktop' }))
      localStorage.setItem('kinora.last_session.v1', '/live')
    }

    const now = Date.now()
    const baseChannels = Array.from({ length: 12 }, (_, idx) => {
      const num = idx + 1
      return {
        key: `ch-${num}`,
        tvgId: `widget.ch.${num}`,
        name: `Studio Channel ${num}`,
        group: num <= 6 ? 'News' : 'Cinema',
        chno: num,
        logo: null,
        language: null,
        country: null,
        streamUrl: `https://example.com/live/studio-${num}.m3u8`,
        streamDisplay: `https://example.com/live/studio-${num}.m3u8`,
      }
    })

    let nextSession = 1
    window.isTauri = true
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} }
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd) => {
        if (cmd === 'load_sources') {
          return {
            sources: [
              {
                id: 'pl-widget-demo',
                name: 'Widget Test Playlist',
                origin: 'url',
                url: 'https://example.com/widget-demo.m3u',
                label: 'https://example.com/widget-demo.m3u',
                addedAt: now - 60_000,
                lastSuccess: now - 10_000,
                skipped: 0,
                duplicates: 0,
                channels: baseChannels.map(({ key, tvgId, name, group, chno }) => ({
                  key, tvgId, name, group, chno, logo: null,
                })),
              },
            ],
            guides: [],
            mappings: [],
            xtreamSources: [],
            notice: null,
          }
        }
        if (cmd === 'fetch_playlist') {
          return {
            channels: baseChannels,
            skipped: 0,
            duplicates: 0,
            warnings: [],
            host: 'example.com',
          }
        }
        if (cmd === 'save_sources' || cmd === 'close_stream' || cmd === 'fetch_channel_logo') {
          return null
        }
        if (cmd === 'open_stream') {
          return {
            session: nextSession++,
            url: 'kstream://localhost/0123456789abcdef0123456789abcdef',
            format: 'hls',
          }
        }
        if (cmd === 'app_info') {
          return {
            version: '0.6.2',
            os: 'linux',
            arch: 'x86_64',
            tauriVersion: '2.0.0',
          }
        }
        if (cmd === 'guide_channels' || cmd === 'guide_programmes' || cmd === 'guide_match') {
          return []
        }
        if (cmd === 'list_recordings' || cmd === 'list_downloads' || cmd === 'list_local_media' || cmd === 'dvr_list_series_rules') {
          return []
        }
        return null
      },
      transformCallback: () => 0,
      convertFileSrc: (p) => p,
    }
  })

  await page.goto(`${origin}/live`, { waitUntil: 'domcontentloaded' })
  try {
    await page.locator('.guide-scroll .guide-row').first().waitFor({ timeout: 8000 })
  } catch (err) {
    const diag = await page.evaluate(() => ({
      href: location.href,
      text: document.body.innerText.slice(0, 600),
      htmlLen: document.body.innerHTML.length,
    }))
    console.error('DIAG:', JSON.stringify(diag), 'ERRORS:', errors)
    throw err
  }
  await page.waitForTimeout(350)

  const guideBefore = await page.locator('.guide-scroll').boundingBox()
  assert.ok(guideBefore && guideBefore.height > 400, `Expected full-height Guide box, got ${JSON.stringify(guideBefore)}`)

  // Click the first channel cell to launch the floating PiP player over Live TV
  await page.locator('.guide-scroll .guide-row .guide-channel-tune').first().click()
  const pip = page.locator('.pip-dock-container.is-docked')
  await pip.waitFor({ timeout: 10000 })
  await page.waitForTimeout(300)

  const guideWithPip = await page.locator('.guide-scroll').boundingBox()
  assert.ok(
    Math.abs(guideWithPip.height - guideBefore.height) <= 1 && Math.abs(guideWithPip.y - guideBefore.y) <= 1,
    `Guide box shifted when floating PiP appeared! before=${JSON.stringify(guideBefore)} after=${JSON.stringify(guideWithPip)}`,
  )

  const pipStandardBox = await pip.boundingBox()
  assert.ok(pipStandardBox && pipStandardBox.width >= 340, `Expected standard PiP width >= 340px, got ${JSON.stringify(pipStandardBox)}`)
  assert.equal(await pip.getAttribute('data-corner'), 'bottom-right')
  assert.equal(await pip.getAttribute('data-size'), 'standard')
  await page.screenshot({ path: path.join(evidenceDir, 'ui-widget-live-pip-standard-1440.png'), fullPage: false })

  // Hover PiP and test compact size + corner cycling across all four quadrants
  await pip.hover()
  await page.locator('[aria-label="Use compact player size"]').click()
  await page.waitForTimeout(260)
  assert.equal(await pip.getAttribute('data-size'), 'compact')
  const pipCompactBox = await pip.boundingBox()
  assert.ok(pipCompactBox && pipCompactBox.width <= 285, `Expected compact PiP width <= 285px, got ${JSON.stringify(pipCompactBox)}`)

  await pip.hover()
  await page.locator('[aria-label="Move player corner"]').click()
  await page.waitForTimeout(280)
  assert.equal(await pip.getAttribute('data-corner'), 'bottom-left')
  const pipBottomLeftBox = await pip.boundingBox()
  assert.ok(pipBottomLeftBox.x < 400, `Expected bottom-left PiP near left edge, got x=${pipBottomLeftBox.x}`)
  await page.screenshot({ path: path.join(evidenceDir, 'ui-widget-live-pip-compact-left-1440.png'), fullPage: false })

  // Verify atomic localStorage persistence of both corner and size
  const savedWidgetPrefs = await page.evaluate(() => JSON.parse(localStorage.getItem('kinora.ui.widgets.v1') || '{}'))
  assert.equal(savedWidgetPrefs?.corners?.['pip-player'], 'bottom-left')
  assert.equal(savedWidgetPrefs?.sizes?.['pip-player'], 'compact')

  // Cycle remaining corners back to bottom-right and verify Guide stays stationary throughout
  for (const expectedCorner of ['top-left', 'top-right', 'bottom-right']) {
    await pip.hover()
    await page.locator('[aria-label="Move player corner"]').click()
    await page.waitForTimeout(260)
    assert.equal(await pip.getAttribute('data-corner'), expectedCorner)
    const guideNow = await page.locator('.guide-scroll').boundingBox()
    assert.ok(
      Math.abs(guideNow.height - guideBefore.height) <= 1 && Math.abs(guideNow.y - guideBefore.y) <= 1,
      `Guide box shifted when PiP moved to ${expectedCorner}`,
    )
  }

  // Restore standard size, then open Notifications right-hand drawer and prove automatic clearance
  await pip.hover()
  await page.locator('[aria-label="Use standard player size"]').click()
  await page.waitForTimeout(260)
  const pipBeforeDrawer = await pip.boundingBox()

  await page.locator('.header-notif-btn').first().click()
  const notifDrawer = page.locator('.ds-notif-drawer')
  await notifDrawer.waitFor({ timeout: 5000 })
  await page.waitForTimeout(280)

  const drawerBox = await notifDrawer.boundingBox()
  const pipWithDrawer = await pip.boundingBox()
  const guideWithDrawer = await page.locator('.guide-scroll').boundingBox()
  assert.ok(pipWithDrawer.x + pipWithDrawer.width <= drawerBox.x + 2, `PiP overlapped open right drawer: pip=${JSON.stringify(pipWithDrawer)} drawer=${JSON.stringify(drawerBox)}`)
  assert.ok(pipWithDrawer.x < pipBeforeDrawer.x - 100, `Expected PiP to shift left for right drawer clearance`)
  assert.ok(
    Math.abs(guideWithDrawer.height - guideBefore.height) <= 1,
    `Guide box height shifted when right drawer + PiP were both open`,
  )
  await page.screenshot({ path: path.join(evidenceDir, 'ui-widget-live-pip-drawer-clearance-1440.png'), fullPage: false })

  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)

  // Verify duplicate channel-switch toasts never stack (press PageDown twice rapidly)
  await page.locator('.guide-scroll').click({ position: { x: 24, y: 24 } })
  await page.keyboard.press('PageDown')
  await page.keyboard.press('PageDown')
  await page.waitForTimeout(120)
  const toastCount = await page.locator('.toast, .ds-toast').count()
  assert.ok(toastCount <= 1, `Expected at most 1 channel-switch toast pill, saw ${toastCount}`)

  assert.deepEqual(errors, [], `Page errors encountered: ${errors.join('; ')}`)
  console.log('PASS: UI State Manager & Floating Widget System verified in Chromium (zero Guide box jump, 4-corner placement, compact/standard sizing + persistence, right-drawer clearance, and zero duplicate toast stacking).')
} finally {
  await browser?.close()
  preview.kill('SIGTERM')
}
