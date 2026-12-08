#!/usr/bin/env node
// Real-browser verification for Appearance Studio ("Operate"), Spatial Glass,
// Home/Sidebar layouts, and Onboarding 01J/01K journeys with before/after captures.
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
const port = Number(process.env.KINORA_E2E_PORT ?? 4195)
const origin = `http://127.0.0.1:${port}`
const evidenceDir = process.env.KINORA_E2E_EVIDENCE_DIR
  ? path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
  : path.join(root, '.local/v0.6.2-browser-evidence')

assert.ok(existsSync(path.join(root, 'dist/index.html')), 'Run npm run build first')
mkdirSync(evidenceDir, { recursive: true })

const preview = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
  cwd: root,
  stdio: ['ignore', 'ignore', 'inherit'],
})

let browser
try {
  for (let attempt = 0; ; attempt += 1) {
    if (preview.exitCode !== null || attempt === 80) throw new Error('Production preview did not start')
    if (await fetch(origin).then((response) => response.ok, () => false)) break
    await delay(125)
  }

  browser = await chromium.launch({
    args: bin?.args,
    executablePath: process.env.KINORA_CHROMIUM ?? await bin.executablePath(),
    headless: true,
  })

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
  const page = await context.newPage()
  page.setDefaultTimeout(10_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`)
  })
  await page.route('**/*', (route) => (new URL(route.request().url()).origin === origin ? route.continue() : route.abort()))

  // Seed completed onboarding + sample content so we inspect Home and Appearance directly
  await page.addInitScript(() => {
    if (!localStorage.getItem('kinora.e2e.seeded')) {
      localStorage.setItem('kinora.e2e.seeded', '1')
      localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
        version: 2, status: 'completed', path: 'easy', step: 'done', interests: ['tv', 'films', 'books'],
        completedSteps: ['channels'], pendingOperations: [], unresolvedRequirements: [],
        startedAt: 1, updatedAt: 2, completedAt: 2, legacyConfigured: false,
      }))
      localStorage.setItem('kinora.prefs.v2', JSON.stringify({ demoMode: true }))
      localStorage.setItem('kinora.profiles.v1', JSON.stringify([
        { id: 'default', name: 'Robert', avatarColor: '#e50d24', avatarIcon: 'user', isKids: false, createdAt: 1 },
        { id: 'guest-profile', name: 'Guest', avatarColor: '#0b7d74', avatarIcon: 'sparkles', isKids: false, createdAt: 2 },
      ]))
      localStorage.setItem('kinora.active_profile.v1', 'default')
    }
  })

  const assertNoOverflow = async (label, expectedWidth) => {
    await page.evaluate(() => document.fonts.ready)
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    assert.ok(width <= expectedWidth, `${label}: horizontal overflow ${width}px > ${expectedWidth}px`)
  }

  // 1. Appearance Studio ("Operate"): BEFORE -> LIVE PREVIEW -> REVERT -> SAVE & DUPLICATE -> APPLY -> RELOAD -> PROFILE ISOLATION
  await page.goto(`${origin}/settings/appearance`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('heading', { name: 'Live Spatial Studio Stage' }).waitFor()
  await assertNoOverflow('Appearance Studio 1440px before', 1440)
  await page.screenshot({ path: path.join(evidenceDir, 'appearance-before-spatial-1440x900.png'), fullPage: false })

  const beforeStyle = await page.evaluate(() => document.documentElement.dataset.materialStyle)
  assert.equal(beforeStyle, 'optical', 'Initial Appearance Studio should render Spatial Glass optical style')

  // Switch Live Studio Stage backdrop to Warm Room and preview Kinora Classic
  await page.getByRole('button', { name: 'Warm Room', exact: true }).click()
  await page.locator('.appearance-product-preset.is-classic').click()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.materialStyle), 'solid', 'Live preview must switch DOM materialStyle to solid immediately')
  await page.getByText('Preview has unapplied changes').waitFor()
  const savedBeforeApply = await page.evaluate(() => JSON.parse(localStorage.getItem('kinora.prefs.v2') || '{}').material?.preset)
  assert.notEqual(savedBeforeApply, 'matte', 'Unsaved preview must not overwrite saved profile preferences')
  await page.screenshot({ path: path.join(evidenceDir, 'appearance-preview-classic-1440x900.png'), fullPage: false })

  // Revert preview -> verify DOM returns to optical
  await page.locator('.appearance-draft-bar').getByRole('button', { name: 'Discard preview', exact: true }).click()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.materialStyle), 'optical', 'Discard preview must restore saved Spatial Glass style')

  // Open Fine-tune, select Light theme + Teal accent, save My Look, duplicate it, then Apply
  await page.locator('.appearance-customize > summary').click()
  await page.getByRole('radio', { name: /Light Daylight/i }).click()
  await page.getByRole('radio', { name: 'Accent teal' }).click()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light', 'Live preview must apply light theme immediately')
  await page.getByLabel('Name this look').fill('Daylight Studio')
  await page.getByRole('button', { name: 'Save look', exact: true }).click()
  await page.getByText('Daylight Studio').first().waitFor()
  await page.getByRole('button', { name: 'Duplicate', exact: true }).first().click()
  await page.getByText('Daylight Studio (Copy)').first().waitFor()

  await page.locator('.appearance-draft-bar').getByRole('button', { name: 'Apply changes', exact: true }).click()
  await page.waitForTimeout(220)
  await page.screenshot({ path: path.join(evidenceDir, 'appearance-after-light-applied-1440x900.png'), fullPage: false })

  // Reload and confirm profile-scoped persistence
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('heading', { name: 'Live Spatial Studio Stage' }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light', 'Applied Light theme must persist after reload')
  await page.getByText('Daylight Studio (Copy)').first().waitFor()

  // Switch to Guest profile and confirm Guest keeps its own default Dark Spatial Glass & empty My Looks
  await page.evaluate(() => {
    localStorage.setItem('kinora.active_profile.v1', 'guest-profile')
  })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('heading', { name: 'Live Spatial Studio Stage' }).waitFor()
  assert.notEqual(await page.evaluate(() => document.documentElement.dataset.theme), 'light', 'Second profile must remain isolated from first profile theme')
  assert.equal(await page.getByText('Daylight Studio (Copy)').count(), 0, 'Saved My Looks must stay profile-scoped')

  // Switch back to Robert and restore Spatial Glass Dark for shell captures
  await page.evaluate(() => {
    localStorage.setItem('kinora.active_profile.v1', 'default')
  })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('.appearance-draft-bar').getByRole('button', { name: 'Reset to defaults', exact: true }).click()
  await page.locator('.appearance-draft-bar').getByRole('button', { name: 'Apply changes', exact: true }).click()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.materialStyle), 'optical')

  // 2. Home & Sidebar desktop (1440x900), compact (1024x768), mobile (375x812), narrow (320x568)
  await page.locator('.sidebar').getByRole('link', { name: 'Home', exact: true }).click()
  await page.locator('.home-hero-main-title').first().waitFor()
  await page.waitForTimeout(200)
  await assertNoOverflow('Home 1440px', 1440)
  await page.screenshot({ path: path.join(evidenceDir, 'home-desktop-1440x900.png'), fullPage: false })

  // Collapse sidebar and open nested flyout
  await page.locator('.sidebar-collapse-btn').click()
  await page.locator('.sidebar.is-collapsed').waitFor()
  await page.locator('.sidebar.is-collapsed button[data-tour="nav-group-live"]').click()
  await page.locator('.sidebar-flyout').waitFor()
  await page.screenshot({ path: path.join(evidenceDir, 'home-sidebar-flyout-1440x900.png'), fullPage: false })
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.sidebar-flyout').count(), 0, 'Escape must dismiss sidebar flyout')
  await page.locator('.sidebar-collapse-btn').click()

  // Compact 1024x768
  await page.setViewportSize({ width: 1024, height: 768 })
  await assertNoOverflow('Home 1024px', 1024)

  // Mobile 375x812 + mobile drawer open/close
  await page.setViewportSize({ width: 375, height: 812 })
  await page.waitForTimeout(300)
  await assertNoOverflow('Home 375px', 375)
  await page.screenshot({ path: path.join(evidenceDir, 'home-mobile-375x812.png'), fullPage: false })
  await page.locator('[data-tour="nav-toggle"]').click()
  await page.locator('.sidebar.is-open').waitFor()
  await page.screenshot({ path: path.join(evidenceDir, 'home-mobile-drawer-375x812.png'), fullPage: false })
  await page.locator('.sidebar-mobile-close').click()

  // Mobile Appearance Studio 375x812
  await page.goto(`${origin}/settings/appearance`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('heading', { name: 'Live Spatial Studio Stage' }).waitFor()
  await assertNoOverflow('Appearance Studio 375px', 375)
  await page.screenshot({ path: path.join(evidenceDir, 'appearance-mobile-375x812.png'), fullPage: false })

  // Narrow 320px Home
  await page.setViewportSize({ width: 320, height: 568 })
  await page.evaluate(() => localStorage.setItem('kinora.last_session.v1', '/'))
  await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded' })
  await page.locator('.home-hero-main-title').first().waitFor()
  await assertNoOverflow('Home 320px', 320)

  // 3. Onboarding 01J (Make Kinora Yours) and 01K (Devices and Controls) at 1440x900
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(() => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'in_progress', path: 'advanced', step: 'appearance', interests: [],
      completedSteps: [], pendingOperations: [], unresolvedRequirements: [],
      startedAt: 1, updatedAt: 2, completedAt: null, legacyConfigured: false,
    }))
  })
  await page.goto(`${origin}/setup`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('heading', { level: 1, name: 'Make Kinora yours' }).waitFor()
  await assertNoOverflow('Onboarding 01J 1440px', 1440)
  await page.screenshot({ path: path.join(evidenceDir, 'onboarding-make-kinora-yours-1440x900.png'), fullPage: false })

  await page.getByRole('button', { name: /Kinora Classic/i }).click()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.materialStyle), 'solid')
  await page.getByRole('button', { name: 'Revert preview', exact: true }).click()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.materialStyle), 'optical')

  // Jump to Devices & Controls (01K)
  await page.evaluate(() => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'in_progress', path: 'advanced', step: 'devices', interests: [],
      completedSteps: [], pendingOperations: [], unresolvedRequirements: [],
      startedAt: 1, updatedAt: 3, completedAt: null, legacyConfigured: false,
    }))
  })
  await page.goto(`${origin}/setup`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('heading', { level: 1, name: 'Devices and controls' }).waitFor()
  await assertNoOverflow('Onboarding 01K 1440px', 1440)
  await page.screenshot({ path: path.join(evidenceDir, 'onboarding-devices-01k-1440x900.png'), fullPage: false })

  assert.deepEqual(errors, [], `Browser errors encountered: ${errors.join('; ')}`)
  console.log('PASS: Appearance Studio (preview/revert/duplicate/apply/reload/profile-isolation), Home/Sidebar (1440/1024/375/320 + flyout + drawer), and Onboarding 01J/01K verified in Chromium with zero console errors.')
} finally {
  await browser?.close()
  preview.kill('SIGTERM')
}
