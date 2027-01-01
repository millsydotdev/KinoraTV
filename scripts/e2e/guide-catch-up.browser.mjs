#!/usr/bin/env node
// Actual built-app regression: scoped Guide receipts and Catch-Up admission, with an owned local video.
// Only the native data boundary is a fixture. All controls, requests, state labels and playback are product code.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'
import { installBrowserFullscreenIpc, assertBrowserFullscreenReceipt } from './fixtures/browser-fullscreen-ipc.mjs'
import { fileURLToPath } from 'node:url'

const root = path.resolve(process.env.KINORA_APP_ROOT ?? fileURLToPath(new URL('../../', import.meta.url)))
const dist = path.resolve(process.env.KINORA_APP_DIST ?? path.join(root, 'dist'))
const tools = path.resolve(root, process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const require = createRequire(path.join(tools, '..', 'package.json'))
const { chromium } = require('playwright-core')
const bundled = process.env.KINORA_CHROMIUM ? null : require('@sparticuz/chromium')
const binary = bundled?.default ?? bundled
const onlyScene = process.env.KINORA_GUIDE_E2E_SCENE ?? 'all'
const materialWitness=process.env.KINORA_149_MATERIAL_WITNESS??''
assert.ok(['','full','lightweight','solid','reduced-transparency','forced-colors'].includes(materialWitness))
if(materialWitness)assert.equal(onlyScene,'catch-up','Material consumer witness is isolated to the real Catch-up/Player route')
const onlyWidth = Number(process.env.KINORA_GUIDE_E2E_WIDTH ?? 0)
const profileNegative = process.env.KINORA_GUIDE_PROFILE_NEGATIVE === '1'
if (profileNegative) assert.ok(['mini-guide-midnight-077','guide-mixed-080'].includes(onlyScene),'Run the explicit unavailable-profile witness as a separate Guide scene')
const mobileStatus = process.env.KINORA_062_GUIDE_STATUS === '1'
if (mobileStatus) assert.ok(['guide','guide-unused-dates-062'].includes(onlyScene),'Run exact Retry and Match scenes independently')
const cornerCountOnly=process.env.KINORA_062_GUIDE_COUNT_SCOPE==='10000'
if(process.env.KINORA_062_GUIDE_COUNT_SCOPE){assert.ok(cornerCountOnly&&!mobileStatus,'Use exact separate 10000-channel corner scope');assert.equal(onlyScene,'guide')}
const overviewScope = process.env.KINORA_C14_OVERVIEW_SCOPE
if (overviewScope) {
  assert.ok(['red','green'].includes(overviewScope))
  assert.equal(onlyScene, 'guide-category-keys-107')
  assert.notEqual(process.env.KINORA_C14_TOOL_SCOPE,'1')
}
const d11MiniRetry = process.env.KINORA_D11_MINI_RETRY === '1'
const guideCascade = process.env.KINORA_153_GUIDE_CASCADE
const guideRole = process.env.KINORA_152_CATEGORY_ROLE
if (guideRole) {
  assert.ok(['baseline', 'candidate'].includes(guideRole) && !guideCascade)
  assert.equal(onlyScene, 'guide-long-group-062')
  assert.notEqual(process.env.KINORA_156_DENSITY, '1')
}
if (guideCascade) {
  assert.ok(['baseline', 'candidate'].includes(guideCascade))
  assert.equal(onlyScene, 'guide-long-group-062')
  assert.notEqual(process.env.KINORA_156_DENSITY, '1', 'Replay the two Appearance audits separately')
}
const guideBadgeScene = 'guide-catchup-badges-063'
const guideRecordingBadgeScene = 'guide-dvr-markers-063'
const sportsCatalogueScene = 'sports-scheduled-content-274'
const guideRouteTuneScene = 'guide-route-tune-107'
const playerHubChannelOwnershipScene = 'player-hub-channel-owner-107'
const numericZap = process.env.KINORA_076_NUMERIC_ZAP ?? ''
if (numericZap) {
  assert.ok(['red','green'].includes(numericZap))
  assert.equal(onlyScene, playerHubChannelOwnershipScene)
}
const interfaceLevelScene = 'interface-sound-level-220'
const interfaceFavouriteScene = 'interface-guide-favourite-220'
const interfaceBurstScene = 'interface-feedback-burst-220'
const guideCategoryKeysScene = 'guide-category-keys-107'
const hubConfigScene = 'broadcast-hub-layout-077'
const miniMidnightScene = 'mini-guide-midnight-077'
const playerHubFocusScene = 'player-hub-focus-066'
const guideLongGroupScene = 'guide-long-group-062'
const guideUnusedDatesScene = 'guide-unused-dates-062'
const nonseekScene = 'nonseek-live-076'
const nonseekMode = process.env.KINORA_076_NONSEEK_MODE ?? 'observe'
assert.ok(['observe','red','green'].includes(nonseekMode))
const nonseekHandle = 'http://kstream.localhost/' + 'd'.repeat(32)
const timeDraftMode = process.env.KINORA_062_TIME_DRAFT ?? 'green'
assert.ok(['red','green'].includes(timeDraftMode))
const guideTimeDraftScenes = ['time-custom-062', 'time-custom-spring-062']
const guideFoldHourScene = 'time-custom-fold-062'
const guideFoldHourMode = process.env.KINORA_062_CUSTOM_FOLD ?? 'green'
assert.ok(['red','green'].includes(guideFoldHourMode))
const spacingAudit = process.env.KINORA_156_DENSITY === '1'
if (spacingAudit) assert.equal(onlyScene, guideLongGroupScene)
const longGuideGroup = 'Regional Premium · Cinema · Documentary · International · Children’s Learning and Education · Local Culture · Live Events and Regional Public Service · Community Specials and Simulcasts · International Satellite and Terrestrial Backup'
const timeCases = {
  'record-admission-089': { clock: '2026-12-12T12:00:00Z', startRoute: '/live' },
  'artwork-232': { clock: '2026-12-12T12:00:00Z', startRoute: '/live?guideDay=-1' },
  'listings-031': { clock: '2026-12-12T12:00:00Z', startRoute: '/live?guideDay=-1' },
  'time-midnight': { clock: '2026-12-12T23:10:00Z', startRoute: '/live', expectedDay: 1 },
  'time-inspected': { clock: '2026-12-12T12:00:00Z', startRoute: '/live?guideDay=-1', expectedDay: 0 },
  'time-spring': { clock: '2026-03-29T00:20:00Z', startRoute: '/live', expectedDay: 0 },
  'time-autumn': { clock: '2026-10-25T00:20:00Z', startRoute: '/live', expectedDay: 0 },
  'time-custom-062': { clock: '2026-12-12T12:00:00Z', startRoute: '/live?guideDay=-1', expectedDay: -1 },
  'time-custom-spring-062': { clock: '2026-03-29T00:20:00Z', startRoute: '/live', expectedDay: 0 },
  [guideFoldHourScene]: { clock: '2026-10-25T00:20:00Z', startRoute: '/live', expectedDay: 0 },
}
const scenes = onlyScene === nonseekScene ? [nonseekScene] :
  onlyScene === 'time-draft-062' ? guideTimeDraftScenes :
  onlyScene === 'time' ? Object.keys(timeCases).filter(scene => !['listings-031', 'artwork-232', 'record-admission-089', guideFoldHourScene, ...guideTimeDraftScenes].includes(scene)) :
  [hubConfigScene, guideRecordingBadgeScene, sportsCatalogueScene, playerHubFocusScene, miniMidnightScene, interfaceBurstScene, interfaceFavouriteScene, interfaceLevelScene, guideLongGroupScene, guideCategoryKeysScene, guideRouteTuneScene, playerHubChannelOwnershipScene, guideBadgeScene, guideUnusedDatesScene, 'settings-continuity', 'track-attempt', 'guide', 'catch-up', 'tour-target', 'guide-residency', 'guide-mixed-080', 'guide-delayed-063', ...Object.keys(timeCases)].filter((scene) => scene === onlyScene ||
    (onlyScene === 'all' && scene !== hubConfigScene && scene !== guideRecordingBadgeScene && scene !== sportsCatalogueScene && scene !== playerHubFocusScene && scene !== interfaceBurstScene && scene !== interfaceFavouriteScene && scene !== interfaceLevelScene && scene !== miniMidnightScene && scene !== guideLongGroupScene && scene !== guideCategoryKeysScene && scene !== guideRouteTuneScene && scene !== playerHubChannelOwnershipScene && scene !== guideBadgeScene && scene !== guideUnusedDatesScene && scene !== 'settings-continuity' && scene !== 'track-attempt' && scene !== 'guide-residency' && scene !== 'guide-mixed-080' && scene !== 'guide-delayed-063' && !Object.hasOwn(timeCases, scene)))
const sizes = [[1440, 900], ...(onlyScene === sportsCatalogueScene ? [[1024,768],[1920,1080]] : (onlyScene === guideRecordingBadgeScene || onlyScene === hubConfigScene) ? [[1920,1080]] : []), ...((onlyScene === interfaceBurstScene || onlyScene === interfaceFavouriteScene || onlyScene === interfaceLevelScene) ? [] : [[390, 844]]), ...((onlyScene === guideLongGroupScene || mobileStatus || cornerCountOnly) ? [[320, 720]] : onlyScene === playerHubFocusScene ? [[667, 375]] : [])].filter(([width]) => onlyWidth === 0 || width === onlyWidth)
assert.ok(scenes.length && sizes.length, 'Use all/guide/catch-up/tour-target/time/the named time case and one of 1440/390/320, or omit those options.')

const output = path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR ?? path.join(root, '.local/guide-catch-up'))
const sha = (data) => createHash('sha256').update(data).digest('hex')
const revision = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const expected = process.env.KINORA_E2E_EXPECTED_SHA
assert.ok(expected, 'Record the exact compiled checkout SHA')
assert.equal(revision, expected, 'wrong checkout for this evidence run')
const sourceDelta = execFileSync('git', ['-C', root, 'diff', '--binary', 'HEAD', '--', 'src', 'src-tauri/src', 'index.html', 'package*.json', 'vite.config.*'])
const index = await fs.readFile(path.join(dist, 'index.html')).catch((error) => {
  throw new Error('Run npm run build from this checkout before the Guide/Catch-Up check.', { cause: error })
})
const { version } = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'))
await fs.mkdir(output, { recursive: true })
const report = {
  revision, sourceDiffSha256: sha(sourceDelta), distIndexSha256: sha(index),
  engine: 'Chromium with authored Tauri IPC fixtures', profileAuthorityScope: profileNegative ? 'explicit-missing-profile-negative' : 'authored-profile-positive', runs: [], failures: [],
}

const trackAssetPath='/__guide_qa/066/'
let trackAssets=new Map(), trackHttp=[]
if(scenes.includes('track-attempt') || scenes.includes('settings-continuity')){
  assert(process.env.KINORA_066_HLS_DIR,'Prepare the authored fixture directory')
  const folder=path.resolve(process.env.KINORA_066_HLS_DIR)
  for(const name of (await fs.readdir(folder)).sort()){
    if(!/^[AB]-[a-zA-Z0-9-]+\.(?:m3u8|mp4|m4s)$/.test(name)) continue
    trackAssets.set(name,await fs.readFile(path.join(folder,name)))
  }
  for(const phase of ['A','B']) assert(trackAssets.has(phase+'-master.m3u8'))
  report.trackAssets=Object.fromEntries([...trackAssets].map(([name,bytes])=>[name,sha(bytes)]))
}
const videoRoute = '/__guide_qa/owned-replay.webm'
const mediaRequests = []
const tuneBRoute = '/__guide_qa/owned-alternate.webm'
let tuneBMovie
if (scenes.some(scene => scene === guideRouteTuneScene || scene === playerHubChannelOwnershipScene || scene === guideCategoryKeysScene || scene === interfaceBurstScene)) {
  const clip = path.join(output, 'owned-alternate.webm')
  execFileSync('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=480x270:rate=24',
    '-t', '14', '-pix_fmt', 'yuv420p', '-c:v', 'libvpx-vp9', '-deadline', 'realtime',
    '-cpu-used', '6', '-b:v', '0', '-crf', '37', clip,
  ], { stdio: 'inherit', timeout: 90_000 })
  tuneBMovie = await fs.readFile(clip)
  report.alternateFixtureMediaSha256 = sha(tuneBMovie)
}
let movie
if (scenes.includes(nonseekScene) || scenes.includes(interfaceLevelScene) || scenes.includes(interfaceFavouriteScene) || scenes.includes(playerHubFocusScene) || scenes.includes(hubConfigScene) || scenes.includes(miniMidnightScene) || scenes.includes('catch-up') || scenes.includes('tour-target') || scenes.includes('guide-delayed-063') || scenes.some(scene => scene === guideRouteTuneScene || scene === playerHubChannelOwnershipScene || scene === guideCategoryKeysScene || scene === interfaceBurstScene)) {
  const clip = path.join(output, 'owned-replay.webm')
  execFileSync('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24',
    '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000',
    '-t', scenes.includes(hubConfigScene) ? '34' : '22', '-vf', 'drawgrid=w=12:h=12:t=1:c=white@0.36', '-pix_fmt', 'yuv420p',
    '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '6', '-b:v', '0', '-crf', '32',
    '-c:a', 'libopus', '-b:a', '32k', clip,
  ], { stdio: 'inherit', timeout: 120_000 })
  movie = await fs.readFile(clip)
  assert.ok(movie.length > 20_000, 'expected an authored moving clip')
  report.fixtureMediaSha256 = sha(movie)
}
const types = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif',
  '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.webm': 'video/webm',
}

const server = createServer(async (request, response) => {
  try {
    const { pathname } = new URL(request.url, 'http://127.0.0.1')
    if(pathname.startsWith(trackAssetPath)){
      const name=pathname.slice(trackAssetPath.length), bytes=trackAssets.get(name)
      if(!bytes || !['HEAD','GET'].includes(request.method)){ response.writeHead(404).end(); return }
      const url=new URL(request.url,'http://127.0.0.1')
      trackHttp.push({name,search:url.search,method:request.method})
      const contentType=name.endsWith('.m3u8')?'application/vnd.apple.mpegurl':'video/mp4'
      response.writeHead(200,{'content-type':contentType,'content-length':bytes.length,'cache-control':'no-store'}).end(request.method==='HEAD'?undefined:bytes)
      return
    }
    const isReplay = pathname === videoRoute ? movie : pathname === tuneBRoute ? tuneBMovie : undefined
    const file = path.resolve(dist, '.' + decodeURIComponent(pathname))
    if (file !== dist && !file.startsWith(dist + path.sep)) {
      response.writeHead(404).end()
      return
    }
    const ext = isReplay ? '.webm' : path.extname(file)
    const bytes = isReplay ? isReplay : ext ? await fs.readFile(file) : index
    if (isReplay) mediaRequests.push(request.method)
    response.writeHead(200, {
      'content-type': types[ext || '.html'] ?? 'application/octet-stream',
      'content-length': bytes.length, 'cache-control': 'no-store',
    })
    response.end(request.method === 'HEAD' ? undefined : bytes)
  } catch {
    if (!response.headersSent) response.writeHead(404)
    response.end()
  }
})
await new Promise((resolve, reject) => {
  server.once('error', reject)
  server.listen(0, '127.0.0.1', resolve)
})
const origin = 'http://127.0.0.1:' + server.address().port

// Transferred as code into a new disposable browser context; no Store mutation or injected UI.
function seedGuide({ version, videoRoute, tuneBRoute, scene, fixtureClock, longGuideGroup, fixtureView, spacingAudit, miniRetry, channelWideLogo, reminderCue, guideRoleOpacity, nonseekHandle, logo157, profileNegative, cornerCountOnly, materialWitness }) {
  if(logo157){
    window.logo157=logo157
    window.logo157Errors=[]
    document.addEventListener('error',event=>{
      if(event.isTrusted && event.target instanceof HTMLImageElement && event.target.closest('.guide-channel-tune .channel-mark')) window.logo157Errors.push(event.target.currentSrc || event.target.src)
    },true)
  }
  if(channelWideLogo){
    window.channel266ImageErrors=[]
    document.addEventListener('error',event=>{
      if(event.target instanceof HTMLImageElement && event.target.closest('.guide-channel-tune .channel-mark'))
        window.channel266ImageErrors.push(event.target.currentSrc)
    },true)
  }
  const boot = fixtureClock
  const day = (offset) => {
    const date = new Date(boot)
    date.setHours(0, 0, 0, 0)
    date.setDate(date.getDate() + offset)
    return date.getTime()
  }
  const target = day(-1)
  const playlist = 'pl-replay-owned'
  const guide = 'gd-replay-owned'
  const secondaryGuide = 'gd-replay-secondary'
  const publicationFor = id => { if (id === guide) return 'a'.repeat(32); if (id === secondaryGuide) return 'b'.repeat(32); throw Error('Unexpected authored Guide owner: ' + id) }
  const delayedGuide = scene === 'guide-delayed-063'
  const noRange = scene === 'nonseek-live-076'
  const guideRecordingBadges = scene === 'guide-dvr-markers-063'
  const sportsCatalogue = scene === 'sports-scheduled-content-274'
  const miniMidnight = scene === 'mini-guide-midnight-077'
  const hubFocus = scene === 'player-hub-focus-066' || scene === 'broadcast-hub-layout-077'
  const recordAdmission = scene === 'record-admission-089'
  const mixed = scene === 'guide-mixed-080'
  const noOwnerDates = scene === 'guide-unused-dates-062'
  const customTime = scene === 'time-custom-062' || scene === 'time-custom-spring-062' || scene === 'time-custom-fold-062'
  const badges = scene === 'guide-catchup-badges-063'
  const longGroup = scene === 'guide-long-group-062'
  const routeTune = scene === 'interface-sound-level-220' || scene === 'interface-guide-favourite-220' || scene === 'guide-route-tune-107' || scene === 'player-hub-channel-owner-107' || scene === 'guide-category-keys-107' || scene === 'interface-feedback-burst-220'
  const stations = Array.from({ length: cornerCountOnly ? 10001 : (scene === 'guide-residency' || noRange || customTime || noOwnerDates || mixed || recordAdmission || delayedGuide || scene === 'listings-031' || scene === 'artwork-232' || badges || routeTune || longGroup || miniMidnight || hubFocus || sportsCatalogue || guideRecordingBadges) ? 3 : 122 }, (_, i) => ({
    key: 'replay-' + i, tvgId: noOwnerDates && i===2 ? null : 'rc-' + i, chno: i + 1,
    name: 'Fixture Replay Station ' + String(i).padStart(3, '0'),
    group: noOwnerDates && i===2 ? 'No XMLTV Owner' : sportsCatalogue ? (i === 1 ? 'News' : 'Sports') : longGroup && i === 0 ? longGuideGroup : routeTune && i === 1 ? 'Alternate QA' : 'Replay QA', logo: logo157 && i < 2 ? logo157[i] : scene === 'artwork-232' && i === 0 ? channelWideLogo ?? 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGMQi0oFIgYIBQAWHgNVNNiBOgAAAABJRU5ErkJggg==' : null, language: null, country: null,
    streamUrl: 'https://fixture.invalid/rc-' + i + '.webm', streamDisplay: 'Owned test',
    catchup: badges && i === 2 ? 'none' : 'default', catchupDays: i === 1 ? null : i === 2 ? 1 : 7,
    catchupSource: '?start=${start}',
  }))
  const continuity = scene === 'settings-continuity'
  const attempts = scene === 'track-attempt' || continuity
  const auth = {
    A:'https://fixture.invalid/owned/A%2Em3u8?author=A%20one&tag=before%2520after',
    B:'https://fixture.invalid/owned/B%2Em3u8?author=B%20one&tag=before%2520after',
  }
  const variantSource='pl-track-variant'
  const variantList='https://fixture.invalid/variant.m3u'
  const sourcesForAttempts=continuity ? stations.slice(0,2) : attempts ? [stations[0]] : stations
  const seedA = {...stations[0], streamUrl: auth.A, catchup:null, catchupSource:null}
  const seedB = {...seedA, key:'variant-b', streamUrl:auth.B}
  const hold = new Map()
  if(attempts){
    window.guideTrackAttempt={auth, releases:[], release(index,kind){
      const resolve=hold.get(index)
      if(!resolve) throw new Error('Unknown attempt '+index)
      hold.delete(index)
      this.releases.push({index,kind,at:performance.now()})
      resolve(kind)
    }}
  }
  const summary = {
    channels: stations.length, programmes: stations.length, first: day(-7), last: day(2),
    fetchedAt: boot - 60_000, skipped: 0, duplicates: 0, warnings: [],
  }
  let phase = 'hold'
  const requests = [], admissions = [], holds = [], profileGuardRequests = []
  const residentHolds = new Map()
  let sportsReceipt = 'held'
  const sportsHold = []
  if (sportsCatalogue) window.guideSports274 = {
    resolve(kind) {
      sportsReceipt = kind
      sportsHold.splice(0).forEach(resolve => resolve())
    },
  }

  let ownedRecording = null
  window.qa089Recording = { calls: [], release: null }
  let targetRound = 0, currentResidencyReads = 0
  window.guideFixture = {
    target, requests, admissions, profileGuardRequests, residencyCore: [day(0), day(1)], residencyPeak: 0,
    release(next) { phase = next; holds.splice(0).forEach((resolve) => resolve()) },
    releaseResident(slot) {
      const resume = residentHolds.get(slot)
      if (!resume) throw new Error('Owned date response is not waiting: ' + slot)
      residentHolds.delete(slot)
      resume()
    },
  }
  const dvrTitles = [
    ['Authored early football report',-80,-30,'completed'],
    ['Authored football now',-30,45,'recording'],
    ['Authored afternoon football with extended commentary',45,145,'scheduled'],
  ]
  const programme = (id, from) => {
    const index = Number(id.slice(3))
    // A broadcaster's one-day archive is already expired at the fixture clock, local noon.
    const start = from + (index === 2 ? 0 : 4) * 60 * 60 * 1000
    return {
      channel: id, start, stop: start + 20 * 60_000, stopEstimated: false,
      title: 'Authored Archive ' + String(index).padStart(3, '0'),
      subtitle: null, desc: 'Locally authored catch-up fixture.', category: 'Fixture', episode: null,
    }
  }
  // Current ProfileProvider refuses orphaned preferences without an exact
  // admitted household registry. Seed only this new disposable browser
  // context, using the same actual profile schema as the hosted visual gate.
  // Never repair/recreate a registry on reload or in the explicit negative.
  const ownerSeeded='kinora.guide-fixture-owner-seeded'
  const firstOwnerSeed=!sessionStorage.getItem(ownerSeeded)
  if(firstOwnerSeed){
    if(localStorage.getItem('kinora.profiles.v1')!==null||localStorage.getItem('kinora.active_profile.v1')!==null||localStorage.getItem('kinora.prefs.v2')!==null)throw Error('Guide fixture context is not fresh')
    if(!profileNegative){
      localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Authored Guide fixture',avatarColor:'#117976',avatarIcon:'user',isKids:false,createdAt:1}]))
      localStorage.setItem('kinora.active_profile.v1','default')
    }
    sessionStorage.setItem(ownerSeeded,'1')
  }
  if(!profileNegative||firstOwnerSeed){
  localStorage.setItem('kinora.version.v1', version)
  localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
    version: 2, status: 'completed', path: 'easy', step: 'done', interests: ['tv'],
    completedSteps: ['channels'], pendingOperations: [], unresolvedRequirements: [],
    startedAt: 1, updatedAt: 2, completedAt: 2, legacyConfigured: false,
  }))
  // This scene checks preference reload; its fixture may seed only a fresh profile.
  if ((!customTime || !localStorage.getItem('kinora.prefs.v2')) && (!spacingAudit || !sessionStorage.getItem('kinora.p156-spaces-boot')) && (!['broadcast-hub-layout-077','interface-sound-level-220'].includes(scene) || !localStorage.getItem('kinora.prefs.v2'))) localStorage.setItem('kinora.prefs.v2', JSON.stringify({
    demoMode: false, viewMode: scene === 'interface-feedback-burst-220' || ((sportsCatalogue || guideRecordingBadges || scene === 'broadcast-hub-layout-077') && fixtureView === 'tv') ? 'tv' : 'desktop',
    layoutMode: 'standard', refreshSchedule: 'manual',
    ...(materialWitness ? {
      reduceTransparency: materialWitness==='reduced-transparency',
      material: {preset:'spatial',values:{tier:['full','lightweight','solid'].includes(materialWitness)?materialWitness:'full'},surfaces:{}},
    } : {}),
    ...(guideRoleOpacity ? { material: {preset:'smoked',surfaces:{channelDrawer:{opacity:guideRoleOpacity},drawer:{opacity:.72}}} } : {}),
    ...(scene === 'artwork-232' ? { guideArt: true } : {}),
    ...(noRange ? { contextualGuidance:false, soundFeedback:false } : {}),
    ...(customTime ? { timeFormat:'12h', guidePrimeTimeHour:20, contextualGuidance:false, soundFeedback:false } : {}),
    ...(reminderCue ? { reminderAlerts:true, soundFeedback:reminderCue!=='master-off',interfaceSoundLevel:50,
      interfaceSoundCategories:{ reminder:reminderCue==='off'?0:40 } } : {}),
    ...(continuity ? { reduceTransparency: false, contextualGuidance: false, soundFeedback: false } : {}),
  }))
  if (spacingAudit) {
    sessionStorage.setItem('kinora.p156-spaces-boot', '1')
    localStorage.setItem('kinora.whats_new_seen.v2.default', JSON.stringify({ versions:[version],features:[],pendingVersions:[],deferredVersions:[] }))
  }
  if(continuity || noRange || customTime || scene === 'artwork-232') localStorage.setItem('kinora.whats_new_seen.v2.default', JSON.stringify({
    versions:[version],features:[],pendingVersions:[],deferredVersions:[],
  }))
  localStorage.setItem('kinora.userPreferences.v1.default', JSON.stringify({
    version: 1, hiddenItems: ['channel:pl-replay-owned~replay-3'], ...(attempts || miniRetry ? {autoFallbackEnabled:false} : {}),
  }))
  if (scene === 'tour-target') {
    // An unrelated, authored checkpoint must survive the actual Live TV tour.
    localStorage.setItem('kinora.guided_tour.v2.default.getting-started', JSON.stringify({
      step: 1, stepId: 'add-source', status: 'paused',
    }))
  }
  if(profileNegative)sessionStorage.setItem('kinora.guide-fixture-orphan-prefs',localStorage.getItem('kinora.prefs.v2'))
  }
  if(miniRetry) {
    window.d11MiniTrace={releases:[], clicks:[], mediaErrors:[]}
    document.addEventListener('click',event=>{
      const button=event.target instanceof Element?event.target.closest('button'):null
      if(button?.getAttribute('aria-label')==='Retry stream')window.d11MiniTrace.clicks.push({
        trusted:event.isTrusted, at:performance.now(), admissions:admissions.length,
        minimized:Boolean(button.closest('.pip-dock-container.is-minimized')),
      })
    },true)
    document.addEventListener('error',event=>{
      const video=event.target
      if(video instanceof HTMLVideoElement)window.d11MiniTrace.mediaErrors.push({
        code:video.error?.code, at:performance.now(), width:video.videoWidth, frames:video.getVideoPlaybackQuality().totalVideoFrames,
      })
    },true)
  }
  const mediaHandle = 'kstream://localhost/cccccccccccccccccccccccccccccccc'
  const tuneBHandle = 'kstream://localhost/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
  const fetchImpl = window.fetch
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : input instanceof Request || input instanceof URL ? (input.url ?? input.href) : ''
    return fetchImpl.call(window, url === mediaHandle ? location.origin + videoRoute : routeTune && url === tuneBHandle ? location.origin + tuneBRoute : input, init)
  }
  window.isTauri = true
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} }
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
    transformCallback: () => 0,
    convertFileSrc: (value) => value,
    async invoke(command, args = {}) {
      if(profileNegative&&(/^(?:guide_|open_|close_stream|load_guide|fetch_guide|load_sources|read_saved_sources_receipt|fetch_playlist|read_playlist_file|stalker_|xtream_|dvr_)/.test(command)))profileGuardRequests.push(command)
      if (window.kinoraD11WindowInvoke && (command === 'plugin:window|is_fullscreen' || command === 'plugin:window|set_fullscreen')) {
        return window.kinoraD11WindowInvoke(command, args)
      }
      switch (command) {
        case 'app_info': return { version, os: 'linux', arch: 'x86_64', tauriVersion: '2.0.0' }
        case 'load_sources': return {
          sources: [{
            id: playlist, name: 'Owned archives', origin: 'url', url: 'https://fixture.invalid/replay.m3u',
            label: 'Authored fixture', addedAt: boot - 120_000, lastSuccess: boot - 60_000, skipped: 0, duplicates: 0,
            channels: sourcesForAttempts.map(({ key, tvgId, name, chno, group, logo }) => ({ key, tvgId, name, chno, group, logo })),
          }, ...(attempts ? [{id:variantSource,name:'Owned Variant B',origin:'url',url:variantList,label:'Authored source B',addedAt:boot-110000,lastSuccess:boot-60000,skipped:0,duplicates:0,channels:[{key:seedB.key,tvgId:seedB.tvgId,name:seedB.name,chno:seedB.chno,group:seedB.group,logo:null}]}] : [])],
          guides: [{
            id: guide, origin: 'url', name: 'Owned archive guide', url: 'https://fixture.invalid/replay.xml',
            label: 'Authored guide', addedAt: boot - 120_000, lastSuccess: boot - 60_000, playlists: [playlist],
          }, ...(mixed ? [{
            id: secondaryGuide, origin: 'url', name: 'Owned second guide', url: 'https://fixture.invalid/second.xml',
            label: 'Second authored guide', addedAt: boot - 100_000, lastSuccess: boot - 60_000, playlists: [playlist],
          }] : [])],
          mappings: [], xtreamSources: [], notice: null,
        }
        case 'fetch_playlist': return { channels: attempts ? (args.url===variantList?[seedB]:continuity?[seedA,stations[1]]:[seedA]) : stations, skipped: 0, duplicates: 0, warnings: [], host: 'fixture.invalid' }
        case 'load_guide':
        case 'fetch_guide': return { ...summary, publication: publicationFor(args.id) }
        case 'guide_channels': return []
        case 'guide_programmes': {
          const ids = args.queries.flatMap((query) => query.ids)
          const entry = { from: args.from, ids, phase: 'pending' }
          requests.push(entry)
          if (guideRecordingBadges) {
            entry.phase = 'ready'
            return args.queries.map(query => ({
              guide: query.guide, publication: publicationFor(query.guide), loaded: true, matches: query.ids.map(id => ({ id, channel: id })),
              programmes: args.from === day(0) ? query.ids.flatMap(id => id === 'rc-0'
                ? dvrTitles.map(([title,start,stop]) => ({ ...programme(id,args.from),title,start:boot+start*60000,stop:boot+stop*60000,category:'Sports' }))
                : [{ ...programme(id,args.from),title:'Unrelated news bulletin '+id,start:boot-30*60000,stop:boot+45*60000,category:'News' }]) : [],
            }))
          }
          if (sportsCatalogue) {
            if (args.from === day(0) && sportsReceipt === 'held') {
              entry.phase = 'held'
              await new Promise(resolve => sportsHold.push(resolve))
            }
            if (args.from === day(0) && sportsReceipt === 'refused') {
              entry.phase = 'refused'
              throw { code: 'storage', message: 'Authored sports Guide refusal' }
            }
            entry.phase = 'ready'
            return args.queries.map(query => ({
              guide: query.guide, publication: publicationFor(query.guide), loaded: true, matches: query.ids.map(id => ({ id, channel: id })),
              programmes: args.from === day(0) ? query.ids.flatMap(id => {
                const p = programme(id,args.from), minute = 60_000
                if (id === 'rc-0') return [
                  { ...p, start:boot-20*minute, stop:boot+20*minute, title:'Authored local cup broadcast', category:'Sports' },
                  { ...p, start:boot+20*minute, stop:boot+55*minute, title:'Authored racing review', category:'Sports' },
                ]
                if (id === 'rc-1') return [{ ...p, start:boot-20*minute, stop:boot+20*minute,title:'Unrelated authored bulletin',category:'News' }]
                return []
              }) : [],
            }))
          }
          if (scene === 'listings-031' || scene === 'artwork-232' || recordAdmission || delayedGuide || badges || longGroup || hubFocus) {
            entry.phase = 'ready'
            const date = new Date(args.from).toISOString().slice(0,10)
            return args.queries.map(query => ({
              guide: query.guide, publication: publicationFor(query.guide), loaded: true,
              matches: query.ids.map(id => ({ id, channel: id })),
              programmes: query.ids.flatMap(id => [11,13].map(hour => ({
                ...programme(id,args.from),
                start: args.from + hour*3600000 + (badges && id !== 'rc-2' ? 45*60000 : 0),
                stop: args.from + (hour+(badges || (longGroup && hour === 13) ? 1 : 2))*3600000,
                title: 'Owned listing '+date+' '+id+' '+hour,
                ...(scene === 'artwork-232' && id === 'rc-0' && hour === 11 ? { icon: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGNIKl4KRAwQCgAoWgXpgxIHoAAAAABJRU5ErkJggg==' } : {}),
              }))),
            }))
          }
          if (miniMidnight) {
            entry.phase = 'ready'
            return args.queries.map(query => ({
              guide: query.guide, publication: publicationFor(query.guide), loaded: true, matches: query.ids.map(id => ({ id, channel: id })),
              programmes: query.ids.flatMap(id => {
                const row = programme(id, args.from)
                const n = id.slice(3)
                const minute = 60000
                const crossover = { ...row, title: 'Authored midnight crossover '+n, start: day(1) - 20 * minute, stop: day(1) + 10 * minute }
                const following = { ...row, title: 'Authored next-day programme '+n, start: day(1) + 20 * minute, stop: day(1) + 50 * minute }
                if (args.from === day(0)) return [crossover]
                if (args.from === day(1)) return [crossover, following]
                return []
              }),
            }))
          }
          if (noOwnerDates) {
            entry.phase = 'ready'
            return args.queries.map(query => ({
              guide: query.guide, publication: publicationFor(query.guide), loaded: true, matches: query.ids.map(id => ({ id, channel: id })),
              programmes: query.ids.map(id => ({
                ...programme(id, args.from), start: args.from, stop: args.to,
                title: 'Owned warm guide ' + new Date(args.from).toISOString().slice(0, 10) + ' ' + id,
              })),
            }))
          }
          if (scene === 'guide-residency' || mixed) {
            const targetOwner = args.from === target && ids.includes('rc-0')
            if (mixed) entry.owners = args.queries.map(({ guide, ids }) => ({ guide, ids: [...ids] }))
            currentResidencyReads++
            window.guideFixture.residencyPeak = Math.max(window.guideFixture.residencyPeak, currentResidencyReads)
            try {
              if (targetOwner) {
                entry.slot = ++targetRound
                entry.phase = 'held'
                await new Promise((resolve) => residentHolds.set(entry.slot, resolve))
              } else await new Promise((resolve) => setTimeout(resolve, 12))
              const label = entry.slot === 1 ? 'Evicted old window' : entry.slot === 2 ? (mixed ? 'Provisional same member' : 'Rechecked current window')
                : 'Owned calendar window ' + new Date(args.from).toISOString().slice(0, 10)
              entry.phase = entry.slot === 1 ? 'late' : entry.slot === 2 ? (mixed ? 'partial' : 'current') : entry.slot === 3 && mixed ? 'empty' : 'ready'
              return args.queries.map((query) => {
                const answered = mixed && entry.slot === 2 && query.guide === secondaryGuide
                  ? query.ids.filter((id) => id !== 'rc-0') : query.ids
                return {
                  guide: query.guide, publication: publicationFor(query.guide), loaded: true,
                  matches: answered.map((id) => ({ id, channel: id })),
                  programmes: answered.filter((id) => !(mixed && entry.slot === 3 && id === 'rc-0')).map((id) => ({
                    ...programme(id, args.from), start: args.from, stop: args.to,
                    title: id === 'rc-0' ? label : 'Other owned station ' + id,
                  })),
                }
              })
            } finally {
              currentResidencyReads--
            }
          }
          if (noRange) {
            entry.phase = 'ready'
            return args.queries.map(query => ({
              guide:query.guide, publication:publicationFor(query.guide), loaded:true,
              matches:query.ids.map(id=>({id,channel:id})),
              programmes:args.from === day(0) ? query.ids.map(id=>({
                ...programme(id,args.from), start:boot-15*60000, stop:boot+25*60000,
                title:id==='rc-0' ? 'Owned no-range current listing' : 'Owned other listing ' + id,
              })) : [],
            }))
          }
          if (continuity) {
            entry.phase = 'ready'
            return args.queries.map(query => ({
              guide:query.guide, publication:publicationFor(query.guide), loaded:true,
              matches:query.ids.map(id=>({id,channel:id})),
              programmes:args.from===day(0) ? query.ids.flatMap(id=>{
                const known=programme(id,args.from)
                const n=String(Number(id.slice(3))).padStart(3,'0')
                return [
                  {...known,start:boot-15*60000,stop:boot+15*60000,title:'Owned C20 Now '+n},
                  {...known,start:boot+15*60000,stop:boot+45*60000,title:'Owned C20 Next '+n},
                ]
              }) : [],
            }))
          }
          if (args.from === target && phase === 'hold') await new Promise((resolve) => holds.push(resolve))
          const result = args.from === target ? phase : 'empty'
          entry.phase = result
          if (result === 'reject') throw { code: 'storage', message: 'Authored scope refusal' }
          return args.queries.map((query) => {
            const answered = result === 'omit' ? query.ids.filter((id) => id !== 'rc-5') : query.ids
            return {
              guide: query.guide, publication: publicationFor(query.guide), loaded: true, matches: answered.map((id) => ({ id, channel: id })),
              programmes: result === 'titles' || result === 'omit' ? answered.map((id) => programme(id, args.from)) : [],
            }
          })
        }
        case 'open_m3u_catchup':
          admissions.push({ command, ...args })
          if (args.streamUrl !== 'https://fixture.invalid/rc-0.webm') throw { code: 'network', message: 'Unexpected replay' }
          return { url: mediaHandle, session: 32, format: 'direct' }
        case 'close_stream':
          if(miniRetry)window.d11MiniTrace.releases.push({session:args.session, at:performance.now()})
          return null
        case 'open_stream':
          if (noRange) {
            if (args.url !== 'https://fixture.invalid/rc-0.webm' || admissions.length > 0) {
              admissions.push({command, url:args.url, unexpected:true})
              throw {code:'network', message:'Only the single authored no-range station can open'}
            }
            admissions.push({command, url:args.url, format:'direct'})
            return {url:nonseekHandle,session:76,format:'direct'}
          }
          if(miniRetry){
            const session=80+admissions.length
            if(args.url!=='https://fixture.invalid/rc-0.webm'||session>81)throw {code:'unsupported-stream',message:'Only one same-source Retry attempt is expected'}
            admissions.push({command,url:args.url,session,at:performance.now()})
            return {url:mediaHandle,session,format:'direct'}
          }
          if (sportsCatalogue || guideRecordingBadges) {
            admissions.push({ command, url: args.url })
            throw { code: 'network', message: 'Opening an authored schedule must not tune a stream' }
          }
          if(attempts){
            const phase=args.url===auth.A?'A':args.url===auth.B?'B':null
            const index=admissions.length+1
            admissions.push({command,url:args.url,index,phase,at:performance.now()})
            if(!phase || index>(continuity?1:3) || (index===1&&phase!=='A') || (index>1&&phase!=='B')) throw {code:'unsupported-stream',message:'Unexpected fixture source'}
            const kind=index===1?'allow':await new Promise(resolve=>hold.set(index,resolve))
            if(kind!=='allow') throw {code:'network',message:'Owned admission temporarily unavailable'}
            const opaque=(phase==='A'?'a':'b').repeat(32)
            return {url:'http://kstream.localhost/'+opaque,session:index,format:'hls'}
          }
          if (routeTune) {
            const owner = args.url === 'https://fixture.invalid/rc-0.webm' ? 'A' : args.url === 'https://fixture.invalid/rc-1.webm' ? 'B' : null
            admissions.push({ command, owner, url: args.url, route: location.search })
            if (!owner || admissions.length > 6) throw { code: 'network', message: 'Unexpected category tune' }
            return { url: owner === 'A' ? mediaHandle : tuneBHandle, session: 33 + admissions.length, format: 'direct' }
          }
          if (scene === 'tour-target' || delayedGuide || miniMidnight || hubFocus) {
            admissions.push({ command, url: args.url })
            if (args.url !== 'https://fixture.invalid/rc-0.webm') throw { code: 'network', message: 'Unexpected tour tune' }
            return { url: mediaHandle, session: 33, format: 'direct' }
          }
          // Keep treating it as an unexpected admission in other Guide scenes.
        case 'open_xtream_catchup':
        case 'dvr_start_recording': {
          if (command === 'dvr_start_recording' && recordAdmission) {
            const trace = window.qa089Recording
            const requestedChannel = 'pl-replay-owned~replay-0'
            if (args.channelId !== requestedChannel || args.title !== 'Owned listing 2026-12-12 rc-0 11' ||
              !args.programmeId?.startsWith(requestedChannel+'@')) throw Error('Only the authored programme may start a fixture recording.')
            const n = trace.calls.push({ id: args.programmeId, channel: args.channelId })
            if (n === 1) {
              await new Promise(resolve => { trace.release = resolve })
              trace.release = null
            }
            if (n > 3) throw Error('Unexpected native recording attempt.')
            const item = { id: 'owned-089-recording-'+n, title: args.title, channelId: args.channelId,
              channelName: args.channelName, programmeId: n === 2 ? requestedChannel+'@0' : args.programmeId,
              channelLogo: null, description: null, startTime: Math.floor(boot / 1000), endTime: Math.floor(boot / 1000) + 900,
              durationSecs: 0, paddingStartMins: 0, paddingEndMins: 0, filePath: null, fileSizeBytes: 0,
              status: n === 1 ? 'failed' : 'recording', isProtected: false, seriesRuleId: null,
              createdAt: Math.floor(boot / 1000), errorMessage: n === 1 ? 'Authored failure without captured media.' : null,
            }
            if (n === 3) ownedRecording = item
            return item
          }
          admissions.push({ command })
          throw { code: 'network', message: 'A browse action unexpectedly invoked playback or DVR' }
        }
        case 'dvr_schedule_recording':
          admissions.push({ command })
          throw { code: 'network', message: 'A browse action unexpectedly invoked playback or DVR' }
        case 'dvr_get_config':
          return recordAdmission || guideRecordingBadges ? { storagePath: '', maxStorageBytes: 0, minFreeDiskSpaceBytes: 0,
            defaultPaddingStartMins: 2, defaultPaddingEndMins: 5, retentionDays: 30,
            autoDeleteUnprotected: false, timeshiftBufferMins: 15 } : null
        case 'dvr_get_recordings':
          if (guideRecordingBadges) {
            const owner = 'pl-replay-owned~replay-0'
            return dvrTitles.map(([title,start,stop,status],i) => ({
              id: 'owned-c15-dvr-'+i, title, channelId: owner, channelName: 'Fixture Replay Station 000',
              programmeId: owner+'@'+(boot+start*60000), startTime: Math.floor((boot+start*60000)/1000),
              endTime: Math.floor((boot+stop*60000)/1000), status, durationSecs: status === 'completed' ? (stop-start)*60 : 0,
              paddingStartMins: 0, paddingEndMins: 0, isProtected:false, createdAt: Math.floor(boot/1000),
              filePath: status === 'completed' ? '/fixture-owned/c15-completed.m3u8' : null, fileSizeBytes: 0,
            }))
          }
          return ownedRecording ? [ownedRecording] : []
        case 'dvr_get_rules':
        case 'get_local_libraries': return []
        default: return null
      }
    },
  }
}

const release = (page, phase) => page.evaluate((next) => window.guideFixture.release(next), phase)
const receipt = (page) => page.evaluate(() => {
  const { target, requests, admissions } = window.guideFixture
  return { target, requests, admissions }
})
const waitPastReceipt = (page, phase, ids) => page.waitForFunction(({ phase, ids }) => {
  const { target, requests } = window.guideFixture
  return requests.some((request) => request.from === target && request.phase === phase && ids.every((id) => request.ids.includes(id)))
}, { phase, ids })
const exactPast = (trace, phase, id) => trace.requests.some((result) =>
  result.from === trace.target && result.phase === phase && result.ids.length === 1 && result.ids[0] === id)

async function checkGuideArtwork({page,touch,capture}) {
 const press=l=>touch?l.tap():l.press('Enter')
 const origin=new URL(page.url()).origin
 const guide=()=>page.goto(origin+'/live?guideDay=-1')
 const library=()=>page.goto(origin+'/library?tab=artwork')
 const station='pl-replay-owned~replay-0'
 const targetName='Fixture Replay Station 000'
 const logo=page.locator('.guide-channel-tune').filter({hasText:targetName}).locator('.channel-mark img')
 const listing=page.getByRole('gridcell',{name:/Owned listing .* rc-0 11/}).first()
 const panel=page.locator('dialog[open][data-input-scope="live-guide-programme"]')
 const panelArt=panel.locator('.panel-art img')
 const decode=l=>l.evaluate(async img=>{await img.decode();return {src:img.currentSrc,w:img.naturalWidth,h:img.naturalHeight}})
 const draw=(w,h,colour)=>page.evaluate(({w,h,colour})=>{const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d');g.fillStyle=colour;g.fillRect(0,0,w,h);return c.toDataURL('image/png')},{w,h,colour})
 const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('kinora.custom_artwork.v1')??'{}'))
 const name='Authored #232 programme artwork'
 const identity=await listing.getAttribute('data-pid')
 assert(identity?.startsWith(station+'@'),String(identity))
 if(process.env.KINORA_157_GUIDE_LOGO==='1'){
   const names=['Watch 1 Fixture Replay Station 000','Watch 2 Fixture Replay Station 001']
   const [first,second]=names.map(name=>page.getByRole('button',{name,exact:true}))
   const firstMark=first.locator('.channel-mark')
   const secondMark=second.locator('.channel-mark')
   await first.scrollIntoViewIfNeeded()
   await page.waitForFunction(()=>window.logo157Errors.includes(window.logo157[0]))
   assert.equal(await firstMark.locator('img').count(),0)
   assert.equal((await firstMark.innerText()).trim(),'FR')
   assert.equal(await firstMark.getAttribute('aria-hidden'),'true')
   assert.equal(await secondMark.getAttribute('aria-hidden'),'true')
   await second.scrollIntoViewIfNeeded()
   const pixels=await secondMark.locator('img').evaluate(async img=>{
     const read=async image=>{
       await image.decode()
       const canvas=document.createElement('canvas')
       canvas.width=image.naturalWidth; canvas.height=image.naturalHeight
       const ctx=canvas.getContext('2d')
       ctx.drawImage(image,0,0)
       return [...ctx.getImageData(0,0,canvas.width,canvas.height).data]
     }
     const reference=new Image()
     reference.src=window.logo157[1]
     return {src:img.currentSrc,expected:reference.src,actual:await read(img),reference:await read(reference)}
   })
   assert.equal(pixels.src,pixels.expected)
   assert.ok(pixels.reference.length)
   assert.deepEqual(pixels.actual,pixels.reference)
   await press(listing)
   await panel.waitFor()
   if(touch) await panel.getByRole('button',{name:'Close',exact:true}).tap()
   else await page.keyboard.press('Escape')
   await panel.waitFor({state:'hidden'})
   assert.equal(await first.count(),1)
   assert.equal(await second.count(),1)
   assert.equal((await firstMark.innerText()).trim(),'FR')
   assert.equal(await secondMark.locator('img').evaluate(img=>img.currentSrc),pixels.expected)
   return {scope:'157-guide-logo-fallback',names,first:'FR',rgba:pixels.actual,touch}
 }
 const baselineLogo=await decode(logo)
 await press(listing)
 await panel.waitFor()
 await press(panel.getByRole('button',{name:'More details',exact:true}))
 const baselineProgram=await decode(panelArt)
 assert.notEqual(baselineLogo.src,baselineProgram.src)
 const logoCustom=await draw(120,120,'#c64466')
 const progCustom=await draw(160,90,'#4aaf53')
 async function assign(type,src,filename){
  await press(page.getByRole('button',{name:/^Upload & Assign Artwork/}))
  const dialog=page.getByRole('dialog').filter({hasText:/Assign Artwork/})
  const wait=page.waitForEvent('filechooser')
  await press(dialog.getByRole('button',{name:'Select image file or drag and drop'}))
  await (await wait).setFiles({name:filename,mimeType:'image/png',buffer:Buffer.from(src.split(',')[1],'base64')})
  await dialog.getByText(filename,{exact:true}).waitFor()
  await press(dialog.getByRole('button',{name:new RegExp('^'+type)}))
  if(type==='Channel Logo'){
   await dialog.getByRole('combobox',{name:'Choose a TV channel'}).selectOption(station)
  }else{
   await dialog.getByLabel('Target content ID',{exact:true}).fill(identity)
   await dialog.getByLabel('Display title',{exact:true}).fill(name)
  }
  await press(dialog.getByRole('button',{name:'Save & Assign Artwork',exact:true}))
  await dialog.waitFor({state:'hidden'})
 }
 await library()
 await assign('Channel Logo',logoCustom,'owned-232-channel.png')
 await assign('EPG Programme Artwork',progCustom,'owned-232-programme.png')
 const saved=await read()
 assert.deepEqual(Object.keys(saved).sort(),[identity,station].sort())
 assert.equal(saved[station].artworkType,'channel-logo');assert.equal(saved[station].dataUrl,logoCustom)
 assert.equal(saved[identity].artworkType,'epg-programme-artwork');assert.equal(saved[identity].dataUrl,progCustom)
 async function assertGuide(wantedLogo,wantedProgramme,label){
  await guide()
  assert.equal((await decode(logo)).src,wantedLogo)
  assert.equal(await listing.getAttribute('data-pid'),identity)
  await press(listing); await panel.waitFor()
  await press(panel.getByRole('button',{name:'More details',exact:true}))
  assert.equal((await decode(panelArt)).src,wantedProgramme)
  await capture(label)
 }
 async function restore(id){
  await library()
  const cards=page.locator('.artwork-card').filter({has:page.locator('code').getByText(id,{exact:true})})
  await press(cards.getByRole('button',{name:'Restore Auto',exact:true}))
  await cards.waitFor({state:'detached'})
 }
 await assertGuide(logoCustom,progCustom,'both-artworks-applied')
 await restore(station)
 assert.deepEqual(await read(),{[identity]:saved[identity]})
 await assertGuide(baselineLogo.src,progCustom,'logo-restored')
 await restore(identity)
 assert.deepEqual(await read(),{})
 await assertGuide(baselineLogo.src,baselineProgram.src,'both-artworks-restored')
 if(process.env.KINORA_266_CHANNEL_ROLE){
  const geometry=async()=>logo.evaluate(async img=>{
   await img.decode()
   const frame=img.parentElement.getBoundingClientRect(), image=img.getBoundingClientRect()
   const ratio=img.naturalWidth/img.naturalHeight
   return {frame:[frame.width,frame.height],image:[image.width,image.height],ratio,fit:getComputedStyle(img).objectFit,
    src:img.currentSrc,ownedLabel:img.parentElement.getAttribute('aria-hidden')}
  })
  const wide=await geometry()
  assert.equal(wide.ratio,3)
  assert.ok(Math.abs(wide.frame[0]-wide.frame[1])<1)
  assert.equal(wide.fit,'contain')
  assert.equal(wide.ownedLabel,'true')
  assert.ok(wide.image[0]>0&&wide.image[0]<wide.frame[0]&&wide.image[1]<wide.frame[1])
  const damaged='data:image/png;base64,YnJva2Vu'
  await page.evaluate(({station,record,damaged})=>{
   localStorage.setItem('kinora.custom_artwork.v1',JSON.stringify({[station]:{...record,dataUrl:damaged}}))
   window.dispatchEvent(new CustomEvent('kinora:custom-artwork-changed'))
  },{station,record:saved[station],damaged})
  await guide()
  await page.waitForFunction(wanted=>window.channel266ImageErrors.includes(wanted),damaged)
  if(process.env.KINORA_266_CHANNEL_ROLE==='baseline'){
   const marker=page.locator('.guide-channel-tune').filter({hasText:targetName}).locator('.channel-mark')
   await marker.waitFor()
   await page.waitForFunction(()=>Array.from(document.querySelectorAll('.guide-channel-tune'))
    .find(row=>row.textContent.includes('Fixture Replay Station 000'))?.querySelector('.channel-mark')?.textContent.trim().length>0)
   assert.equal(await logo.count(),0)
  }else{
   await logo.waitFor()
   await page.waitForFunction(wanted=>Array.from(document.querySelectorAll('.guide-channel-tune'))
    .find(row=>row.textContent.includes('Fixture Replay Station 000'))?.querySelector('.channel-mark img')?.currentSrc===wanted,wide.src)
   assert.deepEqual(await geometry(),wide)
  }
  assert.equal((await read())[station].dataUrl,damaged,'Failure fallback does not remove the explicit assignment.')
  assert.deepEqual((await receipt(page)).admissions,[])
  await capture('266-wide-channel-role-and-custom-recovery')
  return {station,identity,independentRestore:true,manualProgrammeTarget:true,role:wide,mode:process.env.KINORA_266_CHANNEL_ROLE}
 }
 return {station,identity,independentRestore:true,manualProgrammeTarget:true}
}

async function check031Listings({page,touch,capture}) {
 const press=locator=>touch?locator.tap():locator.press('Enter')
 const originGuide=new URL(page.url())
 assert.equal(originGuide.pathname,'/live')
 const tools=page.getByRole('button',{name:'Live TV tools',exact:true})
 const day=page.locator('.whats-on-tools label').filter({has:page.getByText('Day',{exact:true})}).getByRole('combobox')
 async function open(name,route){
  await press(tools)
  await press(page.getByRole('menu',{name:'Live TV tools menu'}).getByRole('menuitem',{name,exact:true}))
  await page.waitForURL(u=>u.pathname===route)
 }
 const focus=()=>page.evaluate(()=>{const e=document.activeElement;return {name:e?.getAttribute('aria-label'),text:e?.textContent?.trim().slice(0,65),tag:e?.tagName}})
 async function back(){
  await press(page.locator('#main').getByRole('link',{name:'TV Guide',exact:true}))
  await page.waitForURL(u=>u.pathname===originGuide.pathname&&u.searchParams.get('guideDay')===originGuide.searchParams.get('guideDay'))
  await tools.waitFor()
  // Route focus restoration is scheduled after the new screen mounts.
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 180)))
  return focus()
 }
 await open('Now & Next listings','/live/now-next')
 await page.getByRole('heading',{name:'Now & Next',exact:true}).waitFor()
 const now=page.getByRole('list',{name:'Now and next by channel'})
 await now.getByText('Owned listing 2026-12-12 rc-0 11',{exact:true}).waitFor()
 await now.getByText('Owned listing 2026-12-12 rc-0 13',{exact:true}).waitFor()
 assert.equal(await day.count(),0)
 const focusNow=await focus()
 await capture('now-next-settled')
 const returnNow=await back()
 await open("What's On",'/live/whats-on')
 await page.getByRole('heading',{name:'What’s On',exact:true}).waitFor()
 const list=page.locator('.whats-on-results')
 await list.getByText('Owned listing 2026-12-12 rc-0 11',{exact:true}).waitFor()
 const focusOn=await focus()
 await capture('whats-on-settled')
 if(touch)await day.selectOption('1')
 else {assert.equal(await day.inputValue(),'0');await day.press('ArrowDown')}
 await page.waitForURL(u=>u.pathname==='/live/whats-on'&&u.searchParams.get('day')==='1')
 await list.getByText('Owned listing 2026-12-13 rc-0 11',{exact:true}).waitFor()
 assert.equal(await list.getByText('Owned listing 2026-12-12 rc-0 11',{exact:true}).count(),0)
 await capture('whats-on-next-day')
 const channels = page.locator('.whats-on-tools label').filter({has:page.getByText('Channels',{exact:true})}).getByRole('combobox')
 await channels.selectOption('favourites')
 await page.waitForURL(u=>u.searchParams.get('channels')==='favourites'&&u.searchParams.get('day')==='1')
 const returnOn=await back()
 const trace=await receipt(page)
 assert.deepEqual(trace.admissions,[],'browsing never tunes or records')
 return {focusNow,focusOn,returnNow,returnOn,originGuide:originGuide.pathname+originGuide.search}
}

async function checkDelayedGuide({ page, hit, capture }) {
  const tune = page.locator('.guide-channel-tune').filter({ hasText: 'Fixture Replay Station 000' })
  const row = page.getByRole('row').filter({ has: tune })
  const cell = row.getByRole('gridcell', { name: /^Owned listing 2026-12-12 rc-0 11,/ })
  await cell.waitFor()
  assert.match(await cell.getAttribute('aria-label'), /scheduled now/)
  assert.doesNotMatch(await cell.getAttribute('aria-label'), /currently playing/)
  const requestCount = mediaRequests.length
  await hit(tune)
  const video = page.locator('video.pip-video-element')
  const sample = () => video.evaluate(v => ({
    time: v.currentTime,
    frames: v.getVideoPlaybackQuality().totalVideoFrames,
    edge: v.seekable.length ? v.seekable.end(v.seekable.length - 1) : null,
    width: v.videoWidth, paused: v.paused,
  }))
  await page.waitForFunction(() => {
    const v = document.querySelector('video.pip-video-element')
    return !!v && v.videoWidth === 640 && !v.paused && v.currentTime > 0.45 && v.seekable.length &&
      v.seekable.end(v.seekable.length - 1) - v.currentTime > 8
  })
  const before = await sample()
  await page.waitForFunction(before => {
    const v = document.querySelector('video.pip-video-element')
    return !!v && !v.paused && v.currentTime > before.time + 0.35 &&
      v.getVideoPlaybackQuality().totalVideoFrames > before.frames
  }, before)
  const after = await sample()
  assert.ok(after.edge - after.time > 8 && after.frames > before.frames)
  assert.ok(mediaRequests.slice(requestCount).includes('GET'))
  await hit(cell)
  await page.waitForFunction(() => [...document.querySelectorAll('.prog[aria-selected=true]')]
    .some(el => el.getAttribute('aria-label')?.startsWith('Owned listing 2026-12-12 rc-0 11,')))
  assert.match(await cell.getAttribute('aria-label'), /scheduled now/)
  if (process.env.KINORA_063_DELAYED_RED === '1') {
    assert.match(await cell.getAttribute('aria-label'), /currently playing/)
  } else {
    assert.doesNotMatch(await cell.getAttribute('aria-label'), /currently playing/)
    assert.doesNotMatch(await cell.getAttribute('class'), /is-playing/)
    assert.match(await tune.getAttribute('aria-label'), /watching delayed playback/)
  }
  assert.deepEqual((await receipt(page)).admissions, [{ command: 'open_stream', url: 'https://fixture.invalid/rc-0.webm' }])
  await capture('schedule-selected-during-delayed-playback')
  return { before, after, programmeLabel: await cell.getAttribute('aria-label'), channelLabel: await tune.getAttribute('aria-label') }
}

async function checkGuideRecordingBadges({ page, hit, capture }) {
  const width = page.viewportSize().width
  const currentTitle = 'Authored football now'
  const futureTitle = 'Authored afternoon football with extended commentary'
  const find = title => page.getByRole('gridcell',{ name:new RegExp('^'+title+',') })
  const current = find(currentTitle)
  const future = find(futureTitle)
  const earlier = find('Authored early football report')
  const filters = page.getByRole('button',{name:'Open channel filters',exact:true})
  const tools = page.getByRole('button',{name:'Live TV tools',exact:true})
  const details = page.locator('dialog[open][data-input-scope="live-guide-programme"]')
  await current.and(page.getByRole('gridcell',{name:/recording in progress/})).waitFor()
  assert.match(await current.getAttribute('aria-label'),/scheduled now.*recording in progress/)
  assert.doesNotMatch(await current.getAttribute('aria-label'),/currently playing/)
  assert.match(await earlier.getAttribute('aria-label'),/recording completed/)
  assert.match(await future.getAttribute('aria-label'),/recording scheduled/)
  if(width===1920) assert.equal(await page.locator('html').getAttribute('data-mode'),'tv')
  await filters.focus()
  await hit(filters)
  const filterPanel = page.getByRole('region',{name:'Channel and guide filters',exact:true})
  const sports = filterPanel.getByRole('group',{name:'EPG genre filter',exact:true}).getByRole('button',{name:'Sports',exact:true})
  await hit(sports)
  assert.equal(await sports.getAttribute('aria-pressed'),'true')
  assert.match(await current.getAttribute('class'),/is-genre-matched/)
  assert.match(await find('Unrelated news bulletin rc-1').getAttribute('class'),/is-genre-dimmed/)
  await page.keyboard.press('Escape')
  await filterPanel.waitFor({state:'hidden'})
  assert.equal(await filters.evaluate(el=>el===document.activeElement),true)

  await hit(tools)
  await hit(page.getByRole('menuitem',{name:'Search guide schedule',exact:true}))
  const search = page.getByRole('dialog',{name:"Search Today's Schedule",exact:true})
  const query = search.getByRole('searchbox')
  await query.fill('extended commentary')
  await hit(search.getByRole('button',{name:/Authored afternoon football with extended commentary/}))
  await search.waitFor({state:'hidden'})
  await details.getByRole('heading',{name:futureTitle,exact:true}).waitFor()
  assert.equal(await future.getAttribute('aria-selected'),'true')
  assert.doesNotMatch(await future.getAttribute('aria-label'),/scheduled now|currently playing/)
  await details.getByRole('button',{name:'Cancel Recording',exact:true}).waitFor()
  // Measure the mounted programme dialog through narrow, intermediate and
  // original remaining-viewport widths while it owns the interaction.
  const originalViewport=page.viewportSize()
  const panelLayouts=[]
  for(const width of [...new Set([390,1024,originalViewport.width])]){
    await page.setViewportSize({width,height:originalViewport.height})
    await page.waitForFunction(()=>{
      const dialog=document.querySelector('dialog[open][data-input-scope="live-guide-programme"]')
      return dialog&&dialog.getBoundingClientRect().width>0
    })
    const geometry=await details.evaluate(dialog=>{
      const box=e=>{const r=e.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}}
      const panel=box(dialog),close=[...dialog.querySelectorAll('button')].find(e=>e.getAttribute('aria-label')==='Close'||e.textContent.trim()==='Close')
      const viewport={left:0,top:0,right:innerWidth,bottom:innerHeight}
      const contained=panel.left>=viewport.left-1&&panel.top>=viewport.top-1&&panel.right<=viewport.right+1&&panel.bottom<=viewport.bottom+1
      const control=close?box(close):null
      const closeHit=!!close&&control.width>0&&control.height>0&&close.contains(document.elementFromPoint(control.left+control.width/2,control.top+control.height/2))
      return {viewport,panel,contained,close:control,closeHit,modal:dialog.matches(':modal'),scroll:{client:dialog.clientHeight,scroll:dialog.scrollHeight}}
    })
    assert.ok(geometry.contained&&geometry.modal&&geometry.closeHit,JSON.stringify({width,geometry}))
    panelLayouts.push({width,...geometry})
  }
  await page.setViewportSize(originalViewport)
  await hit(details.getByRole('button',{name:'Remind me',exact:true}))
  await details.getByRole('button',{name:'Reminder set',exact:true}).waitFor()
  await page.keyboard.press('Escape')
  await details.waitFor({state:'hidden'})
  assert.match(await future.getAttribute('aria-label'),/recording scheduled.*reminder set/)
  await future.scrollIntoViewIfNeeded()
  await capture('scheduled-recording-and-reminder-with-typography')
  const measures = await future.evaluate(el=>{
    const n=s=>el.querySelector(s)
    const names=['.prog-title','[data-guide-recording-state="scheduled"]','[data-guide-reminder="set"]']
    const box=(x)=>{ if(!x)return null; const r=x.getBoundingClientRect(); return { left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height } }
    const [title,recording,reminder]=names.map(s=>box(n(s)))
    const css=getComputedStyle(n('.prog-title'))
    const stationCss=getComputedStyle(el.closest('.guide-row').querySelector('.guide-channel-name strong'))
    return { title,recording,reminder,cell:box(el),size:parseFloat(css.fontSize),weight:css.fontWeight,channelSize:parseFloat(stationCss.fontSize),
      old:[...el.querySelectorAll('.prog-bell')].map(box) }
  })
  if(process.env.KINORA_C15_BADGES_RED==='1'){
    assert.equal(measures.old.length,2)
    assert.deepEqual(measures.old[0],measures.old[1], 'baseline puts both states in exactly the same rectangle')
    return { baselineOverlap:true, measures }
  }
  assert.ok(measures.title && measures.recording && measures.reminder)
  assert.ok(measures.title.right <= measures.recording.left+1 && measures.recording.right <= measures.reminder.left+1 &&
    measures.reminder.right <= measures.cell.right+1, 'recording, reminder and title must not cover one another or leave the cell')
  assert.ok(measures.size>=11 && measures.channelSize>=11 && measures.title.width>20)
  assert.ok(await current.locator('[data-guide-recording-state="recording"]').count()===1)
  assert.ok(await earlier.locator('[data-guide-recording-state="completed"]').count()===1)
  await future.focus()
  await page.keyboard.press('Enter')
  await details.getByRole('heading',{name:futureTitle,exact:true}).waitFor()
  await page.keyboard.press('Escape')
  await details.waitFor({state:'hidden'})
  assert.equal(await future.evaluate(el=>el===document.activeElement),true)
  assert.deepEqual((await receipt(page)).admissions,[])
  await capture('same-programme-focus-return')
  const reminderCue=process.env.KINORA_220_REMINDER_CUE
  if(reminderCue){
    const tones=()=>page.evaluate(()=>window.interfaceFeedbackEvidence.tones)
    assert.deepEqual(await tones(),[],'Scheduling must unlock at most, not play a reminder tone early.')
    const initial=await page.evaluate(()=>Date.now())
    await page.clock.setSystemTime(initial+40*60*1000)
    await page.clock.fastForward(31000)
    const notice=page.locator('.ds-toast-title').getByText('Upcoming: '+futureTitle,{exact:true})
    await notice.waitFor()
    if(reminderCue==='enabled'){
      await page.waitForFunction(()=>window.interfaceFeedbackEvidence.tones.length===1&&window.interfaceFeedbackEvidence.tones[0].ended)
      const one=(await tones())[0]
      assert.equal(one.contextState,'running')
      assert.equal(one.kind,'triangle')
      assert.ok(Math.abs(Math.max(...one.envelope.map(point=>point.amplitude))-0.011)<0.0001)
    }else assert.deepEqual(await tones(),[],'Visual notification remains without an opted-in sound.')
    await page.clock.fastForward(31000)
    assert.equal((await tones()).length,reminderCue==='enabled'?1:0)
    assert.deepEqual((await receipt(page)).admissions,[])
    await capture('220-scheduled-reminder-cue')
    await page.reload()
    await page.locator('.guide-channel-tune').first().waitFor()
    await page.clock.fastForward(31000)
    assert.deepEqual(await tones(),[],'A fresh document inside the alert window never plays a startup tone.')
    return {measures,visuallyDelivered:true,exactTones:reminderCue==='enabled'?1:0,masterOptOut:reminderCue==='master-off',startupSilent:true}
  }
  return { measures, panelLayouts, selectedFutureSeparate:true, recordingAndReminder:true, noAdmission:true }
}

async function checkRecordingAdmission({ page, hit, capture }) {
  const title = 'Owned listing 2026-12-12 rc-0 11'
  const row = page.getByRole('row').filter({ has: page.locator('.guide-channel-tune')
    .filter({ hasText: 'Fixture Replay Station 000' }) })
  const cell = row.getByRole('gridcell', { name: new RegExp('^' + title + ',') })
  const details = page.locator('dialog[open][data-input-scope="live-guide-programme"]')
  const trigger = page.getByRole('button', { name: /^Background tasks, \d+ running$/ })
  const tasks = page.getByRole('group', { name: 'Background Tasks', exact: true })
  const start = () => tasks.locator('.ds-task-item').filter({ has: page.getByText('Start recording', { exact: true }) }).first()
  const showTasks = async () => {
    if (await trigger.getAttribute('aria-expanded') !== 'true') await hit(trigger)
    await tasks.waitFor()
  }
  const record = async () => {
    if (await tasks.isVisible()) await hit(trigger)
    await hit(cell)
    await hit(details.getByRole('button', { name: 'Record Now', exact: true }))
  }
  const dismissDetails = async () => {
    await page.keyboard.press('Escape')
    await details.waitFor({ state: 'hidden' })
  }
  await record()
  await page.waitForFunction(() => typeof window.qa089Recording.release === 'function')
  await dismissDetails()
  await showTasks()
  await start().getByText('Active', { exact: true }).waitFor()
  assert.equal(await start().getByRole('progressbar').getAttribute('aria-valuenow'), null)
  assert.doesNotMatch(await start().innerText(), /Owned listing/)
  await capture('recording-start-pending')
  await page.evaluate(() => window.qa089Recording.release())
  await start().getByText('Failed', { exact: true }).waitFor()
  await record()
  await details.getByText('The recorder did not confirm this request.', { exact: true }).waitFor()
  await dismissDetails()
  await showTasks()
  await start().getByText('Not confirmed', { exact: true }).waitFor()
  await record()
  await details.getByRole('button', { name: 'Stop Recording', exact: true }).waitFor()
  await dismissDetails()
  await showTasks()
  await start().getByText('Recorder reports capture in progress.', { exact: true }).waitFor()
  await capture('recording-start-confirmed')
  const calls = await page.evaluate(() => window.qa089Recording.calls)
  assert.equal(calls.length, 3)
  assert(calls.every(call => call.id === calls[0].id && call.channel === calls[0].channel))
  assert.deepEqual((await receipt(page)).admissions, [])
  return { calls }
}

async function assertMobileStatusReachable(page, action, fullText) {
  await action.waitFor()
  await action.scrollIntoViewIfNeeded()
  const route=page.url()
  const row=action.locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " guide-row ")][1]')
  await row.locator('.guide-channel-tune').focus()
  await page.keyboard.press('Tab')
  await page.waitForFunction(el=>document.activeElement===el,await action.elementHandle())
  const geometry=await action.evaluate((el,fullText)=>{
    const g=el.closest('.guide-scroll'),row=el.closest('.guide-row'),channel=row.querySelector('.guide-channel'),status=el.closest('.guide-noinfo'),label=status.querySelector('.guide-noinfo-label')
    const r=e=>{const b=e.getBoundingClientRect();return {left:b.left,top:b.top,right:b.right,bottom:b.bottom,width:b.width,height:b.height}}
    const button=r(el),scroll=r(g),column=r(channel),text=r(label),visibleText=label.textContent,full=status.textContent.includes(fullText)
    const points=[[button.left+2,button.top+2],[button.right-2,button.top+2],[button.left+2,button.bottom-2],[button.right-2,button.bottom-2],[(button.left+button.right)/2,(button.top+button.bottom)/2]]
    const describe=node=>node?{tag:node.tagName,classes:[...node.classList].slice(0,12),role:node.getAttribute('role'),rect:r(node)}:null
    const style=e=>{const c=getComputedStyle(e);return {display:c.display,position:c.position,zIndex:c.zIndex,visibility:c.visibility,opacity:c.opacity,pointerEvents:c.pointerEvents,overflowX:c.overflowX,overflowY:c.overflowY,fontSize:c.fontSize,lineHeight:c.lineHeight,minWidth:c.minWidth,minHeight:c.minHeight,padding:c.padding,boxSizing:c.boxSizing,whiteSpace:c.whiteSpace,flex:c.flex}}
    const metrics=e=>({client:[e.clientWidth,e.clientHeight],scroll:[e.scrollWidth,e.scrollHeight],offset:[e.offsetWidth,e.offsetHeight],style:style(e)})
    const hitPoints=points.map(([x,y])=>{const hit=document.elementFromPoint(x,y);return {x,y,owned:el.contains(hit),hit:describe(hit),stack:document.elementsFromPoint(x,y).slice(0,6).map(describe)}})
    const range=document.createRange();range.selectNodeContents(label)
    const textLineRects=[...range.getClientRects()].map(b=>({left:b.left,top:b.top,right:b.right,bottom:b.bottom,width:b.width,height:b.height}))
    return {button,scroll,column,text,visibleText,full,focus:document.activeElement===el,hit:hitPoints.every(point=>point.owned),viewport:[innerWidth,innerHeight],left:g.scrollLeft,top:g.scrollTop,
      fullTextWidth:label.scrollWidth<=label.clientWidth+1,fullTextHeight:label.scrollHeight<=label.clientHeight+1,
      diagnostic:{hitPoints,buttonMetrics:metrics(el),labelMetrics:metrics(label),status:{rect:r(status),...metrics(status)},row:{rect:r(row),...metrics(row)},columnMetrics:metrics(channel),scrollMetrics:metrics(g),textLineRects,focus:describe(document.activeElement)}}
  },fullText)
  try {
    assert.ok(geometry.button.width>=44&&geometry.button.height>=44&&geometry.focus&&geometry.hit&&geometry.full&&geometry.fullTextWidth&&geometry.fullTextHeight,'Complete accessible status and 44px action must remain visible and hit-owned')
    assert.ok(geometry.button.left>=geometry.column.right-1&&geometry.button.right<=Math.min(geometry.scroll.right,geometry.viewport[0])+1&&geometry.text.left>=geometry.column.right-1&&geometry.text.right<=geometry.button.left+1)
    assert.ok(geometry.button.top>=geometry.scroll.top&&geometry.button.bottom<=Math.min(geometry.scroll.bottom,geometry.viewport[1]))
    assert.equal(page.url(),route)
  } catch (error) {
    // Refusal retains the actual post-focus geometry, not a second potentially
    // different measurement taken after screenshot/scroll. No raw URLs or values.
    error.guideStatusGeometry=geometry
    console.error('062 Guide status geometry:', JSON.stringify(geometry))
    throw error
  }
  return geometry
}
async function assertMobileGuideClock(page,hit,capture) {
  await hit(page.getByRole('button',{name:'Jump to current time',exact:true}))
  const receipt=await (await page.waitForFunction(()=>{
    const g=document.querySelector('.guide-scroll'),corner=g?.querySelector('.guide-corner'),anchor=g?.querySelector('.guide-now-indicator'),label=anchor?.querySelector('.guide-now-label')
    if(!g||!corner||!anchor||!label||getComputedStyle(anchor).visibility!=='visible')return false
    const left=corner.getBoundingClientRect().right,right=g.getBoundingClientRect().left+g.clientLeft+g.clientWidth,b=label.getBoundingClientRect(),at=anchor.getBoundingClientRect().left
    if(b.left<left-.5||b.right>right+.5||at<left||at>right||b.width<=0)return false
    const stem=parseFloat(getComputedStyle(anchor).getPropertyValue('--now-stem-x'))
    if(!Number.isFinite(stem)||Math.abs(b.left+stem-at)>.6)return false
    const ticks=[...g.querySelectorAll('.tick-label')].map(e=>{const q=e.getBoundingClientRect();return {left:q.left,right:q.right,visible:getComputedStyle(e).visibility==='visible',hasMark:!!e.closest('.tick')?.querySelector('.tick-mark')}})
    const fitting=ticks.filter(t=>t.left>=left&&t.right<=right&&t.right>t.left)
    if(!fitting.length||fitting.some(t=>!t.visible)||ticks.some(t=>!t.hasMark||(t.visible&&(t.left<left-.5||t.right>right+.5))))return false
    return {left,right,anchor:at,label:{left:b.left,right:b.right},stem,ticks,scroll:g.scrollLeft}
  })).jsonValue()
  await capture('062-mobile-clock-visible-true-anchor')
  return receipt
}
// Count and caption must paint inside the actual sticky column. The full
// screen-reader status remains separate from the visible exact count.
async function assertGuideCornerCount(page,expected) {
  const corner=page.locator('.guide-corner')
  const count=corner.locator('.guide-corner-count')
  await count.waitFor()
  await page.waitForFunction(({expected})=>{
    const e=document.querySelector('.guide-corner-count')
    return e?.textContent?.trim()===String(expected)
  },{expected})
  const observed=await corner.evaluate(el=>{
    const caption=el.querySelector('.guide-corner-caption'),count=el.querySelector('.guide-corner-count'),status=el.querySelector('.live-count-summary')
    const scroll=el.closest('.guide-scroll'),head=el.closest('.guide-head')
    const rect=e=>{const b=e.getBoundingClientRect();return {left:b.left,top:b.top,right:b.right,bottom:b.bottom,width:b.width,height:b.height}}
    const text=e=>{
      const range=document.createRange();range.selectNodeContents(e)
      const bounds=range.getBoundingClientRect(),style=getComputedStyle(e)
      return {text:e.textContent.trim(),rect:rect(e),glyphs:{left:bounds.left,top:bounds.top,right:bounds.right,bottom:bounds.bottom,width:bounds.width,height:bounds.height},
        font:{family:style.fontFamily,size:style.fontSize,lineHeight:style.lineHeight,weight:style.fontWeight},
        visible:style.visibility==='visible'&&Number(style.opacity)>0&&style.display!=='none',
        fitted:e.scrollWidth<=e.clientWidth+1&&e.scrollHeight<=e.clientHeight+1}
    }
    return {corner:rect(el),head:rect(head),scroll:rect(scroll),caption:text(caption),count:text(count),status:status.textContent,
      statusRole:status.getAttribute('role'),columnWidth:parseFloat(getComputedStyle(scroll).getPropertyValue('--col-w')),
      scrollLeft:scroll.scrollLeft,viewport:[innerWidth,innerHeight],documentWidth:document.documentElement.scrollWidth}
  })
  const within=(a,b)=>a.left>=b.left-.6&&a.right<=b.right+.6&&a.top>=b.top-.6&&a.bottom<=b.bottom+.6&&a.width>0&&a.height>0
  // Retain actual geometry even when the subsequent assertion fails.
  console.log('Guide corner geometry: '+JSON.stringify(observed))
  assert.equal(observed.count.text,String(expected))
  assert.equal(observed.caption.text,'Channels')
  assert.equal(observed.statusRole,'status')
  assert.ok(observed.status.includes('of '+expected+' unique channels'),'Accessible exact channel count must remain available')
  assert.ok(observed.count.visible&&observed.count.fitted&&observed.caption.visible&&observed.caption.fitted,'Visible label and exact count must not hide or clip')
  assert.ok(within(observed.count.glyphs,observed.corner)&&within(observed.caption.glyphs,observed.corner),'Channel header glyphs must stay inside the sticky column, not the timeline')
  const a=observed.count.glyphs,b=observed.caption.glyphs
  assert.ok(a.right<=b.left+.6||b.right<=a.left+.6||a.bottom<=b.top+.6||b.bottom<=a.top+.6,'Channel label and count must not overlap')
  assert.ok(Math.abs(observed.corner.width-observed.columnWidth)<=1&&Math.abs(observed.corner.height-observed.head.height)<=1)
  assert.ok(observed.corner.left>=observed.scroll.left&&observed.corner.right<=observed.scroll.right&&observed.documentWidth<=observed.viewport[0]+1)
  return observed
}
async function checkGuideLargeCorner({page,capture}) {
  const before=await assertGuideCornerCount(page,10000)
  await capture('062-exact-10000-channel-corner')
  const slider=page.getByRole('slider',{name:'Move through the full day',exact:true})
  await slider.focus()
  await page.keyboard.press('End')
  await page.waitForFunction(left=>{const e=document.querySelector('.guide-scroll');return e&&e.scrollLeft>0&&e.scrollLeft!==left&&Math.abs(e.scrollWidth-e.clientWidth-e.scrollLeft)<=2},before.scrollLeft)
  assert.ok(await slider.evaluate(e=>document.activeElement===e),'Timeline navigation retains real keyboard focus')
  const end=await assertGuideCornerCount(page,10000)
  assert.equal(end.corner.left,before.corner.left)
  assert.equal(end.corner.right,before.corner.right)
  assert.equal(end.columnWidth,before.columnWidth)
  assert.deepEqual((await receipt(page)).admissions,[],'Count inspection and timeline movement must not tune')
  await capture('062-exact-10000-corner-timeline-end')
  return {scope:'10000-channel-corner-only',before,end,admissions:[]}
}
async function checkGuide({ page, hit, capture }) {
  const channel = 'Fixture Replay Station 005'
  const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: new RegExp(channel) }) })
  const status = (label) => row.locator('.guide-noinfo').getByText(label, { exact: true })
  const retry = row.getByRole('button', { name: 'Retry guide for ' + channel, exact: true })
  const rematch = row.getByRole('button', { name: 'Match ' + channel + ' to an XMLTV guide', exact: true })
  const cornerInitial=await assertGuideCornerCount(page,121)
  const clock=mobileStatus&&page.viewportSize().width<=640?await assertMobileGuideClock(page,hit,capture):null
  await hit(page.getByRole('button', { name: 'Previous day', exact: true }))
  await waitPastReceipt(page, 'pending', ['rc-5'])
  await status('Loading guide…').waitFor()
  assert.equal(await retry.count(), 0)
  await release(page, 'omit')
  await waitPastReceipt(page, 'omit', ['rc-0', 'rc-5'])
  await status('Guide request failed').waitFor()
  assert.equal(await rematch.count(), 0, 'an omitted receipt is not a settled guide mismatch')
  const mobileRetry=mobileStatus&&page.viewportSize().width<=640?await assertMobileStatusReachable(page,retry,'Guide request failed'):null
  await retry.scrollIntoViewIfNeeded()
  const cornerRetry=await assertGuideCornerCount(page,121)
  assert.equal(cornerRetry.corner.left,cornerInitial.corner.left)
  assert.equal(cornerRetry.corner.right,cornerInitial.corner.right)
  await capture('omitted-receipt')
  await release(page, 'empty')
  await hit(retry)
  await status('No listings in this period').waitFor()
  assert.equal(await retry.count(), 0)
  assert.equal(await rematch.count(), 0)
  const trace = await receipt(page)
  assert.ok(exactPast(trace, 'empty', 'rc-5'), 'retry must read only the omitted owner')
  assert.deepEqual(trace.admissions, [])
  await capture('checked-empty')
  const cornerReady=await assertGuideCornerCount(page,121)
  return { trace,clock,mobileRetry,cornerInitial,cornerRetry,cornerReady }
}

// Observe actual Web Audio node timing. Do not synthesize test-side tones,
// replace decoder output or provide a fake AudioContext.
function instrumentInterfaceFeedback() {
  const NativeContext = window.AudioContext
  const log = window.interfaceFeedbackEvidence = { events: [], tones: [] }
  const envelopes = new WeakMap()
  window.addEventListener('keydown', event => {
    if (['PageDown', 'ArrowDown', 'ArrowUp'].includes(event.key)) {
      log.events.push({key:event.key, trusted:event.isTrusted, at:performance.now(),
        focus:document.activeElement?.getAttribute('data-tour')})
    }
  }, true)
  window.AudioContext = class extends NativeContext {
    createGain() {
      const gain = super.createGain()
      const envelope = []
      envelopes.set(gain,envelope)
      for(const method of ['exponentialRampToValueAtTime','linearRampToValueAtTime']){
        const run = gain.gain[method].bind(gain.gain)
        gain.gain[method] = (amplitude,time) => {
          envelope.push({amplitude,time})
          return run(amplitude,time)
        }
      }
      return gain
    }
    createOscillator() {
      const osc = super.createOscillator()
      const context = this
      const start = osc.start.bind(osc)
      const stop = osc.stop.bind(osc)
      const event = {contextState:context.state, callAt:performance.now()}
      const connect = osc.connect.bind(osc)
      osc.connect = (destination,...ports) => {
        if(envelopes.has(destination)) event.envelope=envelopes.get(destination)
        return connect(destination,...ports)
      }
      osc.start = (...args) => {
        event.kind = osc.type
        event.start = args[0] ?? context.currentTime
        log.tones.push(event)
        return start(...args)
      }
      osc.stop = (...args) => {
        event.stop = args[0] ?? context.currentTime
        return stop(...args)
      }
      osc.addEventListener('ended', () => { event.ended = true }, {once:true})
      return osc
    }
  }
}

async function checkInterfaceLevels({ page, hit, capture }) {
  const level=page.getByRole('slider',{name:'Interface sound level',exact:true})
  const enabled=page.getByRole('switch',{name:'Interface sounds',exact:true})
  const receiptPrefs=() => page.evaluate(()=>{
    const prefs=JSON.parse(localStorage.getItem('kinora.prefs.v2')??'{}')
    return {level:prefs.interfaceSoundLevel,enabled:prefs.soundFeedback!==false}
  })
  const show=route=>page.goto(origin+route,{waitUntil:'domcontentloaded'})
  const set=async percent=>{
    await level.press('Home')
    for(let amount=0;amount<percent;amount+=10) await level.press('PageUp')
    assert.equal(await level.inputValue(),String(percent))
    assert.equal(await level.getAttribute('aria-valuetext'),percent+'%')
    await page.waitForFunction(expected=>JSON.parse(localStorage.getItem('kinora.prefs.v2')??'{}').interfaceSoundLevel===expected,percent)
  }
  const observeGuide=async (label,expectedPeak)=>{
    await show('/live')
    const before=await page.evaluate(()=>window.interfaceFeedbackEvidence.tones)
    assert.deepEqual(before,[],'do not play interface sounds on startup')
    await hit(page.locator('.guide-channel-tune').filter({hasText:'Fixture Replay Station 000'}))
    const playback=await page.waitForFunction(()=>{
      const v=document.querySelector('video.pip-video-element')
      if(!v||v.paused||v.ended||v.videoWidth!==640||v.currentTime<0.6||v.readyState<2)return
      const frames=v.getVideoPlaybackQuality().totalVideoFrames
      if(!frames)return
      return {time:v.currentTime,frames,volume:v.volume,muted:v.muted}
    }).then(handle=>handle.jsonValue())
    const tones=await page.evaluate(()=>window.interfaceFeedbackEvidence.tones)
    const peak=tones.length ? Math.max(...tones[0].envelope.map(x=>x.amplitude)) : null
    if(expectedPeak===null) assert.deepEqual(tones,[])
    else {
      assert.equal(tones.length,1)
      assert.ok(tones[0].ended && tones[0].kind==='sine')
      assert.ok(Math.abs(peak-expectedPeak)<0.0001,'observed amplitude on the actual native Web Audio graph')
    }
    assert.deepEqual((await receipt(page)).admissions.map(x=>x.owner),['A'])
    return {label,peak,tones,playback}
  }
  await level.waitFor()
  assert.equal(await level.inputValue(),'100')
  await set(50)
  await page.reload()
  assert.equal(await level.inputValue(),'50')
  await capture('feedback-level-50-after-reload')
  const halfway=await observeGuide('50 percent',0.075)
  await show('/settings/audio')
  await set(0)
  const silent=await observeGuide('zero percent',null)
  await show('/settings/audio')
  await set(50)
  await enabled.press('Enter')
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('kinora.prefs.v2')??'{}').soundFeedback===false)
  assert.equal(await level.isDisabled(),true)
  assert.deepEqual(await receiptPrefs(),{level:50,enabled:false})
  const globalOff=await observeGuide('master Off with saved 50%',null)
  for(const outcome of [silent,globalOff]){
    assert.deepEqual([outcome.playback.volume,outcome.playback.muted],[halfway.playback.volume,halfway.playback.muted])
  }
  await show('/settings/audio')
  assert.equal(await level.inputValue(),'50')
  await enabled.press('Enter')
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('kinora.prefs.v2')??'{}').soundFeedback===true)
  assert.equal(await level.isEnabled(),true)
  const restored=await observeGuide('master re-enabled',0.075)
  if (process.env.KINORA_220_CATEGORY_LEVELS !== '1') return {halfway,silent,globalOff,restored}
  await show('/settings/audio')
  await hit(page.locator('summary').filter({hasText:'Levels by sound'}))
  const tuning=page.getByRole('slider',{name:'Channel tuning sound level',exact:true})
  const favourite=page.getByRole('slider',{name:'Guide favourites sound level',exact:true})
  const navigation=page.getByRole('slider',{name:'TV navigation sound level',exact:true})
  await tuning.press('Home')
  await favourite.press('Home')
  for(let step=0;step<4;step++) await favourite.press('PageUp')
  assert.deepEqual(await Promise.all([tuning.inputValue(),favourite.inputValue(),navigation.inputValue()]),['0','40','100'])
  await page.waitForFunction(()=>{
    const {interfaceSoundCategories: levels}=JSON.parse(localStorage.getItem('kinora.prefs.v2')??'{}')
    return levels?.tuning===0&&levels?.favourite===40&&levels?.navigation===100
  })
  await page.reload()
  await hit(page.locator('summary').filter({hasText:'Levels by sound'}))
  assert.deepEqual(await Promise.all([tuning.inputValue(),favourite.inputValue(),navigation.inputValue()]),['0','40','100'])
  await capture('independent-cue-levels-after-reload')
  const categoryTune=await observeGuide('tuning at zero only',null)
  await hit(page.getByRole('button',{name:'Add Fixture Replay Station 000 to favourites',exact:true}))
  await page.waitForFunction(()=>{
    const tones=window.interfaceFeedbackEvidence.tones
    return tones.length===2&&tones.every(tone=>tone.ended)
  })
  const favouritePeaks=await page.evaluate(()=>window.interfaceFeedbackEvidence.tones.map(tone=>
    Math.max(...tone.envelope.map(x=>x.amplitude))))
  assert.ok(Math.abs(favouritePeaks[0]-0.024)<0.0001)
  assert.ok(Math.abs(favouritePeaks[1]-0.028)<0.0001)
  assert.deepEqual((await receipt(page)).admissions.map(x=>x.owner),['A'])
  return {halfway,silent,globalOff,restored, categoryTune,favouritePeaks}
}

async function checkInterfaceFavourite({ page, hit, capture }) {
  const owner = 'channel:pl-replay-owned~replay-0'
  const add = page.getByRole('button',{name:'Add Fixture Replay Station 000 to favourites',exact:true})
  const remove = page.getByRole('button',{name:'Remove Fixture Replay Station 000 from favourites',exact:true})
  const persisted = expected => page.waitForFunction(({owner,expected}) =>
    Boolean(JSON.parse(localStorage.getItem('kinora.library.v2') ?? '{}').favourites?.includes(owner)) === expected,{owner,expected})
  const audio = () => page.evaluate(() => window.interfaceFeedbackEvidence.tones)
  const decoder = async previous => (await page.waitForFunction(previous => {
    const v = document.querySelector('video.pip-video-element')
    if (!v || v.paused || v.ended || v.readyState < 2 || v.videoWidth !== 640 || v.currentTime < 0.45) return
    const frames = v.getVideoPlaybackQuality().totalVideoFrames
    if (previous && (v !== window.kinora220FavouriteVideo || v.currentTime <= previous.time + 0.35 || frames <= previous.frames)) return
    window.kinora220FavouriteVideo = v
    return {time:v.currentTime,frames,muted:v.muted,volume:v.volume,source:v.currentSrc}
  },previous)).jsonValue()
  await hit(page.locator('.guide-channel-tune').filter({hasText:'Fixture Replay Station 000'}))
  const before = await decoder(null)
  await page.waitForFunction(() => window.interfaceFeedbackEvidence.tones.some(tone => tone.kind==='sine' && tone.ended))
  assert.equal(await add.getAttribute('aria-pressed'),'false')
  await persisted(false)
  await page.evaluate(() => { window.interfaceFeedbackEvidence.tones.length=0 })
  // Listen only. The real browser activation and product store own the action.
  await add.evaluate(el => el.addEventListener('click', event => { window.kinora220FavouriteTrusted=event.isTrusted },{once:true}))
  await add.press('Enter')
  assert.equal(await page.evaluate(()=>window.kinora220FavouriteTrusted),true)
  await persisted(true)
  assert.equal(await remove.getAttribute('aria-pressed'),'true')
  await page.waitForFunction(() => window.interfaceFeedbackEvidence.tones.filter(tone=>tone.ended).length===2)
  const tones = await audio()
  assert.deepEqual(tones.map(tone=>tone.kind),['sine','sine'])
  assert.ok(Math.abs(tones[1].start-tones[0].start-0.07)<0.002,'the original two-note cue is intentional')
  const during = await decoder(before)
  await capture('direct-add-keeps-playing')
  await hit(remove)
  await persisted(false)
  assert.equal(await add.getAttribute('aria-pressed'),'false')
  const after = await decoder(during)
  assert.deepEqual(await audio(),tones,'removal is silent')
  assert.deepEqual([after.source,after.muted,after.volume],[before.source,before.muted,before.volume])
  assert.deepEqual((await receipt(page)).admissions.map(({owner})=>owner),['A'])
  return {before,during,after,tones,addPersisted:true,removePersisted:true}
}

async function checkInterfaceFeedbackBurst({ page, hit, capture }) {
  const actual = (width, after) => page.waitForFunction(({width, after}) => {
    const video = document.querySelector('video.pip-video-element')
    if (!video || video.paused || video.ended || video.videoWidth !== width || video.readyState < 2 || video.currentTime < 0.45) return
    const frames = video.getVideoPlaybackQuality().totalVideoFrames
    if (!frames || (after && (window.burstVideo !== video || frames <= after.frames || video.currentTime <= after.time + 0.35))) return
    window.burstVideo = video
    return { time:video.currentTime, frames, src:video.currentSrc, muted:video.muted, volume:video.volume }
  }, {width, after}).then(handle => handle.jsonValue())
  const focusID = () => page.evaluate(() => document.activeElement?.getAttribute('data-tour'))
  await page.waitForFunction(() => document.documentElement.dataset.mode === 'tv')
  await hit(page.locator('.guide-channel-tune').filter({hasText:'Fixture Replay Station 000'}))
  const initial = await actual(640)
  await page.waitForFunction(() => window.interfaceFeedbackEvidence.tones.some(tone => tone.kind === 'sine' && tone.ended))
  const nav = page.locator('.sidebar [data-tour="nav-home"]').first()
  await nav.focus()
  const opener = await focusID()
  assert.equal(opener, 'nav-home')
  await page.evaluate(() => {
    window.interfaceFeedbackEvidence.events.length = 0
    window.interfaceFeedbackEvidence.tones.length = 0
  })

  // Queue genuine Chromium input without intermediate screenshots or frame waits,
  // so spatial navigation occurs inside the real 120ms tuning cue.
  const cdp = await page.context().newCDPSession(page)
  try {
    const dispatch = (key, code, type) => cdp.send('Input.dispatchKeyEvent', {
      key, code:key, type, windowsVirtualKeyCode:code, nativeVirtualKeyCode:code,
    })
    await Promise.all([['PageDown',34], ['ArrowDown',40], ['ArrowUp',38]].flatMap(([key,code]) =>
      [dispatch(key,code,'rawKeyDown'), dispatch(key,code,'keyUp')]))
  } finally {
    await cdp.detach()
  }
  await page.waitForURL(url => url.searchParams.get('channel') === 'pl-replay-owned~replay-1')
  const selected = await actual(480)
  const burst = await page.evaluate(() => window.interfaceFeedbackEvidence)
  assert.deepEqual(burst.events.map(event => [event.key,event.trusted]),
    [['PageDown',true],['ArrowDown',true],['ArrowUp',true]])
  assert.ok(burst.events.at(-1).at - burst.events[0].at < 120, 'Test must actually press direction inside the tune cue')
  assert.notEqual(burst.events[2].focus, opener, 'ArrowDown must move real focus even when sound is suppressed')
  assert.deepEqual(burst.tones.map(tone => tone.kind), ['sine'], 'Do not layer a navigation tick over the tune cue')
  assert.ok(Math.abs((burst.tones[0].stop - burst.tones[0].start) - 0.12) < 0.003)
  assert.ok(burst.tones[0].ended, 'The real tuning tone ends')
  await page.keyboard.press('ArrowDown')
  await page.waitForFunction(() => window.interfaceFeedbackEvidence.tones.some(tone => tone.kind === 'triangle' && tone.ended))
  assert.notEqual(await focusID(), opener, 'later standalone movement still changes focus')
  const retained = await actual(480, selected)
  assert.deepEqual([retained.src,retained.muted,retained.volume], [selected.src,selected.muted,selected.volume])
  assert.deepEqual((await receipt(page)).admissions.map(({owner}) => owner), ['A','B'])
  await capture('burst-no-stacked-audio-retained-decoder')
  return { initial, selected, retained, burst, restored:await page.evaluate(() => window.interfaceFeedbackEvidence) }
}

async function checkGuideRouteTune({ page, hit, capture }) {
  const station = (i) => page.locator('.guide-channel-tune').filter({ hasText: 'Fixture Replay Station 00' + i })
  const watch = (width, after = null) => page.waitForFunction(({ width, after }) => {
    const v = document.querySelector('video.pip-video-element')
    if (!v || v.paused || v.videoWidth !== width || v.readyState < 2 || v.currentTime < 0.45) return
    const frames = v.getVideoPlaybackQuality().totalVideoFrames
    if (!frames || (after && (frames <= after.frames || v.currentTime <= after.time + 0.3))) return
    return { width, time: v.currentTime, frames }
  }, { width, after }).then(h => h.jsonValue())
  const assertOwners = async owners => assert.deepEqual((await receipt(page)).admissions.map(x => x.owner), owners)
  await hit(station(0))
  await watch(640)
  await assertOwners(['A'])
  const trigger = page.getByRole('button', { name: 'Open Category Drawer', exact: true })
  await trigger.focus()
  await hit(trigger)
  const drawer = page.getByRole('dialog', { name: 'Channel Categories and Bouquets' })
  const filter = drawer.getByRole('textbox', { name: 'Search categories and bouquets' })
  await filter.waitFor()
  await filter.fill('Alternate QA')
  const alternate = drawer.getByRole('button', { name: /^Alternate QA/ })
  await alternate.waitFor()
  const firstA = await watch(640)
  await watch(640, firstA)
  await assertOwners(['A'])
  await capture('category-drawer-preserves-previous-decoder')
  await hit(alternate)
  await drawer.waitFor({ state: 'hidden' })
  const base = 'pl-replay-owned~replay-'
  await page.waitForURL(u => u.searchParams.get('group') === 'Alternate QA' && u.searchParams.get('channel') === base + '0')
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Open Category Drawer')
  await station(1).waitFor()
  await hit(station(1))
  await page.waitForURL(u => u.searchParams.get('group') === 'Alternate QA' && u.searchParams.get('channel') === base + '1')
  const firstB = await watch(480)
  const finalB = await watch(480, firstB)
  await assertOwners(['A','B'])
  assert.equal(await station(1).getAttribute('aria-current'), 'true')
  await capture('alternate-category-decoder-and-route-agree')
  return { firstA, firstB, finalB, admissions: (await receipt(page)).admissions }
}

async function checkPlayerHubChannelOwnership({page,touch,hit,capture}) {
  const name=i=>'Fixture Replay Station 00'+i
  const ref=i=>'channel:pl-replay-owned~replay-'+i
  const exactRoute=i=>page.waitForURL(u=>decodeURIComponent(u.pathname)==='/watch/'+ref(i))
  const decoder=width=>page.waitForFunction(width=>{
    const video=document.querySelector('.pip-dock-container video')
    return video?.videoWidth===width&&video.readyState>=2&&!video.paused&&!video.ended&&video.currentTime>.35 &&
      video.getVideoPlaybackQuality().totalVideoFrames>3 ? video : null
  },width).then(h=>h.asElement())
  const owners=async()=> (await receipt(page)).admissions.map(x=>x.owner)
  const draft=page.getByRole('status',{name:/^Direct channel entry: /})
  const numericChecks=[]
  if(numericZap){
    const filter=page.getByRole('searchbox',{name:'Filter channels or programmes',exact:true})
    if(touch)await filter.tap();else await filter.click()
    await page.waitForFunction(el=>el===document.activeElement,await filter.elementHandle())
    await page.keyboard.press('2')
    assert.equal(await filter.inputValue(),'2','the trusted digit belongs to the actual Guide text input')
    assert.equal(await draft.count(),0)
    assert.deepEqual(await owners(),[])
    await capture('numeric-digit-owned-by-guide-text-input')
    await hit(page.getByRole('button',{name:'Clear filter',exact:true}))
    assert.equal(await filter.inputValue(),'')
    numericChecks.push('trusted digit reaches real Guide input without admitting a stream')
  }
  await hit(page.locator('.guide-channel-tune').filter({hasText:name(0)}))
  const videoA=await decoder(640)
  const dock=page.getByRole('complementary',{name:'Picture-in-picture player',exact:true})
  if(touch)await dock.tap({position:{x:10,y:10}})
  else await dock.hover()
  await page.waitForFunction(()=>{
    const e=document.querySelector('.pip-dock-container.is-docked .pip-dock-overlay')
    return e&&getComputedStyle(e).pointerEvents==='auto'&&Number(getComputedStyle(e).opacity)>.95
  })
  await hit(dock.getByRole('button',{name:'Expand to full player',exact:true}))
  await exactRoute(0)
  const control=page.getByTestId('player-control-hub')
  const opener=page.getByTestId('player-control-hub-btn')
  const picture=control.getByTestId('pch-cat-video')
  const back=control.getByTestId('pch-back-btn')
  const localFocus=loc=>loc.evaluate(el=>el===document.activeElement)
  const measureA=()=>videoA.evaluate(v=>({ connected:v.isConnected, ownsNode:document.querySelector('.pip-dock-container video')===v,
    width:v.videoWidth,now:v.currentTime,src:v.currentSrc,frames:v.getVideoPlaybackQuality().totalVideoFrames, paused:v.paused, ended:v.ended }))
  await hit(opener)
  await hit(picture)
  await back.waitFor()
  await page.waitForFunction(el=>el===document.activeElement,await back.elementHandle())
  const initial=await measureA()
  assert.equal(initial.ownsNode,true)
  assert.equal(initial.paused,false)
  assert.deepEqual(await owners(),['A'])
  await capture('player-hub-before-viewer-input')

  await page.keyboard.press('PageUp')

  const focus=[]
  for(const key of ['PageDown','[',']','q']){
    await page.keyboard.press(key)
    assert.equal(decodeURIComponent(new URL(page.url()).pathname),'/watch/'+ref(0),key)
    assert.equal(await localFocus(back),true,key)
    focus.push(key)
  }
  // Secondary exact event-source check, not physical remote or controller evidence.
  const semantic=await page.evaluate(()=>['channelUp','channelDown','recall'].map(action=>{
    const event=new CustomEvent('kinora:input-action',{detail:{action,source:'remote'},cancelable:true})
    window.dispatchEvent(event)
    return event.defaultPrevented
  }))
  assert.deepEqual(semantic,[true,true,true])
  await page.waitForFunction(({v,initial})=>v===document.querySelector('.pip-dock-container video')&&v.currentSrc===initial.src&&
    !v.paused&&!v.ended&&v.currentTime>initial.now+.35&&v.getVideoPlaybackQuality().totalVideoFrames>initial.frames,
  {v:videoA,initial})
  assert.equal(decodeURIComponent(new URL(page.url()).pathname),'/watch/'+ref(0))
  assert.deepEqual(await owners(),['A'])
  const during=await measureA()
  await capture('same-advancing-live-player-under-control-hub')
  const stableA=async(start,window=.35)=>{
    await page.waitForFunction(({v,start,window})=>v===document.querySelector('.pip-dock-container video')&&
      v.currentSrc===start.src&&!v.paused&&!v.ended&&v.currentTime>start.now+window&&
      v.getVideoPlaybackQuality().totalVideoFrames>start.frames,{v:videoA,start,window})
    assert.equal(decodeURIComponent(new URL(page.url()).pathname),'/watch/'+ref(0))
    assert.deepEqual(await owners(),['A'])
    return measureA()
  }
  const observeB=async()=>{
    await exactRoute(1)
    const videoB=await decoder(480)
    const first=await videoB.evaluate(v=>({width:v.videoWidth,time:v.currentTime,frames:v.getVideoPlaybackQuality().totalVideoFrames,src:v.currentSrc}))
    await page.waitForFunction(({v,first})=>v===document.querySelector('.pip-dock-container video')&&
      !v.paused&&!v.ended&&v.currentSrc===first.src&&v.videoWidth===480&&v.currentTime>first.time+.25&&
      v.getVideoPlaybackQuality().totalVideoFrames>first.frames,{v:videoB,first})
    assert.deepEqual(await owners(),['A','B'])
    return videoB.evaluate(v=>({width:v.videoWidth,time:v.currentTime,frames:v.getVideoPlaybackQuality().totalVideoFrames,src:v.currentSrc}))
  }
  if(numericZap){
    await page.keyboard.press('2')
    if(numericZap==='red'){
      await draft.getByText(name(1),{exact:true}).waitFor()
      assert.ok(await localFocus(back),'RED requires the Picture subcategory actually owns foreground focus')
      await capture('old-numeric-zap-behind-focused-control')
      const switched=await observeB()
      return {initial,during,focus,semantic,switched,numericChecks,numericMode:numericZap,owners:await owners()}
    }
    assert.equal(await draft.count(),0)
    const after=await stableA(during,1.45)
    assert.equal(await localFocus(back),true)
    numericChecks.push({phase:'digit in Control Hub cannot start the numeric timer',after})
    await capture('numeric-control-hub-keeps-a-decoder')
  }
  await page.keyboard.press('Escape')
  await picture.waitFor()
  await page.waitForFunction(el=>el===document.activeElement,await picture.elementHandle())
  assert.deepEqual(await owners(),['A'])
  await page.keyboard.press('Escape')
  await control.waitFor({state:'hidden'})
  await page.waitForFunction(el=>el===document.activeElement,await opener.elementHandle())
  if(numericZap==='green'){
    await page.keyboard.press('9')
    await draft.getByText('No channel 9',{exact:true}).waitFor()
    await draft.waitFor({state:'detached'})
    await stableA(await measureA())
    numericChecks.push('unmatched digit expires without another admission')

    await page.keyboard.press('2')
    await draft.getByText(name(1),{exact:true}).waitFor()
    const beforeOwnerChange=await measureA()
    await hit(opener)
    await picture.waitFor()
    await page.waitForFunction(el=>el===document.activeElement,await control.getByRole('button',{name:'Close Playback Control Hub',exact:true}).elementHandle())
    await draft.waitFor({state:'detached'})
    const retired=await stableA(beforeOwnerChange,1.45)
    numericChecks.push({phase:'opening focused Control Hub retires an already pending 2',retired})
    await page.keyboard.press('Escape')
    await control.waitFor({state:'hidden'})
    await page.waitForFunction(el=>el===document.activeElement,await opener.elementHandle())

    await page.keyboard.press('2')
    await draft.getByText(name(1),{exact:true}).waitFor()
    await page.keyboard.press('Escape')
    await draft.waitFor({state:'detached'})
    const cancel=await stableA(await measureA(),1.45)
    assert.ok(await localFocus(opener),'Escape only cancels the HUD, not the Player or focused opener')
    numericChecks.push({phase:'explicit cancelled number stays off after timeout; Player keeps focus and stream',cancel})

    await page.keyboard.press('2')
    await draft.getByText(name(1),{exact:true}).waitFor()
    assert.deepEqual(await owners(),['A'],'a candidate number is not yet a changed stream')
    await page.keyboard.press('Enter')
    const switched=await observeB()
    await draft.waitFor({state:'detached'})
    await capture('one-ordinary-numeric-admission-advances-b')
    return {initial,during,focus,semantic,switched,numericChecks,numericMode:numericZap,owners:await owners()}
  }
  await page.keyboard.press(']')
  await exactRoute(1)
  const videoB=await decoder(480)
  assert.deepEqual(await owners(),['A','B'])
  const switched=await videoB.evaluate(v=>({width:v.videoWidth,time:v.currentTime,frames:v.getVideoPlaybackQuality().totalVideoFrames}))
  await capture('normal-single-retune-after-two-layer-close')
  return {initial,during,focus,semantic,switched,owners:await owners()}
}

async function checkSpacingDensity({ page, touch, hit, capture }) {
  const viewport = page.viewportSize()
  const report = []
  const prefs = () => page.evaluate(() => JSON.parse(localStorage.getItem('kinora.prefs.v2')))
  const layout = touch ? 'compact' : 'wide'
  const selectedLayout = touch ? /^Compact/ : /^Wide/
  async function settings() {
    await page.goto(origin + '/settings/appearance')
    const fine = page.locator('details.appearance-customize')
    const summary = fine.locator(':scope > summary[data-tour="appearance-fine-tune"]')
    await summary.waitFor()
    if (!await fine.evaluate(el => el.open)) await hit(summary)
    return fine.getByRole('radiogroup', { name:'Interface Density', exact:true })
  }
  await settings()
  await hit(page.getByRole('radiogroup', { name:'Layout mode', exact:true }).getByRole('radio', { name:selectedLayout }))
  await page.waitForFunction(expected => document.documentElement.dataset.layout === expected,layout)
  const baselinePrefs = await prefs()
  for (const [density,label,expectedRow] of [['comfortable','Comfortable',64],['compact','Compact',52],['spacious','Spacious',76]]) {
    const type = await settings()
    const target = type.getByRole('radio',{name:label,exact:true})
    await hit(target)
    await page.waitForFunction(expected => document.documentElement.dataset.density === expected,density)
    assert.equal(await target.getAttribute('aria-checked'),'true')
    if (touch) assert.ok((await target.boundingBox()).height>=44)
    const current = await prefs()
    assert.equal(current.layoutMode,layout)
    for (const key of ['guideZoom','viewMode','textSize','accent','layoutMode']) assert.deepEqual(current[key],baselinePrefs[key])

    await page.goto(origin + '/library?focus=continue-watching')
    const overview=page.locator('.library-overview')
    await overview.waitFor()
    const library = await overview.evaluate(el => {
      const sections=[...el.querySelectorAll(':scope > section')].filter(section=>section.getClientRects().length>0)
      const first=sections[0]?.getBoundingClientRect(), second=sections[1]?.getBoundingClientRect()
      const spacing=getComputedStyle(el), marginTop=sections[1]?parseFloat(getComputedStyle(sections[1]).marginTop)||0:null
      const transforms=[]
      for(let node=el;node;node=node.parentElement){
        const transform=getComputedStyle(node).transform
        if(transform!=='none'){
          const matrix=new DOMMatrixReadOnly(transform)
          transforms.push({scaleX:Math.hypot(matrix.a,matrix.b),scaleY:Math.hypot(matrix.c,matrix.d)})
        }
      }
      return {gap:parseFloat(spacing.rowGap), actualGap:first&&second?second.top-first.bottom:null,
       role:parseFloat(spacing.getPropertyValue('--space-section')),display:spacing.display, marginTop,
       sectionCount:sections.length, overflow:document.documentElement.scrollWidth-innerWidth,
       title:sections[0]?.querySelector('h2')?.textContent,
       cap:parseFloat(getComputedStyle(el.closest('.page')).maxWidth), transforms}
    })
    assert.ok(library.sectionCount>=2,'Measure real adjacent sections, not only their CSS token')
    assert.ok(Math.abs(library.actualGap-library.role)<2,'Rendered separation follows the semantic section role')
    if(process.env.KINORA_156_DENSITY_BASELINE==='1'){
      assert.equal(library.display,'block','Old literal gap is on a non-grid, non-flex container')
      assert.ok(Math.abs(library.marginTop-library.role)<1,'Legacy sibling margins actually owned spacing')
    }else{
      assert.equal(library.display,'grid')
      assert.ok(Math.abs(library.gap-library.role)<1)
      assert.ok(library.marginTop<=1,'Avoid double spacing from inherited stack margins')
    }
    assert.ok(library.overflow<=0)
    assert.ok(library.transforms.every(s=>s.scaleX===1&&s.scaleY===1),'No geometry from root scaling')
    assert.equal(library.cap,touch?1280:2560)
    await capture('156-library-'+density)

    await page.goto(origin + '/live')
    const long=page.getByRole('gridcell',{name:/^Owned listing 2026-12-12 rc-0 11,/})
    const short=page.getByRole('gridcell',{name:/^Owned listing 2026-12-12 rc-0 13,/})
    await long.waitFor()
    await short.waitFor()
    const guide=await long.evaluate((cell,shortText)=>{
      const row = cell.closest('[role="row"]')
      const sibling = [...row.querySelectorAll('[role="gridcell"]')].find(el=>el.getAttribute('aria-label')?.startsWith(shortText))
      const viewport = row.closest('.guide-scroll')
      const nextRow = row.nextElementSibling?.matches('.guide-row') ? row.nextElementSibling : null
      return {
        rowHeight:row.getBoundingClientRect().height,
        rowPitch:nextRow?nextRow.getBoundingClientRect().top-row.getBoundingClientRect().top:null,
        rowToken:parseFloat(getComputedStyle(viewport).getPropertyValue('--row-h')),
        timelineViewport:viewport.clientWidth, stationWidth:parseFloat(getComputedStyle(viewport).getPropertyValue('--col-w')),
        twoHourWidth:cell.getBoundingClientRect().width, oneHourWidth:sibling?.getBoundingClientRect().width,
        pageOverflow:document.documentElement.scrollWidth-innerWidth, admissions:window.guideFixture.admissions.length,
      }
    },'Owned listing 2026-12-12 rc-0 13,')
    assert.ok(Math.abs(guide.rowHeight-expectedRow)<1,JSON.stringify(guide))
    assert.equal(guide.rowToken,expectedRow)
    assert.ok(guide.rowPitch!==null && Math.abs(guide.rowPitch-expectedRow)<2)
    assert.ok(Math.abs(guide.twoHourWidth-2*guide.oneHourWidth)<4,'Long and short cells retain proportional duration')
    const declaredHours = current.guideZoom ?? 3
    const expectedTwoHours = (guide.timelineViewport-guide.stationWidth)/declaredHours*2
    assert.ok(Math.abs(guide.twoHourWidth-expectedTwoHours)<4,JSON.stringify({density, declaredHours, expectedTwoHours, guide}))
    assert.ok(guide.pageOverflow<=0,'Only the feature-owned horizontal Guide track may scroll')
    assert.equal(guide.admissions,0)
    await capture('156-guide-'+density)
    report.push({density,library,guide})
  }
  const [comfortable,compact,spacious]=report
  assert.ok(compact.library.actualGap<comfortable.library.actualGap&&comfortable.library.actualGap<spacious.library.actualGap,
    'Rendered Library sections follow Compact / Comfortable / Spacious independently of layout width')
  return {viewport,layout,report}
}

async function checkGuideCategoryRole({page,touch,hit,capture,guideRoleOpacity}) {
  const trigger=page.getByRole('button',{name:'Open Category Drawer',exact:true})
  const drawer=page.getByRole('dialog',{name:'Channel Categories and Bouquets'})
  const prefs=()=>page.evaluate(()=>localStorage.getItem('kinora.prefs.v2'))
  const initial=await prefs()
  const route=page.url()
  await trigger.focus()
  await hit(trigger)
  await drawer.getByRole('textbox',{name:'Search categories and bouquets'}).waitFor()
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Search categories and bouquets')
  const sample=()=>drawer.evaluate(panel=>{
    const style=getComputedStyle(panel),root=getComputedStyle(document.documentElement)
    const scrim=panel.closest('.category-drawer-backdrop')
    const cx=document.createElement('canvas').getContext('2d')
    cx.fillStyle=style.backgroundColor
    cx.fillRect(0,0,1,1)
    return {role:panel.dataset.materialSurface??null,palette:style.backgroundColor,
      alpha:cx.getImageData(0,0,1,1).data[3],shadow:style.boxShadow,
      channelToken:root.getPropertyValue('--material-channelDrawer-opacity-effective').trim(),
      otherToken:root.getPropertyValue('--material-drawer-opacity-effective').trim(),
      effectiveToken:style.getPropertyValue('--material-opacity-effective').trim(),
      panelFilter:style.backdropFilter,scrimFilter:getComputedStyle(scrim).backdropFilter,
      scrimRole:scrim.hasAttribute('data-material-surface'),modal:panel.matches(':modal'),
      selected:panel.querySelector('button[aria-pressed="true"]')?.textContent?.trim()}
  })
  const ordinary=await sample()
  assert.equal(ordinary.channelToken,Math.round(guideRoleOpacity*100)+'%')
  assert.notEqual(ordinary.channelToken,ordinary.otherToken)
  assert.equal(ordinary.scrimRole,false)
  assert.equal(ordinary.scrimFilter,'blur(3px)')
  assert.equal(ordinary.modal,false,'Preserve actual Guide DOM side panel; do not relabel it as a native top layer')
  assert.ok(ordinary.selected)
  let forced=null
  if(guideRole==='baseline'){
    assert.equal(ordinary.role,null)
    assert.equal(ordinary.alpha,255,'previous registered override cannot paint the standalone Guide panel')
  } else{
    assert.equal(ordinary.role,'channelDrawer')
    assert.equal(ordinary.effectiveToken,ordinary.channelToken)
    assert.ok(Math.abs(ordinary.alpha-guideRoleOpacity*255)<=1,'Compare actual computed paint alpha, not the token alone')
    await capture('152-channel-role-painted')
    // An actual mounted Guide drawer, with conservative simulated safe-area
    // tokens and enlarged text. This is a geometry contract, not physical
    // device/notch certification. Test the real close, category and manager
    // controls via hit-testing after scroll, not a document scrollWidth proxy.
    const viewport = page.viewportSize()
    const savedStyle = await page.evaluate(() => document.documentElement.getAttribute('style'))
    try {
      await page.setViewportSize({width:320,height:360})
      await page.evaluate(() => {
        const root = document.documentElement.style
        for (const [name,value] of Object.entries({'--safe-top':'24px','--safe-right':'20px','--safe-bottom':'24px','--safe-left':'22px','font-size':'24px'})) root.setProperty(name,value)
        root.setProperty('font-size','24px','important')
      })
      assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).fontSize),'24px')
      const close = drawer.getByRole('button',{name:'Close categories drawer'})
      const firstCategory = drawer.locator('.category-item-btn').first()
      const manage = drawer.getByRole('button',{name:'Manage Bouquets & Categories'})
      for (const [name,control] of [['close',close],['category',firstCategory],['manager',manage]]) {
        await control.scrollIntoViewIfNeeded()
        // Focus naturally scrolls the actual target and must be retained.
        await control.focus()
        const actual = await control.evaluate(el => {
          const r=el.getBoundingClientRect()
          const hit=document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2)
          return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height,focused:document.activeElement===el,hit:el===hit||el.contains(hit)}
        })
        assert.ok(actual.focused && actual.hit && actual.height>=44 && actual.width>=44,name+' target must remain usable '+JSON.stringify(actual))
        assert.ok(actual.left>=22 && actual.right<=300 && actual.top>=24 && actual.bottom<=336,name+' must fit usable inset rectangle '+JSON.stringify(actual))
        await capture('204-category-safe-'+name)
      }
      await page.keyboard.press('Tab')
      assert.equal(await close.evaluate(el=>document.activeElement===el),true,'last→first inside the actual short drawer')
      await page.keyboard.press('Shift+Tab')
      assert.equal(await manage.evaluate(el=>document.activeElement===el),true,'first→last without escaping the short drawer')
    } finally {
      await page.evaluate(saved => { const root=document.documentElement; if(saved===null)root.removeAttribute('style');else root.setAttribute('style',saved) },savedStyle)
      await page.setViewportSize(viewport)
      await drawer.getByRole('textbox',{name:'Search categories and bouquets'}).focus()
    }
    await page.emulateMedia({forcedColors:'active'})
    await page.waitForFunction(()=>matchMedia('(forced-colors: active)').matches)
    forced=await sample()
    assert.equal(forced.role,'channelDrawer')
    assert.equal(forced.alpha,255)
    assert.equal(forced.panelFilter,'none')
    assert.equal(forced.scrimFilter,'none')
    assert.equal(forced.shadow,'none')
    assert.equal(forced.selected,ordinary.selected)
    await capture('152-channel-role-forced-colours')
  }
  if(touch)await hit(drawer.getByRole('button',{name:'Close categories drawer'}))
  else await page.keyboard.press('Escape')
  await drawer.waitFor({state:'hidden'})
  assert.equal(await trigger.evaluate(el=>el===document.activeElement),true)
  assert.equal(page.url(),route)
  assert.equal(await prefs(),initial)
  assert.deepEqual((await receipt(page)).admissions,[])
  return {guideRole,guideRoleOpacity,ordinary,forced,focusRestored:true,noMediaOrPreferenceWrites:true}
}

async function checkGuideMaterialCascade({ page, touch, hit, capture }) {
  const trigger = page.getByRole('button', { name: 'Open Category Drawer', exact: true })
  const drawer = page.getByRole('dialog', { name: 'Channel Categories and Bouquets' })
  const search = drawer.getByRole('textbox', { name: 'Search categories and bouquets' })
  const prefs = () => page.evaluate(() => Object.fromEntries(
    ['kinora.prefs.v2', 'kinora.active_profile.v1'].map(key => [key, localStorage.getItem(key)])))
  const initial = await prefs()
  const route = page.url()
  // Give the actual invoker a keyboard owner; touch does not consistently focus buttons.
  await trigger.focus()
  await hit(trigger)
  await search.waitFor()
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Search categories and bouquets')
  const cdp = await page.context().newCDPSession(page)
  const readings = {}
  try {
    const cases = [
      ['normal', false, false],
      ['transparency', false, true],
      ['forced-colours', true, false],
      ['combined', true, true],
      ['restored', false, false],
    ]
    for (const [label, forced, reduced] of cases) {
      await cdp.send('Emulation.setEmulatedMedia', { features: [
        { name: 'forced-colors', value: forced ? 'active' : 'none' },
        { name: 'prefers-reduced-transparency', value: reduced ? 'reduce' : 'no-preference' },
      ] })
      assert.deepEqual(await page.evaluate(() => ({
        forced: matchMedia('(forced-colors: active)').matches,
        reduced: matchMedia('(prefers-reduced-transparency: reduce)').matches,
      })), { forced, reduced }, label + ' browser media state')
      readings[label] = await drawer.evaluate(panel => {
        const style = getComputedStyle(panel.closest('.category-drawer-backdrop'))
        const bounds = panel.getBoundingClientRect()
        return {
          filter: style.backdropFilter, scrim: style.backgroundColor, display: style.display,
          panel: [bounds.x, bounds.y, bounds.width, bounds.height],
          focus: document.activeElement?.getAttribute('aria-label'),
          selected: [...panel.querySelectorAll('button[aria-pressed="true"]')].map(el => el.textContent?.trim()),
        }
      })
      const actual = readings[label]
      const expectedFilter = guideCascade === 'candidate' && (forced || reduced) ? 'none' : 'blur(3px)'
      assert.equal(actual.filter, expectedFilter, label + ' Guide Categories scrim computed filter')
      assert.equal(actual.display, 'flex', label + ' scrim remains visible')
      assert.ok(actual.panel[2] > 0 && actual.panel[3] > 0)
      assert.equal(actual.focus, 'Search categories and bouquets')
      assert.equal(actual.selected.length, 1, label + ' only the chosen category is pressed')
      assert.deepEqual(actual.panel, readings.normal.panel, label + ' same drawer geometry')
      assert.deepEqual(actual.selected, readings.normal.selected, label + ' same selected category')
      if (!forced) assert.equal(actual.scrim, readings.normal.scrim, label + ' preserves the current theme scrim')
      if (label === 'normal' || label === 'combined') await capture('cascade-' + label)
    }
  } finally {
    await cdp.detach()
  }
  if (touch) await hit(drawer.getByRole('button', { name: 'Close categories drawer' }))
  else await page.keyboard.press('Escape')
  await drawer.waitFor({ state: 'hidden' })
  assert.equal(await trigger.evaluate(el => el === document.activeElement), true, 'focus returns to live Guide invoker')
  assert.equal(page.url(), route)
  assert.deepEqual(await prefs(), initial, 'OS media changes never rewrite app preferences')
  assert.deepEqual((await receipt(page)).admissions, [], 'changing appearance does not start a transport')
  return { guideCascade, readings, restoredFocus: true, noPreferenceWrites: true }
}

async function checkGuideLongGroup({ page, touch, hit, capture }) {
  const viewport = page.viewportSize()
  const rail = page.getByRole('group', { name: 'Channel category', exact: true })
  const categories = rail.getByRole('button', { name: 'Open Category Drawer', exact: true })
  const drawer = page.getByRole('dialog', { name: 'Channel Categories and Bouquets' })
  await hit(categories)
  const search = drawer.getByRole('textbox', { name: 'Search categories and bouquets' })
  await search.fill('Community Specials')
  const longChoice = drawer.getByRole('button').filter({ has: page.getByText(longGuideGroup, { exact: true }) })
  await longChoice.waitFor()
  await capture('search-full-provider-category')
  await hit(longChoice)
  await drawer.waitFor({ state: 'hidden' })
  await page.waitForURL(url => url.searchParams.get('group') === longGuideGroup)
  const selected = rail.getByRole('button', { name: longGuideGroup, exact: true })
  await selected.waitFor()
  assert.equal(await selected.getAttribute('aria-pressed'), 'true')
  const first = page.getByRole('gridcell', { name: /^Owned listing 2026-12-12 rc-0 11,/ })
  const second = page.getByRole('gridcell', { name: /^Owned listing 2026-12-12 rc-0 13,/ })
  await first.waitFor()
  await second.waitFor()
  const measure = () => rail.evaluate(el => {
    const bounds = el.getBoundingClientRect()
    const current = el.querySelector('.chip[aria-pressed="true"]')
    const label = current?.querySelector('span')
    const chip = current.getBoundingClientRect()
    const guard = el.closest('.main').getBoundingClientRect()
    const lead = document.elementFromPoint(chip.x + 13, chip.y + chip.height / 2)
    return { left: chip.left, right: chip.right, top: chip.top, height: chip.height, containerLeft: bounds.left,
      containerRight: bounds.right, workspaceRight: guard.right,
      labelWidth: label.clientWidth, labelScrollWidth: label.scrollWidth, hit: lead && current.contains(lead) }
  })
  const metrics = await measure()
  await capture('provider-category-selected')
  assert.ok(metrics.left >= metrics.containerLeft - 1 && metrics.right <= metrics.containerRight + 1 &&
    metrics.right <= Math.min(viewport.width, metrics.workspaceRight) + 1, 'selected category must fit fully inside the rail and visible workspace: ' + JSON.stringify(metrics))
  assert.equal(metrics.hit, true)
  if (touch) assert.ok(metrics.height >= 44, 'the selected category remains a full-height touch target')
  const proportions = await Promise.all([first,second].map(c => c.evaluate(el => ({ width: el.getBoundingClientRect().width }))))
  assert.ok(Math.abs(proportions[0].width - 2 * proportions[1].width) < 4, 'overflow fix must not alter the programme duration geometry')
  assert.equal(await page.locator('.guide-channel-tune').filter({ hasText: 'Fixture Replay Station 001' }).count(), 0)

  await categories.focus()
  const focusOrder = []
  for (const target of ['All', 'Favourites', longGuideGroup]) {
    await page.keyboard.press('Tab')
    const button = rail.getByRole('button', { name: target, exact: true })
    assert.equal(await button.evaluate(el => el === document.activeElement), true, 'visible focus must reach ' + target)
    focusOrder.push(target)
  }
  await capture('provider-category-keyboard-focus')
  await hit(rail.getByRole('button', { name: 'All', exact: true }))
  await page.waitForURL(url => !url.searchParams.has('group'))
  await page.locator('.guide-channel-tune').filter({ hasText: 'Fixture Replay Station 001' }).waitFor()
  assert.deepEqual((await receipt(page)).admissions, [])
  return { metrics, proportions, focusOrder, noTune: true }
}

async function checkPlayerHubLayout({ page, touch, hit, capture }) {
  await page.goto(new URL('/settings/epg', page.url()).href)
  const widthControl = page.getByRole('radiogroup', { name: 'Broadcast Hub width', exact: true })
  const positionControl = page.getByRole('radiogroup', { name: 'Broadcast Hub position', exact: true })
  const extras = page.getByRole('switch', { name: 'Show extra programme information', exact: true })
  const spacing = page.getByRole('radiogroup', { name: 'Broadcast Hub spacing', exact: true }).getByRole('radio', { name: 'Roomy', exact: true })
  const timeout = page.getByRole('radiogroup', { name: 'Channel banner timeout', exact: true }).getByRole('radio', { name: '8 sec', exact: true })
  await widthControl.waitFor()
  await hit(widthControl.getByRole('radio', { name: 'Wide', exact: true }))
  await hit(positionControl.getByRole('radio', { name: 'End', exact: true }))
  await hit(spacing)
  await hit(timeout)
  assert.equal(await extras.getAttribute('aria-checked'), 'true')
  await hit(extras)
  await page.reload()
  await widthControl.waitFor()
  assert.equal(await widthControl.getByRole('radio', { name: 'Wide', exact: true }).getAttribute('aria-checked'), 'true')
  assert.equal(await positionControl.getByRole('radio', { name: 'End', exact: true }).getAttribute('aria-checked'), 'true')
  assert.equal(await extras.getAttribute('aria-checked'), 'false')
  assert.equal(await spacing.getAttribute('aria-checked'), 'true')
  assert.equal(await timeout.getAttribute('aria-checked'), 'true')

  // Use the existing per-surface Appearance owner; no duplicate Hub opacity setting.
  await page.goto(new URL('/settings/appearance', page.url()).href)
  const fine = page.locator('details.appearance-customize')
  const fineSummary = fine.locator(':scope > summary[data-tour="appearance-fine-tune"]')
  await fineSummary.waitFor()
  if (!await fine.evaluate(el => el.open)) await hit(fineSummary)
  const glass = fine.locator('details#set-material-glass')
  if (!await glass.evaluate(el => el.open)) await hit(glass.locator(':scope > summary'))
  const getOpacity = role => page.evaluate(role => getComputedStyle(document.documentElement)
    .getPropertyValue(`--material-${role}-opacity-effective`).trim(), role)
  const priorHubOpacity = await getOpacity('broadcastHub')
  const priorDrawerOpacity = await getOpacity('drawer')
  assert.ok(parseFloat(priorHubOpacity) < 100 && priorDrawerOpacity, 'authored profile starts with a translucent Hub')
  await glass.getByRole('combobox', { name:/^Application surface/ }).selectOption('broadcastHub')
  await glass.getByRole('slider', { name:/^Surface opacity/ }).press('End')
  await hit(page.locator('.appearance-draft-bar').getByRole('button', { name:'Apply changes', exact:true }))
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('kinora.prefs.v2') ?? '{}').material?.surfaces?.broadcastHub?.opacity === 1)
  assert.equal(await getOpacity('drawer'), priorDrawerOpacity, 'only Broadcast Hub material changed')
  await page.goto(new URL('/live', page.url()).href)
  await hit(page.locator('.guide-channel-tune').filter({ hasText: 'Fixture Replay Station 000' }))
  const dock = page.getByRole('complementary', { name: 'Picture-in-picture player', exact: true })
  const video = (await page.waitForFunction(() => Array.from(document.querySelectorAll('.pip-dock-container video'))
    .find(v => v.videoWidth === 640 && !v.paused && v.currentTime > .4 && v.getVideoPlaybackQuality().totalVideoFrames > 4))).asElement()
  assert.ok(video, 'authored live video advanced before entering the expanded Player')
  if (touch) await dock.tap({ position: { x: 10, y: 10 } })
  else await dock.hover()
  await page.waitForFunction(() => {
    const overlay = document.querySelector('.pip-dock-container.is-docked .pip-dock-overlay')
    return overlay && getComputedStyle(overlay).pointerEvents === 'auto' && Number(getComputedStyle(overlay).opacity) > .95
  })
  await hit(dock.getByRole('button', { name: 'Expand to full player', exact: true }))
  await page.waitForURL(u => decodeURIComponent(u.pathname) === '/watch/channel:pl-replay-owned~replay-0')
  const hub = page.getByTestId('broadcast-hub')
  await hit(page.getByTestId('dock-hub-btn'))
  await hub.getByRole('heading', { name: 'Owned listing 2026-12-12 rc-0 11', exact: true }).waitFor()
  assert.equal(await hub.getAttribute('data-hub-size'), 'wide')
  assert.equal(await hub.getAttribute('data-hub-position'), 'end')
  assert.equal(await hub.locator('.bh-id-sub').count(), 0, 'secondary adornments are hidden')
  assert.equal(await hub.locator('.bh-slot-snippet').count(), 0, 'the compact surface does not render summary copy')
  await page.waitForFunction(() => {
    const panel = document.querySelector('[data-testid="broadcast-hub"]')
    return panel && Number(getComputedStyle(panel).opacity) > .95
  })
  const geometry = await hub.evaluate(panel => {
    const stage = panel.closest('.player').getBoundingClientRect()
    const box = panel.getBoundingClientRect()
    const style = getComputedStyle(panel)
    return { panelWidth:box.width, stageWidth:stage.width, left:box.left-stage.left, right:stage.right-box.right,
      backdropOpacity:style.getPropertyValue('--material-opacity-effective').trim(), contentOpacity: Number(style.opacity) }
  })
  assert.equal(geometry.backdropOpacity, '100%')
  assert.ok(geometry.contentOpacity > .5, 'material appearance must not fade the text')
  assert.ok(geometry.left >= 0 && geometry.right >= 0, JSON.stringify(geometry))
  if (touch) assert.ok(Math.abs(geometry.left - geometry.right) < 3, 'touch fallback stays centred')
  else assert.ok(geometry.panelWidth > 1010 && Math.abs(geometry.right-18) < 3 && geometry.left > 100, 'wide desktop option anchors to end')
  await capture('profile-live-hub-layout')
  const mappedTv=await page.locator('html').getAttribute('data-mode')==='tv'
  if(mappedTv){
    const opener=hub.getByTestId('bh-mode-synopsis')
    await opener.focus()
    await page.keyboard.press('ArrowRight')
    await hub.locator('[data-tv-focused="true"]').waitFor()
    assert.equal(await opener.evaluate(el=>document.activeElement===el),false)
    assert.equal(await hub.evaluate(el=>el.contains(document.activeElement)),true)
    await capture('mapped-tv-hub-focus')
  }
  await hit(hub.getByTestId('bh-mode-synopsis'))
  await hub.getByTestId('bh-level-synopsis').getByRole('heading', { name: 'Owned listing 2026-12-12 rc-0 11', exact: true }).waitFor()
  await hit(hub.getByTestId('bh-mode-browse'))
  const spacingPixels = await hub.locator('.bh-channel-grid').evaluate(el => parseFloat(getComputedStyle(el).rowGap))
  assert.equal(spacingPixels, 11, 'roomy mode changes actual listing geometry')
  await hit(hub.getByTestId('bh-level-browse').locator('.bh-ch-card-select').filter({ hasText: 'Fixture Replay Station 001' }))
  await hub.getByTestId('bh-preview-badge').waitFor()
  assert.match(await hub.locator('.bh-undisturbed-note').innerText(), /Fixture Replay Station 000/)
  const progress = await video.evaluate(v => ({ src: v.currentSrc, time:v.currentTime, frames: v.getVideoPlaybackQuality().totalVideoFrames }))
  await page.waitForFunction(({ video,progress }) => video.isConnected && !video.paused && video.currentSrc === progress.src &&
    video.currentTime > progress.time + .25 && video.getVideoPlaybackQuality().totalVideoFrames > progress.frames, { video,progress })
  assert.deepEqual((await receipt(page)).admissions, [{ command: 'open_stream', url: 'https://fixture.invalid/rc-0.webm' }])
  let compactDismissElapsedMs = null
  if (!touch) {
    await hit(hub.getByTestId('bh-collapse-btn'))
    await hub.getByTestId('bh-compact-banner').waitFor()
    await page.mouse.move(2, 2)
    const started = performance.now()
    // The former fixed HUD timer was 3500 ms. The banner must still be
    // present beyond that while ordinary Player controls are free to hide.
    await page.waitForTimeout(4100)
    assert.equal(await hub.getByTestId('bh-compact-banner').isVisible(), true)
    await hub.waitFor({ state:'hidden', timeout: 6500 })
    compactDismissElapsedMs = Math.round(performance.now() - started)
    assert.ok(compactDismissElapsedMs >= 7500, String(compactDismissElapsedMs))
    assert.ok(await video.evaluate(v => v.isConnected && !v.paused && v.currentTime > 4))
    assert.equal((await receipt(page)).admissions.length, 1, 'timer did not tune or restart playback')
  }
  return { geometry, spacingPixels, compactDismissElapsedMs, mappedTv, narrowScreenCentre:touch, sameDecoder: true, oneAdmission:true }
}

async function checkMinimizedRetry({page,touch,hit,capture,malformedRequested,releaseMalformed,assetAttempts}){
  const station='pl-replay-owned~replay-0'
  const button=page.locator('.guide-channel-tune').filter({hasText:'Fixture Replay Station 000'})
  await hit(button)
  await page.waitForURL(u=>u.pathname==='/live'&&u.searchParams.get('channel')===station)
  let requestTimeout
  try {
    await Promise.race([malformedRequested,new Promise((_,reject)=>{
      requestTimeout=setTimeout(()=>reject(Error('The first authored byte request did not reach the held fixture')),10000)
    })])
  } finally { clearTimeout(requestTimeout) }
  const dock=page.getByRole('complementary',{name:'Picture-in-picture player',exact:true})
  const video=await dock.locator('video').elementHandle()
  const identity=async()=>video.evaluate(v=>({
    count:document.querySelectorAll('video.pip-video-element').length, same:document.querySelector('video.pip-video-element')===v,
    src:v.currentSrc, ready:v.readyState, time:v.currentTime, frames:v.getVideoPlaybackQuality().totalVideoFrames,
    paused:v.paused, width:v.videoWidth, code:v.error?.code??null,
  }))
  assert.deepEqual(await identity(),{count:1,same:true,src:'',ready:0,time:0,frames:0,paused:true,width:0,code:null})
  if(touch)await dock.tap({position:{x:10,y:10}})
  else await dock.hover()
  await page.waitForFunction(()=>{
    const overlay=document.querySelector('.pip-dock-container.is-docked .pip-dock-overlay')
    return overlay&&getComputedStyle(overlay).pointerEvents==='auto'&&Number(getComputedStyle(overlay).opacity)>.95
  })
  const minimize=dock.getByRole('button',{name:'Minimize player',exact:true})
  await minimize.focus()
  await minimize.press('Enter')
  const restore=dock.getByRole('button',{name:'Expand player',exact:true})
  await restore.waitFor()
  assert.equal(await restore.evaluate(el=>document.activeElement===el),true)
  assert.equal(await dock.getByRole('button',{name:'Pause',exact:true}).count(),0)

  // Malformed WebM is released only after a real minimize. React reacts to the
  // browser's decoder error; the test injects no event or playback status.
  releaseMalformed()
  const retry=dock.getByRole('button',{name:'Retry stream',exact:true})
  await retry.waitFor()
  const failure=await dock.getByRole('status').innerText()
  assert.match(failure,/could not be decoded/i)
  assert.equal(await retry.isEnabled(),true)
  assert.equal(await dock.getByRole('button',{name:'Pause',exact:true}).count(),0)
  assert.equal(await dock.getByRole('button',{name:'Play',exact:true}).count(),0)
  assert.equal((await receipt(page)).admissions.length,1,'automatic retry has not fired ahead of the user')
  const stopped=await identity()
  assert.ok(stopped.same&&stopped.count===1&&stopped.frames===0&&stopped.code>0,'actual malformed media generated a decoder error without frames')
  await retry.focus()
  await retry.press('Enter')
  await page.waitForFunction(v=>v.isConnected&&!v.paused&&v.videoWidth===640&&v.currentTime>.35&&v.getVideoPlaybackQuality().totalVideoFrames>4,video)
  const recovered=await identity()
  assert.ok(recovered.same&&recovered.count===1&&recovered.code===null)
  assert.notEqual(recovered.src,stopped.src,'retry replaced the failed blob, not the persistent element')
  const success=await receipt(page)
  assert.deepEqual(success.admissions.map(a=>[a.session,a.url]),[[80,'https://fixture.invalid/rc-0.webm'],[81,'https://fixture.invalid/rc-0.webm']])
  const observations=await page.evaluate(()=>window.d11MiniTrace)
  assert.equal(observations.clicks.length,1)
  assert.deepEqual({trusted:observations.clicks[0].trusted,minimized:observations.clicks[0].minimized,admissions:observations.clicks[0].admissions},{trusted:true,minimized:true,admissions:1})
  assert.ok(observations.mediaErrors.some(e=>e.code===stopped.code&&e.frames===0))
  assert.ok(observations.clicks[0].at<=success.admissions[1].at,'actual human Retry control precedes the second admission')
  assert.deepEqual(observations.releases.map(x=>x.session),[80],'failed attempt was retired before reporting successful playback')
  assert.deepEqual(assetAttempts.map(x=>x.kind),['malformed','authored'])
  assert.equal(new URL(page.url()).searchParams.get('channel'),station,'logical source and route do not move')
  assert.equal(await dock.getByRole('button',{name:'Retry stream',exact:true}).count(),0)
  const pause=dock.getByRole('button',{name:'Pause',exact:true})
  await pause.waitFor()
  assert.equal(await pause.isEnabled(),true)
  await capture('d11-minimized-retry-recovered')
  return {failure,stopped,recovered,observations,admissions:success.admissions,assets:assetAttempts}
}

async function checkPlayerHubFocus({ page, touch, hit, capture }) {
  const channel = 'pl-replay-owned~replay-0'
  await hit(page.locator('.guide-channel-tune').filter({ hasText: 'Fixture Replay Station 000' }))
  const dock = page.getByRole('complementary', { name: 'Picture-in-picture player', exact: true })
  const at = (await page.waitForFunction(() => Array.from(document.querySelectorAll('.pip-dock-container video'))
    .find(v => v.videoWidth === 640 && !v.paused && v.currentTime > .4 && v.getVideoPlaybackQuality().totalVideoFrames > 4))).asElement()
  assert.ok(at)
  const media = () => at.evaluate(v => ({
    src: v.currentSrc, time: v.currentTime, frames: v.getVideoPlaybackQuality().totalVideoFrames, paused: v.paused,
    same: v.isConnected && document.querySelector('.pip-dock-container video') === v,
  }))
  const start = await media()
  if (touch) await dock.tap({ position: { x: 10, y: 10 } })
  else await dock.hover()
  await page.waitForFunction(() => {
    const overlay = document.querySelector('.pip-dock-container.is-docked .pip-dock-overlay')
    return overlay && getComputedStyle(overlay).pointerEvents === 'auto' && Number(getComputedStyle(overlay).opacity) > .95
  })
  await hit(dock.getByRole('button', { name: 'Expand to full player', exact: true }))
  await page.waitForURL(u => decodeURIComponent(u.pathname) === '/watch/channel:' + channel)
  const stage = page.locator('.player')
  if (await stage.evaluate(el => el.classList.contains('controls-hidden'))) {
    const { width, height } = page.viewportSize()
    if (touch) await stage.tap({ position: { x: Math.floor(width / 2), y: Math.floor(height / 2) } })
    else await page.mouse.move(width / 2, height / 2)
  }
  const hub = page.getByTestId('broadcast-hub')
  const dockTrigger = page.getByTestId('dock-hub-btn')
  const infoTrigger = page.getByRole('button', { name: 'Toggle Now and Next guide bar', exact: true })
  const active = (l) => l.evaluate(el => document.activeElement === el)
  const nowNext = hub.getByTestId('bh-mode-now-next')
  const phases = []
  const advance = async (label) => {
    const before = await media()
    assert.ok(before.same && !before.paused && before.src === start.src, label)
    await page.waitForFunction(({ at, before }) => at.isConnected && !at.paused &&
      at.currentSrc === before.src && at.currentTime > before.time + .25 &&
      at.getVideoPlaybackQuality().totalVideoFrames > before.frames, { at, before })
    phases.push({ label, ...await media() })
  }
  await hit(dockTrigger)
  await nowNext.waitFor()
  assert.equal(await active(nowNext), true, 'explicit dock open must focus the active Hub level')
  assert.equal(await dockTrigger.getAttribute('aria-expanded'), 'true')
  await hit(hub.getByTestId('bh-mode-mini-grid'))
  const programme = hub.getByTestId('bh-level-mini-grid').getByRole('button', { name: /^Owned listing 2026-12-12 rc-0 11,/ })
  await programme.focus()
  assert.equal(await active(programme), true)
  await advance('Mini Guide while decoder remains owned')
  await capture('mini-guide-programme-focus')
  await page.keyboard.press('Escape')
  await hub.getByTestId('bh-level-now-next').waitFor()
  assert.equal(await active(nowNext), true, 'removing the focused Mini Guide cell must focus the remaining active Hub tab')
  await page.keyboard.press('Escape')
  await hub.waitFor({ state: 'hidden' })
  assert.equal(await active(dockTrigger), true, 'full escape must return to exact dock control')
  assert.equal(await dockTrigger.getAttribute('aria-expanded'), 'false')
  await advance('Escape restores dock opener')
  await capture('return-to-original-dock-trigger')
  await hit(infoTrigger)
  await nowNext.waitFor()
  assert.equal(await active(nowNext), true, 'explicit header open must focus the active Hub level')
  await hit(hub.getByRole('button', { name: 'Close Broadcast Hub', exact: true }))
  await hub.waitFor({ state: 'hidden' })
  assert.equal(await active(infoTrigger), true, 'clicking Close must return to exact header Info trigger')
  await advance('Close restores header opener')
  if (!touch && process.env.KINORA_204_SHORTCUT_FOCUS) {
    assert.ok(['red', 'green'].includes(process.env.KINORA_204_SHORTCUT_FOCUS))
    const items = [
      ['g', page.getByRole('region', { name: 'Channel Broadcast Schedule', exact: true }), page.getByRole('button', { name: 'Quick TV Guide', exact: true })],
      ['z', page.getByRole('dialog', { name: 'Quick channel selector', exact: true }), page.getByRole('button', { name: 'Quick Channels (Z)', exact: true })],
    ]
    for (const [key, drawer, matchingTrigger] of items) {
      await page.evaluate(() => document.activeElement?.blur())
      assert.equal(await page.evaluate(() => document.activeElement === document.body), true)
      await page.keyboard.press(key)
      await drawer.waitFor()
      await page.waitForFunction(sel => document.querySelector(sel)?.contains(document.activeElement), key === 'g' ? '.player-drawer' : '.quick-channel-drawer')
      await page.keyboard.press('Escape')
      await drawer.waitFor({ state: 'hidden' })
      const expected = process.env.KINORA_204_SHORTCUT_FOCUS === 'red' ? page.getByTestId('player-control-hub-btn') : matchingTrigger
      await page.waitForFunction(node => node === document.activeElement, await expected.elementHandle())
      await advance('Keyboard fallback focus after ' + key)
    }
  }
  let fullscreenReceipt
  if (process.env.KINORA_D11_LIVE === '1') {
    assert.equal(await page.getByTestId('vod-dual-timeline').count(),0,'live does not expose a fabricated VOD length')
    await stage.getByRole('group',{name:'Programme schedule and channel playback',exact:true}).waitFor()
    const full=stage.getByRole('button',{name:'Full screen',exact:true})
    assert.equal(await page.evaluate(()=>document.fullscreenEnabled),true)
    if(touch)await full.tap()
    else await full.click()
    await page.waitForFunction(()=>document.fullscreenElement===document.documentElement && document.querySelector('.player')?.classList.contains('is-fullscreen'))
    await advance('real live browser fullscreen')
    await page.waitForFunction(()=>document.querySelector('.player')?.classList.contains('controls-hidden'))
    const {width,height}=page.viewportSize()
    if(touch)await stage.tap({position:{x:width/2,y:height/2}})
    else{await page.mouse.move(width/2,height/2);await page.mouse.move(width/2+1,height/2)}
    await page.waitForFunction(()=>!document.querySelector('.player')?.classList.contains('controls-hidden'))
    const exit=stage.getByRole('button',{name:'Exit full screen',exact:true})
    if(touch)await exit.tap()
    else await exit.click()
    await page.waitForFunction(()=>document.fullscreenElement===null && !document.querySelector('.player')?.classList.contains('is-fullscreen') && window.kinoraD11WindowTrace.filter(entry=>entry.event==='fullscreenchange').length===2)
    fullscreenReceipt=assertBrowserFullscreenReceipt(assert,await page.evaluate(()=>window.kinoraD11WindowTrace))
    await advance('input restored live fullscreen controls')
    await hit(stage.getByRole('button',{name:'Close player',exact:true}))
    await page.waitForURL(u=>u.pathname==='/live')
    await advance('live Guide still has the original docked decoder')
    if (touch) await dock.tap({position:{x:10,y:10}})
    else await dock.hover()
    await page.waitForFunction(()=>Number(getComputedStyle(document.querySelector('.pip-dock-overlay')).opacity)>.95)
    const minimize=dock.getByRole('button',{name:'Minimize player',exact:true})
    await minimize.focus()
    await minimize.press('Enter')
    const restore=dock.getByRole('button',{name:'Expand player',exact:true})
    await restore.waitFor()
    assert.equal(await active(restore),true,'live Restore has the focus formerly owned by Minimize')
    await advance('live minimized decoder still advances')
    await restore.press('Enter')
    await minimize.waitFor()
    assert.equal(await active(minimize),true,'live restore returns focus to Minimize')
    await advance('live restored dock')
  }
  assert.deepEqual((await receipt(page)).admissions, [{ command: 'open_stream', url: 'https://fixture.invalid/rc-0.webm' }])
  return { phases, oneAdmission: true, ...(fullscreenReceipt ? {fullscreenReceipt} : {}) }
}

async function checkSportsCatalogue({ page, hit, capture }) {
  const panel = page.getByRole('region', { name: 'Sports on your TV Guide', exact: true })
  const current = panel.getByRole('link', { name: 'Open Authored local cup broadcast in TV Guide', exact: true })
  const upcoming = panel.getByRole('link', { name: 'Open Authored racing review in TV Guide', exact: true })
  await panel.waitFor()
  await page.waitForFunction(() => window.guideFixture.requests.some(r => r.phase === 'held' && r.ids.includes('rc-0')))
  await panel.getByText('Checking sports listings…', { exact: true }).waitFor()
  assert.equal(await current.count(), 0)
  await page.evaluate(() => window.guideSports274.resolve('refused'))
  await panel.getByText(/Could not check listings for/).waitFor()
  assert.equal(await panel.getByText(/No current or upcoming sports programmes/).count(),0)
  assert.equal(await current.count(),0)
  await capture('sports-guide-refusal-is-not-empty')
  await page.evaluate(() => window.guideSports274.resolve('ready'))
  await hit(panel.getByRole('button', { name: 'Retry sports listings', exact: true }))
  await current.waitFor()
  await upcoming.waitFor()
  const list = panel.getByRole('list', { name: 'Checked sports programmes', exact: true })
  const rows = list.getByRole('listitem')
  assert.equal(await rows.count(),2)
  assert.match(await rows.nth(0).innerText(), /Scheduled now.*Authored local cup broadcast/s)
  assert.match(await rows.nth(1).innerText(), /Upcoming.*Authored racing review/s)
  assert.equal(await panel.getByText('Unrelated authored bulletin',{exact:true}).count(),0)
  assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'actual Sports shelf fits the current viewport')
  assert.ok(await current.evaluate(el => {
    const { width, height } = el.getBoundingClientRect()
    return width >= 44 && height >= 44
  }))
  await capture('checked-sports-content-above-directory')
  await hit(upcoming)
  const id = 'pl-replay-owned~replay-0'
  await page.waitForURL(url => url.pathname === '/live' && url.searchParams.get('focusChannel') === id &&
    !url.searchParams.has('channel') && url.searchParams.get('programme')?.startsWith(id+'@'))
  const details = page.locator('dialog[open][data-input-scope="live-guide-programme"]')
  await details.getByRole('heading',{name:'Authored racing review',exact:true}).waitFor()
  assert.deepEqual((await receipt(page)).admissions,[])
  await capture('exact-future-programme-details-without-tuning')
  return { loaded:2, failureNeverEmpty:true, authoredHandoff:'Authored racing review', noAdmission:true }
}

async function checkMiniGuideMidnight({ page, touch, hit, capture }) {
  await hit(page.locator('.guide-channel-tune').filter({ hasText: 'Fixture Replay Station 000' }))
  const dock = page.getByRole('complementary', { name: 'Picture-in-picture player', exact: true })
  const video = (await page.waitForFunction(() => Array.from(document.querySelectorAll('.pip-dock-container video'))
    .find(v => v.videoWidth === 640 && !v.paused && v.currentTime > 0.4 && v.getVideoPlaybackQuality().totalVideoFrames > 4))).asElement()
  assert.ok(video)
  const state = () => video.evaluate(v => ({
    owns: v.isConnected && document.querySelector('.pip-dock-container video') === v,
    src: v.currentSrc, time: v.currentTime, frames: v.getVideoPlaybackQuality().totalVideoFrames, paused: v.paused,
  }))
  const start = await state()
  const advancing = async () => {
    const before = await state()
    await page.waitForFunction(({ v, before }) => v.isConnected && v.currentSrc === before.src && !v.paused &&
      v.currentTime > before.time + 0.25 && v.getVideoPlaybackQuality().totalVideoFrames > before.frames, { v: video, before })
    const after = await state()
    assert.equal(after.owns, true)
    assert.equal(after.src, start.src)
    return after
  }
  if(process.env.KINORA_062_GUIDE_PREVIEW==='1'){
    const inspect=page.getByRole('gridcell',{name:/^Authored midnight crossover 0,/})
    const dialog=page.locator('dialog[open][data-input-scope="live-guide-programme"]')
    await inspect.waitFor()
    assert.equal(await inspect.count(),1)
    const sourceBefore=(await receipt(page)).admissions
    assert.deepEqual(sourceBefore,[{command:'open_stream',url:'https://fixture.invalid/rc-0.webm'}])
    const before=await advancing()
    await inspect.focus()
    assert.equal(await inspect.evaluate(e=>e===document.activeElement),true)
    assert.equal(await dialog.count(),0)
    await page.keyboard.press('ArrowDown')
    assert.equal(await dialog.count(),0)
    assert.equal(await inspect.evaluate(e=>e===document.activeElement),false)
    await page.keyboard.press('ArrowUp')
    await page.waitForFunction(e=>e===document.activeElement,await inspect.elementHandle())
    assert.equal(await dialog.count(),0)
    const routeBefore=page.url()
    const scroll=()=>page.locator('.guide-scroll').evaluate(e=>({left:e.scrollLeft,top:e.scrollTop}))
    const originalScroll=await scroll()
    const rect=locator=>locator.evaluate(e=>{const r=e.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height,viewport:[innerWidth,innerHeight]}})
    const originalCell=await rect(inspect)
    await page.keyboard.press('Enter')
    await dialog.getByRole('heading',{name:'Authored midnight crossover 0',exact:true}).waitFor()
    await page.waitForFunction(()=>{const d=document.querySelector('dialog.guide-programme-preview[open]');return d&&Number(getComputedStyle(d).opacity)>.95})
    assert.equal(await dialog.count(),1)
    assert.equal(await dialog.evaluate(el=>el.classList.contains('guide-programme-preview')&&el.matches(':modal')),true)
    const compact=await rect(dialog),cellAfter=await rect(inspect)
    assert.ok(compact.width<=386&&compact.height<=482&&compact.left>=0&&compact.top>=0&&compact.right<=compact.viewport[0]+1&&compact.bottom<=compact.viewport[1]+1,'Actual compact overlay fits viewport')
    assert.deepEqual(cellAfter,originalCell,'Compact opening must not reflow the actual guide cell')
    assert.deepEqual(await scroll(),originalScroll,'Compact opening must not scroll the Guide')
    assert.equal(await dialog.locator('.panel-time-pill').count(),1)
    assert.equal(await dialog.locator('.panel-desc').count(),1)
    assert.equal(await dialog.locator('.panel-art,.later').count(),0)
    assert.equal(await dialog.getByRole('link',{name:'Open player',exact:true}).count(),1)
    assert.deepEqual((await receipt(page)).admissions,sourceBefore)
    const previewHandle=await dialog.elementHandle()
    const selectedUrl=page.url()
    await capture('062-actual-first-enter-compact')
    await hit(dialog.getByRole('button',{name:'More details',exact:true}))
    assert.equal(await dialog.evaluate((el,prior)=>el===prior&&el.classList.contains('sheet'),previewHandle),true)
    assert.equal(page.url(),selectedUrl)
    await capture('062-actual-same-dialog-full')
    await page.keyboard.press('Escape')
    await dialog.waitFor({state:'hidden'})
    await page.waitForFunction(el=>document.activeElement===el,await inspect.elementHandle())
    const expectedRoute=new URL(routeBefore),returnedRoute=new URL(page.url())
    expectedRoute.searchParams.delete('focusChannel');returnedRoute.searchParams.delete('focusChannel')
    assert.equal(returnedRoute.href,expectedRoute.href,'Back keeps all original route state except the restored focus channel')
    assert.deepEqual(await scroll(),originalScroll)
    const after=await advancing()
    assert.ok(after.frames>before.frames)
    assert.equal(after.src,before.src)
    assert.deepEqual((await receipt(page)).admissions,sourceBefore)
    if(touch){
      await inspect.tap()
      await dialog.getByRole('button',{name:'More details',exact:true}).waitFor()
      assert.equal(await dialog.evaluate(el=>el.classList.contains('guide-programme-preview')),true)
      await hit(dialog.getByRole('button',{name:'Back to guide',exact:true}))
      await dialog.waitFor({state:'hidden'})
      await page.waitForFunction(el=>document.activeElement===el,await inspect.elementHandle())
      assert.deepEqual((await receipt(page)).admissions,sourceBefore)
    }
    await capture('062-guide-exact-restored-cell')
    return {scope:'062-compact-first-actual-browser',compact,originalCell,before,after,touch,onlyAdmittedOriginal:true,physicalRemote:false}
  }
  if (touch) await dock.tap({ position: { x: 10, y: 10 } })
  else await dock.hover()
  await page.waitForFunction(() => {
    const overlay = document.querySelector('.pip-dock-container.is-docked .pip-dock-overlay')
    return overlay && getComputedStyle(overlay).pointerEvents === 'auto' && Number(getComputedStyle(overlay).opacity) > .95
  })
  await hit(dock.getByRole('button', { name: 'Expand to full player', exact: true }))
  const owner = 'pl-replay-owned~replay-0'
  await page.waitForURL(u => decodeURIComponent(u.pathname) === '/watch/channel:' + owner)
  const stage = page.locator('.player')
  if (await stage.evaluate(el => el.classList.contains('controls-hidden'))) {
    const { width, height } = page.viewportSize()
    if (touch) await stage.tap({ position: { x: Math.floor(width / 2), y: Math.floor(height / 2) } })
    else await page.mouse.move(width / 2, height / 2)
  }
  const broadcast = page.getByTestId('broadcast-hub')
  const mini = broadcast.getByTestId('bh-mode-mini-grid')
  if (!await mini.isVisible()) {
    const expander = broadcast.getByTestId('bh-expand-btn')
    if (await expander.isVisible()) await hit(expander)
    else await hit(page.getByTestId('dock-hub-btn'))
  }
  await hit(mini)
  const grid = broadcast.getByTestId('bh-level-mini-grid')
  const crossover = grid.getByRole('button', { name: /^Authored midnight crossover 0,/ })
  const next = grid.getByRole('button', { name: /^Authored next-day programme 0,/ })
  await crossover.waitFor()
  await page.waitForFunction(() => window.guideFixture.requests.some(r => r.phase === 'ready' && r.ids.includes('rc-0') &&
    r.from === new Date(2026, 11, 13).getTime()))
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await capture('mini-guide-crosses-midnight')
  assert.equal(await crossover.count(), 1, 'a programme returned by both days must not duplicate')
  assert.equal(await next.count(), 1, 'a checked next-day listing must appear in the visible two-hour window')
  const layout = (cell) => cell.evaluate(el => ({ left: parseFloat(el.style.left), width: parseFloat(el.style.width) }))
  const first = await layout(crossover)
  assert.ok(Math.abs(first.left - 100 * 10 / 120) < .001 && first.width === 25)
  const following = await layout(next)
  assert.ok(Math.abs(following.left - 100 * 50 / 120) < .001 && following.width === 25)
  await hit(next)
  await broadcast.getByRole('heading', { name: 'Authored next-day programme 0', exact: true }).waitFor()
  const miniPlaying = await advancing()
  await hit(broadcast.getByRole('button', { name: 'Full Guide', exact: true }))
  await page.waitForURL(u => u.pathname === '/live' && u.searchParams.get('guideDay') === '1' &&
    u.searchParams.get('channel') === owner && u.searchParams.get('focusChannel') === owner &&
    u.searchParams.get('programme')?.startsWith(owner+'@'))
  await page.locator('dialog[open][data-input-scope="live-guide-programme"]')
    .getByRole('heading', { name: 'Authored next-day programme 0', exact: true }).waitFor()
  const fullPlaying = await advancing()
  assert.deepEqual((await receipt(page)).admissions, [{ command: 'open_stream', url: 'https://fixture.invalid/rc-0.webm' }])
  await capture('full-guide-restores-next-day-programme')
  return { start, miniPlaying, fullPlaying, following, exactProgramme: new URL(page.url()).searchParams.get('programme') }
}

async function checkGuideCategoryKeys({ page, hit, capture }) {
  const station = (i) => page.locator('.guide-channel-tune').filter({ hasText: 'Fixture Replay Station 00' + i })
  const routeOwner = (i) => 'pl-replay-owned~replay-' + i
  const waitOwner = (i) => page.waitForURL(url => url.searchParams.get('channel') === routeOwner(i))
  const decoder = (width, previous = null) => page.waitForFunction(({ width, previous }) => {
    const v = document.querySelector('video.pip-video-element')
    if (!v || v.paused || v.videoWidth !== width || v.readyState < 2 || v.currentTime < 0.45) return
    const frames = v.getVideoPlaybackQuality().totalVideoFrames
    if (!frames || (previous && (frames <= previous.frames || v.currentTime <= previous.time + 0.35))) return
    return { width, time: v.currentTime, frames, src: v.currentSrc }
  }, { width, previous }).then(h => h.jsonValue())
  const trace = async () => (await receipt(page)).admissions.map(x => x.owner)
  await hit(station(0))
  await waitOwner(0)
  await decoder(640)
  await hit(station(1))
  await waitOwner(1)
  const start = await decoder(480)
  assert.deepEqual(await trace(), ['A', 'B'])

  const toolsTabMode = process.env.KINORA_C14_TOOLS_TAB
  if (toolsTabMode) {
    assert.ok(['red', 'green'].includes(toolsTabMode))
    const opener = page.getByRole('button', { name: 'Live TV tools', exact: true })
    const menu = page.getByRole('menu', { name: 'Live TV tools menu', exact: true })
    const items = menu.getByRole('menuitem')
    const search = page.getByRole('searchbox', { name: 'Filter channels or programmes' })
    const focus = () => page.evaluate(() => ({
      inside: Boolean(document.activeElement?.closest('#guide-tools-menu')),
      label: document.activeElement?.getAttribute('aria-label'),
    }))
    const itemFocused = (item) => item.evaluate((el) => el === document.activeElement)
    const keyboardOpen = async () => {
      await opener.press('Enter')
      await menu.waitFor()
      assert.ok(await itemFocused(items.first()), 'trusted Enter focuses the first actual menuitem')
    }
    await keyboardOpen()
    await page.keyboard.press('End')
    assert.ok(await itemFocused(items.last()), 'End focuses the last menuitem')
    await page.keyboard.press('ArrowDown')
    assert.ok(await itemFocused(items.first()), 'ArrowDown wraps from the last menuitem')
    await page.keyboard.press('Tab')
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const tab = { ...(await focus()), shown: await menu.isVisible() }
    if (toolsTabMode === 'red') {
      assert.ok(tab.inside && tab.shown, 'stock Tab wrongly walks through the dropdown')
      await page.keyboard.press('Escape')
    } else {
      assert.ok(!tab.inside && !tab.shown, 'candidate Tab exits and closes the dropdown')
    }
    await keyboardOpen()
    await page.keyboard.press('Shift+Tab')
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const reverse = { ...(await focus()), shown: await menu.isVisible() }
    assert.equal(reverse.inside, false)
    assert.equal(reverse.label, 'Live TV tools')
    if (toolsTabMode === 'red') {
      assert.equal(reverse.shown, true, 'stock Shift+Tab leaves its dropdown behind')
      await page.keyboard.press('Escape')
    } else {
      assert.equal(reverse.shown, false, 'candidate Shift+Tab closes the dropdown')
    }
    await keyboardOpen()
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'hidden' })
    assert.ok(await itemFocused(opener), 'Escape restores the real Tools opener')
    await hit(opener)
    await menu.waitFor()
    await hit(search)
    const pointerAway = { ...(await focus()), shown: await menu.isVisible() }
    if (toolsTabMode === 'red') {
      assert.ok(pointerAway.shown, 'stock only dismisses outside the whole toolbar')
      await page.keyboard.press('Escape')
      assert.ok(await itemFocused(opener), 'stock Escape steals focus from the sibling search')
    } else {
      assert.equal(pointerAway.shown, false, 'candidate dismisses on a sibling toolbar pointer interaction')
      assert.ok(await itemFocused(search), 'candidate preserves sibling search focus')
      await page.keyboard.press('k')
      assert.equal(await search.inputValue(), 'k', 'candidate sibling search accepts actual typing')
    }
    const end = await decoder(480, start)
    assert.equal(end.src, start.src)
    assert.deepEqual(await trace(), ['A', 'B'])
    assert.equal(new URL(page.url()).searchParams.get('channel'), routeOwner(1))
    await capture('guide-tools-menu-tab-ownership')
    return { toolsTabMode, tab, reverse, pointerAway, start, end, admissions: await trace() }
  }

  if (overviewScope) {
    const scroller = page.locator('.guide-scroll')
    const overview = page.getByRole('group',{name:'Full-day guide navigation',exact:true})
    const slider = overview.getByRole('slider',{name:'Move through the full day',exact:true})
    const next = overview.getByRole('button',{name:'Next day',exact:true})
    const nowButton = page.getByRole('button',{name:'Jump to current time',exact:true})
    await slider.waitFor()
    assert.ok(await slider.isEnabled())
    const rowOrder=await page.locator('.guide-channel-tune').evaluateAll(elements=>elements.flatMap(element=>{
      const match=element.textContent?.match(/Fixture Replay Station 00([012])/)
      return match ? [Number(match[1])] : []
    }))
    assert.deepEqual([...rowOrder].sort(),[0,1,2],'exact A/B/C authored rows are mounted')
    const bIndex=rowOrder.indexOf(1)
    assert.equal(rowOrder[(bIndex+1)%rowOrder.length],2,'PageDown follows B to C in the displayed order')
    assert.equal(rowOrder[(bIndex-1+rowOrder.length)%rowOrder.length],0,'PageUp precedes B with A in the displayed order')
    await next.focus()
    await page.keyboard.press('Tab')
    assert.ok(await slider.evaluate(el=>document.activeElement===el),'Tab reaches the actual timeline navigator.')
    const metrics=()=>scroller.evaluate(area=>{
      const inner=area.querySelector('.guide-inner'), fullDay=area.closest('.live').querySelector('.guide-overview')
      const control=fullDay.querySelector('input[type="range"]')
      const col=parseFloat(getComputedStyle(area).getPropertyValue('--col-w'))
      const ppm=(inner.clientWidth-col)/1440 // Fixed test day is a normal 24-hour day.
      return {left:area.scrollLeft,minute:area.scrollLeft/ppm,rangeEnd:(area.scrollWidth-area.clientWidth)/ppm,
       span:(area.clientWidth-col)/ppm,spoken:control.getAttribute('aria-valuetext'),
       visible:fullDay.querySelector('.guide-overview-readout strong').textContent,
       stillFocused:document.activeElement===control}
    })
    const waitMinute=minute=>page.waitForFunction(wanted=>{
      const area=document.querySelector('.guide-scroll'),inner=area?.querySelector('.guide-inner')
      const col=area?parseFloat(getComputedStyle(area).getPropertyValue('--col-w')):0
      const ppm=inner?(inner.clientWidth-col)/1440:0
      return ppm>0&&Math.abs(area.scrollLeft/ppm-wanted)<=3
    },minute)
    const consume=async key=>{
      await page.keyboard.press(key)
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    }
    const read=async phase=>{
      const report=await metrics()
      assert.ok(Math.abs(report.span-180)<3,JSON.stringify(report))
      assert.ok(report.stillFocused && report.visible === report.spoken && / to /.test(report.visible),JSON.stringify(report))
      assert.equal(new URL(page.url()).searchParams.get('channel'),routeOwner(1))
      assert.deepEqual(await trace(),['A','B'],phase+' must not open a different station')
      return report
    }
    await consume('Home')
    await waitMinute(0)
    const home=await read('Home')
    await consume('ArrowRight')
    await waitMinute(15)
    const step=await read('ArrowRight')
    await capture('062-full-day-navigator-before-paging')
    if(overviewScope==='red'){
      await consume('PageDown')
      await waitOwner(2)
      await page.waitForFunction(()=>window.guideFixture.admissions.some(entry=>entry.command==='open_stream'&&entry.url==='https://fixture.invalid/rc-2.webm'))
      const admissions=(await receipt(page)).admissions
      assert.deepEqual(admissions.slice(0,2).map(({owner})=>owner),['A','B'])
      const after=admissions.slice(2)
      assert.ok(after.length>0&&after.every(entry=>entry.owner===null&&entry.command==='open_stream'&&
       entry.url==='https://fixture.invalid/rc-2.webm'&&new URLSearchParams(entry.route).get('channel')===routeOwner(2)),
       'Stock actually changes route and admits at least one C request; C deliberately has no authored decoder in this fixture.')
      await capture('062-stock-full-day-slider-retunes')
      return {observedStockIssue:true,home,step,rowOrder,stockUnexpectedTarget:'C',admissions}
    }
    await consume('PageUp')
    await waitMinute(75)
    const plus=await read('PageUp')
    await consume('PageDown')
    await waitMinute(15)
    const minus=await read('PageDown')
    const retained=await page.evaluate(()=>['channelUp','channelDown','recall'].map(action=>{
      const event=new CustomEvent('kinora:input-action',{detail:{action},cancelable:true})
      window.dispatchEvent(event)
      return event.defaultPrevented
    }))
    assert.deepEqual(retained,[true,true,true],'separate canonical action ownership, not evidence for a physical device')
    await consume('End')
    const edge=await metrics()
    await waitMinute(edge.rangeEnd)
    const end=await read('End')
    const during=await decoder(480,start)
    assert.equal(during.src,start.src)
    await capture('062-paging-keeps-real-current-decoder')
    await nowButton.focus()
    await consume('PageUp')
    await waitOwner(0)
    const returned=await decoder(640)
    assert.deepEqual(await trace(),['A','B','A'],'PageUp selects the checked predecessor A exactly once outside the slider')
    return {home,step,plus,minus,end,retained,rowOrder,during,returned,admissions:await trace()}
  }

  if (process.env.KINORA_C14_TOOL_SCOPE === '1') {
    const width=page.viewportSize().width
    const geometry=()=>page.locator('.guide-scroll').evaluate(scroller=>{
      const inner=scroller.querySelector('.guide-inner')
      const starting=new Date(); starting.setHours(0,0,0,0)
      const end=new Date(starting); end.setDate(end.getDate()+1)
      const col=parseFloat(getComputedStyle(scroller).getPropertyValue('--col-w'))
      const full=(end-starting)/60000
      const ppm=(inner.clientWidth-col)/full
      return {left:scroller.scrollLeft, width:scroller.clientWidth,col,ppm,
       center:(scroller.scrollLeft+(scroller.clientWidth-col)/2)/ppm,
       span:(scroller.clientWidth-col)/ppm}
    })
    const time=page.getByRole('button',{name:'Time jump and timeline zoom',exact:true})
    const branches=[
      ['Live TV tools','#guide-tools-menu','[role="menuitem"]:not(:disabled)'],
      ['Time jump and timeline zoom','#guide-time-controls','.live-zoom-seg button'],
      ['Open channel filters','#guide-filter-controls','button:not(:disabled)'],
    ]
    const checks=[]
    for(const [name,id,control] of branches){
      const opener=page.getByRole('button',{name,exact:true})
      const menu=page.locator(id)
      await opener.press('Enter')
      await menu.waitFor()
      const item=menu.locator(control).first()
      await item.focus()
      const inputScope = await item.evaluate(el=>({
        focused:document.activeElement===el,
        owner:el.closest('[data-guide-utility-owner]')?.getAttribute('data-guide-utility-owner'),
        actualMenu:el.closest('.live-popover')?.id,
      }))
      assert.equal(inputScope.focused,true,name+' actual focused control')
      assert.equal(inputScope.actualMenu,id.slice(1),name+' actual DOM owner')
      for(const key of ['PageUp','PageDown','p','Alt+ArrowLeft']){
        await page.keyboard.press(key)
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
        assert.equal(new URL(page.url()).searchParams.get('channel'),routeOwner(1),name+': '+key+' must not tune')
        assert.deepEqual(await trace(),['A','B'])
        assert.equal(await menu.isVisible(),true,name+': '+key+' keeps the utility open')
      }
      const cancelledActions=await page.evaluate(()=>['channelUp','channelDown','recall'].map(action=>{
        const event=new CustomEvent('kinora:input-action',{detail:{action},cancelable:true})
        window.dispatchEvent(event)
        return event.defaultPrevented
      }))
      assert.deepEqual(cancelledActions,[true,true,true],name+' declared canonical action ownership; not a physical input proxy')
      const measure=await menu.evaluate(el=>{
        const b=el.getBoundingClientRect()
        return {x:b.x,right:b.right,bottom:b.bottom,width:innerWidth,height:innerHeight}
      })
      assert.ok(measure.x>=0&&measure.right<=measure.width+1&&measure.bottom<=measure.height+1,JSON.stringify(measure))
      if(id==='#guide-tools-menu'){
        const initial=await item.evaluate(el=>el===document.activeElement)
        await page.keyboard.press('ArrowDown')
        const later=await item.evaluate(el=>el===document.activeElement)
        assert.ok(initial&&!later)
        assert.equal(await menu.evaluate(el=>el.contains(document.activeElement)),true)
      }
      await page.keyboard.press('Escape')
      await menu.waitFor({state:'hidden'})
      assert.equal(await opener.evaluate(el=>el===document.activeElement),true,name+' exact Escape return')
      checks.push({name,measure,inputScope,cancelledActions})
    }
    const during=await decoder(480,start)
    assert.equal(during.src,start.src,'the currently tuned decoder advances throughout utility overlays')
    const leftBeforeZoom=await geometry()
    await time.press('Enter')
    const zoom=page.getByRole('group',{name:'Hours visible',exact:true}).getByRole('button',{name:'2h',exact:true})
    await zoom.press('Enter')
    assert.equal(await zoom.getAttribute('aria-pressed'),'true')
    await page.keyboard.press('Escape')
    const zoomed=await geometry()
    assert.ok(Math.abs(zoomed.span-120)<2 && Math.abs(zoomed.center-leftBeforeZoom.center)<2,JSON.stringify({zoomed,leftBeforeZoom}))
    const height=width<600?720:768
    const resizedWidth=width<600?320:1024
    await page.setViewportSize({width:resizedWidth,height})
    await page.waitForFunction(({prior})=>Math.abs(document.querySelector('.guide-scroll')?.clientWidth-prior)>20,{prior:zoomed.width})
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    const resized=await geometry()
    assert.ok(Math.abs(resized.span-120)<2&&Math.abs(resized.center-zoomed.center)<2,JSON.stringify({resized,zoomed}))
    await capture('C14-time-zoom-and-utility-ownership')
    await page.keyboard.press('PageUp')
    await waitOwner(0)
    const returned=await decoder(640)
    assert.deepEqual(await trace(),['A','B','A'],'outside-scope key remains an actual tune')
    return {width,resizedWidth,leftBeforeZoom,zoomed,resized,checks,during,returned,admissions:await trace()}
  }

  const trigger = page.getByRole('button', { name: 'Open Category Drawer', exact: true })
  await trigger.focus()
  await hit(trigger)
  const dialog = page.getByRole('dialog', { name: 'Channel Categories and Bouquets' })
  const search = dialog.getByRole('textbox', { name: 'Search categories and bouquets' })
  await search.waitFor()
  // Allow initial focus to complete, then tab naturally from search to a button
  // where the text-input guard cannot mask the modal's ownership.
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Search categories and bouquets')
  await page.keyboard.press('Tab')
  await page.waitForFunction(() => document.activeElement?.matches('.category-drawer-panel .category-item-btn'))
  const focus = await page.evaluate(() => document.activeElement?.textContent?.trim())
  for (const key of ['PageUp', 'PageDown', 'p']) {
    await page.keyboard.press(key)
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(new URL(page.url()).searchParams.get('channel'), routeOwner(1), key + ' must not change the Guide channel behind Categories')
    assert.deepEqual(await trace(), ['A', 'B'], key + ' must not open another transport')
    assert.equal(await dialog.isVisible(), true, key + ' must not close the dialog')
    assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), focus)
  }
  const during = await decoder(480, start)
  assert.equal(during.src, start.src, 'retained decoder must still be the same attachment')
  await capture('category-keys-retain-selected-channel-and-decoder')

  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await trigger.evaluate(element => document.activeElement === element), true)
  await page.keyboard.press('PageUp')
  await waitOwner(0)
  const returned = await decoder(640)
  assert.deepEqual(await trace(), ['A', 'B', 'A'], 'PageUp tunes exactly once again after focus restoration')
  await capture('guide-channel-key-released-on-escape')
  return { start, during, returned, focus, admissions: (await receipt(page)).admissions }
}

async function checkGuideCatchupBadges({ page, hit, capture }) {
  const cell = (i) => page.getByRole('gridcell', { name: new RegExp('^Owned listing 2026-12-12 rc-' + i + ' 11,') })
  await cell(0).waitFor()
  await cell(1).waitFor()
  const glyph = (i, state) => cell(i).locator('.prog-catchup-indicator.is-' + state)
  assert.match(await cell(0).getAttribute('aria-label'), /catch-up available/)
  assert.match(await cell(1).getAttribute('aria-label'), /catch-up window not reported by source/)
  assert.equal(await glyph(0, 'available').locator('svg.tabler-icon-history').isVisible(), true)
  assert.equal(await glyph(1, 'unknown').locator('svg.tabler-icon-info-circle').isVisible(), true)
  // The third station deliberately supplies no replay capability.
  assert.equal(await cell(2).locator('.prog-catchup-indicator').count(), 0)
  await capture('different-replay-and-information-glyphs')
  const details = page.locator('dialog[open][data-input-scope="live-guide-programme"]')
  await hit(cell(0))
  await details.getByRole('link', { name: 'Watch on Catch-up', exact: true }).waitFor()
  assert.equal(await details.getByRole('link', { name: 'Try Catch-up', exact: true }).count(), 0)
  await page.keyboard.press('Escape')
  await details.waitFor({ state: 'hidden' })
  await hit(cell(1))
  assert.equal(await details.getByRole('link', { name: 'Try Catch-up', exact: true }).count(),0)
  await hit(details.getByRole('button',{name:'More details',exact:true}))
  await details.getByText('Catch-up window not reported by source', { exact: true }).waitFor()
  await details.getByRole('link', { name: 'Try Catch-up', exact: true }).waitFor()
  assert.equal(await details.getByRole('link', { name: 'Watch on Catch-up', exact: true }).count(), 0)
  assert.deepEqual((await receipt(page)).admissions, [])
  await capture('touch-readable-unknown-archive-detail')
  return { available: await cell(0).getAttribute('aria-label'), unknown: await cell(1).getAttribute('aria-label'), guideBrowseDidNotAdmit: true }
}

async function checkCatchUp({ page, touch, hit, capture }) {
  const tools = page.getByRole('button', { name: 'Live TV tools', exact: true })
  const open = async () => {
    await hit(tools)
    await hit(page.getByRole('menuitem', { name: 'Open Catch-up TV Hub', exact: true }))
    const dialog = page.getByRole('dialog', { name: 'Catch-up TV Hub', exact: true })
    await dialog.waitFor()
    return dialog
  }
  const dialog = await open()
  let materialScrim=null
  if(materialWitness){
    materialScrim=await page.locator('.catchup-modal-backdrop').evaluate(backdrop=>{
      const root=document.documentElement,rootStyle=getComputedStyle(root),style=getComputedStyle(backdrop)
      return {tier:root.dataset.materialTier,capability:root.dataset.materialCapability,accessibility:root.dataset.materialAccessibilityFallback,transparency:root.dataset.transparency,
        requestedTier:rootStyle.getPropertyValue('--material-tier').trim(),scrimToken:rootStyle.getPropertyValue('--glass-blur-scrim').trim(),filter:style.backdropFilter||style.webkitBackdropFilter}
    })
    const expectedTier=['full','lightweight','solid'].includes(materialWitness)?materialWitness:'solid'
    assert.equal(materialScrim.tier,expectedTier,JSON.stringify(materialScrim))
    if(expectedTier==='full')assert.equal(materialScrim.capability,'backdrop',JSON.stringify(materialScrim))
    if(expectedTier==='full')assert.match(materialScrim.filter,/blur\(8px\)/,JSON.stringify(materialScrim))
    else {
      assert.equal(materialScrim.scrimToken,'0px',JSON.stringify(materialScrim))
      assert.ok(materialScrim.filter==='none'||/blur\(0(?:\.0+)?px\)/.test(materialScrim.filter),JSON.stringify(materialScrim))
    }
    if(materialWitness==='reduced-transparency')assert.deepEqual([materialScrim.accessibility,materialScrim.transparency],['active','reduced'])
    if(materialWitness==='forced-colors')assert.equal(materialScrim.accessibility,'active')
  }
  const today = dialog.getByRole('tab', { name: /^Today\b/ })
  const yesterday = dialog.getByRole('tab', { name: /^Yesterday\b/ })
  await today.focus()
  await page.keyboard.press('PageDown')
  await page.keyboard.press('PageUp')
  // Give the real browser a frame and then require zero admissions for the whole browsing path below.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.deepEqual((await receipt(page)).admissions, [], 'mapped channel inputs must not leak through the dialog')
  if (touch) await hit(yesterday)
  else await page.keyboard.press('ArrowRight')
  assert.equal(await yesterday.getAttribute('aria-selected'), 'true')
  await waitPastReceipt(page, 'pending', ['rc-5'])
  await dialog.getByText('Checking replay listings', { exact: true }).waitFor()
  assert.equal(await dialog.getByText('No broadcasts to replay', { exact: true }).count(), 0)
  assert.doesNotMatch(await dialog.getByRole('combobox').innerText(), /Fixture Replay Station 003/)
  await capture('held')

  await release(page, 'omit')
  const card = (id) => dialog.locator('.catchup-programme-card').filter({ hasText: 'Authored Archive ' + id })
  const watch = card('000').getByRole('button', { name: 'Watch Replay', exact: true })
  const unknown = card('001')
  await watch.waitFor()
  await unknown.getByRole('button', { name: 'Try Replay', exact: true }).waitFor()
  assert.match(await unknown.innerText(), /Catch-up window not reported by source/)
  assert.equal(await card('002').count(), 0, 'expired archive must not appear')
  assert.equal(await card('003').count(), 0, 'profile-hidden archive must not appear')

  const retry = dialog.getByRole('button', { name: 'Retry guide', exact: true })
  await retry.waitFor()
  await release(page, 'hold')
  await hit(retry)
  await waitPastReceipt(page, 'pending', ['rc-5'])
  assert.equal(await retry.isDisabled(), true)
  await release(page, 'reject')
  await waitPastReceipt(page, 'reject', ['rc-5'])
  await retry.and(dialog.locator('button:not(:disabled)')).waitFor()
  assert.equal(await yesterday.evaluate((element) => document.activeElement === element), true)
  await release(page, 'titles')
  await hit(retry)
  await card('005').getByRole('button', { name: 'Watch Replay', exact: true }).waitFor()
  await retry.waitFor({ state: 'hidden' })

  const next = dialog.getByRole('button', { name: 'Next channels', exact: true })
  const previous = dialog.getByRole('button', { name: 'Previous channels', exact: true })
  const search = dialog.getByRole('searchbox', { name: 'Search catch-up programmes' })
  assert.equal(await search.getAttribute('placeholder'), 'Search this channel page')
  const measures = {}
  for (const [name, control] of [['date', yesterday], ['next', next], ['replay', watch]]) {
    await control.scrollIntoViewIfNeeded()
    const rect = await control.evaluate((element) => {
      const box = element.getBoundingClientRect()
      const target = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
      return { width: box.width, height: box.height, hit: Boolean(target && element.contains(target)) }
    })
    if (touch) assert.ok(rect.width >= 44 && rect.height >= 44, name + ' must remain touch-reachable')
    assert.ok(rect.hit, name + ' is covered by another surface')
    measures[name] = rect
  }
  const overflow = await dialog.locator('.catchup-modal-content').evaluate((element) => element.scrollWidth - element.clientWidth)
  assert.ok(overflow <= 1, 'catch-up content must not scroll horizontally')
  await capture('available-unknown-expired')
  await hit(next)
  await dialog.getByText('Channels 37–72 of 121', { exact: true }).waitFor()
  await card('042').waitFor()
  assert.equal(await card('000').count(), 0)
  await hit(previous)
  await watch.waitFor()
  await search.fill('000')
  await watch.waitFor()
  assert.equal(await unknown.count(), 0)
  await search.fill('')
  await hit(dialog.getByRole('tab', { name: /^6 days ago\b/ }))
  await dialog.getByText('No broadcasts to replay', { exact: true }).waitFor()
  await capture('checked-empty')

  const browse = await receipt(page)
  assert.ok(browse.requests.every((entry) => entry.ids.length <= 100), 'bound each native guide request')
  assert.ok(browse.requests.filter((entry) => entry.from === browse.target).every((entry) => !entry.ids.includes('rc-3')))
  assert.ok(exactPast(browse, 'reject', 'rc-5') && exactPast(browse, 'titles', 'rc-5'), 'only the incomplete channel may be retried')
  assert.deepEqual(browse.admissions, [])
  await hit(yesterday)
  await watch.waitFor()
  if (touch) await hit(dialog.getByRole('button', { name: 'Close Catch-up TV browser', exact: true }))
  else await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await tools.evaluate((element) => document.activeElement === element), true)
  await open()
  if ((await yesterday.getAttribute('aria-selected')) !== 'true') await hit(yesterday)
  const requestCount = mediaRequests.length
  await hit(watch)
  await page.locator('.player').waitFor()
  const viewport = page.viewportSize()
  await page.mouse.move(viewport.width * 0.45, viewport.height * 0.65)
  const play = page.getByRole('button', { name: 'Play', exact: true })
  if (await play.count() === 1 && await play.isVisible() && await play.isEnabled()) await hit(play)

  const readVideo = () => {
    const video = [...document.querySelectorAll('video')].find((element) => element.videoWidth === 640 && element.readyState >= 2)
    if(!video)return null
    const canvas=document.createElement('canvas');canvas.width=32;canvas.height=18
    const context=canvas.getContext('2d');context.drawImage(video,0,0,32,18)
    return { time: video.currentTime, frames: video.getVideoPlaybackQuality().totalVideoFrames,pixels:[...context.getImageData(0,0,32,18).data] }
  }
  await page.waitForFunction(() => [...document.querySelectorAll('video')].some((video) =>
    video.currentTime > 0.45 && video.videoWidth === 640 && video.videoHeight === 360 && !video.paused))
  const first = await page.evaluate(readVideo)
  assert.ok(first?.frames > 0)
  let videoDockMaterial=null,movingBackdropClip=null,movingBackdropRasterA=null
  const videoDock=materialWitness?page.locator('.player-dock.material-surface[data-material-surface="videoDock"]'):null
  const revealMaterialDock=async()=>{
    const stage=page.locator('.player')
    if(touch){
      if(await stage.evaluate(el=>el.classList.contains('controls-hidden')))
        await stage.tap({position:{x:Math.floor(viewport.width/2),y:Math.floor(viewport.height*.65)}})
    }else await page.mouse.move(viewport.width*.45,viewport.height*.65)
    await page.waitForFunction(()=>!document.querySelector('.player')?.classList.contains('controls-hidden'))
  }
  if(videoDock){
    await videoDock.waitFor()
    await revealMaterialDock()
    movingBackdropClip=await videoDock.evaluate(panel=>{
      const r=panel.getBoundingClientRect(),video=[...document.querySelectorAll('video')].find(e=>e.videoWidth===640&&e.readyState>=2)
      if(!video)return null
      const b=video.getBoundingClientRect(),fit=getComputedStyle(video).objectFit
      let content={left:b.left,top:b.top,right:b.right,bottom:b.bottom}
      if(fit==='contain'||fit==='cover'){
        const scale=fit==='contain'?Math.min(b.width/video.videoWidth,b.height/video.videoHeight):Math.max(b.width/video.videoWidth,b.height/video.videoHeight)
        const contentWidth=video.videoWidth*scale,contentHeight=video.videoHeight*scale
        content={left:b.left+(b.width-contentWidth)/2,top:b.top+(b.height-contentHeight)/2,right:b.left+(b.width+contentWidth)/2,bottom:b.top+(b.height+contentHeight)/2}
      }
      // Sample the dock's own top padding, away from labels and controls, over
      // the decoded picture. The ROI lies on the actual production material.
      const x=Math.ceil(Math.max(r.left+24,content.left,0)),y=Math.ceil(Math.max(r.top+3,content.top,0))
      const right=Math.min(r.right-8,content.right,innerWidth),bottom=Math.min(r.top+9,content.bottom,innerHeight)
      return {x,y,width:Math.max(0,Math.floor(Math.min(64,right-x))),height:Math.max(0,Math.floor(bottom-y)),content,fit}
    })
    if(viewport.width>=1000){
      assert.ok(movingBackdropClip&&movingBackdropClip.width>=32&&movingBackdropClip.height>=3,JSON.stringify(movingBackdropClip))
      if(materialWitness==='full')movingBackdropRasterA=sha(await page.screenshot({clip:movingBackdropClip,animations:'disabled'}))
    }
  }
  await page.waitForFunction((before) => [...document.querySelectorAll('video')].some((video) =>
    !video.paused && video.videoWidth === 640 && video.currentTime > before.time + 0.35 &&
    video.getVideoPlaybackQuality().totalVideoFrames > before.frames), first)
  const after = await page.evaluate(readVideo)
  assert.ok(after.time > first.time && after.frames > first.frames)
  assert.notDeepEqual(after.pixels,first.pixels,'the actual local decoder must render moving picture frames')
  if(materialWitness){
    const overlap=await videoDock.evaluate((panel)=>{
      const video=[...document.querySelectorAll('video')].find(e=>e.videoWidth===640&&e.readyState>=2)
      const a=panel.getBoundingClientRect(),b=video?.getBoundingClientRect(),s=getComputedStyle(panel)
      if(!video||!b)return null
      return {filter:s.backdropFilter||s.webkitBackdropFilter,role:panel.dataset.materialSurface,
        fill:s.backgroundColor,border:{top:s.borderTopWidth,right:s.borderRightWidth,bottom:s.borderBottomWidth,left:s.borderLeftWidth,color:s.borderTopColor},
        radius:s.borderRadius,shadow:s.boxShadow,blurToken:s.getPropertyValue('--material-blur-effective').trim(),
        depthToken:s.getPropertyValue('--material-depth-effective').trim(),elevationToken:s.getPropertyValue('--material-elevation-effective').trim(),
        panel:{left:a.left,top:a.top,right:a.right,bottom:a.bottom,width:a.width,height:a.height},
        video:{left:b.left,top:b.top,right:b.right,bottom:b.bottom,width:b.width,height:b.height},
        intersection:{width:Math.max(0,Math.min(a.right,b.right)-Math.max(a.left,b.left)),height:Math.max(0,Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top))}}
    })
    assert.ok(overlap&&overlap.intersection.width>0&&overlap.intersection.height>0,JSON.stringify(overlap))
    assert.equal(overlap.role,'videoDock')
    assert.ok(overlap.panel.width>0&&overlap.panel.height>0&&parseFloat(overlap.border.top)>=1&&parseFloat(overlap.radius)>0&&overlap.shadow!=='none',JSON.stringify(overlap))
    if(materialWitness==='full')assert.match(overlap.filter,/blur\([1-9]/,JSON.stringify(overlap))
    else assert.equal(overlap.filter,'none',JSON.stringify(overlap))
    await revealMaterialDock()
    let movingBackdropRasterB=null
    if(materialWitness==='full'&&viewport.width>=1000){
      movingBackdropRasterB=sha(await page.screenshot({clip:movingBackdropClip,animations:'disabled'}))
      assert.notEqual(movingBackdropRasterA,movingBackdropRasterB,'the real optical videoDock raster over displayed video content must respond while decoded frames change')
    }
    videoDockMaterial={...overlap,decodedFrames:[first.frames,after.frames],decodedTimes:[first.time,after.time],changedVideoPixels:true,
      frameSha256:[sha(Buffer.from(first.pixels)),sha(Buffer.from(after.pixels))],movingBackdropClip,
      movingBackdropRasterSha256:[movingBackdropRasterA,movingBackdropRasterB]}
  }
  assert.ok(mediaRequests.slice(requestCount).includes('GET'), 'owned clip must really be served')
  assert.ok(new URL(page.url()).pathname.startsWith('/watch/'))
  const played = await receipt(page)
  assert.equal(played.admissions.length, 1)
  const [admission] = played.admissions
  assert.equal(admission.command, 'open_m3u_catchup')
  assert.equal(admission.durationMins, 20)
  assert.equal(admission.startTimestamp, (played.target + 4 * 60 * 60 * 1000) / 1000)
  assert.equal(admission.stopTimestamp, admission.startTimestamp + 1200)
  await capture('decoded-owned-replay')
  return { trace: played, measures, overflow, materialScrim, videoDockMaterial, decoder: { first, after } }
}

async function checkTourTarget({ page, touch, hit, capture }) {
  const filter = page.getByRole('searchbox', { name: 'Filter channels or programmes', exact: true })
  const callout = page.locator('[data-material-surface="tourGuidance"]')
  const marker = page.locator('.guide-channel-tune[data-tour="live-channel"]')
  const spotlight = page.locator('[data-tour-spotlight]')
  const progress = page.getByRole('progressbar', { name: 'Tour progress', exact: true })
  const progressKey = 'kinora.guided_tour.v2.default.live-tv'
  const outsideProgressBefore = await page.evaluate((key) => Object.entries(localStorage)
    .filter(([name]) => name.startsWith('kinora.guided_tour.v2.') && name !== key).sort(), progressKey)
  const readProgress = () => page.evaluate((key) => localStorage.getItem(key), progressKey)
  const missed = 'zz-authorized-test-no-match'
  const mediaRequestStart = mediaRequests.length
  const title = (name) => callout.getByRole('heading', { name, exact: true })
  const step = async (number, name) => {
    await title(name).waitFor()
    assert.equal(await progress.getAttribute('aria-valuenow'), String(number))
  }
  const parked = async () => {
    const trace = await receipt(page)
    assert.deepEqual(trace.admissions, [], 'finding and restoring the tour target must not tune or schedule media')
    assert.equal(mediaRequests.length, mediaRequestStart, 'the owned clip must not be fetched without activation')
    assert.equal(new URL(page.url()).searchParams.has('channel'), false, 'tour targeting must not add a tune route')
  }

  // Start through the product, then temporarily make the expected action genuinely unavailable.
  await hit(page.getByRole('button', { name: 'Guided tour: Live TV', exact: true }))
  await page.waitForURL((url) => url.pathname === '/live')
  await step(1, 'Find a channel')
  await page.waitForFunction(() => document.activeElement?.matches('[data-tour="live-filter"]'))
  await marker.filter({ hasText: 'Fixture Replay Station 000' }).waitFor()
  if (touch) await hit(filter)
  await filter.pressSequentially(missed)
  await page.getByText('No matching channels', { exact: true }).waitFor()
  await page.waitForURL((url) => url.searchParams.get('q') === missed)
  await hit(callout.getByRole('button', { name: 'Next', exact: true }))
  await step(2, 'Try a channel')
  const hint = process.env.KINORA_086_OBSERVE_UNCORRECTED_HINT === '1'
    ? 'There is no visible channel to highlight. Add a source from Sources, then return to Live TV.'
    : 'No channels are visible. Clear the search or try another category. If the list is still empty, check your sources.'
  await callout.getByText(hint, { exact: true }).waitFor()
  assert.equal(await callout.getAttribute('data-target-missing'), 'true')
  assert.equal(await marker.count(), 0)
  assert.equal(await spotlight.count(), 0)
  await parked()
  const savedMissing = await readProgress()
  assert.deepEqual(JSON.parse(savedMissing), { step: 1, stepId: 'try-channel', status: 'in_progress' })
  await capture('tour-target-missing')

  // Use the actual Guide's clear-filter action; it reveals the normal channel button again.
  // On the narrow view the header icon can sit underneath the centered callout.
  // The Guide's real empty-results Clear search button remains outside it.
  const clearControl = (page.viewportSize()?.width ?? 0) <= 320 ? 'Clear search' : 'Clear filter'
  await hit(page.getByRole('button', { name: clearControl, exact: true }))
  await page.waitForURL((url) => !url.searchParams.has('q'))
  const restored = marker.filter({ hasText: 'Fixture Replay Station 000' })
  await restored.waitFor()
  await spotlight.waitFor()
  await page.waitForFunction(() => document.activeElement?.matches('.guide-channel-tune[data-tour="live-channel"]'))
  await step(2, 'Try a channel')
  assert.equal(await callout.getAttribute('data-target-missing'), null)
  assert.equal(await readProgress(), savedMissing, 'recovery must keep the same owner, exact tour step and state')
  const reachable = await restored.evaluate((element) => {
    const { x, y, width, height } = element.getBoundingClientRect()
    const top = document.elementFromPoint(x + width / 2, y + height / 2)
    return { focused: element === document.activeElement, hit: !!top && element.contains(top), width, height }
  })
  assert.ok(reachable.focused && reachable.hit, 'the real channel must take focus and not be covered by tour guidance')
  if (touch) assert.ok(reachable.width >= 44 && reachable.height >= 44, 'restored target must be large enough for the touch journey')
  await parked()
  await capture('tour-target-restored')

  const guideScroll = page.locator('.guide-scroll')
  const guideOverscan = await guideScroll.evaluate(el => {
    const row = el.querySelector('.guide-row')
    const rowSize = Number.parseInt(getComputedStyle(el).getPropertyValue('--row-h'), 10)
    if (!row || !Number.isFinite(rowSize)) throw new Error('No measurable Guide window')
    // Leave one pixel of the previous row clipped so it is not the target.
    const scrollTop = rowSize * 36 + 1
    el.scrollTop = scrollTop
    return { scrollTop, rowIndex: 39 }
  })
  await marker.locator('xpath=ancestor::*[@role="row"]').and(page.locator('[aria-rowindex="39"]')).waitFor()
  await page.waitForFunction(() => document.activeElement?.closest('[role="row"]')?.getAttribute('aria-rowindex') === '39')
  const visible = await marker.evaluate(el => {
    const rect = el.getBoundingClientRect()
    const scroll = el.closest('.guide-scroll')
    const viewport = scroll.getBoundingClientRect()
    const highest = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    return { index: Number(el.closest('[role="row"]').getAttribute('aria-rowindex')), scrollTop: scroll.scrollTop,
      inView: rect.top >= viewport.top && rect.bottom <= viewport.bottom,
      hit: Boolean(highest && el.contains(highest)), focused: el === document.activeElement }
  })
  assert.equal(await marker.count(), 1)
  assert.deepEqual(visible, { index: guideOverscan.rowIndex, scrollTop: guideOverscan.scrollTop, inView: true, hit: true, focused: true })
  assert.equal(await readProgress(), savedMissing)
  await parked()
  await capture('tour-target-virtual-window')
  await guideScroll.evaluate(el => { el.scrollTop = 0 })
  await restored.waitFor()
  await page.waitForFunction(() => document.activeElement?.matches('.guide-channel-tune[data-tour="live-channel"]') && document.activeElement?.textContent?.includes('Fixture Replay Station 000'))

  if (touch) await hit(restored)
  else await page.keyboard.press('Enter')
  await callout.waitFor({ state: 'detached' })
  await page.waitForFunction((key) => JSON.parse(localStorage.getItem(key) ?? 'null')?.status === 'completed', progressKey)
  const video = page.locator('video.pip-video-element')
  await video.waitFor()
  // Do not mistake a transport acknowledgement for watched media.
  const first = await page.waitForFunction(() => {
    const wish = document.querySelector('video.pip-video-element')
    if (!wish || wish.paused || wish.videoWidth !== 640 || wish.videoHeight !== 360 || wish.currentTime < 0.4) return
    return { time: wish.currentTime, frames: wish.getVideoPlaybackQuality().totalVideoFrames }
  }).then((handle) => handle.jsonValue())
  const decoded = await page.waitForFunction((before) => {
    const wish = document.querySelector('video.pip-video-element')
    if (!wish || wish.paused || wish.videoWidth !== 640 || wish.currentTime <= before.time + 0.36 ||
        wish.getVideoPlaybackQuality().totalVideoFrames <= before.frames) return
    return { time: wish.currentTime, frames: wish.getVideoPlaybackQuality().totalVideoFrames }
  }, first).then((handle) => handle.jsonValue())
  const { admissions } = await receipt(page)
  assert.deepEqual(admissions, [{ command: 'open_stream', url: 'https://fixture.invalid/rc-0.webm' }])
  assert.ok(mediaRequests.slice(mediaRequestStart).includes('GET'))
  const finished = JSON.parse(await readProgress())
  assert.deepEqual(finished, { step: 1, stepId: 'try-channel', status: 'completed' })
  const outsideProgressAfter = await page.evaluate((key) => Object.entries(localStorage)
    .filter(([name]) => name.startsWith('kinora.guided_tour.v2.') && name !== key).sort(), progressKey)
  assert.deepEqual(outsideProgressAfter, outsideProgressBefore, 'the journey cannot rewrite sibling-tour or profile checkpoints')
  await capture('tour-playback')
  return { missing: JSON.parse(savedMissing), missingHint: hint, recoveredSameStep: true, reachable, visible, finished, admissions, decoder: { first, after: decoded } }
}

async function checkGuideNoOwnerDates({ page, hit, capture }) {
  const expected = process.env.KINORA_GUIDE_NON_OWNER_EXPECT ?? 'candidate'
  assert.ok(['baseline','candidate'].includes(expected))
  const station = index => page.locator('.guide-channel-tune')
    .filter({ hasText: 'Fixture Replay Station ' + String(index).padStart(3, '0') })
  const warm = page.getByRole('gridcell', { name: /^Owned warm guide 2026-12-11 rc-0,/ })
  const noData = page.getByRole('row').filter({ has: station(2) }).getByText('No guide id; match it in Sources', { exact: true })
  const noDataReady=async()=>{
    if(page.viewportSize().width>640){await noData.waitFor();return}
    const row=page.getByRole('row').filter({has:station(2)})
    const match=row.getByRole('button',{name:'Match Fixture Replay Station 002 to an XMLTV guide',exact:true})
    await noData.waitFor({state:'attached'})
    if(!(await match.count())){await noData.waitFor();return}
    assert.equal(await match.count(),1)
    // Compact matching intentionally replaces visible long copy with a
    // short label; keep exact original accessible text and prove that the
    // corresponding actual visual status remains rendered, not just attached.
    assert.equal(await noData.count(),1)
    assert.ok(await noData.evaluate(e=>e.classList.contains('sr-only')&&!e.closest('[aria-hidden="true"]')&&!e.hidden&&getComputedStyle(e).visibility==='visible'))
    const compact=row.locator('.guide-noinfo-label')
    await compact.waitFor()
    assert.equal(await compact.count(),1)
    assert.equal(await compact.textContent(),'No guide ID')
    assert.equal(await compact.getAttribute('aria-hidden'),'true')
  }
  let mobileMatch=null
  const afterRender = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const day = async (name, offset) => {
    await hit(page.getByRole('button', { name, exact: true }))
    await page.waitForURL(address => Number(address.searchParams.get('guideDay') ?? 0) === offset)
    await afterRender()
  }
  const category = async name => {
    await hit(page.getByRole('button', { name:'Open Category Drawer', exact:true }))
    const drawer = page.getByRole('dialog',{ name:'Channel Categories and Bouquets', exact:true })
    await hit(drawer.getByRole('button',{ name:new RegExp('^'+name+'(?: |$)') }))
    await drawer.waitFor({state:'hidden'})
    await afterRender()
  }
  const numWarmReads = state => state.requests.filter(r => r.from === state.target && r.ids.includes('rc-0')).length
  await day('Previous day', -1)
  await warm.waitFor()
  const initial = await receipt(page)
  assert.equal(numWarmReads(initial), 1)
  assert.doesNotMatch(await warm.getAttribute('aria-label'), /last available listing/)
  await capture('original-warm-owned-programme')
  await category('No XMLTV Owner')
  await station(2).waitFor()
  await noDataReady()
  assert.equal(await station(0).count(), 0)
  for (let offset=-2;offset>=-6;offset--) {
    await day('Previous day', offset)
    await noDataReady()
  }
  if(mobileStatus&&page.viewportSize().width<=640){
    const match=page.getByRole('button',{name:'Match Fixture Replay Station 002 to an XMLTV guide',exact:true})
    mobileMatch=await assertMobileStatusReachable(page,match,'No guide id; match it in Sources')
    await capture('062-mobile-match-reachable-before-click')
    const before=await receipt(page),route=page.url()
    await hit(match)
    const dialog=page.locator('.epg-mapping-modal[role=dialog]')
    await dialog.waitFor()
    assert.ok((await dialog.textContent()).includes('Fixture Replay Station 002'))
    await capture('062-mobile-match-exact-channel-dialog')
    await hit(dialog.getByRole('button',{name:'Cancel',exact:true}))
    await dialog.waitFor({state:'hidden'})
    assert.equal(page.url(),route)
    assert.deepEqual((await receipt(page)).admissions,before.admissions)
  }
  await capture('unbound-dates-no-guide-read')
  for (let offset=-5;offset<=-1;offset++) await day('Next day', offset)
  const swept = await receipt(page)
  assert.deepEqual(swept.requests, initial.requests, 'unbound dates must not dispatch XMLTV reads')
  await category('Replay QA')
  await warm.waitFor()
  await afterRender()
  assert.doesNotMatch(await warm.getAttribute('aria-label'), /last available listing/)
  const final = await receipt(page)
  assert.equal(numWarmReads(final), expected==='baseline' ? 2 : 1,
    'the same checked member/date should remain warm after browsing dates with no readable owner')
  assert.deepEqual(final.admissions, [], 'category and date browsing must not open playback or mutate DVR')
  await capture(expected==='baseline'?'redundant-owner-read':'retained-owner-window')
  return { mobileMatch,expected, reads:[numWarmReads(initial),numWarmReads(swept),numWarmReads(final)], initial, swept, final }
}

async function checkGuideResidency({ page, hit, capture, scene }) {
  const mixed = scene === 'guide-mixed-080'
  const older = process.env.KINORA_GUIDE_RESIDENCY_RED === '1'
  const coordinator = process.env.KINORA_GUIDE_RESIDENCY_COORDINATOR === '1'
  const trace = () => page.evaluate(() => ({
    starts: window.guideFixture.requests.map((entry) => ({ ...entry })),
    peak: window.guideFixture.residencyPeak, target: window.guideFixture.target,
    core: window.guideFixture.residencyCore,
  }))
  const row = page.getByRole('row').filter({ has: page.locator('.guide-channel-tune')
    .filter({ hasText: 'Fixture Replay Station 000' }) })
  const cell = (label) => row.getByRole('gridcell', { name: new RegExp('^' + label + ',') })
  const runCount = (value, at, id = 'rc-0') =>
    value.starts.filter((entry) => entry.from === at && entry.ids.includes(id)).length
  const pressDay = async (button, offset) => {
    await hit(page.getByRole('button', { name: button, exact: true }))
    await page.waitForURL((address) => Number(address.searchParams.get('guideDay') ?? 0) === offset)
  }
  const releaseTicket = async (index) => page.evaluate((ticket) => window.guideFixture.releaseResident(ticket), index)
  const targetPhase = (number, phase) => page.waitForFunction(({ n, phase }) => window.guideFixture.requests
    .some((entry) => entry.slot === n && entry.phase === phase), { n: number, phase })
  const dateLabel = 'Owned calendar window 2026-12-'
  const checkCalendar = (date) => cell(dateLabel + String(date).padStart(2, '0')).waitFor()

  await checkCalendar(12)
  const initial = await trace()
  await pressDay('Previous day', -1)
  await targetPhase(1, 'held')
  await capture('old-day-request-held')

  for (let day = -2; day >= -6; day--) {
    await pressDay('Previous day', day)
    await checkCalendar(12 + day)
  }
  await capture('six-days-back-still-operable')
  for (let day = -5; day <= -1; day++) {
    await pressDay('Next day', day)
    if (day < -1) await checkCalendar(12 + day)
  }
  if (older) {
    const receiptBeforeRelease = await trace()
    assert.equal(runCount(receiptBeforeRelease, receiptBeforeRelease.target), 1,
      'baseline unexpectedly discarded the old date ticket; inspect exact product before claiming RED')
    await releaseTicket(1)
    await targetPhase(1, 'late')
    await cell('Evicted old window').waitFor()
    await capture('baseline-stale-date-adopted')
    assert.deepEqual((await receipt(page)).admissions, [], 'date navigation must not trigger playback or DVR')
    return { red: true, initial, final: await trace() }
  }

  await targetPhase(2, 'held')
  assert.equal(await cell('Evicted old window').count(), 0)
  await releaseTicket(2)
  if (mixed) {
    await targetPhase(2, 'partial')
    const provisional = cell('Provisional same member')
    await provisional.waitFor()
    assert.match(await provisional.getAttribute('aria-label'), /last available listing, read-only details/)
    const sibling = page.getByRole('row').filter({ has: page.locator('.guide-channel-tune')
      .filter({ hasText: 'Fixture Replay Station 001' }) }).getByRole('gridcell', { name: /^Other owned station rc-1,/ })
    await sibling.waitFor()
    assert.doesNotMatch(await sibling.getAttribute('aria-label'), /last available listing/)
    await hit(provisional)
    const details = page.locator('dialog[open][data-input-scope="live-guide-programme"]')
    await details.getByText('Last available listing', { exact: true }).waitFor()
    assert.equal(await details.evaluate(el=>el.classList.contains('guide-programme-preview')),true)
    assert.equal(await details.getByRole('button', { name: /watch|record|set reminder/i }).count(), 0)
    assert.equal(await details.getByRole('link',{name:/watch|record/i}).count(),0)
    const sameDialog=await details.elementHandle()
    await hit(details.getByRole('button',{name:'More details',exact:true}))
    assert.equal(await details.evaluate((el,original)=>el===original&&el.classList.contains('sheet'),sameDialog),true)
    assert.equal(await details.getByRole('button',{name:/watch|record|set reminder/i}).count(),0)
    await capture('mixed-receipt-read-only')
    await hit(details.getByRole('button', { name: 'Retry listings', exact: true }))
    await targetPhase(3, 'held')
    await releaseTicket(3)
    await targetPhase(3, 'empty')
    await details.getByText('This programme is no longer in the checked schedule.', { exact: true }).waitFor()
    await row.getByText('No listings in this period', { exact: true }).waitFor()
    assert.equal(await provisional.count(), 0, 'authoritative empty must retire the old programme')
    await releaseTicket(1)
    await targetPhase(1, 'late')
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await cell('Evicted old window').count(), 0)
    assert.equal(await provisional.count(), 0)
    await sibling.waitFor()
    const final = await trace()
    const retry = final.starts.find(({ slot }) => slot === 3)
    assert.deepEqual(retry?.owners.map(({ guide, ids }) => ({ guide, ids: [...ids].sort() })).sort((a, b) => a.guide.localeCompare(b.guide)), [
      { guide: 'gd-replay-owned', ids: ['rc-0'] },
      { guide: 'gd-replay-secondary', ids: ['rc-0'] },
    ], 'retry must ask both owners for the same member, not promote the sibling result or reread its member')
    assert.deepEqual((await receipt(page)).admissions, [])
    await capture('explicit-empty-after-late-receipt')
    return { red: false, mixed: true, initial, final }
  }
  await targetPhase(2, 'current')
  await cell('Rechecked current window').waitFor()
  await releaseTicket(1)
  await targetPhase(1, 'late')
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await cell('Evicted old window').count(), 0, 'evicted completion cannot replace or append to its re-admitted day')
  await cell('Rechecked current window').waitFor()
  await hit(cell('Rechecked current window'))
  const details = page.locator('dialog[open][data-input-scope="live-guide-programme"]')
  await details.getByRole('heading', { name: 'Rechecked current window', exact: true }).waitFor()
  await capture('replacement-remains-authoritative-in-details')
  await page.keyboard.press('Escape')
  await details.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label')?.startsWith('Rechecked current window,'))
  await pressDay('Next day', 0)
  await checkCalendar(12)
  await pressDay('Next day', 1)
  await checkCalendar(13)
  const final = await trace()
  assert.equal(runCount(final, final.target), 2)
  for (const day of final.core) assert.equal(runCount(final, day), 1, 'calendar pin must avoid a second read of its known channel')
  if (coordinator) assert.ok(final.peak <= 2, 'native-shaped local Guide read concurrency must be bounded')
  assert.deepEqual((await receipt(page)).admissions, [], 'date navigation must not trigger playback or DVR')
  return { red: false, initial, final }
}

async function checkNonseekLive({ page, touch, hit, capture, assetAttempts }) {
  const ch = page.locator('.guide-channel-tune').filter({hasText:'Fixture Replay Station 000'})
  const row = page.getByRole('row').filter({has:ch})
  const scheduled = row.getByRole('gridcell',{name:/^Owned no-range current listing,/})
  await scheduled.waitFor()
  assert.match(await scheduled.getAttribute('aria-label'),/scheduled now/)
  await hit(ch)
  const video = await page.waitForFunction(url => {
    const v = document.querySelector('.pip-dock-container video')
    return v && v.currentSrc === url && v.videoWidth === 640 && v.videoHeight === 360 &&
      Number.isFinite(v.duration) && v.duration >= 15 && v.currentTime > 1.0 &&
      v.readyState >= 2 && !v.paused && !v.ended && v.buffered.length > 0 &&
      v.getVideoPlaybackQuality().totalVideoFrames >= 12 ? v : null
  }, nonseekHandle).then(h=>h.asElement())
  const measure = () => video.evaluate(v=>({
    current:v.currentTime, duration:v.duration, frames:v.getVideoPlaybackQuality().totalVideoFrames,
    src:v.currentSrc, paused:v.paused, ended:v.ended,
    seek:Array.from({length:v.seekable.length},(_,i)=>[v.seekable.start(i),v.seekable.end(i)]),
    buffer:Array.from({length:v.buffered.length},(_,i)=>[v.buffered.start(i),v.buffered.end(i)]),
    owner:v === document.querySelector('.pip-dock-container video'),
  }))
  const assertNoWindow = (sample) => {
    assert.equal(sample.src,nonseekHandle,'Blob/open demo is not the non-range direct decoder')
    assert.ok(sample.owner && !sample.paused && !sample.ended)
    assert.ok(sample.seek.every(([start,end])=>Number.isFinite(start)&&Number.isFinite(end)&&end-start<.04),
      'Fixture rejected: this browser exposes a usable Seekable window: ' + JSON.stringify(sample))
    assert.ok(sample.buffer.some(([start,end])=>end>start && end>sample.current),
      'Fixture rejected: no positive real forward buffer distinct from Seekable: ' + JSON.stringify(sample))
  }
  const first = await measure()
  assertNoWindow(first)
  await page.waitForFunction(({v,first})=>v.currentSrc===first.src&&!v.paused&&!v.ended&&v.currentTime>first.current+.45&&
    v.getVideoPlaybackQuality().totalVideoFrames>first.frames,{v:video,first})
  const guideSample = await measure()
  assertNoWindow(guideSample)
  const guide = { programme:await scheduled.getAttribute('aria-label'), station:await ch.getAttribute('aria-label') }
  assert.match(guide.programme,/scheduled now/)
  assert.match(guide.station,/now watching|watching delayed playback/)
  await capture('nonseekable-guide-decoder-and-schedule')

  const dock = page.getByRole('complementary',{name:'Picture-in-picture player',exact:true})
  if(touch) await dock.tap({position:{x:10,y:10}})
  else await dock.hover()
  await page.waitForFunction(()=>{
    const e=document.querySelector('.pip-dock-container.is-docked .pip-dock-overlay')
    return e&&getComputedStyle(e).pointerEvents==='auto'&&Number(getComputedStyle(e).opacity)>.95
  })
  await hit(dock.getByRole('button',{name:'Expand to full player',exact:true}))
  await page.waitForURL(url=>decodeURIComponent(url.pathname)==='/watch/channel:pl-replay-owned~replay-0')
  await page.getByTestId('player-control-hub-btn').waitFor()
  const player = {
    badge:await page.getByTestId('live-edge-badge').count(),
    retained:await page.locator('#live-retained-position').count(),
    rewind:await page.getByRole('button',{name:'Rewind live TV 15 seconds',exact:true}).count(),
    jump:await page.getByTestId('jump-to-live-btn').count(),
  }
  assert.equal(player.retained+player.rewind+player.jump,0,'no interactive seek surfaced to a nonseekable stream')
  await capture('nonseekable-full-live-player')
  const opener = page.getByTestId('player-control-hub-btn')
  await hit(opener)
  const control=page.getByTestId('player-control-hub')
  await hit(control.getByTestId('pch-cat-livetv'))
  const liveHub=control.getByTestId('pch-sub-livetv')
  await liveHub.getByText('Playing channel',{exact:true}).waitFor()
  const jump=liveHub.getByRole('button',{name:'Jump to Live (Shift+L)',exact:true})
  assert.ok(await jump.isDisabled())
  await capture('nonseekable-hub-says-unknown-position')
  await page.keyboard.press('Escape')
  await control.getByTestId('pch-cat-livetv').waitFor()
  await page.keyboard.press('Escape')
  await control.waitFor({state:'hidden'})

  const recorder=await video.evaluateHandle(v=>{
    const marks=[]
    const note=e=>{if(e.isTrusted)marks.push({type:e.type,time:v.currentTime})}
    for(const name of ['seeking','seeked','pause','loadstart'])v.addEventListener(name,note)
    return {marks,dispose(){for(const name of ['seeking','seeked','pause','loadstart'])v.removeEventListener(name,note)}}
  })
  const beforeAlias=await measure()
  assertNoWindow(beforeAlias)
  assert.ok(beforeAlias.current>1,'need measured nonzero media time before the shortcut')
  await page.keyboard.press('Shift+L')
  const aliasRefusal=page.getByText('Could not jump to live on this stream',{exact:true})
  if(nonseekMode==='green') await aliasRefusal.waitFor()
  await page.waitForFunction(({v,from})=>{
    if(!v.isConnected || v.paused || v.ended || v.currentSrc!==from.src) return false
    return v.currentTime>from.current+.5&&v.getVideoPlaybackQuality().totalVideoFrames>from.frames
  },{v:video,from:beforeAlias},{timeout:6500})
  const final=await measure()
  assertNoWindow(final)
  const mediaEvents=await recorder.evaluate(r=>{r.dispose();return r.marks})
  await recorder.dispose()
  const rejectedAlias=await aliasRefusal.count()===1
  const guideClaimsProgramme=/currently playing|playback buffering|playback paused/.test(guide.programme)
  const guideClaimsDelay=/delayed playback/.test(guide.station)
  if(nonseekMode==='red') assert.ok(player.badge || guideClaimsProgramme || guideClaimsDelay ||
    !rejectedAlias || mediaEvents.some(e=>e.type==='seeking'||e.type==='seeked'),
    'No source/position claim or false shortcut from this baseline, do not count RED')
  if(nonseekMode==='green'){
    assert.equal(player.badge,0,'position is unknown; show Playing, not the live-edge badge')
    assert.equal(guideClaimsProgramme,false)
    assert.equal(guideClaimsDelay,false)
    assert.equal(rejectedAlias,true)
    assert.deepEqual(mediaEvents,[])
  }
  assert.deepEqual((await receipt(page)).admissions,[
    {command:'open_stream',url:'https://fixture.invalid/rc-0.webm',format:'direct'},
  ])
  assert.ok(assetAttempts.some(entry=>entry.method==='GET'&&entry.resourceType==='media'&&entry.status===200&&entry.acceptRanges==='none'),
    'Engine must decode the exact bounded no-range HTTP body itself')
  await capture('nonseekable-after-jump-alias')
  return { mode:nonseekMode, first,guideSample,guide,player,beforeAlias,final,rejectedAlias,mediaEvents, transport:assetAttempts }
}

async function checkCustomFoldHour({ page, touch, hit, capture }) {
  const red=guideFoldHourMode==='red'
  const trigger=page.getByRole('button',{name:'Time jump and timeline zoom',exact:true})
  const menu=page.getByRole('region',{name:'Timeline controls',exact:true})
  const custom=menu.getByRole('combobox',{name:'Custom hour',exact:true})
  const jump=menu.getByRole('button',{name:'Jump',exact:true})
  const open=async()=>{await hit(trigger);await custom.waitFor()}
  const saved=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('kinora.prefs.v2')??'{}').guidePrimeTimeHour)
  const expectedCivil=await page.evaluate(()=>{
    const tz=Intl.DateTimeFormat().resolvedOptions().timeZone
    const labels=[Date.parse('2026-10-25T00:00Z'),Date.parse('2026-10-25T01:00Z')].map(t=>{
      const date=new Date(t); return [date.getHours(),date.getMinutes(),date.getTimezoneOffset()]
    })
    return {tz,labels}
  })
  assert.deepEqual(expectedCivil,{tz:'Europe/London',labels:[[1,0,-60],[1,0,0]]})
  const choose=async(value,wording,iso)=>{
    await custom.selectOption(value)
    assert.equal(await custom.inputValue(),value)
    if(touch) await hit(jump)
    else await jump.press('Enter')
    await menu.waitFor({state:'hidden'})
    if(!touch) assert.ok(await trigger.evaluate(e=>document.activeElement===e))
    await page.getByText(wording,{exact:true}).waitFor()
    const handle=await page.waitForFunction(iso=>{
      const scroller=document.querySelector('.guide-scroll'), inner=scroller?.querySelector('.guide-inner')
      if(!scroller||!inner) return null
      const first=new Date();first.setHours(0,0,0,0); const last=new Date(first);last.setDate(last.getDate()+1)
      const dayHours=(last-first)/3600000
      const col=parseFloat(getComputedStyle(scroller).getPropertyValue('--col-w'))
      const ppm=(inner.clientWidth-col)/(dayHours*60)
      const expected=((Date.parse(iso)-first)/60000-30)*ppm
      return ppm>0&&Math.abs(scroller.scrollLeft-expected)<3?{offset:scroller.scrollLeft,expected,ppm,dayHours}:null
    },iso,{timeout:5500})
    const measurement=await handle.jsonValue()
    assert.equal(measurement.dayHours,25)
    return measurement
  }
  await open()
  const options=await custom.locator('option').evaluateAll(xs=>xs.map(x=>[x.value,x.textContent?.trim()]))
  const sameCivil=options.filter(([,label])=>/^1:00 am(?: |$)/.test(label))
  assert.deepEqual(sameCivil,red ? [['1','1:00 am']] : [['1','1:00 am UTC+1'],['1-later','1:00 am UTC+0']])
  assert.equal(options.length,red?24:25)
  assert.equal(await custom.inputValue(),'20')
  assert.equal(await saved(),20)
  await capture('fold-hour-choices')
  const earlier=await choose('1','Jumped to 1:00 am UTC+1','2026-10-25T00:00:00Z')
  let later=null
  if(!red){
    await open()
    assert.equal(await custom.inputValue(),'20','a prior occurrence did not become a setting or next default')
    later=await choose('1-later','Jumped to 1:00 am UTC+0','2026-10-25T01:00:00Z')
    assert.ok(Math.abs((later.offset-earlier.offset)/earlier.ppm-60)<2,
      JSON.stringify({earlier,later}))
    await capture('later-fold-position')
  }
  assert.equal(Number(new URL(page.url()).searchParams.get('guideDay')??0),0)
  assert.equal(await saved(),20)
  assert.deepEqual((await receipt(page)).admissions,[])
  return {red,expectedCivil,sameCivil,earlier,later}
}

async function checkCustomGuideTime({ page, touch, hit, capture, scene }) {
  const red = timeDraftMode === 'red'
  const spring = scene === 'time-custom-spring-062'
  const targetDay = spring ? 0 : -1
  const trace = []
  const savedPrime = () => page.evaluate(() => JSON.parse(localStorage.getItem('kinora.prefs.v2') ?? '{}').guidePrimeTimeHour)
  const trigger = page.getByRole('button',{ name:'Time jump and timeline zoom',exact:true })
  const menu = page.getByRole('region',{ name:'Timeline controls',exact:true })
  const custom = menu.getByRole('combobox',{ name:'Custom hour',exact:true })
  const jump = menu.getByRole('button',{ name:'Jump',exact:true })
  const shown = () => Number(new URL(page.url()).searchParams.get('guideDay') ?? 0)
  const ticks = async (iso, day=targetDay) => {
    assert.equal(shown(),day)
    const ready = await page.waitForFunction(({iso,day}) => {
      const first=new Date()
      first.setHours(0,0,0,0); first.setDate(first.getDate()+day)
      const last=new Date(first); last.setDate(last.getDate()+1)
      const scroller=document.querySelector('.guide-scroll'), inner=scroller?.querySelector('.guide-inner')
      if (!scroller || !inner) return null
      const c=parseFloat(getComputedStyle(scroller).getPropertyValue('--col-w'))
      const ppm=(inner.clientWidth-c)/((last-first)/60000)
      const max=scroller.scrollWidth-scroller.clientWidth
      if (!(ppm>0 && max>0)) return null
      const want=Math.max(0,Math.min(max,((Date.parse(iso)-first)/60000-30)*ppm))
      return Math.abs(scroller.scrollLeft-want)<=3 && {left:scroller.scrollLeft,want,elapsedHours:(last-first)/3600000}
    },{iso,day},{timeout:5500})
    const data=await ready.jsonValue()
    assert.equal(data.elapsedHours,spring?23:24)
    return data
  }
  const open = async () => { await hit(trigger); await menu.waitFor() }
  const jumpBy = target => touch ? hit(target) : target.press('Enter')
  const escaped = async () => {
    await page.keyboard.press('Escape')
    await menu.waitFor({state:'hidden'})
    assert.ok(await trigger.evaluate(el=>document.activeElement===el))
  }
  assert.equal(shown(),targetDay)
  assert.equal(await savedPrime(),20)
  await open()
  assert.equal(await custom.inputValue(),'20')
  if (!red) {
    await menu.getByRole('button',{name:'Prime Time (8:00 pm)',exact:true}).waitFor()
    await menu.getByRole('button',{name:'Tomorrow Prime Time (8:00 pm)',exact:true}).waitFor()
    await menu.getByRole('button',{name:'Late Night (11:00 pm)',exact:true}).waitFor()
  }
  if (spring) {
    const before=await ticks('2026-03-29T00:20:00Z')
    await custom.selectOption('1')
    assert.equal(await custom.inputValue(),'1')
    if(red) {
      assert.ok(await jump.isEnabled(),'RED needs actionable skipped local hour in the old product')
      await jumpBy(jump)
      await menu.waitFor({state:'hidden'})
      const at=await ticks('2026-03-29T01:00:00Z') // 02:00 London; requested 01:00 never occurs
      await page.getByText('Jumped to 01:00',{exact:true}).waitFor()
      assert.equal(await savedPrime(),1)
      trace.push({oldClaim:"01:00 did not exist",before,at})
    } else {
      const notice=menu.getByText('This local hour is skipped by a clock change. Choose another hour.',{exact:true})
      await notice.waitFor()
      assert.ok(await jump.isDisabled())
      const still=await ticks('2026-03-29T00:20:00Z')
      assert.equal(still.left,before.left)
      assert.equal(await savedPrime(),20)
      await capture('spring-missing-hour-cannot-jump')
      await custom.selectOption('3')
      await jumpBy(jump)
      await menu.waitFor({state:'hidden'})
      const at=await ticks('2026-03-29T02:00:00Z') // real 03:00 London
      await page.getByText('Jumped to 3:00 am',{exact:true}).waitFor()
      assert.equal(await savedPrime(),20)
      trace.push({before,still,at})
    }
    await capture('spring-current-guide-viewport')
  } else {
    await custom.selectOption('16')
    assert.equal(await custom.inputValue(),'16')
    if (red) await page.waitForFunction(() => JSON.parse(localStorage.getItem('kinora.prefs.v2') ?? '{}').guidePrimeTimeHour === 16)
    else {
      assert.equal(await savedPrime(),20)
      await menu.getByRole('button',{name:'Prime Time (8:00 pm)',exact:true}).waitFor()
    }
    await capture('hour-selected-before-deliberate-jump')
    await escaped()
    assert.equal(await savedPrime(), red ? 16 : 20)
    await open()
    assert.equal(await custom.inputValue(),red?'16':'20')
    await custom.selectOption('16')
    await jumpBy(jump)
    await menu.waitFor({state:'hidden'})
    const measured=await ticks('2026-12-11T16:00:00Z')
    await page.getByText(red?'Jumped to 16:00':'Jumped to 4:00 pm',{exact:true}).waitFor()
    assert.equal(await savedPrime(),red?16:20)
    trace.push({measured,prime:await savedPrime()})
    await capture('one-time-hour-arrival')
    const targetOrigin=new URL(page.url()).origin
    await page.goto(targetOrigin+'/settings/epg')
    const setting=page.getByRole('combobox',{name:'Prime time jump hour',exact:true})
    await setting.waitFor()
    assert.equal((await setting.innerText()).trim(),red?'16:00':'20:00')
    if (!red) {
      await hit(setting)
      await hit(page.getByRole('listbox',{name:'Prime time jump hour',exact:true}).getByRole('option',{name:'18:00',exact:true}))
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('kinora.prefs.v2') ?? '{}').guidePrimeTimeHour === 18)
      await hit(page.getByRole('link',{name:'Manage in Live TV',exact:true}))
      await page.waitForURL(url=>url.pathname==='/live')
      await open()
      assert.equal(await custom.inputValue(),'18')
      await jumpBy(menu.getByRole('button',{name:'Prime Time (6:00 pm)',exact:true}))
      await menu.waitFor({state:'hidden'})
      trace.push({savedSetting:await ticks('2026-12-12T18:00:00Z',0)})
      await capture('only-settings-can-change-prime-time')
    }
  }
  assert.deepEqual((await receipt(page)).admissions,[],'custom/prime time interaction must not tune or record')
  return { red, trace }
}

async function checkTime({ page, touch, hit, capture, scene }) {
  const expectedDay = timeCases[scene].expectedDay
  const trigger = page.getByRole('button', { name: 'Time jump and timeline zoom' })
  await hit(trigger)
  const action = page.getByRole('button', { name: /^(In 2 hours|\+2 Hours)$/i })
  const before = await action.innerText()
  await capture('time-options')
  if (touch) await hit(action)
  else {
    await action.focus()
    await page.keyboard.press('Enter')
    assert.equal(await trigger.evaluate((element) => element === document.activeElement), true)
  }
  await page.getByRole('region', { name: 'Timeline controls' }).waitFor({ state: 'hidden' })
  const actualDay = Number(new URL(page.url()).searchParams.get('guideDay') ?? 0)
  assert.equal(actualDay, expectedDay, 'relative date must follow the target, not the date on screen')
  const geometry = await page.waitForFunction((offset) => {
    const wanted = Date.now() + 2 * 60 * 60 * 1000
    const first = new Date()
    first.setHours(0, 0, 0, 0)
    first.setDate(first.getDate() + offset)
    const last = new Date(first)
    last.setDate(last.getDate() + 1)
    const scroller = document.querySelector('.guide-scroll')
    const inner = document.querySelector('.guide-inner')
    if (!scroller || !inner) return null
    const colW = parseFloat(getComputedStyle(scroller).getPropertyValue('--col-w'))
    const pxPerMin = (inner.clientWidth - colW) / ((last.getTime() - first.getTime()) / 60000)
    const max = scroller.scrollWidth - scroller.clientWidth
    if (!(pxPerMin > 0 && max > 0)) return null
    const expected = Math.max(0, Math.min(max, (((wanted - first.getTime()) / 60000) - 30) * pxPerMin))
    return Math.abs(scroller.scrollLeft - expected) <= 3 && { actual: scroller.scrollLeft, expected, wanted, day: first.getTime(), dayHours: (last.getTime() - first.getTime()) / 3600000, max }
  }, actualDay, { timeout: 4500 })
  const measured = await geometry.jsonValue()
  if (scene === 'time-spring') assert.equal(measured.dayHours, 23)
  if (scene === 'time-autumn') assert.equal(measured.dayHours, 25)
  assert.equal(before.toLowerCase(), 'in 2 hours', 'name must identify the relative shortcut clearly')
  assert.deepEqual((await receipt(page)).admissions, [], 'time navigation must not tune or schedule')
  await capture('landed-guide')
  return { geometry: measured, from: timeCases[scene].clock, actualDay }
}

async function checkSettingsContinuity({page,touch,hit,capture}) {
 const phases = []
 const expectedRef = 'channel:pl-replay-owned~replay-0'
 const channelA = 'pl-replay-owned~replay-0'
 const channelB = 'pl-replay-owned~replay-1'
 const owned = await page.evaluate(() => window.guideTrackAttempt.auth.A)
 assert.equal(await page.evaluate(() => typeof MediaSource !== 'undefined' &&
   MediaSource.isTypeSupported('video/mp4; codecs="avc1.42c01e"') &&
   MediaSource.isTypeSupported('audio/mp4; codecs="mp4a.40.2"')), true, 'An unsupported browser cannot count as playback evidence')
 const requestStart = trackHttp.length
 await hit(page.locator('.guide-channel-tune').filter({hasText:'Fixture Replay Station 000'}))
 const dock = page.getByRole('complementary',{name:'Picture-in-picture player',exact:true})
 const handle = await page.waitForFunction(() => [...document.querySelectorAll('.pip-dock-container video')]
   .find(v => v.videoWidth === 640 && v.videoHeight === 360 && v.readyState >= 2 &&
     !v.paused && v.currentTime > .35 && v.getVideoPlaybackQuality().totalVideoFrames > 4))
 const video = handle.asElement()
 assert.ok(video)
 const initial = await video.evaluate(v => ({
   time:v.currentTime, frames:v.getVideoPlaybackQuality().totalVideoFrames, attachedSource:v.currentSrc,
 }))
 assert.ok(initial.attachedSource.startsWith('blob:'), 'Actual MSE source attached')
 await video.evaluate(v => {
   window.c20ObservedMediaEvents = []
   for(const name of ['emptied','loadstart','pause','ended','seeking','error']) v.addEventListener(name, () =>
     window.c20ObservedMediaEvents.push({ name, at:performance.now(), time:v.currentTime }))
 })
 let previous = initial
 const exactAdmission = async () => {
   const admissions = (await receipt(page)).admissions
   assert.deepEqual(admissions.map(({command,url,index})=>[command,url,index]), [['open_stream',owned,1]], 'UI navigation and preview must never admit a stream')
   return admissions
 }
 const measure = async (label, mode) => {
   await exactAdmission()
   const state = await video.evaluate(v => ({
     connected:v.isConnected, ownsNode:document.querySelector('.pip-dock-container video')===v,
     attachedSource:v.currentSrc, time:v.currentTime, frames:v.getVideoPlaybackQuality().totalVideoFrames,
     paused:v.paused, ended:v.ended, duration:Number.isFinite(v.duration)?v.duration:null,
     mode:v.closest('.pip-dock-container')?.classList.contains('is-docked')?'docked':
       v.closest('.pip-dock-container')?.classList.contains('is-fullscreen')?'fullscreen':'other',
   }))
   assert.ok(!state.ended && (state.duration===null || state.duration-state.time>.8), label+': 44s authored stream expired; rerun with longer authored A wrapping the same real fixtures, not a false continuity failure')
   assert.equal(state.connected&&state.ownsNode, true, label+': same connected media element')
   assert.equal(state.attachedSource,initial.attachedSource,label+': source identity changed')
   assert.equal(state.paused,false,label+': playback paused')
   assert.equal(state.mode,mode,label+': mode')
   await page.waitForFunction(({v,previous}) => v.isConnected && v.currentSrc===previous.attachedSource &&
     !v.paused && !v.ended && v.currentTime > previous.time+.25 &&
     v.getVideoPlaybackQuality().totalVideoFrames>previous.frames, {v:video,previous}, {timeout:4000})
   const advancing = await video.evaluate(v=>({time:v.currentTime,frames:v.getVideoPlaybackQuality().totalVideoFrames,attachedSource:v.currentSrc}))
   phases.push({label,path:page.url().slice(origin.length), mode,before:state,advancing})
   previous=advancing
 }
 const exactWatch = () => page.waitForURL(u=>decodeURIComponent(u.pathname)==='/watch/'+expectedRef)
 const expand = async () => {
   if(touch)await dock.tap({position:{x:10,y:10}})
   else await dock.hover()
   await page.waitForFunction(()=>{const e=document.querySelector('.pip-dock-container.is-docked .pip-dock-overlay');return e&&getComputedStyle(e).pointerEvents==='auto'&&Number(getComputedStyle(e).opacity)>.95})
   await hit(dock.getByRole('button',{name:'Expand to full player',exact:true}))
   await exactWatch()
 }
 await expand()
 await measure('actual initial fullscreen player','fullscreen')
 const stage = page.locator('.player')
 if(await stage.evaluate(el=>el.classList.contains('controls-hidden'))){
   const {width,height}=page.viewportSize()
   if(touch)await stage.tap({position:{x:Math.floor(width/2),y:Math.floor(height/2)}})
   else{await page.mouse.move(width/2,height/2);await page.mouse.move(width/2+2,height/2)}
 }
 const broadcast = page.getByTestId('broadcast-hub')
 const full = broadcast.getByRole('button',{name:'Full Guide',exact:true})
 // After real tune the default can already show an unexpanded contextual banner.
 if(!await full.isVisible()){
   const expander=broadcast.getByTestId('bh-expand-btn')
   if(await expander.isVisible())await hit(expander)
   else await hit(page.getByTestId('dock-hub-btn'))
 }
 await full.waitFor()
 await hit(broadcast.getByTestId('bh-mode-now-next'))
 await broadcast.getByTestId('bh-level-now-next').getByRole('heading',{name:'Owned C20 Now 000',exact:true}).waitFor()
 await broadcast.getByTestId('bh-level-now-next').getByRole('heading',{name:'Owned C20 Next 000',exact:true}).waitFor()
 await hit(broadcast.getByRole('button',{name:'Preview next channel',exact:true}))
 await broadcast.locator('.bh-ch-name').filter({hasText:/^Fixture Replay Station 001$/}).waitFor()
 await broadcast.getByText('Owned C20 Now 001',{exact:true}).first().waitFor()
 assert.equal(await broadcast.getByTestId('bh-tune-btn').count(),1)
 await measure('preview B with decoder A','fullscreen')
 await capture('C20-live-preview')
 await hit(broadcast.getByTestId('bh-mode-mini-grid'))
 await broadcast.getByTestId('bh-level-mini-grid').waitFor()
 await broadcast.locator('.bh-ch-name').filter({hasText:/^Fixture Replay Station 001$/}).waitFor()
 await measure('Mini Guide retains preview B and decoder A','fullscreen')

 // Keep the selected Guide programme before entering the mutually exclusive
 // Control Hub. The exact configured decoder must continue through both.
 await hit(broadcast.getByRole('button',{name:'Close Broadcast Hub',exact:true}))
 const controlTrigger=page.getByTestId('player-control-hub-btn')
 const control=page.getByTestId('player-control-hub')
 const pictureCategory=control.getByTestId('pch-cat-video')
 const picture=control.getByTestId('pch-sub-video')
 const focused=l=>l.evaluate(el=>el===document.activeElement)
 const actualPicture=()=>video.evaluate(v=>({ aspect:getComputedStyle(v).aspectRatio, filter:getComputedStyle(v).filter }))
 const baselinePicture=await actualPicture()
 await hit(controlTrigger)
 const first=control.getByRole('button',{name:'Close Playback Control Hub',exact:true})
 await first.waitFor()
 await page.waitForFunction(el=>el===document.activeElement,await first.elementHandle())
 const paired151=process.env.KINORA_151_PAIRED_SURFACES==='1'
 let playerRole151
 if(paired151){
   playerRole151=await control.evaluate(el=>{
     const owner=el.closest('.player-drawer')
     return owner&&{tag:owner.tagName,role:owner.getAttribute('role'),material:owner.dataset.materialSurface,modal:Boolean(owner.closest('dialog:modal'))}
   })
   assert.deepEqual(playerRole151,{tag:'ASIDE',role:'region',material:'playerHub',modal:false})
 }
 await hit(pictureCategory)
 const back=control.getByTestId('pch-back-btn')
 await back.waitFor()
 await page.waitForFunction(el=>el===document.activeElement,await back.elementHandle())
 const ratio=picture.getByRole('button',{name:'4:3',exact:true})
 const mono=picture.getByRole('button',{name:'Monochrome',exact:true})
 const standard=picture.getByRole('button',{name:'Standard',exact:true})
 await hit(ratio)
 await hit(mono)
 assert.equal(await ratio.getAttribute('aria-pressed'),'true')
 assert.equal(await mono.getAttribute('aria-pressed'),'true')
 assert.equal(await standard.getAttribute('aria-pressed'),'false')
 const adjustedPicture=await actualPicture()
 assert.equal(adjustedPicture.aspect,'4 / 3')
 assert.match(adjustedPicture.filter,/contrast\(1\.15\).*saturate\(0\)/)
 assert.notDeepEqual(adjustedPicture,baselinePicture)
 await capture('C20-actual-video-calibration')
 await measure('Picture calibration and scaling without decoder replacement','fullscreen')
 await hit(back)
 await pictureCategory.waitFor()
 await page.waitForFunction(el=>el===document.activeElement,await pictureCategory.elementHandle())
 await hit(first)
 await control.waitFor({state:'hidden'})
 assert.equal(await focused(controlTrigger),true,'close returns to the exact dock Controls trigger')
 await hit(page.getByTestId('dock-hub-btn'))
 await broadcast.getByTestId('bh-level-now-next').waitFor()
 // Opening a new hub begins at the watching channel; explicit preview
 // should still send B to the full Guide without tuning it.
 await hit(broadcast.getByRole('button',{name:'Preview next channel',exact:true}))
 await broadcast.locator('.bh-ch-name').filter({hasText:/^Fixture Replay Station 001$/}).waitFor()
 await hit(full)
 await page.waitForURL(u=>u.pathname==='/live' && u.searchParams.get('fromPlayer')==='1' &&
   u.searchParams.get('channel')===channelA && u.searchParams.get('focusChannel')===channelB)
 await page.getByRole('link',{name:'Return to Player',exact:true}).waitFor()
 await measure('origin-linked Guide holds A','docked')
 const programme = page.locator('dialog[open][data-input-scope="live-guide-programme"]')
 if(await programme.isVisible()){
   await hit(programme.getByRole('button',{name:'Close',exact:true}))
   await programme.waitFor({state:'hidden'})
 }
 if(paired151){
   // Route-origin programmes are optional. Open a real B grid cell now,
   // even if the route had already opened a programme on arrival.
   const row=page.locator('[id="guide-row-'+channelB+'"]')
   const target=row.getByRole('gridcell',{name:/^Owned C20 Now 001,/})
   await target.waitFor()
   const programmeId=await target.getAttribute('data-pid')
   assert.ok(programmeId?.startsWith(channelB+'@'),String(programmeId))
   const title='Owned C20 Now 001'
   // Keyboard's press focuses this genuine grid cell; no forced event.
   await hit(target)
   await programme.waitFor()
   await programme.getByRole('heading',{name:title,exact:true}).waitFor()
   await hit(programme.getByRole('button',{name:'More details',exact:true}))
   const guideRole=await programme.evaluate(el=>({
     modal:el.matches(':modal'),material:el.dataset.materialSurface,sheet:el.classList.contains('sheet'),
     scrim:getComputedStyle(el,'::backdrop').backgroundColor,
   }))
   assert.equal(guideRole.modal,true)
   assert.equal(guideRole.material,'drawer')
   assert.equal(guideRole.sheet,true)
   assert.ok(guideRole.scrim && guideRole.scrim!=='transparent' && guideRole.scrim!=='rgba(0, 0, 0, 0)')
   await hit(programme.getByRole('button',{name:'Close',exact:true}))
   await programme.waitFor({state:'hidden'})
   await page.waitForFunction(pid=>document.activeElement?.getAttribute('data-pid')===pid,programmeId)
   await measure('151 Programme sheet returned without retuning original A','docked')
   console.log(JSON.stringify({scope:'151-paired-surface-exception',programmeId,title,playerRole151,guideRole,touch}))
 }
 if(touch){
   await hit(page.getByRole('button',{name:'Open menu',exact:true}))
   await hit(page.getByRole('dialog',{name:'Navigation menu',exact:true}).getByRole('link',{name:'Settings',exact:true}))
 }else await hit(page.locator('.sidebar').getByRole('link',{name:'Settings',exact:true}))
 await page.waitForURL(u=>u.pathname==='/settings'||u.pathname.startsWith('/settings/'))
 const appearance = async () => {
   if(touch)await page.getByRole('combobox',{name:'Settings category',exact:true}).selectOption('appearance')
   else await hit(page.getByRole('navigation',{name:'Settings sub navigation',exact:true}).getByRole('button',{name:'Appearance',exact:true}))
   await page.waitForURL(u=>u.pathname==='/settings/appearance')
   const classic = page.locator('.appearance-product-preset.is-classic')
   await classic.waitFor()
   return classic
 }
 const classic = await appearance()
 await measure('arrived in Appearance with dock A','docked')
 assert.deepEqual(await actualPicture(),adjustedPicture,'dock retains the current calibrated video')
 const saved = () => page.evaluate(()=>localStorage.getItem('kinora.prefs.v2'))
 const material = value => page.waitForFunction(value=>document.documentElement.dataset.materialStyle===value,value)
 const baseline = await saved()
 await material('optical')
 await hit(classic)
 await material('solid')
 assert.equal(await saved(),baseline,'Preview is not a persistent write')
 await measure('Classic material draft with dock A','docked')
 await capture('C20-appearance-draft')
 await hit(page.locator('.appearance-draft-bar').getByRole('button',{name:'Discard preview',exact:true}))
 await material('optical')
 assert.equal(await saved(),baseline,'Discard must leave saved settings byte-identical')
 await measure('discarded preview with dock A','docked')
 await hit(classic)
 await material('solid')
 await hit(page.locator('.appearance-draft-bar').getByRole('button',{name:'Apply changes',exact:true}))
 await page.waitForFunction(()=>JSON.parse(localStorage.getItem('kinora.prefs.v2')||'{}').material?.preset==='matte')
 const committed=await saved()
 const originalPrefs=JSON.parse(baseline)
 const appliedPrefs=JSON.parse(committed)
 for(const key of ['demoMode','refreshSchedule','contextualGuidance','soundFeedback','reduceTransparency']) {
   assert.deepEqual(appliedPrefs[key],originalPrefs[key],key+' is unrelated to Classic material')
 }
 await measure('applied Appearance with dock A','docked')
 await capture('C20-appearance-applied')
 if(touch)await page.getByRole('combobox',{name:'Settings category',exact:true}).selectOption('profiles')
 else await hit(page.getByRole('navigation',{name:'Settings sub navigation',exact:true}).getByRole('button',{name:'User Profile',exact:true}))
 await page.waitForURL(u=>u.pathname==='/settings/profiles')
 await appearance()
 await material('solid')
 assert.equal(await saved(),committed,'Reopening Appearance still reads the committed profile value')
 await measure('reopened committed Appearance','docked')
 await expand()
 await measure('expanded exact A player','fullscreen')
 assert.deepEqual(await actualPicture(),adjustedPicture,'same session returns with its picture settings')
 await hit(controlTrigger)
 await hit(pictureCategory)
 assert.equal(await mono.getAttribute('aria-pressed'),'true')
 assert.equal(await ratio.getAttribute('aria-pressed'),'true')
 await hit(standard)
 await hit(picture.getByRole('button',{name:'Auto',exact:true}))
 assert.deepEqual(await actualPicture(),baselinePicture,'restoring defaults updates the same video')
 await hit(first)
 await control.waitFor({state:'hidden'})
 await measure('media remains active after restoring picture defaults','fullscreen')
 await material('solid')
 assert.equal(await saved(),committed)
 const events=await page.evaluate(()=>window.c20ObservedMediaEvents)
 assert.deepEqual(events,[],'Appearance and overlay transitions must not pause, load, retire or seek the original decoder')
 const requests=trackHttp.slice(requestStart)
 assert.ok(requests.some(r=>r.name==='A-master.m3u8'&&r.search==='?fixtureAttempt=1'&&r.method==='GET'))
 assert.ok(requests.some(r=>/^A-video-.*\.m4s$/.test(r.name)&&r.method==='GET'))
 assert.ok(!requests.some(r=>r.name.startsWith('B-')))
 await capture('C20-live-return')
 return {continuity:phases, picture:{baseline:baselinePicture, adjusted:adjustedPicture,restored:await actualPicture()}, requests, events, admissions:await exactAdmission(), baselinePrefs:sha(baseline), committedPrefs:sha(committed)}
}

async function checkTrackAttempt({page,touch,hit,capture}) {
 const red=process.env.KINORA_066_BASELINE==='1'
 const report={ observations:[], control:[] }
 const url=(await page.evaluate(()=>window.guideTrackAttempt.auth))
 assert.equal(new URL(url.B).searchParams.get('tag'),'before%20after','decoding one query layer must preserve encoded remainder')
 assert.equal(new URL(url.B).pathname,'/owned/B%2Em3u8','raw URL path must not be normalized into a different admission key')
 const supported=await page.evaluate(()=>typeof MediaSource!=='undefined'&&
    MediaSource.isTypeSupported('video/mp4; codecs="avc1.42c01e"')&&MediaSource.isTypeSupported('audio/mp4; codecs="mp4a.40.2"'))
 assert(supported,'This Chromium cannot decode the authored HLS fixture; use a supported browser, not an acceptance pass')
 const then=trackHttp.length
 const expectedRef='channel:pl-replay-owned~replay-0'
 const station=page.locator('.guide-channel-tune').filter({hasText:'Fixture Replay Station 000'})
 await hit(station)
 const dock=page.getByRole('complementary',{name:'Picture-in-picture player',exact:true})
 const videoHandle=await page.waitForFunction(()=>[...document.querySelectorAll('video')].find(v=>v.videoWidth===640&&v.readyState>=2&&!v.paused&&v.currentTime>0.6&&v.getVideoPlaybackQuality().totalVideoFrames>0))
 const video=videoHandle.asElement()
 assert(video)
 if(touch) await dock.tap({position:{x:10,y:10}})
 else {
   await dock.hover()
   await page.waitForFunction(()=>{const e=document.querySelector('.pip-dock-overlay');return e&&getComputedStyle(e).pointerEvents==='auto'&&Number(getComputedStyle(e).opacity)>.95})
 }
 await hit(dock.getByRole('button',{name:/^Expand (?:to full )?player$/i}))
 const assertRoute=()=>{const raw=new URL(page.url()).pathname; assert.equal(raw,'/watch/'+encodeURIComponent(expectedRef)); assert.equal(decodeURIComponent(raw.split('/').at(-1)),expectedRef)}
 await page.waitForURL(u=>decodeURIComponent(u.pathname)==='/watch/'+expectedRef)
 const reveal=async()=>{const size=page.viewportSize(); if(touch){await page.locator('.player').tap({position:{x:Math.floor(size.width/2),y:Math.floor(size.height/2)}})}else await page.mouse.move(size.width/2,size.height/2)}
 const diag=page.getByRole('region',{name:'Playback Diagnostics and Technical Info',exact:true})
 const streamInfo=page.getByRole('tab',{name:'Stream Info',exact:true})
 const recoverDiag=page.getByTestId('recovery-diagnostics-btn')
 const open=async()=>{
   if(await diag.isVisible()) return
   if(await recoverDiag.isVisible()) await hit(recoverDiag)
   else { await reveal(); await hit(page.getByTestId('player-control-hub-btn')); await hit(streamInfo) }
   await diag.waitFor()
 }
 const close=async()=>{await hit(diag.getByRole('button',{name:'Close diagnostics',exact:true})); await diag.waitFor({state:'hidden'})}
 const read=async(label)=>{
   assertRoute()
   const rows=await diag.evaluate(e=>Object.fromEntries([...e.querySelectorAll('dt')].filter(dt=>['Audio Tracks','Subtitles','Protocol'].includes(dt.textContent.trim())).map(dt=>[dt.textContent.trim(),dt.nextElementSibling?.textContent?.trim()??''])))
   const frame=await video.evaluate(v=>({connected:v.isConnected,time:v.currentTime,frames:v.getVideoPlaybackQuality().totalVideoFrames,ready:v.readyState,width:v.videoWidth,srcKind:new URL(v.currentSrc||'about:blank').protocol}))
   const trace=await receipt(page)
   report.observations.push({label,rows,frame,admissions:trace.admissions,requestCount:trackHttp.length-then})
   return rows
 }
 const expectedAdmission=async (attempt)=>{
   await page.waitForFunction(n=>window.guideFixture.admissions.length>=n,attempt)
   const observed=(await receipt(page)).admissions
   assert.deepEqual(observed.map(({command,url,index})=>[command,url,index]),
     [url.A,url.B,url.B].slice(0,attempt).map((url,index)=>['open_stream',url,index+1]))
   assertRoute()
 }
 await expectedAdmission(1)
 await open()
 const a=await read('decoded owned first stream, real A manifest')
 assert.match(a['Audio Tracks'],/^2\b/i,'A must report two authored alternate tracks from the manifest')
 await capture('attempt-A-decoded')
 await hit(page.getByRole('tab',{name:'Servers (2)',exact:true}))
 assert.equal((await receipt(page)).admissions.length,1,'Servers drawer is non-admitting')
 await hit(page.getByRole('button',{name:/^Select Server 2 - Owned Variant B/}))
 await expectedAdmission(2)
 assert(!trackHttp.slice(then).some(r=>r.name.startsWith('B-')),'held attempt must not have received B bytes')
 if(await streamInfo.isVisible()) await hit(streamInfo); else await open()
 const held=await read('held B source admission, cannot inherit A report')
 assert(!/^2\b/.test(held['Audio Tracks']),'held B cannot cite A count')
 if(!red) assert.match(held['Audio Tracks'],/not reported/i)
 await capture('attempt-B-held-no-report')
 await close()
 await page.evaluate(()=>window.guideTrackAttempt.release(2,'refuse'))
 const retry=page.getByTestId('recovery-retry-btn')
 await retry.waitFor()
 // Count only a trusted known Retry action; an automatic backoff after waiting is not the requested evidence.
 await retry.evaluate(button=>button.addEventListener('click',event=>{
   window.guideTrackAttempt.manualRetry=event.isTrusted
 },{capture:true, once:true}))
 assert.equal((await receipt(page)).admissions.length,2,'timer admitted an unowned retry before the action')
 await hit(retry)
 await expectedAdmission(3)
 assert.equal(await page.evaluate(()=>window.guideTrackAttempt.manualRetry),true)
 assert(!trackHttp.slice(then).some(r=>r.name.startsWith('B-')))
 await open()
 const again=await read('B same exact URL re-admitted but no metadata yet')
 assert(!/^2\b/.test(again['Audio Tracks']))
 if(!red) assert.match(again['Audio Tracks'],/not reported/i)
 await capture('attempt-B-same-url-retry-held')
 await page.evaluate(()=>window.guideTrackAttempt.release(3,'allow'))
 const decoded=()=>page.waitForFunction(v=>v.isConnected&&v.videoWidth===480&&v.videoHeight===270&&v.readyState>=2&&!v.paused&&v.currentTime>0.6&&v.getVideoPlaybackQuality().totalVideoFrames>0,video)
 await decoded()
 if(!await diag.isVisible()) await open()
 const b=await read('owned B HLS manifest and authentic decoder')
 assert.match(b['Audio Tracks'],/^1\b/i,'B must report one authored alternate track, not the count from A')
 assert(trackHttp.slice(then).some(r=>r.name==='B-master.m3u8'&&r.search==='?fixtureAttempt=3'&&r.method==='GET'))
 assert(trackHttp.slice(then).some(r=>r.name.startsWith('B-video-')&&r.name.endsWith('.m4s')&&r.method==='GET'))
 await capture('attempt-B-retry-decoding')
 const sample=await video.evaluate(v=>({time:v.currentTime,frames:v.getVideoPlaybackQuality().totalVideoFrames}))
 await page.waitForFunction(({v,s})=>v.currentTime>=s.time+0.25&&v.getVideoPlaybackQuality().totalVideoFrames>s.frames,{v:video,s:sample})
 await expectedAdmission(3)
 const accepted=(await receipt(page)).admissions
 report.releases=await page.evaluate(()=>window.guideTrackAttempt.releases)
 assert.deepEqual(report.releases.map(({index,kind})=>[index,kind]),[[2,'refuse'],[3,'allow']])
 assert(accepted[0].at<=accepted[1].at && accepted[1].at<=report.releases[0].at &&
   report.releases[0].at<=accepted[2].at && accepted[2].at<=report.releases[1].at,
   'same-source refusal and retry use ordered monotonic admission/release timestamps')
 report.requests=trackHttp.slice(then)
 return report
}

let browser
try {
  browser = await chromium.launch({
    executablePath: process.env.KINORA_CHROMIUM ?? await binary.executablePath(),
    args: binary?.args, headless: true, chromiumSandbox: Boolean(process.env.KINORA_CHROMIUM),
  })
  for (const scene of scenes) {
    for (const [width, height] of sizes) {
      const touch = width < 600
      const context = await browser.newContext({
        viewport: { width, height }, hasTouch: touch, timezoneId: 'Europe/London',
        reducedMotion: 'reduce', forcedColors:materialWitness==='forced-colors'?'active':'none', serviceWorkers: 'block',
      })
      const page = await context.newPage()
      const faults = []
      page.on('pageerror', (error) => faults.push(error.message))
      const capture = (label) => page.screenshot({
        path: path.join(output, scene + '-' + width + '-' + label + '.png'), animations: 'disabled',
      })
      const miniRetry = scene === playerHubFocusScene && d11MiniRetry
      let observeMalformed, releaseMalformed
      const malformedRequested = new Promise(resolve=>{observeMalformed=resolve})
      const malformedHeld = new Promise(resolve=>{releaseMalformed=resolve})
      const assetAttempts=[]
      const profileMediaRequests=[]
      if(profileNegative)page.on('request',req=>{const pathname=new URL(req.url()).pathname;if(req.resourceType()==='media'||pathname.startsWith('/__guide_qa/'))profileMediaRequests.push({resourceType:req.resourceType(),ownedFixture:pathname.startsWith('/__guide_qa/')})})
      try {
        await context.route('**/*', async (route) => {
          const url = route.request().url()
          if (scene===nonseekScene && url===nonseekHandle) {
            const request=route.request(), method=request.method()
            if (!['GET','HEAD'].includes(method)) return route.abort()
            assetAttempts.push({method,resourceType:request.resourceType(),range:request.headers().range??null,
              status:200,acceptRanges:'none',sha256:sha(movie),byteLength:movie.length})
            return route.fulfill({
              status:200,headers:{'content-type':'video/webm','content-length':String(movie.length),
                'accept-ranges':'none','cache-control':'no-store','access-control-allow-origin':origin},
              body:method==='HEAD'?undefined:movie,
            })
          }
          if(miniRetry && url===origin+videoRoute && route.request().method()==='GET'){
            if(assetAttempts.length===0){
              const invalid=Buffer.from('D11 deliberately malformed authored WebM bytes: not an EBML container')
              assetAttempts.push({kind:'malformed',sha256:sha(invalid)})
              observeMalformed()
              await malformedHeld
              return route.fulfill({status:200,contentType:'video/webm',body:invalid,headers:{'cache-control':'no-store'}})
            }
            assert.equal(assetAttempts.length,1,'only one explicit same-source Retry may fetch the fixture again')
            assetAttempts.push({kind:'authored',sha256:sha(movie)})
          }
          const opaque=(scene==='track-attempt'||scene==='settings-continuity')?url.match(/^http:\/\/kstream\.localhost\/([ab])\1{31}$/):null
          if(opaque){
            const phase=opaque[1]==='a'?'A':'B', index=phase==='A'?1:3
            const upstream=await route.fetch({url:origin+trackAssetPath+phase+'-master.m3u8?fixtureAttempt='+index,maxRedirects:0})
            assert.equal(upstream.status(),200)
            const raw=await upstream.text()
            const prefix=origin+trackAssetPath
            const body=raw.replace(/URI="([AB]-[^"]+\.m3u8)"/g,(_m,file)=>'URI="'+prefix+file+'"')
              .replace(/^([AB]-[^\n]+\.m3u8)$/gm,(_m,file)=>prefix+file)
            assert(body.includes(prefix+phase+'-video.m3u8'),'owned master media URI not found')
            return route.fulfill({status:200,headers:{'content-type':'application/vnd.apple.mpegurl','cache-control':'no-store','access-control-allow-origin':origin},body})
          }
          return url.startsWith(origin + '/') || url.startsWith('blob:' + origin + '/') || url.startsWith('data:')
            ? route.continue() : route.abort()
        })
        const fixtureClock = Date.parse(scene === miniMidnightScene ? '2026-12-12T23:45:00Z' : timeCases[scene]?.clock ?? '2026-12-12T12:00:00Z')
        const reminderCue=scene===guideRecordingBadgeScene?process.env.KINORA_220_REMINDER_CUE:undefined
        if(reminderCue){
          assert.ok(['enabled','off','master-off'].includes(reminderCue))
          await page.clock.install({time:new Date(fixtureClock)})
        }else await page.clock.setFixedTime(new Date(fixtureClock))
        if (scene === interfaceBurstScene || scene === interfaceFavouriteScene || scene === interfaceLevelScene || reminderCue) await context.addInitScript(instrumentInterfaceFeedback)
        if (scene === playerHubFocusScene && process.env.KINORA_D11_LIVE === '1') {
          await context.addInitScript(installBrowserFullscreenIpc)
        }
        const channelWideLogo=process.env.KINORA_266_CHANNEL_ROLE?'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAALQAAAA8CAIAAABATAfQAAAAsElEQVR4nO3SQRFAUABAQQ2kMgrooYpGQrjLIsGb78zObISd7nMdmreDj7mWfWiS45/kIMlBkoMkB0kOkhwkOUhykOQgyUGSgyQHSQ6SHCQ5SHKQ5CDJQZKDJAdJDpIcJDlIcpDkIMlBkoMkB0kOkhwkOUhykOQgyUGSgyQHSQ6SHCQ5SHKQ5CDJQZKDJAdJDpIcJDlIcpDkIMlBkoMkB0kOkhwkOUhykOQgyUF6k+MB7adUNWRPraUAAAAASUVORK5CYII=':undefined
        const guideRoleOpacity=guideRole ? (touch ? .94 : .88) : null
        const logo157=process.env.KINORA_157_GUIDE_LOGO==='1' && scene==='artwork-232' ? ['data:image/png;base64,bm90IGEgcG5n','data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGNIKl4KRAwQCgAoWgXpgxIHoAAAAABJRU5ErkJggg=='] : null
        if(logo157) assert.equal(sha(await fs.readFile(path.join(dist,'index.html'))),report.distIndexSha256)
        await context.addInitScript(seedGuide, { version, videoRoute, tuneBRoute, scene, fixtureClock, longGuideGroup, fixtureView: width === 1920 ? 'tv' : 'desktop', spacingAudit, miniRetry, channelWideLogo, reminderCue, guideRoleOpacity, nonseekHandle, logo157, profileNegative, cornerCountOnly, materialWitness })
        page.setDefaultTimeout(12_000)
        const hit = (target) => touch ? target.tap() : target.click()
        const initialDocument = await page.goto(origin + (scene === sportsCatalogueScene ? '/sports' : scene === 'tour-target' ? '/help' : scene === interfaceLevelScene ? '/settings/audio' : timeCases[scene]?.startRoute ?? '/live'))
        if (cornerCountOnly || mobileStatus || overviewScope || spacingAudit || numericZap || scene===nonseekScene || scene===guideFoldHourScene || guideTimeDraftScenes.includes(scene) || scene === interfaceBurstScene || scene === interfaceFavouriteScene || scene === interfaceLevelScene) assert.equal(sha(await initialDocument.body()), report.distIndexSha256)
        const authoredOwner=()=>page.evaluate(()=>({profiles:JSON.parse(localStorage.getItem('kinora.profiles.v1')??'null'),active:localStorage.getItem('kinora.active_profile.v1')}))
        if(profileNegative){
          assert.equal(sha(await initialDocument.body()),report.distIndexSha256)
          const lock=page.locator('#profile-registry-recovery')
          const heading=lock.getByRole('heading',{name:'Household profiles unavailable',exact:true})
          const retry=lock.getByRole('button',{name:'Retry profile access',exact:true})
          const orphan=await page.evaluate(()=>sessionStorage.getItem('kinora.guide-fixture-orphan-prefs'))
          assert.ok(typeof orphan==='string'&&orphan.length>0&&JSON.parse(orphan).demoMode===false,'Exact authored orphan preference bytes must exist before the app lock')
          const checkLocked=async(label,initialFocus)=>{
            await heading.waitFor()
            assert.equal(await lock.count(),1)
            if(initialFocus)await page.waitForFunction(()=>document.activeElement?.id==='profile-registry-title')
            assert.equal(await lock.evaluate(el=>el.contains(document.activeElement)),true,'Focus remains in the actual pre-profile lock')
            assert.deepEqual(await authoredOwner(),{profiles:null,active:null})
            assert.equal(await page.evaluate(()=>localStorage.getItem('kinora.prefs.v2')),orphan,'Locked state must not reset or rewrite exact orphan prefs')
            assert.equal(await page.locator('audio,video,.player,.pip-dock-container,.guide-scroll,.guide-channel-tune').count(),0,'Actual dependent Guide/player/audio/video surfaces must never mount')
            const current=await receipt(page)
            assert.deepEqual(current.requests,[])
            assert.deepEqual(current.admissions,[])
            assert.deepEqual(await page.evaluate(()=>window.guideFixture.profileGuardRequests),[])
            assert.deepEqual(profileMediaRequests,[])
            assert.deepEqual(faults,[])
            await capture(label)
          }
          await checkLocked('profile-authority-refused',true)
          await page.keyboard.press('Tab')
          assert.equal(await retry.evaluate(el=>el===document.activeElement),true)
          await page.keyboard.press('Enter')
          await lock.getByRole('status').filter({hasText:'Profiles are still unavailable after attempt 1. Your access remains locked.'}).waitFor()
          assert.equal(await lock.getByRole('status').innerText(),'Profiles are still unavailable after attempt 1. Your access remains locked.')
          await checkLocked('profile-authority-retry-refused',false)
          const reloaded=await page.reload()
          assert.equal(sha(await reloaded.body()),report.distIndexSha256)
          await checkLocked('profile-authority-reload-refused',true)
          report.runs.push({scene,width,height,scope:'explicit-missing-profile-negative',householdUnavailable:true,guideUnavailable:true,noAdmission:true,rawOrphanPrefsSha256:sha(Buffer.from(orphan)),retryStillLocked:true,reloadStillLocked:true,zeroGuideRequests:true,zeroMountedMedia:true})
          continue
        }
        if (scene !== 'tour-target' && scene !== sportsCatalogueScene && scene !== interfaceLevelScene) {
          await page.locator('.guide-channel-tune').filter({ hasText: 'Fixture Replay Station 000' }).waitFor()
        }
        assert.deepEqual(await authoredOwner(),{profiles:[{id:'default',name:'Authored Guide fixture',avatarColor:'#117976',avatarIcon:'user',isKids:false,createdAt:1}],active:'default'},'Exact authored profile registry must remain admitted without reseeding')
        if (cornerCountOnly) {
          const run=await checkGuideLargeCorner({page,capture})
          assert.deepEqual(faults, [], 'page error during exact large channel corner replay')
          report.runs.push({scene,width,height,...run})
          continue
        }
        if (spacingAudit) {
          const run = await checkSpacingDensity({page,touch,hit,capture})
          assert.deepEqual(faults, [], 'page error during density replay')
          report.runs.push({scene,width,height,...run})
          continue
        }
        if (guideRole) {
          assert.equal(sha(await initialDocument.body()), report.distIndexSha256)
          const run=await checkGuideCategoryRole({page,touch,hit,capture,guideRoleOpacity})
          assert.deepEqual(faults, [], 'page error during Guide role adoption replay')
          report.runs.push({scene,width,height,...run})
          continue
        }
        if (guideCascade) {
          assert.equal(sha(await initialDocument.body()), report.distIndexSha256)
          const run = await checkGuideMaterialCascade({page,touch,hit,capture})
          assert.deepEqual(faults, [], 'page error during Guide material cascade replay')
          report.runs.push({scene,width,height,...run})
          continue
        }
        const check = scene===nonseekScene ? checkNonseekLive : scene===guideFoldHourScene ? checkCustomFoldHour : guideTimeDraftScenes.includes(scene) ? checkCustomGuideTime : scene === guideUnusedDatesScene ? checkGuideNoOwnerDates : scene === 'guide-delayed-063' ? checkDelayedGuide : scene === 'record-admission-089' ? checkRecordingAdmission : scene === 'settings-continuity' ? checkSettingsContinuity : scene === 'artwork-232' ? checkGuideArtwork : scene === 'listings-031' ? check031Listings :
          scene === 'track-attempt' ? checkTrackAttempt : timeCases[scene] ? checkTime : scene === 'guide' ? checkGuide :
          scene === 'tour-target' ? checkTourTarget : (scene === 'guide-residency' || scene === 'guide-mixed-080') ? checkGuideResidency : checkCatchUp
        const run = await (scene === hubConfigScene ? checkPlayerHubLayout : scene === guideRecordingBadgeScene ? checkGuideRecordingBadges : scene === sportsCatalogueScene ? checkSportsCatalogue : scene === interfaceLevelScene ? checkInterfaceLevels : scene === interfaceFavouriteScene ? checkInterfaceFavourite : scene === interfaceBurstScene ? checkInterfaceFeedbackBurst : scene === playerHubFocusScene ? (miniRetry ? checkMinimizedRetry : checkPlayerHubFocus) : scene === miniMidnightScene ? checkMiniGuideMidnight : scene === guideLongGroupScene ? checkGuideLongGroup : scene === guideCategoryKeysScene ? checkGuideCategoryKeys : scene === guideRouteTuneScene ? checkGuideRouteTune : scene === playerHubChannelOwnershipScene ? checkPlayerHubChannelOwnership : scene === guideBadgeScene ? checkGuideCatchupBadges : check)({ page, touch, hit, capture, scene, malformedRequested, releaseMalformed, assetAttempts })
        assert.deepEqual(faults, [], 'page error during a Guide/Catch-Up workflow')
        report.runs.push({ scene, width, height, ...run })
      } catch (error) {
        report.failures.push({ scene, width, height, error: String(error), stack: error.stack, guideStatusGeometry: error.guideStatusGeometry ?? null, faults, trace: await receipt(page).catch(() => null) })
        await capture('failure').catch(() => {})
      } finally {
        releaseMalformed()
        await context.close()
      }
    }
  }
} finally {
  await browser?.close()
  await new Promise((resolve) => server.close(resolve))
  await fs.writeFile(path.join(output, 'receipt.json'), JSON.stringify(report, null, 2) + '\n')
}
assert.deepEqual(report.failures.map(({ scene, width, error }) => ({ scene, width, error })), [],
  'Guide/Catch-Up user-path regression; see the evidence receipt.')
console.log('Guide/Catch-Up: ' + report.runs.length + ' user-path cases passed. Evidence: ' + output)
