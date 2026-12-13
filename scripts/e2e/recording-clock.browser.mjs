#!/usr/bin/env node
// Exact compiled-app replay: recording dates use the user's Guide clock, with true DST distinction.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const modules = path.resolve(root, process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const require = existsSync(modules) ? createRequire(path.join(modules, '..', 'package.json')) : createRequire(import.meta.url)
const { chromium } = require('playwright-core')
const module = process.env.KINORA_CHROMIUM ? undefined : require('@sparticuz/chromium')
const browserBin = module?.default ?? module
const origin = new URL(process.env.KINORA_E2E_ORIGIN ?? 'http://127.0.0.1:4173').origin
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const wanted = Number(process.env.KINORA_092_WIDTH ?? 0)
const sizes = [[1440,900],[390,844]].filter(([w]) => wanted === 0 || wanted === w)
assert.ok(sizes.length)
const red = process.env.KINORA_092_OBSERVE_OLD_RECORDING_CLOCK === '1'
const out = path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR ?? path.join(root, '.local/recordings-clock'))
await mkdir(out, { recursive: true })
const head = execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim()
if (process.env.KINORA_E2E_EXPECTED_SHA) assert.equal(head, process.env.KINORA_E2E_EXPECTED_SHA)
const digest = (value) => createHash('sha256').update(value).digest('hex')
const receipt = {
  head, red, builtIndexSha256: digest(await readFile(path.join(root, 'dist', 'index.html'))),
  sourceDiffSha256: digest(execFileSync('git', ['-C',root,'diff','--binary','HEAD','--','src','index.html','package*.json','vite.config.*'])),
  locale: 'en-US', timezone: 'Europe/London', runs: [], failures: [],
}
const times = {
  earlier: '2026-10-25T00:30:00.000Z',
  later: '2026-10-25T01:30:00.000Z',
  evening: '2026-10-25T18:45:00.000Z',
}

function seed({ times }) {
  if (localStorage.getItem('kinora.test.092.clock') !== 'yes') {
    localStorage.setItem('kinora.test.092.clock','yes')
    localStorage.setItem('kinora.version.v1','0.6.2')
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ viewMode: 'desktop', demoMode: false, timeFormat: '24h' }))
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'completed', path: 'easy', step: 'done', interests: ['tv'],
      completedSteps: ['channels'], unresolvedRequirements: [], pendingOperations: [],
      startedAt: 1, updatedAt: 2, completedAt: 2, legacyConfigured: false,
    }))
    localStorage.setItem('kinora.whats_new_seen.v2.default', JSON.stringify({ versions:['0.6.2'], features:[], pendingVersions:[], deferredVersions:[] }))
  }
  const make = (id, title, start, status='scheduled') => ({
    id: 'rec-clock-' + id, title, status,
    channelId:'owned-clock-channel', channelName:'Owned Clock Channel', channelLogo:null, programmeId:null, description:null,
    startTime: start ? Date.parse(start) / 1000 : 0, endTime: start ? Date.parse(start) / 1000 + 1800 : 1,
    durationSecs:0, paddingStartMins:0,paddingEndMins:0,filePath:null,fileSizeBytes:0,
    isProtected:false,seriesRuleId:null,createdAt:1780000000,
    errorMessage:status==='failed' ? 'Owned fixture has no captured media.' : null,
  })
  const recordings = [
    make('earlier','Owned Repeated Hour Earlier',times.earlier),
    make('later','Owned Repeated Hour Later',times.later,'failed'),
    make('evening','Owned Evening Schedule',times.evening),
    make('unknown','Owned Missing Start',null),
  ]
  window.isTauri = true
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} }
  window.kinora092 = { reads:0, unexpected:[] }
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow:{label:'main'}, currentWebview:{label:'main',windowLabel:'main'} },
    transformCallback:()=>0, convertFileSrc:(value)=>value,
    async invoke(command) {
      if (command === 'app_info') return { version:'0.6.2', os:'linux', arch:'x86_64', tauriVersion:'2.0.0' }
      if (command === 'load_sources') return { sources:[], guides:[], mappings:[], xtreamSources:[], notice:null }
      if (command === 'get_local_libraries' || command === 'dvr_get_rules') return []
      if (command === 'dvr_get_recordings') { window.kinora092.reads++; return recordings }
      if (/^dvr_(start|stop|schedule|cancel|delete|set|save)|^open_/.test(command)) {
        window.kinora092.unexpected.push(command)
        throw { code:'storage', message:'Only bounded disposable schedule reads are allowed' }
      }
      return null
    },
  }
}

let browser
try {
  browser = await chromium.launch({ executablePath:process.env.KINORA_CHROMIUM ?? await browserBin.executablePath(), args:browserBin?.args, headless:true })
  for (const [w,h] of sizes) {
    const touch = w < 600
    const context = await browser.newContext({ viewport:{width:w,height:h}, hasTouch:touch, locale:'en-US', timezoneId:'Europe/London', reducedMotion:'reduce', serviceWorkers:'block' })
    const p = await context.newPage()
    p.setDefaultTimeout(9000)
    const errors=[]
    p.on('pageerror', e => errors.push(e.message))
    await context.route('**/*', r => r.request().url().startsWith(origin + '/') ? r.continue() : r.abort())
    await context.addInitScript(seed,{times})
    await p.clock.setFixedTime(new Date('2026-10-24T12:00:00Z'))
    const observe={w,h,phases:[]}
    const hit = (element) => touch ? element.tap() : element.press('Enter')
    const card = (name) => p.getByTestId('recording-card-rec-clock-' + name)
    const capture = (name) => p.screenshot({path:path.join(out,w+'-'+name+'.png'),animations:'disabled'})
    const open = async (route) => p.goto(origin+route,{waitUntil:'domcontentloaded'})
    const norm = (s) => s.replace(/\s+/g,' ').trim().toLowerCase()
    const noMutation = async () => {
      const trace = await p.evaluate(() => window.kinora092)
      assert.ok(trace.reads > 0, 'actual IPC path was not exercised')
      assert.deepEqual(trace.unexpected, [])
    }
    const read = async (clock) => {
      await p.getByTestId('recordings-grid').waitFor()
      await card('earlier').waitFor()
      const rows={}
      for(const [name,iso] of Object.entries(times)) {
        const element = card(name).locator('.recording-meta').first()
        await element.waitFor()
        const printed = norm(await (red ? element.locator('span').first() : element.locator('time')).innerText())
        const instant = red ? null : await element.locator('time').getAttribute('datetime')
        rows[name] = { printed, instant }
        if (!red) assert.equal(instant, iso)
      }
      if(red) {
        assert.equal(rows.earlier.printed,rows.later.printed)
        assert.match(rows.evening.printed,/0?6:45\s*p\.?m/)
        assert.match(norm(await card('unknown').locator('.recording-meta').first().innerText()), /\bjan 1\b/)
      } else {
        assert.match(rows.earlier.printed, /utc\+1$/)
        assert.match(rows.later.printed, /utc\+0$/)
        assert.match(rows.evening.printed, clock==='24h' ? /18:45$/ : /6:45\s*pm$/)
        await card('unknown').getByText('Start time unavailable',{exact:true}).waitFor()
        assert.equal(await card('unknown').locator('time').count(),0)
      }
      const action = card('later').getByRole('button', { name:'failed (Diagnostics)', exact:true })
      await hit(action)
      const diag = p.getByRole('dialog', {name:'Recording Failure Diagnostics',exact:true})
      await diag.waitFor()
      await diag.locator('p').filter({ hasText:'Owned Repeated Hour Later' }).waitFor()
      const diagText=norm(await diag.innerText())
      if(red) assert.match(diagText,/\brecorded:/)
      else {
        await diag.getByText('Requested start:',{exact:true}).waitFor()
        assert.equal(await diag.locator('time').getAttribute('datetime'),times.later)
        assert.equal(norm(await diag.locator('time').innerText()),rows.later.printed)
      }
      assert.equal(await diag.getByRole('button',{name:'Watch saved portion',exact:true}).count(),0)
      await capture(clock+'-diagnostics')
      await hit(diag.getByRole('button',{name:'Close diagnostics',exact:true}))
      await diag.waitFor({state:'detached'})
      await noMutation()
      await capture(clock+'-row-labels')
      observe.phases.push({ clock, rows, diagText })
    }
    try {
      await open('/recordings')
      await read('24h')
      await open('/settings/epg')
      const control = p.getByRole('radiogroup',{name:'Time format',exact:true})
      const toggle = control.getByRole('radio',{name:'12-hour',exact:true})
      await hit(toggle)
      assert.equal(await toggle.getAttribute('aria-checked'),'true')
      await p.waitForFunction(() => JSON.parse(localStorage.getItem('kinora.prefs.v2') ?? '{}').timeFormat === '12h')
      await open('/recordings')
      await read('12h')
      if (red) assert.deepEqual(observe.phases[0].rows, observe.phases[1].rows)
      else assert.notEqual(observe.phases[0].rows.evening.printed, observe.phases[1].rows.evening.printed)
      assert.deepEqual(errors,[])
      receipt.runs.push(observe)
    } catch(error) {
      receipt.failures.push({w,h,error:String(error),errors,observed:observe.phases})
      await capture('failure').catch(() => {})
    } finally { await context.close() }
  }
} finally {
  await browser?.close()
  await writeFile(path.join(out,'receipt-092-recording-clock.json'),JSON.stringify(receipt,null,2)+'\n')
}
assert.deepEqual(receipt.failures,[],'Review the exact Recording language/time evidence')
console.log('Recording clock: '+receipt.runs.length+' real app viewport cases; '+out)
