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
const red = process.env.KINORA_092_OBSERVE_OLD_DIALOG_FOCUS === '1'
const out = path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR ?? path.join(root, '.local/recording-dialog-focus'))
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
      if (command === 'get_local_libraries') return []
      if (command === 'dvr_get_rules') return [{
        id: 'owned-focus-rule', title: 'Owned Example Rule', channelId: null, recordType: 'all_episodes',
        paddingStartMins: 1, paddingEndMins: 2, retentionDays: null, keepMaxEpisodes: null,
        isActive: false, createdAt: 1780000000,
      }]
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
    const focused = (locator) => locator.evaluate((e) => e === document.activeElement)
    const inside = (dialog) => dialog.evaluate((e) => e.contains(document.activeElement))
    const dialog = (name) => p.getByRole('dialog',{ name, exact:true })
    const header = p.getByRole('button',{ name:'New Series Rule', exact:true })
    const roundTrip = async ({owner,surface,first,last,label,editing}) => {
      await hit(owner); await surface.waitFor()
      const entered = await focused(first)
      if (editing) {
        const title = surface.getByRole('textbox',{name:'Series or Programme Title',exact:true})
        assert.equal(await title.inputValue(),'Owned Example Rule')
        await title.fill('Owned unsaved change')
      }
      await first.press('Shift+Tab')
      const backward = await focused(last), escapedBefore = !(await inside(surface))
      await last.press('Tab')
      const forward = await focused(first), escapedAfter = !(await inside(surface))
      await capture(label+'-keyboard')
      if (touch) await hit(first)
      else await p.keyboard.press('Escape')
      await surface.waitFor({ state:'detached' })
      const restored = await focused(owner)
      observe.phases.push({ label,entered,backward,forward,escapedBefore,escapedAfter,restored })
      if (red) assert.ok(escapedBefore || escapedAfter,'No baseline escape was observed')
      else assert.ok(entered&&backward&&forward&&restored&&!escapedBefore&&!escapedAfter,'The correct modal did not own and return focus')
    }
    try {
      await open('/recordings')
      await card('later').waitFor()
      const newRule = dialog('New Series Recording Rule')
      await roundTrip({owner:header,surface:newRule,first:newRule.getByRole('button',{name:'Close series rule modal',exact:true}),
        last:newRule.getByRole('button',{name:'Save Series Rule',exact:true}),label:'new-rule'})
      await hit(p.getByRole('button',{name:/^Series Rules/}))
      const rule=p.getByTestId('series-rule-card-owned-focus-rule')
      await rule.getByRole('heading',{name:'Owned Example Rule',exact:true}).waitFor()
      const edit=dialog('Edit Series Recording Rule')
      await roundTrip({owner:rule.getByRole('button',{name:'Edit Rule',exact:true}),surface:edit,
        first:edit.getByRole('button',{name:'Close series rule modal',exact:true}),
        last:edit.getByRole('button',{name:'Save Changes',exact:true}),label:'edit-rule-discard',editing:true})
      await rule.getByRole('heading',{name:'Owned Example Rule',exact:true}).waitFor()
      assert.equal(await rule.getByRole('heading',{name:'Owned unsaved change',exact:true}).count(),0)
      await hit(p.getByRole('button',{name:/^All \(/}))
      await card('later').waitFor()
      const diagnostics = dialog('Recording Failure Diagnostics')
      const first=diagnostics.getByRole('button',{name:'Close diagnostics',exact:true})
      const last=diagnostics.getByRole('button',{name:'Close',exact:true})
      await roundTrip({owner:card('later').getByRole('button',{name:'failed (Diagnostics)',exact:true}),
        surface:diagnostics,first,last,label:'manual-diagnostics'})
      if (!red) {
        await open('/recordings?diagnostic=rec-clock-later')
        await diagnostics.waitFor()
        await diagnostics.locator('p').filter({hasText:'Owned Repeated Hour Later'}).waitFor()
        assert.equal(await focused(first),true)
        await first.press('Shift+Tab')
        assert.equal(await focused(last),true)
        await hit(last)
        await diagnostics.waitFor({state:'detached'})
        await p.waitForFunction(() => document.activeElement?.getAttribute('aria-label')==='Filter recordings')
        assert.equal(new URL(p.url()).searchParams.has('diagnostic'),false)
        await capture('deep-link-returns-to-real-filter')
      }
      const trace=await p.evaluate(() => window.kinora092)
      assert.ok(trace.reads>0)
      assert.deepEqual(trace.unexpected,[])
      assert.deepEqual(errors,[])
      receipt.runs.push(observe)
    } catch(error) {
      receipt.failures.push({w,h,error:String(error),errors,observed:observe.phases})
      await capture('failure').catch(() => {})
    } finally { await context.close() }
  }
} finally {
  await browser?.close()
  await writeFile(path.join(out,'receipt-092-recording-dialogs.json'),JSON.stringify(receipt,null,2)+'\n')
}
assert.deepEqual(receipt.failures,[],'Review the exact Recordings focus ownership evidence')
console.log('Recording dialogs: '+receipt.runs.length+' real app viewport cases; '+out)
