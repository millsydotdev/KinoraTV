#!/usr/bin/env node
/**
 * Opt-in Chromium regression check for Material Lab scenario round-tripping.
 * Run: node scripts/e2e/material-lab.browser.mjs
 * Uses local Playwright/Chromium from .kinora-browser-tools unless overridden.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import net from 'node:net'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const rawToolsRoot = process.env.KINORA_BROWSER_TOOLS || path.resolve(root, '../.kinora-browser-tools')
const toolsRoot = path.basename(rawToolsRoot) === 'node_modules' ? path.dirname(rawToolsRoot) : rawToolsRoot
const require = createRequire(path.join(toolsRoot, 'package.json'))
const chromiumBin = process.env.KINORA_CHROMIUM ? null : require('@sparticuz/chromium').default
const { chromium } = require('playwright-core')

const getPort = async () => new Promise((resolve, reject) => {
  const server = net.createServer()
  server.once('error', reject)
  server.listen(0, '127.0.0.1', () => {
    const { port: assignedPort } = server.address()
    server.close(() => resolve(assignedPort))
  })
})

const port = await getPort()
const baseURL = `http://127.0.0.1:${port}`
const tempDir = await mkdtemp(path.join(os.tmpdir(), 'kinora-material-lab-'))
let vite
let browser
const browserErrors = []

try {
  vite = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: root,
    stdio: 'ignore',
    env: { ...process.env, BROWSER: 'none' },
  })
  vite.once('error', (error) => browserErrors.push(`Vite process: ${error.message}`))

  let ready = false
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (vite.exitCode !== null) throw new Error(`Vite exited with code ${vite.exitCode}`)
    try {
      const response = await fetch(baseURL)
      if (response.ok) { ready = true; break }
    } catch {}
    await delay(250)
  }
  assert.equal(ready, true, 'Vite should serve the app on loopback')

  const executablePath = process.env.KINORA_CHROMIUM ?? await chromiumBin.executablePath()
  browser = await chromium.launch({ executablePath, args: chromiumBin?.args, headless: true })
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1000 } })
  await context.route('**/*', (route) => route.request().url().startsWith(baseURL) ? route.continue() : route.abort())
  const page = await context.newPage()
  page.on('pageerror', (error) => browserErrors.push(`pageerror: ${error.message}`))
  page.on('console', (message) => { if (message.type() === 'error') browserErrors.push(`console: ${message.text()}`) })

  await page.goto(`${baseURL}/dev/material-lab`, { waitUntil: 'networkidle' })
  await page.getByRole('heading', { name: 'Compare the same surface in different light' }).waitFor()

  const preferenceBefore = await page.evaluate(() => localStorage.getItem('kinora.prefs.v2'))
  assert.ok(await page.locator('[data-lab-variant="baseline"]').count() >= 2, 'Material Lab should render baseline comparison samples')
  assert.ok(await page.locator('[data-lab-variant="candidate"]').count() >= 2, 'Material Lab should render candidate comparison samples')

  await page.getByLabel('Test environment').selectOption('blue-hour-room')
  await page.getByLabel('Artwork color').selectOption('warn')
  await page.getByRole('button', { name: 'Pause environment motion' }).click()
  const reflectionLabel = page.locator('.ds-checkbox-wrapper').filter({ hasText: 'Reflection cue' }).locator('.ds-checkbox-label')
  await reflectionLabel.click()
  const thickness = page.locator('.material-lab-range').filter({ hasText: 'Surface thickness' }).locator('input[type="range"]')
  await thickness.press('End')
  const lightAngle = page.locator('.material-lab-range').filter({ hasText: 'Directional light' }).locator('input[type="range"]')
  await lightAngle.press('End')
  assert.equal(await thickness.inputValue(), '6')
  assert.equal(await lightAngle.inputValue(), '345')

  const downloadReady = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export scenario' }).click()
  const download = await downloadReady
  const exportedPath = path.join(tempDir, download.suggestedFilename())
  await download.saveAs(exportedPath)
  const exported = JSON.parse(await readFile(exportedPath, 'utf8'))
  assert.equal(exported.format, 'kinora-material-lab')
  assert.equal(exported.version, 1)
  assert.equal(exported.environment, 'blue-hour-room')
  assert.equal(exported.motion, false)
  assert.equal(exported.artTone, 'warn')
  assert.equal(exported.layers.reflection, false)
  assert.equal(exported.labOptics.thickness, 6)
  assert.equal(exported.labOptics.lightAngle, 345)

  // Deliberately diverge the preview, then prove importing restores only lab state.
  await page.getByLabel('Test environment').selectOption('graphite')
  await page.getByLabel('Artwork color').selectOption('accent')
  await page.getByRole('button', { name: 'Resume environment motion' }).click()
  await reflectionLabel.click()
  await thickness.press('Home')
  await page.locator('input[type="file"][accept="application/json,.json"]').setInputFiles(exportedPath)
  await page.getByRole('status').filter({ hasText: 'Scenario validated and restored in this preview.' }).waitFor()

  assert.equal(await page.getByLabel('Test environment').inputValue(), 'blue-hour-room')
  assert.equal(await page.getByLabel('Artwork color').inputValue(), 'warn')
  assert.equal(await page.getByRole('button', { name: 'Resume environment motion' }).getAttribute('aria-pressed'), 'false')
  assert.equal(await page.getByRole('checkbox', { name: 'Reflection cue' }).isChecked(), false)
  assert.equal(await thickness.inputValue(), '6')
  assert.equal(await lightAngle.inputValue(), '345')
  assert.equal(await page.locator('.material-lab-environment').getAttribute('data-art-tone'), 'warn')
  assert.equal(await page.evaluate(() => localStorage.getItem('kinora.prefs.v2')), preferenceBefore,
    'Export/import and lab-only controls must not mutate saved appearance preferences')
  assert.deepEqual(browserErrors, [], 'Material Lab browser run should have no console or page errors')

  console.log('PASS Material Lab scenario export/import restores lab-only settings without changing kinora.prefs.v2')
  console.log('Evidence: local Chromium, 1440×1000, two baseline/candidate pairs, env/motion/tone/layer/optics round-trip.')
} finally {
  await browser?.close()
  if (vite && vite.exitCode === null) {
    vite.kill('SIGTERM')
    await Promise.race([new Promise((resolve) => vite.once('exit', resolve)), delay(3000)])
    if (vite.exitCode === null) vite.kill('SIGKILL')
  }
  await rm(tempDir, { recursive: true, force: true })
}
