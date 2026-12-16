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
try {
  await context.route('**/*', route => {
    const u = new URL(route.request().url())
    return u.origin === origin || u.protocol === 'data:' ? route.continue() : route.abort()
  })
  await context.addInitScript(({ downloadTitle }) => {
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
    const trace = window.qaDownloadTrace = { calls, release: null, unexpected: [] }
    window.isTauri = true
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} }
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback() { return 1 }, unregisterCallback() {}, convertFileSrc: v => v,
      async invoke(cmd, args = {}) {
        switch (cmd) {
          case 'app_info': return { version: '0.6.2', os: 'linux', arch: 'x86_64', tauriVersion: '2.0.0' }
          case 'get_platform_mode': return { mode: 'desktop', isServerActive: false, activeConnections: 0, trustedDevicesCount: 0 }
          case 'get_downloads': return [item]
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
          case 'open_stream': case 'start_download': case 'delete_download': case 'cancel_download':
            trace.unexpected.push(cmd); throw Error('No media or storage mutation authorized in this projection replay.')
          case 'plugin:event|listen': return 1
          default: return null
        }
      },
    }
  }, { downloadTitle })
  await page.goto(origin + '/library', { waitUntil: 'domcontentloaded' })
  const hit = el => touch ? el.tap() : el.click()
  const exactButton = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  const modal = page.getByRole('dialog', { name: 'Downloads & Offline Playback', exact: true })
  const click = l => touch?l.tap():l.click()
  await click(exactButton('Downloads'))
  await modal.waitFor()
  const all=modal.getByRole('tab',{name:'All (1)',exact:true});
  const queue=modal.getByRole('tab',{name:'Queue (1)',exact:true});
  const done=modal.getByRole('tab',{name:'Completed (0)',exact:true});
  const query=modal.getByRole('searchbox',{name:'Search downloads by title',exact:true});
  await all.waitFor()
  const red=process.env.KINORA_151_BASELINE==='1';
  if(!touch){
    await all.focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await queue.getAttribute('aria-selected'),red?'false':'true');
    assert.equal(await queue.evaluate(el=>el===document.activeElement),true);
    if(red)assert.equal(await all.evaluate(el=>el.tabIndex),0);
    if(!red) {
      await page.keyboard.press('End')
      assert.equal(await done.getAttribute('aria-selected'),'true')
      await page.keyboard.press('Tab')
      assert.ok(await query.evaluate(el=>el===document.activeElement))
      await page.keyboard.press('Shift+Tab')
      assert.ok(await done.evaluate(el=>el===document.activeElement))
    }
  }
  await click(queue);
  await query.fill('Owned QA');
  await modal.getByText(downloadTitle,{exact:true}).waitFor();
  await click(done);
  assert.equal(await query.inputValue(),'Owned QA');
  await modal.getByText('No completed downloads yet',{exact:true}).waitFor();
  if(!red) {
    const panel=modal.getByRole('tabpanel',{name:'Completed (0)',exact:true});
    await panel.waitFor();
    assert.equal(await done.getAttribute('aria-controls'),await panel.getAttribute('id'));
  }
  await click(queue);
  await modal.getByText(downloadTitle,{exact:true}).waitFor();
  await click(exactButton('Close',modal));
  await modal.waitFor({state:'hidden'});
  const trace=await page.evaluate(()=>window.qaDownloadTrace)
  assert.deepEqual(trace.calls,[]);assert.deepEqual(trace.unexpected,[]);assert.deepEqual(errors,[])
  report.phases.push('real Downloads status filters, search preserved, no mutation');
} catch (error) {
  report.failure = String(error)
  throw error
} finally {
  await writeFile(path.join(out, 'downloads-filter-tabs-' + width + '.json'), JSON.stringify(report, null, 2) + '\n')
  await browser.close()
}
