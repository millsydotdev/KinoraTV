#!/usr/bin/env node
// Opt-in local Chromium E2E for the local-book import -> read -> bookshelf resume journey.
// Uses the workspace's preinstalled browser tools; does not add app dependencies or contact external services.
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import path from 'node:path'

const root = process.cwd()
const browserModules = path.resolve(process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const port = Number(process.env.KINORA_E2E_PORT ?? 4177)
const baseUrl = `http://127.0.0.1:${port}`
const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
  cwd: root,
  stdio: 'ignore',
})

let browser
try {
  const { chromium: playwright } = await import(pathToFileURL(path.join(browserModules, 'playwright-core/index.mjs')))
  const chromium = process.env.KINORA_CHROMIUM
    ? null
    : (await import(pathToFileURL(path.join(browserModules, '@sparticuz/chromium/build/index.js')))).default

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

  browser = await playwright.launch({
    args: chromium?.args,
    executablePath: process.env.KINORA_CHROMIUM ?? await chromium.executablePath(),
    headless: true,
  })
  const page = await browser.newPage()
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(`${baseUrl}/books`, { waitUntil: 'domcontentloaded' })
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
  await page.keyboard.press('ArrowRight')
  await reader.getByRole('heading', { name: 'Chapter 2' }).waitFor()

  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('kinora.bookshelf.v1.default') ?? '[]'))
  if (!saved.some((entry) => entry.title === 'browser e2e fixture' && entry.format === 'txt')) {
    throw new Error('Imported text book was not persisted to the active profile bookshelf')
  }

  await reader.getByRole('button', { name: 'Close reader' }).click()
  await page.getByRole('button', { name: 'browser e2e fixture (TXT)' }).click()
  await page.getByRole('dialog', { name: 'Reading: browser e2e fixture' }).getByRole('heading', { name: 'Chapter 2' }).waitFor()
  if (errors.length) throw new Error(`Browser console exceptions: ${errors.join('; ')}`)

  process.stdout.write('PASS: local text book imported, read, persisted, and reopened in Chromium.\n')
} finally {
  await browser?.close()
  vite.kill('SIGTERM')
}
