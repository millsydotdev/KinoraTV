#!/usr/bin/env node
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const origin = new URL(process.env.KINORA_E2E_ORIGIN ?? 'http://127.0.0.1:4173').origin
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const toolPath = path.resolve(root, process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const require = existsSync(toolPath) ? createRequire(path.join(toolPath, '..', 'package.json')) : createRequire(import.meta.url)
const { chromium } = require('playwright-core')
const bundled = process.env.KINORA_CHROMIUM ? undefined : require('@sparticuz/chromium')
const binary = bundled?.default ?? bundled
const clips = await Promise.all(['ALPHA', 'BETA'].map((key) => readFile(path.resolve(process.env['KINORA_079_CLIP_' + key] ?? ''))))
const output = path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR ?? path.join(root, '.local', 'local-caption-receipt'))
await mkdir(output, { recursive: true })
const width = Number(process.env.KINORA_079_WIDTH ?? 0)
const red = process.env.KINORA_079_OLD === '1'
const hubMode = process.env.KINORA_147_HUB === '1'
const calibrationMode = process.env.KINORA_078_SUBTITLE_CALIBRATION === '1'
const inventoryMode = process.env.KINORA_078_DIRECT_INVENTORY === '1'
const retireDirectMode = process.env.KINORA_079_DIRECT_RETIREMENT === '1'
const revealMode = hubMode && process.env.KINORA_147_REVEAL === '1'
const reducedReveal = revealMode && process.env.KINORA_147_TRANSITION_REDUCED === '1'
const inactivityMode = process.env.KINORA_158_ACTIVATION
if (inactivityMode) assert.ok(['Enter', 'Space', 'keep', 'timeout', 'incidental'].includes(inactivityMode))
const incidental = inactivityMode === 'incidental'
const normalInactivityMotion = incidental && process.env.KINORA_158_MOTION === 'normal'
const focusMode = process.env.KINORA_155_FOCUS === '1'
const sha = (data) => createHash('sha256').update(data).digest('hex')
assert.ok(clips.every((c) => c.length > 30000))
assert.notEqual(sha(clips[0]), sha(clips[1]), 'Use visually distinct authored clips')
const head = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
if (process.env.KINORA_E2E_EXPECTED_SHA) assert.equal(head, process.env.KINORA_E2E_EXPECTED_SHA)
const report = {
  head, red, browser: 'Chromium', syntheticNativeCatalogue: true,
  sourceDiffSha256: sha(execFileSync('git', ['-C', root, 'diff', '--binary', 'HEAD', '--', 'src', 'src-tauri/src', 'index.html', 'package*.json', 'vite.config.*'])),
  indexSha256: sha(await readFile(path.join(root, 'dist', 'index.html'))), clipSha256: clips.map(sha), records: [], failures: [],
}
const scenes = retireDirectMode ? ['direct-retirement'] : calibrationMode || inventoryMode ? ['sidecar-offset'] : hubMode || focusMode || inactivityMode ? ['picker-next'] : ['sidecar-next', 'sidecar-off', 'picker-next', 'sidecar-offset', ...(process.env.KINORA_079_SCENE === 'sidecar-feedback' ? ['sidecar-feedback'] : [])].filter((s) => !process.env.KINORA_079_SCENE || process.env.KINORA_079_SCENE === s)
const sizes = [[1440, 900], [390, 844]].filter(([w]) => width === 0 || width === w)
assert.ok(scenes.length && sizes.length)
const seriesId = 'ls_caption_owned'
const episodeIds = ['le_caption_a', 'le_caption_b']
const seriesTitle = 'Owned Caption Series'
const titles = ['Owned Alpha Episode', 'Owned Beta Episode']
const clipUrls = Object.fromEntries(episodeIds.map((id, i) => [id, '/__kinora079/' + i + '.webm']))
const sidecarMarkers = ['Alpha delayed sidecar', 'Beta accepted sidecar']
const pickerMarkers = ['Alpha delayed file', 'Beta accepted file']
const vtt = sidecarMarkers.map((text) => 'WEBVTT\n\n00:00:00.500 --> 00:00:38.000\n' + text + '\n\n')
const srt = pickerMarkers.map((text) => '1\n00:00:00,500 --> 00:00:38,000\n' + text + '\n\n')
report.captionFixtureSha256 = { vtt: vtt.map(sha), srt: srt.map(sha) }

function seed({ seriesId, episodeIds, seriesTitle, titles, clipUrls, clipSize, focusMode, retireDirectMode }) {
  const date = 1765000000
  const lib = { lastScannedAt: date, autoScan: false, scanIntervalHours: 24 }
  const libraries = [{ ...lib, id: 'lib-owned-series', name: 'Owned Series Folder', mediaType: 'tv', folders: ['/fixture-owned/series'] }]
  const catalogue = {
    movies: [],
    series: [{
      id: seriesId, libraryId: libraries[0].id, folderPath: '/fixture-owned/series/Owned Signal Series',
      title: seriesTitle, year: 2024, artPath: null, backdropPath: null, seasons: [{
        seasonNumber: 1, episodes: episodeIds.map((id, i) => ({
          id, seriesId, title: titles[i], seasonNumber: 1, episodeNumber: i + 1, artPath: null,
          resolution: null, container: 'WEBM', fileSizeBytes: clipSize, durationSecs: 40,
          filePath: '/fixture-owned/series/Owned.Signal.' + i + '.webm',
          subtitles: [{ id: 'owned-cc-' + i, label: i === 0 ? 'Alpha authored CC' : 'Beta authored CC', lang: 'en', format: 'vtt', filePath: '/fixture-owned/series/Owned.' + i + '.vtt' }],
        })),
      }],
    }],
    music: [], totalMediaBytes: 2 * clipSize,
  }
  localStorage.setItem('kinora.version.v1', '0.6.2')
  localStorage.setItem('kinora.prefs.v2', JSON.stringify({ demoMode: focusMode, subtitles: false, viewMode: 'desktop', layoutMode: 'standard', refreshSchedule: 'manual', soundFeedback: false }))
  localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
    version: 2, status: 'completed', path: 'easy', step: 'done', interests: ['films', 'series'],
    completedSteps: [], pendingOperations: [], unresolvedRequirements: [],
    startedAt: 1, updatedAt: 2, completedAt: 2, legacyConfigured: false,
  }))
  window.isTauri = true
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} }
  window.kinora079Trace = []
  const normalFetch = window.fetch
  window.fetch = function (input, init) {
    const candidate = typeof input === 'string' ? input : input?.url ?? input?.href
    for (const [id, file] of Object.entries(clipUrls)) {
      if (candidate === 'kstream://localhost/local/' + id + '/stream') {
        window.kinora079Trace.push({ operation: 'local-stream', id, suppliedSignal: Boolean(init?.signal) })
        if (!retireDirectMode) return normalFetch.call(window, location.origin + file, init)
        // Observations only: register the application's real signal and use the
        // real browser network promise; this does not abort or resolve it.
        init?.signal?.addEventListener('abort', () => window.kinora079Trace.push({ operation: 'direct-signal-aborted', id }), { once: true })
        return normalFetch.call(window, location.origin + file, init).catch(error => {
          window.kinora079Trace.push({ operation: 'direct-fetch-rejected', id, name: error.name })
          throw error
        })
      }
    }
    for (const [i, id] of episodeIds.entries()) {
      if (candidate === 'kstream://localhost/local/' + id + '/sub-0') {
        window.kinora079Trace.push({ operation: 'local-sidecar', id })
        return normalFetch.call(window, location.origin + '/__kinora079/' + i + '.vtt', init)
      }
    }
    return normalFetch.call(window, input, init)
  }
  const realRead = FileReader.prototype.readAsText
  FileReader.prototype.readAsText = function (file, encoding) {
    if (file?.name !== 'owned-caption-alpha.srt') return realRead.call(this, file, encoding)
    window.kinora079Trace.push({ operation: 'picker-held', name: file.name })
    const reader = this
    this.addEventListener('loadend', () => window.kinora079Trace.push({ operation: 'picker-ended' }), { once: true })
    window.kinora079ReleaseFile = () => realRead.call(reader, file, encoding)
  }
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
    transformCallback: () => 0, convertFileSrc: (value) => value,
    async invoke(command) {
      switch (command) {
        case 'app_info': return { version: '0.6.2', os: 'linux', arch: 'x86_64', tauriVersion: '2.0.0' }
        case 'get_local_media_catalogue': window.kinora079Trace.push({ operation: 'local-read' }); return catalogue
        case 'get_local_libraries': return libraries
        case 'get_storage_volumes_info': return { volumes: [], totalDiskBytes: 0, availableDiskBytes: 0, usedDiskBytes: 0, percentUsed: 0, mediaIndexedBytes: 2 * clipSize, mediaItemCount: 2 }
        case 'load_sources': return { sources: [], guides: [], mappings: [], xtreamSources: [], notice: null }
        case 'check_local_media_changes':
        case 'dvr_get_recordings':
        case 'dvr_get_rules': return []
        case 'open_stream':
        case 'open_local_media_stream':
        case 'dvr_start_recording':
        case 'dvr_schedule_recording':
          window.kinora079Trace.push({ operation: 'unexpected', command })
          throw { code: 'network', message: 'Unexpected admission' }
        default: return null
      }
    },
  }
}


function gate() {
  let release
  const proof = new Promise((resolve) => { release = resolve })
  return { proof, release }
}
let browser
try {
  browser = await chromium.launch({ executablePath: process.env.KINORA_CHROMIUM ?? await binary.executablePath(), args: binary?.args, headless: true })
  for (const [w, h] of sizes) for (const scene of scenes) {
    const context = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: w < 600, forcedColors: hubMode && process.env.KINORA_147_FORCED === '1' ? 'active' : 'none', reducedMotion: (hubMode && !reducedReveal) || normalInactivityMotion ? 'no-preference' : 'reduce', serviceWorkers: 'block' })
    const page = await context.newPage()
    if (inactivityMode) await page.clock.install()
    page.setDefaultTimeout(11000)
    const hit = async (control) => w < 600 ? control.tap() : control.click()
    const capture = async (name) => page.screenshot({ path: path.join(output, w + '-' + scene + '-' + name + '.png'), animations: 'disabled' })
    const readyA = gate()
    let feedbackRequests = 0
    const heldA = gate()
    const deliveredA = gate()
    const receipts = [], faults = []
    page.on('pageerror', (e) => faults.push(e.message))
    const isHoldA = scene === 'sidecar-next' || scene === 'sidecar-off'
    const heldDirect = gate()
    const startedDirect = gate()
    const retiredFailures = []
    page.on('requestfailed', request => {
      if (request.url() === origin + clipUrls[episodeIds[0]]) retiredFailures.push(request.failure()?.errorText)
    })
    await context.route('**/*', async (route) => {
      const raw = route.request().url()
      if (raw.startsWith('data:') || raw.startsWith('blob:' + origin + '/')) return route.continue()
      const url = new URL(raw)
      if (url.origin !== origin) return route.abort()
      const fixture = url.pathname.match(/^\/__kinora079\/([01])\.(webm|vtt)$/)
      if (!fixture) return route.continue()
      const i = Number(fixture[1])
      assert.equal(route.request().method(), 'GET')
      receipts.push(url.pathname)
      if (scene === 'sidecar-feedback' && i === 0 && fixture[2] === 'vtt' && ++feedbackRequests === 1) {
        return route.fulfill({status: 200, contentType: 'text/vtt', headers: {'cache-control':'no-store'}, body: 'WEBVTT\n\n'})
      }
      if (retireDirectMode && i === 0 && fixture[2] === 'webm') {
        startedDirect.release()
        await heldDirect.proof
        // The cancelled request never receives bytes. An unaffected B response
        // below still uses real local media bytes and Chromium's own decoder.
        return
      }
      if (i === 0 && fixture[2] === 'vtt' && isHoldA) {
        readyA.release()
        await heldA.proof
      }
      await route.fulfill({
        status: 200, headers: { 'cache-control': 'no-store' },
        contentType: fixture[2] === 'webm' ? 'video/webm' : 'text/vtt',
        body: fixture[2] === 'webm' ? clips[i] : vtt[i],
      })
      if (i === 0 && fixture[2] === 'vtt' && isHoldA) deliveredA.release()
    })
    await context.addInitScript(seed, { seriesId, episodeIds, seriesTitle, titles, clipUrls, clipSize: clips[0].length, focusMode, retireDirectMode })
    const captionSelect = async (name) => {
      const caption = page.locator('.control-family-advanced').getByRole('button', { name: 'Subtitles', exact: true })
      await hit(caption)
      const menu = page.getByRole('group', { name: 'Subtitles', exact: true })
      await hit(menu.getByRole('button', { name, exact: true }))
    }
    const picker = async (i) => {
      const chosen = page.waitForEvent('filechooser')
      await captionSelect('Load Local Subtitles (.srt, .vtt)...')
      const chooser = await chosen
      await chooser.setFiles({ name: 'owned-caption-' + (i ? 'beta' : 'alpha') + '.srt', mimeType: 'application/x-subrip', buffer: Buffer.from(srt[i]) })
    }
    const sample = async (options = {}) => (await page.waitForFunction(({ last, cue, whenEmpty, startedAt, identity, distinct }) => {
      const video = [...document.querySelectorAll('video')].find((v) => v.videoWidth === 640 && v.videoHeight === 360 && v.readyState >= 2)
      if (!video || video.paused || video.currentTime < 0.65 || (last && video.currentTime - last < 0.45)) return
      if (!window.kinora079Video) {
        window.kinora079Video = video
        window.kinora079InitialSource = video.currentSrc
      }
      if (identity && window.kinora079Video !== video) return
      if (distinct && (!video.currentSrc || window.kinora079InitialSource === video.currentSrc)) return
      const tracks = [...video.querySelectorAll('track')].map((track) => ({
        label: track.label, loaded: track.readyState, mode: track.track.mode,
        all: [...(track.track.cues ?? [])].map((c) => [c.text, c.startTime, c.endTime]),
        active: [...(track.track.activeCues ?? [])].map((c) => [c.text, c.startTime, c.endTime]),
      }))
      if (whenEmpty && tracks.length !== 0) return
      if (cue && !tracks.some((t) => t.loaded === 2 && t.mode === 'showing' && t.active.some((c) => c[0] === cue &&
        (startedAt === undefined || Math.abs(c[1] - startedAt) < 0.015)))) return
      return { time: video.currentTime, frames: video.getVideoPlaybackQuality().totalVideoFrames, sameVideo: window.kinora079Video === video, tracks }
    }, options)).jsonValue()
    try {
      const documentResponse = await page.goto(origin + (focusMode ? '/series/ninth-ward' : '/series/' + encodeURIComponent('local-series:' + seriesId)), { waitUntil: 'domcontentloaded' })
      if (incidental || inactivityMode === 'timeout' || inventoryMode || retireDirectMode) {
        assert.equal(documentResponse?.status(), 200)
        assert.equal(sha(await documentResponse.body()), report.indexSha256, 'Serve the exact locally built preview')
      }
      await page.getByRole('heading', { name: focusMode ? 'The Ninth Ward' : seriesTitle, exact: true }).waitFor()
      if (focusMode) {
        const open = async (episodeId) => {
          await page.goto(origin + '/series/ninth-ward/episode/' + episodeId, { waitUntil: 'domcontentloaded' })
        }
        const dialog = page.getByRole('dialog')
        const nav = (side) => dialog.locator('button.episode-nav-link.is-' + side)
        const verify = async (from, to, title) => {
          await nav(from).focus()
          await page.keyboard.press('Enter')
          await dialog.getByRole('heading', { name: title, exact: true }).waitFor()
          assert.equal(await nav(from).count(), 0, 'Boundary must remove the initiating button')
          const lost = await page.evaluate(() => document.activeElement === document.body)
          assert.equal(lost, red)
          if (!red) {
            assert.equal(await nav(to).evaluate((el) => el === document.activeElement), true)
            await page.keyboard.press('Tab')
            assert.equal(await dialog.evaluate((el) => el.contains(document.activeElement)), true)
          }
          return lost
        }
        await open('s1e5')
        const finaleLost = await verify('next', 'prev', 'Terminus')
        await open('s1e2')
        const firstLost = await verify('prev', 'next', 'Under the Line')
        report.records.push({ scope: '155-episode-boundary-focus', w, h, finaleLost, firstLost })
        continue
      }
      await hit(page.locator('.detail-actions').getByRole('link', { name: 'Play S1 E1', exact: true }))
      await page.waitForURL((url) => decodeURIComponent(url.pathname) === '/watch/local-episode:' + episodeIds[0])
      if (retireDirectMode) {
        const started = await Promise.race([
          startedDirect.proof.then(() => true),
          new Promise(resolve => setTimeout(() => resolve(false), 6000)),
        ])
        assert.ok(started, 'Alpha binary request reached the held fixture')
        await page.evaluate(() => {
          const v = document.querySelector('.player-video')
          if (!(v instanceof HTMLVideoElement) || v.readyState >= 2) throw new Error('Alpha must not have decoded')
          window.kinora079RetiringVideo = v
        })
        await hit(page.getByRole('link', { name: /^Next episode,/i }))
        await page.waitForURL(url => decodeURIComponent(url.pathname) === '/watch/local-episode:' + episodeIds[1])
        const beta = await sample()
        const trace = await page.evaluate(() => window.kinora079Trace)
        const alphaFetch = trace.find(r => r.id === episodeIds[0] && r.operation === 'local-stream')
        assert.ok(alphaFetch?.suppliedSignal, 'pending local decoder bytes must be cancellable')
        await page.waitForFunction(id => window.kinora079Trace.some(r =>
          r.id === id && r.operation === 'direct-fetch-rejected' && r.name === 'AbortError'), episodeIds[0])
        const after = await sample({ identity: true, last: beta.time })
        const finalTrace = await page.evaluate(() => window.kinora079Trace)
        assert.equal(finalTrace.filter(r => r.id === episodeIds[0] && r.operation === 'direct-signal-aborted').length, 1)
        assert.equal(finalTrace.filter(r => r.id === episodeIds[1] && r.operation === 'direct-signal-aborted').length, 0)
        assert.equal(await page.evaluate(() => window.kinora079Video === window.kinora079RetiringVideo), true)
        assert.ok(after.frames > beta.frames && after.sameVideo)
        assert.deepEqual(receipts, [clipUrls[episodeIds[0]], clipUrls[episodeIds[1]]])
        assert.deepEqual(faults, [])
        heldDirect.release()
        await capture('retired-direct-request-next-episode-decoding')
        report.records.push({ w, h, scene, beta, after, trace: finalTrace, retiredFailures, receipts })
        continue
      }
      const a = await sample()
      assert.ok(a.frames > 0)
      assert.equal(a.tracks.length, 0, 'Fixture must start without auto-selected captions')
      assert.deepEqual(receipts.filter((r) => r.endsWith('.webm')), [clipUrls[episodeIds[0]]])
      if (inventoryMode) {
        // The direct decoded WebM fixture has no container caption stream.
        // Import a real local SRT; its HTMLTrack must not become an embedded choice.
        await picker(1)
        const loaded = await sample({ cue: pickerMarkers[1], identity: true, last: a.time })
        assert.equal(loaded.tracks.length, 1)
        assert.equal(loaded.tracks[0].label, 'owned-caption-beta')
        await hit(page.getByTestId('player-control-hub-btn'))
        const hub = page.getByTestId('player-control-hub')
        await hit(hub.getByTestId('pch-cat-subtitles'))
        const external = hub.getByRole('group', { name: 'Loaded external captions', exact: true })
        await external.getByText('owned-caption-beta.srt', { exact: true }).waitFor()
        assert.equal(await hub.getByRole('group', { name: 'Caption track selection', exact: true }).count(), 0,
          'a directly attached external HTMLTrack must not also appear as a stream caption')
        await capture('direct-media-one-caption-owner')
        await hit(external.getByRole('button', { name: 'Remove loaded file', exact: true }))
        await external.waitFor({ state: 'hidden' })
        const cleaned = await sample({ whenEmpty: true, identity: true, last: loaded.time })
        assert.ok(cleaned.sameVideo && cleaned.frames > loaded.frames)
        assert.deepEqual(receipts, [clipUrls[episodeIds[0]]], 'Remove must not reopen media or auto-load its available sidecar')
        assert.deepEqual(faults, [])
        report.records.push({ w, h, scope: '078-direct-caption-inventory', loaded, cleaned, receipts })
        continue
      }
      if (calibrationMode) {
        await captionSelect('Alpha authored CC (Sidecar)')
        const before = await sample({ cue: sidecarMarkers[0], identity: true })
        await hit(page.getByTestId('player-control-hub-btn'))
        const hub = page.getByTestId('player-control-hub')
        await hit(hub.getByTestId('pch-cat-subtitles'))
        const preview = hub.getByTestId('pch-subtitle-sample')
        const stageStyle = () => preview.evaluate(el => {
          const cs = getComputedStyle(el)
          const video = window.kinora079Video
          const cue = getComputedStyle(video)
          return { color: cs.color, bg: cs.backgroundColor, shadow: cs.textShadow, font: cs.fontSize,
            cueColor: cue.getPropertyValue('--cue-color').trim(), cueEdge: cue.getPropertyValue('--cue-soft-shadow').trim(),
            cueScale: cue.getPropertyValue('--cue-font-scale').trim(), shadowMode: video.classList.contains('cue-shadow'),
            cueShadowRule: Array.from(document.styleSheets).flatMap(sheet => {
              try { return Array.from(sheet.cssRules || []) } catch { return [] }
            }).find(rule => rule.selectorText === '.player-video.cue-shadow::cue')?.style.textShadow }
        })
        const initial = await stageStyle()
        assert.equal(initial.shadowMode, true, 'actual media uses the shadow caption style')
        assert.equal(initial.bg, 'rgba(0, 0, 0, 0)', 'Shadow preview must not draw a Boxed backdrop')
        assert.equal(await hub.getByRole('slider', { name: /Backdrop \(Boxed style only\)/ }).isDisabled(), true)
        assert.ok(initial.shadow !== 'none')
        await capture('shadow-mode-authored-caption-and-preview')
        await hit(hub.getByRole('button', { name: 'Subtitle edge: On', exact: true }))
        await hit(hub.getByRole('button', { name: 'Subtitle color #fde047', exact: true }))
        const bigger = hub.getByRole('slider', { name: /^Font Size/ })
        await bigger.focus()
        await bigger.press('ArrowRight')
        const changed = await stageStyle()
        assert.equal(changed.shadow, 'none')
        assert.equal(changed.cueEdge, 'none')
        assert.match(changed.cueShadowRule, /var\(--cue-soft-shadow/)
        assert.equal(changed.color, 'rgb(253, 224, 71)')
        assert.equal(changed.cueColor, '#fde047')
        assert.ok(parseFloat(changed.font) > parseFloat(initial.font) && Number(changed.cueScale) > Number(initial.cueScale))
        const after = await sample({ cue: sidecarMarkers[0], identity: true, last: before.time })
        assert.ok(after.sameVideo && after.frames > before.frames)
        assert.deepEqual(receipts.filter(r => r.endsWith('.webm')), [clipUrls[episodeIds[0]]])
        assert.deepEqual(faults, [])
        await capture('live-cue-keeps-playing-after-styling')
        report.records.push({ w, h, scene, calibration:'shadow-with-active-sidecar', before, after, initial, changed, receipts })
        continue
      }
      if (hubMode) {
        const forced = process.env.KINORA_147_FORCED === '1'
        assert.equal(await page.evaluate(()=>matchMedia('(forced-colors: active)').matches),forced)
        await page.mouse.move(w/2, h-25)
        const trigger=page.getByTestId('player-control-hub-btn')
        if(revealMode){
          assert.equal(await trigger.getAttribute('aria-expanded'),'false')
          assert.equal(await trigger.getAttribute('data-tip'),'Control Centre (O)')
        }
        if(revealMode)assert.equal(await page.evaluate(()=>matchMedia('(prefers-reduced-motion: reduce)').matches),reducedReveal)
        if(revealMode)await page.evaluate(()=>{
          const frames=[], events=[];
          window.kinora147Transition={frames,events,done:false};
          const selector='.player-drawer';
          const onAnim=e=>{
            if(e.target.matches(selector)) events.push([e.type,e.animationName,e.elapsedTime]);
          };
          for(const type of ['animationstart','animationend','animationcancel'])document.addEventListener(type,onAnim,true);
          const start=performance.now();
          let mounted;
          function sample(t){
            const drawer=document.querySelector(selector);
            const hub=drawer?.querySelector('[data-testid="player-control-hub"]');
            const close=hub?.querySelector('[aria-label="Close Playback Control Hub"]');
            if(drawer&&close){
              mounted??=t;
              const b=drawer.getBoundingClientRect(),c=close.getBoundingClientRect();
              const element=document.elementFromPoint(c.x+c.width/2,c.y+c.height/2);
              const style=getComputedStyle(drawer);
              frames.push({ms:t-mounted,x:b.x,transform:style.transform,name:style.animationName,
                duration:style.animationDuration, closeHit:!!element&&close.contains(element),
                sameVideo:window.kinora079Video?.isConnected===true,
                time:window.kinora079Video?.currentTime,
                focused:hub.contains(document.activeElement)});
            }
            if(t-start<4000&&(mounted===undefined||t-mounted<450))requestAnimationFrame(sample);
            else{
              for(const type of ['animationstart','animationend','animationcancel'])document.removeEventListener(type,onAnim,true);
              window.kinora147Transition.done=true;
            }
          }
          requestAnimationFrame(sample);
        });
        await trigger.click()
        const hub=page.getByTestId('player-control-hub')
        await hub.waitFor()
        if(revealMode){
          assert.equal(await trigger.getAttribute('aria-expanded'),'true')
          assert.equal(await trigger.getAttribute('data-tip'),null)
          assert.equal(await trigger.evaluate(el=>getComputedStyle(el,'::after').content),'none')
        }
        const close=hub.getByRole('button',{name:'Close Playback Control Hub',exact:true})
        let reveal
        if(revealMode){
        await page.waitForFunction(()=>window.kinora147Transition.done)
        const transition=await page.evaluate(()=>window.kinora147Transition)
        assert.ok(transition.frames.length>=2)
        const first=transition.frames[0],settled=transition.frames.at(-1)
        assert.ok(transition.frames.every(f=>f.sameVideo))
        assert.ok(settled.closeHit&&settled.focused)
        assert.ok(settled.time>first.time)
        if(reducedReveal){
          assert.equal(first.name,'none')
          assert.ok(first.closeHit)
          assert.ok(!transition.events.some(e=>e[1]==='drawerSlide'))
        }else{
          assert.ok(transition.events.some(e=>e[0]==='animationstart'&&e[1]==='drawerSlide'))
          assert.ok(transition.events.some(e=>e[0]==='animationend'&&e[1]==='drawerSlide'))
          assert.ok(transition.frames.some(f=>f.x>settled.x+3))
        }
        reveal={firstUsable:transition.frames.find(f=>f.closeHit),settled,transition,reduced:reducedReveal}
        }
        const b=await sample({identity:true,last:a.time})
        const material=await hub.evaluate(e=>{
          const drawer=e.closest('.player-drawer')
          const read=n=>{const s=getComputedStyle(n);return {backdrop:s.backdropFilter,fill:s.backgroundColor,border:s.borderColor,shadow:s.boxShadow}}
          return {hub:read(e),drawer:read(drawer),role:e.dataset.materialSurface}
        })
        assert.equal(material.role,'playerHub')
        if(forced){assert.equal(material.hub.backdrop,'none');assert.equal(material.drawer.backdrop,'none')}
        assert.ok(b.frames>a.frames)
        await capture('147-playing-hub-'+(forced?'forced':'normal'))
        await close.click()
        await hub.waitFor({state:'hidden'})
        if(revealMode){
          assert.equal(await trigger.getAttribute('aria-expanded'),'false')
          assert.equal(await trigger.getAttribute('data-tip'),'Control Centre (O)')
        }
        const after=await sample({identity:true,last:b.time})
        assert.ok(after.frames>b.frames)
        report.records.push({scope:'147-live-hub',forced,w,h,material,frames:[a.frames,b.frames,after.frames],...(reveal?{reveal}:{})})
        continue
      }
      if (inactivityMode) {
        const mode = inactivityMode
        const prompt=page.getByRole('dialog',{name:'Are you still watching?',exact:true})
        const stop=prompt.getByRole('button',{name:'Stop playback',exact:true})
        const keep=prompt.getByRole('button',{name:'Confirm still watching and continue playback',exact:true})
        // Advance only the browser test scheduler across the real three-hour
        // limit. Production timing and the open prompt's real video are unchanged.
        await page.clock.fastForward(3*60*60*1000+500)
        await prompt.waitFor()
        assert.ok(await keep.evaluate(e=>e===document.activeElement))
        if (incidental) {
          await page.keyboard.press('Shift+Tab')
          assert.ok(await stop.evaluate(e=>e===document.activeElement), 'Shift+Tab wraps from Keep to Stop')
          await page.keyboard.press('Tab')
          assert.ok(await keep.evaluate(e=>e===document.activeElement), 'Tab wraps from Stop to Keep')
        }
        await page.keyboard.press('Tab')
        // Incidental input must not auto-confirm a prompt.
        assert.ok(await stop.evaluate(e=>e===document.activeElement))
        const counter=prompt.locator('.inactivity-countdown-badge')
        const before=parseInt(await counter.innerText(),10)
        let dialogMotion, input, during, afterInput
        if (incidental) {
          dialogMotion = await prompt.evaluate(e => ({
            animation: getComputedStyle(e).animationName,
            duration: getComputedStyle(e).animationDuration,
            systemReduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
          }))
          assert.equal(dialogMotion.systemReduced, !normalInactivityMotion)
          assert.equal(dialogMotion.duration, normalInactivityMotion ? '0.25s' : '0s')
          assert.ok(before === 60 || before === 59, 'Unmodified 60-second grace period')
          const copy = prompt.locator('#inactivity-desc')
          if (w < 600) {
            await copy.tap()
            // A passive tap may legitimately clear focus; the next two Tabs
            // must stay within the dialog rather than reaching player controls.
            assert.equal(await prompt.isVisible(), true, 'Passive touch must not acknowledge the prompt')
            await page.keyboard.press('Tab')
            assert.ok(await keep.evaluate(e=>e===document.activeElement))
            await page.keyboard.press('Tab')
            assert.ok(await stop.evaluate(e=>e===document.activeElement))
            input = 'passive touch, keyboard containment'
          } else {
            await page.mouse.move(5, 5)
            await copy.hover()
            assert.equal(await prompt.isVisible(), true, 'Pointer motion must not acknowledge the prompt')
            assert.ok(await stop.evaluate(e=>e===document.activeElement), 'Pointer motion must not steal Stop focus')
            input = 'pointer movement and hover'
          }
          // Refresh the sample at the open-prompt boundary, then require
          // another advancing sample before deciding to Keep watching.
          during = await sample({identity:true,last:a.time})
          afterInput = await sample({identity:true,last:during.time})
          assert.ok(afterInput.frames > during.frames && afterInput.sameVideo)
          assert.equal(await prompt.isVisible(), true)
        }
        const beforeTick = parseInt(await counter.innerText(), 10)
        await page.clock.runFor(1000)
        assert.equal(parseInt(await counter.innerText(),10),beforeTick-1)
        assert.ok(await stop.evaluate(e=>e===document.activeElement))
        if(mode==='keep' || incidental){
          await page.keyboard.press('Shift+Tab')
          assert.ok(await keep.evaluate(e=>e===document.activeElement))
          await page.keyboard.press('Enter')
        } else if (mode === 'timeout') {
          const noticeText = 'Playback paused due to inactivity'
          const notice = page.locator('.ds-toast-stack').getByText(noticeText,{exact:true})
          const trace = {scope:'158-timeout-scheduler', w, h, before, beforeTick, samples:[]}
          ;(report.inactivityTimeoutTraces ??= []).push(trace)
          const readState = async (advancedMs) => page.evaluate(({ advancedMs, noticeText }) => {
            const video = window.kinora079Video
            const prompt = document.getElementById('inactivity-title')?.closest('[role="dialog"]')
            const countdown = prompt?.querySelector('.inactivity-countdown-badge')
            const notice = [...document.querySelectorAll('.ds-toast-stack .kinora-notice-message')]
              .find(el => el.textContent?.trim() === noticeText)
            const history = JSON.parse(localStorage.getItem('kinora.notifications.v1') ?? '[]')
            return { advancedMs, now: Date.now(), countdown: countdown ? Number.parseInt(countdown.textContent, 10) : null,
              promptVisible: Boolean(prompt?.getClientRects().length),
              videoTime: video?.currentTime, decodedFrames: video?.getVideoPlaybackQuality().totalVideoFrames,
              paused: video?.paused, ended: video?.ended, readyState: video?.readyState,
              sameSource: Boolean(video?.isConnected && video.currentSrc === window.kinora079InitialSource),
              noticeInDOM: Boolean(notice), noticeHistoryCount: history.filter(item => item.message === noticeText).length }
          }, { advancedMs, noticeText })
          let last = await readState(0)
          trace.samples.push(last)
          assert.equal(last.paused, false)
          assert.ok(last.countdown > 0 && last.promptVisible)
          // runFor executes each due callback in time order. fastForward moves
          // overdue callbacks to the destination and may coalesce interval ticks.
          const remaining = last.countdown
          for (let second = 1; second <= remaining + 1; second++) {
            await page.clock.runFor(1000)
            last = await readState(second * 1000)
            trace.samples.push(last)
            if (!last.promptVisible || last.paused) break
          }
          // Browser media events and React's commit can finish after the
          // scheduled callbacks. Do not advance virtual time past the toast.
          try {
            await page.waitForFunction(() => {
              const video = window.kinora079Video
              return video?.isConnected && video.currentSrc === window.kinora079InitialSource && video.paused && !video.ended
            }, undefined, { timeout: 3000 })
            await notice.waitFor({state:'visible',timeout:3000})
          } finally {
            trace.settled = await readState(last.advancedMs)
          }
          assert.equal(trace.settled.noticeHistoryCount, 1, 'Retain exactly one truthful inactivity notice')
          assert.equal(trace.settled.promptVisible, false, 'Timeout resolves the prompt')
          assert.ok(trace.settled.decodedFrames > a.frames && trace.settled.sameSource, 'Do not substitute EOF or a different media owner')
        } else await page.keyboard.press(mode)
        await prompt.waitFor({state:'hidden'})
        if(mode==='keep' || incidental){
          const last = afterInput ?? a
          const still=await sample({identity:true,last:last.time})
          assert.ok(still.frames>last.frames && still.sameVideo)
          if (incidental) {
            const expectedVideo = clipUrls[episodeIds[0]]
            assert.deepEqual(receipts.filter(r=>r.endsWith('.webm')), [expectedVideo], 'Keep must not readmit the player source')
            assert.deepEqual(faults, [])
            report.records.push({scope:'158-inactivity-incidental-input', w, h, input, dialogMotion,
              scheduler:'Only browser time advanced across the real 3-hour threshold; 60-second grace unchanged',
              before, beforeTick, afterTick:beforeTick-1, frames:[a.frames,during.frames,afterInput.frames,still.frames],
              sameVideo:still.sameVideo, receipts})
            continue
          }
        }else await page.waitForFunction(()=>{
          const v=window.kinora079Video
          return v?.isConnected&&v.currentSrc===window.kinora079InitialSource&&v.paused&&!v.ended
        })
        report.records.push({scope:'inactivity-prompt',mode,initialDecode:a.frames})
        continue
      }
      let b, final
      if (scene === 'sidecar-feedback') {
        const name = 'Alpha authored CC (Sidecar)'
        await captionSelect(name)
        const before = a
        if (red) {
          await page.getByText(/Applied subtitles: Alpha authored CC/).first().waitFor()
          await sample({last: before.time, identity: true, whenEmpty: true})
        } else {
          await page.getByText('No subtitle cues found in the selected track.', { exact: true }).waitFor()
          assert.equal(await page.getByText(/Applied subtitles: Alpha authored CC/).count(), 0)
          assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('kinora.prefs.v2') || '{}').subtitles), false)
          const failed = await sample({last: before.time, identity: true, whenEmpty: true})
          await captionSelect(name)
          const accepted = await sample({cue: sidecarMarkers[0], last: failed.time, identity: true})
          assert.ok(accepted.frames > failed.frames && accepted.sameVideo)
          await page.getByText(/Applied subtitles: Alpha authored CC/).first().waitFor()
        }
        assert.deepEqual(receipts.filter(r=>r.endsWith('.webm')), [clipUrls[episodeIds[0]]])
        assert.deepEqual(faults, [])
        report.records.push({w,h,scene,red,feedbackRequests,identity:true,receipts})
        continue
      }
      if (scene === 'sidecar-offset') {
        await captionSelect('Alpha authored CC (Sidecar)')
        b = await sample({ cue: sidecarMarkers[0], startedAt: 0.5, identity: true })
        const menuButton = page.locator('.control-family-advanced').getByRole('button', { name: 'Subtitles', exact: true })
        await hit(menuButton)
        await hit(page.getByRole('group', { name: 'Subtitles', exact: true }).getByRole('button', { name: '+250ms', exact: true }))
        final = await sample({ cue: sidecarMarkers[0], startedAt: red ? 0.5 : 0.75, last: b.time, identity: true })
      } else {
        if (scene === 'picker-next') {
          await picker(0)
          await page.waitForFunction(() => window.kinora079Trace.some((p) => p.operation === 'picker-held'))
        } else {
          const started = Promise.race([readyA.proof, page.waitForRequest((r) => r.url() === origin + '/__kinora079/0.vtt')])
          await captionSelect('Alpha authored CC (Sidecar)')
          await started
          await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Authored Alpha sidecar hold was not reached')), 6000)
            readyA.proof.then(value => { clearTimeout(timer); resolve(value) }, error => { clearTimeout(timer); reject(error) })
          })
        }
        if (scene === 'sidecar-off') {
          await captionSelect('Off')
          b = await sample({ whenEmpty: true, identity: true })
        } else {
          await hit(page.getByRole('link', { name: /^Next episode,/i }))
          await page.waitForURL((url) => decodeURIComponent(url.pathname) === '/watch/local-episode:' + episodeIds[1])
          const enteringB = await sample({ whenEmpty: true, identity: true, distinct: true })
          assert.ok(enteringB.frames > 0 && enteringB.sameVideo)
          if (scene === 'picker-next') await picker(1)
          else await captionSelect('Beta authored CC (Sidecar)')
          b = await sample({ cue: scene === 'picker-next' ? pickerMarkers[1] : sidecarMarkers[1], identity: true })
        }
        if (scene === 'picker-next') {
          await page.evaluate(() => window.kinora079ReleaseFile())
          await page.waitForFunction(() => window.kinora079Trace.some((p) => p.operation === 'picker-ended'))
        } else {
          const done = page.waitForResponse((res) => res.url() === origin + '/__kinora079/0.vtt')
          heldA.release()
          assert.equal((await done).status(), 200)
          await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Authored Alpha sidecar delivery did not settle')), 6000)
            // A stale response is discarded after headers, so Chromium need not consume its body.
            deliveredA.proof.then(value => { clearTimeout(timer); resolve(value) }, error => { clearTimeout(timer); reject(error) })
          })
        }
        const confirmedB = scene === 'picker-next' ? pickerMarkers[1] : sidecarMarkers[1]
        const oldAlpha = scene === 'picker-next' ? pickerMarkers[0] : sidecarMarkers[0]
        final = await sample({
          cue: red ? oldAlpha : scene === 'sidecar-off' ? undefined : confirmedB,
          whenEmpty: !red && scene === 'sidecar-off', last: b.time, identity: true,
        })
        const savedSubtitle = await page.evaluate(() => JSON.parse(localStorage.getItem('kinora.prefs.v2') || '{}').subtitles)
        assert.equal(savedSubtitle, red || scene !== 'sidecar-off')
      }
      // The old build may keep an additional DOM track: the stale active cue, not the element count, proves RED.
      if (!red) assert.equal(final.tracks.length, scene === 'sidecar-off' ? 0 : 1)
      assert.ok(final.frames > b.frames && final.sameVideo, 'real decoder kept advancing on the same node')
      const expectedVideos = scene.endsWith('-next') ? [clipUrls[episodeIds[0]], clipUrls[episodeIds[1]]] : [clipUrls[episodeIds[0]]]
      assert.deepEqual(receipts.filter((r) => r.endsWith('.webm')), expectedVideos, 'caption action never readmits video')
      const trace = await page.evaluate(() => window.kinora079Trace)
      assert.equal(trace.filter((r) => r.operation === 'unexpected').length, 0, JSON.stringify(trace))
      assert.deepEqual(faults, [])
      if (scene === 'sidecar-offset') {
        const k = page.getByRole('group', { name: 'Subtitles', exact: true })
        await k.getByRole('button', { name: '+250ms', exact: true }).press('Escape')
      }
      await capture('caption-receipt')
      report.records.push({ w, h, scene, a, b, final, trace, receipts })
    } catch (err) {
      report.failures.push({ w, h, scene, error: String(err), stack: err?.stack, receipts, faults })
      await capture('fails').catch(() => {})
    } finally {
      heldA.release()
      heldDirect.release()
      await context.close()
    }
  }
} finally {
  await browser?.close()
  await writeFile(path.join(output, 'result.json'), JSON.stringify(report, null, 2) + '\n')
}
console.log(JSON.stringify(report, null, 2))
assert.equal(report.failures.length, 0)
assert.equal(report.records.length, sizes.length * scenes.length)