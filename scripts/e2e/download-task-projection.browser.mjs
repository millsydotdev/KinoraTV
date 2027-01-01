// Production Library → Downloads → Task Center. Only native transport is authored.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const origin = new URL(process.env.KINORA_ORIGIN).origin
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const git = args => execFileSync('git', args, { encoding: 'utf8' }).trim()
const head = git(['rev-parse', 'HEAD'])
assert.equal(head, process.env.KINORA_E2E_EXPECTED_SHA)
const sha = value => createHash('sha256').update(value).digest('hex')
const html = await fetch(origin + '/library')
assert.ok(html.ok)
const index = sha(Buffer.from(await html.arrayBuffer()))
assert.equal(index, sha(await readFile(process.env.KINORA_089_DIST_INDEX ?? 'dist/index.html')))
const source = Object.fromEntries(await Promise.all(
  ['src/components/DownloadsModal.tsx', 'src/components/BackgroundTaskCenter.tsx'].map(async p => [p, sha(await readFile(p))]),
))
const width = Number(process.env.KINORA_089_WIDTH)
assert.ok([1440, 390].includes(width))
const out = path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
await mkdir(out, { recursive: true })
const require = createRequire(process.env.PW_REQUIRE)
const { chromium } = require('playwright-core')
const loaded = process.env.KINORA_CHROMIUM ? null : require('@sparticuz/chromium')
const binary = loaded?.default ?? loaded
const browser = await chromium.launch({
  executablePath: process.env.KINORA_CHROMIUM ?? await binary.executablePath(), args: binary?.args, headless: true,
})
const touch = width === 390
const context = await browser.newContext({
  viewport: { width, height: touch ? 844 : 900 }, hasTouch: touch, reducedMotion: 'reduce', serviceWorkers: 'block',
})
const page = await context.newPage()
page.setDefaultTimeout(12000)
const errors = []
page.on('pageerror', error => errors.push(error.message))
const report = { head, index, source, width, phases: [], failure: null }
const downloadTitle = 'Owned QA transfer'
const cancelScope=process.env.KINORA_090_CANCEL_SCOPE
assert.ok(!cancelScope||['red','green'].includes(cancelScope))
try {
  await context.route('**/*', route => {
    const u = new URL(route.request().url())
    return u.origin === origin || u.protocol === 'data:' ? route.continue() : route.abort()
  })
  await context.addInitScript(({ downloadTitle, cancelScope }) => {
    const owner = 'Owned Transfer Tester', guest = 'Guest Transfer Tester'
    const prefs = { viewMode: 'desktop', layoutMode: 'standard', demoMode: false, refreshSchedule: 'manual' }
    const setup = { version: 2, status: 'completed', path: 'easy', step: 'done', interests: ['films'],
      completedSteps: [], unresolvedRequirements: [], pendingOperations: [], startedAt: 1, updatedAt: 2,
      completedAt: 2, legacyConfigured: false }
    const put = (k, v) => localStorage.setItem(k, JSON.stringify(v))
    put('kinora.profiles.v1', [
      { id: 'default', name: owner, avatarColor: '#b9182b', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'qa_download_guest', name: guest, avatarColor: '#176d93', avatarIcon: 'user', isKids: false, createdAt: 2 },
    ])
    localStorage.setItem('kinora.active_profile.v1', 'default')
    localStorage.setItem('kinora.version.v1', '0.6.2')
    for (const suffix of ['', '.qa_download_guest']) {
      put('kinora.onboarding.v2' + suffix, setup)
      put('kinora.prefs.v2' + suffix, { ...prefs, taskFeedbackDetail: 'technical' })
    }
    for (const id of ['default', 'qa_download_guest']) {
      put('kinora.whats_new_seen.v2.' + id, { versions: ['0.6.2'], features: [], pendingVersions: [], deferredVersions: [] })
    }
    let item = { id: 'owned-qa-download', url: 'https://owned-download.invalid/clip.mp4', title: downloadTitle,
      kind: 'movie', extension: 'mp4', artworkUrl: null, status: 'downloading', downloadedBytes: 40, totalBytes: 100,
      speedBps: 12, etaSeconds: 5, errorMessage: null, filePath: null, createdAt: 1000, completedAt: null }
    const calls = []
    const trace = window.qaDownloadTrace = { calls, release: null, unexpected: [], settled:0, reads:[] }
    window.isTauri = true
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} }
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback() { return 1 }, unregisterCallback() {}, convertFileSrc: v => v,
      async invoke(cmd, args = {}) {
        if (cmd === 'update_remote_media') {
          const state = window.__kinoraProfileMediaFixture ??= { owner: null, generation: 0, media: [] }
          const update = args?.update
          if (update?.action === 'bind') {
            if (update.owner !== undefined && update.owner !== null && typeof update.owner !== 'string') return null
            const owner = typeof update.owner === 'string'
              && update.owner.length > 0
              && new TextEncoder().encode(update.owner).length <= 256
              ? update.owner : null
            if (owner === null || state.owner !== owner) state.media = []
            state.owner = null
            if (!Number.isSafeInteger(state.generation + 1)) return null
            state.generation += 1
            state.owner = owner
            return owner === null ? 0 : state.generation
          }
          if (update?.action === 'replace' && state.owner !== null
            && Number.isSafeInteger(update.generation) && update.generation === state.generation
            && Array.isArray(update.media)) {
            state.media = update.media.slice(0, 10_000)
            return state.generation
          }
          return null
        }
        switch (cmd) {
          case 'app_info': return { version: '0.6.2', os: 'linux', arch: 'x86_64', tauriVersion: '2.0.0' }
          case 'get_platform_mode': return { mode: 'desktop', isServerActive: false, activeConnections: 0, trustedDevicesCount: 0 }
          case 'get_downloads':
            if(cancelScope) trace.reads.push({settled:trace.settled,status:item.status,bytes:item.downloadedBytes})
            return [item]
          case 'get_download_storage_capacity': return { status: 'unsupported' }
          case 'load_sources': return { sources: [], guides: [], mappings: [], xtreamSources: [], notice: null }
          case 'dvr_get_recordings': case 'dvr_get_rules': case 'get_local_libraries': case 'check_local_media_changes': return []
          case 'get_local_media_catalogue': return { movies: [], series: [], music: [], totalMediaBytes: 0 }
          case 'pause_download': case 'resume_download': {
            if (args.id !== item.id) throw Error('Only the authored transfer is authorized.')
            calls.push([cmd, args.id, localStorage.getItem('kinora.active_profile.v1')])
            if (cmd === 'pause_download') {
              await new Promise(resolve => { trace.release = resolve })
              trace.release = null
            }
            item = { ...item, status: cmd === 'pause_download' ? 'paused' : 'queued', speedBps: 0, etaSeconds: null }
            return item
          }
          case 'cancel_download':
            if(cancelScope&&args.id===item.id&&trace.settled<2){
              calls.push([cmd,args.id,localStorage.getItem('kinora.active_profile.v1')])
              await new Promise(resolve=>{trace.release=resolve})
              trace.release=null
              trace.settled++
              if(trace.settled===2) item={...item,status:'cancelled',downloadedBytes:0,totalBytes:0,speedBps:0,etaSeconds:null}
              return null
            }
            trace.unexpected.push(cmd)
            throw Error('Unexpected cancellation for this fixture.')
          case 'open_stream': case 'start_download': case 'delete_download':
            trace.unexpected.push(cmd); throw Error('No media or storage mutation authorized in this projection replay.')
          case 'plugin:event|listen': return 1
          default: return null
        }
      },
    }
  }, { downloadTitle, cancelScope })
  await page.goto(origin + '/library', { waitUntil: 'domcontentloaded' })
  const hit = el => touch ? el.tap() : el.click()
  const exactButton = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  const modal = page.getByRole('dialog', { name: 'Downloads & Offline Playback', exact: true })
  const trigger = page.getByRole('button', { name: /^Background tasks, \d+ running$/ })
  const taskBox = page.getByRole('group', { name: 'Background Tasks', exact: true })
  const row = name => taskBox.locator('.ds-task-item').filter({ has: page.getByText(name, { exact: true }) })
  const shot = label => page.screenshot({ path: path.join(out, width + '-' + label + '.png'), animations: 'disabled' })
  const openDownloads = async () => { await hit(exactButton('Downloads')); await modal.waitFor() }
  const closeDownloads = async () => { await hit(exactButton('Close', modal)); await modal.waitFor({ state: 'hidden' }) }
  const openTasks = async () => {
    if (await trigger.getAttribute('aria-expanded') !== 'true') await hit(trigger)
    await taskBox.waitFor()
  }
  const switchTo = async (from, to, id) => {
    if (await taskBox.isVisible()) await hit(trigger)
    await hit(exactButton('Profile: ' + from))
    await hit(page.getByRole('menu', { name: 'Profile Switcher', exact: true }).getByRole('menuitem', { name: to, exact: true }))
    await page.waitForFunction(id => localStorage.getItem('kinora.active_profile.v1') === id, id)
  }
  await openDownloads()
  if (cancelScope) {
    const cancellation = modal.getByRole('group',{name:'Confirm cancelling download',exact:true})
    const ownerRow = modal.locator('.download-row').filter({has:page.getByText(downloadTitle,{exact:true})})
    const cancel = exactButton('Cancel '+downloadTitle,ownerRow)
    const progress = ownerRow.getByRole('progressbar',{name:'Download progress for '+downloadTitle})
    const alert = modal.getByText('Cancellation could not be confirmed. Check the download’s current status before trying again.',{exact:true})
    const confirm = async () => {
      await hit(cancel)
      await cancellation.waitFor()
      assert.ok(await exactButton('Keep download',cancellation).evaluate(el=>document.activeElement===el))
      assert.match(await cancellation.innerText(),/discard any saved progress/)
    }
    await confirm()
    await hit(exactButton('Keep download',cancellation))
    await cancellation.waitFor({state:'hidden'})
    assert.equal((await page.evaluate(()=>window.qaDownloadTrace.calls)).length,0)
    assert.equal(await progress.getAttribute('aria-valuenow'),'40')
    await confirm()
    await hit(exactButton('Cancel and discard',cancellation))
    await page.waitForFunction(()=>typeof window.qaDownloadTrace.release==='function')
    await ownerRow.getByText('Cancelling',{exact:true}).waitFor()
    assert.equal(await progress.getAttribute('aria-valuenow'),'40')
    assert.equal(await ownerRow.getByText('Cancelled',{exact:true}).count(),0)
    assert.equal(await alert.count(),0)
    await shot('090-cancel-held-current-progress')
    await page.evaluate(()=>window.qaDownloadTrace.release())
    await page.waitForFunction(()=>window.qaDownloadTrace.reads.some(entry=>entry.settled===1&&entry.status==='downloading'))
    await page.waitForFunction(name=>document.querySelector('button[aria-label="Cancel '+name+'"]')?.getAttribute('aria-disabled')==='false',downloadTitle)
    assert.equal(await progress.getAttribute('aria-valuenow'),'40')
    if(cancelScope==='green') await alert.waitFor()
    else assert.equal(await alert.count(),0,'Stock leaves unchecked outcome silent inside Downloads.')
    assert.equal(await ownerRow.getByText('Cancelled',{exact:true}).count(),0)
    const first=(await page.evaluate(()=>window.qaDownloadTrace.calls))
    assert.deepEqual(first,[['cancel_download','owned-qa-download','default']])
    await shot('090-cancel-unconfirmed-active-row')
    // The app has reread an active row; a new, explicit confirmation is the only retry.
    await confirm()
    await hit(exactButton('Cancel and discard',cancellation))
    await page.waitForFunction(()=>typeof window.qaDownloadTrace.release==='function')
    await page.evaluate(()=>window.qaDownloadTrace.release())
    await ownerRow.getByText('Cancelled',{exact:true}).waitFor()
    await page.waitForFunction(()=>window.qaDownloadTrace.reads.some(entry=>entry.settled===2&&entry.status==='cancelled'&&entry.bytes===0))
    assert.equal(await progress.count(),0)
    assert.equal(await alert.count(),0)
    await shot('090-cancel-checked-current-row')
    await closeDownloads()
    await openTasks()
    const task=row('Cancel download')
    await task.getByText('Not confirmed',{exact:true}).waitFor()
    await task.getByText('Download cancelled.',{exact:true}).waitFor()
    const {calls,unexpected,reads}=await page.evaluate(()=>window.qaDownloadTrace)
    assert.deepEqual(calls,[['cancel_download','owned-qa-download','default'],['cancel_download','owned-qa-download','default']])
    assert.deepEqual(unexpected,[])
    assert.deepEqual(errors,[])
    report.calls=calls
    report.phases.push({cancelScope,noMutationOnKeep:true,readback:reads.filter(read=>read.settled>0),
      scope:'Actual mounted app and controlled native replies; no OS or physical-file mutation.'})
  } else {
  await hit(exactButton('Pause ' + downloadTitle, modal))
  await page.waitForFunction(() => typeof window.qaDownloadTrace.release === 'function')
  await closeDownloads()
  await openTasks()
  const active = row('Pause download')
  await active.getByText('Active', { exact: true }).waitFor()
  assert.equal(await active.getByRole('progressbar').getAttribute('aria-valuenow'), null)
  await shot('private-operation-pending')
  report.phases.push('genuine pause pending; indeterminate')
  await switchTo('Owned Transfer Tester', 'Guest Transfer Tester', 'qa_download_guest')
  await trigger.waitFor({ state: 'hidden' })
  await page.evaluate(() => window.qaDownloadTrace.release())
  await page.waitForFunction(() => window.qaDownloadTrace.release === null)
  assert.equal(await trigger.count(), 0)
  report.phases.push('Guest does not see owned operation while pending or after settlement')
  await switchTo('Guest Transfer Tester', 'Owned Transfer Tester', 'default')
  await openTasks()
  await active.getByText('Not confirmed', { exact: true }).waitFor()
  await shot('closed-view-not-confirmed')
  await hit(trigger)
  await openDownloads()
  await hit(exactButton('Resume download ' + downloadTitle, modal))
  await modal.getByText('Queued', { exact: true }).waitFor()
  await closeDownloads()
  await openTasks()
  await row('Resume download').getByText('Download queued.', { exact: true }).waitFor()
  await shot('confirmed-resume')
  report.phases.push('open view confirms actual queued readback, not transfer completion')
  const { calls, unexpected } = await page.evaluate(() => window.qaDownloadTrace)
  assert.deepEqual(calls, [['pause_download', 'owned-qa-download', 'default'], ['resume_download', 'owned-qa-download', 'default']])
  assert.deepEqual(unexpected, [])
  assert.deepEqual(errors, [])
  report.calls = calls
  }
} catch (error) {
  report.failure = String(error)
  throw error
} finally {
  await writeFile(path.join(out, (cancelScope?'090-cancel-readback-':'download-task-') + width + '.json'), JSON.stringify(report, null, 2) + '\n')
  await browser.close()
}
