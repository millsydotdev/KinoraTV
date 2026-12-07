#!/usr/bin/env node
// After npm run build, run with the local browser tooling used by guided-tour.browser.mjs.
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
const port = Number(process.env.KINORA_E2E_PORT ?? 4191)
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
  for (const [width, height, mode] of [[320, 640, 'desktop'], [375, 812, 'desktop'], [568, 320, 'desktop'], [834, 1112, 'desktop'], [1920, 1080, 'tv']]) {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce', serviceWorkers: 'block' })
    page.setDefaultTimeout(8000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    await page.addInitScript((viewMode) => {
      if (!localStorage.getItem('kinora.prefs.v2')) localStorage.setItem('kinora.prefs.v2', JSON.stringify({ viewMode, textSize: 'large' }))
    }, mode)
    const assertWidth = async (surface) => {
      await page.evaluate(() => document.fonts.ready)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, `${surface} horizontal overflow at ${width}px`)
    }

    await page.goto(`${origin}/setup`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { level: 1, name: mode === 'tv' ? 'Your personal media center, your way' : 'Welcome to Kinora' }).waitFor()
    await assertWidth('Welcome')
    const advanced = page.getByRole('button', { name: /^Advanced Setup/ })
    await advanced.focus()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    assert.equal(await advanced.evaluate((button) => button.matches(':focus-visible') && getComputedStyle(button).outlineStyle !== 'none'), true)
    await page.keyboard.press('Enter')
    const heading = page.getByText('Spatial Configuration Studio', { exact: true })
    await heading.waitFor()
    await assertWidth('Studio')
    const typography = await page.locator('.setup-studio').evaluate((studio) => {
      const textRects = (element) => {
        const text = document.createRange()
        text.selectNodeContents(element)
        return [...text.getClientRects()]
      }
      const back = studio.querySelector('.setup-studio-footer .btn-secondary')
      const backBox = back.getBoundingClientRect()
      const backFits = textRects(back).every((text) => text.left >= backBox.left && text.right <= backBox.right)
      const labelFits = [...studio.querySelectorAll('.setup-studio-interests .setup-interest')].every((row) => {
        const labels = textRects(row.querySelector('.setup-interest-label'))
        const summaries = textRects(row.querySelector('small'))
        return labels.every((label) => summaries.every((summary) =>
          label.right <= summary.left || summary.right <= label.left ||
          label.bottom <= summary.top || summary.bottom <= label.top,
        ))
      })
      return { backFits, labelFits }
    })
    assert.deepEqual(typography, { backFits: true, labelFits: true }, 'Studio typography collides at large text')
    const leave = page.getByRole('button', { name: 'Save and leave', exact: true })
    await leave.press('Enter')
    await page.waitForURL((url) => url.pathname === '/')
    const record = await page.evaluate(() => JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? 'null'))
    assert.equal(record?.status, 'paused')
    assert.equal(record?.step, 'advanced')
    await page.goto(`${origin}/setup`, { waitUntil: 'domcontentloaded' })
    await heading.waitFor()
    await assertWidth('Resumed Studio')
    assert.deepEqual(errors, [], 'Unexpected browser exceptions')
    if (evidence) {
      mkdirSync(evidence, { recursive: true })
      await page.screenshot({ path: path.join(evidence, `setup-studio-${mode}-${width}.png`), animations: 'disabled' })
    }
    await page.close()
    console.log(`PASS: ${width}x${height} ${mode} Welcome and keyboard Studio pause/resume with no page overflow`)
  }
} finally {
  await browser?.close()
  preview.kill('SIGTERM')
}
