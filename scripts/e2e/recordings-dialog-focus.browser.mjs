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
const hosted = Boolean(process.env.PW_REQUIRE)
if (hosted) assert.ok(process.env.KINORA_CHROMIUM && process.env.KINORA_E2E_EXPECTED_SHA)
const require = hosted ? createRequire(process.env.PW_REQUIRE) : existsSync(modules) ? createRequire(path.join(modules, '..', 'package.json')) : createRequire(import.meta.url)
const { chromium } = require('playwright-core')
const module = process.env.KINORA_CHROMIUM ? undefined : require('@sparticuz/chromium')
const browserBin = module?.default ?? module
const origin = new URL(process.env.KINORA_E2E_ORIGIN ?? 'http://127.0.0.1:4173').origin
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const wanted = Number(process.env.KINORA_092_WIDTH ?? 0)
const sizes = [[1440,900],[390,844]].filter(([w]) => wanted === 0 || wanted === w)
assert.ok(sizes.length)
const red = process.env.KINORA_092_OBSERVE_OLD_DIALOG_FOCUS === '1'
const consentMode = process.env.KINORA_RECORDING_CONSENT ?? ''
assert.ok(['', 'red', 'green'].includes(consentMode), 'Unknown Recordings consent mode')
const taskMode = process.env.KINORA_089_RECORDING_EVIDENCE === '1' || Boolean(consentMode)
if (taskMode) assert.ok(!red && process.env.KINORA_E2E_EXPECTED_SHA, 'Require the exact source in recording evidence mode')
const out = path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR ?? path.join(root, '.local/recording-dialog-focus'))
await mkdir(out, { recursive: true })
const head = execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim()
if (process.env.KINORA_E2E_EXPECTED_SHA) assert.equal(head, process.env.KINORA_E2E_EXPECTED_SHA)
const version = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version
if (hosted) assert.equal(execFileSync('git',['-C',root,'status','--porcelain','--untracked-files=no'],{encoding:'utf8'}).trim(),'')
const digest = (value) => createHash('sha256').update(value).digest('hex')
const receipt = {
  head, red, taskMode, consentMode, builtIndexSha256: digest(await readFile(path.join(root, 'dist', 'index.html'))),
  sourceDiffSha256: digest(execFileSync('git', ['-C',root,'diff','--binary','HEAD','--','src','index.html','package*.json','vite.config.*'])),
  locale: 'en-US', timezone: 'Europe/London', runs: [], failures: [],
}
if (taskMode) {
  const served = await fetch(origin + '/recordings')
  assert.ok(served.ok)
  assert.equal(digest(Buffer.from(await served.arrayBuffer())), receipt.builtIndexSha256)
}
const times = {
  earlier: '2026-10-25T00:30:00.000Z',
  later: '2026-10-25T01:30:00.000Z',
  evening: '2026-10-25T18:45:00.000Z',
}

function seed({ times, taskMode, consentMode, version }) {
  if (localStorage.getItem('kinora.test.092.clock') !== 'yes') {
    localStorage.setItem('kinora.test.092.clock','yes')
    localStorage.setItem('kinora.version.v1',version)
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ viewMode: 'desktop', demoMode: false, timeFormat: '24h' }))
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'completed', path: 'easy', step: 'done', interests: ['tv'],
      completedSteps: ['channels'], unresolvedRequirements: [], pendingOperations: [],
      startedAt: 1, updatedAt: 2, completedAt: 2, legacyConfigured: false,
    }))
    localStorage.setItem('kinora.whats_new_seen.v2.default', JSON.stringify({ versions:[version], features:[], pendingVersions:[], deferredVersions:[] }))
    if (taskMode) {
      localStorage.setItem('kinora.profiles.v1', JSON.stringify([
        { id: 'default', name: 'Owned Recorder Tester', avatarColor: '#b9182b', avatarIcon: 'user', isKids: false, createdAt: 1 },
        { id: 'qa_rec_guest', name: 'Guest Recorder Tester', avatarColor: '#176d93', avatarIcon: 'user', isKids: false, createdAt: 2 },
      ]))
      localStorage.setItem('kinora.active_profile.v1', 'default')
      for (const key of ['kinora.onboarding.v2', 'kinora.whats_new_seen.v2']) {
        localStorage.setItem(key + '.qa_rec_guest', localStorage.getItem(key === 'kinora.onboarding.v2' ? key : key + '.default'))
      }
    }
  }
  const make = (id, title, start, status='scheduled') => ({
    id: 'rec-clock-' + id, title, status,
    channelId:'owned-clock-channel', channelName:'Owned Clock Channel', channelLogo:null, programmeId:null, description:null,
    startTime: start ? Date.parse(start) / 1000 : 0, endTime: start ? Date.parse(start) / 1000 + 1800 : 1,
    durationSecs:0, paddingStartMins:0,paddingEndMins:0,filePath:null,fileSizeBytes:0,
    isProtected:false,seriesRuleId:null,createdAt:1780000000,
    errorMessage:status==='failed' ? 'Owned fixture has no captured media.' : null,
  })
  let recordings = [
    make('earlier','Owned Repeated Hour Earlier',times.earlier),
    make('later','Owned Repeated Hour Later',times.later,'failed'),
    make('evening','Owned Evening Schedule',times.evening),
    make('unknown','Owned Missing Start',null),
  ]
  window.isTauri = true
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} }
  const trace = window.kinora092 = { reads:0, unexpected:[], calls:[], refused: 0, releaseCancel:null, remoteMediaOwner:null, remoteMediaGeneration:0, remoteMedia:[] }
  let refuseRead = false
  trace.deletedStatus = null
  trace.promoteEvening = () => {
    recordings = recordings.map(item => item.id === 'rec-clock-evening'
      ? { ...item, status: 'recording', durationSecs: 12, fileSizeBytes: 1024, filePath: '/owned-disposable-recordings/evening/playlist.m3u8' }
      : item)
  }
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow:{label:'main'}, currentWebview:{label:'main',windowLabel:'main'} },
    transformCallback:()=>0, convertFileSrc:(value)=>value,
    async invoke(command, args = {}) {
      if (command === 'app_info') return { version, os:'linux', arch:'x86_64', tauriVersion:'2.0.0' }
      if (command === 'load_sources') return { sources:[], guides:[], mappings:[], xtreamSources:[], notice:null }
      if (command === 'get_local_libraries') return []
      // Model the typed owner bind/retire acknowledgement used by profile switches.
      if (command === 'update_remote_media') {
        const update = args?.update
        if (update?.action === 'bind') {
          const owner = typeof update.owner === 'string' && update.owner.length >= 1 && update.owner.length <= 256
            ? update.owner : null
          trace.remoteMediaOwner = owner
          trace.remoteMedia = []
          if (!Number.isSafeInteger(trace.remoteMediaGeneration + 1)) return null
          trace.remoteMediaGeneration += 1
          return owner === null ? 0 : trace.remoteMediaGeneration
        }
        if (update?.action === 'replace' && trace.remoteMediaOwner !== null
          && Number.isSafeInteger(update.generation) && update.generation === trace.remoteMediaGeneration
          && Array.isArray(update.media)) {
          trace.remoteMedia = update.media.slice(0, 10000)
          return trace.remoteMediaGeneration
        }
        return null
      }
      if (command === 'dvr_get_rules') return [{
        id: 'owned-focus-rule', title: 'Owned Example Rule', channelId: null, recordType: 'all_episodes',
        paddingStartMins: 1, paddingEndMins: 2, retentionDays: null, keepMaxEpisodes: null,
        isActive: false, createdAt: 1780000000,
      }]
      if (command === 'dvr_get_recordings') {
        trace.reads++
        if (refuseRead) {
          refuseRead = false
          trace.refused++
          throw { code: 'storage', message: 'Authored DVR read refusal' }
        }
        return recordings
      }
      if (taskMode && command === 'dvr_cancel_recording' && (consentMode === 'red' ? args.recordingId : args.expected?.id) === 'rec-clock-earlier') {
        const candidate = recordings.find(item => item.id === 'rec-clock-earlier')
        if (consentMode !== 'red') {
          const expected = Object.fromEntries(['id','channelId','programmeId','startTime','endTime','createdAt','paddingStartMins','paddingEndMins','seriesRuleId','scheduledCapture'].map(key=>[key,candidate[key] ?? null]))
          if (candidate.status !== 'scheduled' || Object.keys(args).length !== 1
            || Object.keys(args.expected).length !== Object.keys(expected).length
            || Object.entries(expected).some(([key,value])=>args.expected[key] !== value)) {
            trace.unexpected.push('invalid cancellation ownership')
            throw {code:'storage',message:'Exact cancellation owner was not supplied'}
          }
        }
        trace.calls.push({ command, id: candidate.id, actor: localStorage.getItem('kinora.active_profile.v1') })
        await new Promise(resolve => { trace.releaseCancel = resolve })
        trace.releaseCancel = null
        const updated = { ...candidate, status: 'cancelled' }
        recordings = recordings.map(item => item.id === updated.id ? updated : item)
        return updated
      }
      if (taskMode && command === 'dvr_delete_recording' && args.recordingId === 'rec-clock-evening' && args.deleteFiles === true) {
        trace.calls.push({ command, id: args.recordingId, actor: localStorage.getItem('kinora.active_profile.v1') })
        trace.deletedStatus = recordings.find(item => item.id === args.recordingId)?.status ?? null
        recordings = recordings.filter(item => item.id !== args.recordingId)
        refuseRead = !consentMode
        return null
      }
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
  browser = await chromium.launch({ executablePath:process.env.KINORA_CHROMIUM ?? await browserBin.executablePath(), args:browserBin?.args, headless:true, ...(hosted ? {chromiumSandbox:true} : {}) })
  for (const [w,h] of sizes) {
    const touch = w < 600
    const context = await browser.newContext({ viewport:{width:w,height:h}, hasTouch:touch, locale:'en-US', timezoneId:'Europe/London', reducedMotion:'reduce', serviceWorkers:'block' })
    const p = await context.newPage()
    p.setDefaultTimeout(9000)
    const errors=[], outside=[]
    p.on('pageerror', e => errors.push(e.message))
    await context.route('**/*', r => {
      const url = new URL(r.request().url())
      if (url.origin === origin || url.protocol === 'data:' || url.href.startsWith('blob:' + origin + '/')) return r.continue()
      outside.push(url.origin)
      return r.abort()
    })
    await context.addInitScript(seed,{times,taskMode,consentMode,version})
    const clock = new Date('2026-10-24T12:00:00Z')
    if (consentMode) await p.clock.install({time:clock})
    else await p.clock.setFixedTime(clock)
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
      if (hosted) {
        const fonts = await p.evaluate(async () => {
          await document.fonts.ready
          const c = document.createElement('canvas').getContext('2d')
          c.font = '16px sans-serif'
          return { width:c.measureText('Kinora').width, loaded:[...document.fonts].filter(f=>f.status==='loaded').length }
        })
        assert.ok(fonts.width > 10 && fonts.loaded > 0, JSON.stringify(fonts))
        observe.fonts = fonts
      }
      if (taskMode) {
        const trigger = p.getByRole('button', { name: /^Background tasks, \d+ running$/ })
        const tasks = p.getByRole('group', { name: 'Background Tasks', exact: true })
        const task = name => tasks.locator('.ds-task-item').filter({ has: p.getByText(name, { exact: true }) })
        const openTasks = async () => {
          if (await trigger.getAttribute('aria-expanded') !== 'true') await hit(trigger)
          await tasks.waitFor()
        }
        const switchTo = async (from, to, id) => {
          if (await tasks.isVisible()) await hit(trigger)
          await hit(p.getByRole('button', { name: 'Profile: ' + from, exact: true }))
          await hit(p.getByRole('menu', { name: 'Profile Switcher', exact: true }).getByRole('menuitem', { name: to, exact: true }))
          await p.waitForFunction(id => localStorage.getItem('kinora.active_profile.v1') === id, id)
        }
        await hit(card('earlier').getByRole('button', { name: 'Cancel', exact: true }))
        await p.waitForFunction(() => typeof window.kinora092.releaseCancel === 'function')
        await openTasks()
        const cancellation = task('Cancel scheduled recording')
        await cancellation.getByText('Active', { exact: true }).waitFor()
        assert.equal(await cancellation.getByRole('progressbar').getAttribute('aria-valuenow'), null)
        assert.doesNotMatch(await cancellation.innerText(), /Owned Repeated Hour Earlier/)
        await capture('private-cancellation-pending')
        await switchTo('Owned Recorder Tester', 'Guest Recorder Tester', 'qa_rec_guest')
        await trigger.waitFor({ state: 'hidden' })
        if (consentMode) {
          const sameDelete = card('earlier').getByRole('button', { name: 'Delete Owned Repeated Hour Earlier', exact: true })
          const otherDelete = card('evening').getByRole('button', { name: 'Delete Owned Evening Schedule', exact: true })
          await sameDelete.waitFor()
          assert.equal(await sameDelete.isEnabled(), consentMode === 'red',
            'The same shared recording can be offered for deletion while the prior actor’s cancellation is still held')
          assert.ok(await otherDelete.isEnabled(), 'An independent recording must stay actionable')
          assert.deepEqual(await p.evaluate(() => window.kinora092.calls), [
            { command: 'dvr_cancel_recording', id: 'rec-clock-earlier', actor: 'default' },
          ])
          observe.phases.push('Checked per-recording reservation after a real profile switch; no private task in Guest')
          await capture('guest-held-cancel-same-target')
        }
        await p.evaluate(() => window.kinora092.releaseCancel())
        await card('earlier').getByText('cancelled', { exact: true }).waitFor()
        assert.equal(await trigger.count(), 0)
        assert.equal(await p.getByText(/Cancelled scheduled recording "Owned Repeated Hour Earlier"/).count(), 0)
        observe.phases.push('Guest cannot see the pending/completed task or old profile toast')
        await switchTo('Guest Recorder Tester', 'Owned Recorder Tester', 'default')
        await openTasks()
        if (consentMode === 'red') await cancellation.getByText('Scheduled recording cancelled.', { exact: true }).waitFor()
        else {
          await cancellation.getByText('Not confirmed', { exact: true }).waitFor()
          assert.equal(await cancellation.getByText('Scheduled recording cancelled.', { exact: true }).count(), 0)
        }
        await hit(trigger)
        const deletion = dialog('Confirm Delete Recording')
        const deleteEvening = card('evening').getByRole('button', { name: 'Delete Owned Evening Schedule', exact: true })
        await hit(deleteEvening)
        const confirm = deletion.getByRole('button', { name: 'Delete Permanently', exact: true })
        if (consentMode) {
          await deletion.waitFor()
          const cancel = deletion.getByRole('button', { name: 'Cancel', exact: true })
          assert.ok(await focused(cancel), 'Safe initial focus')
          assert.ok(await confirm.isEnabled(), 'Held operation on the other recorder no longer affects current authority')
          assert.doesNotMatch(await deletion.innerText(), /stop the capture/, 'Scheduled consent must not be mistaken for active consent')
          const before = await p.evaluate(() => window.kinora092.reads)
          await p.evaluate(() => window.kinora092.promoteEvening())
          await p.clock.fastForward(15_001)
          // The app's own 15s visible poll must publish the new native-shaped
          // recording. Do not modify Store, route or React state to stage it.
          await p.waitForFunction(before => window.kinora092.reads > before, before)
          await card('evening').getByText('recording', { exact: true }).waitFor()
          await p.getByRole('button', {name: 'Refresh recordings', exact: true}).waitFor()
          assert.ok(await deletion.isVisible(), 'The original actual consent remains the modal under verification')
          await capture('old-consent-after-recorder-starts')
          if (consentMode === 'green') {
            const stale = deletion.getByRole('alert')
            await stale.waitFor()
            assert.equal(await stale.innerText(), 'This recording changed. Close this dialog and review the current recording before deleting it.')
            assert.ok(await confirm.isDisabled(), 'The old consent must not stop the new active capture')
            await cancel.press('Tab')
            assert.ok(await focused(cancel), 'Disabled destructive path is not in keyboard traversal')
            assert.equal(await p.evaluate(() => window.kinora092.calls.filter(call => call.command === 'dvr_delete_recording').length), 0)
            await hit(cancel)
            await deletion.waitFor({state:'detached'})
            // Pointer/touch is not required to restore the same Safari-style opener;
            // keyboard and real focus return are checked in the keyboard viewport.
            if (!touch) assert.ok(await focused(deleteEvening), 'Dismiss stale consent returns the exact opener')
            await hit(deleteEvening)
            await deletion.getByText(/try to stop the capture and permanently remove its saved files/).waitFor()
            assert.ok(await confirm.isEnabled(), 'Fresh explicit active-capture consent is available')
            await capture('fresh-active-capture-consent')
            observe.phases.push('Confirmed active status makes the old scheduled consent invalid; fresh active consent required')
          } else {
            assert.ok(await confirm.isEnabled(), 'RED requires a genuinely actionable stale Delete on the old product')
            assert.doesNotMatch(await deletion.innerText(), /stop the capture/, 'Old confirm still describes outdated scope')
            observe.phases.push('Baseline stale scheduled consent still admits Delete when actual DVR read shows recording')
          }
          await hit(confirm)
          await deletion.waitFor({state:'hidden'})
          await card('evening').waitFor({state:'hidden'})
          await card('later').waitFor()
          await card('earlier').getByText('cancelled', {exact:true}).waitFor()
          await openTasks()
          await task('Delete recording').getByText('Recording removed.', {exact:true}).waitFor()
          const trace = await p.evaluate(() => window.kinora092)
          assert.deepEqual(trace.calls, [
            { command: 'dvr_cancel_recording', id: 'rec-clock-earlier', actor: 'default' },
            { command: 'dvr_delete_recording', id: 'rec-clock-evening', actor: 'default' },
          ])
          assert.equal(trace.refused,0)
          assert.equal(trace.deletedStatus, 'recording', 'Verify the exact recorder status when the command was admitted')
          assert.deepEqual(trace.unexpected,[])
          assert.deepEqual(errors,[])
          if (hosted) assert.deepEqual(outside,[])
          receipt.runs.push({...observe, calls:trace.calls, statusRead:trace.reads})
          continue
        }
        await hit(confirm)
        await deletion.waitFor({ state: 'hidden' })
        await openTasks()
        await task('Delete recording').getByText('Not confirmed', { exact: true }).waitFor()
        assert.equal(await task('Delete recording').getByText('Recording removed.', { exact: true }).count(), 0)
        await capture('deletion-readback-unconfirmed')
        await hit(trigger)
        await hit(p.getByRole('button', { name: 'Refresh recordings', exact: true }))
        await card('evening').waitFor({ state: 'hidden' })
        await card('later').waitFor()
        const trace = await p.evaluate(() => window.kinora092)
        assert.deepEqual(trace.calls, [
          { command: 'dvr_cancel_recording', id: 'rec-clock-earlier', actor: 'default' },
          { command: 'dvr_delete_recording', id: 'rec-clock-evening', actor: 'default' },
        ])
        assert.equal(trace.refused, 1)
        assert.deepEqual(trace.unexpected, [])
        assert.deepEqual(errors, [])
        if (hosted) assert.deepEqual(outside,[])
        observe.phases.push('Refused deletion readback remains unknown; explicit refresh verifies the list without repeating mutation')
        receipt.runs.push({ ...observe, calls: trace.calls })
        continue
      }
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
          if (hosted) assert.deepEqual(outside,[])
      receipt.runs.push(observe)
    } catch(error) {
      receipt.failures.push({w,h,error:String(error),errors,outside,observed:observe.phases})
      await capture('failure').catch(() => {})
    } finally { await context.close() }
  }
} finally {
  await browser?.close()
  await writeFile(path.join(out,consentMode ? 'receipt-recording-consent.json' : taskMode ? 'receipt-089-recording-tasks.json' : 'receipt-092-recording-dialogs.json'),JSON.stringify(receipt,null,2)+'\n')
}
assert.deepEqual(receipt.failures,[],'Review the exact Recordings focus ownership evidence')
console.log('Recording dialogs: '+receipt.runs.length+' real app viewport cases; '+out)
