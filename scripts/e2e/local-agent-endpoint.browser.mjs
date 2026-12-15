import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
assert.equal(sha, process.env.KINORA_E2E_EXPECTED_SHA)
const origin = new URL(process.env.KINORA_E2E_ORIGIN)
assert.equal(origin.hostname, '127.0.0.1')
const index = await fetch(origin)
assert.ok(index.ok)
assert.deepEqual(Buffer.from(await index.arrayBuffer()), await readFile('dist/index.html'))
const tools = path.resolve(process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const { chromium } = await import(pathToFileURL(path.join(tools, 'playwright-core/index.mjs')))
const bin = process.env.KINORA_CHROMIUM ? null : (await import(pathToFileURL(path.join(tools, '@sparticuz/chromium/build/esm/index.js')))).default
const browser = await chromium.launch({ headless: true, args: bin?.args.filter(arg => arg !== '--single-process'), executablePath: process.env.KINORA_CHROMIUM ?? await bin.executablePath() })
try {
  for (const width of [1440, 390]) {
    const touch = width === 390
    const context = await browser.newContext({ viewport: { width, height: touch ? 844 : 900 }, hasTouch: touch, serviceWorkers: 'block' })
    try {
      const providerTraffic = []
      await context.route('**/*', route => {
        const request = route.request()
        if (request.method() !== 'GET' && request.method() !== 'HEAD') providerTraffic.push(request.method())
        return new URL(request.url()).origin === origin.origin ? route.continue() : route.abort()
      })
      await context.addInitScript(() => {
        if (localStorage.getItem('kinora.version.v1')) return
        localStorage.setItem('kinora.version.v1', '0.6.2')
        localStorage.setItem('kinora.onboarding.v2', JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
        localStorage.setItem('kinora.whats_new_seen.v2.default', JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
      })
      const page = await context.newPage()
      page.setDefaultTimeout(7500)
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      await page.goto(new URL('/settings/data?highlight=set-ai-voice-services', origin).href)
      const row = page.locator('#set-ai-voice-services')
      await row.getByLabel('External AI provider').selectOption('local-ollama')
      const invoke = row.getByRole('button', { name: 'Execute', exact: true })
      const command = row.getByRole('textbox', { name: 'Type a Kinora command' })
      const blocked = 'http://127.0.0.1:11434'
      const available = 'https://ollama.example/v1'
      if (process.env.KINORA_206_BASELINE === '1') {
        await row.getByPlaceholder('Endpoint URL (e.g. http://127.0.0.1:11434)').waitFor()
        console.log(JSON.stringify({ sha, width, staleHttpPlaceholder: true }))
        continue
      }
      const endpoint = row.getByLabel('External AI endpoint', { exact: true })
      await endpoint.fill(blocked)
      const guidance = row.locator('#external-ai-endpoint-help')
      await guidance.getByText(/does not send commands to HTTP endpoints/).waitFor()
      assert.equal(await endpoint.getAttribute('aria-invalid'), 'true')
      assert.equal(await endpoint.getAttribute('aria-describedby'), 'external-ai-endpoint-help')
      await command.fill('make me a cup of tea')
      await (touch ? invoke.tap() : command.press('Enter'))
      await row.getByText(/Last result: External provider not used/).waitFor()
      assert.deepEqual(providerTraffic, [])
      await endpoint.fill(available)
      await guidance.getByText(/valid address alone does not confirm a connection/).waitFor()
      assert.equal(await endpoint.getAttribute('aria-invalid'), 'false')
      await endpoint.fill(blocked)
      await page.reload({ waitUntil: 'domcontentloaded' })
      assert.equal(await endpoint.inputValue(), blocked)
      assert.equal(await endpoint.getAttribute('aria-invalid'), 'true')
      await command.fill('open guide')
      await (touch ? invoke.tap() : command.press('Enter'))
      await page.waitForURL(url => url.pathname === '/live')
      assert.deepEqual(providerTraffic, [])
      assert.deepEqual(errors, [])
      console.log(JSON.stringify({ sha, width, touch, noHttpDispatch: true, builtInGuideCommand: true, honestHttpsGuidance: true, persistedWarning: true }))
    } finally { await context.close() }
  }
} finally { await browser.close() }
