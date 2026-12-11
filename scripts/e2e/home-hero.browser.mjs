#!/usr/bin/env node
// Run after npm run build with the same optional browser tools as the other E2E checks.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const modules = path.resolve(root, process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const browserRequire = createRequire(existsSync(modules) ? path.join(modules, '..', 'package.json') : import.meta.url)
const { chromium } = browserRequire('playwright-core')
const chromiumModule = process.env.KINORA_CHROMIUM ? undefined : browserRequire('@sparticuz/chromium')
const bin = chromiumModule?.default ?? chromiumModule
const port = Number(process.env.KINORA_E2E_PORT ?? 4190)
const origin = `http://127.0.0.1:${port}`
const evidence = process.env.KINORA_E2E_EVIDENCE_DIR

assert.ok(existsSync(path.join(root, 'dist/index.html')), 'Run npm run build first')
const preview = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] })
let browser
try {
  for (let attempt = 0; ; attempt += 1) {
    if (preview.exitCode !== null || attempt === 80) throw new Error('Production preview did not start')
    if (await fetch(origin).then((response) => response.ok, () => false)) break
    await delay(125)
  }
  browser = await chromium.launch({ args: bin?.args, executablePath: process.env.KINORA_CHROMIUM ?? await bin.executablePath(), headless: true })
  for (const theme of ['dark', 'light']) {
    for (const [width, height] of [[375, 812], [1024, 768], [1440, 900]]) {
      const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce', serviceWorkers: 'block' })
      page.setDefaultTimeout(8000)
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
      await page.addInitScript((value) => {
        localStorage.setItem('kinora.prefs.v2', JSON.stringify({ theme: value, demoMode: true }))
        localStorage.setItem('kinora.onboarding.v2', JSON.stringify({ version: 2, status: 'completed' }))
      }, theme)

      await page.goto(origin, { waitUntil: 'domcontentloaded' })
      const hero = page.locator('.home-hero-cinematic')
      await hero.getByRole('heading', { level: 1, name: 'Low Orbit' }).waitFor()
      const stage = hero.locator('.home-hero-cinematic-stage')
      const decorativeBadge = stage.locator('.home-hero-stage-status')
      const hasVisibleBadge = await decorativeBadge.isVisible()
      assert.equal(hasVisibleBadge, width > 760, `${width}px ${theme}: fallback medallion must not sit under foreground metadata`)
      assert.equal(await stage.getAttribute('aria-hidden'), 'true', 'The duplicate title/status is decorative at every width')
      assert.equal(await page.locator('html').getAttribute('data-theme'), theme)
      const action = hero.getByRole('link', { name: 'View title' })
      await action.focus()
      await page.keyboard.press('Shift+Tab')
      await page.keyboard.press('Tab')
      assert.equal(await action.evaluate((link) => document.activeElement === link && link.matches(':focus-visible') && getComputedStyle(link).outlineStyle !== 'none'), true, 'The foreground action remains keyboard-reachable with visible focus')
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, 'Home overflows the viewport')
      assert.deepEqual(errors, [], 'Unexpected browser exceptions')
      if (evidence) {
        mkdirSync(evidence, { recursive: true })
        await page.screenshot({ path: path.join(evidence, `home-hero-${theme}-${width}.png`), animations: 'disabled' })
      }
      // KQA-008: the modal Home drawer must keep real keyboard focus inside.
      const openHub = page.getByRole('button', { name: 'Open Live & Library panel' })
      await openHub.focus()
      await page.keyboard.press('Enter')
      const hub = page.getByRole('dialog', { name: 'Live TV and Library' })
      await hub.getByRole('button', { name: 'Close panel' }).waitFor()
      await page.waitForFunction(() => document.activeElement?.classList.contains('home-side-hub-collapse-btn'))
      for (const key of ['Tab', 'Shift+Tab']) {
        for (let step = 0; step < 20; step += 1) {
          await page.keyboard.press(key)
          assert.equal(await hub.evaluate((panel) => panel.contains(document.activeElement)), true)
        }
      }
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => document.activeElement?.classList.contains('header-hub-toggle-btn'))
      // KQA-011: arrow navigation selects and focuses the active slide dot.
      const slideTabs = page.getByRole('tablist', { name: 'Hero slides' }).getByRole('tab')
      await slideTabs.first().focus()
      await page.keyboard.press('ArrowRight')
      assert.equal(await slideTabs.nth(1).getAttribute('aria-selected'), 'true')
      assert.equal(await slideTabs.nth(1).evaluate((tab) => tab === document.activeElement), true)
      assert.equal(await slideTabs.first().getAttribute('tabindex'), '-1')
      await page.keyboard.press('End')
      assert.equal(await slideTabs.last().getAttribute('aria-selected'), 'true')
      await page.keyboard.press('ArrowRight')
      assert.equal(await slideTabs.first().getAttribute('aria-selected'), 'true')
      await page.keyboard.press('ArrowLeft')
      assert.equal(await slideTabs.last().getAttribute('aria-selected'), 'true')
      await page.keyboard.press('Home')
      assert.equal(await slideTabs.first().getAttribute('aria-selected'), 'true')
      await page.close()
      console.log(`PASS: ${width}x${height} ${theme} Home hero, badge, overflow and keyboard focus`)
    }
  }
} finally {
  await browser?.close()
  preview.kill('SIGTERM')
}
