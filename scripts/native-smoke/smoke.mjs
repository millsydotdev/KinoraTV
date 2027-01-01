// Native end-to-end checks (Gate D8). One app launch per phase; see README.md.
// Usage (via run.sh): node smoke.mjs <binary> <phase> <dev|release>
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { guideProofExpression, readFixtureStart } from './guide-profile-proof.mjs'
import { readCaptionRaster } from './caption-raster.mjs'
import { serialize091PreWakeReceipt } from './diagnostic-receipts.mjs'
import { nativeControlActionableSource, sourceRefreshPreferenceReceiptSource } from './control-readiness.mjs'
import { initialPlaybackProbeScript, volumePlanScript, volumePointerReadyScript, volumeFocusedScript, volumeReceiptScript } from './initial-playback-trace.mjs'
import { actuateCurrentSettingsSearch, nativeSearchPointerBrowserScripts } from './settings-search-pointer.mjs'
import { measureGuideScroll, evaluateGuideMemory, evaluateMemoryBudget, evaluateScrollBudget, readPerformanceBudget, summarizeProcessSamples } from './performance-budget.mjs'
import { evaluateHevcFixture } from './format-evidence.mjs'
import { evaluateVideoQualitySample } from './video-quality-evidence.mjs'
import { runSleepOwnerHandoff091 } from './sleep-owner-handoff-091.mjs'
import { installHevcFrameProbe } from './hevc-frame-probe.mjs'
import { identifyNativeBinary } from './native-binary-identity.mjs'
import { readOwnedProcessTree } from './owned-process-tree.mjs'
const [, , app, phase, kind] = process.argv
const historyWitness = process.env.KINORA_NATIVE_FRESH_HISTORY ?? 'real'
if (!['real', 'legacy-probe'].includes(historyWitness) || (historyWitness === 'legacy-probe' && phase !== 'fresh')) {
  console.error('KINORA_NATIVE_FRESH_HISTORY must be real, or legacy-probe with fresh.')
  process.exit(2)
}
const phases = new Set([
  'fresh', 'soak', 'formats', 'playback', 'guide', 'bigplaylist', 'associate', 'release-perf', 'perf',
  'staging-fixture',
  'discovery', 'restart', 'offline', 'offline-all', 'fullscreen', 'removeguide', 'removal', 'dst',
  'migration', 'future', 'corrupt', 'release', 'release-restart', 'recovery', 'guide-edge',
  'guide-errors', 'realguide', 'discovery-more', 'discovery-stale-offline', 'perms', 'release-player',
  'release-offline', 'release-removal', 'external-link',
  'settings-storage',
  'input-ownership',
  'dvr', 'dvr-075', 'sleep-night-091', 'sleep-owner-handoff-091', 'reader-258', 'podcast-credit-251', 'podcast-seek-250',
  'download-090-start', 'download-090-resume', 'download-090-offline',
  'source-file-239-add', 'source-file-239-remove', 'source-file-239-cold',
])
if (!phases.has(phase) || !['dev', 'release', 'staging'].includes(kind) ||
    (phase === 'staging-fixture') !== (kind === 'staging') ||
    (phase==='podcast-seek-250'||phase==='reader-258')&&kind!=='dev') {
  console.error('Unsupported native smoke phase or build kind: %s (%s)', phase, kind)
  console.error('Supported phases: %s', [...phases].join(', '))
  process.exit(2)
}
if (app === '--check-phase') process.exit(0)
if (phase === 'staging-fixture') {
  assert.equal(process.env.KINORA_051_DISPOSABLE, '1', 'Explicit disposable staging fixture admission required')
  assert.equal(process.env.KINORA_NATIVE_APP_LOG_CAPTURE, '1', 'Native stdout/stderr capture wrapper required')
  assert.match(process.env.KINORA_051_STAGE_BINARY_SHA256 ?? '', /^[a-f0-9]{64}$/)
  const root = fs.realpathSync(process.env.KINORA_SMOKE_DIR)
  const owner = path.join(root, 'env-ci-staging-fixture')
  assert.equal(fs.realpathSync(process.env.XDG_DATA_HOME), path.join(owner, 'data'))
  assert.equal(fs.realpathSync(process.env.XDG_CACHE_HOME), path.join(owner, 'cache'))
  assert.equal(fs.realpathSync(process.env.XDG_CONFIG_HOME), path.join(owner, 'config'))
  assert.equal(fs.realpathSync(process.env.KINORA_NATIVE_APP_LOG_DIR), owner)
  assert.deepEqual(fs.readdirSync(path.join(owner, 'data')), [], 'Staging fixture requires a fresh isolated data owner')
  const fixture = path.join(root, 'fx')
  assert.equal(fs.realpathSync(fixture), fixture)
  for (const relative of ['channels.m3u', 'master.m3u8', 'hls/index.m3u8']) {
    assert.ok(fs.lstatSync(path.join(fixture, relative)).isFile(), 'Authored staging playback fixture is required')
  }
}
if (phase === 'podcast-seek-250') {
  assert.equal(kind,'dev')
  assert.equal(process.env.KINORA_250_DISPOSABLE,'1','Explicit disposable native manual seek admission required')
  assert.equal(process.env.KINORA_251_FIXTURE_MODE,'generated-ci','Exact generated native AAC fixture required')
  const root=fs.realpathSync(process.env.KINORA_SMOKE_DIR)
  const base=path.join(root,'env-ci-podcast-seek-250')
  for(const [variable,leaf] of [['XDG_DATA_HOME','data'],['XDG_CACHE_HOME','cache'],['XDG_CONFIG_HOME','config']]){
    const directory=path.join(base,leaf)
    assert.equal(fs.realpathSync(process.env[variable]),directory)
    assert.deepEqual(fs.readdirSync(directory),[],'Native manual seek requires a fresh disposable owner root')
  }
}
if (phase === 'reader-258') {
  assert.equal(kind,'dev')
  assert.equal(process.env.KINORA_258_DISPOSABLE,'1','Explicit fresh Reader native admission required')
  const root=fs.realpathSync(process.env.KINORA_SMOKE_DIR)
  const base=path.join(root,'env-ci-reader-258')
  for(const [variable,leaf] of [['XDG_DATA_HOME','data'],['XDG_CACHE_HOME','cache'],['XDG_CONFIG_HOME','config']]){
    const directory=path.join(base,leaf)
    assert.equal(fs.realpathSync(process.env[variable]),directory)
    assert.deepEqual(fs.readdirSync(directory),[],'Reader phase requires a fresh disposable owner root')
  }
}
if (phase.startsWith('source-file-239-')) {
  assert.equal(kind,'dev')
  assert.equal(process.env.KINORA_239_DISPOSABLE,'1')
  const root=fs.realpathSync(process.env.KINORA_SMOKE_DIR)
  assert.equal(fs.realpathSync(process.env.XDG_DATA_HOME),path.join(root,'env-source-file-239','data'))
  assert.equal(fs.realpathSync(process.env.XDG_CACHE_HOME),path.join(root,'env-source-file-239','cache'))
  assert.equal(fs.realpathSync(process.env.XDG_CONFIG_HOME),path.join(root,'env-source-file-239','config'))
  if(phase==='source-file-239-add')assert.deepEqual(fs.readdirSync(process.env.XDG_DATA_HOME),[],'Fresh disposable source fixture required')
}
const W = 'http://127.0.0.1:4444'
const STORE = `${process.env.XDG_DATA_HOME}/io.github.millsydotdev.kinora/sources`
const FX = `${process.env.KINORA_SMOKE_DIR ?? '/tmp/kinora-smoke'}/fx`
const SETTINGS_MEDIA_PATH = `${process.env.KINORA_SMOKE_DIR ?? '/tmp/kinora-smoke'}/disposable media/${'nested-library/'.repeat(8)}Films`
let playback076 = null
if (phase === 'playback') {
  // Use only the ffmpeg-authored disposable MP4 fixture generated by
  // make-fixtures.sh. Seed a local library in the CI-owned XDG data root so
  // this phase can exercise the supported scan and local playback UI.
  const folder = path.join(FX, 'playback-local-076')
  const file = path.join(folder, 'Fixture Local VOD.mp4')
  const librariesPath = path.join(STORE, 'local_libraries.json')
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 })
  fs.copyFileSync(path.join(FX, 'progressive.mp4'), file)
  fs.mkdirSync(STORE, { recursive: true, mode: 0o700 })
  const libraries = fs.existsSync(librariesPath) ? JSON.parse(fs.readFileSync(librariesPath, 'utf8')) : []
  assert.ok(Array.isArray(libraries), 'Disposable local library manifest must be an array')
  assert.ok(!libraries.some(row => row.id === 'native_playback_local_076'), 'Local VOD fixture owner must be unique')
  libraries.push({ id: 'native_playback_local_076', name: 'Native Playback 076', mediaType: 'movies',
    folders: [folder], lastScannedAt: null, autoScan: false, scanIntervalHours: 6 })
  fs.writeFileSync(librariesPath, JSON.stringify(libraries), { mode: 0o600 })
  playback076 = { folder, file }
}
if (phase === 'settings-storage') {
  fs.mkdirSync(SETTINGS_MEDIA_PATH, { recursive: true })
  fs.mkdirSync(STORE, { recursive: true })
  fs.writeFileSync(`${STORE}/local_libraries.json`, JSON.stringify([{
    id: 'library_settings_smoke',
    name: 'Disposable long path',
    mediaType: 'movies',
    folders: [SETTINGS_MEDIA_PATH],
    lastScannedAt: null,
    autoScan: false,
    scanIntervalHours: 6,
  }]))
}
// A dedicated fresh native owner for the exact DVR schedule/rollback operator.
// This phase cannot run against a retained or ordinary app data directory.
let dvr075 = null
if (phase === 'dvr-075') {
  assert.equal(kind, 'dev')
  assert.equal(process.env.KINORA_DVR_075_DISPOSABLE, '1', 'Explicit disposable DVR operator admission required')
  const root = fs.realpathSync(process.env.KINORA_SMOKE_DIR)
  const data = path.join(root, 'env-ci-dvr-075', 'data')
  assert.equal(fs.realpathSync(process.env.XDG_DATA_HOME), data)
  assert.deepEqual(fs.readdirSync(data), [], 'DVR phase requires a fresh data root')
  const fx = path.join(root, 'fx')
  assert.equal(fs.realpathSync(fx), fx)
  const appData = path.join(data, 'io.github.millsydotdev.kinora')
  const dir = path.join(appData, 'dvr'), storage = path.join(dir, 'recordings')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  fs.mkdirSync(storage, { mode: 0o700 })
  const quota = 64 * 1024 * 1024
  const config = {storagePath: storage, maxStorageBytes: quota, minFreeDiskSpaceBytes: 1024 * 1024,
    defaultPaddingStartMins: 1, defaultPaddingEndMins: 1, retentionDays: 30, autoDeleteUnprotected: true, timeshiftBufferMins: 60}
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(config), { flag: 'wx', mode: 0o600 })
  const now = Math.floor(Date.now()/60000)*60
  const programmes = [
    {title:'Authored DVR Past', start:now-600, end:now-300},
    {title:'Authored DVR Current', start:now-300, end:now+1200},
    {title:'Authored DVR First', start:now+1200, end:now+1380},
    {title:'Authored DVR Second', start:now+1380, end:now+1560},
  ]
  const xmlTime = n => new Date(n*1000).toISOString().replace(/[-:T]/g,'').slice(0,14)+' +0000'
  const xml = '<tv><channel id="fx.hls"><display-name>Fixture Live DVR</display-name></channel>'+programmes.map(p=>
    `<programme start="${xmlTime(p.start)}" stop="${xmlTime(p.end)}" channel="fx.hls"><title>${p.title}</title><desc>Authored DVR acceptance programme.</desc></programme>`).join('')+'</tv>'
  fs.writeFileSync(path.join(fx,'dvr-075.xml'),xml,{flag:'wx',mode:0o600})
  dvr075={dir,storage,config,programmes,xmlSha:createHash('sha256').update(xml).digest('hex')}
}
const results = []
const cspBeforeReload = []
const isProfiling = phase === 'perf' || phase === 'release-perf'
const nativeBinaryIdentity = await identifyNativeBinary(app)
if (phase === 'staging-fixture') {
  assert.equal(nativeBinaryIdentity.sha256, process.env.KINORA_051_STAGE_BINARY_SHA256, 'Exact extracted staging binary hash required')
  assert.equal(path.basename(nativeBinaryIdentity.path), 'kinora-staging', 'Exact staging package executable required')
}
const launcherIdentity = {
  pid: Number(process.env.KINORA_NATIVE_DRIVER_PID),
  startTimeTicks: Number(process.env.KINORA_NATIVE_DRIVER_STARTTIME),
}
let measuredAppRoot = null
const guideOrigin = isProfiling ? await readFixtureStart(fs.createReadStream(`${FX}/guide-big.xml.gz`)) : null
const guideProof = {}
const profileStartedAt = new Date().toISOString()
const profileStarted = Date.now()
const profileSamples = []
const profileTrace = `${process.env.KINORA_SMOKE_DIR ?? '/tmp/kinora-smoke'}/profile-${kind}-${Date.now()}.json`
const ok = (name, pass, detail = '') => { results.push(pass); console.log(`${pass ? 'PASS' : 'FAIL'}  [${kind}:${phase}] ${name}${detail ? '  ' + String(detail).slice(0, 220) : ''}`) }
const note = (name, value) => console.log(`NOTE  [${kind}:${phase}] ${name}: ${value}`)
const {createWebDriverTransport,WebDriverTransportError}=await import('./webdriver-transport.mjs')
const driverTransport=createWebDriverTransport(W)
const wd=driverTransport.wd
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const launchApp = process.env.KINORA_NATIVE_APP_LAUNCH ?? app
const s = await wd('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'wry', 'tauri:options': { application: launchApp } } } })
const S = `/session/${s.sessionId}`
const js = (script, ...args) => wd('POST', `${S}/execute/sync`, { script, args })
const jsAsync = (script, ...args) => wd('POST', `${S}/execute/async`, { script, args })
const nav = (p) => js(`history.pushState({}, '', arguments[0]); dispatchEvent(new PopStateEvent('popstate'))`, p)
const go = async (p) => { await nav(p); await wait(700); if (isProfiling) recordProfileSample(`navigation:${p}`) }
const until = async (cond, ms = 15000) => {
  const end = Date.now() + ms
  while (end-Date.now()>200) {
    try {
      const v = await wd('POST', `${S}/execute/sync`, {script:`try { return (${cond}) } catch { return null }`,args:[]},{timeoutMs:end-Date.now()})
      if (v) return v
    } catch(error) {
      if(error instanceof WebDriverTransportError || driverTransport.isPoisoned())throw error
    }
    await wait(Math.min(200,Math.max(0,end-Date.now())))
  }
  return null
}
const clickText = (sel, t) => js(`const el = [...document.querySelectorAll(arguments[0])].find(e => e.textContent.includes(arguments[1])); if (!el) return false; el.click(); return true`, sel, t)
const clickSel = (sel) => js(`const el = document.querySelector(arguments[0]); if (!el) return false; el.click(); return true`, sel)
const pointerClickSel = async (sel) => {
  const found = await wd('POST', `${S}/element`, { using: 'css selector', value: sel })
  const id = found['element-6066-11e4-a52e-4f735466cecf'] ?? found.ELEMENT
  return wd('POST', `${S}/element/${id}/click`, {})
}
const pointerClickText = async (sel, t) => {
  const found = await wd('POST', `${S}/element`, { using: 'xpath', value: `//${sel}[contains(normalize-space(.), ${JSON.stringify(t)})]` })
  const id = found['element-6066-11e4-a52e-4f735466cecf'] ?? found.ELEMENT
  return wd('POST', `${S}/element/${id}/click`, {})
}
// Client rects can include closed disclosure descendants; WebKit may not
// expose all CSS transitions via getAnimations. Require stable real hit geometry.
const nativeControlState = (selector,options={}) => js(`const options=arguments[1],nodes=[...document.querySelectorAll(arguments[0])],e=nodes.length===1?nodes[0]:null;
  if(!e)return {count:nodes.length,ready:false,drawer:document.querySelector('.player-drawer')?.dataset.playerDrawer??null,controlsHidden:document.querySelector('.player')?.classList.contains('controls-hidden')};
  const r=e.getBoundingClientRect(),x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2);
  const hit=x>=0&&y>=0&&x<innerWidth&&y<innerHeight?document.elementFromPoint(x,y):null;
  const closed=e.closest('details:not([open])');
  const collapsed=!!closed&&!(e.matches('summary')&&e.parentElement===closed&&closed.querySelector(':scope > summary')===e);
  const ancestors=[],scrollParents=[],clips=[];let visible=!collapsed,busy=false;
  const routeMatches=!options.route||location.pathname+location.search===options.route;
  const textMatches=!options.text||(e.querySelector('.collapsible-title')?.textContent.trim()??e.textContent.trim())===options.text;
  const ownerCardMatches=!options.ownerCardText||e.closest('.local-library-card')?.querySelector('h3.lib-name')?.textContent.trim()===options.ownerCardText;
  const body=e.closest('.collapsible-body-content'),grid=body?.closest('.collapsible-body-grid');
  const disclosure=options.fullHit&&grid?{open:grid.classList.contains('is-open'),height:body.clientHeight,contentHeight:body.scrollHeight,gridRows:getComputedStyle(grid).gridTemplateRows}:null;
  if(disclosure&&(!disclosure.open||disclosure.height+1<disclosure.contentHeight))busy=true;
  for(let n=e;n instanceof HTMLElement;n=n.parentElement){const cs=getComputedStyle(n);
    if(cs.display==='none'||cs.visibility==='hidden'||Number(cs.opacity)<=0.01)visible=false;
    if((n.matches('.player-bottom,.player-drawer,.audio-now-playing-overlay')||options.fullHit&&n.matches('.collapsible-body-grid,.collapsible-body-content'))&&n.getAnimations?.().some(a=>a.playState==='running'||a.pending))busy=true;
    if(options.fullHit&&n!==e&&n!==document.scrollingElement){
      const clipX=/^(hidden|clip|auto|scroll|overlay)$/.test(cs.overflowX),clipY=/^(hidden|clip|auto|scroll|overlay)$/.test(cs.overflowY);
      if(clipX||clipY){const p=n.getBoundingClientRect(),left=p.left+n.clientLeft,top=p.top+n.clientTop,right=left+n.clientWidth,bottom=top+n.clientHeight;
        clips.push({tag:n.tagName,class:n.className,left,top,right,bottom,contained:(!clipX||r.left>=left-1&&r.right<=right+1)&&(!clipY||r.top>=top-1&&r.bottom<=bottom+1)})}
    }
    if(n.matches('.player-bottom,.player-drawer,.player,.audio-now-playing-overlay,details'))ancestors.push({class:n.className,opacity:cs.opacity,pointerEvents:cs.pointerEvents,transform:cs.transform});
    if(n!==e&&(n===document.scrollingElement||/^(auto|scroll|overlay)$/.test(cs.overflowY)||/^(auto|scroll|overlay)$/.test(cs.overflowX))&&(n.scrollHeight>n.clientHeight+1||n.scrollWidth>n.clientWidth+1)){
      const p=n.getBoundingClientRect();scrollParents.push({class:n.className,tag:n.tagName,top:p.top,bottom:p.bottom,scrollTop:n.scrollTop,scrollLeft:n.scrollLeft,clientHeight:n.clientHeight,scrollHeight:n.scrollHeight})}}
  const inViewport=r.width>0&&r.height>0&&r.left>=0&&r.top>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1;
  const native076Link=typeof options.native076Href==='string'&&options.route==='/library?tab=local'&&routeMatches&&
    e.matches('a[href]')&&e.getAttribute('href')===options.native076Href&&
    ((options.native076Href==='/sources?section=local-folders'&&e.textContent.trim()==='Manage local folders in Sources')||
      (options.native076Href.startsWith('/watch/')&&e.getAttribute('title')==='Play Fixture Local VOD'&&e.closest('.local-movie-card')?.querySelector('.movie-title')?.textContent.trim()==='Fixture Local VOD'))&&
    e.getAttribute('aria-disabled')!=='true'&&!e.closest('[inert],[hidden],[aria-hidden="true"]');
  const actionable=(${nativeControlActionableSource})(e,options)||native076Link;
  const hitOwned=!!hit&&(hit===e||e.contains(hit));
  // For an expanded Settings disclosure, the target's full box must
  // fit its clipping ancestors, not merely have a positive layout rect.
  const hits=options.fullHit?[.15,.5,.85].flatMap(rx=>[.15,.5,.85].map(ry=>{const px=Math.round(r.left+r.width*rx),py=Math.round(r.top+r.height*ry),h=document.elementFromPoint(px,py);return {x:px,y:py,owned:!!h&&(h===e||e.contains(h)),tag:h?.tagName??null}})):[];
  const fullyHit=!options.fullHit||clips.every(c=>c.contained)&&hits.every(h=>h.owned);
  const ready=inViewport&&visible&&!busy&&actionable&&hitOwned&&fullyHit&&routeMatches&&textMatches&&ownerCardMatches;
  return {count:nodes.length,ready,inViewport,collapsed,actionable,hitOwned,fullyHit,routeMatches,textMatches,ownerCardMatches,disclosure,clips,hits,scrollParents,point:{x,y},rect:{left:r.left,top:r.top,width:r.width,height:r.height},hit:hit?{tag:hit.tagName,role:hit.getAttribute('role'),testId:hit.getAttribute('data-testid')}:null,busy,visible,ancestors,drawer:document.querySelector('.player-drawer')?.dataset.playerDrawer??null,controlsHidden:document.querySelector('.player')?.classList.contains('controls-hidden')}`,selector,options)
const clickStableNative = async (selector,label,{scroll=false,...options}={}) => {
  const deadline=Date.now()+10000
  let actual=null,prior=null,stable=0,scrolled=false
  try {
    while(Date.now()<deadline){
      actual=await nativeControlState(selector,options)
      if(scroll&&!scrolled&&actual.count===1&&actual.visible&&!actual.collapsed&&actual.actionable&&!actual.ready&&!actual.busy&&actual.scrollParents?.length){
        // A control may be in the browser viewport yet clipped by its own pane
        // or behind a sticky header. Center the real scrollable content, not
        // the overlay/header, and still require an exact stable hit below.
        const before=actual.scrollParents
        assert(await js(`const rows=[...document.querySelectorAll(arguments[0])],e=rows.length===1?rows[0]:null;if(!e)return false;e.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});return true`,selector),'Actual scroll target disappeared')
        scrolled=true;stable=0;prior=null;await wait(100)
        const after=await nativeControlState(selector,options)
        const moved=before.some((row,index)=>row.class===after.scrollParents?.[index]?.class&&row.tag===after.scrollParents[index].tag&&(row.scrollTop!==after.scrollParents[index].scrollTop||row.scrollLeft!==after.scrollParents[index].scrollLeft))
        note('actual native pane scroll '+label,JSON.stringify({before,after:after.scrollParents,moved,hitOwned:after.hitOwned}))
        continue
      }
      const geometry=actual.ready&&prior?.ready&&['left','top','width','height'].every(key=>Math.abs(actual.rect[key]-prior.rect[key])<=.25)
      const transforms=geometry&&JSON.stringify(actual.ancestors)===JSON.stringify(prior.ancestors)
        &&(!options.fullHit||JSON.stringify(actual.disclosure)===JSON.stringify(prior.disclosure)&&JSON.stringify(actual.clips)===JSON.stringify(prior.clips))
      stable=actual.ready?(transforms?stable+1:1):0;prior=actual
      if(stable>=3)break
      await wait(100)
    }
    note('actual settled native control '+label,JSON.stringify(actual))
    assert.ok(actual?.ready&&stable>=3,'Actual '+label+' control never settled in a hit-testable position')
    const point=actual.point
    if(options.fullHit){
      // Real native hover can itself change layout. Recheck the exact
      // admitted point before the real down/up; do not let element-click
      // scroll an already-qualified control behind its disclosure.
      await wd('POST',`${S}/actions`,{actions:[{type:'pointer',id:'native-control-mouse',parameters:{pointerType:'mouse'},actions:[{type:'pointerMove',duration:80,origin:'viewport',x:point.x,y:point.y}]}]})
      const hovered=await nativeControlState(selector,options)
      assert.ok(hovered.ready&&hovered.point.x===point.x&&hovered.point.y===point.y,'Actual '+label+' lost its fully hit-testable position after native hover')
    }
    assert(await js(`const rows=[...document.querySelectorAll(arguments[0])],e=rows.length===1?rows[0]:null,p=arguments[1],options=arguments[2],hit=document.elementFromPoint(p.x,p.y);
      if(!e||!hit||!(hit===e||e.contains(hit))||
         (options.ownerCardText&&e.closest('.local-library-card')?.querySelector('h3.lib-name')?.textContent.trim()!==options.ownerCardText)||
         (options.route&&location.pathname+location.search!==options.route)||
         (options.native076Href&&(e.getAttribute('href')!==options.native076Href||e.getAttribute('aria-disabled')==='true'||e.closest('[inert],[hidden],[aria-hidden="true"]'))))return false;
      window.__NativeClickProbe?.controller.abort();const controller=new AbortController(),probe={controller,count:0,expected:e};window.__NativeClickProbe=probe;
      e.addEventListener('click',event=>{if(event.isTrusted&&(event.target===e||e.contains(event.target)))probe.count++},{capture:true,signal:controller.signal});
      return true`,selector,point,options),'Exact native control moved before pointer interaction')
    await wd('POST',`${S}/actions`,{actions:[{type:'pointer',id:'native-control-mouse',parameters:{pointerType:'mouse'},actions:[...(!options.fullHit?[{type:'pointerMove',duration:80,origin:'viewport',x:point.x,y:point.y}]:[]),{type:'pointerDown',button:0},{type:'pointerUp',button:0}]}]})
    assert.equal(await js('return window.__NativeClickProbe?.count??0'),1,'Actual '+label+' did not receive exactly one trusted pointer click')
  }catch(error){
    try{note('actual native control failure '+label,JSON.stringify(await nativeControlState(selector,options)))}catch(diagnosticError){note('actual native control diagnostic unavailable '+label,diagnosticError?.name??'Error')}
    try{await capture(label+'-failure.png')}catch(screenshotError){note('actual native control screenshot unavailable '+label,screenshotError?.name??'Error')}
    throw error
  }finally{await js('window.__NativeClickProbe?.controller.abort();delete window.__NativeClickProbe;return true').catch(()=>{})}
}
const capture = async (name) => {
  const dir = `${process.env.KINORA_SMOKE_DIR ?? '/tmp/kinora-smoke'}/screenshots`
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(`${dir}/${name}`, Buffer.from(await wd('GET', `${S}/screenshot`), 'base64'))
  return `${dir}/${name}`
}
const setValue = (sel, v) => js(`const i = document.querySelector(arguments[0]); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(i), 'value').set.call(i, arguments[1]); i.dispatchEvent(new Event('input', { bubbles: true })); return true`, sel, v)
const text = () => js('return document.body.innerText')
const pill = (name) => js(`return [...document.querySelectorAll('.source-row')].find(r => r.querySelector('strong')?.textContent.includes(arguments[0]))?.querySelector('.pill')?.textContent ?? ''`, name)
const processOwnershipSnapshot = () => {
  const snapshot = readOwnedProcessTree({
    launcher: launcherIdentity,
    executablePath: nativeBinaryIdentity.path,
    expectedAppRoot: isProfiling || phase === 'soak' ? measuredAppRoot : null,
  })
  if (snapshot.status === 'owned' && (isProfiling || phase === 'soak') && !measuredAppRoot) {
    measuredAppRoot = { pid: snapshot.root.pid, startTimeTicks: snapshot.root.startTimeTicks }
  }
  return snapshot
}
const rssSnapshot = () => {
  const ownership = processOwnershipSnapshot()
  return ownership.status === 'owned' ? ownership.processes : []
}
const rss = () => {
  const ownership = processOwnershipSnapshot()
  return ownership.status === 'owned'
    ? ownership.processes.map(({ process, rssBytes }) => `${process} ${Math.round(rssBytes / 1048576)} MB`).join(', ') || 'unavailable'
    : `unavailable (${ownership.reason})`
}
const rssSummary = summarizeProcessSamples
const processOwnershipFailures = (samples) => samples.flatMap((sample) => sample.processOwnership?.status === 'owned'
  ? []
  : [`process ownership unavailable at ${sample.label ?? `${sample.elapsedSeconds ?? 0}s`}: ${sample.processOwnership?.reason ?? 'no receipt'}`])
const recordProfileSample = (label) => {
  const ownership = processOwnershipSnapshot()
  const sample = { label, elapsedSeconds: Math.round((Date.now() - profileStarted) / 1000), processOwnership: ownership, processes: ownership.status === 'owned' ? ownership.processes : [] }
  profileSamples.push(sample)
  fs.writeFileSync(profileTrace, JSON.stringify({
    startedAt: profileStartedAt,
    nativeBinaryIdentity,
    environment: { platform: process.platform, release: os.release(), architecture: os.arch(), cpu: os.cpus()[0]?.model ?? 'unknown' },
    guideProof,
    samples: profileSamples,
    memoryByProcess: rssSummary(profileSamples),
  }, null, 2))
  return sample
}
assert.deepEqual(rssSummary([{ processes: [{ process: 'kinora', rssBytes: 100, fdCount: 2, threadCount: 1 }] }, { processes: [{ process: 'kinora', rssBytes: 140, fdCount: 3, threadCount: 2 }] }]).kinora, {
  baselineBytes: 100, peakBytes: 140, finalBytes: 140, growthBytes: 40,
  peakFileDescriptors: 3, finalFileDescriptors: 3, peakThreads: 2, finalThreads: 2,
})
/** Runs `action` in the page and returns ms until `ready` is true (checked every frame), or -1 after 60 s. */
const timed = (action, ready) => jsAsync(`const done = arguments[arguments.length - 1]; const t0 = performance.now();
  (${action})(); const check = () => { let r = false; try { r = (${ready})() } catch {} if (r) done(Math.round(performance.now() - t0)); else if (performance.now() - t0 > 60000) done(-1); else requestAnimationFrame(check) }; requestAnimationFrame(check)`)
/** Scrolls an element for ~2 s and reports frame times plus actual distance scrolled. */
const scrollFrames = (sel, dx, dy) => jsAsync(
  `(${measureGuideScroll})(document.querySelector(arguments[0]), arguments[1], arguments[2], arguments[arguments.length - 1])`,
  sel, dx, dy,
)
const fileInput = (name, content, b64 = false) => js(`const data = arguments[2] ? Uint8Array.from(atob(arguments[1]), c => c.charCodeAt(0)) : arguments[1];
  const dt = new DataTransfer(); dt.items.add(new File([data], arguments[0])); const i = document.querySelector('input[type=file]'); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })); return true`, name, content, b64)
const addUrl = async (url, name, opts = {}) => {
  await go('/sources') // a fresh Add Source page, never one left over from the previous step
  await go('/sources/add')
  if (opts.guide) { await clickText('button', 'XMLTV Guide'); await wait(200) }
  await setValue('input[type=url]', url)
  await clickText('button', 'Scan & Validate')
  const r = await until(`document.querySelector('.validate-status.is-ok')?.textContent || document.querySelector('.field-error')?.textContent`, opts.wait ?? 30000)
  if (r && /read/.test(r) && name) {
    await setValue('.add-form input.input', name)
    await clickText('button', 'Continue'); await wait(300)
    await clickText('.add-actions button', 'Add Source'); await wait(1000)
  }
  return r
}
const watch = async (name, beforeRoute) => {
  const aes=name==='Fixture AES'&&phase==='playback'
  if(aes)note('AES stage','navigate catalogue begin')
  await go('/live?view=channels')
  if(aes)note('AES stage','catalogue arrived, locate fixture begin')
  const href = await until(`[...document.querySelectorAll('a.channel-card-primary')].find(a => a.textContent.includes(${JSON.stringify(name)}))?.getAttribute('href')`)
  const id = typeof href==='string' ? new URLSearchParams(href.split('?')[1]).get('channel') : null
  if(typeof id!=='string'||id.length===0)throw new Error('Expected channel identity did not resolve')
  const route=`/watch/${encodeURIComponent('channel:' + id)}`
  if(aes)note('AES stage','fixture identity resolved, navigate watch begin')
  if(beforeRoute)await beforeRoute(route,id)
  await go(route)
  if(aes){
    const owner=await until(`location.pathname===${JSON.stringify(route)}&&document.querySelector('.player-heading-identity h1')?.textContent?.trim()==='Fixture AES'&&document.querySelector('video.player-video')?.getAttribute('aria-label')==='Fixture AES video'`)
    if(!owner)throw new Error('AES exact watch route and video owner did not resolve')
    note('AES stage','exact watch owner arrived')
  }
  return id
}
const pressEscape = () => wd('POST', `${S}/actions`, { actions: [{ type: 'key', id: 'keyboard', actions: [{ type: 'keyDown', value: '\uE00C' }, { type: 'keyUp', value: '\uE00C' }] }] })
const pressKey = (value) => wd('POST', `${S}/actions`, { actions: [{ type: 'key', id: 'keyboard', actions: [{ type: 'keyDown', value }, { type: 'keyUp', value }] }] })
const escapePlayer = async () => {
  for (let i = 0; i < 4; i++) {
    if (await js(`return !location.pathname.startsWith('/watch')`)) return true
    await pressEscape(); await wait(350)
  }
  return js(`return !location.pathname.startsWith('/watch')`)
}
const playing = (ms = 25000, past = 1.5) => until(`(() => { const v = document.querySelector('video.player-video'); return v && !v.paused && v.currentTime > ${past} ? v.currentTime.toFixed(2) : null })()`, ms)
const status = () => js(`return document.querySelector('.player-status')?.textContent ?? ''`)
const noSecrets = async () => {
  const html = await js('return document.documentElement.outerHTML')
  const found = ['PLAYLISTTOKEN', 'STREAMTOKEN', 'KEYTOKEN', 'ICONTOKEN', 'GUIDETOKEN', 'PROFILETOKEN', 'KINORA_STAGING_FIXTURE_SECRET_051', '127.0.0.1', 'test-streams.mux.dev'].filter((x) => html.includes(x))
  ok('no tokens or upstream addresses in the page', found.length === 0, found.join(','))
}
const S1 = 'http://127.0.0.1:18765'

try {
  await wd('POST', `${S}/window/rect`, { width: 1600, height: 960 }).catch(() => {})
  await wd('POST', `${S}/timeouts`, { script: 120000 }).catch(() => {})
  const ready = await until(`location.href !== 'about:blank' && document.querySelector('.sidebar, .setup')`, 30000)
  ok('app starts', !!ready)
  await js(`window.__csp = window.__csp || []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI))`).catch(() => {})

  if (phase === 'staging-fixture') {
    const info = await jsAsync("const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke('app_info').then(done,error=>done({failure:String(error)}))")
    const expectedData = path.join(fs.realpathSync(process.env.XDG_DATA_HOME), 'io.github.millsydotdev.kinora.staging')
    assert.equal(info.name, 'Kinora Staging')
    assert.equal(info.version, JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')).version)
    assert.equal(info.profile, 'release')
    assert.equal(info.commitHash, process.env.KINORA_051_EXPECTED_SHA.slice(0, 8))
    assert.equal(path.resolve(info.dataDir), expectedData)
    assert.equal(fs.realpathSync(info.dataDir), info.dataDir)
    const sentinelUrl = `${S1}/channels.m3u?token=KINORA_STAGING_FIXTURE_SECRET_051`
    const added = await addUrl(sentinelUrl, 'Authored staging fixture')
    ok('staging package reads and saves the authored synthetic source', /Playlist read: 6 channels/.test(added ?? ''))
    await go('/live?view=channels')
    const channelVisible = await until(`[...document.querySelectorAll('.channel-wordmark')].some(e=>e.textContent.trim()==='Fixture HLS')`)
    ok('staging package browses the authored source channel', !!channelVisible)
    await watch('Fixture HLS')
    const firstPlaybackTime = Number(await playing(30000, 1.5))
    await wait(1500)
    const advancing = await js("const v=document.querySelector('video.player-video');return v&&!v.paused?{currentTime:v.currentTime,readyState:v.readyState}:null")
    ok('staging package advances actual synthetic HLS playback', Number.isFinite(firstPlaybackTime) && advancing?.readyState >= 2 && advancing.currentTime > firstPlaybackTime + 0.5, advancing ? `readyState=${advancing.readyState}` : 'player not active')
    await noSecrets()
    ok('staging app identity and isolated data owner match the extracted package', info.name === 'Kinora Staging' && info.dataDir === expectedData)
  }

  if (phase === 'fresh') {
    await js(`window.__keyboardErrors = []; window.addEventListener('error', e => window.__keyboardErrors.push(e.message))`)
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }))`)
    ok('global keyboard handler accepts window targets', (await js(`return window.__keyboardErrors.length`)) === 0)
    await go('/live?view=channels')
    ok('first run shows nothing fictional', !(await text()).includes('Northlight One'))
    await go('/settings/appearance'); await clickText('.settings-theme-option-card', 'Light'); await wait(300)
    ok('theme set to Light', (await js('return document.documentElement.dataset.theme')) === 'light')
    // Search is an actual user navigation: no synthetic input event or
    // direct dashboard route is used to admit either requested setting.
    // Check real native receipts without printing the private path or raw IPC.
    const settingsSearch = '.settings-nav-col input[aria-label="Find a setting"]'
    const prefsBeforeSearch = await js(`return JSON.stringify(window.__kinora_store?.prefs)`)
    assert.ok(typeof prefsBeforeSearch==='string'&&JSON.parse(prefsBeforeSearch)?.themeMode,'A real active profile preference receipt is required')
    async function nativeSettingSearchFailure(label, stage, probeName) {
      try {
        const actual=await js(`const selector=arguments[0],label=arguments[1],probeName=arguments[2],rows=[...document.querySelectorAll(selector)],e=rows.length===1?rows[0]:null,r=e?.getBoundingClientRect(),active=document.activeElement,results=[...document.querySelectorAll('.settings-nav-col .settings-search-result')],api=window.__kinora_dev_platform_mode_receipt_probe,probe=probeName?window[probeName]:null,owner=document.querySelector('[data-settings-awaiting]');const hit=r?document.elementFromPoint(r.left+r.width/2,r.top+r.height/2):null;return {route:location.pathname+location.search,count:rows.length,active:{id:active?.id||null,tag:active?.tagName||null,search:active===e},exactEmpty:e?.value==='',exactLabel:e?.value===label,valueLength:e?.value?.length??null,expanded:e?.getAttribute('aria-expanded')??null,resultCount:results.length,firstExact:results[0]?.getAttribute('aria-label')===label,selectedExact:results.find(x=>x.id===e?.getAttribute('aria-activedescendant'))?.getAttribute('aria-label')===label,inert:!!e?.closest('[inert]'),hitOwned:!!e&&!!hit&&(hit===e||e.contains(hit)),hitTag:hit?.tagName??null,rect:r?{left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}:null,viewport:{width:innerWidth,height:innerHeight},probe:api&&Number.isInteger(probe?.id)?api.status(probe.id):null,pending:owner?.getAttribute('data-settings-awaiting')??null,pendingFocused:!!owner&&active===owner,nav:document.querySelector('.settings-nav-col')?getComputedStyle(document.querySelector('.settings-nav-col')).position:null,scrollY}`,settingsSearch,label,probeName??null)
        note('native Settings search failure '+stage,JSON.stringify({label,actual}))
      } catch (diagnosticError) { note('native Settings diagnostic unavailable',diagnosticError?.name??'Error') }
      try { await capture('settings-202-'+(probeName??'search')+'-'+stage+'-failure.png') }
      catch (screenshotError) { note('native Settings screenshot unavailable',screenshotError?.name??'Error') }
    }
    async function clickCurrentSettingsSearch() {
      // A Settings route may remount the input while WebDriver's element ID
      // is still in flight. Qualify the exact live DOM node across frames,
      // then use a real viewport pointer and certify its trusted events.
      const route=await js('return location.pathname+location.search')
      const scripts=nativeSearchPointerBrowserScripts()
      const pointer=actions=>wd('POST',`${S}/actions`,{actions:[{type:'pointer',id:'settings-search-native-mouse',parameters:{pointerType:'mouse'},actions}]})
      await actuateCurrentSettingsSearch({
        stable:duration=>jsAsync(scripts.stable,settingsSearch,route,true,duration),
        hover:point=>pointer([{type:'pointerMove',duration:80,origin:'viewport',x:point.x,y:point.y}]),
        arm:point=>js(scripts.arm,settingsSearch,route,true,point),
        press:()=>pointer([{type:'pointerDown',button:0},{type:'pointerUp',button:0}]),
        proof:()=>js(scripts.proof),
        cleanup:()=>js(scripts.cleanup),
      })
    }
    async function submitNativeSettingSearch(label, probeName) {
      let stage='input-ready'
      try {
        assert.ok(await until(`(()=>{const rows=[...document.querySelectorAll(${JSON.stringify(settingsSearch)})],e=rows.length===1?rows[0]:null,r=e?.getBoundingClientRect();if(!e||!r||e.disabled||e.closest('[inert],[hidden],[aria-hidden="true"]')||r.width<=0||r.height<=0||r.left<0||r.top<0||r.right>innerWidth+1||r.bottom>innerHeight+1)return false;const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return !!hit&&(hit===e||e.contains(hit))})()`),'Exact visible hit-testable native Settings search input')
        stage='pointer-click'
        await clickCurrentSettingsSearch()
        stage='focused-empty'
        assert.ok(await until(`(()=>{const e=document.querySelector(${JSON.stringify(settingsSearch)});return !!e&&document.activeElement===e&&e.value===''})()`),'Actual search input focused and prior submitted value cleared')
        stage='type-label'
        await wd('POST', `${S}/actions`, {actions:[{type:'key',id:'settings-search-202',actions:[...label].flatMap(value=>[{type:'keyDown',value},{type:'keyUp',value}])}]})
        stage='exact-result'
        assert.ok(await until(`document.querySelector(${JSON.stringify(settingsSearch)})?.value===${JSON.stringify(label)}&&document.activeElement===document.querySelector(${JSON.stringify(settingsSearch)})&&document.querySelector('.settings-nav-col .settings-search-result')?.getAttribute('aria-label')===${JSON.stringify(label)}`), 'Exact native setting search result and input focus')
        stage='enter'
        await pressKey('\uE007')
      } catch (error) {
        await nativeSettingSearchFailure(label,stage,probeName)
        throw error
      }
    }
    // A refused release is still a failing gate, but cleanup must never
    // replace the first actual WebDriver/DOM/receipt failure.
    async function withNativeSettingCleanup(body, cleanup, label, probeName) {
      let failed=false
      try { return await body() }
      catch (error) {
        failed=true
        await nativeSettingSearchFailure('Server TLS fingerprint',label+'-body',probeName)
        throw error
      }
      finally {
        try { await cleanup() }
        catch (cleanupError) {
          note('native Settings cleanup failure '+label,cleanupError?.name??'Error')
          await nativeSettingSearchFailure('Server TLS fingerprint',label+'-cleanup',probeName)
          if(!failed)throw cleanupError
        }
      }
    }
    async function awaitNativeSetting(label, section, id, fallback) {
      const target=fallback??id
      const expected='/settings/'+section+'?highlight='+target+(fallback?'&requested='+id:'')
      const admission=await until(`(()=>{const e=document.getElementById(${JSON.stringify(target)});if(!e||document.activeElement!==e||location.pathname+location.search!==${JSON.stringify(expected)}||e.closest('[inert]')||Boolean(document.querySelector('.settings-center-col [data-settings-requested]'))!==${Boolean(fallback)})return false;const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&r.bottom>0&&r.top<innerHeight})()`)
      if(!admission){
        // Record each actual failed predicate without raw preference values,
        // private input values, native addresses or full DOM content.
        try {
          const actual=await js(`const target=arguments[0],e=document.getElementById(target),r=e?.getBoundingClientRect(),active=document.activeElement,notice=document.querySelector('.settings-center-col [data-settings-requested]'),owner=document.querySelector('[data-settings-awaiting]'),group=e?.closest('.collapsible-section'),trigger=group?.querySelector('.collapsible-trigger');return {route:location.pathname+location.search,targetCount:[...document.querySelectorAll('[id]')].filter(x=>x.id===target).length,focused:!!e&&active===e,active:{id:active?.id||null,tag:active?.tagName||null,role:active?.getAttribute('role')||null,search:active===document.querySelector('.settings-nav-col input[aria-label="Find a setting"]')},inert:!!e?.closest('[inert]'),requested:notice?.getAttribute('data-settings-requested')??null,pending:owner?.getAttribute('data-settings-awaiting')??null,visible:!!r&&r.width>0&&r.height>0&&r.bottom>0&&r.top<innerHeight,rect:r?{left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}:null,viewport:{width:innerWidth,height:innerHeight,scrollX,scrollY},groupExpanded:trigger?.getAttribute('aria-expanded')??null,modePressed:[...document.querySelectorAll('#set-platform-operating-mode button[aria-pressed]')].map(b=>b.getAttribute('aria-pressed'))}`,target)
          note('native Settings search admission failure '+label,JSON.stringify({expected,target,actual}))
        }catch(diagnosticError){note('native Settings admission diagnostic unavailable',diagnosticError?.name??'Error')}
        try{await capture('settings-202-'+target+'-failure.png')}catch(screenshotError){note('native Settings admission screenshot unavailable',screenshotError?.name??'Error')}
      }
      assert.ok(admission, 'Native search retained exact visible focus and requested route: '+label)
    }
    async function awaitHeldNativeSetting(probeName, message) {
      const target='settings-server-fingerprint'
      const direct='/settings/data?highlight='+target
      const pending=await until(`location.pathname+location.search===${JSON.stringify(direct)}&&window.__kinora_dev_platform_mode_receipt_probe?.status(window[${JSON.stringify(probeName)}]?.id)?.state==='held'&&document.activeElement===document.querySelector('[data-settings-awaiting]')&&document.getElementById(${JSON.stringify(target)})===null`)
      if(!pending){
        try{
          const actual=await js(`const api=window.__kinora_dev_platform_mode_receipt_probe,probe=window[arguments[0]],target=arguments[1],owner=document.querySelector('[data-settings-awaiting]'),active=document.activeElement,r=owner?.getBoundingClientRect();return {route:location.pathname+location.search,probe:api&&Number.isInteger(probe?.id)?api.status(probe.id):null,pending:owner?.getAttribute('data-settings-awaiting')??null,pendingFocused:!!owner&&active===owner,active:{id:active?.id||null,tag:active?.tagName||null,role:active?.getAttribute('role')||null,search:active===document.querySelector('.settings-nav-col input[aria-label="Find a setting"]')},targetPresent:!!document.getElementById(target),requested:document.querySelector('[data-settings-requested]')?.getAttribute('data-settings-requested')??null,pendingRect:r?{left:r.left,top:r.top,width:r.width,height:r.height}:null}`,probeName,target)
          note('native Settings held receipt failure '+probeName,JSON.stringify({expected:direct,actual}))
        }catch(diagnosticError){note('native Settings held diagnostic unavailable',diagnosticError?.name??'Error')}
        try{await capture('settings-202-'+probeName+'-held-failure.png')}catch(screenshotError){note('native Settings held screenshot unavailable',screenshotError?.name??'Error')}
      }
      assert.ok(pending,message)
    }
    async function openNativeSetting(label, section, id, fallback) {
      await submitNativeSettingSearch(label)
      await awaitNativeSetting(label,section,id,fallback)
    }
    await openNativeSetting('Active data directory','about','set-active-data-directory')
    assert.ok(typeof process.env.XDG_DATA_HOME==='string'&&process.env.XDG_DATA_HOME.startsWith('/'),'Disposable native data home required')
    assert.ok(await until(`document.querySelector('#set-active-data-directory .set-control')?.textContent?.startsWith(${JSON.stringify(process.env.XDG_DATA_HOME+'/')})`),'Actual disposable data directory receipt settled')
    const exactDataDirectory=await jsAsync(`const done=arguments[arguments.length-1],home=arguments[0];window.__TAURI_INTERNALS__.invoke('app_info',{}).then(info=>{const e=document.getElementById('set-active-data-directory');done(typeof info?.dataDir==='string'&&info.dataDir.startsWith(home+'/')&&e?.querySelector('.set-control')?.textContent===info.dataDir&&e===document.activeElement)}).catch(()=>done(false))`,process.env.XDG_DATA_HOME)
    ok('native Settings search opens the actual disposable data directory without fallback', exactDataDirectory===true)
    if(exactDataDirectory===true)await capture('settings-202-native-data-directory.png')
    await openNativeSetting('Disk usage','dvr','set-disk-usage')
    assert.ok(await until(`document.querySelector('#set-disk-usage .set-control')?.textContent?.includes(' GB used')`),'Actual native disk telemetry settled')
    const diskReceipt=await jsAsync(`const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke('dvr_get_storage_info',{}).then(info=>{const e=document.getElementById('set-disk-usage'),m=e?.querySelector('.set-control')?.textContent?.match(/([0-9.]+) GB used · ([0-9.]+) GB free/);done(!!m&&Number.isFinite(info?.usedByRecordingsBytes)&&Number.isFinite(info?.availableDiskBytes)&&Number(m[1])===Number((info.usedByRecordingsBytes/1024**3).toFixed(1))&&Math.abs(Number(m[2])-info.availableDiskBytes/1024**3)<=0.15&&e===document.activeElement)}).catch(()=>done(false))`)
    ok('native Settings search opens actual DVR disk telemetry without fallback',diskReceipt===true)
    ok('native Settings search does not mutate active preferences',(await js(`return JSON.stringify(window.__kinora_store?.prefs)`))===prefsBeforeSearch)
    if(diskReceipt===true)await capture('settings-202-native-disk-usage.png')
    // Actual isolated native mode receipt, not a paired device or external
    // connection. Temporarily choose Client without an address or pairing,
    // then restore the original verified Standalone mode before other tests.
    const readIdleMode = expected => jsAsync(`const done=arguments[arguments.length-1],expected=arguments[0];window.__TAURI_INTERNALS__.invoke('get_platform_mode',{}).then(info=>done(info?.mode===expected&&info.serverUrl===null&&info.isServerActive===false&&info.trustedDevicesCount===0&&info.activeConnections===0)).catch(()=>done(false))`,expected)
    assert.equal(await readIdleMode('standalone'),true,'Fresh disposable Standalone mode only')
    await openNativeSetting('Server TLS fingerprint','data','settings-server-fingerprint','set-platform-operating-mode')
    ok('native search reaches the actual Standalone prerequisite without enabling Client',await readIdleMode('standalone')&&await js(`return document.querySelector('[data-settings-requested="settings-server-fingerprint"]')?.textContent.includes('is not currently available')===true&&document.getElementById('settings-server-fingerprint')===null`))
    await capture('settings-202-native-client-prerequisite.png')
    // Independently exercise the exact false-intent mechanism: hold a real
    // native Standalone receipt, deliver browser-generated focus() without a
    // pointer or keyboard gesture, then require the normal prerequisite.
    const privacyForFocusProbe=await wd('POST',`${S}/element`,{using:'xpath',value:'//nav[@aria-label="Settings sub navigation"]//button[contains(normalize-space(.),"Privacy & Security")]'})
    await wd('POST',`${S}/element/${privacyForFocusProbe['element-6066-11e4-a52e-4f735466cecf']??privacyForFocusProbe.ELEMENT}/click`,{})
    assert.ok(await until(`location.pathname==='/settings/privacy'`),'Actual category navigation before native focus restoration probe')
    const focusProbeInstalled=await js(`const api=window.__kinora_dev_platform_mode_receipt_probe,i=window.__TAURI_INTERNALS__,descriptor=i&&Object.getOwnPropertyDescriptor(i,'invoke');if(!api||typeof api.arm!=='function'||typeof api.status!=='function'||typeof api.release!=='function'||typeof api.cancel!=='function'||window.__kinora202RestoreFocus)return {ok:false,probe:!!api,immutableInvoke:!!descriptor&&!descriptor.writable&&!descriptor.configurable};const id=api.arm('standalone');if(id===null)return {ok:false,probe:true,reason:'already armed'};const abort=new AbortController(),probe={id,focusTrusted:false,programmaticClickUntrusted:false};document.addEventListener('focusin',event=>{if(event.target===document.querySelector('.settings-nav-col input[aria-label="Find a setting"]')&&api.status(id)?.state==='held')probe.focusTrusted=event.isTrusted},{capture:true,signal:abort.signal});document.addEventListener('click',event=>{if(event.target===document.querySelector('.settings-nav-col input[aria-label="Find a setting"]')&&api.status(id)?.state==='held')probe.programmaticClickUntrusted=!event.isTrusted},{capture:true,signal:abort.signal});probe.restore=()=>{const receipt=api.status(id),released=api.release(id);if(!released)api.cancel(id);abort.abort();return {released,receipt}};window.__kinora202RestoreFocus=probe;return {ok:true,id,immutableInvoke:!!descriptor&&!descriptor.writable&&!descriptor.configurable}`)
    assert.equal(focusProbeInstalled?.ok,true,'Exact opt-in application read-receipt pause required: '+JSON.stringify(focusProbeInstalled))
    await withNativeSettingCleanup(async()=>{
      await submitNativeSettingSearch('Server TLS fingerprint','__kinora202RestoreFocus')
      await awaitHeldNativeSetting('__kinora202RestoreFocus','Real Standalone receipt held and pending owner focused')
      // Deliberately not a user click: reproduce route/browser focus
      // restoration, whose focusin may be trusted despite no input gesture.
      assert.equal(await js(`const e=document.querySelector(arguments[0]);e?.focus({preventScroll:true});return document.activeElement===e`,settingsSearch),true)
      assert.ok(await until(`window.__kinora202RestoreFocus.focusTrusted===true`),'Actual native browser-generated focusin is trusted without any gesture')
      // A synthetic activation on the current search input does not represent
      // accessibility/user consent to cancel. Unlike a real native click, the
      // browser marks HTMLElement.click() as untrusted.
      await js(`document.querySelector(arguments[0])?.click();return true`,settingsSearch)
      assert.ok(await until(`window.__kinora202RestoreFocus.programmaticClickUntrusted===true`),'Actual programmatic click remains untrusted')
    },async()=>{
      const released=await js(`return window.__kinora202RestoreFocus?.restore()`)
      assert.equal(released?.released,true,'Exact held Standalone receipt released: '+JSON.stringify(released))
    },'standalone-hold','__kinora202RestoreFocus')
    await awaitNativeSetting('Server TLS fingerprint after browser focus restoration','data','settings-server-fingerprint','set-platform-operating-mode')
    ok('browser-generated focus restoration is not a deliberate cancellation of native setting reveal',await readIdleMode('standalone')&&await js(`return document.querySelector('[data-settings-requested="settings-server-fingerprint"]')?.textContent.includes('is not currently available')===true&&document.getElementById('settings-server-fingerprint')===null`))
    await capture('settings-202-native-browser-focus-restoration.png')
    await js(`delete window.__kinora202RestoreFocus;return true`)
    const clientButton='#set-platform-operating-mode .set-control button:nth-child(3)'
    const standaloneButton='#set-platform-operating-mode .set-control button:nth-child(1)'
    await withNativeSettingCleanup(async()=>{
      assert.equal(await js(`const e=document.querySelector(arguments[0]);return e?.textContent.trim()==='client'&&!e.disabled`,clientButton),true)
      await pointerClickSel(clientButton)
      assert.ok(await until(`document.querySelector('[data-settings-requested="settings-server-fingerprint"] button')?.textContent==='Open setting'&&document.getElementById('settings-server-fingerprint')`),'Verified Client mode mounted the requested control')
      assert.equal(await readIdleMode('client'),true,'Client mode only, no active server or pairing')
      await pointerClickSel('[data-settings-requested="settings-server-fingerprint"] button')
      const exactClient=await until(`(()=>{const f=document.getElementById('settings-server-fingerprint'),a=document.getElementById('settings-server-address'),p=document.getElementById('settings-server-pin'),b=[...document.querySelectorAll('#set-server-connection button')].find(el=>el.textContent.trim()==='Connect');return location.pathname+location.search==='/settings/data?highlight=settings-server-fingerprint'&&document.activeElement===f&&f?.value===''&&a?.value===''&&p?.value===''&&b?.disabled&&!document.querySelector('[data-settings-requested]')})()`)
      ok('native exact Client fingerprint opens through its available prerequisite with no pairing',!!exactClient&&await readIdleMode('client'))
      if(exactClient)await capture('settings-202-native-client-fingerprint.png')
      // Prove the cold direct link across a different real route while
      // the exact owning disclosure remains persistently collapsed.
      const groupTrigger='#collapsible-settings-group-server-companion-sync-architecture .collapsible-trigger'
      assert.ok(await until(`document.querySelector(${JSON.stringify(groupTrigger)})?.getAttribute('aria-expanded')==='true'`),'Client owning group expanded')
      await pointerClickSel(groupTrigger)
      assert.ok(await until(`document.querySelector(${JSON.stringify(groupTrigger)})?.getAttribute('aria-expanded')==='false'&&localStorage.getItem('kinora.settings.group.server-companion-sync-architecture')==='false'`),'Actual persisted collapsed Client group')
      const privacy=await wd('POST',`${S}/element`,{using:'xpath',value:'//nav[@aria-label="Settings sub navigation"]//button[contains(normalize-space(.),"Privacy & Security")]'})
      await wd('POST',`${S}/element/${privacy['element-6066-11e4-a52e-4f735466cecf']??privacy.ELEMENT}/click`,{})
      assert.ok(await until(`location.pathname==='/settings/privacy'`),'Actual Settings category navigation away from Client')
      await openNativeSetting('Server TLS fingerprint','data','settings-server-fingerprint')
      ok('native cold Client search opens the previously collapsed exact owning group',await js(`return document.querySelector(arguments[0])?.getAttribute('aria-expanded')==='true'&&localStorage.getItem('kinora.settings.group.server-companion-sync-architecture')==='true'&&document.activeElement===document.getElementById('settings-server-fingerprint')&&!document.activeElement.closest('[inert]')`,groupTrigger)&&await readIdleMode('client'))
      await capture('settings-202-native-client-cold-disclosure.png')
      // The real native mode command still runs unchanged. Hold only its
      // first actual result at the test boundary, so genuine intervening
      // WebDriver input is observed while the direct link is still pending.
      await pointerClickSel(groupTrigger)
      assert.ok(await until(`document.querySelector(${JSON.stringify(groupTrigger)})?.getAttribute('aria-expanded')==='false'`),'Actual collapsed group before intervention')
      const privacyAgain=await wd('POST',`${S}/element`,{using:'xpath',value:'//nav[@aria-label="Settings sub navigation"]//button[contains(normalize-space(.),"Privacy & Security")]'})
      await wd('POST',`${S}/element/${privacyAgain['element-6066-11e4-a52e-4f735466cecf']??privacyAgain.ELEMENT}/click`,{})
      assert.ok(await until(`location.pathname==='/settings/privacy'`),'Actual navigation for intervened cold link')
      const heldInstalled=await js(`const api=window.__kinora_dev_platform_mode_receipt_probe,i=window.__TAURI_INTERNALS__,descriptor=i&&Object.getOwnPropertyDescriptor(i,'invoke');if(!api||typeof api.arm!=='function'||typeof api.status!=='function'||typeof api.release!=='function'||typeof api.cancel!=='function'||window.__kinora202Hold)return {ok:false,probe:!!api,immutableInvoke:!!descriptor&&!descriptor.writable&&!descriptor.configurable};const id=api.arm('client');if(id===null)return {ok:false,probe:true,reason:'already armed'};const abort=new AbortController(),probe={id,events:[]};for(const type of ['wheel','pointerdown','focusin','click'])document.addEventListener(type,event=>{if(event.isTrusted&&probe.events.length<20)probe.events.push({type,search:event.target===document.querySelector('.settings-nav-col input[aria-label="Find a setting"]')})},{capture:true,signal:abort.signal});probe.restore=()=>{const receipt=api.status(id),released=api.release(id);if(!released)api.cancel(id);abort.abort();return {released,receipt}};window.__kinora202Hold=probe;return {ok:true,id,immutableInvoke:!!descriptor&&!descriptor.writable&&!descriptor.configurable}`)
      assert.equal(heldInstalled?.ok,true,'Exact native receipt delay boundary installed: '+JSON.stringify(heldInstalled))
      await withNativeSettingCleanup(async()=>{
        await submitNativeSettingSearch('Server TLS fingerprint','__kinora202Hold')
        await awaitHeldNativeSetting('__kinora202Hold','Real native Client receipt held and exact pending status focused')
        const wheelPlan=await js(`const e=document.querySelector('[data-settings-awaiting]'),r=e?.getBoundingClientRect();if(!r)return null;const x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2),hit=document.elementFromPoint(x,y);return hit&&e.contains(hit)?{x,y}:null`)
        assert.ok(wheelPlan,'Actual pending status wheel hit')
        await wd('POST',`${S}/actions`,{actions:[{type:'pointer',id:'settings-202-wheel-pointer',parameters:{pointerType:'mouse'},actions:[{type:'pointerMove',duration:80,origin:'viewport',x:wheelPlan.x,y:wheelPlan.y}]}]})
        await wd('POST',`${S}/actions`,{actions:[{type:'wheel',id:'settings-202-wheel',actions:[{type:'scroll',duration:100,origin:'viewport',x:wheelPlan.x,y:wheelPlan.y,deltaX:0,deltaY:80}]}]})
        assert.ok(await until(`window.__kinora202Hold.events.some(event=>event.type==='wheel')`),'Actual trusted wheel while real receipt held')
        await clickCurrentSettingsSearch()
        assert.ok(await until(`document.activeElement===document.querySelector(${JSON.stringify(settingsSearch)})&&window.__kinora202Hold.events.some(event=>event.type==='pointerdown'&&event.search)&&window.__kinora202Hold.events.some(event=>event.type==='focusin'&&event.search)&&window.__kinora202Hold.events.some(event=>event.type==='click'&&event.search)`),'Actual trusted intervening input, click and search focus before receipt release')
      },async()=>{
        const released=await js(`return window.__kinora202Hold?.restore()`)
        assert.equal(released?.released,true,'Exact held real Client receipt released: '+JSON.stringify(released))
      },'client-hold','__kinora202Hold')
      const retiredDirect=await until(`(()=>{const f=document.getElementById('settings-server-fingerprint'),g=document.querySelector(${JSON.stringify(groupTrigger)});return location.pathname+location.search==='/settings/data?highlight=settings-server-fingerprint'&&f?.closest('[inert]')&&g?.getAttribute('aria-expanded')==='false'&&document.activeElement===document.querySelector(${JSON.stringify(settingsSearch)})&&!document.querySelector('[data-settings-awaiting]')&&localStorage.getItem('kinora.settings.group.server-companion-sync-architecture')==='false'})()`)
      ok('real intervening wheel and pointer focus prevent deferred native reveal/focus steal',!!retiredDirect&&await readIdleMode('client'))
      if(retiredDirect)await capture('settings-202-native-intervened-search.png')
      await js(`delete window.__kinora202Hold;return true`)
    },async()=>{
      // Cleanup is not a search acceptance shortcut. Return to the visible
      // mode controls and deliberately restore the original isolated mode.
      await go('/settings/data')
      const cleanupTrigger='#collapsible-settings-group-server-companion-sync-architecture .collapsible-trigger'
      assert.ok(await until(`(()=>{const e=document.querySelector(${JSON.stringify(cleanupTrigger)}),r=e?.getBoundingClientRect();return e?.querySelector('.collapsible-title')?.textContent.trim()==='Server, Companion & Sync Architecture'&&!e.disabled&&!e.closest('[inert]')&&r?.width>0&&r.height>0})()`),'Actual native mode disclosure present for cleanup')
      if(await js(`return document.querySelector(arguments[0])?.getAttribute('aria-expanded')==='false'`,cleanupTrigger)) {
        // The intervention intentionally persisted a collapsed owner.
        // Open that real disclosure with a trusted pointer before cleanup.
        await clickStableNative(cleanupTrigger,'202-cleanup-mode-disclosure',{fullHit:true,scroll:true,route:'/settings/data',text:'Server, Companion & Sync Architecture'})
      }
      assert.ok(await until(`(()=>{const g=document.querySelector(${JSON.stringify(cleanupTrigger)}),e=document.querySelector(${JSON.stringify(standaloneButton)}),r=e?.getBoundingClientRect();return g?.getAttribute('aria-expanded')==='true'&&e?.textContent.trim()==='standalone'&&!e.disabled&&!e.closest('[inert]')&&r?.width>0&&r.height>0})()`),'Standalone cleanup control visible and non-inert')
      await clickStableNative(standaloneButton,'202-cleanup-standalone',{fullHit:true,scroll:true,route:'/settings/data',text:'standalone'})
      assert.ok(await until(`document.querySelector(${JSON.stringify(standaloneButton)})?.getAttribute('aria-pressed')==='true'&&document.getElementById('settings-server-fingerprint')===null`),'Standalone cleanup settled')
      assert.equal(await readIdleMode('standalone'),true,'Original disposable native mode restored; no pairing or server')
    },'restore-original-mode')
    ok('native connected-settings search preserves actual prefs and restores original mode',(await js(`return JSON.stringify(window.__kinora_store?.prefs)`))===prefsBeforeSearch&&await readIdleMode('standalone'))
    ok('credentials in an address are refused', /username and password/.test(await addUrl('https://alice:pw@playlists.example/list.m3u')))
    const privateAddress = 'http://10.1.2.3/list.m3u'
    const privateResult = await addUrl(privateAddress)
    const privateRefused = /local, private or reserved/.test(privateResult ?? '')
    const privateState = await js(`return {
      path: location.pathname,
      exactDraft: document.querySelector('input[type=url]')?.value === arguments[0],
      invalid: document.querySelector('input[type=url]')?.getAttribute('aria-invalid'),
      busy: document.querySelector('.add-form')?.getAttribute('aria-busy'),
      scanAvailable: [...document.querySelectorAll('.add-form button')].some(b=>b.textContent.includes('Scan & Validate') && !b.disabled),
      preview: !!document.querySelector('.validate-status.is-ok'),
      refusalVisible: /local, private or reserved/.test(document.querySelector('.field-error')?.textContent ?? '')
    }`, privateAddress)
    // Record the actual refusal before any next navigation. No retry or
    // alternative acceptance of generic errors, missing UI or a preview.
    ok('a private address is refused', privateRefused && privateState.path === '/sources/add' && privateState.exactDraft && privateState.invalid === 'true' && privateState.busy === 'false' && privateState.scanAvailable && privateState.refusalVisible && !privateState.preview, JSON.stringify(privateState))
    await capture('private-address-refusal.png')
    ok('a malformed playlist is refused with a reason', /not|M3U|playlist/i.test(await addUrl(`${S1}/bad.m3u`) ?? ''), await js(`return document.querySelector('.field-error')?.textContent`))
    ok('a web page is refused with a reason', /web page|sign/i.test(await addUrl(`${S1}/login.html`) ?? ''), await js(`return document.querySelector('.field-error')?.textContent`))
    ok('a playlist address is read and added', /Playlist read: 6 channels/.test(await addUrl(`${S1}/channels.m3u?token=PLAYLISTTOKEN`, 'Fixture web') ?? ''))
    ok('adding the same address again is refused', /already one of your sources/.test(await addUrl(`${S1}/channels.m3u?token=PLAYLISTTOKEN`) ?? ''))
    await go('/sources/add')
    await fileInput('local.m3u', `#EXTM3U\n#EXTINF:-1 tvg-id="fx.local" group-title="Local",Local File Channel\n${S1}/hls/index.m3u8?token=STREAMTOKEN\n`)
    ok('a local M3U file is read', !!(await until(`document.querySelector('.validate-status.is-ok')`)))
    await setValue('.add-form input.input', 'Local file'); await clickText('button', 'Continue'); await wait(300)
    await clickText('.add-actions button', 'Add Source'); await wait(800)
    await go('/live?view=channels')
    const cards = await js(`return [...document.querySelectorAll('.channel-wordmark')].map(e => e.textContent)`)
    ok('Live TV shows only playlist channels (no demo mixed in)', cards.includes('Fixture HLS') && cards.includes('Local File Channel') && !cards.includes('Northlight One'), cards.join(', '))
    await go('/live')
    await js(`[...document.querySelectorAll('.guide-row')].find(r => r.textContent.includes('Fixture HLS')).querySelector('.fav-btn').click()`); await wait(300)
    ok('favourite set', (await js(`return [...document.querySelectorAll('.guide-row')].find(r => r.textContent.includes('Fixture HLS')).querySelector('.fav-btn').getAttribute('aria-pressed')`)) === 'true')
    await capture('guide-time-before.png')
    await pointerClickSel('[aria-label="Jump to current time"]'); await wait(200)
    ok('Now works with the Time menu closed and does not open it', !(await js(`return !!document.querySelector('[aria-label="Timeline controls"]')`)))
    if (!(await js(`return !!document.querySelector('[aria-label="Timeline controls"]')`))) {
      await pointerClickSel('[aria-label="Time jump and timeline zoom"]'); await wait(200)
    }
    const timePanel = await js(`const p = document.querySelector('.guide-time-popover')?.getBoundingClientRect(); const s = document.querySelector('.sidebar')?.getBoundingClientRect(); return p && s ? { left: p.left, right: p.right, top: p.top, bottom: p.bottom, sidebarRight: s.right, viewport: innerWidth } : null`)
    ok('Time panel opens clear of the sidebar and inside the viewport', !!timePanel && timePanel.left >= timePanel.sidebarRight && timePanel.right <= timePanel.viewport && timePanel.top >= 0 && timePanel.bottom <= await js(`return window.innerHeight`), JSON.stringify(timePanel))
    await capture('guide-time-open.png')
    await pointerClickSel('[aria-label="Jump to current time"]'); await wait(200)
    const afterNow = await js(`return { open: !!document.querySelector('[aria-label="Timeline controls"]'), focused: document.activeElement?.getAttribute('aria-label') }`)
    ok('Now closes an already-open Time panel without moving pointer focus to Time', !afterNow.open && afterNow.focused !== 'Time jump and timeline zoom', JSON.stringify(afterNow))
    await capture('guide-time-after-now.png')
    await pointerClickSel('.sidebar-collapse-btn'); await wait(250)
    ok('the Guide sidebar collapses', (await js(`return document.querySelector('.sidebar')?.classList.contains('is-collapsed')`)) === true)
    await pointerClickSel('[aria-label="Time jump and timeline zoom"]'); await wait(200)
    const collapsedPanel = await js(`const p = document.querySelector('.guide-time-popover')?.getBoundingClientRect(); const s = document.querySelector('.sidebar')?.getBoundingClientRect(); return p && s ? { left: p.left, right: p.right, sidebarRight: s.right, viewport: window.innerWidth } : null`)
    ok('Time stays anchored and clear of the collapsed sidebar', !!collapsedPanel && collapsedPanel.left >= collapsedPanel.sidebarRight && collapsedPanel.right <= collapsedPanel.viewport, JSON.stringify(collapsedPanel))
    await capture('guide-time-open-collapsed.png')
    await pointerClickSel('[aria-label="Time jump and timeline zoom"]'); await wait(150)
    try {
      await wd('POST', `${S}/window/rect`, { width: 420, height: 800 })
      await wait(250)
      await pointerClickSel('[aria-label="Time jump and timeline zoom"]'); await wait(200)
      const narrowPanel = await js(`const p = document.querySelector('.guide-time-popover')?.getBoundingClientRect(); return p ? { left: p.left, right: p.right, width: p.width, viewport: window.innerWidth } : null`)
      ok('the Time panel reflows inside a narrow window', !!narrowPanel && narrowPanel.left >= 0 && narrowPanel.right <= narrowPanel.viewport && narrowPanel.width >= 180, JSON.stringify(narrowPanel))
      await capture('guide-time-open-narrow.png')
      await pointerClickSel('[aria-label="Time jump and timeline zoom"]'); await wait(150)
      await wd('POST', `${S}/window/rect`, { width: 1600, height: 900 })
      await wait(250)
    } catch (error) {
      note('narrow native window resize', String(error).slice(0, 160))
    }
    if (!(await js(`return !!document.querySelector('[aria-label="Timeline controls"]')`))) {
      await pointerClickSel('[aria-label="Time jump and timeline zoom"]'); await wait(200)
    }
    await pointerClickText('button', 'Tomorrow Prime Time'); await wait(300)
    ok('a quick jump changes the guide day and closes Time', /Tomorrow/.test(await js(`return document.querySelector('.guide-inner')?.getAttribute('aria-label') ?? ''`)) && !(await js(`return !!document.querySelector('[aria-label="Timeline controls"]')`)))
    await pointerClickSel('[aria-label="Time jump and timeline zoom"]'); await wait(200)
    await pointerClickSel('.guide-time-popover .live-zoom-seg-btn:nth-child(2)')
    ok('choosing a timeline window applies the selection and keeps the menu available', (await js(`return document.querySelector('.live-zoom-seg-btn:nth-child(2)')?.getAttribute('aria-pressed')`)) === 'true' && !!(await js(`return document.querySelector('[aria-label="Timeline controls"]')`)))
    await pressEscape(); await wait(150)
    const escapeState = await js(`return { open: !!document.querySelector('[aria-label="Timeline controls"]'), aria: document.activeElement?.getAttribute('aria-label'), tag: document.activeElement?.tagName }`)
    ok('Escape closes Time and returns focus to its trigger', !escapeState.open && escapeState.aria === 'Time jump and timeline zoom', JSON.stringify(escapeState))
    await pointerClickSel('[aria-label="Time jump and timeline zoom"]')
    assert.ok(await until(`document.querySelector('#custom-jump-hour')?.options.length`))
    const selectedHour = (await js('return window.__kinora_store?.prefs.guidePrimeTimeHour')) === 18 ? 15 : 18
    const guideJumpSample = `(() => {
      const timeline = document.querySelector('.guide-scroll')
      const grid = timeline?.querySelector('.guide-inner')
      const store = window.__kinora_store
      const offset = Number(new URLSearchParams(location.search).get('guideDay') ?? 0)
      if (!timeline || !grid || !store || !Number.isInteger(offset)) return null
      const start = new Date(); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() + offset)
      const end = new Date(start); end.setDate(end.getDate() + 1)
      const requested = new Date(start); requested.setHours(${selectedHour}, 0, 0, 0)
      const dayMinutes = (end - start) / 60000
      const col = parseFloat(getComputedStyle(timeline).getPropertyValue('--col-w'))
      const ppm = (grid.getBoundingClientRect().width - col) / dayMinutes
      const max = timeline.scrollWidth - timeline.clientWidth
      if (!(ppm > 0 && max > 0) || requested.getHours() !== ${selectedHour}) return null
      const expected = Math.max(0, Math.min(max, ((requested - start) / 60000 - 30) * ppm))
      const profile = store.activeProfile.id
      const prefKey = profile === 'default' ? 'kinora.prefs.v2' : 'kinora.prefs.v2.' + profile
      const prime = store.prefs.guidePrimeTimeHour
      const storedPrime = JSON.parse(localStorage.getItem(prefKey) ?? '{}').guidePrimeTimeHour ?? null
      return {offset, day: grid.getAttribute('aria-label'), left: timeline.scrollLeft, expected, prime, storedPrime, profile,
        menu: !!document.querySelector('[aria-label="Timeline controls"]')}
    })()`
    const beforeJump = await until(guideJumpSample)
    assert.ok(beforeJump?.menu && beforeJump.offset === 1, 'The date shortcut must leave Tomorrow mounted with Time open.')
    assert.ok(Number.isInteger(beforeJump.prime) && beforeJump.prime === beforeJump.storedPrime,
      'The disposable startup preferences must establish an observable, saved Prime Time.')
    assert.ok(Math.abs(beforeJump.left - beforeJump.expected) > 8, 'The custom-hour target must differ from the current measured offset.')
    // Establish the chooser value through the driver; the app Jump is a trusted pointer action.
    const selected = await js(`const s = document.querySelector('#custom-jump-hour');
      if (!s || !Array.from(s.options).some(item => item.value === arguments[0] && !item.disabled)) return null;
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, arguments[0]);
      s.dispatchEvent(new Event('change', { bubbles: true })); return s.value`, String(selectedHour))
    assert.equal(selected, String(selectedHour))
    const draft = await until(`(() => { const m = ${guideJumpSample}; const button = document.querySelector('.guide-time-popover .live-popover-jump');
      return m?.menu && button && !button.disabled ? m : null })()`)
    await pointerClickSel('.guide-time-popover .live-popover-jump')
    const afterJump = await until(`(() => { const m = ${guideJumpSample};
      return m && !m.menu && Math.abs(m.left - m.expected) <= 4 ? m : null })()`)
    const samePrefs = (m) => m && m.profile === beforeJump.profile && m.prime === beforeJump.prime && m.storedPrime === beforeJump.storedPrime
    ok('the custom hour moves the actual Guide viewport without changing saved Prime Time',
      Boolean(afterJump && afterJump.offset === 1 && afterJump.day === beforeJump.day && samePrefs(draft) && samePrefs(afterJump) &&
        Math.abs(afterJump.left - beforeJump.left) > 8), JSON.stringify({ selectedHour, beforeJump, draft, afterJump }))

    const historyRead = `(() => {
      const state = history.state
      const range = JSON.parse(sessionStorage.getItem('kinora.navigation-owner.v1') ?? 'null')
      const channels = !!document.querySelector('.page.live .grid-cards .channel-card-primary')
      const guide = !!document.querySelector('.page.live .guide-scroll .guide-inner')
      const idx = Number.isSafeInteger(state?.idx) ? state.idx : null
      const scope = state?.kinoraNavigationOwner ?? null
      return { path: location.pathname, route: new URLSearchParams(location.search).get('view') === 'channels' ? 'channels' : 'guide',
        channels, guide, idx, scope, owned: !!scope && idx !== null && range?.scope === scope && range.index === idx,
        back: !!document.querySelector('.page-header [aria-label="Go back"]')?.matches(':enabled'),
        forward: !!document.querySelector('.page-header [aria-label="Go forward"]')?.matches(':enabled'),
        stamp: performance.timeOrigin }
    })()`
    const readHistory = () => js('return ' + historyRead)
    const awaitOwnedRoute = (route, stamp = null, targetIndex = null, expectBack = null, expectForward = null) => until(`(() => { const h = ${historyRead};
      return h.path === '/live' && h.route === ${JSON.stringify(route)} && h.owned &&
        (h.route === 'channels' ? h.channels && !h.guide : h.guide && !h.channels) &&
        (${stamp === null ? 'true' : 'h.stamp === ' + stamp}) &&
        (${targetIndex === null ? 'true' : 'h.idx === ' + targetIndex}) &&
        (${expectBack === null ? 'true' : 'h.back === ' + expectBack}) &&
        (${expectForward === null ? 'true' : 'h.forward === ' + expectForward}) ? h : null })()`)
    if (historyWitness === 'legacy-probe') {
      // Negative diagnostic for the old smoke stimulus, not a failing production Back action.
      await go('/live?view=channels')
      await go('/live')
      const raw = await readHistory()
      ok('legacy injected routes do not establish a product-owned back step', raw.path === '/live' && raw.guide && !raw.owned && !raw.back, JSON.stringify(raw))
      note('history-only diagnostic', 'Deliberately omits the real Router Back/Forward round trip; not fresh native acceptance.')
    } else {
      // The earlier smoke uses raw fixture navigation. Re-mount BrowserRouter before
      // trusted link input; never supply synthetic idx, keys, or ownership.
      const previousDocument = await js('return performance.timeOrigin')
      cspBeforeReload.push(...await js('return window.__csp || []'))
      await wd('POST', `${S}/refresh`, {})
      assert.ok(await until(`performance.timeOrigin !== ${previousDocument} && document.querySelector('.page.live .guide-inner')`),
        'WebDriver reload must create a clean mounted Router document.')
      await js(`window.__csp = []; document.addEventListener('securitypolicyviolation', event => window.__csp.push(event.violatedDirective + ' ' + event.blockedURI))`)
      const anchor = await awaitOwnedRoute('guide', null, null, false, false)
      assert.ok(anchor && !anchor.back && !anchor.forward, 'Only the reloaded app entry, not raw earlier entries, may be trusted.')
      const liveMenu = '[data-tour="nav-group-live"]'
      const activateLiveLink = async (destination) => {
        const selector = '#sidebar-children-live a[href=' + JSON.stringify(destination) + '], #sidebar-flyout-live a[href=' + JSON.stringify(destination) + ']'
        const ready = `[...document.querySelectorAll(${JSON.stringify(selector)})].some(link => link.getClientRects().length && getComputedStyle(link).visibility === 'visible' && !link.closest('[inert],[aria-hidden="true"]'))`
        if (!(await until(ready, 450))) await pointerClickSel(liveMenu)
        assert.ok(await until(ready, 3000), 'Need the exposed sidebar link: ' + destination)
        // Desktop native fresh window exposes an inline or flyout link.
        await pointerClickSel(selector)
      }
      await activateLiveLink('/live?view=channels')
      const channels = await awaitOwnedRoute('channels', anchor.stamp, anchor.idx + 1, true, false)
      assert.ok(channels?.scope === anchor.scope && channels.back, 'Channels should be the first owned Router push.')
      await activateLiveLink('/live')
      const guide = await awaitOwnedRoute('guide', anchor.stamp, anchor.idx + 2, true, false)
      assert.ok(guide?.scope === anchor.scope && guide.back && !guide.forward, 'Guide should be the second owned Router push.')
      await pointerClickSel('.page-header [aria-label="Go back"]')
      const back = await awaitOwnedRoute('channels', channels.stamp, channels.idx, true, true)
      ok('history back reaches the previously selected Channels page and owned entry',
        Boolean(back?.scope === channels.scope && back.forward), JSON.stringify({ channels, guide, back }))
      if (back?.forward) await pointerClickSel('.page-header [aria-label="Go forward"]')
      const forward = back?.forward ? await awaitOwnedRoute('guide', guide.stamp, guide.idx, true, false) : null
      ok('history forward restores the actual Guide and owned entry',
        Boolean(forward?.scope === guide.scope && forward.back && !forward.forward), JSON.stringify({ guide, forward }))
    }
    await noSecrets()
  }

  if (phase === 'settings-storage') {
    await go('/library?tab=local')
    const pathState = await js(`const p = document.querySelector('.lib-path'); return p ? { title: p.title, clientWidth: p.clientWidth, scrollWidth: p.scrollWidth } : null`)
    ok('long library paths stay inside their card and remain available on hover', !!pathState && pathState.scrollWidth > pathState.clientWidth && pathState.title === SETTINGS_MEDIA_PATH, JSON.stringify(pathState))
    await capture('settings-local-media-long-path.png')
    await go('/settings/storage')
    const volumeState = await js(`const row = document.querySelector('.settings-media-volumes'); return row ? { text: row.textContent, path: row.querySelector('.settings-media-volume-path')?.textContent, title: row.querySelector('.settings-media-volume-path')?.title, openButtons: row.querySelectorAll('button').length, overflow: document.documentElement.scrollWidth > innerWidth } : null`)
    ok('storage settings show the library volume, refresh action, and no app-data path', !!volumeState && volumeState.openButtons >= 2 && !volumeState.overflow && !volumeState.text.includes('io.github.millsydotdev.kinora'), JSON.stringify(volumeState))
    await capture('settings-local-media-storage.png')
  }

  if (phase === 'input-ownership') {
    await go('/settings/appearance')
    await until(`document.querySelector('.header-history-btn')`)
    await js(`window.__inputSource = 'keyboard'; window.addEventListener('kinora:input-device-changed', e => { window.__inputSource = e.detail.source })`)
    const headerState = () => js(`return (() => { const b = document.querySelector('[aria-label="Go back"]'); if (!b) return null; const s = getComputedStyle(b); const a = document.activeElement; return { source: window.__inputSource, mode: document.documentElement.dataset.mode, focused: b === a, active: a === document.body ? 'body' : a?.tagName + '.' + a?.className, focusVisible: b.matches(':focus-visible'), remoteFocus: b.dataset.tvFocused === 'true', outlineWidth: s.outlineWidth, outlineColor: s.outlineColor } })()`)
    const cold = await headerState()
    ok('PageHeader arrow is present in the cold disposable profile', !!cold, JSON.stringify(cold))
    ok('cold launch does not leave focus on the PageHeader arrow', !!cold && !cold.focused && !cold.focusVisible && !cold.remoteFocus, JSON.stringify(cold))
    await capture('input-no-input-baseline.png')

    await go('/movies')
    await go('/settings/appearance')
    await until(`document.querySelector('.header-history-btn')`)
    const routeFallback = await headerState()
    ok('route focus fallback avoids the PageHeader arrow', !!routeFallback && !routeFallback.focused && !routeFallback.focusVisible && !routeFallback.remoteFocus, JSON.stringify(routeFallback))

    await pointerClickSel('.page-title')
    await pressKey('\uE004')
    await wait(200)
    const desktop = await headerState()
    ok('real pointer and keyboard input leave no remote focus marker or hints', !!desktop && desktop.source === 'keyboard' && !desktop.remoteFocus && !(await js(`return !!document.querySelector('.remote-hint-bar')`)), JSON.stringify(desktop))
    await capture('input-after-mouse-keyboard.png')

    await js(`document.documentElement.dataset.mode = 'tv'; document.querySelector('[aria-label="Go back"]')?.focus()`)
    await pressKey('\uE014')
    await wait(200)
    const remote = await js(`return { source: window.__inputSource, mode: document.documentElement.dataset.mode, marked: !!document.querySelector('[data-tv-focused="true"]') }`)
    ok('trusted arrow input in explicit TV mode activates remote focus', remote.source === 'remote' && remote.marked, JSON.stringify(remote))
    await capture('input-after-simulated-remote.png')

    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); window.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`)
    const synthetic = await js(`return { source: window.__inputSource, marked: !!document.querySelector('[data-tv-focused="true"]') }`)
    ok('synthetic input leaves modality and focus provenance unchanged', synthetic.source === 'remote' && synthetic.marked, JSON.stringify(synthetic))

    await pointerClickSel('.page-title')
    await wait(150)
    const pointerTakeover = await js(`return { source: window.__inputSource, marked: !!document.querySelector('[data-tv-focused="true"]') }`)
    ok('real pointer takeover clears remote focus and modality', pointerTakeover.source === 'pointer' && !pointerTakeover.marked, JSON.stringify(pointerTakeover))
    await pressKey('\uE004')
    await wait(150)
    const keyboardTakeover = await js(`return { source: window.__inputSource, marked: !!document.querySelector('[data-tv-focused="true"]') }`)
    ok('real keyboard takeover clears remote focus and modality', keyboardTakeover.source === 'keyboard' && !keyboardTakeover.marked, JSON.stringify(keyboardTakeover))
    const tabFocus = await js(`return document.activeElement?.matches(':focus-visible') ?? false`)
    ok('Tab keeps its accessible focus indicator', tabFocus)
    await capture('input-after-remote-pointer-keyboard.png')
  }

  if (phase === 'soak') {
    // A local HLS fixture longer than the soak window keeps playback reproducible and offline-safe.
    const secs = Number(process.env.KINORA_SOAK_S ?? 60)
    const longPlaylist = fs.readFileSync(`${FX}/long/index.m3u8`, 'utf8')
    const fixtureSecs = [...longPlaylist.matchAll(/#EXTINF:([\d.]+)/g)].reduce((total, match) => total + Number(match[1]), 0)
    ok('the local HLS fixture outlasts the requested soak by 30 seconds', fixtureSecs >= secs + 30, `${fixtureSecs.toFixed(0)} s for ${secs} s soak`)
    if (fixtureSecs < secs + 30) throw new Error('Long playback fixture is shorter than the soak window.')
    const imported = await addUrl(`${S1}/long.m3u`, 'Soak')
    ok('the local long HLS fixture is imported', /Playlist read: 1 channels?/.test(imported ?? ''), imported)
    await watch('Long Fixture Stream')
    ok('the local long HLS fixture plays', !!(await playing(45000, 2)), await status())
    const v = 'document.querySelector("video.player-video")'
    const start = await js(`return ${v}.currentTime`); const began = Date.now()
    let worst = 0
    const ownership = processOwnershipSnapshot()
    const samples = [{ elapsedSeconds: 0, processOwnership: ownership, processes: ownership.status === 'owned' ? ownership.processes : [] }]
    const trace = `${process.env.KINORA_SMOKE_DIR ?? '/tmp/kinora-smoke'}/soak-${kind}-${Date.now()}.json`
    const saveTrace = () => fs.writeFileSync(trace, JSON.stringify({ durationSeconds: secs, nativeBinaryIdentity, samples, memoryByProcess: rssSummary(samples) }, null, 2))
    saveTrace()
    ok('the Kinora process RSS is measurable', samples[0].processes.some((p) => p.process === 'kinora'), rss())
    for (let at = 0; at < secs; at += 30) {
      await wait(30000)
      const t = await js(`return ${v}.currentTime`)
      const lag = (Date.now() - began) / 1000 - (t - start); worst = Math.max(worst, lag)
      const ownership = processOwnershipSnapshot()
      const sample = { elapsedSeconds: Math.round((Date.now() - began) / 1000), processOwnership: ownership, processes: ownership.status === 'owned' ? ownership.processes : [] }
      samples.push(sample)
      saveTrace()
      note(`after ${at + 30} s`, `position ${t.toFixed(1)}, behind ${lag.toFixed(1)} s, ${rss()}, status "${await status()}"`)
    }
    note('memory trace', trace)
    const memoryByProcess = rssSummary(samples)
    note('memory summary', JSON.stringify(memoryByProcess))
    const ownershipFailures = processOwnershipFailures(samples)
    ok('soak samples remain tied to the launched process tree', ownershipFailures.length === 0, ownershipFailures.join('; ') || 'all samples owned')
    if (process.env.KINORA_PERFORMANCE_BUDGET_FILE) {
      const budget = readPerformanceBudget(fs.readFileSync(process.env.KINORA_PERFORMANCE_BUDGET_FILE, 'utf8'))
      if (budget.memory) {
        const failures = [...evaluateMemoryBudget(memoryByProcess, budget.memory), ...ownershipFailures]
        ok('memory performance budget', failures.length === 0, failures.join('; ') || 'within configured limits')
      }
    }
    ok(`still playing after ${secs} s, under 30 s behind`, worst < 30 && !(await js(`return ${v}.paused`)), `worst ${worst.toFixed(1)} s`)
  }

  if (phase === 'formats') {
    ok('formats playlist added', /Playlist read: 7 channels/.test(await addUrl(`${S1}/formats.m3u`, 'Formats') ?? ''))
    const v = 'document.querySelector("video.player-video")'
    await watch('Format fMP4')
    ok('fMP4/CMAF plays', !!(await playing(30000, 2)), await status())
    const priorSource = await js(`return ${v}?.currentSrc ?? ''`)
    const fixtureLogPath = path.join(process.env.KINORA_SMOKE_DIR ?? '/tmp/kinora-smoke', 'fixture.log')
    const priorFixtureLines = fs.existsSync(fixtureLogPath) ? fs.readFileSync(fixtureLogPath, 'utf8').split(/\r?\n/) : []
    const hevcId = await watch('Format HEVC')
    const expectedSource = await until(`(() => { const v = ${v}; return v?.currentSrc && v.currentSrc !== ${JSON.stringify(priorSource)} ? v.currentSrc : null })()`)
    const priorDecodedFrames = await js(`const v = ${v}; const q = v?.getVideoPlaybackQuality?.(); return Math.max(q?.totalVideoFrames ?? 0, v?.webkitDecodedFrameCount ?? 0)`)
    const frameProbe = await js(`const install = ${installHevcFrameProbe.toString()}; const probe = install(${v}, arguments[0]); window.__hevcFrameProbe = probe; return { supported: probe.supported, expectedSource: probe.expectedSource }`, expectedSource)
    const hevcTime = await playing(20000, 1)
    const hevcMedia = await js(`return (() => { const v = ${v}; const q = v?.getVideoPlaybackQuality?.(); return { source: v?.currentSrc ?? '', readyState: v?.readyState ?? 0, width: v?.videoWidth ?? 0, height: v?.videoHeight ?? 0, decodedFrames: Math.max(q?.totalVideoFrames ?? 0, v?.webkitDecodedFrameCount ?? 0), paused: v?.paused ?? true } })()`)
    const support = await js(`return MediaSource.isTypeSupported('video/mp4; codecs="hvc1.1.6.L93.B0"')`)
    const hevcRecovery = await js(`return (() => { const r = document.querySelector('[data-testid="player-recovery-stage"]'); return r ? { phase: r.dataset.recoveryPhase ?? '', diagnosis: r.querySelector('.recovery-diagnosis')?.textContent ?? '' } : null })()`)
    const routeMatches = await js(`return location.pathname === ${JSON.stringify(`/watch/${encodeURIComponent('channel:' + hevcId)}`)}`)
    const sourceFrame = await js(`return (() => { const v = ${v}; const p = window.__hevcFrameProbe; return { bound: Boolean(p?.observedSource && p.observedSource === v?.currentSrc), presentedFrames: p?.presentedFrames ?? 0, playheadSeconds: p?.playheadSeconds ?? 0 } })()`)
    await js('window.__hevcFrameProbe?.cancel?.(); delete window.__hevcFrameProbe; return true')
    const currentFixtureLines = fs.existsSync(fixtureLogPath) ? fs.readFileSync(fixtureLogPath, 'utf8').split(/\r?\n/) : []
    const hevcFixturePaths = currentFixtureLines.slice(priorFixtureLines.length).flatMap((line) => {
      const fields = line.split(' ')
      return fields[1] === 'GET' && fields[2] ? [fields[2].split('?', 1)[0]] : []
    })
    const hevcFixtureRequested = hevcFixturePaths.includes('/hevc/index.m3u8')
    const hevcFixtureMediaFetched = hevcFixturePaths.includes('/hevc/init.mp4') && hevcFixturePaths.some((requestPath) => /^\/hevc\/seg\d+\.m4s$/.test(requestPath))
    const hevcResult = evaluateHevcFixture({
      mimeSupported: support,
      sourceChanged: Boolean(hevcMedia.source && hevcMedia.source !== priorSource),
      routeMatches,
      fixtureRequested: hevcFixtureRequested,
      fixtureMediaFetched: hevcFixtureMediaFetched,
      playheadSeconds: Number(hevcTime ?? 0),
      paused: hevcMedia.paused,
      readyState: hevcMedia.readyState,
      width: hevcMedia.width,
      height: hevcMedia.height,
      decodedFrameDelta: hevcMedia.decodedFrames - priorDecodedFrames,
      presentedCurrentSource: frameProbe.supported && sourceFrame.bound && sourceFrame.presentedFrames > 0 && sourceFrame.playheadSeconds > 1,
      recoveryPhase: hevcRecovery?.phase ?? '',
      diagnosis: hevcRecovery?.diagnosis ?? '',
    })
    ok('HEVC fixture decodes or is explicitly refused as unsupported', hevcResult.passed, `${hevcResult.outcome}; fixture requests playlist/init/segment ${hevcFixtureRequested}/${hevcFixtureMediaFetched}; source changed ${hevcMedia.source !== priorSource}; selected route matches ${routeMatches}; current-source frame callback ${sourceFrame.bound}; MIME support ${support}; playhead ${hevcTime ?? 'no advance'}; frames before/after ${priorDecodedFrames}/${hevcMedia.decodedFrames}; recovery ${hevcRecovery?.phase ?? 'none'}: ${hevcRecovery?.diagnosis ?? await status()}`)
    await watch('Format Alternate')
    ok('separate audio and subtitle renditions play', !!(await playing(30000, 1)), await status())
    await clickSel('[aria-label="Audio"]'); await wait(300)
    const audio = await js(`return [...document.querySelectorAll('.menu-pop .menu-item')].map(e => e.textContent)`)
    ok('audio menu lists the stream\'s tracks', audio.includes('English') && audio.includes('Francais'), audio.join(','))
    await clickText('.menu-pop .menu-item', 'Francais'); await wait(1500)
    ok('switching audio keeps playing', !!(await playing(15000, 0)))
    await clickSel('[aria-label="Subtitles"]'); await wait(300)
    await clickText('.menu-pop .menu-item', 'English'); await wait(1500)
    ok('a subtitle track can be shown', (await js(`return [...${v}.textTracks].some(t => t.mode === 'showing')`)) === true)
    await watch('Format Live')
    ok('a sliding live window plays', !!(await playing(30000, 1)), await status())
    const t1 = await js(`return ${v}.currentTime`); await wait(25000); const t2 = await js(`return ${v}.currentTime`)
    ok('live keeps advancing across playlist reloads', t2 - t1 > 15, `${t1} -> ${t2}; status: ${await status()}`)
    await watch('Format Break')
    ok('a discontinuity (ad break) is crossed', !!(await until(`document.querySelector("video.player-video")?.currentTime > 14`, 40000)), await status())
    await watch('Format File')
    ok('direct MP4 playback works', !!(await playing(30000, 1)), await status())
    await watch('Format MPEG-TS')
    ok('direct MPEG-TS playback works', !!(await playing(30000, 1)), await status())
    // The docked player and the Watching label follow real media.
    await go('/live')
    const restoredWatch = await js(`return [...document.querySelectorAll('.guide-channel-tune')].some(b => b.getAttribute('aria-label').includes('Format MPEG-TS') && b.getAttribute('aria-label').includes('now watching'))`)
    ok('Live TV keeps the active channel marked as Watching on return', restoredWatch)
    await js(`[...document.querySelectorAll('.guide-channel-tune')].find(b => b.getAttribute('aria-label').includes('Format fMP4')).click()`)
    const docked = await until(`(() => { const v = document.querySelector('.pip-video-element'); return v && !v.paused && v.currentTime > 1 })()`, 30000)
    ok('the docked player really plays', !!docked)
    const tunedWatch = await js(`return [...document.querySelectorAll('.guide-channel-tune')].some(b => b.getAttribute('aria-label').includes('Format fMP4') && b.getAttribute('aria-label').includes('now watching'))`)
    ok('Live TV marks the newly tuned channel as Watching', tunedWatch)
    await clickSel('[aria-label="Close player"]'); await wait(800)
    ok('closing it clears Watching', !(await js(`return document.querySelector('.watching')`)) && !(await text()).includes('Now Playing'))
  }

  if (phase === 'sleep-owner-handoff-091') {
    await runSleepOwnerHandoff091({kind,S1,FX,go,until,js,jsAsync,addUrl,setValue,clickStableNative,pointerClickText,pressKey,capture,note,wait})
  }

  if (phase === 'sleep-night-091') {
    assert.equal(kind,'dev')
    await js(`window.__091AdmissionRetirements=[];
      window.__KINORA_NATIVE_SMOKE_DIAGNOSTICS__={onLiveAdmissionRetired(receipt){
        if(window.__091AdmissionRetirements.length<8)window.__091AdmissionRetirements.push(receipt)
      }};return true`)
    // This URL source is eligible for normal background refresh. In a fresh profile, no prior refresh timestamp means the product's scheduler uses its 5-second minimum delay. Keep this bounded sleep/night fixture focused on the selected decoder by choosing the real “Manual only” preference before adding the URL source; no source or stream state is injected, and all HLS/audio assertions remain live.
    await go('/settings/sources')
    const refreshScheduleSelector='select[aria-label="Automatic refresh schedule"]'
    assert.ok(await until(`!!document.querySelector(${JSON.stringify(refreshScheduleSelector)})`,15000),'Automatic refresh setting missing')
    await clickStableNative(refreshScheduleSelector,'091-manual-refresh-schedule',{route:'/settings/sources',nativeRefreshSelect:true})
    await pressKey('\uE010') // End: Manual only is the final option.
    await pressKey('\uE007') // Enter the selected preference.
    assert.equal(await until(`document.querySelector(${JSON.stringify(refreshScheduleSelector)})?.value==='manual'`,5000),true,
      'Bounded sleep/night fixture must disable scheduled URL refresh through the Settings control')
    const refreshPreferenceReceipt=await until(`(()=>{const store=window.__kinora_store,profile=store?.activeProfile?.id;if(typeof profile!=='string')return null;
      const key=profile==='default'?'kinora.prefs.v2':'kinora.prefs.v2.'+profile;let saved;
      try{saved=JSON.parse(localStorage.getItem(key)??'null')}catch{return null}
      const control=document.querySelector(${JSON.stringify(refreshScheduleSelector)})?.value;
      return (${sourceRefreshPreferenceReceiptSource})(control,store.prefs?.refreshSchedule,saved?.refreshSchedule)})()`,5000)
    assert.deepEqual(refreshPreferenceReceipt,{controlMatches:true,storeMatches:true,persistedMatches:true},
      'Manual refresh must be visible in the control, active store and exact profile preference storage')
    note('091 fixture refresh schedule',JSON.stringify(refreshPreferenceReceipt))
    const formatUrl=S1+'/formats.m3u'
    assert.match(await addUrl(formatUrl,'091 Formats')??'',/Playlist read: 7 channels/)
    assert.ok(await until(`location.pathname==='/sources'`,15000),'Formats preview never received durable Add Source acknowledgement')
    // Query only the exact disposable native source and channel metadata. A
    // preview, another same-name source, or a stale card is not admission.
    const readFormatOwner=async()=>await jsAsync(`const done=arguments[arguments.length-1],url=arguments[0];
      window.__TAURI_INTERNALS__.invoke('read_saved_sources_receipt',{}).then(receipt=>{
        const rows=receipt?.sources?.filter(s=>s.url===url&&s.name==='091 Formats')??[];
        if(receipt?.notice||rows.length!==1||rows[0].channels.length!==7)return done(null);
        const row=rows[0],channels=row.channels.filter(c=>c.tvgId==='fm.live'&&c.name==='Format Live');
        if(channels.length!==1)return done(null);
        done({source:row.id,key:channels[0].key,tvgId:channels[0].tvgId})
      }).catch(()=>done(null))`,formatUrl)
    const formatOwner=await readFormatOwner()
    assert.ok(formatOwner?.source&&formatOwner.key&&formatOwner.tvgId==='fm.live','Exact native saved Format Live source owner unavailable')
    const formatId=formatOwner.source+'~'+[...formatOwner.key].map(ch=>/[A-Za-z0-9.-]/.test(ch)?ch:'_'+ch.codePointAt(0).toString(16)+'_').join('')
    const formatPath='/watch/'+encodeURIComponent('channel:'+formatId)
    const fixtureLog=(process.env.KINORA_SMOKE_DIR??'/tmp/kinora-smoke')+'/fixture.log'
    ok('formats playlist added',true,JSON.stringify({source:formatOwner.source,channel:formatId}))
    // A real UI filter is required even if a large previous profile was
    // used manually: the Channels page renders its first 120 rows only.
    // Never construct a route from a missing card or select a substring.
    const open091=async stage=>{
      const before=fs.statSync(fixtureLog).size
      let witness=null,selected=null
      const diagnostic=async()=>{
        const state=await js(`const v=document.querySelector('video.player-video');return {
          path:location.pathname,filter:document.querySelector('[aria-label="Filter channels or programmes"]')?.value??null,
          exactCards:[...document.querySelectorAll('a.channel-card-primary')].filter(a=>a.querySelector('.channel-wordmark')?.textContent.trim()==='Format Live').length,
          hasVideo:!!v,ready:v?.readyState??null,paused:v?.paused??null,time:v?.currentTime??null,width:v?.videoWidth??null,height:v?.videoHeight??null,
          errorCode:v?.error?.code??null,status:document.querySelector('.player-status')?.textContent??null}`)
        const trace=fs.readFileSync(fixtureLog).subarray(before).toString('utf8')
        return {stage,selected,expected:formatId,state,manifestHits:trace.split('\n').filter(l=>/ GET \/live\/index\.m3u8(?:[? ]|$)/.test(l)).length,segmentHits:trace.split('\n').filter(l=>/ GET \/long\/seg\d+\.ts(?:[? ]|$)/.test(l)).length}
      }
      try {
        assert.deepEqual(await readFormatOwner(),formatOwner,'Saved native Format Live owner changed')
        await go('/live?view=channels')
        assert.ok(await until(`!!document.querySelector('input[aria-label="Filter channels or programmes"]')`,15000),'Actual channel filter missing')
        await setValue('input[aria-label="Filter channels or programmes"]','Format Live')
        selected=await until(`(()=>{const a=[...document.querySelectorAll('a.channel-card-primary')].filter(a=>a.querySelector('.channel-wordmark')?.textContent.trim()==='Format Live');if(a.length!==1)return null;return new URL(a[0].href).searchParams.get('channel')})()`,15000)
        assert.equal(selected,formatId,'Exact filtered card does not identify admitted native owner')
        // Observe actual trusted media events and real WebKit presented-frame
        // counters. This only records the real decoder; it never stubs it.
        await js(`window.__091MediaEvents=[];window.__091Presented=new WeakMap();
          if(window.__091MediaObserver)window.__091MediaObserver.abort();
          window.__091MediaObserver=new AbortController();
          const generation=window.__091MediaObserver;
          for(const type of ['loadstart','loadedmetadata','canplay','playing','timeupdate','waiting','stalled','pause','error','emptied','seeking','seeked'])document.addEventListener(type,e=>{
            const v=e.target;if(!e.isTrusted||!(v instanceof HTMLVideoElement))return;
            if((type==='playing'||type==='timeupdate')&&!window.__091Presented.has(v)){
              window.__091Presented.set(v,0);
              if(typeof v.requestVideoFrameCallback==='function'){
                const next=(_at,m)=>{if(generation.signal.aborted)return;window.__091Presented.set(v,m.presentedFrames);if(v.isConnected)v.requestVideoFrameCallback(next)};
                v.requestVideoFrameCallback(next)
              }
            }
            if(window.__091MediaEvents.length<500)window.__091MediaEvents.push({type,trusted:e.isTrusted,video:v,src:v.currentSrc,time:v.currentTime,at:Date.now(),
              ready:v.readyState,network:v.networkState,paused:v.paused,seeking:v.seeking,width:v.videoWidth,height:v.videoHeight,error:v.error?.code??null})
          },{capture:true,signal:generation.signal})`)
        // Open the actual selected channel via its existing application
        // player route, now bound to a verified present card/native owner.
        await go(formatPath)
        const untilAt=Date.now()+30000
        while(Date.now()<untilAt){
          const sample=await js(`const v=document.querySelector('video.player-video');if(!v)return null;
            return {decodeRoute:decodeURIComponent(location.pathname),src:v.currentSrc,time:v.currentTime,paused:v.paused,ready:v.readyState,width:v.videoWidth,height:v.videoHeight,
              frames:Math.max(v.getVideoPlaybackQuality?.().totalVideoFrames??0,v.webkitDecodedFrameCount??0,window.__091Presented.get(v)??0),
              trusted:window.__091MediaEvents.some(e=>e.video===v&&e.src===v.currentSrc&&(e.type==='playing'||e.type==='timeupdate'))}`)
          const receipt=await diagnostic()
          const nativeMedia=sample?.src&&(sample.src.startsWith('blob:')||sample.src.startsWith('kstream://localhost/')||sample.src.startsWith('http://kstream.localhost/'))
          if(sample&&sample.decodeRoute==='/watch/channel:'+formatId&&nativeMedia&&!sample.paused&&sample.ready>=2&&sample.time>1&&sample.width>0&&sample.height>0&&sample.frames>0&&sample.trusted&&receipt.manifestHits>0&&receipt.segmentHits>0){witness=sample;break}
          await wait(200)
        }
        assert.ok(witness,'Actual exact rolling HLS decoder failed before '+stage)
        note('091 actual selected rolling media',JSON.stringify({stage,channel:formatId,time:witness.time,width:witness.width,height:witness.height,frames:witness.frames,sourceKind:witness.src.startsWith('blob:')?'MSE':witness.src.startsWith('kstream:')||witness.src.startsWith('http://kstream.localhost/')?'native':'other'}))
        return witness
      }catch(error){
        try{note('091 playback admission failure',JSON.stringify(await diagnostic()));await capture('091-'+stage+'-failure.png')}catch{}
        throw error
      }
    }
    // Observe real WebKit audio nodes; do not replace their behavior, values or media events.
    await js(`const C=window.AudioContext||window.webkitAudioContext;
      if(!C)throw Error('Web Audio unavailable on native runtime');
      const originalSource=C.prototype.createMediaElementSource;
      const originalCompressor=C.prototype.createDynamicsCompressor;
      const states=new WeakMap(), byVideo=new WeakMap();
      const state=ctx=>{if(!states.has(ctx))states.set(ctx,{inputs:[],compressors:[]});return states.get(ctx)};
      C.prototype.createMediaElementSource=function(video){const n=originalSource.call(this,video);
        state(this).inputs.push(n);byVideo.set(video,state(this));return n};
      C.prototype.createDynamicsCompressor=function(){const n=originalCompressor.call(this);state(this).compressors.push(n);return n};
      window.__091Graph=video=>{const s=byVideo.get(video),n=s?.compressors[0];
        return {inputs:s?.inputs.length??0,compressors:s?.compressors.length??0,ratio:n?.ratio.value??null,threshold:n?.threshold.value??null,state:n?.context.state??null}}`)
    await open091('night-mode')
    const nightOwner091=await js(`const p=document.querySelector('.player'),v=document.querySelector('video.player-video');
      if(!p||!v||!v.currentSrc)return null;
      window.__091NightPlayer=p;window.__091NightVideo=v;window.__091NightSource=v.currentSrc;window.__091NightEventStart=window.__091MediaEvents?.length??0;
      return {route:location.pathname,playerClass:p.className,source:v.currentSrc,ready:v.readyState,playing:!v.paused,time:v.currentTime,width:v.videoWidth,height:v.videoHeight}`)
    assert.ok(nightOwner091,'Exact native night-mode player owner missing after real playback admission')
    note('091 actual night-mode playback owner',JSON.stringify(nightOwner091))
    const options=()=>pointerClickSel('[aria-label="Playback options"]')
    const choose=label=>pointerClickText('button',label)
    await options();await choose('Night Mode (Off)')
    const compressed=await until(`(()=>{const g=window.__091Graph(document.querySelector('video.player-video'));return g.inputs===1&&g.compressors===1&&g.state==='running'&&g.ratio===12&&g.threshold===-24?g:null})()`,10000)
    assert.ok(compressed,'Night Mode did not apply to a real running Web Audio graph')
    await capture('091-native-night-on.png')
    await options();await choose('Night Mode (Web Audio graph applied)')
    const neutral=await until(`(()=>{const g=window.__091Graph(document.querySelector('video.player-video'));return g.inputs===1&&g.compressors===1&&g.state==='running'&&g.ratio===1&&g.threshold===-24?g:null})()`,10000)
    assert.ok(neutral,'Night Mode Off did not restore neutral real graph')
    ok('actual native Web Audio night compression on/off',true,JSON.stringify({compressed,neutral}))
    // The real dock may auto-hide when the options popup closes, and the
    // real Control Hub slides in over 220ms. Wait for each independently
    // hit-tested user control instead of dispatching a click to an offscreen
    // mounted category or a pointer-disabled dock. No force click, CSS edit,
    // app state injection, animation override or retry of a failed click.
    const clickReady091=(selector,label)=>clickStableNative(selector,'091-'+label)
    await capture('091-native-night-off.png')
    const recoverNightOwner091=async()=>{
      const recovery=await js(`const p=document.querySelector('.player'),v=document.querySelector('video.player-video'),stage=document.querySelector('[data-testid="player-recovery-stage"]');
        return {active:!!p?.classList.contains('is-recovering')&&!!stage,routeMatches:location.pathname===${JSON.stringify(formatPath)},
          phase:stage?.getAttribute('data-recovery-phase')??null,hasVideo:!!v,ready:v?.readyState??null,paused:v?.paused??null,time:v?.currentTime??null}`)
      if(!recovery.active)return false
      const currentFormatOwner=await readFormatOwner()
      const before=await js(`const p=document.querySelector('.player'),v=document.querySelector('video.player-video'),stage=document.querySelector('[data-testid="player-recovery-stage"]');
        const events=(window.__091MediaEvents??[]).slice(window.__091NightEventStart??0).slice(-32).map(e=>({type:e.type,hasSource:!!e.src,
          sameNightVideo:e.video===window.__091NightVideo,sameNightSource:e.src===window.__091NightSource,
          time:e.time,ready:e.ready,network:e.network,paused:e.paused,seeking:e.seeking,width:e.width,height:e.height,error:e.error,at:e.at}));
        const serialize=(${serialize091PreWakeReceipt.toString()});return serialize({routeMatches:location.pathname===${JSON.stringify(formatPath)},route:location.pathname,playerClasses:p?.className??null,samePlayer:p===window.__091NightPlayer,sameVideo:v===window.__091NightVideo,
          sameNightSource:v?.currentSrc===window.__091NightSource,video:v?{hasSource:!!v.currentSrc,ready:v.readyState,network:v.networkState,paused:v.paused,seeking:v.seeking,
            time:v.currentTime,width:v.videoWidth,height:v.videoHeight,error:v.error?.code??null}:null,recoveryPhase:stage?.getAttribute('data-recovery-phase')??null,
          recoveryStagePresent:!!stage,fallbackNoticePresent:!!document.querySelector('.player-fallback-banner'),
          recoveryText:stage?.textContent??null,fallbackNoticeText:document.querySelector('.player-fallback-banner')?.textContent??null,
          liveStatusText:document.querySelector('.player-live-badge')?.textContent??null,
          active:document.activeElement instanceof Element?{tag:document.activeElement.tagName,hasId:Boolean(document.activeElement.id),
            label:document.activeElement.getAttribute('aria-label'),text:document.activeElement.textContent,
            focusable:document.activeElement.matches('a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"])'),
            inPlayer:Boolean(p?.contains(document.activeElement))}:null,
          retryText:document.querySelector('[data-testid="recovery-retry-btn"]')?.textContent??null,
          retryButtonPresent:!!document.querySelector('[data-testid="recovery-retry-btn"]'),
          retryButtonEnabled:!!document.querySelector('[data-testid="recovery-retry-btn"]')&&!document.querySelector('[data-testid="recovery-retry-btn"]').disabled,
          liveStatusPresent:!!document.querySelector('.player-live-badge'),
          events,mediaEventMark:window.__091MediaEvents?.length??0}`)
      note('091 exact admitted owner entered actual recovery',JSON.stringify({savedOwnerUnchanged:JSON.stringify(currentFormatOwner)===JSON.stringify(formatOwner),recovery,before}))
      assert.deepEqual(currentFormatOwner,formatOwner,'Persisted Format Live source/channel identity changed before supported recovery')
      await clickStableNative('[data-testid="recovery-channels-btn"]','091-recovery-choose-channel',{route:formatPath})
      assert.ok(await until(`location.pathname===${JSON.stringify(formatPath)}&&!!document.querySelector('[data-testid="bh-level-browse"]')`,10000),
        'Actual Choose Channel recovery control did not open the owned broadcast browser')
      const card=await js(`const cards=[...document.querySelectorAll('.bh-channel-grid > .bh-ch-card')];
        const matches=cards.map((card,index)=>({card,index,label:card.querySelector('button.bh-ch-card-select strong')?.textContent.trim()??''}))
          .filter(row=>row.label==='Format Live');
        return {count:matches.length,index:matches.length===1?matches[0].index+1:null,label:matches.length===1?matches[0].label:null}`)
      assert.equal(card.count,1,'Recovery browser must show one exact Format Live card')
      const selector=`.bh-channel-grid > .bh-ch-card:nth-child(${card.index}) > button.bh-ch-card-select`
      let state=null,previous=null,stable=0
      const deadline=Date.now()+10000
      while(Date.now()<deadline){
        state=await nativeControlState(selector,{route:formatPath})
        stable=state.ready&&previous?.ready&&['left','top','width','height'].every(key=>Math.abs(state.rect[key]-previous.rect[key])<=.25)?stable+1:state.ready?1:0
        if(stable>=3)break
        previous=state;await wait(100)
      }
      assert.ok(state?.ready&&stable>=3,'Exact recovery Format Live card did not settle as a native hit target: '+JSON.stringify(state))
      const mediaMark=await js('return window.__091MediaEvents?.length??0')
      assert.ok(await js(`const rows=[...document.querySelectorAll(arguments[0])],target=rows.length===1?rows[0]:null;if(!target)return false;
        window.__091RecoveryTune?.controller.abort();const controller=new AbortController(),events=[];
        const exactRows=()=>[...document.querySelectorAll('.bh-channel-grid > .bh-ch-card button.bh-ch-card-select')]
          .filter(button=>button.querySelector('strong')?.textContent.trim()==='Format Live');
        const record=event=>{const matches=exactRows(),path=event.composedPath();if(!path.some(node=>node instanceof Element&&node.matches?.('.bh-ch-card-select')&&node.querySelector('strong')?.textContent.trim()==='Format Live'))return;
          events.push({type:event.type,trusted:event.isTrusted,detail:event.detail??null,exactUnique:matches.length===1,
            targetOwned:matches.length===1&&matches[0].contains(event.target),route:location.pathname})};
        for(const type of ['pointerdown','pointerup','click','dblclick'])window.addEventListener(type,record,{capture:true,signal:controller.signal});
        window.__091RecoveryTune={controller,events,target};return true`,selector),'Exact recovery card identity changed before real pointer input')
      const point=state.point
      await js('const v=document.querySelector("video.player-video"),frames=v?Math.max(v.getVideoPlaybackQuality?.().totalVideoFrames??0,v.webkitDecodedFrameCount??0,window.__091Presented.get(v)??0):0;window.__091RecoveryFrameMark={video:v,frames};return true')
      await wd('POST',`${S}/actions`,{actions:[{type:'pointer',id:'native-control-mouse',parameters:{pointerType:'mouse'},actions:[
        {type:'pointerMove',duration:80,origin:'viewport',x:point.x,y:point.y},{type:'pointerDown',button:0},{type:'pointerUp',button:0},
        {type:'pause',duration:100},{type:'pointerDown',button:0},{type:'pointerUp',button:0}]}]})
      const tune=await js(`const state=window.__091RecoveryTune;return state?{events:state.events,dialog:null,route:location.pathname,cardCount:document.querySelectorAll('.bh-channel-grid > .bh-ch-card button.bh-ch-card-select').length}:null`)
      const ownedClicks=tune?.events?.filter(event=>event.type==='click'&&event.trusted&&event.exactUnique&&event.targetOwned)??[]
      const ownedDouble=tune?.events?.filter(event=>event.type==='dblclick'&&event.trusted&&event.detail===2&&event.exactUnique&&event.targetOwned)??[]
      note('091 actual trusted exact-channel recovery selection',JSON.stringify({selector,point,tune}))
      assert.equal(ownedClicks.length,2,'Exact Format Live recovery card must receive two trusted owned clicks')
      assert.equal(ownedDouble.length,1,'Exact Format Live recovery card must receive one trusted native double click')
      await js('window.__091RecoveryTune?.controller.abort();delete window.__091RecoveryTune;return true')
      const fresh=await until(`(()=>{const p=document.querySelector('.player'),v=document.querySelector('video.player-video'),events=(window.__091MediaEvents??[]).slice(${mediaMark});
        const nativeMedia=v?.currentSrc&&(v.currentSrc.startsWith('blob:')||v.currentSrc.startsWith('kstream://localhost/')||v.currentSrc.startsWith('http://kstream.localhost/'));
        const frames=v?Math.max(v.getVideoPlaybackQuality?.().totalVideoFrames??0,v.webkitDecodedFrameCount??0,window.__091Presented.get(v)??0):0;
        const updates=events.filter(e=>e.trusted&&e.video===v&&e.src===v.currentSrc&&e.type==='timeupdate'&&Number.isFinite(e.time));
        const first=updates.find((a,i)=>updates.slice(i+1).some(b=>b.at>a.at&&b.time>a.time));
        const second=first?updates.find(b=>b.at>first.at&&b.time>first.time):null;
        const frameMark=window.__091RecoveryFrameMark?.video===v?window.__091RecoveryFrameMark.frames:0,frameDelta=frames-frameMark;
        if(location.pathname!==${JSON.stringify(formatPath)}||!p||!v||p.classList.contains('is-recovering')||!nativeMedia||v.paused||v.readyState<2||v.currentTime<=1||!v.videoWidth||!v.videoHeight||frameDelta<=0||!first||!second)return null;
        return {route:location.pathname,source:v.currentSrc,ready:v.readyState,paused:v.paused,time:v.currentTime,width:v.videoWidth,height:v.videoHeight,
          frames,frameMark,frameDelta,advancingTimes:[first.time,second.time],advancingAt:[first.at,second.at]}})()`,30000)
      note('091 fresh exact playback after supported recovery',JSON.stringify(fresh))
      assert.ok(fresh,'Supported exact-channel recovery must establish a fresh current decoder and trusted advancing media before HUD checks')
      const graph=await until(`(()=>{const v=document.querySelector('video.player-video'),g=window.__091Graph(v);return g.inputs===1&&g.compressors===1&&g.state==='running'&&g.ratio===1&&g.threshold===-24?g:null})()`,10000)
      assert.ok(graph,'Recovered current decoder must restore the exact neutral real Web Audio graph')
      const owner=await js(`const p=document.querySelector('.player'),v=document.querySelector('video.player-video');if(!p||!v||!v.currentSrc)return null;
        window.__091NightPlayer=p;window.__091NightVideo=v;window.__091NightSource=v.currentSrc;window.__091NightEventStart=window.__091MediaEvents?.length??0;
        return {route:location.pathname,playerClass:p.className,source:v.currentSrc,ready:v.readyState,playing:!v.paused,time:v.currentTime,width:v.videoWidth,height:v.videoHeight}`)
      note('091 recovered night-mode playback owner',JSON.stringify({owner,graph}))
      assert.ok(owner,'Exact current native owner missing after supported channel recovery')
      await capture('091-native-night-recovered.png')
      return true
    }
    await recoverNightOwner091()
    // Wake the actual current player via two different trusted mouse positions.
    // Reusing a prior center point (or a second WebDriver mouse ID) can be a
    // no-op. Observe real movement on the admitted shell before clicking.
    const reveal091=async(label='programme-hud')=>{
      await js('delete window.__091WakePre;return true')
      const hiddenBefore091=await until(`(()=>{const ps=[...document.querySelectorAll('.player')],vs=[...document.querySelectorAll('video.player-video')],p=ps.length===1?ps[0]:null,v=vs.length===1?vs[0]:null,b=p?.querySelector('.player-bottom');if(!p||!v||!v.currentSrc||!b||p.classList.contains('is-recovering'))return null;const cs=getComputedStyle(b);if(!p.classList.contains('controls-hidden')||!(cs.display==='none'||cs.visibility==='hidden'||Number(cs.opacity)<=.01))return null;window.__091WakePre={p,v,src:v.currentSrc};const serialize=(${serialize091PreWakeReceipt.toString()});return serialize({samePlayer:true,sameVideo:true,source:v.currentSrc,hiddenClass:true,opacity:cs.opacity,visibility:cs.visibility,pointerEvents:cs.pointerEvents})})()`,10000)
      if(!hiddenBefore091){
        const currentFormatOwner=await readFormatOwner()
        const visibility=await js(`const p=document.querySelector('.player'),v=document.querySelector('video.player-video'),b=p?.querySelector('.player-bottom'),s=b?getComputedStyle(b):null,
          stage=document.querySelector('[data-testid="player-recovery-stage"]'),retry=document.querySelector('[data-testid="recovery-retry-btn"]'),live=document.querySelector('.player-live-badge'),active=document.activeElement;
          const events=(window.__091MediaEvents??[]).slice(window.__091NightEventStart??0).slice(-32).map(e=>({type:e.type,hasSource:!!e.src,sameNightVideo:e.video===window.__091NightVideo,sameNightSource:e.src===window.__091NightSource,
            time:e.time,ready:e.ready,network:e.network,paused:e.paused,seeking:e.seeking,width:e.width,height:e.height,error:e.error,at:e.at}));const serialize=(${serialize091PreWakeReceipt.toString()});return serialize({route:location.pathname,playerCount:document.querySelectorAll('.player').length,videoCount:document.querySelectorAll('video.player-video').length,
          sameNightPlayer:p===window.__091NightPlayer,sameNightVideo:v===window.__091NightVideo,sameNightSource:v?.currentSrc===window.__091NightSource,
          hasSource:!!v?.currentSrc,video:v?{hasSource:!!v.currentSrc,ready:v.readyState,network:v.networkState,paused:v.paused,seeking:v.seeking,time:v.currentTime,width:v.videoWidth,height:v.videoHeight,error:v.error?.code??null}:null,
          playerClasses:p?.className??null,controlsHidden:p?.classList.contains('controls-hidden')??null,
          bottom:s?{display:s.display,visibility:s.visibility,opacity:s.opacity,pointerEvents:s.pointerEvents}:null,recoveryPhase:stage?.getAttribute('data-recovery-phase')??null,
          recoveryStagePresent:!!stage,fallbackNoticePresent:!!document.querySelector('.player-fallback-banner'),liveStatusPresent:!!live,
          recoveryText:stage?.textContent??null,fallbackNoticeText:document.querySelector('.player-fallback-banner')?.textContent??null,liveStatusText:live?.textContent??null,retryText:retry?.textContent??null,
          retryButtonPresent:!!retry,retryButtonEnabled:!!retry&&!retry.disabled,
          admissionRetirements:window.__091AdmissionRetirements??[],
          active:active instanceof Element?{tag:active.tagName,hasId:Boolean(active.id),label:active.getAttribute('aria-label'),text:active.textContent,focusable:active.matches('a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"])'),
            inPlayer:Boolean(p?.contains(active)),isBody:active===document.body,isDocumentElement:active===document.documentElement}:null,
          routeMatches:location.pathname===${JSON.stringify(formatPath)},drawerCount:document.querySelectorAll('.player-drawer').length,menuCount:document.querySelectorAll('.menu-pop').length,preOwnerPresent:!!window.__091WakePre,events})`)
        note('091 actual HUD pre-wake visibility state',JSON.stringify({savedOwnerUnchanged:JSON.stringify(currentFormatOwner)===JSON.stringify(formatOwner),visibility}))
      }
      assert.ok(hiddenBefore091,'The exact current player HUD must be visually hidden before a trusted wake gesture: '+JSON.stringify(hiddenBefore091??await js(`const p=document.querySelector('.player'),b=p?.querySelector('.player-bottom'),s=b?getComputedStyle(b):null;return {classes:p?.className??null,display:s?.display??null,visibility:s?.visibility??null,opacity:s?.opacity??null,drawerCount:document.querySelectorAll('.player-drawer').length,menuCount:document.querySelectorAll('.menu-pop').length}`)))
      // PersistentPlayerDock is a sibling of the route shell, not its child.
      // The exact persistent decoder and the hit-owned canvas have separate DOM owners.
      const target=await js(`const shells=[...document.querySelectorAll('.player')],videos=[...document.querySelectorAll('video.player-video')],p=shells.length===1?shells[0]:null,v=videos.length===1?videos[0]:null;
        const rect=e=>{if(!e)return null;const r=e.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}};
        const diag={shellCount:shells.length,videoCount:videos.length,viewport:{width:innerWidth,height:innerHeight},shell:rect(p),video:rect(v),ready:v?.readyState??null,hasSource:!!v?.currentSrc,recovering:!!p?.classList.contains('is-recovering'),candidates:[]};
        if(window.__091WakePre?.p!==p||window.__091WakePre?.v!==v||window.__091WakePre?.src!==v?.currentSrc)return {points:null,diag};
        if(!p||p.classList.contains('is-recovering')||!v||!v.currentSrc||v.readyState<2||v.videoWidth<=0)return {points:null,diag};
        const r=p.getBoundingClientRect(),vr=v.getBoundingClientRect(),l=Math.max(0,r.left,vr.left),t=Math.max(0,r.top,vr.top),w=Math.min(innerWidth,r.right,vr.right)-l,h=Math.min(innerHeight,r.bottom,vr.bottom)-t;
        if(w<40||h<40)return {points:null,diag};
        const excluded='.player-top,.player-bottom,.player-drawer,.recovery-card,.recovery-stage,.player-fallback-banner,.ds-toast-stack,.toast,[role=status],[role=alert],[role=dialog],[role=menu],[role=toolbar],[aria-modal=true],button,a,input,select,textarea,summary,[role=button],[role=link],[role=slider]';
        const canvasHit=e=>e instanceof Element&&p.contains(e)&&!e.closest(excluded);
        const candidates=[];
        for(const fy of [.35,.45,.28,.55])for(const fx of [.25,.35,.5,.65,.75]){
          const x=Math.floor(l+w*fx),y=Math.floor(t+h*fy),hit=document.elementFromPoint(x,y),accepted=canvasHit(hit);
          diag.candidates.push({x,y,accepted,hit:hit?{tag:hit.tagName,role:hit.getAttribute('role'),class:String(hit.className).slice(0,120),testId:hit.getAttribute('data-testid')}:null});
          if(accepted)candidates.push({x,y});
        }
        const points=[];for(const candidate of candidates){if(points.every(point=>Math.hypot(point.x-candidate.x,point.y-candidate.y)>=Math.max(12,w*.15)))points.push(candidate);if(points.length===3)break}
        if(points.length!==3)return {points:null,diag};
        window.__091WakeProbe?.controller.abort();const controller=new AbortController(),probe={controller,p,v,src:v.currentSrc,preOwner:window.__091WakePre,pre:${JSON.stringify(hiddenBefore091)},moves:[]};
        window.__091WakeProbe=probe;p.addEventListener('mousemove',event=>{if(event.isTrusted&&event.buttons===0&&event.composedPath().includes(p)&&canvasHit(event.target)&&probe.moves.length<128)probe.moves.push({x:event.clientX,y:event.clientY})},{capture:true,signal:controller.signal});return {points,diag}`)
      const points=target?.points
      try{
        if(!points)note('091 native player wake target refusal '+label,JSON.stringify(target?.diag??null))
        assert.ok(points?.length===3&&new Set(points.map(point=>point.x+','+point.y)).size===3,'Actual player movement targets must be three distinct hit-owned points')
        for(const point of points)await wd('POST',`${S}/actions`,{actions:[{type:'pointer',id:'native-control-mouse',parameters:{pointerType:'mouse'},actions:[{type:'pointerMove',duration:80,origin:'viewport',x:point.x,y:point.y}]}]})
        const requestedPoints=JSON.stringify(points)
        const woke=await until(`(()=>{const q=window.__091WakeProbe,ps=[...document.querySelectorAll('.player')],vs=[...document.querySelectorAll('video.player-video')],p=ps.length===1?ps[0]:null,v=vs.length===1?vs[0]:null,b=p?.querySelector('.player-bottom');
          const requested=${requestedPoints},observedPair=q?.moves?.some((m,i)=>requested.slice(0,-1).some((a,j)=>m.x===a.x&&m.y===a.y&&q.moves.slice(i+1).some(n=>n.x===requested[j+1].x&&n.y===requested[j+1].y)));
          if(!q||q.p!==p||q.v!==v||q.src!==v?.currentSrc||q.preOwner?.p!==p||q.preOwner?.v!==v||q.preOwner?.src!==v.currentSrc||!q.pre?.hiddenClass||p?.classList.contains('is-recovering')||!b||!observedPair||p.classList.contains('controls-hidden'))return null;
          const cs=getComputedStyle(b);if(cs.display==='none'||cs.visibility==='hidden'||Number(cs.opacity)<=.01||cs.pointerEvents==='none')return null;
          return {moves:q.moves,pre:q.pre,hidden:false,opacity:cs.opacity,pointerEvents:cs.pointerEvents,samePlayer:q.p===p,sameVideo:q.v===v,sameSource:q.src===v.currentSrc}})()`,2500)
        note('091 actual trusted HUD wake '+label,JSON.stringify(woke??{targets:target.diag,actual:await js(`const q=window.__091WakeProbe,p=document.querySelector('.player'),v=document.querySelector('video.player-video');return {moves:q?.moves??[],hidden:p?.classList.contains('controls-hidden'),samePlayer:q?.p===p,sameVideo:q?.v===v,sameSource:q?.src===v?.currentSrc}`)}))
        assert.ok(woke,'Actual trusted player movement did not reveal the HUD')
      }finally{await js('window.__091WakeProbe?.controller.abort();delete window.__091WakeProbe;delete window.__091WakePre;return true').catch(()=>{})}
    }
    await reveal091('initial-control-hub')
    await clickReady091('[data-testid="player-control-hub-btn"]','control-hub')
    assert(await until("document.querySelector('[data-testid=player-control-hub-btn]')?.getAttribute('aria-expanded')==='true'&&!!document.querySelector('.player-drawer[data-player-drawer=controls]')"),'Actual Playback Control Hub did not open')
    await clickReady091('.player-drawer[data-player-drawer=controls] [data-testid="pch-cat-subtitles"]','subtitles-category')
    assert(await until("document.querySelector('.player-drawer[data-player-drawer=controls] [data-testid=pch-sub-subtitles]')&&[...document.querySelectorAll('.pch-slider-row')].some(l=>l.textContent.includes('Font Size'))&&document.querySelector('.player input[type=file]')"),'Actual Subtitle Appearance Studio did not mount')
    // Exercise Kinora's real Load caption action first. The selected-file handler
    // deliberately rejects change events lacking its current media/picker scope.
    // Intercept only the OS chooser's DOM click; the trusted user click still
    // reaches the production action and sets its own scope. No owner/state/track
    // injection or fabricated cue event. Selecting fixture bytes is not proof
    // of the physical OS file chooser.
    const load091='.player-drawer[data-player-drawer=controls] [data-testid=pch-sub-subtitles] .pch-grid-2:not([role]) > button:last-child'
    await js(`const buttons=[...document.querySelectorAll(arguments[0])], inputs=[...document.querySelectorAll('.player input[type=file][accept=".srt,.vtt"]')],v=document.querySelector('video.player-video');
      if(buttons.length!==1||buttons[0].textContent.trim()!=='Load .srt / .vtt File'||inputs.length!==1||!v||v.paused||!v.currentSrc)throw Error('Exact native caption chooser or advancing playback missing');
      const input=inputs[0],button=buttons[0], receipt={button,input,v,src:v.currentSrc,trusted:0,opened:0,changed:0};
      button.addEventListener('click',e=>{if(e.isTrusted)receipt.trusted++},{once:true,capture:true});
      input.addEventListener('click',e=>{e.preventDefault();receipt.opened++},{once:true});
      input.addEventListener('change',()=>{receipt.changed++},{once:true,capture:true});
      window.__091CaptionSelection=receipt;return true`,load091)
    const captionDiagnostic091=()=>js(`const r=window.__091CaptionSelection,v=document.querySelector('video.player-video');
      return {trusted:r?.trusted,opened:r?.opened,changed:r?.changed,sameVideo:v===r?.v,sameSource:v?.currentSrc===r?.src,route:decodeURIComponent(location.pathname),currentTime:v?.currentTime,paused:v?.paused,ready:v?.readyState,width:v?.videoWidth,height:v?.videoHeight,
      tracks:[...(v?.querySelectorAll('track')??[])].map(e=>({label:e.label,readyState:e.readyState,mode:e.track.mode,cueCount:e.track.cues?.length??0,active:[...(e.track.activeCues??[])].map(c=>({text:c.text,start:c.startTime,end:c.endTime}))})),
      selectedFile:document.querySelector('[aria-label="Loaded external captions"]')?.textContent??null}`)
    try{
      await clickReady091(load091,'load-caption-file')
      assert(await until(`window.__091CaptionSelection?.trusted===1&&window.__091CaptionSelection?.opened===1`),'Actual trusted Load caption action did not open its owned picker')
      await js(`const r=window.__091CaptionSelection,v=document.querySelector('video.player-video');
        if(!r?.input?.isConnected||r.v!==v||r.src!==v.currentSrc||v.paused||!Number.isFinite(v.currentTime)||v.currentTime<0||v.currentTime>=590||r.trusted!==1||r.opened!==1)throw Error('Owned native caption selection no longer matches advancing decoder');
        const start=Math.max(0,Math.floor(v.currentTime)-1),end=Math.min(600,start+60);
        const stamp=seconds=>String(Math.floor(seconds/3600)).padStart(2,'0')+':'+String(Math.floor(seconds/60)%60).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0')+'.000';
        r.expectedCue={start,end};
        const vtt='WEBVTT\\n\\n'+stamp(start)+' --> '+stamp(end)+'\\nOwned native readability cue.\\n';
        const dt=new DataTransfer();dt.items.add(new File([vtt],'owned-091.vtt',{type:'text/vtt'}));
        r.input.files=dt.files;r.input.dispatchEvent(new Event('change',{bubbles:true}));return true`)
      const cue=await until(`(()=>{const r=window.__091CaptionSelection,v=document.querySelector('video.player-video');
        if(!v||v!==r?.v||v.currentSrc!==r.src||v.paused||v.readyState<2||v.videoWidth<=0||v.videoHeight<=0||r.changed!==1)return null;
        const tracks=[...v.querySelectorAll('track')].filter(e=>e.label==='owned-091'&&e.readyState===2&&e.track.mode==='showing');
        if(tracks.length!==1||!document.querySelector('[aria-label="Loaded external captions"]')?.textContent.includes('owned-091.vtt'))return null;
        const active=[...(tracks[0].track.activeCues??[])].find(c=>c.text==='Owned native readability cue.'&&c.startTime===r.expectedCue?.start&&c.endTime===r.expectedCue?.end&&v.currentTime>=c.startTime&&v.currentTime<c.endTime);
        if(!active)return null;r.ownedTrack=tracks[0];r.ownedTextTrack=tracks[0].track;
        return {time:v.currentTime,start:active.startTime,end:active.endTime}})()`,10000)
      assert.ok(cue,'Actual subtitle cue not active')
      note('091 real owned caption selection and decoder cue',JSON.stringify({cue,selection:await captionDiagnostic091()}))
    }catch(error){
      try{note('091 native caption selection failure',JSON.stringify(await captionDiagnostic091()));await capture('091-caption-selection-failure.png')}catch{}
      throw error
    }
    const font=await js("const s=[...document.querySelectorAll('label.pch-slider-row')].find(l=>l.textContent.includes('Font Size'))?.querySelector('input'); if(!s)return null;s.focus();return Number(s.value)")
    assert.ok(Number.isInteger(font)&&font>=75&&font<=175)
    const activeOwnedCue091=(size,afterTime=-1)=>until(`(()=>{const r=window.__091CaptionSelection,v=document.querySelector('video.player-video'),track=r?.ownedTrack,t=r?.ownedTextTrack,expected=r?.expectedCue;
      if(!r||v!==r.v||v.currentSrc!==r.src||v.paused||v.readyState<2||v.currentTime<=${afterTime}||!track?.isConnected||track.parentElement!==v||track.track!==t||track.readyState!==2||t?.mode!=='showing'||v.style.getPropertyValue('--cue-font-size')!==${JSON.stringify(size)}||!document.querySelector('[aria-label="Loaded external captions"]')?.textContent.includes('owned-091.vtt'))return null;
      const active=[...(t.activeCues??[])].find(c=>c.text==='Owned native readability cue.'&&c.startTime===expected?.start&&c.endTime===expected?.end&&v.currentTime>=c.startTime&&v.currentTime<c.endTime);
      return active?{time:v.currentTime,start:active.startTime,end:active.endTime,size:${JSON.stringify(size)}}:null})()`)
    await pressKey('\uE010') // End
    const enlarged=await activeOwnedCue091('175%')
    assert.ok(enlarged,'Exact owned active cue must remain visible at 175% on advancing decoder')
    await capture('091-native-readability.png')
    // Record a separate unobstructed native video frame. The active cue and
    // CSS size are measured on the identical decoder; visual raster inspection
    // of the captured image remains separate from the DOM receipt.
    if(!await js('return !!document.querySelector(\'.player-drawer[data-player-drawer=controls]\')'))throw new Error('Actual readability controls missing before close')
    await clickStableNative('[aria-label="Close Playback Control Hub"]','091-caption-readability-close')
    const unobstructedCondition091=`(()=>{const r=window.__091CaptionSelection,v=document.querySelector('video.player-video'),track=r?.ownedTrack,t=r?.ownedTextTrack,p=document.querySelector('.player'),bottom=document.querySelector('.player-bottom');
      if(!r||v!==r.v||v.currentSrc!==r.src||v.paused||v.readyState<2||v.currentTime<=${enlarged.time+.15}||!track?.isConnected||track.parentElement!==v||track.track!==t||track.readyState!==2||t?.mode!=='showing'||v.style.getPropertyValue('--cue-font-size')!=='175%'||!p?.classList.contains('controls-hidden')||document.querySelector('.player-drawer'))return null;
      if(bottom){const cs=getComputedStyle(bottom),rect=bottom.getBoundingClientRect();if(cs.display!=='none'&&cs.visibility!=='hidden'&&Number(cs.opacity)>.01&&rect.top<innerHeight&&rect.bottom>0)return null}
      const cue=[...(t.activeCues??[])].find(c=>c.text==='Owned native readability cue.'&&c.startTime===r.expectedCue?.start&&c.endTime===r.expectedCue?.end&&v.currentTime>=c.startTime&&v.currentTime<c.endTime);
      return cue?{time:v.currentTime,start:cue.startTime,end:cue.endTime,size:'175%',controlsHidden:true}:null})()`
    const unobstructed=await until(unobstructedCondition091,10000)
    assert.ok(unobstructed,'Identical advancing enlarged native cue must remain active with controls hidden')
    note('091 actual native cue with unobstructed HUD',JSON.stringify(unobstructed))
    const readabilityPng091=await capture('091-native-readability-unobstructed.png')
    const afterCapture091=await js('return ('+unobstructedCondition091+')')
    assert.ok(afterCapture091&&afterCapture091.time>=unobstructed.time&&afterCapture091.start===unobstructed.start&&afterCapture091.end===unobstructed.end,'Captured native readability image must be bracketed by the same advancing owned cue and hidden HUD')
    const raster091=readCaptionRaster(readabilityPng091)
    note('091 actual native caption raster paired receipt',JSON.stringify({before:unobstructed,after:afterCapture091,raster:raster091}))
    assert.ok(raster091.pass,'Actual native authored white-caption raster must show contrasting glyph edges and safe inset: '+JSON.stringify(raster091))
    await reveal091('readability-reopen-hub')
    await clickReady091('[data-testid="player-control-hub-btn"]','readability-reopen-hub')
    assert(await until("document.querySelector('[data-testid=player-control-hub-btn]')?.getAttribute('aria-expanded')==='true'&&!!document.querySelector('.player-drawer[data-player-drawer=controls]')"),'Actual readability controls did not reopen')
    if(!await js("return !!document.querySelector('.player-drawer[data-player-drawer=controls] [data-testid=pch-sub-subtitles]')"))await clickReady091('.player-drawer[data-player-drawer=controls] [data-testid="pch-cat-subtitles"]','readability-reopen-subtitles')
    assert(await until("document.querySelector('.player-drawer[data-player-drawer=controls] [data-testid=pch-sub-subtitles]')&&[...document.querySelectorAll('.pch-slider-row')].some(l=>l.textContent.includes('Font Size'))"),'Actual subtitle controls did not reopen')
    assert(await js("const s=[...document.querySelectorAll('label.pch-slider-row')].find(l=>l.textContent.includes('Font Size'))?.querySelector('input');if(!s||Number(s.value)!==175)return false;s.focus();return document.activeElement===s"),'Exact enlarged slider did not restore real keyboard focus')
    const waitFont091=async(size)=>{
      const settled=await until(`(()=>{const sliders=[...document.querySelectorAll('.player-drawer[data-player-drawer="controls"] label.pch-slider-row')].filter(l=>l.querySelector('span')?.textContent==='Font Size').map(l=>l.querySelector('input[type="range"]'));const s=sliders[0],v=document.querySelector('video.player-video');return sliders.length===1&&s&&s===document.activeElement&&Number(s.value)===${size}&&v===window.__091CaptionSelection?.v&&v.style.getPropertyValue('--cue-font-size')===${JSON.stringify(size+'%')}})()`,3000)
      if(!settled)note('091 font restore step failed',JSON.stringify({expected:size,actual:await js(`const s=[...document.querySelectorAll('label.pch-slider-row')].find(l=>l.querySelector('span')?.textContent==='Font Size')?.querySelector('input');const v=document.querySelector('video.player-video');return {value:s?.value,focused:s===document.activeElement,css:v?.style.getPropertyValue('--cue-font-size'),time:v?.currentTime}`)}))
      assert.ok(settled,'Native caption range did not settle at '+size+'%')
    }
    await pressKey('\uE011') // Home
    await waitFont091(75)
    for(let n=80;n<=font;n+=5){await pressKey('\uE014');await waitFont091(n)} // ArrowRight
    const restored=await activeOwnedCue091(font+'%',unobstructed.time+.15)
    assert.ok(restored,'Exact owned active cue must remain visible at restored font size')
    note('091 real owned cue before removal',JSON.stringify({enlarged,restored}))
    const remove091='.player-drawer[data-player-drawer=controls] [aria-label="Loaded external captions"] button'
    assert(await js(`const buttons=[...document.querySelectorAll(arguments[0])];return buttons.length===1&&buttons[0].textContent.trim()==='Remove loaded file'`,remove091),'Exact owned Remove loaded file action missing')
    await clickStableNative(remove091,'091-remove-caption',{scroll:true})
    const removed=await until(`(()=>{const r=window.__091CaptionSelection,v=document.querySelector('video.player-video'),track=r?.ownedTrack,t=r?.ownedTextTrack;
      if(!r||v!==r.v||v.currentSrc!==r.src||v.paused||v.readyState<2||v.currentTime<=${restored.time+.25}||v.currentTime>=r.expectedCue.end)return null;
      if(!track||!t||track.isConnected||track.parentNode!==null||t.mode!=='disabled'||
        [...v.textTracks].some(row=>row===t&&row.mode!=='disabled')||
        [...v.querySelectorAll('track')].some(row=>row===track||row.label==='owned-091')||
        document.querySelector('[aria-label="Loaded external captions"]'))return null;
      return {time:v.currentTime,ownedTrackPresent:false,detached:true,mode:t.mode,selectedLabelAbsent:true}})()`)
    assert.ok(removed,'Trusted removal must retire exact owned track and label before cue expiry while same decoder advances')
    note('091 exact owned caption retirement',JSON.stringify(removed))
    await pointerClickSel('[aria-label="Close Playback Control Hub"]')
    ok('actual native cue enlarge, restore and remove without stopping playback',!!(await playing(10000,1)))
    // Genuine regular preset cancellation; no time fast-forward or fake pause.
    await options();await choose('15 minutes')
    assert(await until("document.querySelector('[data-testid=player-sleep-timer-badge]')"))
    await pointerClickSel('[data-testid="player-sleep-timer-badge"]')
    assert(await until("!document.querySelector('[data-testid=player-sleep-timer-badge]')"))
    ok('ordinary native timer cancelled without stopping exact decoder',!!(await playing(10000,1)))
    // Generate a real owned XMLTV programme with a short deadline for a real rolling stream.
    // All timing is observed wall/monotonic elapsed, not clock injection or a short product preset.
    const stop=Math.floor(Date.now()/1000)*1000+65000
    const xmlTime=t=>new Date(t).toISOString().replace(/[-:T]/g,'').slice(0,14)+' +0000'
    fs.writeFileSync(FX+'/sleep-091.xml',`<tv><channel id="fm.live"><display-name>Format Live</display-name></channel>
      <programme channel="fm.live" start="${xmlTime(stop-600000)}" stop="${xmlTime(stop)}"><title>Owned native timer programme</title></programme>
      <programme channel="fm.live" start="${xmlTime(stop)}" stop="${xmlTime(stop+600000)}"><title>Following native programme</title></programme></tv>`)
    const guide=await addUrl(S1+'/sleep-091.xml','091 Guide',{guide:true})
    assert.ok(/Guide read: 1 channels?/.test(guide??''),'Actual authored guide not admitted')
    assert.ok(await until(`location.pathname==='/sources'`,15000),'Guide preview never received durable Add Source acknowledgement')
    await open091('programme-timer')
    // A real rolling HLS decoder can advance several seconds behind broadcast.
    // The production programme timer deliberately refuses delayed playback.
    const programmeTitle091='Owned native timer programme'
    const timerChoice091='End of show ('+programmeTitle091+')'
    const timerDiagnostic091=()=>js(`const v=document.querySelector('video.player-video'),r=v?.seekable,edge=r&&r.length>0?r.end(r.length-1):null,start=r&&r.length>0?r.start(r.length-1):null;
      return {same:v===window.__091ProgrammeVideo,route:decodeURIComponent(location.pathname),sameSource:v?.currentSrc===window.__091ProgrammeSource,time:v?.currentTime,edge,start,lag:edge===null||!v?null:edge-v.currentTime,paused:v?.paused,seeking:v?.seeking,ready:v?.readyState,
        liveBadge:document.querySelector('[data-testid=live-edge-badge]')?.textContent??null,delayedBadge:document.querySelector('[data-testid=timeshift-delay-badge]')?.textContent??null,
        headerStatus:document.querySelector('.player-live-badge')?.textContent??null,timelineStatus:document.querySelector('[data-testid=live-dual-timeline] .live-dual-pill')?.textContent??null,buffered:v?[...Array(v.buffered.length)].map((_,i)=>[v.buffered.start(i),v.buffered.end(i)]):[],
        guideTimeline:!!document.querySelector('[data-testid=live-dual-timeline]'),noGuideTimeline:!!document.querySelector('[data-testid=live-no-epg-timeline]'),
        currentProgramme:document.querySelector('.player')?.textContent.includes(arguments[0])??false,
        choices:[...document.querySelectorAll('.menu-item')].map(e=>e.textContent.trim())}`,programmeTitle091)
    await js("const v=document.querySelector('video.player-video');if(!v||!v.currentSrc)throw Error('Missing exact decoder');window.__091ProgrammeVideo=v;window.__091ProgrammeSource=v.currentSrc;window.__091ProgrammeRoute=location.pathname;return true")
    const guideReady091=`(()=>{const v=document.querySelector('video.player-video');return v===window.__091ProgrammeVideo&&v.currentSrc===window.__091ProgrammeSource&&location.pathname===window.__091ProgrammeRoute&&document.querySelector('[data-testid=live-dual-timeline]')&&!document.querySelector('[data-testid=live-no-epg-timeline]')&&document.querySelector('.player')?.textContent.includes(${JSON.stringify(programmeTitle091)})})()`
    const menuGeometry091=`(()=>{const panes=[...document.querySelectorAll('.menu-pop[aria-label="Playback options"],.player-compact-menu[aria-label="Playback options"]')],pane=panes.length===1?panes[0]:null;
      const items=pane?[...pane.querySelectorAll('button.menu-item')].filter(e=>e.textContent.trim()===${JSON.stringify(timerChoice091)}):[],item=items.length===1?items[0]:null;
      const rect=e=>{if(!e)return null;const r=e.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}};
      const p=rect(pane),b=rect(item),x=b?Math.floor(b.left+b.width/2):null,y=b?Math.floor(b.top+b.height/2):null,hit=b?document.elementFromPoint(x,y):null;
      const hitOwned=!!(pane&&item&&b.width&&b.height&&b.top>=Math.max(0,p.top)&&b.bottom<=Math.min(innerHeight,p.bottom)&&b.left>=Math.max(0,p.left)&&b.right<=Math.min(innerWidth,p.right)&&hit&&(hit===item||item.contains(hit)));
      return {paneCount:panes.length,itemCount:items.length,pane:p,item:b,scrollTop:pane?.scrollTop??null,scrollHeight:pane?.scrollHeight??null,clientHeight:pane?.clientHeight??null,hitOwned,hit:hit?{tag:hit.tagName,role:hit.getAttribute('role'),class:String(hit.className).slice(0,120)}:null}})()`
    const scrollProgrammeChoice091=async()=>{
      const before=await until(`(()=>{const g=(${menuGeometry091});return g.paneCount===1&&g.itemCount===1?g:null})()`,5000)
      assert.ok(before,'Exact live programme option was not mounted in Playback options')
      note('091 actual timer option before native scroll',JSON.stringify(before))
      for(let attempt=0;attempt<4;attempt++){
        const geometry=await js('return ('+menuGeometry091+')');if(geometry.hitOwned)return geometry
        const plan=await js(`const panes=[...document.querySelectorAll('.menu-pop[aria-label="Playback options"],.player-compact-menu[aria-label="Playback options"]')],pane=panes.length===1?panes[0]:null;
          if(!pane||!(${guideReady091})||pane.scrollHeight<=pane.clientHeight)return null;
          const items=[...pane.querySelectorAll('button.menu-item')].filter(e=>e.textContent.trim()===${JSON.stringify(timerChoice091)});if(items.length!==1)return null;
          const r=pane.getBoundingClientRect(),b=items[0].getBoundingClientRect(),l=Math.max(0,r.left),t=Math.max(0,r.top),w=Math.min(innerWidth,r.right)-l,h=Math.min(innerHeight,r.bottom)-t;
          if(w<20||h<20)return null;const points=[];
          const owned=(x,y)=>{const hit=document.elementFromPoint(x,y);return hit&&pane.contains(hit)};
          for(const fy of [.5,.3,.7])for(const fx of [.5,.3,.7]){const x=Math.floor(l+w*fx),y=Math.floor(t+h*fy);if(owned(x,y))points.push({x,y});}
          const point=points[0],alternate=point&&points.find(q=>q.x!==point.x&&Math.abs(q.x-point.x)>=Math.max(12,w*.15)&&q.y===point.y);
          if(!point||!alternate)return null;const delta=Math.round(b.top+b.height/2-(t+h/2)),distance=Math.round(Math.max(-pane.scrollTop,Math.min(pane.scrollHeight-pane.clientHeight-pane.scrollTop,delta)));
          if(!distance)return null;window.__091MenuWheel?.controller.abort();const controller=new AbortController(),probe={controller,pane,before:pane.scrollTop,trusted:0,moves:[],wheels:[],scrolls:[]};window.__091MenuWheel=probe;
          pane.addEventListener('mousemove',e=>{if(e.isTrusted&&e.buttons===0&&e.composedPath().includes(pane)&&owned(e.clientX,e.clientY)&&probe.moves.length<128)probe.moves.push({x:e.clientX,y:e.clientY})},{capture:true,passive:true,signal:controller.signal});
          window.addEventListener('wheel',e=>{const inPane=e.composedPath().includes(pane),atOwned=!!owned(e.clientX,e.clientY),direction=Math.sign(e.deltaY);
            if(probe.wheels.length<64)probe.wheels.push({trusted:e.isTrusted,inPane,atOwned,x:e.clientX,y:e.clientY,dy:e.deltaY,mode:e.deltaMode,defaultPrevented:e.defaultPrevented,target:e.target instanceof Element?e.target.tagName:null});
            if(e.isTrusted&&inPane&&direction===Math.sign(distance))probe.trusted++},{capture:true,passive:true,signal:controller.signal});
          pane.addEventListener('scroll',e=>{if(e.isTrusted&&e.target===pane&&probe.scrolls.length<64)probe.scrolls.push(pane.scrollTop)},{capture:true,passive:true,signal:controller.signal});
          return {...point,alternate,deltaY:distance,before:probe.before}`)
        assert.ok(plan,'Exact option clipped but no genuine scrollable, hit-owned Playback options target')
        try{
          // WebKit can route an independent wheel source to the current native
          // mouse position even when the wheel action supplies viewport
          // coordinates. First place the existing mouse over this exact pane
          // and prove trusted B→A movement on the actual scroll owner.
          for(const point of [{x:plan.x,y:plan.y},plan.alternate,{x:plan.x,y:plan.y}])await wd('POST',`${S}/actions`,{actions:[{type:'pointer',id:'native-control-mouse',parameters:{pointerType:'mouse'},actions:[{type:'pointerMove',duration:80,origin:'viewport',x:point.x,y:point.y}]}]})
          const poised=await until(`(()=>{const q=window.__091MenuWheel,g=(${menuGeometry091}),p=q?.pane,hit=document.elementFromPoint(${plan.x},${plan.y});
            return q&&p.isConnected&&p===document.querySelector('.menu-pop[aria-label="Playback options"],.player-compact-menu[aria-label="Playback options"]')&&p.scrollTop===q.before&&g.itemCount===1&&(${guideReady091})&&hit&&p.contains(hit)&&q.moves.some((m,i)=>m.x===${plan.alternate.x}&&m.y===${plan.alternate.y}&&q.moves.slice(i+1).some(n=>n.x===${plan.x}&&n.y===${plan.y}))?{moves:q.moves}:null})()`,2500)
          note('091 actual trusted pointer poised for menu wheel',JSON.stringify(poised??{plan,trace:await js('const q=window.__091MenuWheel;return {moves:q?.moves??[],wheels:q?.wheels??[],scrolls:q?.scrolls??[],samePane:!!q?.pane.isConnected,currentTop:q?.pane.scrollTop??null}')}))
          assert.ok(poised,'Actual native pointer never entered the exact scroll owner before wheel delivery')
          await wd('POST',`${S}/actions`,{actions:[{type:'wheel',id:'native-programme-wheel',actions:[{type:'scroll',duration:100,origin:'viewport',x:plan.x,y:plan.y,deltaX:0,deltaY:plan.deltaY}]}]})
          const moved=await until(`(()=>{const q=window.__091MenuWheel,g=(${menuGeometry091});return q?.pane.isConnected&&q.pane===document.querySelector('.menu-pop[aria-label="Playback options"],.player-compact-menu[aria-label="Playback options"]')&&(${guideReady091})&&q.trusted>0&&Number.isFinite(g.scrollTop)&&q.pane.scrollTop===g.scrollTop&&Math.sign(g.scrollTop-q.before)===Math.sign(${plan.deltaY})?{trusted:q.trusted,before:q.before,after:g.scrollTop,geometry:g,wheels:q.wheels,scrolls:q.scrolls}:null})()`,2500)
          const trace=await js('const q=window.__091MenuWheel;return {moves:q?.moves??[],wheels:q?.wheels??[],scrolls:q?.scrolls??[],samePane:!!q?.pane.isConnected,currentTop:q?.pane.scrollTop??null}')
          note('091 actual trusted menu wheel',JSON.stringify(moved??{plan,trace,geometry:await js('return ('+menuGeometry091+')')}))
          assert.ok(moved,'Native wheel did not produce observed trusted scrolling in the exact menu pane')
        }finally{await js('window.__091MenuWheel?.controller.abort();delete window.__091MenuWheel;return true').catch(()=>{})}
      }
      const after=await js('return ('+menuGeometry091+')');assert.ok(after.hitOwned,'Exact programme option still clipped after bounded native scrolling');return after
    }
    // Jump to Live intentionally lands 0.5s behind the rolling seekable end.
    // The next actual 2s segment may arrive while the current tail buffers.
    // Do not mistake a momentary menu option or READY2 tail for live playback.
    const liveSelection091=`(()=>{const v=document.querySelector('video.player-video'),r=v?.seekable,menu=[...document.querySelectorAll('button.menu-item')].filter(e=>e.textContent.trim()===${JSON.stringify(timerChoice091)});
      if(!(${guideReady091})||v!==window.__091ProgrammeVideo||v.currentSrc!==window.__091ProgrammeSource||v.paused||v.seeking||v.readyState<3||v.videoWidth<=0||!r?.length||r.end(r.length-1)<=r.start(r.length-1)||menu.length!==1||menu[0].disabled||!document.querySelector('[data-testid=live-edge-badge]')||document.querySelector('[data-testid=timeshift-delay-badge]')||!document.querySelector('[data-testid=live-dual-timeline] .live-dual-pill.is-live'))return null;
      const time=v.currentTime,edge=r.end(r.length-1),lag=edge-time;let future=0;
      for(let i=0;i<v.buffered.length;i++)if(v.buffered.start(i)<=time&&v.buffered.end(i)>=time)future=Math.max(future,v.buffered.end(i)-time);
      if(!Number.isFinite(lag)||lag<.5||lag>4||future<.5)return null;
      const geometry=(${menuGeometry091});if(!geometry.hitOwned)return null;
      return {time,edge,lag,future,ready:v.readyState,header:document.querySelector('[data-testid=live-edge-badge]').textContent,timeline:document.querySelector('[data-testid=live-dual-timeline] .live-dual-pill.is-live').textContent}})()`
    // The rolling decoder can naturally cross the product's rounded 4s
    // delayed boundary between a state sample and the menu click. Qualify
    // the real retained window with spare headroom and recheck it at the
    // trusted click and at the same DOM observation as the negative claim.
    const delayedSelection091=`(()=>{const v=document.querySelector('video.player-video'),r=v?.seekable,header=document.querySelector('[data-testid=timeshift-delay-badge]'),pill=document.querySelector('[data-testid=live-dual-timeline] .live-dual-pill.is-delayed');
      if(!(${guideReady091})||!r?.length||v.paused||v.seeking||v.readyState<3||v.videoWidth<=0||!header||!pill||document.querySelector('[data-testid=live-edge-badge]'))return null;
      const time=v.currentTime,start=r.start(r.length-1),edge=r.end(r.length-1),lag=edge-time;let future=0;
      for(let i=0;i<v.buffered.length;i++)if(v.buffered.start(i)<=time&&v.buffered.end(i)>=time)future=Math.max(future,v.buffered.end(i)-time);
      if(![time,start,edge,lag,future].every(Number.isFinite)||edge<=start||lag<8||future<1)return null;
      return {time,start,edge,lag,future,ready:v.readyState,header:header.textContent,timeline:pill.textContent,route:location.pathname,observedAt:performance.now()}})()`
    try{
      assert(await until(guideReady091,10000),'Actual owned programme timeline unavailable after guide admission')
      note('091 actual guide programme before eligibility',JSON.stringify(await timerDiagnostic091()))
      await reveal091('programme-delayed-hud')
      const initialDelay=await js('return ('+delayedSelection091+')')
      if(!initialDelay||initialDelay.lag<10){
        // Use the ordinary 15-second retained-window control even when the
        // initial decoder is technically delayed but has too little margin.
        const rewindBefore=await until(`(()=>{const v=document.querySelector('video.player-video'),r=v?.seekable;
          if(!(${guideReady091})||!r?.length||v.paused||v.seeking||v.readyState<2||v.videoWidth<=0)return null;
          const time=v.currentTime,start=r.start(r.length-1),edge=r.end(r.length-1);
          return [time,start,edge].every(Number.isFinite)&&edge-start>=12&&time-start>=2?{time,start,edge}:null})()`,10000)
        assert.ok(rewindBefore,'Actual retained window never exposed enough seekable history for a delayed programme test')
        await reveal091('programme-delayed-rewind-hud')
        await clickReady091('[data-testid="timeshift-rewind-btn"]','programme-delayed-rewind')
        const rewound=await until(`(()=>{const q=(${delayedSelection091});return q&&q.lag>=10&&q.time<${rewindBefore.time-.5}?q:null})()`,10000)
        assert.ok(rewound,'Actual retained-window rewind did not move the same advancing decoder behind the live edge')
        note('091 actual retained-window delayed rewind',JSON.stringify({before:rewindBefore,after:rewound}))
      }
      await js('delete window.__091DelayedHealthy;return true')
      const delayedHealthy=await until(`(()=>{const q=(${delayedSelection091});if(!q||q.lag<10){delete window.__091DelayedHealthy;return null}
        const previous=window.__091DelayedHealthy;if(!previous||q.observedAt-previous.observedAt>1500||q.time<previous.time){window.__091DelayedHealthy=q;return null}
        return q.time>=previous.time+.12?{previous,current:q}:null})()`,10000)
      assert.ok(delayedHealthy,'Actual retained-window decoder never advanced with sufficient delayed programme headroom')
      note('091 actual sustained delayed programme eligibility',JSON.stringify(delayedHealthy))
      await reveal091('programme-delayed-options-hud')
      const delayedClickArmed=await js(`const items=[...document.querySelectorAll('button[aria-label="Playback options"]')];if(items.length!==1||!(${delayedSelection091}))return false;
        const button=items[0],controller=new AbortController(),probe={controller,count:0,eligible:null};window.__091DelayedClick=probe;
        button.addEventListener('click',event=>{if(event.isTrusted&&(event.target===button||button.contains(event.target))){probe.count++;probe.eligible=(${delayedSelection091})}},{capture:true,signal:controller.signal});return true`)
      assert.ok(delayedClickArmed,'Actual delayed owner was no longer qualified before opening playback options')
      let delayedClick
      try{
        await clickReady091('button[aria-label="Playback options"]','programme-delayed-options')
        delayedClick=await js('const p=window.__091DelayedClick;return {count:p?.count??0,eligible:p?.eligible??null}')
        assert.ok(delayedClick.count===1&&delayedClick.eligible,'Actual trusted playback-options click must still belong to the same sufficiently delayed decoder')
      }finally{await js('window.__091DelayedClick?.controller.abort();delete window.__091DelayedClick;delete window.__091DelayedHealthy;return true').catch(()=>{})}
      const delayedMenu=await until(`(()=>{const q=(${delayedSelection091}),panes=[...document.querySelectorAll('.menu-pop[aria-label="Playback options"],.player-compact-menu[aria-label="Playback options"]')];
        if(!q||panes.length!==1)return null;
        const labels=[...panes[0].querySelectorAll('button.menu-item')].map(e=>e.textContent.trim());
        return labels.filter(label=>label==='15 minutes').length===1?{owner:q,endChoices:labels.filter(label=>label.startsWith('End of show ('))}:null})()`,5000)
      assert.ok(delayedMenu,'Actual sufficiently delayed decoder and playback-options menu did not coexist at the negative assertion')
      assert.deepEqual(delayedMenu.endChoices,[],'Delayed owner must not offer current broadcast programme end')
      note('091 actual delayed owner refuses current programme timer',JSON.stringify({healthy:delayedHealthy,click:delayedClick,menu:delayedMenu,decoder:await timerDiagnostic091()}))
      await capture('091-native-programme-delayed.png')
      await pressEscape()
      assert(await until(`![...document.querySelectorAll('.menu-item')].some(b=>b.textContent.includes('15 minutes'))&&(${guideReady091})`),'Playback options did not close on the same owned programme')
      await reveal091()
      await clickReady091('[data-testid="jump-to-live-btn"]','programme-jump-live')
      const liveEdge091=`(()=>{const v=document.querySelector('video.player-video'),r=v?.seekable;
        return v===window.__091ProgrammeVideo&&v.currentSrc===window.__091ProgrammeSource&&r?.length&&r.end(r.length-1)>r.start(r.length-1)&&Math.round(Math.max(0,r.end(r.length-1)-v.currentTime))<=4&&!v.paused&&!v.seeking&&v.readyState>=2&&v.videoWidth>0&&!!document.querySelector('[data-testid=live-edge-badge]')&&!document.querySelector('[data-testid=timeshift-delay-badge]')})()`
      assert(await until(`(${liveEdge091})&&(${guideReady091})`,15000),'Actual Jump to Live did not establish the owned live programme')
      note('091 actual same decoder at live edge',JSON.stringify(await timerDiagnostic091()))
      await capture('091-native-programme-live-edge.png')
      await reveal091()
      await clickReady091('[aria-label="Playback options"]','programme-live-options')
      const scrolled=await scrollProgrammeChoice091()
      assert.ok(scrolled.hitOwned,'Exact timer option must be fully visible and hit-owned before decoder qualification')
      note('091 actual timer option after native scroll',JSON.stringify(scrolled))
      await js('delete window.__091ProgrammeHealthy;return true')
      const healthy=await until(`(()=>{const q=(${liveSelection091});if(!q||q.future<1||q.lag<1){delete window.__091ProgrammeHealthy;return null}
        const previous=window.__091ProgrammeHealthy;if(!previous){window.__091ProgrammeHealthy=q;return null;}
        return q.time>=previous.time+.12?{previous,current:q}:null})()`,10000)
      assert.ok(healthy,'Actual rolling decoder never established sustained buffered live-edge programme eligibility and exact menu option')
      note('091 actual sustained live-edge timer eligibility',JSON.stringify(healthy))
    }catch(error){
      try{note('091 native programme acceptance failure',JSON.stringify({decoder:await timerDiagnostic091(),menu:await js('return ('+menuGeometry091+')')}));await capture('091-native-programme-failure.png')}catch{}
      throw error
    }
    const owner=await js("const v=document.querySelector('video.player-video');window.__091Owner=v;window.__091Pause=[];v.addEventListener('pause',e=>{if(e.isTrusted)window.__091Pause.push({at:Date.now(),time:v.currentTime,src:v.currentSrc})});return {src:v.currentSrc,time:v.currentTime}")
    assert.ok(owner.src)
    assert.ok(stop-Date.now()>8000,'Fixture admitted too late to test the deadline')
    const armedProbe091=await js(`const items=[...document.querySelectorAll('button.menu-item')].filter(e=>e.textContent.trim()===arguments[0]);
      if(items.length!==1||!(${liveSelection091}))return false;
      const button=items[0],controller=new AbortController(),probe={controller,count:0,eligible:null};window.__091ProgrammeClick=probe;
      button.addEventListener('click',event=>{if(event.isTrusted&&(event.target===button||button.contains(event.target))){probe.count++;probe.eligible=(${liveSelection091})}},{capture:true,signal:controller.signal});return true`,timerChoice091)
    if(!armedProbe091){note('091 native live selection admission refused',JSON.stringify(await timerDiagnostic091()));await capture('091-native-programme-selection-failure.png')}assert.ok(armedProbe091,'Exact active buffered live programme not eligible just before trusted timer selection')
    try{
      await choose(timerChoice091)
      const clicked=await js('const p=window.__091ProgrammeClick;return {count:p?.count??0,eligible:p?.eligible??null}')
      note('091 actual trusted timer selection eligibility',JSON.stringify(clicked))
      assert.ok(clicked.count===1&&clicked.eligible,'Actual trusted timer selection must occur on the same buffered live decoder and exact owned programme')
    }catch(error){try{note('091 native programme selection failure',JSON.stringify(await timerDiagnostic091()));await capture('091-native-programme-selection-failure.png')}catch{};throw error}
    finally{await js('window.__091ProgrammeClick?.controller.abort();delete window.__091ProgrammeClick;delete window.__091ProgrammeHealthy;return true').catch(()=>{})}
    assert(await until("document.querySelector('[data-testid=player-sleep-timer-badge]')"))
    await capture('091-native-programme-armed.png')
    await wait(Math.max(0,stop-Date.now()-1500))
    const early=await js("const v=document.querySelector('video.player-video');return {same:v===window.__091Owner,src:v.currentSrc,paused:v.paused,time:v.currentTime,pauses:window.__091Pause.length,at:Date.now()}")
    assert.ok(early.same&&early.src===owner.src&&!early.paused&&early.pauses===0&&early.at<stop,'Decoder paused before actual programme end')
    const expiry=await until(`(()=>{const v=document.querySelector('video.player-video');return v===window.__091Owner&&v.paused&&window.__091Pause.length?window.__091Pause[0]:null})()`,5000)
    assert.ok(expiry&&expiry.src===owner.src&&expiry.at>=stop&&expiry.at<=stop+3500,'No exact owner pause at real programme deadline')
    await wait(1000)
    assert.equal(await js("return window.__091Pause.length"),1)
    assert(await until("!document.querySelector('[data-testid=player-sleep-timer-badge]')"))
    await capture('091-native-expired.png')
    ok('actual native confirmed programme timer waits then pauses exactly once',true,JSON.stringify({stop,early,expiry}))
    // Observe app resume only; this operator does not monitor host power-state APIs.
    // The timer leaves an ordinarily auto-hidden HUD. Wake the actual route
    // shell and require the specific dock Play button, not any mounted match.
    assert(await js(`const v=document.querySelector('video.player-video');return v===window.__091Owner&&v===window.__091ProgrammeVideo&&v.currentSrc===window.__091ProgrammeSource&&location.pathname===window.__091ProgrammeRoute&&v.paused&&!v.seeking&&window.__091Pause.length===1&&!document.querySelector('[data-testid=player-sleep-timer-badge]')`),'Expired playback owner or route changed before resume')
    const resumeProbe091=await js(`const v=document.querySelector('video.player-video'),controller=new AbortController(),probe={v,src:v.currentSrc,route:location.pathname,controller,events:[]};
      window.__091ResumeProbe=probe;for(const type of ['playing','timeupdate'])v.addEventListener(type,event=>{if(event.isTrusted&&event.target===v&&v.currentSrc===probe.src&&location.pathname===probe.route&&probe.events.length<64)probe.events.push({type,time:v.currentTime})},{capture:true,signal:controller.signal});return true`)
    assert.ok(resumeProbe091)
    try{
      await reveal091('programme-expired-resume')
      await clickReady091('.player-bottom button[aria-label="Play"]','programme-expired-resume')
      const resumed=await until(`(()=>{const probe=window.__091ResumeProbe,v=document.querySelector('video.player-video');
        if(!probe||v!==probe.v||v!==window.__091Owner||v!==window.__091ProgrammeVideo||v.currentSrc!==probe.src||v.currentSrc!==window.__091ProgrammeSource||location.pathname!==probe.route||location.pathname!==window.__091ProgrammeRoute||v.paused||v.seeking||v.readyState<2||v.currentTime<=${expiry.time+.2}||window.__091Pause.length!==1||document.querySelector('[data-testid=player-sleep-timer-badge]'))return null;
        return probe.events.some(e=>(e.type==='playing'||e.type==='timeupdate')&&e.time>${expiry.time+.2})?{time:v.currentTime,ready:v.readyState,events:probe.events,pauses:window.__091Pause.length}:null})()`,10000)
      assert.ok(resumed,'Trusted dock Play did not resume the exact expired decoder and route with advancing native events')
      note('091 actual native resume after programme expiry',JSON.stringify(resumed))
      await capture('091-native-programme-resumed.png')
    }catch(error){try{note('091 native programme resume failure',JSON.stringify({decoder:await timerDiagnostic091(),play:await nativeControlState('.player-bottom button[aria-label="Play"]')}));await capture('091-native-programme-resume-failure.png')}catch{};throw error}
    finally{await js('window.__091ResumeProbe?.controller.abort();delete window.__091ResumeProbe;return true').catch(()=>{})}
    ok('same native player resumes after timer; no OS power-state assertion',true)
  }

  if (phase === 'reader-258') {
    const {runReader258}=await import('./reader-258.mjs')
    await runReader258({app,FX,wd,S,go,until,js,jsAsync,pressKey,pressEscape,pointerClickSel,capture,wait,ok,note})
  }

  if (phase.startsWith('source-file-239-')) {
    const { runSourceFile239 }=await import('./source-file-239.mjs')
    const sendUserFile=async(selector,file)=>{
      const found=await wd('POST', `${S}/element`,{using:'css selector',value:selector})
      const id=found['element-6066-11e4-a52e-4f735466cecf']??found.ELEMENT
      assert.ok(id,'Actual file input missing')
      // Standard WebDriver file selection; no injected File/DataTransfer,
      // no synthetic change event and no opening a host file chooser.
      return wd('POST',`${S}/element/${id}/value`,{text:file,value:[...file]})
    }
    await runSourceFile239({phase,FX,go,until,js,jsAsync,pointerClickSel,pointerClickText,setValue,sendUserFile,capture,wait,ok,note})
  }

  if (phase.startsWith('download-090-')) {
    if (kind !== 'dev') throw new Error('Download #090 operator requires the qualified fixture-only development binary')
    const { runDownload090 } = await import('./download-090.mjs')
    await runDownload090({phase,FX,go,until,js,jsAsync,pointerClickSel,pointerClickText,clickStableNative,setValue,pressEscape,capture,wait,ok,note})
  }

  if (phase === 'podcast-credit-251' || phase === 'podcast-seek-250') {
    const manualSeek250=phase==='podcast-seek-250'
    // Two explicitly separate provenance arms: retained exact authorized audio
    // or a newly generated, qualified synthetic CI tone. Neither is browser-shaped IPC.
    const {createHash}=await import('node:crypto')
    const {resolve}=await import('node:path')
    const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
    const mode=process.env.KINORA_251_FIXTURE_MODE??'retained'
    assert.ok(['retained','generated-ci'].includes(mode),'Unsupported #251 fixture provenance')
    const mediaPath=process.env.KINORA_250_AUTHORED_MEDIA
    assert.ok(mediaPath,'Provide authorized retained audio or qualified generated CI audio')
    const fixtureRoot=resolve(process.env.KINORA_SMOKE_DIR??'/tmp/kinora-smoke')
    const retainedSha='15acbd5a7874d049c36c57a45e780ab76d5969cc853fe4d461f7aeafdaefc646'
    let qualifiedPath=mediaPath
    if(mode==='generated-ci'){
      const canonicalRoot=fs.realpathSync(fixtureRoot)
      const expected=resolve(canonicalRoot,'fx','podcast-251-ci.m4a')
      qualifiedPath=fs.realpathSync(mediaPath)
      // Check the actual canonical location before reading any encoded bytes.
      // No symlinked destination outside the owned fixture tree is accepted.
      assert.equal(qualifiedPath,expected,'Generated CI media must be the owned fixture')
    }
    const media=fs.readFileSync(qualifiedPath),mediaSha=sha(media)
    if(mode==='retained'){
      assert.equal(mediaSha,retainedSha,'Retained exact historical encoded media receipt differs')
    }else{
      assert.notEqual(mediaSha,retainedSha,'Generated fixture must remain distinct from the retained historical media')
      const proof=JSON.parse(fs.readFileSync(resolve(fixtureRoot,'evidence','podcast-251-fixture.json'),'utf8'))
      const probeBytes=fs.readFileSync(resolve(fixtureRoot,'evidence','podcast-251-fixture-ffprobe.json'))
      const probe=JSON.parse(probeBytes.toString('utf8'))
      assert.equal(proof.mode,'generated-ci')
      assert.equal(proof.file,'podcast-251-ci.m4a')
      assert.equal(proof.sha256,mediaSha);assert.equal(proof.size,media.length)
      assert.equal(proof.probeSha256,sha(probeBytes))
      assert.equal(proof.generatorSha256,sha(fs.readFileSync('scripts/native-smoke/make-podcast-251-fixture.sh')))
      assert.equal(probe.streams.length,1)
      assert.deepEqual([probe.streams[0].codec_type,probe.streams[0].codec_name,probe.streams[0].profile,probe.streams[0].sample_rate,probe.streams[0].channels],
        ['audio','aac','LC','48000',1])
      assert.ok(Number(probe.format.duration)>=29.9&&Number(probe.format.duration)<=30.1)
      assert.ok(Array.isArray(proof.boxes)&&proof.boxes.filter(box=>box==='moov').length===1&&proof.boxes.filter(box=>box==='mdat').length===1&&proof.boxes.indexOf('moov')<proof.boxes.indexOf('mdat'))
    }
    note('exact encoded media provenance',JSON.stringify({mode,sha256:mediaSha,size:media.length}))
    const ext=mediaPath.toLowerCase().endsWith('.m4a')?'.m4a':mediaPath.toLowerCase().endsWith('.mp3')?'.mp3':null
    assert.ok(ext,'Native direct classifier requires M4A or MP3')
    const mime=ext==='.m4a'?'audio/mp4':'audio/mpeg'
    const owner=await js("return localStorage.getItem('kinora.active_profile.v1')")
    assert.ok(typeof owner==='string'&&owner.trim().length>0,'Expected committed active profile marker')
    assert(await js("const id=arguments[0];return JSON.parse(localStorage.getItem('kinora.profiles.v1')??'[]').some(p=>p.id===id)",owner),'Expected admitted active profile')
    const readVault=async()=>await jsAsync(`const done=arguments[arguments.length-1];
      window.__TAURI_INTERNALS__.invoke('load_podcast_profile',{profileId:arguments[0]})
        .then(value=>done({value})).catch(error=>done({error:String(error?.message||error)}))`,owner)
    const prefix=manualSeek250?'podcast-250':'podcast-251'
    const sourceFile=kind=>`${prefix}-${kind}.xml`
    const mediaFile=kind=>`${prefix}-${kind}${ext}`
    const arms=manualSeek250?[['rss-known',true]]:[['rss-known',true],['atom-known',true],['rss-unknown',false],['atom-unknown',false]]
    for(const [kind,known] of arms){
      const rss=kind.startsWith('rss'),show='Owned #'+(manualSeek250?'250':'251')+' '+kind,episode='Episode '+kind
      const publisher=known?'Actual Publisher '+kind:undefined
      const editor='Editor Contact '+kind,guest='Episode Guest '+kind,description='Description is not publisher '+kind
      const url=S1+'/'+sourceFile(kind),audioUrl=S1+'/'+mediaFile(kind)
      fs.writeFileSync(FX+'/'+mediaFile(kind),media)
      const xml=rss?`<rss xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" version="2.0"><channel>
        <title>${show}</title><description>${description}</description><managingEditor>${editor}</managingEditor>${known?`<itunes:author>${publisher}</itunes:author>`:''}
        <item><title>${episode}</title><itunes:author>${guest}</itunes:author><guid isPermaLink="false">owner-${kind}</guid>
        <description>${description}</description><enclosure url="${audioUrl}" type="${mime}" length="${media.length}"/></item></channel></rss>`
        :`<feed xmlns="http://www.w3.org/2005/Atom"><title>${show}</title><subtitle>${description}</subtitle>
        ${known?`<author><name>${publisher}</name></author>`:''}
        <entry><title>${episode}</title><author><name>${guest}</name></author><id>urn:owner:${kind}</id>
        <summary>${description}</summary><link rel="enclosure" href="${audioUrl}" type="${mime}" length="${media.length}"/></entry></feed>`
      fs.writeFileSync(FX+'/'+sourceFile(kind),xml)
      // The actual personal-media Source form deliberately uses a text
      // input with URL inputmode and its own native validation, not the
      // playlist form's type=url. Mount the real Podcast wizard afresh.
      await go('/sources')
      await go('/sources/add?kind=podcast')
      const feedInput='.page.add-source .add-form input[type="text"][inputmode="url"][placeholder="https://feeds.example.com/feed.xml"]'
      const feedMounted=await until(`(()=>{const input=document.querySelector(${JSON.stringify(feedInput)});return location.pathname==='/sources/add'&&new URLSearchParams(location.search).get('kind')==='podcast'&&document.querySelector('.steps [aria-current="step"]')?.textContent.includes('Discover')&&input?.closest('label')?.querySelector('span')?.textContent.trim()==='RSS Feed URL'&&!input.matches(':disabled')})()`)
      if(!feedMounted){
        // Keep a compact route/control receipt on a genuine mount failure.
        // Never log input values; this phase only owns authored local sources.
        note('251 podcast form unavailable',JSON.stringify(await js(`return {path:location.pathname,kind:new URLSearchParams(location.search).get('kind'),step:document.querySelector('.steps [aria-current="step"]')?.textContent??null,inputs:[...document.querySelectorAll('.add-source input')].map(i=>({type:i.type,inputMode:i.inputMode,label:i.closest('label')?.querySelector('span')?.textContent??null,disabled:i.matches(':disabled')}))}`)))
        await capture('251-'+kind+'-source-form-failure.png').catch(()=>{})
      }
      assert.ok(feedMounted,'Actual Podcast Discover RSS Feed URL control did not mount')
      await setValue(feedInput,url)
      assert.equal(await js("return document.querySelector(arguments[0])?.value",feedInput),url,'Exact authored URL in real Podcast form')
      await pointerClickText('button','Validate & Review')
      assert(await until("document.querySelector('.validate-status.is-ok')?.textContent.includes('Feed read successfully')",30000),'Actual guarded feed fetch failed')
      const preview=await js("return document.querySelector('.validate-box')?.innerText")
      assert.ok(preview.includes(show)&&preview.includes(episode)&&!preview.includes(guest)&&!preview.includes(editor),preview)
      if(known)assert.ok(preview.includes(publisher),preview)
      await pointerClickText('button','Continue')
      await pointerClickText('button','Add Source')
      assert(await until("location.pathname==='/sources'"),'Actual durable Add Source did not finish')
      const receipt=await readVault()
      assert.equal(receipt.error,undefined)
      const persisted=JSON.parse(receipt.value)
      const sub=persisted.subscriptions.find(s=>s.feedUrl===url)
      assert.ok(sub);assert.equal(sub.title,show);assert.equal(sub.author??undefined,publisher);assert.equal(sub.authorSource??undefined,known?(rss?'itunes':'atom'):undefined)
      // Subscription schema deliberately retains identity but not the show synopsis.
      // The exact episode synopsis must remain description metadata, never publisher.
      const matchingEpisode=persisted.episodes[sub.id].filter(e=>e.title===episode&&e.audioUrl===audioUrl&&e.description===description)
      assert.ok(matchingEpisode.length>0)
      if(manualSeek250)assert.equal(matchingEpisode.length,1,'exact current durable episode identity')
      assert.equal(await js("return localStorage.getItem('kinora.active_profile.v1')"),owner)
      await go('/podcasts')
      const playSelector=`button[aria-label="Play ${episode}"]`
      assert(await until("document.querySelectorAll("+JSON.stringify(playSelector)+").length===1"))
      const fixtureTrace=(process.env.KINORA_SMOKE_DIR??'/tmp/kinora-smoke')+'/fixture.log'
      const requestStart=fs.statSync(fixtureTrace).size
      const mediaHits=()=>fs.readFileSync(fixtureTrace).subarray(requestStart).toString('utf8').split('\n').filter(line=>line.includes('GET /'+mediaFile(kind)+' ')).length
      // Retire the preceding observer, and retain only real events from the
      // exact selected audio element. Never replace playback or its clock.
      await js(`window.__251Media=[]; if(window.__251Observer)window.__251Observer.abort();
        window.__251Fetch=[]; window.__251Blobs=[];
        const originalFetch=window.fetch, originalBlob=URL.createObjectURL;
        const graphProto=(window.AudioContext||window.webkitAudioContext)?.prototype;
        const originalGraph=graphProto?.createMediaElementSource, originalFilter=graphProto?.createBiquadFilter, originalAnalyser=graphProto?.createAnalyser;
        const nodeProto=window.AudioNode?.prototype,originalConnect=nodeProto?.connect;
        window.__251Graphs=[];window.__251DSPNodes=[];window.__251DSPEdges=[];window.__251OwnedAnalyzer=null;
        if(originalGraph)graphProto.createMediaElementSource=function(element){
          const node=Reflect.apply(originalGraph,this,[element]);window.__251Graphs.push({element,node,context:this,mediaAtAttach:element.currentTime,contextAtAttach:this.currentTime});return node
        };
        if(originalFilter)graphProto.createBiquadFilter=function(...args){
          const node=Reflect.apply(originalFilter,this,args);window.__251DSPNodes.push({context:this,node,kind:'filter'});return node
        };
        if(originalAnalyser)graphProto.createAnalyser=function(...args){
          const node=Reflect.apply(originalAnalyser,this,args);window.__251DSPNodes.push({context:this,node,kind:'analyser'});return node
        };
        if(originalConnect)nodeProto.connect=function(target,...rest){
          const answer=Reflect.apply(originalConnect,this,[target,...rest]);window.__251DSPEdges.push({from:this,to:target});return answer
        };
        window.__251DSPReceipt=element=>{
          const graphs=window.__251Graphs.filter(g=>g.element===element);
          if(graphs.length!==1)return null;
          const g=graphs[0],owned=window.__251DSPNodes.filter(n=>n.context===g.context),filters=owned.filter(n=>n.kind==='filter').map(n=>n.node),analysers=owned.filter(n=>n.kind==='analyser').map(n=>n.node);
          if(filters.length!==3||analysers.length!==1)return null;
          const bass=filters.find(n=>n.type==='lowshelf'&&n.frequency.value===150),mid=filters.find(n=>n.type==='peaking'&&n.frequency.value===1000&&n.Q.value===1),treble=filters.find(n=>n.type==='highshelf'&&n.frequency.value===4000),analyser=analysers[0];
          if(!bass||!mid||!treble||![64,128].includes(analyser.fftSize))return null;
          const edges=window.__251DSPEdges.filter(e=>e.from.context===g.context&&e.to.context===g.context);
          const chain=[[g.node,bass],[bass,mid],[mid,treble],[treble,analyser],[analyser,g.context.destination]];
          const topology=edges.length===chain.length&&chain.every(([from,to])=>edges.some(e=>e.from===from&&e.to===to));
          const samples=new Float32Array(analyser.fftSize);let rms=null;
          try{analyser.getFloatTimeDomainData(samples);rms=Math.sqrt(samples.reduce((sum,n)=>sum+n*n,0)/samples.length)}catch{}
          return {topology,gains:[bass.gain.value,mid.gain.value,treble.gain.value],rms,fftSize:analyser.fftSize,sameAnalyzer:window.__251OwnedAnalyzer===analyser,graphTime:g.context.currentTime,graphState:g.context.state,mediaAtAttach:g.mediaAtAttach,contextAtAttach:g.contextAtAttach,mediaTime:element.currentTime,volume:element.volume}
        };
        window.__251Restore=()=>{window.fetch=originalFetch;URL.createObjectURL=originalBlob;
          if(originalGraph)graphProto.createMediaElementSource=originalGraph;if(originalFilter)graphProto.createBiquadFilter=originalFilter;if(originalAnalyser)graphProto.createAnalyser=originalAnalyser;if(originalConnect)nodeProto.connect=originalConnect;
          window.__251Restore=null};
        window.fetch=async function(input,...rest){
          const url=typeof input==='string'?input:input instanceof Request?input.url:String(input);
          const response=await Reflect.apply(originalFetch,this,[input,...rest]);
          if(new RegExp('^kstream://localhost/[a-f0-9]{32}$').test(url))window.__251Fetch.push({url,status:response.status,mime:response.headers.get('content-type')});
          return response
        };
        URL.createObjectURL=function(value){
          const url=Reflect.apply(originalBlob,this,[value]);
          if(value instanceof Blob&&value.type.startsWith('audio/'))window.__251Blobs.push({url,value});
          return url
        };
        window.__251Observer=new AbortController();
        for(const type of ['loadstart','durationchange','loadedmetadata','canplay','playing','timeupdate','waiting','stalled','seeking','seeked','ratechange','ended','pause','error'])document.addEventListener(type,e=>{
          const a=e.target;if(e.isTrusted&&a instanceof HTMLAudioElement&&window.__251Media.length<500)
            window.__251Media.push({type,element:a,src:a.currentSrc,time:a.currentTime,duration:Number.isFinite(a.duration)?a.duration:null,paused:a.paused,seeking:a.seeking,ended:a.ended,rate:a.playbackRate,ready:a.readyState,error:a.error?.code??null})
        },{capture:true,signal:window.__251Observer.signal})`)
      let attachment=null,attachedSrc=null
      try {
        const playbackDeadline=Date.now()+25000
        await pointerClickSel(playSelector)
        attachedSrc=await until(`(()=>{const a=document.querySelector('.audio-player-bar audio');
          const title=document.querySelector('.audio-player-name')?.textContent;
          return a&&title===${JSON.stringify(episode)}&&window.__251Blobs.some(b=>b.url===a.currentSrc)?a.currentSrc:null})()`,25000)
        assert.ok(attachedSrc&&Date.now()<playbackDeadline,'Actual selected native decoder Blob was not attached')
        // Measure the exact bytes before waiting for playback; retain evidence
        // even if the native decoder later stalls or reports a false duration.
        attachment=await jsAsync(`const done=arguments[arguments.length-1], src=arguments[0];
          const blob=window.__251Blobs.find(b=>b.url===src);
          if(!blob){done(null);return}
          blob.value.arrayBuffer().then(bytes=>crypto.subtle.digest('SHA-256',bytes)).then(hash=>done({
            sha256:Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join(''),
            mime:blob.value.type,size:blob.value.size,
            opaqueFetches:window.__251Fetch.map(f=>({status:f.status,mime:f.mime}))
          })).catch(()=>done(null))`,attachedSrc)
        assert.ok(attachment,'Actual decoder object must have independently measured bytes')
        assert.deepEqual([attachment.sha256,attachment.mime,attachment.size],[mediaSha,mime,media.length])
        assert.deepEqual(attachment.opaqueFetches,[{status:200,mime}])
        assert.ok(mediaHits()>0,'Actual exact native media endpoint not requested after selected playback')
        note('251 exact guarded fetch and attached Blob bytes',JSON.stringify({kind,mediaHits:mediaHits(),...attachment}))
        const playingExact=await until(`(()=>{const a=document.querySelector('.audio-player-bar audio');
          const title=document.querySelector('.audio-player-name')?.textContent;
          const graphs=window.__251Graphs.filter(g=>g.element===a),g=graphs.length===1?graphs[0]:null;
          return a&&title===${JSON.stringify(episode)}&&!a.paused&&a.readyState>=2&&a.currentTime>.3&&a.currentSrc===${JSON.stringify(attachedSrc)}&&Number.isFinite(a.duration)&&a.duration>0.3&&
            (${JSON.stringify(mode)}!=='generated-ci'||Math.abs(a.duration-30)<=.1)&&g?.context.state==='running'&&g.mediaAtAttach>0.03&&
            a.currentTime>g.mediaAtAttach+.25&&g.context.currentTime>g.contextAtAttach+.05&&
            window.__251Media.some(e=>e.type==='playing'&&e.element===a&&e.src===a.currentSrc)&&
            window.__251Media.some(e=>e.type==='timeupdate'&&e.element===a&&e.src===a.currentSrc&&e.time>g.mediaAtAttach)&&
            window.__251DSPReceipt(a)?.topology===true&&window.__251DSPReceipt(a)?.rms>0.0001?{src:a.currentSrc,time:a.currentTime,graphTime:g.context.currentTime,graphMediaStart:g.mediaAtAttach}:null})()`,Math.max(1,playbackDeadline-Date.now()))
        assert.ok(playingExact&&Date.now()<=playbackDeadline,'Native opaque source must really decode and advance')
        const before=playingExact.time
        assert(await until(`(()=>{const a=document.querySelector('.audio-player-bar audio');const g=window.__251Graphs.filter(g=>g.element===a);return a?.currentSrc===${JSON.stringify(playingExact.src)}&&!a.paused&&a.currentTime>${before+.25}&&Number.isFinite(a.duration)&&(${JSON.stringify(mode)}!=='generated-ci'||Math.abs(a.duration-30)<=.1)&&g.length===1&&g[0].context.state==='running'&&g[0].context.currentTime>${playingExact.graphTime+.05}&&window.__251Media.some(e=>e.type==='timeupdate'&&e.element===a&&e.src===a.currentSrc&&e.time>${before})})()`,8000))
        assert.ok(mediaHits()>0,'Actual exact native media endpoint not requested after selected playback')
        assert.deepEqual(await js('return window.__251Fetch.map(f=>({status:f.status,mime:f.mime}))'),[{status:200,mime}],'Selected native decoder must not reopen an extra source')
        const dsp=await js(`const a=document.querySelector('.audio-player-bar audio');return window.__251DSPReceipt(a)`)
        assert.ok(dsp?.topology&&dsp.rms>0.0001&&dsp.graphState==='running'&&dsp.volume>0&&dsp.volume<=1,'Exact active DSP output unavailable')
        assert.deepEqual(dsp.gains,[0,0,0],'Fresh profile or restored prior EQ must be Flat')
        assert.equal(dsp.fftSize,64,'Initial playback uses the owned compact analysis graph')
        if(manualSeek250){
          const {runManualPodcastSeek250}=await import('./podcast-seek-250.mjs')
          const {probeOwnedBlob}=await import('./observe-250.mjs')
          const probeBlob=()=>jsAsync('const done=arguments[arguments.length-1]; ('+probeOwnedBlob.toString()+')(arguments[0]).then(done,()=>done(null))',attachedSrc)
          const stop250=async()=>{
            assert.deepEqual(await js("return window.__251Fetch.map(f=>({status:f.status,mime:f.mime}))"),[{status:200,mime}],'manual seek must remain on exact admitted finite Blob without extra fetch')
            const positive=await probeBlob()
            assert.deepEqual(positive,{readable:true,size:media.length,sha256:mediaSha},'Exact owned Blob must be readable before retirement')
            assert(await until("!!document.querySelector('.audio-player-btn-close')"),'Exact manual seek native stop control unavailable')
            await clickStableNative('.audio-player-btn-close','250-exact-stop')
            assert(await until("!document.querySelector('.audio-player-bar audio')&&!document.querySelector('.audio-player-name')"),'Manual seek owner decoder did not retire')
            assert.ok(await until("(()=>{const x=window.__release250.read();return x.count===1&&x.paused&&x.reset&&x.detached})()",8000),'exact Blob and original decoder retirement')
            await wait(600)
            const retired=await js("return window.__release250.read()")
            assert.deepEqual(retired,{count:1,paused:true,reset:true,detached:true})
            const negative=await probeBlob()
            assert.deepEqual(negative,{readable:false},'Exact revoked Blob must no longer be readable')
            note('250 owned Blob dereference controls',JSON.stringify({before:positive,after:negative}))
            assert.equal(mediaHits(),1)
            assert.deepEqual(await js("return window.__251Fetch.map(f=>({status:f.status,mime:f.mime}))"),[{status:200,mime}])
            note('250 retired original decoder',JSON.stringify(retired))
          }
          await runManualPodcastSeek250({readVault,mediaHits,stop250,owner,episodeId:matchingEpisode[0].id,episode,attachedSrc,mediaSha,js,until,clickStableNative,pressKey,capture,note})
        }else{
        assert(await js(`const a=document.querySelector('.audio-player-bar audio'),g=window.__251Graphs.find(row=>row.element===a),nodes=window.__251DSPNodes.filter(row=>row.context===g?.context&&row.kind==='analyser');
          if(nodes.length!==1)return false;window.__251OwnedAnalyzer=nodes[0].node;return true`),'Exact owned analyzer identity must be retained')
        // Select the real app EQ control and verify the actual live nodes, not
        // a mock, a displayed label, or a separately constructed graph.
        await clickStableNative('.audio-player-info','251-'+kind+'-now-playing')
        const tools='.audio-now-playing-overlay[role="dialog"] details.anp-spoken-tools'
        assert.ok(await until(`document.querySelectorAll(${JSON.stringify(tools)}).length===1`),'Actual expanded spoken listening tools missing')
        const disclosed=await js('return document.querySelector(arguments[0])?.open===true',tools)
        if(!disclosed)await clickStableNative(tools+' > summary','251-'+kind+'-listening-tools',{scroll:true})
        assert.ok(await until(`document.querySelector(${JSON.stringify(tools)})?.open===true&&document.querySelector('.anp-eq-container[aria-label="Equalizer preset"]')?.getClientRects().length>0`),'Actual listening tools did not disclose Equalizer')
        assert.ok(await until(`(()=>{const a=document.querySelector('.audio-player-bar audio'),r=window.__251DSPReceipt(a);return a?.currentSrc===${JSON.stringify(attachedSrc)}&&!a.paused&&r?.sameAnalyzer&&r.fftSize===128&&r.topology&&r.rms>0.0001})()`),'Expanded visualizer must retain the exact owned active analyzer with native 128-point FFT')
        const eq251=async(name,gains,beforeDsp)=>{
          const index=await js(`const rows=[...document.querySelectorAll('.anp-eq-container[aria-label="Equalizer preset"] > button')],matches=rows.filter(b=>b.textContent.trim()===arguments[0]);return matches.length===1?rows.indexOf(matches[0])+1:0`,name)
          assert.ok(index>0,'Expected one exact visible EQ preset')
          await clickStableNative(`.anp-eq-container[aria-label="Equalizer preset"] > button:nth-of-type(${index})`,'251-'+kind+'-eq-'+name.toLowerCase().replaceAll(' ','-'),{scroll:true})
          const receipt=await until(`(()=>{const a=document.querySelector('.audio-player-bar audio'),r=window.__251DSPReceipt(a),selected=[...document.querySelectorAll('.anp-eq-container button[aria-pressed="true"]')];
            return a?.currentSrc===${JSON.stringify(attachedSrc)}&&!a.paused&&r?.topology&&r.sameAnalyzer&&r.fftSize===128&&r.rms>0.0001&&r.graphState==='running'&&r.volume===${dsp.volume}&&r.mediaTime>${beforeDsp.mediaTime+.15}&&r.graphTime>${beforeDsp.graphTime+.05}&&
              JSON.stringify(r.gains)===${JSON.stringify(JSON.stringify(gains))}&&selected.length===1&&selected[0].textContent.trim()===${JSON.stringify(name)}&&localStorage.getItem('kinora.audio_eq_preset.v1.'+${JSON.stringify(owner)})===${JSON.stringify(name)}?r:null})()`,5000)
          assert.ok(receipt,'Actual EQ preset did not reach the owned advancing audible-analysis graph')
          return receipt
        }
        const spokenDSP=await eq251('Spoken Word',[-5,5,1],dsp)
        const flatDSP=await eq251('Flat',[0,0,0],spokenDSP)
        note('251 exact guarded fetch and decoded Blob with full advancing DSP topology and signal',JSON.stringify({kind,mediaHits:mediaHits(),...attachment,dsp,spokenDSP,flatDSP}))
        }
      }catch(error){
        const state=await js(`const a=document.querySelector('.audio-player-bar audio');return {
          path:location.pathname,title:document.querySelector('.audio-player-name')?.textContent??null,
          visibleError:document.querySelector('.audio-player-error span')?.textContent??null,
          hasAudio:!!a,blob:!!a&&a.currentSrc.startsWith('blob:'),opaqueFetches:window.__251Fetch?.map(f=>({status:f.status,mime:f.mime}))??[],
          ready:a?.readyState??null,network:a?.networkState??null,paused:a?.paused??null,time:a?.currentTime??null,
          duration:Number.isFinite(a?.duration)?a.duration:null,errorCode:a?.error?.code??null, rate:a?.playbackRate??null,seeking:a?.seeking??null,ended:a?.ended??null,
          buffered:a?[...Array(a.buffered.length)].map((_,i)=>[a.buffered.start(i),a.buffered.end(i)]):[],
          graphs:window.__251Graphs?.filter(g=>g.element===a).map(g=>({state:g.context.state,time:g.context.currentTime,rate:g.context.sampleRate,mediaAtAttach:g.mediaAtAttach,contextAtAttach:g.contextAtAttach}))??[],dsp:a?window.__251DSPReceipt?.(a):null,
          canPlay:a?.canPlayType('audio/mp4; codecs="mp4a.40.2"')??null,
          events:window.__251Media?.map(e=>({type:e.type,sameElement:e.element===a,sameSource:e.src===a?.currentSrc,time:e.time,duration:e.duration,paused:e.paused,seeking:e.seeking,ended:e.ended,rate:e.rate,ready:e.ready,error:e.error}))??[]}`)
        note('251 exact native playback failure',JSON.stringify({kind,expectedEpisode:episode,mediaHits:mediaHits(),attachment,state}))
        await capture('251-'+kind+'-native-playback-failure.png').catch(()=>{})
        // Failure-only diagnostic: compare the identical already measured Blob
        // with and without a separate real WebAudio graph. These are isolated
        // native WebKit decoders, not the Kinora player; they cannot pass this
        // item or change its result. Do not fetch or replace app media.
        if(attachedSrc&&attachment?.sha256===mediaSha&&attachment?.mime===mime&&attachment?.size===media.length){
          const diagnosticArm=async withGraph=>{
            try{
              await js(`const src=arguments[0],withGraph=arguments[1],blob=window.__251Blobs.find(b=>b.url===src)?.value;
                if(!blob||document.getElementById('native-251-diagnostic'))throw Error('Exact diagnostic Blob unavailable');
                // The failed app owner may correctly have revoked its URL.
                // Independently bind the identical already measured Blob only
                // for this failure-only isolated diagnostic arm.
                const diagnosticSrc=URL.createObjectURL(blob);
                const box=document.createElement('div'),button=document.createElement('button'),audio=document.createElement('audio');
                box.id='native-251-diagnostic';box.style.position='fixed';box.style.top='12px';box.style.left='12px';box.style.zIndex='2147483647';
                button.id='native-251-diagnostic-play';button.textContent='Diagnostic playback';box.append(button,audio);document.body.append(box);
                const r={box,audio,src:diagnosticSrc,ctx:null,trusted:false,playError:null,events:[]};window.__251Diagnostic=r;
                for(const type of ['loadedmetadata','playing','timeupdate','waiting','stalled','error','ended'])audio.addEventListener(type,e=>{if(e.isTrusted&&r.events.length<100)r.events.push({type,time:audio.currentTime,duration:Number.isFinite(audio.duration)?audio.duration:null})});
                button.addEventListener('click',async e=>{r.trusted=e.isTrusted;if(!r.trusted)return;
                  try{if(withGraph){const C=window.AudioContext||window.webkitAudioContext;if(!C)throw Error('No WebAudio context');r.ctx=new C();
                    const source=r.ctx.createMediaElementSource(audio),bass=r.ctx.createBiquadFilter(),mid=r.ctx.createBiquadFilter(),treble=r.ctx.createBiquadFilter(),analyser=r.ctx.createAnalyser();
                    bass.type='lowshelf';bass.frequency.value=150;mid.type='peaking';mid.frequency.value=1000;mid.Q.value=1;treble.type='highshelf';treble.frequency.value=4000;analyser.fftSize=64;
                    source.connect(bass);bass.connect(mid);mid.connect(treble);treble.connect(analyser);analyser.connect(r.ctx.destination)}
                    audio.src=r.src;if(r.ctx?.state==='suspended')await r.ctx.resume();await audio.play()
                  }catch(error){r.playError=String(error?.name??'Error')}},{once:true});return true`,attachedSrc,withGraph)
              await pointerClickSel('#native-251-diagnostic-play')
              await until(`(()=>{const r=window.__251Diagnostic,a=r?.audio;return r?.playError||a?.error||a?.currentTime>1.5})()`,6000)
              return await js(`const r=window.__251Diagnostic,a=r.audio;return {graph:arguments[0],trusted:r.trusted,error:r.playError,decoderError:a.error?.code??null,time:a.currentTime,duration:Number.isFinite(a.duration)?a.duration:null,paused:a.paused,ready:a.readyState,sameSource:a.currentSrc===r.src,graphState:r.ctx?.state??null,graphTime:r.ctx?.currentTime??null,events:r.events}`,withGraph,attachedSrc)
            }finally{
              await js(`const r=window.__251Diagnostic;if(r){r.audio.pause();r.audio.removeAttribute('src');r.audio.load();URL.revokeObjectURL(r.src);r.box.remove();void r.ctx?.close().catch(()=>{});delete window.__251Diagnostic}return true`).catch(()=>{})
            }
          }
          try{
            const plain=await diagnosticArm(false)
            note('251 failure-only same-byte plain native decoder',JSON.stringify(plain))
            if(plain.trusted&&plain.sameSource&&plain.time>1.5&&plain.events.some(e=>e.type==='playing'))
              note('251 failure-only same-byte native decoder with WebAudio graph',JSON.stringify(await diagnosticArm(true)))
          }catch(diagnosticError){note('251 failure-only decoder diagnostic unavailable',String(diagnosticError?.name??'Error'))}
        }
        throw error
      }finally{
        await js('window.__251Restore?.(); window.__251Blobs=[]; window.__251Graphs=[];window.__251DSPNodes=[];window.__251DSPEdges=[];delete window.__251OwnedAnalyzer;delete window.__251DSPReceipt; window.__251Observer?.abort()').catch(()=>{})
      }
      if(manualSeek250){
        ok('actual native finite AAC podcast pointer and keyboard seek, exact pre/post acknowledgment checkpoint and same decoder resume/retirement',true)
        continue
      }
      // Reuse the actual Now Playing panel opened for the EQ interaction.
      // Never click the compact trigger while that modal is still overlaying it.
      const overlay=await until(`(()=>{const panels=[...document.querySelectorAll('.audio-now-playing-overlay[role="dialog"]')].filter(e=>e.getClientRects().length&&e.getAttribute('aria-label')===${JSON.stringify('Now Playing: '+episode)});const a=document.querySelector('.audio-player-bar audio');
        return panels.length===1&&a?.currentSrc===${JSON.stringify(attachedSrc)}&&!a.paused?panels[0].innerText:null})()`)
      assert.ok(overlay&&overlay.includes(episode)&&overlay.includes(show),overlay)
      assert.ok(!overlay.includes(guest)&&!overlay.includes(description),overlay)
      const credit=await js(`const panel=[...document.querySelectorAll('.audio-now-playing-overlay[role="dialog"]')].find(e=>e.getAttribute('aria-label')===arguments[0]);return panel?.querySelector('.anp-publisher,.audio-phone-publisher')?.textContent??null`,'Now Playing: '+episode)
      assert.equal(credit,publisher??null)
      await capture('251-'+kind+'-native-credit.png')
      await pressEscape()
      assert(await until("!document.querySelector('.audio-now-playing-overlay[role=dialog],dialog.audio-phone-sheet[open]')"),'Actual Now Playing overlay did not close')
      // Closing the overlay preserves active audio; explicitly stop the old owner before the next feed.
      assert(await until("!!document.querySelector('.audio-player-btn-close')"),'Exact old native stop control unavailable')
      await pointerClickSel('.audio-player-btn-close')
      assert(await until("!document.querySelector('.audio-player-bar audio')&&!document.querySelector('.audio-player-name')"),'Old native decoder did not retire')
      ok(kind+' native source, vault, actual encoded decode and independent publisher credit',true)
    }
  }

  if (phase === 'playback') {
    await go('/live')
    // Arm the existing opt-in production diagnostic before the first real tune,
    // including the docked-to-full-player transition. It cannot satisfy playing().
    const initialProbe=await js(initialPlaybackProbeScript).catch(()=>false)
    let initialWitness=null,initialRoute=null,initialFailed=false,dockChecked=false,initialChecked=false
    try {
      await js(`[...document.querySelectorAll('.guide-channel-tune')].find(b => b.getAttribute('aria-label').includes('Fixture HLS')).click()`); await wait(500)
      ok('selecting a channel in Live TV docks the player', !!(await js(`return document.querySelector('.pip-dock-container.is-docked')`)));dockChecked=true
      await watch('Fixture HLS',async(route,id)=>{
        initialRoute=id?route:null
        if(initialProbe&&initialRoute)await js('return window.__NativePlaybackSwitch?.markWatch(arguments[0])===true',initialRoute).catch(()=>false)
      })
      if(initialProbe&&initialRoute)await js('return window.__NativePlaybackSwitch?.confirmWatch()===true').catch(()=>false)
      initialWitness=await playing()
      ok('HLS master playlist plays (variant chosen, TS segments)', !!initialWitness, await status());initialChecked=true
    } catch {
      initialFailed=true
      if(!dockChecked)ok('selecting a channel in Live TV docks the player',false,'see bounded initial diagnostic')
      if(!initialChecked)ok('HLS master playlist plays (variant chosen, TS segments)',false,'see bounded initial diagnostic')
    } finally {
      const receipt=initialProbe?await js('return window.__NativePlaybackSwitch?.receipt(arguments[0])??null',initialRoute).catch(()=>null):null
      note('initial Fixture HLS diagnostic',JSON.stringify({armed:initialProbe===true,playbackPassed:!!initialWitness&&!initialFailed,receipt}))
      if(!initialWitness||initialFailed)await capture('native-playback-initial-hls-failure.png').catch(()=>{})
      if(initialProbe)await js('window.__NativePlaybackSwitch?.controller.abort();delete window.__NativePlaybackSwitch;return true').catch(()=>{})
    }
    await clickSel('[aria-label="Pause"]'); await wait(800)
    ok('pause pauses the video', (await js(`return document.querySelector('video.player-video')?.paused===true`))===true)
    await clickSel('[aria-label="Play"]')
    ok('play resumes', !!(await playing(10000, 0)))
    await clickSel('[aria-label="Mute"]'); await wait(300)
    ok('mute mutes the video', (await js(`return document.querySelector('video.player-video')?.muted===true`))===true)
    await clickSel('[aria-label="Unmute"]'); await wait(200)
    // Do not invoke a prototype setter on a missing or wrong-brand element.
    // Use a genuine WebDriver range click and keyboard actuation, preserving
    // the original decoder volume assertion and continuing later smoke checks.
    const plan=await js(volumePlanScript,initialRoute).catch(()=>({state:'inspection-failed'}))
    let volumeAction=false,volumeError=null
    if(plan.state==='ready'){
      try {
        const found=await wd('POST',`${S}/element`,{using:'css selector',value:'input[aria-label="Volume"]'})
        const elementId=found['element-6066-11e4-a52e-4f735466cecf']??found.ELEMENT
        if(!elementId||!await js(volumePointerReadyScript,plan,found))throw Error('Volume pointer owner retired')
        await wd('POST',`${S}/element/${elementId}/click`,{})
        const focused=await js(volumeFocusedScript,plan)
        if(focused){
          const keys=['\uE011',...Array(plan.rights).fill('\uE014')]
          await wd('POST',`${S}/actions`,{actions:[{type:'key',id:'keyboard',actions:keys.flatMap(value=>[{type:'keyDown',value},{type:'keyUp',value}])}]})
          volumeAction=true
        }else volumeError='focus-or-range-changed'
      }catch{volumeError='webdriver-action-failed'}
    }
    await wait(300)
    const volume=await js(volumeReceiptScript,plan).catch(()=>({state:'inspection-failed',videoVolume:null,rangeValue:null,owner:false}))
    note('initial Fixture HLS volume diagnostic',JSON.stringify({plan,action:volumeAction,error:volumeError,volume}))
    ok('volume control sets the video volume', volumeAction&&volume.owner===true&&volume.rangeValue===30&&typeof volume.videoVolume==='number'&&Math.abs(volume.videoVolume-0.3)<0.02,volume.videoVolume??volume.state)
    await clickSel('[aria-label="Full screen"]'); await wait(800)
    const fs1 = await js(`return !!document.fullscreenElement || document.querySelector('.player')?.classList.contains('is-fullscreen')===true`)
    note('full screen entered', fs1)
    if (fs1) { await js(`document.exitFullscreen?.()`); await wait(800) }
    ok('full screen leaves cleanly', !(await js(`return !!document.fullscreenElement`)))
    note('AES stage','prior source witness begin')
    await js("window.__NativeAesPriorSource=document.querySelector('video.player-video')?.currentSrc??null;delete window.__NativeAesOwner;return true")
    const aesId=await watch('Fixture AES')
    const aesRoute='/watch/'+encodeURIComponent('channel:'+aesId)
    const aesEligible=`location.pathname===${JSON.stringify(aesRoute)}&&document.querySelector('.player-heading-identity h1')?.textContent?.trim()==='Fixture AES'&&v?.getAttribute('aria-label')==='Fixture AES video'&&v.currentSrc&&v.currentSrc!==window.__NativeAesPriorSource&&!v.paused&&!v.seeking&&!v.ended&&!v.error&&v.readyState>=2&&v.videoWidth>0&&Number.isFinite(v.currentTime)`
    note('AES stage','owned playback first sample begin')
    const aesFirst=await until(`(()=>{const v=document.querySelector('video.player-video');if(!(${aesEligible})||v.currentTime<=1.5)return null;window.__NativeAesOwner={video:v,src:v.currentSrc,time:v.currentTime};return {time:v.currentTime,ready:v.readyState,width:v.videoWidth,newSource:true}})()`,25000)
    note('AES stage',aesFirst?'owned first sample observed':'owned first sample not observed')
    const aesSecond=aesFirst?await until(`(()=>{const v=document.querySelector('video.player-video'),a=window.__NativeAesOwner;if(!(${aesEligible})||!a||a.video!==v||a.src!==v.currentSrc||v.currentTime<=a.time+.05)return null;return {time:v.currentTime,ready:v.readyState,width:v.videoWidth,newSource:true,sameDecoder:true,advance:v.currentTime-a.time}})()`,3000):null
    const aesPlaying=!!aesFirst&&!!aesSecond&&aesSecond.sameDecoder===true&&aesSecond.advance>.05&&aesSecond.time>aesFirst.time+.05
    note('AES stage',aesPlaying?'same owned decoder advanced':'same owned decoder did not advance')
    note('AES stage','status read begin')
    const aesStatus=await status()
    note('AES stage','status read completed')
    const aesDiagnostic=await js(`return (()=>{const v=document.querySelector('video.player-video'),a=window.__NativeAesOwner;return {sameDecoder:!!v&&!!a&&a.video===v&&a.src===v.currentSrc,seeking:v?.seeking??null,ended:v?.ended??null,currentRoute:location.pathname===${JSON.stringify(aesRoute)},owner:v?.getAttribute('aria-label')==='Fixture AES video',newSource:!!v?.currentSrc&&v.currentSrc!==window.__NativeAesPriorSource,ready:v?.readyState??null,network:v?.networkState??null,error:v?.error?.code??null,width:v?.videoWidth??null,paused:v?.paused??null,time:v?.currentTime??null}})()`)
    note('AES media witness',JSON.stringify({first:aesFirst,second:aesSecond,final:aesDiagnostic}))
    const aesQualified=aesPlaying&&!!aesDiagnostic&&aesDiagnostic.currentRoute&&aesDiagnostic.owner&&aesDiagnostic.newSource&&aesDiagnostic.sameDecoder&&aesDiagnostic.ready>=2&&aesDiagnostic.width>0&&aesDiagnostic.error===null&&aesDiagnostic.paused===false&&aesDiagnostic.seeking===false&&aesDiagnostic.ended===false&&Number.isFinite(aesDiagnostic.time)&&aesDiagnostic.time>=aesSecond.time
    ok('AES-128 encrypted HLS plays (key fetched through kstream)', aesQualified, aesStatus)
    if(!aesQualified)await capture('native-aes-failure.png').catch(()=>{})
    await js('delete window.__NativeAesPriorSource;delete window.__NativeAesOwner;return true')
    await watch('Fixture DRM')
    const drm = await until(`(() => { const t = document.querySelector('.player-status')?.textContent ?? ''; return /DRM|protected|cannot/i.test(t) ? t : null })()`, 20000)
    ok('DRM-protected HLS is refused with a reason', !!drm, drm ?? await status())
    await watch('Fixture MP4')
    const mp4 = await playing(30000, 1)
    ok('direct MP4 playback works', !!mp4, await status())
    await watch('Fixture Missing')
    const miss = await until(`(() => { const phase = document.querySelector('[data-testid="player-recovery-stage"]')?.dataset.recoveryPhase; return phase === 'failed' || phase === 'reconnecting' ? phase : null })()`, 40000)
    ok('missing segments reach a visible recovery state instead of hanging', !!miss, miss ?? await status())
    // The persistent video surface is reused on channel changes. A paused or
    // old decoder must not satisfy the return-to-HLS assertion. Keep only
    // opaque local ordinals, safe state and trusted media events in evidence.
    const ownedSwitch=async(name,ms,past,label)=>{
      const started=await js(`const video=document.querySelector('video.player-video');if(!video)return null;
        window.__NativePlaybackSwitch?.controller.abort();const controller=new AbortController(),sources=new Map(),events=[];
        const sourceId=v=>{if(!v?.currentSrc)return null;if(!sources.has(v.currentSrc))sources.set(v.currentSrc,sources.size+1);return sources.get(v.currentSrc)};
        const expectedOwner=${JSON.stringify(name+' video')};
        const probe={controller,sourceId,events,previous:sourceId(video),current:null,hls:[],hlsAttempt:0,hlsSinkOverflow:0,appSeeks:[]};
        const isCurrentVideo=v=>v===document.querySelector('video.player-video');
        const rangeList=r=>{const out=[];for(let i=0;i<Math.min(8,r?.length??0);i++){try{const a=r.start(i),b=r.end(i);if(Number.isFinite(a)&&Number.isFinite(b)&&a>=0&&b>=a&&b<=31536000)out.push([a,b])}catch{}}return out};
        probe.beginHlsTrace=v=>isCurrentVideo(v)&&probe.hlsAttempt<160?++probe.hlsAttempt:null;
        probe.onAppSeek=(v,record)=>{if(isCurrentVideo(v)&&probe.appSeeks.length<32)probe.appSeeks.push({source:sourceId(v),hlsAttempt:probe.hlsAttempt,record})};
        probe.onHlsTrace=(v,attempt,record)=>{
          if(!isCurrentVideo(v)||attempt!==probe.hlsAttempt)return;
          if(probe.hls.length>=160){probe.hlsSinkOverflow=Math.min(1000000,probe.hlsSinkOverflow+1);return}
          probe.hls.push({attempt,source:sourceId(v),record});
        };
        for(const type of ['emptied','loadstart','loadedmetadata','canplay','playing','pause','waiting','stalled','seeking','seeked','timeupdate','error','ended'])document.addEventListener(type,event=>{
          const v=event.target;if(!(v instanceof HTMLVideoElement)||!v.matches('video.player-video')||!event.isTrusted)return;
          const source=sourceId(v),path=location.pathname,owner=v.getAttribute('aria-label');
          // The diagnostic ring may fill before new playback. Its bound must
          // never limit the independent exact-source event witness.
          if(events.length<120)events.push({type,source,time:v.currentTime,ready:v.readyState,paused:v.paused,error:v.error?.code??null,seeking:v.seeking,buffered:rangeList(v.buffered),seekable:rangeList(v.seekable)});
          let current=probe.current;
          if(v!==document.querySelector('video.player-video')||owner!==expectedOwner||!path.startsWith('/watch/')||source===null||source===probe.previous){
            if(current?.video===v)probe.current=null;
            return;
          }
          const same=current&&current.video===v&&current.source===source&&current.path===path&&current.owner===owner;
          if(type==='emptied'||type==='loadstart'){probe.current=null;return}
          if(type==='loadedmetadata'&&v.readyState>=1){
            probe.current={video:v,source,path,owner,playing:false,start:null,last:null,advances:0};
            return;
          }
          if(!same){probe.current=null;return}
          if(['pause','waiting','stalled','seeking','seeked','error','ended'].includes(type)){
            // No previous clock sample survives an interruption. A network
            // stalled/waiting notification can occur during buffered genuine
            // playing; there still must be new trusted advancing samples.
            if(!['waiting','stalled'].includes(type)||v.paused)current.playing=false;
            current.start=null;current.last=null;current.advances=0;return;
          }
          const eligible=!v.paused&&!v.seeking&&!v.ended&&!v.error&&v.readyState>=2&&v.videoWidth>0&&Number.isFinite(v.currentTime);
          if(type==='playing'&&eligible){
            current.playing=true;current.start=null;current.last=null;current.advances=0;return;
          }
          if(type!=='timeupdate'||!current.playing||!eligible)return;
          if(current.last===null||v.currentTime<current.last){current.start=v.currentTime;current.last=v.currentTime;current.advances=0;return}
          if(v.currentTime>current.last){current.last=v.currentTime;current.advances++}
        },{capture:true,signal:controller.signal});
        window.__NativePlaybackSwitch=probe;return {previous:probe.previous,owner:video.getAttribute('aria-label')}`)
      assert.ok(started,'Persistent native video must exist before a channel switch')
      if(label==='return-hls')assert.ok(started.previous!==null&&started.owner==='Fixture Slow video','Exact previously admitted Slow decoder required for return')
      let receipt=null
      try{
        const id=await watch(name)
        assert.ok(id,'Exact authored channel route did not resolve')
        const route='/watch/'+encodeURIComponent('channel:'+id)
        const conditions=`(()=>{const p=window.__NativePlaybackSwitch,v=document.querySelector('video.player-video'),heading=document.querySelector('.player-heading-identity h1')?.textContent?.trim()??null;
          if(!p||!v)return null;
          const source=p.sourceId(v),owner=location.pathname===${JSON.stringify(route)}&&heading===${JSON.stringify(name)}&&v.getAttribute('aria-label')===${JSON.stringify(name+' video')};
          const eligible=owner&&source!==null&&source!==p.previous&&!v.paused&&!v.seeking&&!v.ended&&!v.error&&v.readyState>=2&&v.videoWidth>0&&Number.isFinite(v.currentTime)&&v.currentTime>${past};
          const current=p.current;
          if(!eligible||!current||current.video!==v||current.source!==source||current.path!==location.pathname||current.owner!==v.getAttribute('aria-label'))return null;
          return current.playing&&current.advances>=1&&current.start!==null&&current.last!==null&&current.last-current.start>=.05&&v.currentTime>=current.last?{source,time:v.currentTime,trustedAdvance:current.last-current.start}:null
        })()`
        const witness=await until(conditions,ms)
        receipt=await js(`const p=window.__NativePlaybackSwitch,v=document.querySelector('video.player-video');const safeText=x=>String(x??'').replace(/(?:https?|kstream|blob):[^\\s]+/gi,'[redacted]').slice(0,200);
          return {previous:p?.previous??null,source:v&&p?p.sourceId(v):null,sourceClass:v?.currentSrc?.startsWith('blob:')?'blob':v?.currentSrc?'nonblob':'none',path:location.pathname,heading:document.querySelector('.player-heading-identity h1')?.textContent?.trim()??null,owner:v?.getAttribute('aria-label')??null,
          time:v?.currentTime??null,ready:v?.readyState??null,network:v?.networkState??null,width:v?.videoWidth??null,paused:v?.paused??null,ended:v?.ended??null,seeking:v?.seeking??null,error:v?.error?.code??null,status:safeText(document.querySelector('.player-status')?.textContent),events:p?.events??[],hls:p?.hls??[],hlsSinkOverflow:p?.hlsSinkOverflow??0,hlsMayBeTruncated:(p?.hls?.length??0)>=160,appSeeks:p?.appSeeks??[],
          trusted:p?.current?{source:p.current.source,playing:p.current.playing,start:p.current.start,last:p.current.last,advances:p.current.advances}:null}`)
        note('actual playback switch '+label,JSON.stringify({witness,receipt}))
        if(!witness)await capture('native-playback-'+label+'-failure.png').catch(()=>{})
        return witness
      }catch(error){note('actual playback switch '+label+' failed',JSON.stringify({message:String(error?.name??'Error'),receipt}));await capture('native-playback-'+label+'-failure.png').catch(()=>{});throw error}
      finally{await js('window.__NativePlaybackSwitch?.controller.abort();delete window.__NativePlaybackSwitch;return true').catch(()=>{})}
    }
    const t0 = Date.now()
    const slow = await ownedSwitch('Fixture Slow',30000,.5,'slow')
    ok('a slow (5 s) playlist still plays', !!slow, `${Math.round((Date.now() - t0) / 1000)} s`)
    const returned=await ownedSwitch('Fixture HLS',25000,1.5,'return-hls')
    ok('switching back plays again', !!returned, returned?JSON.stringify(returned):'No exact current trusted decoder advance; see sanitized switch receipt.')

    if (playback076) {
      await go('/library?tab=local')
      const manageLink = 'a[href="/sources?section=local-folders"]'
      assert.ok(await until('document.querySelectorAll('+JSON.stringify(manageLink)+').length===1 && document.querySelector('+JSON.stringify(manageLink)+').textContent.trim()==="Manage local folders in Sources"'), 'Library must expose the real Sources management link')
      note('076 playback stage','manage local folders trusted click begin')
      await clickStableNative(manageLink,'playback-076-manage',{route:'/library?tab=local',text:'Manage local folders in Sources',native076Href:'/sources?section=local-folders',scroll:true,fullHit:true})
      note('076 playback stage','manage local folders trusted click completed')
      const scanReady = "(()=>{const cards=[...document.querySelectorAll('.local-library-card')].filter(c=>c.querySelector('h3.lib-name')?.textContent.trim()==='Native Playback 076');const button=cards[0]?.querySelector('button[title=\"Scan folder for new and updated media files\"]');return location.pathname==='/sources' && new URLSearchParams(location.search).get('section')==='local-folders' && cards.length===1 && !!button && !button.disabled && button.textContent.trim()==='Scan Now'})()"
      assert.ok(await until(scanReady), 'Exact native folder must expose an enabled Scan Now action on Sources')
      const scanToast = "[...document.querySelectorAll('.toasts .toast')].some(e=>/Scan complete: [0-9]+ indexed, [0-9]+ removed[.]/.test(e.textContent))"
      assert.equal(await js('return '+scanToast), false, 'No pre-existing scan completion toast may satisfy this check')
      const scanSelector=await js(`const card=[...document.querySelectorAll('.local-library-card')].filter(c=>c.querySelector('h3.lib-name')?.textContent.trim()==='Native Playback 076');if(card.length!==1||!card[0].parentElement)return null;
        const button=card[0].querySelector('button[title="Scan folder for new and updated media files"]');if(!button||button.disabled||button.textContent.trim()!=='Scan Now')return null;
        const i=[...card[0].parentElement.children].indexOf(card[0])+1,selector='.local-library-card:nth-child('+i+') button[title="Scan folder for new and updated media files"]';const matches=document.querySelectorAll(selector);return i>0&&matches.length===1&&matches[0]===button?selector:null`)
      assert.ok(scanSelector, 'Exact disposable local library must expose its unique Scan Now action')
      note('076 playback stage','authored folder Scan Now trusted click begin')
      await clickStableNative(scanSelector,'playback-076-scan',{route:'/sources?section=local-folders',text:'Scan Now',ownerCardText:'Native Playback 076',scroll:true,fullHit:true})
      note('076 playback stage','authored folder Scan Now trusted click completed')
      assert.ok(await until(scanToast, 30000), 'Real native folder scan must confirm a successful receipt')
      assert.ok(await until('('+scanReady+') && '+"(()=>{const c=[...document.querySelectorAll('.local-library-card')].find(e=>e.querySelector('h3.lib-name')?.textContent.trim()==='Native Playback 076');return !!c && !c.querySelector('[role=alert]') && [...c.querySelectorAll('p.muted')].some(p=>/^[0-9]+ movies? indexed[.] Rescan after adding new files[.]$/.test(p.textContent.trim()))})()", 30000), 'Exact native folder must settle with a confirmed index and no scan error')
      await capture('playback-076-local-scan-complete.png')
      await go('/library?tab=local')
      const playReady = await until(`(()=>{const card=[...document.querySelectorAll('.local-movie-card')].find(e=>e.querySelector('.movie-title')?.textContent?.trim()==='Fixture Local VOD');return card?.querySelector('a[title="Play Fixture Local VOD"]')?.getAttribute('href')??null})()`, 30000)
      assert.ok(playReady, 'Native local scan must index the authored VOD fixture before Play is offered')
      const localVODRoute = new URL(playReady, 'http://fixture.invalid').pathname
      const localVODRef = decodeURIComponent(localVODRoute.split('/').pop() ?? '')
      const localMediaId = localVODRef.startsWith('local-movie:') ? localVODRef.slice('local-movie:'.length) : ''
      assert.ok(localMediaId, 'Play tile must resolve to the exact indexed local movie ref')
      await js(`const original=window.fetch,mediaId=arguments[0],state={original,seen:false};const wrapped=function(input,...args){try{const raw=typeof input==='string'?input:input?.url,u=new URL(raw,location.href);if(u.protocol==='kstream:'&&u.hostname==='localhost'&&u.pathname===('/local/'+mediaId+'/stream'))state.seen=true}catch{}return original.call(this,input,...args)};state.wrapped=wrapped;window.__localVOD076=state;window.fetch=wrapped;return true`, localMediaId)
      try {
      note('076 playback stage','authored local VOD real poster hover begin')
      assert(await js(`const links=[...document.querySelectorAll('a[title="Play Fixture Local VOD"]')].filter(a=>a.getAttribute('href')===arguments[0]),w=links.length===1?links[0].closest('.movie-poster-wrap'):null;if(!w||w.closest('.local-movie-card')?.querySelector('.movie-title')?.textContent.trim()!=='Fixture Local VOD')return false;w.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});return true`,playReady),'Exact authored local VOD poster unavailable for real hover')
      const posterPoint=await until(`(()=>{const links=[...document.querySelectorAll('a[title="Play Fixture Local VOD"]')].filter(a=>a.getAttribute('href')===${JSON.stringify(playReady)}),w=links.length===1?links[0].closest('.movie-poster-wrap'):null;if(!w||location.pathname+location.search!=='/library?tab=local'||w.closest('.local-movie-card')?.querySelector('.movie-title')?.textContent.trim()!=='Fixture Local VOD')return null;const r=w.getBoundingClientRect(),x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2),hit=document.elementFromPoint(x,y);return r.width>0&&r.height>0&&x>=0&&y>=0&&x<innerWidth&&y<innerHeight&&hit&&w.contains(hit)?{x,y}:null})()`)
      assert.ok(posterPoint,'Exact authored local VOD poster not hit-testable for real hover')
      await wd('POST',`${S}/actions`,{actions:[{type:'pointer',id:'native-control-mouse',parameters:{pointerType:'mouse'},actions:[{type:'pointerMove',duration:80,origin:'viewport',x:posterPoint.x,y:posterPoint.y}]}]})
      assert.ok(await until(`(()=>{const links=[...document.querySelectorAll('a[title="Play Fixture Local VOD"]')].filter(a=>a.getAttribute('href')===${JSON.stringify(playReady)}),w=links.length===1?links[0].closest('.movie-poster-wrap'):null,o=w?.querySelector('.movie-poster-overlay');return !!w&&w.matches(':hover')&&!!o&&Number(getComputedStyle(o).opacity)>.98})()`),'Actual native hover did not reveal authored Play control')
      note('076 playback stage','authored local VOD trusted click begin')
      await clickStableNative('a[title="Play Fixture Local VOD"]','playback-076-local-play',{route:'/library?tab=local',native076Href:playReady,scroll:true,fullHit:true})
      note('076 playback stage','authored local VOD trusted click completed')
          const localBefore = await until(`(()=>{const state=window.__localVOD076,v=document.querySelector('video.player-video'),s=v?.currentSrc??'';if(!state?.seen||location.pathname!==${JSON.stringify(localVODRoute)}||!v||v.paused||v.seeking||v.ended||v.error||v.readyState<3||v.videoWidth!==320||v.videoHeight!==240||!Number.isFinite(v.duration)||Math.abs(v.duration-3)>.15||v.currentTime<=.2||v.currentTime>=2.4||!s.startsWith('blob:'))return null;state.video=v;state.src=s;state.start=v.currentTime;return {time:v.currentTime,width:v.videoWidth,height:v.videoHeight,duration:v.duration,source:'native-local-blob'}})()`, 20000)
          const localAfter = localBefore ? await until(`(()=>{const state=window.__localVOD076,v=document.querySelector('video.player-video'),s=v?.currentSrc??'';return state?.seen&&location.pathname===${JSON.stringify(localVODRoute)}&&v&&state.video===v&&state.src===s&&!v.paused&&!v.seeking&&!v.ended&&!v.error&&v.readyState>=3&&v.videoWidth===320&&v.videoHeight===240&&Number.isFinite(v.duration)&&Math.abs(v.duration-3)<=.15&&v.currentTime>state.start+.05?{route:location.pathname,time:v.currentTime,ready:v.readyState,width:v.videoWidth,height:v.videoHeight,paused:v.paused,source:'native-local-blob',localStreamSeen:true}:null})()`, 3000) : null
          const localDecoded = !!localBefore && !!localAfter && localAfter.route === localVODRoute && localAfter.source === localBefore.source && localAfter.localStreamSeen === true && localAfter.paused === false && localAfter.ready >= 3 && localAfter.width > 0 && localAfter.height > 0 && localAfter.time > localBefore.time + 0.05
      ok('local VOD tile opens the authored native file and its current decoder advances', localDecoded,
        JSON.stringify(localDecoded ? { source: localAfter.source, start: localBefore.time, end: localAfter.time, width: localAfter.width, height: localAfter.height } : { source: localAfter?.source ?? null, ready: localAfter?.ready ?? null, start: localBefore?.time ?? null, end: localAfter?.time ?? null }))
      assert.ok(localDecoded, 'Synthetic local VOD must show the exact route, native local stream, ready dimensions, and advancing current decoder')
      } finally {
        await js(`if(window.__localVOD076){if(window.fetch===window.__localVOD076.wrapped)window.fetch=window.__localVOD076.original;delete window.__localVOD076}return true`).catch(()=>{})
      }
      await escapePlayer()
    }

    ok('Escape unwinds the player and leaves it', await escapePlayer(), await js(`return location.pathname`))
    await go('/library')
    ok('watch history records the channel', (await text()).includes('Fixture HLS'))
    await noSecrets()
  }

  if (phase === 'guide') {
    ok('a guide address is read', /Guide read: 2 channels/.test(await addUrl(`${S1}/guide.xml.gz?token=GUIDETOKEN`, 'Fixture guide', { guide: true }) ?? ''))
    await go('/live')
    ok('guide programmes shown for a matched channel', /Fixture News/.test(await js(`return [...document.querySelectorAll('.guide-row')].find(r => r.textContent.includes('Fixture HLS'))?.querySelector('.prog.is-now')?.textContent ?? ''`)))
    await go('/sources'); await clickText('.source-main', 'Fixture guide'); await wait(500)
    await js(`[...document.querySelectorAll('.guide-missing li')].find(l => l.textContent.includes('Fixture AES')).querySelector('button').click()`)
    await until(`document.querySelectorAll('.match-picker li').length > 0`)
    await setValue('.match-picker input', 'other'); await wait(300)
    await clickText('.match-picker li button', 'Fixture Other'); await wait(500)
    ok('hand match saved', (await text()).includes('Matched by hand to fx.other'))
    await js(`document.querySelector('dialog[open] [aria-label="Close"]')?.click()`); await wait(300)
    for (const [file, re, label] of [['guide-over.xml.gz', /more than 150000 programmes/, 'a guide over the programme cap'], ['guide-bomb.xml.gz', /larger than 128 MB once uncompressed/, 'a gzip bomb']]) {
      const r = await addUrl(`${S1}/${file}`, null, { guide: true, wait: 60000 })
      ok(`${label} is refused`, re.test(r ?? ''), r)
    }
    await go('/sources/add'); await clickText('button', 'XMLTV Guide'); await wait(200)
    await fileInput('laughs.xml', fs.readFileSync(`${FX}/laughs.xml`, 'utf8'))
    ok('an entity-expansion guide is refused', /declares its own XML entities/.test(await until(`document.querySelector('.field-error')?.textContent`) ?? ''))

    // Large inputs: a 10,000-channel playlist and a 136,000-programme guide.
    let t = Date.now()
    ok('a 10,000-channel playlist is read', /Playlist read: 10000 channels/.test(await addUrl(`${S1}/big.m3u?token=PLAYLISTTOKEN`, 'Big playlist', { wait: 60000 }) ?? ''))
    note('10k playlist read + add (s)', ((Date.now() - t) / 1000).toFixed(1))
    t = Date.now()
    const big = await addUrl(`${S1}/guide-big.xml.gz`, 'Big guide', { guide: true, wait: 120000 })
    ok('a 136,000-programme guide is read', /Guide read: 1000 channels, 136000 programmes/.test(big ?? ''), big)
    note('big guide read + add (s)', ((Date.now() - t) / 1000).toFixed(1))
    note('memory after big inputs', rss())
  }

  if (phase === 'bigplaylist') {
    const t = Date.now()
    ok('a 10,000-channel playlist is read and added', /Playlist read: 10000 channels/.test(await addUrl(`${S1}/big.m3u?token=PLAYLISTTOKEN`, 'Big playlist', { wait: 60000 }) ?? ''))
    note('10k playlist read + add (s)', ((Date.now() - t) / 1000).toFixed(1))
    await go('/sources')
    ok('it is listed', /Parsed · 10000 channels/.test(await pill('Big playlist')), await pill('Big playlist'))
    note('memory', rss())
  }

  if (phase === 'associate') {
    await go('/sources'); await clickText('.source-main', 'Big guide'); await wait(500)
    // Only switch it on: a guide added after the playlist is already used for it.
    if ((await js(`return document.querySelector('[aria-label="Use Big guide for Big playlist"]')?.getAttribute('aria-checked')`)) !== 'true') {
      await clickSel('[aria-label="Use Big guide for Big playlist"]'); await wait(800)
    }
    ok('the big guide is used for the big playlist', (await js(`return document.querySelector('[aria-label="Use Big guide for Big playlist"]')?.getAttribute('aria-checked')`)) === 'true')
  }

  if (phase === 'release-perf') {
    let t = Date.now()
    await go('/sources')
    recordProfileSample('stage:empty-profile')
    await go('/sources/add')
    await fileInput('big.m3u', fs.readFileSync(`${FX}/big.m3u`, 'utf8'))
    ok('release: a 10,000-channel playlist file is read', /Playlist read: 10000 channels/.test(await until(`document.querySelector('.validate-status.is-ok')?.textContent`, 60000) ?? ''))
    await setValue('.add-form input.input', 'Big playlist'); await clickText('button', 'Continue'); await wait(300)
    await clickText('.add-actions button', 'Add Source'); await wait(1500)
    note('release: 10k playlist file read + add (s)', ((Date.now() - t) / 1000).toFixed(1))
    await go('/sources')
    recordProfileSample('stage:after-m3u-10k')
    t = Date.now()
    await go('/sources'); await go('/sources/add'); await clickText('button', 'XMLTV Guide'); await wait(200)
    await fileInput('guide-big.xml.gz', fs.readFileSync(`${FX}/guide-big.xml.gz`).toString('base64'), true)
    ok('release: a 136,000-programme guide file is read', /Guide read: 1000 channels, 136000 programmes/.test(await until(`document.querySelector('.validate-status.is-ok')?.textContent`, 120000) ?? ''))
    await setValue('.add-form input.input', 'Big guide'); await clickText('button', 'Continue'); await wait(300)
    await clickText('.add-actions button', 'Add Source'); await wait(1500)
    note('release: big guide file read + add (s)', ((Date.now() - t) / 1000).toFixed(1))
    await go('/sources')
    recordProfileSample('stage:after-guide-136k')
    await go('/sources/add')
    await fileInput('channels.m3u', fs.readFileSync(`${FX}/channels.m3u`, 'utf8'))
    const fixtureRead = await until(`document.querySelector('.validate-status.is-ok')?.textContent`, 60000)
    const hasSixFixtureChannels = /Playlist read: 6 channels/.test(fixtureRead ?? '')
    ok('release: six-channel playback fixtures are read from a local file', hasSixFixtureChannels, fixtureRead)
    if (hasSixFixtureChannels) {
      await setValue('.add-form input.input', 'Playback fixtures'); await clickText('button', 'Continue'); await wait(300)
      await clickText('.add-actions button', 'Add Source'); await wait(1500)
      await go('/sources')
      const addedFixture = await pill('Playback fixtures')
      ok('release: six-channel playback fixtures are added', /Parsed · 6 channels/.test(addedFixture), addedFixture)
    }
  }

  if (phase === 'perf' || phase === 'release-perf') {
    const hasBigPlaylist = await js(`return [...document.querySelectorAll('.source-row strong')].some(e => e.textContent === 'Big playlist')`)
    if (!hasBigPlaylist) {
      if (kind === 'release') {
        ok('release: 10,000-channel profile fixture was imported from a local file', false, 'Big playlist is missing')
      } else {
        const imported = await addUrl(`${S1}/big.m3u?token=PROFILETOKEN`, 'Big playlist', { wait: 120000 })
        ok('profile fixture imports 10,000 channels', /Playlist read: 10000 channels/.test(imported ?? ''), imported)
      }
    }
    await go('/sources')
    await until(`[...document.querySelectorAll('.source-row .pill')].every(p => !/Importing|Updating/.test(p.textContent))`, 120000)
    const warmupSample = recordProfileSample('warmup:loaded-sources')
    ok('warmup completed before profiling', warmupSample.processes.some((p) => p.process === 'kinora'), rss())
    ok('profile loaded exactly 10,000 channels', /Parsed · 10000 channels/.test(await pill('Big playlist')))
    note('memory at rest (10k channels, big guide)', rss())
    const goToGuide = `() => { history.pushState({}, '', '/live'); dispatchEvent(new PopStateEvent('popstate')) }`
    const guideReady = `() => document.querySelectorAll('.guide-scroll .guide-row[aria-rowindex]').length >= 20`
    await go('/')
    guideProof.fixtureStart = guideOrigin
    const guideMs = await timed(goToGuide, guideReady)
    note('Live TV guide first page of rows (ms)', guideMs)
    const todayProof = guideProofExpression(guideOrigin, 0)
    const tomorrowProof = guideProofExpression(guideOrigin, 1)
    const progMs = await timed(`() => {}`, `() => ${todayProof}.ready`)
    guideProof.today = await js(`return ${todayProof}`)
    guideProof.today.listingWaitMs = progMs
    ok('Guide fixture channels, slots and local day agree', progMs >= 0 && guideProof.today.ready, JSON.stringify(guideProof.today))
    note('then until the page shows programmes (ms)', progMs)
    note('guide DOM size', await js(`return document.querySelectorAll('.guide-row').length + ' rows, ' + document.querySelectorAll('.prog').length + ' programme cells, ' + document.getElementsByTagName('*').length + ' elements'`))
    recordProfileSample('stage:guide-ready')
    const verticalScroll = await scrollFrames('.guide-scroll', 0, 300)
    const horizontalScroll = await scrollFrames('.guide-scroll', 200, 0)
    guideProof.scroll = { vertical: verticalScroll, horizontal: horizontalScroll }
    recordProfileSample('stage:after-scroll')
    note('vertical scroll frames (ms)', JSON.stringify(verticalScroll))
    note('horizontal scroll frames (ms)', JSON.stringify(horizontalScroll))
    if (process.env.KINORA_PERFORMANCE_BUDGET_FILE) {
      const budget = readPerformanceBudget(fs.readFileSync(process.env.KINORA_PERFORMANCE_BUDGET_FILE, 'utf8'))
      if (budget.scroll) {
        const verticalFailures = evaluateScrollBudget(verticalScroll, budget.scroll)
        if (!(verticalScroll.distancePx > 0)) verticalFailures.push('vertical scroll did not move')
        ok('vertical scroll performance budget', verticalFailures.length === 0, verticalFailures.join('; ') || `p95 ${verticalScroll.p95} ms <= ${budget.scroll.maxP95Ms} ms (${verticalScroll.distancePx} px)`)
        const horizontalFailures = evaluateScrollBudget(horizontalScroll, budget.scroll)
        if (!(horizontalScroll.distancePx > 0)) horizontalFailures.push('horizontal scroll did not move')
        ok('horizontal scroll performance budget', horizontalFailures.length === 0, horizontalFailures.join('; ') || `p95 ${horizontalScroll.p95} ms <= ${budget.scroll.maxP95Ms} ms (${horizontalScroll.distancePx} px)`)
      }
    }
    const dayMs = await timed(`() => document.querySelector('[aria-label="Next day"]').click()`, `() => new URLSearchParams(location.search).get('guideDay') === '1' && ${tomorrowProof}.ready`)
    guideProof.tomorrow = await js(`return ${tomorrowProof}`)
    guideProof.tomorrow.listingWaitMs = dayMs
    recordProfileSample('stage:next-day')
    ok('Next day shows the next local fixture window', guideProof.tomorrow.ready &&
      guideProof.tomorrow.dayStart === guideProof.today.dayEnd, JSON.stringify(guideProof.tomorrow))
    note('next day with programmes (ms)', dayMs)
    ok('next-day Guide programmes became ready', dayMs >= 0, `${dayMs} ms`)
    const tuneMs = await timed(`() => [...document.querySelectorAll('.guide-channel-tune')][10]?.click()`, `() => (document.querySelector('.pip-dock-container.is-docked .pip-title-text, .pip-title-text, .pip-min-title, .mini-player strong')?.textContent ?? '').includes('Big Channel')`)
    note('tune a channel from the page (ms)', tuneMs)
    ok('a Guide channel tuned into the player', tuneMs >= 0, `${tuneMs} ms`)
    recordProfileSample('stage:after-tune')
    const chMs = await timed(`() => { history.pushState({}, '', '/live?view=channels'); dispatchEvent(new PopStateEvent('popstate')) }`, `() => document.querySelectorAll('article.channel-card, a.channel-card-primary, a.channel-card').length >= 120`)
    note('Channels view first page of cards (ms)', chMs)
    ok('the first channel-card page became ready', chMs >= 0, `${chMs} ms`)
    recordProfileSample('stage:after-channels')
    const searchMs = await timed(`() => { history.pushState({}, '', '/search?q=Big%20Channel%20999'); dispatchEvent(new PopStateEvent('popstate')) }`, `() => document.querySelector('mark')?.parentElement?.textContent.includes('Big Channel 999')`)
    note('search across 10k channels (ms)', searchMs)
    recordProfileSample('stage:after-search')
    const moreMs = await timed(goToGuide, guideReady)
    const warmMs = moreMs < 0 ? -1 : await timed(`() => {}`, `() => ${todayProof}.ready`)
    guideProof.returnFromSearch = await js(`return ${todayProof}`)
    guideProof.returnFromSearch.listingWaitMs = warmMs
    recordProfileSample('stage:guide-return')
    ok('returning from Search restores the current local Guide window', warmMs >= 0 &&
      guideProof.returnFromSearch.ready && guideProof.returnFromSearch.dayStart === guideProof.today.dayStart,
      JSON.stringify(guideProof.returnFromSearch))
    const firstGuideRow = `() => Number(document.querySelector('.guide-scroll .guide-row[aria-rowindex]')?.getAttribute('aria-rowindex') ?? 0)`
    const firstRowBefore = await js(`return (${firstGuideRow})()`)
    const pageMs = moreMs < 0 || firstRowBefore < 1 ? -1 : await timed(
      `() => { const guide = document.querySelector('.guide-scroll'); guide.scrollTop += guide.clientHeight }`,
      `() => (${firstGuideRow})() > ${firstRowBefore}`,
    )
    note('guide: next virtual viewport rendered (ms)', `${pageMs} (after returning in ${moreMs})`)
    const playerTitle = `() => document.querySelector('.pip-dock-container.is-docked .pip-title-text, .pip-title-text, .pip-min-title, .mini-player strong')?.textContent ?? ''`
    const titleBeforeStep = await js(`return (${playerTitle})()`)
    const stepMs = titleBeforeStep ? await timed(
      `() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true }))`,
      `() => { const title = (${playerTitle})(); return !!title && title !== ${JSON.stringify(titleBeforeStep)} }`,
    ) : -1
    note('channel down (ms)', stepMs)
    ok('PageDown moved playback to the next channel', stepMs >= 0, `${stepMs} ms`)
    const postBrowseSample = recordProfileSample('stage:post-browse')
    const combinedPostBrowseBytes = postBrowseSample.processes.reduce((sum, p) => sum + p.rssBytes, 0)
    note('memory after browsing', `${rss()} (combined ${(combinedPostBrowseBytes / 1048576).toFixed(1)} MiB)`)
    ok('large-input Guide, cards, search, and channel movement completed', [guideMs, progMs, dayMs, tuneMs, chMs, searchMs, moreMs, pageMs, stepMs].every((v) => v >= 0), `${guideMs}/${progMs}/${dayMs}/${tuneMs}/${chMs}/${searchMs}/${moreMs}/${pageMs}/${stepMs}`)

    if (phase === 'perf' && kind === 'dev') {
      await go('/sources')
      await clickText('.source-main', 'Big playlist')
      await wait(500)
      const refreshClicked = await clickText('.source-detail button', 'Refresh now')
      const refreshed = refreshClicked && !!(await until(`document.querySelector('.source-detail')?.innerText.includes('Parsed') && !document.querySelector('.source-detail')?.innerText.includes('Refreshing')`, 120000))
      recordProfileSample('source-refresh:Big playlist')
      ok('profile source refresh completed', refreshed)

      await watch('Fixture HLS')
      const fixturePlaying = !!(await playing(25000, 1))
      recordProfileSample('stream-switch:Fixture HLS')
      ok('profile switched to fixture HLS', fixturePlaying, await status())
      await watch('Fixture AES')
      const encryptedPlaying = !!(await playing(25000, 1))
      recordProfileSample('stream-switch:Fixture AES')
      ok('profile switched to encrypted HLS', encryptedPlaying, await status())

      // Native WebKit WG04 concurrent playback + material tier swap + overlay/tour transition timings
      const qualitySample = await js(`return (() => {
        const v = document.querySelector('video.player-video');
        const q = v && typeof v.getVideoPlaybackQuality === 'function' ? v.getVideoPlaybackQuality() : null;
        return q ? { total: q.totalVideoFrames, dropped: q.droppedVideoFrames } : null;
      })()`)
      note('WG04 concurrent video quality (native WebKit)', qualitySample ? JSON.stringify(qualitySample) : 'unavailable')
      const qualityEvidence = evaluateVideoQualitySample(qualitySample)
      ok('WG04 native video playback quality has low dropped frames', qualityEvidence.passed, JSON.stringify({ sample: qualitySample, reason: qualityEvidence.reason }))

      await go('/settings/appearance')
      await until(`!!document.querySelector('select.ds-select')`, 15000)
      const tierFrameTimes = await js(`return new Promise((resolve) => {
        const select = [...document.querySelectorAll('select.ds-select')].find((s) => [...s.options].some((o) => o.value === 'lightweight'));
        if (!select) { resolve(null); return; }
        const samples = [];
        let last = performance.now();
        let stage = 0;
        const tiers = ['full', 'lightweight', 'solid', 'balanced'];
        const step = (now) => {
          samples.push(Math.round((now - last) * 10) / 10);
          last = now;
          if (samples.length % 10 === 0 && stage < tiers.length) {
            select.value = tiers[stage++];
            select.dispatchEvent(new Event('change', { bubbles: true }));
          }
          if (samples.length < 48) requestAnimationFrame(step);
          else {
            const sorted = samples.slice(1).sort((a, b) => a - b);
            resolve({ count: sorted.length, p50: sorted[Math.floor(sorted.length * 0.5)], p95: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))], max: sorted[sorted.length - 1], tier: document.documentElement.dataset.materialTier ?? '' });
          }
        };
        requestAnimationFrame(step);
      })`)
      note('WG04 WebKit material tier transition frames (ms)', JSON.stringify(tierFrameTimes))
      ok('WG04 WebKit material tier toggles stayed responsive', !!tierFrameTimes && tierFrameTimes.p95 <= 50, JSON.stringify(tierFrameTimes))

      await go('/library')
      recordProfileSample('navigation:library-after-stream-switches')
      const labels = profileSamples.map(({ label }) => label)
      ok('profile trace covers navigation, source refresh, and stream switches', labels.some((label) => label.startsWith('navigation:')) && labels.includes('source-refresh:Big playlist') && labels.includes('stream-switch:Fixture HLS') && labels.includes('stream-switch:Fixture AES'))
    } else {
      note('packaged release profile', 'active video and local loopback fixtures are covered by the dev perf phase')
    }
  }

  if (phase === 'discovery') {
    await go('/sources?tab=discovery')
    const bar = await until(`(() => { const t = document.querySelector('.catalogue-bar')?.textContent ?? ''; return /playlists · catalogue fetched/.test(t) ? t : null })()`, 40000)
    ok('the live catalogue loads', !!bar, bar)
    await setValue('.catalogue-search input', 'kingdom')
    ok('search works', (await until(`document.querySelector('.discovery .source-row strong')?.textContent === 'United Kingdom'`)) === true)
    await setValue('.catalogue-search input', ''); await clickText('.discovery button', 'Languages'); await wait(300)
    ok('rows are paged', (await js(`return document.querySelectorAll('.discovery .source-row').length`)) === 50)
    await clickText('.discovery button', 'Show 50 more'); await wait(300)
    ok('show more adds a page', (await js(`return document.querySelectorAll('.discovery .source-row').length`)) === 100)
    await clickText('.discovery button', 'Check for updates')
    ok('refresh completes', !!(await until(`!/Checking/.test(document.querySelector('.catalogue-bar')?.textContent ?? '') && /fetched just now/.test(document.querySelector('.catalogue-bar')?.textContent ?? '')`, 40000)))
    await setValue('.catalogue-search input', 'french'); await wait(300)
    await js(`[...document.querySelectorAll('.discovery .source-main')].find(b => b.querySelector('strong')?.textContent === 'French').click()`); await wait(400)
    await clickText('dialog[open] button', 'Read this playlist'); await wait(150)
    await clickText('dialog[open] button', 'Cancel'); await wait(300)
    ok('a read can be cancelled', (await js(`return document.querySelector('dialog[open]')?.innerText ?? ''`)).includes('Read this playlist'))
    await js(`document.querySelector('dialog[open] [aria-label="Close"]')?.click()`); await wait(300)
    await setValue('.catalogue-search input', 'english'); await wait(300)
    await js(`[...document.querySelectorAll('.discovery .source-main')].find(b => b.querySelector('strong')?.textContent === 'English').click()`); await wait(400)
    let t = Date.now()
    await clickText('dialog[open] button', 'Read this playlist')
    const read = await until(`(() => { const t = document.querySelector('dialog[open]')?.innerText ?? ''; return /Kinora read the playlist/.test(t) || document.querySelector('dialog[open] .field-error') ? t : null })()`, 90000)
    ok('a large real catalogue playlist is read through the UI', /Kinora read the playlist: \d+ channels/.test(read ?? ''), (read ?? '').split('\n').find((l) => /read the playlist|could not/i.test(l)))
    note('English playlist read (s)', ((Date.now() - t) / 1000).toFixed(1))
    t = Date.now()
    await clickText('dialog[open] button', 'Add to my sources')
    ok('it is added', !!(await until(`/Added as/.test(document.querySelector('dialog[open]')?.innerText ?? '')`, 30000)))
    note('add (s)', ((Date.now() - t) / 1000).toFixed(1))
    note('memory after the large import', rss())
  }

  if (phase === 'restart' || phase === 'offline') {
    await go('/sources')
    await until(`[...document.querySelectorAll('.source-row .pill')].length > 0 && [...document.querySelectorAll('.source-row .pill')].every(p => !/Importing|Updating/.test(p.textContent))`, 120000)
    const pills = await js(`return [...document.querySelectorAll('.source-row')].filter(r => !r.textContent.includes('Sample')).map(r => r.querySelector('strong').textContent + ' = ' + r.querySelector('.pill').textContent)`)
    note('sources after start', pills.join(' | '))
    ok('saved sources and guides restored', ['Fixture web', 'Local file', 'Fixture guide', 'Big playlist', 'Big guide'].every((n) => pills.some((p) => p.startsWith(n))))
    if (phase === 'offline') ok('offline: the index playlist keeps its channels', pills.some((p) => /English = Refresh failed · \d+ channels kept/.test(p)), pills.find((p) => p.includes('English')))
    else ok('the index playlist refreshed at startup', pills.some((p) => /English = Parsed/.test(p)), pills.find((p) => p.includes('English')))
    ok('the local file source asks for its file again', pills.some((p) => /^Local file = Saved/.test(p)))
    await go('/live?group=Favourites')
    ok('favourites survive', !!(await until(`[...document.querySelectorAll('.guide-row')].some(r => r.textContent.includes('Fixture HLS'))`)))
    ok('theme survives', (await js('return document.documentElement.dataset.theme')) === 'light')
    await go('/live')
    ok('guide listings survive', /Fixture News/.test(await until(`[...document.querySelectorAll('.guide-row')].find(r => r.textContent.includes('Fixture HLS'))?.querySelector('.prog.is-now')?.textContent`) ?? ''))
    ok('hand match survives', /Other Show/.test(await until(`[...document.querySelectorAll('.guide-row')].find(r => r.textContent.includes('Fixture AES'))?.querySelector('.prog.is-now')?.textContent`) ?? ''))
    await go('/library')
    ok('history survives', (await text()).includes('Fixture HLS'))
    if (phase === 'offline') {
      await go('/sources?tab=discovery')
      ok('offline: the cached catalogue is browsable', !!(await until(`document.querySelectorAll('.discovery .source-row').length > 0`)))
      await clickText('.discovery button', 'Check for updates')
      ok('offline: the refresh fails safely', /is shown\./.test(await until(`document.querySelector('.discovery .field-error')?.textContent`, 40000) ?? ''))
    }
    await watch('Fixture HLS')
    ok('the fixture channel plays after a restart', !!(await playing()))
    await noSecrets()
    note('memory', rss())
  }

  if (phase === 'offline-all') {
    await go('/sources')
    await until(`[...document.querySelectorAll('.source-row .pill')].length > 0 && [...document.querySelectorAll('.source-row .pill')].every(p => !/Importing|Updating/.test(p.textContent))`, 120000)
    const pills = await js(`return [...document.querySelectorAll('.source-row')].filter(r => !r.textContent.includes('Sample')).map(r => r.querySelector('strong').textContent + ' = ' + r.querySelector('.pill').textContent)`)
    note('sources with nothing reachable', pills.join(' | '))
    ok('every playlist keeps its channels', ['Fixture web = Refresh failed · 6 channels kept', 'Big playlist = Refresh failed · 10000 channels kept'].every((p) => pills.includes(p)) && pills.some((p) => /English = Refresh failed · \d+ channels kept$/.test(p)))
    ok('every guide keeps its programmes', ['Fixture guide = Refresh failed · 88 programmes kept', 'Big guide = Refresh failed · 136000 programmes kept'].every((p) => pills.includes(p)))
    await go('/live')
    ok('cached listings still shown', /Fixture News/.test(await until(`[...document.querySelectorAll('.guide-row')].find(r => r.textContent.includes('Fixture HLS'))?.querySelector('.prog.is-now')?.textContent`) ?? ''))
    await watch('Fixture HLS')
    const st = await until(`document.querySelector('.player-status')?.textContent`, 20000)
    ok('playback says why it cannot play, without hanging', !!st && !(await js(`return document.querySelector('video.player-video')?.currentTime > 0`)), st)
  }

  if (phase === 'fullscreen') {
    await watch('Fixture HLS')
    await playing()
    const realClick = async (css) => { const el = await wd('POST', `${S}/element`, { using: 'css selector', value: css }); await wd('POST', `${S}/element/${Object.values(el)[0]}/click`, {}) }
    await realClick('[aria-label="Full screen"]'); await wait(1200)
    const inFs = await js(`return document.querySelector('.player')?.classList.contains('is-fullscreen') ?? false`)
    const toast = await js(`return document.querySelector('.toast, [role="status"]')?.textContent ?? ''`)
    note('full screen after a real click', `${inFs}; ${toast.slice(0, 80)}`)
    ok('full screen engages from a real click', inFs)
    if (inFs) {
      await realClick('[aria-label="Exit full screen"]'); await wait(1000)
      ok('and leaves it', !(await js(`return document.querySelector('.player')?.classList.contains('is-fullscreen') ?? false`)))
    }
    ok('Escape unwinds the player and leaves it', await escapePlayer(), await js(`return location.pathname`))
  }

  if (phase === 'removeguide') {
    const cache = () => fs.readdirSync(STORE).filter((f) => f.startsWith('guide-'))
    const before = cache()
    await go('/sources')
    await until(`[...document.querySelectorAll('.source-row .pill')].length > 0 && [...document.querySelectorAll('.source-row .pill')].every(p => !/Importing|Updating/.test(p.textContent))`, 120000)
    await clickText('.source-main', 'Big guide'); await wait(400)
    await clickText('dialog[open] button', 'Remove'); await wait(300); await clickText('dialog[open] button', 'Remove source'); await wait(1500)
    const after = cache()
    ok('removing a guide deletes its programme cache', after.length === before.length - 1, `${before.length} -> ${after.length}`)
    const saved = JSON.parse(fs.readFileSync(`${STORE}/sources.json`, 'utf8'))
    ok('and its definition', !saved.guides.some((g) => g.name === 'Big guide'))
    await go('/live')
    ok('its channels now say there is no guide', /No guide for this playlist/.test(await until(`[...document.querySelectorAll('.guide-row')].find(r => r.textContent.includes('Big Channel 0'))?.textContent`) ?? ''))
  }

  if (phase === 'removal') {
    // Run after removeguide (which covers guide and cache removal): removes the fixture playlist.
    await go('/sources')
    await until(`[...document.querySelectorAll('.source-row .pill')].every(p => !/Importing|Updating/.test(p.textContent))`, 120000)
    await clickText('.source-main', 'Fixture web'); await wait(400)
    await clickText('dialog[open] button', 'Remove'); await wait(300); await clickText('dialog[open] button', 'Remove source'); await wait(1000)
    const saved = JSON.parse(fs.readFileSync(`${STORE}/sources.json`, 'utf8'))
    ok('removing a playlist drops its hand matches and guide links', saved.mappings.length === 0 && saved.guides.every((g) => g.playlists.every((p) => saved.sources.some((s) => s.id === p))), JSON.stringify(saved.mappings))
    await go('/library')
    ok('its channels leave favourites and history', !(await text()).includes('Fixture HLS'))
  }

  if (phase === 'dst') {
    await go('/live')
    note('time zone', await js(`return Intl.DateTimeFormat().resolvedOptions().timeZone`))
    const days = await js(`return [...document.querySelectorAll('.date-select')[0].options].map(o => o.value + '=' + o.textContent)`)
    // Defaults: the US change on 1 Nov 2026 (25 hours). KINORA_DST_DAY / KINORA_DST_TICKS test another day.
    const dayText = process.env.KINORA_DST_DAY ?? ' 1 Nov'
    const wantTicks = Number(process.env.KINORA_DST_TICKS ?? 50)
    const nov1 = days.find((d) => d.includes(dayText))
    ok(`the guide can show the clock-change day (${dayText.trim()})`, !!nov1, days.join(' | '))
    if (nov1) {
      await js(`const s = document.querySelector('.date-select'); s.value = arguments[0]; s.dispatchEvent(new Event('change', { bubbles: true }))`, nov1.split('=')[0]); await wait(600)
      const ticks = await js(`return document.querySelectorAll('.guide-ticks .tick').length`)
      const labels = await js(`return [...document.querySelectorAll('.guide-ticks .tick')].slice(2, 6).map(t => t.textContent).join(' ')`)
      ok(`the clock-change day is ${wantTicks / 2} hours (${wantTicks} half-hour ticks)`, ticks === wantTicks, `${ticks} ticks; ${labels}`)
      await js(`const s = document.querySelector('.date-select'); s.value = '0'; s.dispatchEvent(new Event('change', { bubbles: true }))`); await wait(400)
      ok('an ordinary day is 24 hours', (await js(`return document.querySelectorAll('.guide-ticks .tick').length`)) === 48)
    }
  }

  if (phase === 'migration' || phase === 'future' || phase === 'corrupt') {
    await go('/sources')
    await wait(1500)
    const t = await text()
    if (phase === 'migration') {
      ok('a D5 (schema 1) file loads', t.includes('Old lineup'))
      ok('it is not rewritten just by loading', !fs.existsSync(`${STORE}/sources.v1.json`))
      ok('a guide can be added to it', /Guide read/.test(await addUrl(`${S1}/guide.xml.gz`, 'Migrated guide', { guide: true }) ?? ''))
      const saved = JSON.parse(fs.readFileSync(`${STORE}/sources.json`, 'utf8'))
      ok('the first save writes schema 2 and keeps the schema 1 file', saved.version === 2 && fs.existsSync(`${STORE}/sources.v1.json`) && JSON.parse(fs.readFileSync(`${STORE}/sources.v1.json`, 'utf8')).version === 1)
    }
    if (phase === 'future') {
      ok('a newer file is reported and left alone', /written by a newer version of Kinora/.test(t))
      await addUrl(`${S1}/channels.m3u?token=PLAYLISTTOKEN`, 'Should not save'); await wait(800)
      ok('nothing is written over it', fs.readFileSync(`${STORE}/sources.json`, 'utf8').includes('"version":3'))
    }
    if (phase === 'corrupt') {
      ok('a damaged file is reported', /set aside, not deleted/.test(t))
      ok('the damaged copy is kept', fs.readdirSync(STORE).some((f) => f.startsWith('sources.json.corrupt-')))
    }
  }

  if (phase === 'release') {
    await go('/live?view=channels')
    ok('release: first run shows nothing fictional', !(await text()).includes('Northlight One'))
    ok('release: loopback is refused (no fixture bypass in release)', /local, private or reserved/.test(await addUrl(`${S1}/channels.m3u`) ?? ''))
    await go('/sources/add')
    await fileInput('test-streams.m3u', '#EXTM3U\n#EXTINF:-1 tvg-id="FX.HLS" group-title="Test streams",Big Buck Bunny 480p\nhttps://test-streams.mux.dev/x36xhzz/url_6/193039199_mp4_h264_aac_hq_7.m3u8\n#EXTINF:-1 tvg-id="mux.bbb" group-title="Test streams",Big Buck Bunny adaptive\nhttps://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8\n')
    ok('release: a local M3U file is read', !!(await until(`document.querySelector('.validate-status.is-ok')`)))
    await setValue('.add-form input.input', 'Test streams'); await clickText('button', 'Continue'); await wait(300)
    await clickText('.add-actions button', 'Add Source'); await wait(800)
    await watch('Big Buck Bunny 480p')
    const p = await playing(45000, 3)
    ok('release: a public HLS test stream plays through kstream', !!p, p ?? await status())
    await clickSel('[aria-label="Pause"]'); await wait(800)
    ok('release: pause works', await js(`return document.querySelector('video.player-video')?.paused === true`))
    await go('/sources/add'); await clickText('button', 'XMLTV Guide'); await wait(200)
    await fileInput('guide.xml.gz', fs.readFileSync(`${FX}/guide.xml.gz`).toString('base64'), true)
    ok('release: a gzip guide file is read', /Guide read: 2 channels/.test(await until(`document.querySelector('.validate-status.is-ok')?.textContent`) ?? ''))
    await setValue('.add-form input.input', 'Guide file'); await clickText('button', 'Continue'); await wait(300)
    await clickText('.add-actions button', 'Add Source'); await wait(800)
    await go('/live')
    ok('release: guide listings match the channel', /Fixture News/.test(await until(`[...document.querySelectorAll('.guide-row')].find(r => r.textContent.includes('Big Buck Bunny 480p'))?.querySelector('.prog.is-now')?.textContent`) ?? ''))
    await go('/sources?tab=discovery')
    ok('release: Discovery shows the empty user-supplied index state', !!(await until(`document.querySelector('.catalogue-mode-bar')?.textContent.includes('Source Indexes') && document.body.textContent.includes('No source indexes added yet')`)))
    await clickText('.catalogue-mode-bar button', 'All Media Directory')
    ok('release: the local media directory loads', !!(await until(`document.querySelectorAll('.media-resources-grid .res-card').length > 0`)))
    await noSecrets()
    note('release memory', rss())
  }

  if (phase === 'release-restart') {
    await go('/sources')
    await until(`[...document.querySelectorAll('.source-row .pill')].length > 0 && [...document.querySelectorAll('.source-row .pill')].every(p => !/Importing|Updating/.test(p.textContent))`, 60000)
    const t = await text()
    ok('release: sources and guide restored', t.includes('Test streams') && t.includes('Guide file'))
    ok('release: the file source asks for its file again', /Saved · 2 channels/.test(await pill('Test streams')))
    await go('/live')
    ok('release: cached guide listings shown after restart', /Fixture News/.test(await until(`[...document.querySelectorAll('.guide-row')].find(r => r.textContent.includes('Big Buck Bunny 480p'))?.querySelector('.prog.is-now')?.textContent`) ?? ''))
    await go('/sources?tab=discovery')
    await clickText('.catalogue-mode-bar button', 'All Media Directory')
    ok('release: the local media directory opens after restart', !!(await until(`document.querySelectorAll('.media-resources-grid .res-card').length > 0`)))
  }

  if (phase === 'recovery') {
    // A failing stream recovers with Retry once its server has the segments again.
    await watch('Fixture Missing')
    await until(`document.querySelector('video.player-video')`)
    await js(`window.__mediaTrace = []; const v = document.querySelector('video.player-video'); for (const n of ['playing', 'waiting', 'pause', 'stalled', 'error', 'timeupdate']) v.addEventListener(n, () => window.__mediaTrace.push({ n, t: v.currentTime, p: v.paused, r: v.readyState, e: v.error?.code }))`)
    const buffering = await until(`window.__mediaTrace.some(e => e.n === 'waiting')`, 15000)
    const mediaTrace = await js(`return { events: window.__mediaTrace.slice(-24), status: document.querySelector('.recovery-stage')?.innerText ?? null }`)
    ok('missing segments enter buffering before automatic recovery', !!buffering, JSON.stringify(mediaTrace))
    for (const f of ['seg00.ts', 'seg01.ts']) fs.copyFileSync(`${FX}/hls/${f}`, `${FX}/missing/${f}`)
    try {
      ok('automatic recovery resumes after segments return', !!(await playing(30000, 0.5)), await status())
    } finally {
      for (const f of ['seg00.ts', 'seg01.ts']) fs.rmSync(`${FX}/missing/${f}`, { force: true })
    }
    // Switching away from a slow stream stops its requests.
    const LOG = `${process.env.KINORA_SMOKE_DIR ?? '/tmp/kinora-smoke'}/fixture.log`
    await watch('Fixture Slow'); await wait(1500)
    const switched = Date.now() / 1000
    await watch('Fixture HLS')
    ok('the next channel plays', !!(await playing()))
    await wait(12000)
    const late = fs.readFileSync(LOG, 'utf8').split('\n').filter((l) => l.includes('/slow/') && Number(l.split(' ')[0]) > switched + 1)
    ok('no slow-stream requests after switching away', late.length === 0, late.join(' ; '))
  }

  if (phase === 'guide-edge') {
    // Fixtures are today's, and guides drop programmes that ended over 12 hours ago: the morning ones must still be kept.
    if (new Date().getHours() >= 20) { note('skipped', 'run guide-edge between 00:00 and 20:00 local time (use libfaketime if needed)'); throw new Error('guide-edge is clock-bound') }
    ok('fixture playlist added', /Playlist read: 6 channels/.test(await addUrl(`${S1}/channels.m3u?token=PLAYLISTTOKEN`, 'Fixture web') ?? ''))
    ok('edge-case guide added', /Guide read: 1 channels, 5 programmes/.test(await addUrl(`${S1}/guide-edge.xml`, 'Edge guide', { guide: true }) ?? ''))
    await go('/live')
    const progs = async () => js(`return [...([...document.querySelectorAll('.guide-row')].find(r => r.textContent.includes('Fixture HLS'))?.querySelectorAll('.prog') ?? [])].map(p => ({ t: p.querySelector('.prog-title')?.textContent, a: p.getAttribute('aria-label'), l: parseFloat(p.style.left), w: parseFloat(p.style.width) }))`)
    await until(`[...document.querySelectorAll('.guide-row')].find(r => r.textContent.includes('Fixture HLS'))?.querySelectorAll('.prog').length >= 5`)
    const today = await progs()
    note('today', today.map((p) => p.a).join(' | '))
    const get = (t) => today.find((p) => p.t?.includes(t))
    ok('+0100 time shown in local time', /10:00 to 11:00/.test(get('Edge Offset Plus')?.a ?? ''))
    ok('-0500 time shown in local time', /11:00 to 12:00/.test(get('Edge Offset Minus')?.a ?? ''))
    const minus = get('Edge Offset Minus'), after = get('Edge After Gap')
    ok('a two-hour gap stays empty', !!minus && !!after && after.l - (minus.l + minus.w) > 100, minus && after ? `${minus.l + minus.w} -> ${after.l}` : '')
    ok('a programme crossing midnight shows its real times', /23:00 to 01:00/.test(get('Edge Late Film')?.a ?? ''))
    await clickSel('[aria-label="Next day"]'); await wait(800)
    const next = await progs()
    const late = next.find((p) => p.t?.includes('Edge Late Film'))
    ok('next day starts with the rest of it, cut at midnight', !!late && late.l === 0, JSON.stringify(late))
  }

  if (phase === 'guide-errors') {
    for (const [file, re, label] of [
      ['guide-truncated.xml', /not well-formed XML|ends before its closing <\/tv> tag/, 'a truncated (malformed) guide'],
      ['guide-huge.xml?token=GUIDETOKEN', /larger than the 64 MB limit/, 'a download over 64 MB'],
      ['guide-bomb.xml.gz?token=GUIDETOKEN', /larger than 128 MB once uncompressed/, 'a gzip bomb'],
      ['guide-over.xml.gz?token=GUIDETOKEN', /more than 150000 programmes/, 'a guide over the programme cap'],
    ]) {
      const r = await addUrl(`${S1}/${file}`, null, { guide: true, wait: 90000 })
      ok(`${label} is refused`, re.test(r ?? ''), r)
      ok(`its message names no token or path`, !/GUIDETOKEN|guide-|\.xml/.test(r ?? ''), r)
    }
    await go('/sources'); await go('/sources/add'); await clickText('button', 'XMLTV Guide'); await wait(200)
    await fileInput('laughs.xml', fs.readFileSync(`${FX}/laughs.xml`, 'utf8'))
    ok('an entity-expansion guide is refused', /declares its own XML entities/.test(await until(`document.querySelector('.field-error')?.textContent`) ?? ''))
  }

  if (phase === 'realguide') {
    const t = Date.now()
    const r = await addUrl('https://raw.githubusercontent.com/dp247/Freeview-EPG/master/epg.xml', 'Freeview EPG', { guide: true, wait: 120000 })
    ok('a real-world XMLTV guide (Freeview-EPG, 21 MB) is read through the guarded fetch', /Guide read: \d+ channels, \d+ programmes/.test(r ?? ''), r)
    note('real guide read + add (s)', ((Date.now() - t) / 1000).toFixed(1))
    note('memory', rss())
    const caches = fs.readdirSync(STORE).filter((f) => f.startsWith('guide-')).map((f) => fs.readFileSync(`${STORE}/${f}`, 'utf8'))
    ok('its cache keeps no logo or other addresses', caches.length > 0 && caches.every((c) => !/tv-logos|raw\.githubusercontent\.com/.test(c)))
    await go('/sources'); await clickText('.source-main', 'Freeview EPG'); await wait(500)
    note('detail', (await js(`return document.querySelector('dialog[open]')?.innerText ?? ''`)).split('\n').filter((l) => /Listings|Guide|Skipped|programme|channel/i.test(l)).slice(0, 8).join(' | '))
  }

  if (phase === 'discovery-more' || phase === 'discovery-stale-offline') {
    // Age the cached catalogue before Discovery opens (it is only read when Discovery opens).
    const file = `${STORE}/catalogue.json`
    const c = JSON.parse(fs.readFileSync(file, 'utf8'))
    c.catalogue.fetchedAt = Date.now() - 3 * 86400000
    fs.writeFileSync(file, JSON.stringify(c))
    await go('/sources?tab=discovery')
    const first = await until(`(() => { const t = document.querySelector('.catalogue-bar')?.textContent ?? ''; return document.querySelectorAll('.discovery .source-row').length > 0 && t ? t : null })()`, 20000)
    ok('a 3-day-old copy opens with a usable list', !!first, first)
    if (phase === 'discovery-more') {
      ok('and is updated because it is out of date', !!(await until(`/fetched just now/.test(document.querySelector('.catalogue-bar')?.textContent ?? '')`, 40000)))
      ok('the update replaced the cached copy', Date.now() - JSON.parse(fs.readFileSync(file, 'utf8')).catalogue.fetchedAt < 120000)
      await clickText('.discovery button', 'Languages'); await setValue('.catalogue-search input', 'english')
      await until(`document.querySelector('.discovery .source-row strong')?.textContent === 'English'`)
      ok('an imported entry is marked Added in the list', (await js(`return document.querySelector('.discovery .source-row')?.textContent ?? ''`)).includes('Added'))
      await js(`document.querySelector('.discovery .source-main').click()`); await wait(400)
      const d = await js(`return document.querySelector('dialog[open]')?.innerText ?? ''`)
      ok('and offers no second import', /Added as .*English/.test(d) && !/Read this playlist/.test(d))
    } else {
      const err = await until(`document.querySelector('.discovery .field-error')?.textContent`, 40000)
      ok('offline: the update fails with a reason and the old copy stays', /is shown\./.test(err ?? ''), err)
      ok('offline: it says the copy may be out of date', /may be out of date/.test(await js(`return document.querySelector('.catalogue-bar')?.textContent ?? ''`)))
      await clickText('.discovery button', 'Check for updates')
      ok('offline: retry fails safely again', /is shown\./.test(await until(`document.querySelector('.discovery .field-error')?.textContent`, 40000) ?? ''))
      ok('offline: the list is still usable', (await js(`return document.querySelectorAll('.discovery .source-row').length`)) > 0)
    }
  }

  if (phase === 'perms') {
    const mode = (p) => (fs.statSync(p).mode & 0o777).toString(8)
    ok('the saved-sources folder is 0700', mode(STORE) === '700', mode(STORE))
    const files = fs.readdirSync(STORE).map((f) => `${f}=${mode(`${STORE}/${f}`)}`)
    ok('every file in it is 0600', files.every((f) => f.endsWith('=600')), files.join(', '))
  }

  if (phase === 'release-player') {
    // A file source has no stream addresses after a restart: choose the file again, as a user would.
    await go('/sources'); await clickText('.source-main', 'Test streams'); await wait(400)
    await fileInput('test-streams.m3u', '#EXTM3U\n#EXTINF:-1 tvg-id="FX.HLS" group-title="Test streams",Big Buck Bunny 480p\nhttps://test-streams.mux.dev/x36xhzz/url_6/193039199_mp4_h264_aac_hq_7.m3u8\n#EXTINF:-1 tvg-id="mux.bbb" group-title="Test streams",Big Buck Bunny adaptive\nhttps://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8\n')
    ok('release: choosing the file again re-reads it', /Parsed · 2 channels/.test(await until(`(() => { const t = document.querySelector('dialog[open] .pill')?.textContent ?? ''; return /Parsed/.test(t) ? t : null })()`, 20000) ?? ''))
    await js(`document.querySelector('dialog[open] [aria-label="Close"]')?.click()`); await wait(300)
    await watch('Big Buck Bunny 480p')
    ok('release: the stream plays', !!(await playing(45000, 2)))
    await clickSel('[aria-label="Mute"]'); await wait(300)
    ok('release: mute', await js(`return document.querySelector('video.player-video').muted`))
    await clickSel('[aria-label="Unmute"]'); await wait(200)
    await js(`const i = document.querySelector('input[aria-label="Volume"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '30'); i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true }))`); await wait(300)
    ok('release: volume', Math.abs((await js(`return document.querySelector('video.player-video').volume`)) - 0.3) < 0.02)
    const realClick = async (css) => { const el = await wd('POST', `${S}/element`, { using: 'css selector', value: css }); await wd('POST', `${S}/element/${Object.values(el)[0]}/click`, {}) }
    await realClick('[aria-label="Full screen"]'); await wait(1200)
    ok('release: full screen from a real click', await js(`return !!document.fullscreenElement`))
    await realClick('[aria-label="Exit full screen"]'); await wait(1000)
    ok('release: leaves full screen', !(await js(`return !!document.fullscreenElement`)))
    await clickSel('[aria-label="Pause"]'); await wait(800)
    ok('release: pause', await js(`return document.querySelector('video.player-video').paused`))
    await clickSel('[aria-label="Play"]')
    ok('release: resume', !!(await playing(15000, 0)))
    await watch('Big Buck Bunny adaptive')
    ok('release: switching to an adaptive (master) stream plays', !!(await playing(45000, 2)))
    ok('release: Escape unwinds the player and leaves it', await escapePlayer())
    await go('/library')
    ok('release: history records it', (await text()).includes('Big Buck Bunny'))
    await noSecrets()
  }

  if (phase === 'release-offline') {
    await go('/sources')
    await until(`[...document.querySelectorAll('.source-row .pill')].length > 0 && [...document.querySelectorAll('.source-row .pill')].every(p => !/Importing|Updating/.test(p.textContent))`, 60000)
    const t = await text()
    ok('release offline: sources and guide restored', t.includes('Test streams') && t.includes('Guide file'))
    await go('/live')
    ok('release offline: cached listings shown', /Fixture News/.test(await until(`[...document.querySelectorAll('.guide-row')].find(r => r.textContent.includes('Big Buck Bunny 480p'))?.querySelector('.prog.is-now')?.textContent`) ?? ''))
    await go('/sources?tab=discovery')
    ok('release offline: cached catalogue browsable', !!(await until(`document.querySelectorAll('.discovery .source-row').length > 0`)))
    await watch('Big Buck Bunny 480p')
    const st = await until(`document.querySelector('.player-status')?.textContent`, 20000)
    ok('release offline: a restored file channel says why it cannot play', /Choose the file again/.test(st ?? ''), st)
  }

  if (phase === 'release-removal') {
    const cache = () => fs.readdirSync(STORE).filter((f) => f.startsWith('guide-'))
    const before = cache().length
    await go('/sources')
    await until(`[...document.querySelectorAll('.source-row .pill')].every(p => !/Importing|Updating/.test(p.textContent))`, 60000)
    await clickText('.source-main', 'Guide file'); await wait(400)
    await clickText('dialog[open] button', 'Remove'); await wait(300); await clickText('dialog[open] button', 'Remove source'); await wait(1200)
    ok('release: removing a guide deletes its cache', cache().length === before - 1, `${before} -> ${cache().length}`)
    await clickText('.source-main', 'Test streams'); await wait(400)
    await clickText('dialog[open] button', 'Remove'); await wait(300); await clickText('dialog[open] button', 'Remove source'); await wait(1200)
    const saved = JSON.parse(fs.readFileSync(`${STORE}/sources.json`, 'utf8'))
    ok('release: removing the playlist leaves nothing behind', saved.sources.length === 0 && saved.guides.length === 0 && saved.mappings.length === 0, JSON.stringify(saved).slice(0, 120))
    await go('/live?view=channels')
    ok('release: no fictional channels return', !(await text()).includes('Northlight One'))
    await go('/library')
    ok('release: its history entries are gone', !(await text()).includes('Big Buck Bunny'))
  }

  if (phase === 'external-link') {
    // The desktop app cannot open outside addresses (no opener plugin): the provider credit must be text.
    await go('/sources?tab=discovery')
    await until(`document.querySelectorAll('.discovery .source-row').length > 0`, 40000)
    ok('external index references stay plain text, not dead links', (await js(`return document.querySelector('.discovery .demo-note a') === null`)) === true)
    ok('the app window stays in Kinora', !/github\.com/.test(await wd('GET', `${S}/url`)))
  }

  if (phase === 'dvr-075') {
    assert.ok(dvr075)
    const {dir,storage,config,programmes,xmlSha}=dvr075
    const [past,,first,second]=programmes
    const recordPath=path.join(dir,'recordings.json'), barrier=recordPath+'.tmp'
    const rulesPath=path.join(dir,'rules.json'), rulesBarrier=rulesPath+'.tmp'
    const diskRaw=()=>fs.existsSync(recordPath)?fs.readFileSync(recordPath,'utf8'):null
    const diskRows=()=>JSON.parse(diskRaw()??'[]')
    const nativeRead=async command=>{
      assert.ok(['dvr_get_config','dvr_get_storage_info','dvr_get_recordings','dvr_get_rules'].includes(command))
      const receipt=await jsAsync(`const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke(arguments[0],{}).then(value=>done({value})).catch(error=>done({error:String(error?.message||error)}))`,command)
      assert.ok(Object.hasOwn(receipt,'value'), 'Native read failed: '+command)
      return receipt.value
    }
    const selectProgramme=async p=>{
      // Fresh Guide route resets selected day; choose the programme's actual
      // local calendar day even if this job begins close to midnight.
      await go('/sources');await go('/live')
      const day=new Date(p.start*1000), today=new Date()
      const key=d=>Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())
      const offset=(key(day)-key(today))/86400000
      assert.ok([-1,0,1].includes(offset),'Fixture programme outside bounded day range')
      if(offset!==0){assert.ok(await clickSel(`[aria-label="${offset<0?'Previous':'Next'} day"]`));await wait(250)}
      const candidate=await until(`(() => {const rows=[...document.querySelectorAll('.guide-row')].filter(r=>r.textContent.includes('Fixture Live DVR')); if(rows.length!==1)return null;const matches=[...rows[0].querySelectorAll('button.prog[data-pid]')].filter(b=>b.textContent.includes(${JSON.stringify(p.title)}));return matches.length===1 ? {id:matches[0].dataset.pid,past:matches[0].classList.contains('is-past'),now:matches[0].classList.contains('is-now')} : null})()`,20000)
      assert.ok(candidate?.id, 'Exact authored programme absent: '+p.title)
      assert.equal(candidate.past,p.end*1000<=Date.now())
      assert.equal(candidate.now,p.start*1000<=Date.now()&&p.end*1000>Date.now())
      // The exact grid cell now opens an anchored preview, not full details.
      // Keep the original programme identity, then enter its real details
      // before asserting full-pane eligibility or changing a recording.
      const programmeSelector=await js(`return 'button.prog[data-pid="'+CSS.escape(arguments[0])+'"]'`,candidate.id)
      const owner='dialog[open][data-input-scope="live-guide-programme"]'
      const observe=()=>js(`const dialogs=[...document.querySelectorAll(arguments[0])],d=dialogs.length===1?dialogs[0]:null,p=d?.querySelector('.panel-inner');
        return {count:dialogs.length,preview:!!d?.classList.contains('guide-programme-preview'),sheet:!!d?.classList.contains('sheet'),stage:p?.querySelector('.panel-head .label')?.textContent??null,title:p?.querySelector('.panel-title')?.textContent??null,channel:p?.querySelector('.panel-channel')?.textContent??null,programme:new URLSearchParams(location.search).get('programme'),actions:[...p?.querySelectorAll('button,a')??[]].map(b=>({label:b.textContent.trim(),disabled:b.disabled===true}))}`,owner)
      try {
        await clickStableNative(programmeSelector,'dvr075-select-'+p.title.replace(/[^A-Za-z0-9]+/g,'-'),{scroll:true})
        assert.ok(await until(`(() => {const d=document.querySelector(${JSON.stringify(owner)});return d?.classList.contains('guide-programme-preview')&&d.querySelector('.panel-title')?.textContent===${JSON.stringify(p.title)}})()`,10000),'Exact programme preview did not open')
        const preview=await observe()
        note('dvr075 exact programme preview',JSON.stringify(preview))
        assert.equal(preview.count,1);assert.equal(preview.preview,true);assert.equal(preview.stage,'Programme preview')
        assert.equal(preview.title,p.title);assert.equal(preview.programme,candidate.id);assert.ok(preview.channel?.includes('Fixture Live DVR'))
        assert.equal(preview.actions.filter(b=>b.label==='More details'&&!b.disabled).length,1)
        if(candidate.past)assert.equal(preview.actions.some(b=>/Watch on Catch-up|Try Catch-up|Record Now|Schedule Recording/.test(b.label)),false)
        const more=owner+'.guide-programme-preview .panel-actions > button:last-child'
        assert.equal(await js(`const rows=[...document.querySelectorAll(arguments[0])];return rows.length===1?rows[0].textContent.trim():null`,more),'More details')
        await clickStableNative(more,'dvr075-details-'+p.title.replace(/[^A-Za-z0-9]+/g,'-'),{scroll:true})
        assert.ok(await until(`(() => {const d=document.querySelector(${JSON.stringify(owner)});return d?.classList.contains('sheet')&&!d.classList.contains('guide-programme-preview')&&d.querySelector('.panel-head .label')?.textContent==='Selected programme'&&d.querySelector('.panel-title')?.textContent===${JSON.stringify(p.title)}})()`,10000),'Exact full programme details did not open')
        const details=await observe()
        note('dvr075 exact programme details',JSON.stringify(details))
        assert.equal(details.count,1);assert.equal(details.sheet,true);assert.equal(details.preview,false)
        assert.equal(details.title,p.title);assert.equal(details.programme,candidate.id);assert.ok(details.channel?.includes('Fixture Live DVR'))
        assert.equal(details.actions.some(b=>b.label==='More details'),false)
        await capture('dvr075-'+p.title.replace(/[^A-Za-z0-9]+/g,'-')+'-details.png')
      }catch(error){try{note('dvr075 programme transition failure',JSON.stringify(await observe()));await capture('dvr075-programme-transition-failure.png')}catch{};throw error}
      return candidate.id
    }
    const clickPanel=async label=>{
      assert.ok(await js(`const a=[...document.querySelectorAll('.panel-inner button')].filter(b=>b.textContent.trim()===arguments[0]&&!b.disabled);if(a.length!==1)return false;a[0].click();return true`,label), 'Exact programme control unavailable: '+label)
    }
    const rowMatches=(row,p,pid)=>row.title===p.title&&row.programmeId===pid&&row.channelName==='Fixture Live DVR'&&row.startTime===p.start&&row.endTime===p.end&&row.paddingStartMins===1&&row.paddingEndMins===1&&row.scheduledCapture===true&&typeof row.channelId==='string'&&row.channelId.length>0
    const waitNativeRow=async(p,pid,status)=>{
      const end=Date.now()+15000
      while(Date.now()<end){const rows=await nativeRead('dvr_get_recordings'), matches=rows.filter(r=>rowMatches(r,p,pid)&&r.status===status);if(matches.length===1&&diskRows().some(r=>r.id===matches[0].id&&rowMatches(r,p,pid)&&r.status===status))return matches[0];await wait(250)}
      throw new Error('Exact native and durable recording state absent: '+p.title+'/'+status)
    }
    const waitCard=async(row,status)=>{
      const sel=`[data-testid="recording-card-${row.id}"]`
      const shown=await until(`(() => {const r=document.querySelector(${JSON.stringify(sel)});return !!r&&r.querySelector('.recording-title')?.textContent===${JSON.stringify(row.title)}&&r.querySelector('.recording-channel')?.textContent===${JSON.stringify(row.channelName)}&&!!r.querySelector('.status-${status}')&&r.querySelector('[data-testid="recording-planned-start"]')?.dateTime===${JSON.stringify(new Date(row.startTime*1000).toISOString())}&&r.querySelector('[data-testid="recording-planned-end"]')?.dateTime===${JSON.stringify(new Date(row.endTime*1000).toISOString())}})()`,15000)
      assert.ok(shown, 'Exact rendered recording timing/status absent: '+row.title+'/'+status)
      return sel
    }
    const rowAction=async(sel,label)=>assert.ok(await js(`const r=document.querySelector(arguments[0]);const a=[...r?.querySelectorAll('button')??[]].filter(b=>b.textContent.trim()===arguments[1]&&!b.disabled);if(a.length!==1)return false;a[0].click();return true`,sel,label), 'Exact recording row action missing: '+label)
    const openCancelledDelete=async(sel,title,label)=>{
      const before=diskRaw(), target=`${sel} button[aria-label=${JSON.stringify('Delete '+title)}]`
      assert.ok(await until(`(()=>{const b=[...document.querySelectorAll(${JSON.stringify(target)})];return b.length===1&&!b[0].disabled&&b[0].textContent.trim()==='Delete'})()`,10000),'Exact cancelled recording Delete action not enabled: '+title)
      await clickStableNative(target,label,{scroll:true})
      assert.ok(await until(`(()=>{const d=document.querySelector('[aria-label="Confirm Delete Recording"]');return !!d&&d.textContent.includes(${JSON.stringify(title)})})()`,10000),'Exact cancelled recording delete dialog missing: '+title)
      assert.equal(diskRaw(),before)
    }
    note('dvr075 authored fixture',JSON.stringify({xmlSha,programmes,quota:config.maxStorageBytes}))
    assert.deepEqual(await nativeRead('dvr_get_config'),config)
    const info=await nativeRead('dvr_get_storage_info')
    assert.equal(info.storagePath,storage)
    assert.equal(info.usedByRecordingsBytes,0);assert.equal(info.recordingCount,0)
    assert.ok(info.totalDiskBytes>0&&info.availableDiskBytes>0&&info.availableDiskBytes<=info.totalDiskBytes)
    await go('/recordings')
    assert.ok(await until(`(() => {const e=document.querySelector('[data-testid="dvr-storage-banner"]');return e?.textContent.includes('0 B used of 64.0 MB')&&e.textContent.includes('free on disk')})()`,15000))
    ok('dvr075 exact configured quota and actual native disk capacity distinguished',true)
    assert.match(await addUrl(`${S1}/dvr.m3u`,'Authored DVR Source')??'',/Playlist read: 1 channels?/)
    assert.ok(await until(`location.pathname==='/sources'`,15000))
    assert.match(await addUrl(`${S1}/dvr-075.xml`,'Authored DVR Guide',{guide:true})??'',/Guide read: 1 channels?, 4 programmes/)
    assert.ok(await until(`location.pathname==='/sources'`,15000))
    await selectProgramme(past)
    try {
      assert.ok(await until(`document.querySelector('dialog[open][data-input-scope="live-guide-programme"].sheet .panel-inner')?.textContent.includes('Catch-up unavailable for this broadcast')`,10000))
      assert.equal(await js(`return [...document.querySelectorAll('dialog[open][data-input-scope="live-guide-programme"].sheet .panel-inner a,dialog[open][data-input-scope="live-guide-programme"].sheet .panel-inner button')].some(b=>/Watch on Catch-up|Try Catch-up|Record Now|Schedule Recording/.test(b.textContent))`),false)
      await capture('dvr075-past-unavailable.png')
    }catch(error){try{note('dvr075 actual past eligibility failure',JSON.stringify(await js(`const d=document.querySelector('dialog[open][data-input-scope="live-guide-programme"]');return {class:d?.className,text:d?.innerText,programme:new URLSearchParams(location.search).get('programme')}`)));await capture('dvr075-past-unavailable-failure.png')}catch{};throw error}
    ok('dvr075 past schedule does not imply catch-up or recording eligibility',true)
    const firstId=await selectProgramme(first)
    const initial=diskRaw()
    fs.mkdirSync(barrier,{mode:0o700})
    try {
      await clickPanel('Schedule Recording')
      assert.ok(await until(`!!document.querySelector('.panel-inner [role="alert"]')&&!([...document.querySelectorAll('.panel-inner button')].some(b=>b.textContent.trim()==='Schedule Recording'&&b.disabled))`,15000))
      assert.deepEqual(await nativeRead('dvr_get_recordings'),[])
      assert.equal(diskRaw(),initial)
      assert.deepEqual(fs.readdirSync(storage),[])
      assert.equal(await js(`return document.body.innerText.includes('Scheduled recording for "Authored DVR First"')`),false)
      ok('dvr075 real atomic-write obstruction refuses schedule without ghost row or files',true)
      await capture('dvr075-schedule-refused.png')
    }finally{fs.rmdirSync(barrier)}
    await clickPanel('Schedule Recording')
    const one=await waitNativeRow(first,firstId,'scheduled')
    const firstRaw=diskRaw()
    const secondId=await selectProgramme(second)
    await clickPanel('Schedule Recording')
    assert.ok(await until(`document.querySelector('.guide-overlap-review')?.textContent.includes('Authored DVR First')&&document.querySelector('.guide-overlap-review')?.textContent.includes('limit is unknown')`,10000))
    assert.equal(diskRaw(),firstRaw)
    await capture('dvr075-padding-review.png')
    await clickPanel('Back without scheduling')
    assert.ok(await until(`!document.querySelector('.guide-overlap-review')`,10000))
    assert.equal(diskRaw(),firstRaw)
    assert.equal((await nativeRead('dvr_get_recordings')).length,1)
    await clickPanel('Schedule Recording')
    assert.ok(await until(`!!document.querySelector('.guide-overlap-review')`,10000))
    await clickPanel('Schedule Anyway')
    const two=await waitNativeRow(second,secondId,'scheduled')
    const twoDiskMatches=diskRows().filter(r=>r.id===two.id)
    assert.equal(twoDiskMatches.length,1)
    const twoDisk=twoDiskMatches[0]
    const assertSecondUnchanged=async()=>{
      const nativeMatches=(await nativeRead('dvr_get_recordings')).filter(r=>r.id===two.id)
      const persistedMatches=diskRows().filter(r=>r.id===two.id)
      // Compare the entire original admitted native projection and entire
      // original durable object independently. A same ID, title or status
      // alone is insufficient to certify that another row was preserved.
      assert.deepEqual(nativeMatches,[two])
      assert.deepEqual(persistedMatches,[twoDisk])
    }
    await assertSecondUnchanged()
    assert.notEqual(one.id,two.id);assert.equal(one.channelId,two.channelId)
    assert.deepEqual(diskRows().find(r=>r.id===one.id),JSON.parse(firstRaw).find(r=>r.id===one.id))
    ok('dvr075 exact padding-only overlap requires explicit consent and preserves first owner',true)
    await go('/recordings');await waitCard(one,'scheduled');await waitCard(two,'scheduled')
    await capture('dvr075-scheduled.png')
    const beforeReload=diskRaw()
    const coldDocument=async()=>{
      cspBeforeReload.push(...await js('return window.__csp || []'))
      await js('window.__dvr075PreviousDocument=true; location.reload()')
      assert.ok(await until(`location.pathname==='/recordings' && window.__dvr075PreviousDocument!==true && !!document.querySelector('[data-testid="recordings-grid"]')`,20000),'New recording document never became ready')
      await js(`window.__csp=[]; document.addEventListener('securitypolicyviolation',e=>window.__csp.push(e.violatedDirective+' '+e.blockedURI))`)
    }
    await coldDocument()
    await waitCard(one,'scheduled');await waitCard(two,'scheduled')
    assert.equal(diskRaw(),beforeReload)
    ok('dvr075 exact scheduled identity, programme timestamps and padding survive document reload',true)
    let oneSel=await waitCard(one,'scheduled')
    await rowAction(oneSel,'Cancel')
    await waitNativeRow(first,firstId,'cancelled');oneSel=await waitCard(one,'cancelled')
    await assertSecondUnchanged()
    await capture('dvr075-cancelled.png')
    ok('dvr075 cancellation affects exactly selected durable scheduled owner',true)
    const cancelRaw=diskRaw()
    await rowAction(oneSel,'Delete')
    assert.ok(await until(`document.querySelector('[aria-label="Confirm Delete Recording"]')?.textContent.includes('Authored DVR First')`,10000))
    assert.equal(diskRaw(),cancelRaw)
    assert.ok(await clickText('[aria-label="Confirm Delete Recording"] button','Delete Permanently'))
    assert.ok(await until(`!document.querySelector(${JSON.stringify(oneSel)})&&!document.querySelector('[aria-label="Confirm Delete Recording"]')`,15000))
    assert.deepEqual(diskRows(),[twoDisk])
    assert.deepEqual(await nativeRead('dvr_get_recordings'),[two])
    await assertSecondUnchanged()
    await coldDocument();await waitCard(two,'scheduled')
    await assertSecondUnchanged()
    assert.deepEqual(diskRows(),[twoDisk])
    assert.deepEqual(await nativeRead('dvr_get_recordings'),[two])
    assert.equal(await js(`return !!document.querySelector(${JSON.stringify(oneSel)})`),false)
    assert.deepEqual(fs.readdirSync(storage),[])
    ok('dvr075 exact confirmed deletion survives reload and leaves other owner untouched',true)
    await capture('dvr075-deleted.png')

    // Exercise series-rule lifecycle through the real Recordings UI and native
    // store. The fixture contains authored guide rows only; it never creates a
    // recording file or changes a user's media.
    const ruleRaw=()=>fs.existsSync(rulesPath)?fs.readFileSync(rulesPath,'utf8'):null
    const diskRules=()=>JSON.parse(ruleRaw()??'[]')
    const nativeRules=()=>nativeRead('dvr_get_rules')
    const waitRule=async predicate=>{
      const end=Date.now()+15000
      while(Date.now()<end){const rows=await nativeRules(),saved=diskRules();if(rows.length===1&&saved.length===1&&predicate(rows[0])){assert.deepEqual(saved,rows);return rows[0]};await wait(250)}
      throw new Error('Exact native and durable series-rule state absent')
    }
    const ruleTitle='Authored DVR Lifecycle Rule'
    assert.deepEqual(await nativeRules(),[])
    assert.equal(ruleRaw(),null)
    await clickStableNative('.rec-header-actions button:first-child','dvr075-open-new-series-rule')
    assert.ok(await until(`document.querySelector('[role="dialog"][aria-label="New Series Recording Rule"]')?.querySelector('#rule-title-input')`,10000))
    assert.equal(await setValue('#rule-title-input',ruleTitle),true)
    assert.equal(await setValue('#rule-keep-max','3'),true)
    assert.equal(await setValue('#rule-pad-start','2'),true)
    assert.equal(await setValue('#rule-pad-end','4'),true)
    assert.equal(await setValue('#rule-retention','7'),true)
    fs.mkdirSync(rulesBarrier,{mode:0o700})
    try {
      await clickStableNative('[role="dialog"][aria-label="New Series Recording Rule"] button[type="submit"]','dvr075-rule-atomic-save-obstruction')
      assert.ok(await until(`document.querySelector('[role="dialog"][aria-label="New Series Recording Rule"] [role="alert"]')?.textContent.includes('Could not save the series rule')`,15000))
      assert.deepEqual(await nativeRules(),[])
      assert.equal(ruleRaw(),null)
      assert.equal(fs.statSync(rulesBarrier).isDirectory(),true)
      ok('dvr075 obstructed series-rule save rolls back native and durable ownership without ghost rule',true)
    } finally { fs.rmdirSync(rulesBarrier) }
    await clickStableNative('[role="dialog"][aria-label="New Series Recording Rule"] button[type="submit"]','dvr075-rule-save-retry')
    const created=await waitRule(rule=>rule.title===ruleTitle&&rule.channelId===null&&rule.recordType==='all_episodes'&&rule.paddingStartMins===2&&rule.paddingEndMins===4&&rule.retentionDays===7&&rule.keepMaxEpisodes===3&&rule.isActive===true&&Number.isInteger(rule.createdAt))
    assert.equal(await js(`const card=document.querySelector(arguments[0]);return !!card&&card.innerText.includes('Age retention: 7 days')&&card.innerText.includes('Episode limit: Latest 3 unprotected completed episodes')`,'[data-testid="series-rule-card-'+created.id+'"]'),true)
    ok('dvr075 authored rule persists exact retention, episode limit and padding through native handler',true)
    await capture('dvr075-rule-created.png')
    await coldDocument()
    assert.ok(await until(`!!document.querySelector('.recordings-tabs')`,10000))
    await clickStableNative('.recordings-tabs button:nth-of-type(6)','dvr075-open-series-rules')
    assert.ok(await until(`!!document.querySelector('[data-testid="series-rule-card-${created.id}"]')`,10000))
    assert.deepEqual(await nativeRules(),[created])
    assert.deepEqual(diskRules(),[created])
    ok('dvr075 series-rule owner and retention policy survive a cold document reload',true)
    const ruleCard=`[data-testid="series-rule-card-${created.id}"]`
    await clickStableNative(ruleCard+' .recording-actions button:nth-of-type(2)','dvr075-pause-series-rule')
    let paused=await waitRule(rule=>rule.id===created.id&&rule.isActive===false&&rule.retentionDays===7&&rule.keepMaxEpisodes===3)
    assert.ok(await until(`document.querySelector(${JSON.stringify(ruleCard)})?.querySelector('.status-cancelled')?.textContent==='Paused'`))
    await clickStableNative(ruleCard+' .recording-actions button:nth-of-type(2)','dvr075-resume-series-rule')
    const resumed=await waitRule(rule=>rule.id===created.id&&rule.isActive===true&&rule.createdAt===created.createdAt&&rule.retentionDays===7&&rule.keepMaxEpisodes===3)
    assert.deepEqual(paused,{...created,isActive:false})
    assert.deepEqual(resumed,created)
    ok('dvr075 pause and resume preserve exact durable series-rule identity and policy',true)
    await clickStableNative(ruleCard+' .recording-actions button:nth-of-type(1)','dvr075-edit-series-rule')
    assert.ok(await until(`document.querySelector('[role="dialog"][aria-label="Edit Series Recording Rule"] #rule-retention')`))
    assert.equal(await setValue('#rule-retention','14'),true)
    assert.equal(await setValue('#rule-keep-max','2'),true)
    await clickStableNative('[role="dialog"][aria-label="Edit Series Recording Rule"] button[type="submit"]','dvr075-save-series-rule-edit')
    const edited=await waitRule(rule=>rule.id===created.id&&rule.title===ruleTitle&&rule.isActive===true&&rule.createdAt===created.createdAt&&rule.retentionDays===14&&rule.keepMaxEpisodes===2&&rule.paddingStartMins===2&&rule.paddingEndMins===4)
    assert.equal(await js(`const card=document.querySelector(arguments[0]);return !!card&&card.innerText.includes('Age retention: 14 days')&&card.innerText.includes('Episode limit: Latest 2 unprotected completed episodes')`,ruleCard),true)
    ok('dvr075 edit updates retained-age and episode caps for the same durable rule owner',true)
    await clickStableNative(ruleCard+' .recording-actions button:nth-of-type(3)','dvr075-delete-series-rule')
    assert.ok(await until(`!document.querySelector(${JSON.stringify(ruleCard)})&&document.querySelector('.recordings-grid[data-testid="recordings-grid"]')===null`,10000))
    assert.deepEqual(await nativeRules(),[])
    assert.deepEqual(diskRules(),[])
    assert.deepEqual(await nativeRead('dvr_get_recordings'),[two])
    assert.deepEqual(diskRows(),[twoDisk])
    assert.deepEqual(fs.readdirSync(storage),[])
    ok('dvr075 deleting series rule removes only its owner and preserves unrelated scheduled recording',true)
    await capture('dvr075-rule-deleted.png')

    // Automatically match one authored future EPG row after clearing the
    // explicit schedule above. This exercises the normal store evaluator and
    // native schedule handler without producing or fabricating media bytes.
    await clickStableNative('.recordings-tabs button:nth-of-type(3)','dvr075-open-scheduled-recordings')
    let secondSel=await waitCard(two,'scheduled')
    await rowAction(secondSel,'Cancel')
    await waitNativeRow(second,secondId,'cancelled')
    await clickStableNative('.recordings-tabs button:nth-of-type(5)','dvr075-show-cancelled-explicit-schedule')
    secondSel=await waitCard(two,'cancelled')
    await openCancelledDelete(secondSel,two.title,'dvr075-delete-cancelled-explicit')
    assert.ok(await clickText('[aria-label="Confirm Delete Recording"] button','Delete Permanently'))
    assert.ok(await until(`!document.querySelector(${JSON.stringify(secondSel)})&&!document.querySelector('[aria-label="Confirm Delete Recording"]')`,15000))
    assert.deepEqual(await nativeRead('dvr_get_recordings'),[])
    assert.deepEqual(diskRows(),[])
    assert.deepEqual(fs.readdirSync(storage),[])

    await go('/live')
    assert.ok(await until(`(() => {const e=document.querySelector(${JSON.stringify(`button.prog[data-pid="${secondId}"]`)});return !!e&&!e.classList.contains('is-past')&&e.textContent.includes('Authored DVR Second')})()`,20000),'Exact future authored EPG programme was not ready for automatic rule matching')
    await go('/recordings')
    await clickStableNative('.rec-header-actions button:first-child','dvr075-open-auto-match-rule')
    assert.ok(await until(`!!document.querySelector('[role="dialog"][aria-label="New Series Recording Rule"] #rule-title-input')`))
    assert.equal(await setValue('#rule-title-input','Authored DVR Second'),true)
    await clickStableNative('[role="dialog"][aria-label="New Series Recording Rule"] button[type="submit"]','dvr075-save-auto-match-rule')
    const matchingRule=await waitRule(rule=>rule.title==='Authored DVR Second'&&rule.isActive===true&&Number.isInteger(rule.createdAt))
    const waitAutoMatch=async()=>{
      const end=Date.now()+20000
      while(Date.now()<end){
        const rows=await nativeRead('dvr_get_recordings'),saved=diskRows()
        const matched=rows.filter(row=>row.programmeId===secondId&&row.seriesRuleId===matchingRule.id&&rowMatches(row,second,secondId)&&row.status==='scheduled')
        const durable=saved.filter(row=>row.programmeId===secondId&&row.seriesRuleId===matchingRule.id&&rowMatches(row,second,secondId)&&row.status==='scheduled')
        if(matched.length===1&&durable.length===1){assert.deepEqual(durable,matched);return matched[0]}
        await wait(250)
      }
      throw new Error('Authored guide programme was not scheduled by its matching native series rule')
    }
    const automatic=await waitAutoMatch()
    assert.equal((await nativeRules()).find(rule=>rule.id===matchingRule.id)?.title,'Authored DVR Second')
    ok('dvr075 automatic series match creates exact native and durable scheduled EPG owner',true)
    await clickStableNative('.recordings-tabs button:nth-of-type(3)','dvr075-show-auto-matched-recording')
    const autoSel=await waitCard(automatic,'scheduled')
    await rowAction(autoSel,'Cancel')
    await waitNativeRow(second,secondId,'cancelled')
    await clickStableNative('.recordings-tabs button:nth-of-type(5)','dvr075-show-cancelled-auto-match')
    const cancelledAuto=await waitCard(automatic,'cancelled')
    await openCancelledDelete(cancelledAuto,automatic.title,'dvr075-delete-cancelled-auto')
    assert.ok(await clickText('[aria-label="Confirm Delete Recording"] button','Delete Permanently'))
    assert.ok(await until(`!document.querySelector(${JSON.stringify(cancelledAuto)})&&!document.querySelector('[aria-label="Confirm Delete Recording"]')`,15000))
    assert.deepEqual(await nativeRead('dvr_get_recordings'),[])
    assert.deepEqual(diskRows(),[])
    assert.deepEqual(fs.readdirSync(storage),[])
    await clickStableNative('.recordings-tabs button:nth-of-type(6)','dvr075-clean-auto-match-rule')
    const matchRuleCard=`[data-testid="series-rule-card-${matchingRule.id}"]`
    assert.ok(await until(`!!document.querySelector(${JSON.stringify(matchRuleCard)})`))
    await clickStableNative(matchRuleCard+' .recording-actions button:nth-of-type(3)','dvr075-delete-auto-match-rule')
    assert.ok(await until(`!document.querySelector(${JSON.stringify(matchRuleCard)})`))
    assert.deepEqual(await nativeRules(),[])
    assert.deepEqual(diskRules(),[])

    // Exercise retention protection and quota cleanup with two genuinely
    // captured loopback HLS recordings. Start and stop through the live player;
    // accept media only after the native worker has written nonempty segments.
    const invokeDvr=async(command,args={})=>{
      const receipt=await jsAsync(`const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke(arguments[0],arguments[1]).then(value=>done({value})).catch(error=>done({error:String(error?.message||error)}))`,command,args)
      assert.ok(Object.hasOwn(receipt,'value'),'Native DVR operation failed: '+command+' '+receipt.error)
      return receipt.value
    }
    const captureLive=async(label)=>{
      const channelId=await watch('Fixture Live DVR')
      assert.ok(channelId,'Authored fixture DVR channel was not mounted in the live player')
      const button='button[data-testid="player-record-btn"]'
      assert.ok(await until(`(()=>{const b=document.querySelector(${JSON.stringify(button)});return b&&!b.disabled&&b.getAttribute('aria-label')==='Record live TV'})()`,15000),'Real player Record Live TV control was not available')
      const logPath=path.join(process.env.KINORA_SMOKE_DIR??'/tmp/kinora-smoke','fixture.log')
      const before=fs.existsSync(logPath)?fs.statSync(logPath).size:0
      await clickStableNative(button,'dvr075-'+label+'-start',{route:`/watch/${encodeURIComponent('channel:'+channelId)}`})
      const active=await until(`(()=>{const rows=window.__kinora_store?.recordings??[];const found=rows.filter(r=>r.channelId===${JSON.stringify(channelId)}&&r.status==='recording'&&r.scheduledCapture===false);return found.length===1?found[0]:null})()`,15000)
      assert.ok(active?.id,'Real player action did not create one exact live capture owner')
      const deadline=Date.now()+20000
      let manifest='',segments=[]
      while(Date.now()<deadline){
        const rows=await nativeRead('dvr_get_recordings'),matches=rows.filter(r=>r.id===active.id&&r.status==='recording'&&r.channelId===channelId)
        assert.equal(matches.length,1,'Live capture owner changed before media arrived')
        assert.ok(active.filePath&&fs.existsSync(active.filePath),'Native recorder did not create its owned playlist')
        manifest=fs.readFileSync(active.filePath,'utf8')
        segments=manifest.split(/\r?\n/).filter(line=>line&&!line.startsWith('#')).map(line=>path.resolve(path.dirname(active.filePath),line))
        if(segments.length&&segments.every(file=>fs.statSync(file,{throwIfNoEntry:false})?.size>188))break
        await wait(250)
      }
      assert.ok(segments.length&&segments.every(file=>fs.statSync(file,{throwIfNoEntry:false})?.size>188),'No nonempty HLS media segment was captured from the authored loopback stream')
      const trace=fs.existsSync(logPath)?fs.readFileSync(logPath).subarray(before).toString('utf8'):''
      assert.match(trace,/ GET \/live-dvr\/index\.m3u8(?:[? ]|$)/,'Native capture never requested the authored live playlist')
      assert.match(trace,/ GET \/long\/seg\d+\.ts(?:[? ]|$)/,'Native capture never fetched an authored media segment')
      await clickStableNative(button,'dvr075-'+label+'-stop',{route:`/watch/${encodeURIComponent('channel:'+channelId)}`})
      const done=await until(`(()=>{const rows=window.__kinora_store?.recordings??[];const found=rows.filter(r=>r.id===${JSON.stringify(active.id)}&&r.channelId===${JSON.stringify(channelId)}&&r.status==='completed');return found.length===1?found[0]:null})()`,15000)
      assert.ok(done?.filePath&&done.durationSecs>0&&done.fileSizeBytes>0,'Real stop did not finalize a completed recording with media')
      const saved=fs.readFileSync(done.filePath,'utf8')
      assert.match(saved,/#EXT-X-ENDLIST/,'Completed recording playlist was not finalized')
      assert.ok(segments.every(file=>fs.statSync(file,{throwIfNoEntry:false})?.size>188),'Completed recording lost a captured media segment')
      return done
    }
    const protectedCapture=await captureLive('protected')
    const protectedRow=await invokeDvr('dvr_protect_recording',{recordingId:protectedCapture.id,isProtected:true})
    assert.equal(protectedRow.isProtected,true)
    assert.ok(fs.existsSync(protectedCapture.filePath))
    const unprotectedCapture=await captureLive('quota')
    assert.notEqual(protectedCapture.id,unprotectedCapture.id)
    assert.ok(unprotectedCapture.fileSizeBytes>1)
    const beforeQuotaIds=[protectedCapture.id,unprotectedCapture.id]
    const beforeQuotaNative=(await nativeRead('dvr_get_recordings')).filter(r=>beforeQuotaIds.includes(r.id))
    const beforeQuotaDisk=diskRows().filter(r=>beforeQuotaIds.includes(r.id))
    for(const capture of [protectedCapture,unprotectedCapture]){
      assert.equal(beforeQuotaNative.filter(r=>r.id===capture.id).length,1,'Exact completed native owner missing before quota cleanup')
      assert.equal(beforeQuotaDisk.filter(r=>r.id===capture.id).length,1,'Exact completed durable owner missing before quota cleanup')
      assert.equal(beforeQuotaNative.find(r=>r.id===capture.id)?.status,'completed')
      assert.equal(beforeQuotaDisk.find(r=>r.id===capture.id)?.status,'completed')
      assert.equal(beforeQuotaNative.find(r=>r.id===capture.id)?.filePath,capture.filePath)
      assert.equal(beforeQuotaDisk.find(r=>r.id===capture.id)?.filePath,capture.filePath)
    }
    const pressure={...await nativeRead('dvr_get_config'),maxStorageBytes:1,minFreeDiskSpaceBytes:0,autoDeleteUnprotected:true,retentionDays:30}
    assert.deepEqual(await invokeDvr('dvr_save_config',{config:pressure}),pressure)
    const cleanupDeadline=Date.now()+65000
    let surviving=[]
    while(Date.now()<cleanupDeadline){
      surviving=(await nativeRead('dvr_get_recordings')).filter(r=>[protectedCapture.id,unprotectedCapture.id].includes(r.id))
      const persisted=diskRows().filter(r=>[protectedCapture.id,unprotectedCapture.id].includes(r.id))
      if(surviving.length===1&&surviving[0].id===protectedCapture.id&&persisted.length===1&&persisted[0].id===protectedCapture.id&&!fs.existsSync(unprotectedCapture.filePath))break
      await wait(500)
    }
    assert.equal(surviving.length,1,'Quota cleanup did not remove the exact unprotected completed recording')
    assert.equal(surviving[0].id,protectedCapture.id,'Quota cleanup removed or replaced the protected recording owner')
    assert.equal(surviving[0].isProtected,true)
    assert.deepEqual(diskRows().filter(r=>[protectedCapture.id,unprotectedCapture.id].includes(r.id)).map(r=>r.id),[protectedCapture.id])
    assert.ok(fs.existsSync(protectedCapture.filePath),'Protected recording media was removed under quota pressure')
    assert.equal(fs.existsSync(unprotectedCapture.filePath),false,'Unprotected completed recording media survived quota cleanup')
    ok('dvr075 production HLS completion and background quota cleanup preserve protected owner',true)
    note('dvr075 actual capture receipt',JSON.stringify({protectedId:protectedCapture.id,protectedBytes:protectedCapture.fileSizeBytes,protectedDuration:protectedCapture.durationSecs,quotaId:unprotectedCapture.id,quotaBytes:unprotectedCapture.fileSizeBytes,quotaDuration:unprotectedCapture.durationSecs,configuredQuota:pressure.maxStorageBytes,cleanup:'background native DVR tick'}))
  }

  if (phase === 'dvr') {
    // 1. Add a 72-second sliding live DVR playlist as an address source, plus a guide, then
    // schedule, persist and cancel DVR recordings. An address source is required: a file-origin
    // playlist's channels cannot play until the file is chosen again, so it cannot prove timeshift.
    const dvrImport = await addUrl(`${S1}/dvr.m3u?token=PLAYLISTTOKEN`, 'Live DVR', { wait: 30000 })
    ok('dvr: sliding-window live playlist read', /Playlist read: 1 channels?/.test(dvrImport ?? ''), dvrImport)
    ok('dvr: fixture guide is read', /Guide read: 2 channels/.test(await addUrl(`${S1}/guide.xml.gz?token=GUIDETOKEN`, 'Fixture guide', { guide: true }) ?? ''))

    // DVR recordings need a recording folder. This disposable profile has none, so report those
    // checks as NOT RUN with the reason instead of failing or passing without their condition.
    const dvrReady = await js(`return window.__kinora_store?.dvrAvailability === 'available' && !!window.__kinora_store?.dvrConfig`)
    if (!dvrReady) note('dvr: recording schedule, persistence and cancel NOT RUN (no DVR folder configured in the disposable profile)')
    else {
    // Schedule an upcoming programme from Live TV guide sheet and verify persistence across reload
    await go('/live')
    await until(`[...document.querySelectorAll('.guide-row')].some(r => r.textContent.includes('Fixture Live DVR') && r.querySelectorAll('.prog').length >= 2)`, 20000)
    const openedProg = await js(`
      const row = [...document.querySelectorAll('.guide-row')].find(r => r.textContent.includes('Fixture Live DVR'));
      const progs = row ? [...row.querySelectorAll('.prog:not(.prog-gap)')] : [];
      const target = progs.find(c => !c.classList.contains('is-now') && !c.classList.contains('is-past')) ?? progs[1] ?? progs[0];
      if (!target) return false;
      target.click();
      return true;
    `)
    ok('dvr: guide programme sheet opens', openedProg)
    const schedBtn = await until(`(() => [...document.querySelectorAll('button')].some(b => /Schedule Recording/.test(b.textContent ?? '')))()`, 10000)
    ok('dvr: a future programme offers Schedule Recording', !!schedBtn)
    if (schedBtn) {
      await js(`[...document.querySelectorAll('button')].find(b => /Schedule Recording/.test(b.textContent ?? '')).click()`)
      await wait(600)
    }
    await go('/recordings')
    const hasScheduled = await until(`document.querySelectorAll('[data-testid^="recording-card-"]').length >= 1`, 15000)
    ok('dvr: scheduled recording appears on /recordings', !!hasScheduled)
    await js('location.reload()')
    await until(`location.pathname === '/recordings' && document.querySelectorAll('[data-testid^="recording-card-"]').length >= 1`, 20000)
    ok('dvr: scheduled recording persists across full WebKit reload', true)

    // Cancel scheduled recording and verify delete persistence across reload
    const cancelClicked = await js(`
      const btn = [...document.querySelectorAll('[data-testid^="recording-card-"] button')].find(b => /Cancel/.test(b.textContent ?? ''));
      if (!btn) return false;
      btn.click();
      return true;
    `)
    ok('dvr: scheduled recording can be cancelled from /recordings', cancelClicked)
    await wait(600)
    const deleteClicked = await js(`
      const btn = [...document.querySelectorAll('[data-testid^="recording-card-"] button')].find(b => /Delete/.test(b.textContent ?? ''));
      if (!btn) return false;
      btn.click();
      return true;
    `)
    if (deleteClicked) {
      await wait(300)
      await js(`[...document.querySelectorAll('dialog button, [role="dialog"] button')].find(b => /Delete/.test(b.textContent ?? ''))?.click()`)
      await wait(600)
    }
    await js('location.reload()')
    await wait(1200)
    const leftCount = await js(`return document.querySelectorAll('[data-testid^="recording-card-"]').length`)
    ok('dvr: cancelled and deleted recording stays removed across reload', leftCount === 0, `remaining cards: ${leftCount}`)
    }

    // 2. Genuine >30s live sliding-window timeshift rewind + Jump to Live on real WebKitGTK MSE playback
    await watch('Fixture Live DVR')
    ok('dvr: 72s sliding live DVR stream starts playing', !!(await playing(30000, 1)), await status())
    await wait(4000)
    const hasRewind = await until(`!!document.querySelector('[data-testid="timeshift-rewind-btn"]')`, 15000)
    ok('dvr: live stream exposes genuine seekable range for timeshift controls', !!hasRewind)
    const beforeSeek = await js(`const v = document.querySelector('video.player-video'); return v && v.seekable.length ? { t: v.currentTime, start: v.seekable.start(0), end: v.seekable.end(v.seekable.length - 1), ranges: v.seekable.length } : null`)
    note('dvr: seekable window before rewind', JSON.stringify(beforeSeek))
    for (let i = 0; i < 3; i++) {
      await js(`document.querySelector('[data-testid="timeshift-rewind-btn"]')?.click()`)
      await wait(400)
    }
    await wait(1000)
    const afterSeek = await js(`const v = document.querySelector('video.player-video'); return v && v.seekable.length ? { t: v.currentTime, end: v.seekable.end(v.seekable.length - 1), badge: document.querySelector('[data-testid="timeshift-delay-badge"]')?.textContent ?? null } : null`)
    const delaySecs = afterSeek ? (afterSeek.end - afterSeek.t) : 0
    note('dvr: seekable window after three 15s rewinds', JSON.stringify(afterSeek))
    ok('dvr: >30s rewind succeeds on real sliding live window and updates delay indicator', !!afterSeek && delaySecs >= 30 && !!afterSeek.badge, JSON.stringify({ beforeSeek, afterSeek, delaySecs }))
    await js(`document.querySelector('[data-testid="jump-to-live-btn"]')?.click()`)
    await wait(1200)
    const jumped = await js(`const v = document.querySelector('video.player-video'); return v && v.seekable.length ? { t: v.currentTime, end: v.seekable.end(v.seekable.length - 1), badge: document.querySelector('[data-testid="timeshift-delay-badge"]')?.textContent ?? null } : null`)
    ok('dvr: Jump to Live returns within 8s of live edge and clears delay indicator', !!jumped && (jumped.end - jumped.t) < 8 && jumped.badge === null, JSON.stringify(jumped))
  }

  const csp = [...cspBeforeReload, ...await js('return window.__csp || []')]; ok('no CSP violations', csp.length === 0, csp.join(','))
} catch (e) {
  ok('script completed', false, String(e))
} finally {
  if (phase === 'formats') await js('window.__hevcFrameProbe?.cancel?.(); delete window.__hevcFrameProbe; return true').catch(() => {})
  if (isProfiling && process.env.KINORA_PERFORMANCE_BUDGET_FILE) {
    try {
      const { memory } = readPerformanceBudget(fs.readFileSync(process.env.KINORA_PERFORMANCE_BUDGET_FILE, 'utf8'))
      if (memory) {
        const failures = [...evaluateGuideMemory(profileSamples, memory), ...processOwnershipFailures(profileSamples)]
        ok('memory performance budget', failures.length === 0, failures.length ? 'See measured failures below' : 'Full recorded route within limits')
        for (const failure of failures) note('memory budget failure', failure)
      }
    } catch (error) {
      ok('memory performance budget', false, String(error))
    }
  }
  if (isProfiling) {
    const ownershipFailures = processOwnershipFailures(profileSamples)
    ok('profile samples remain tied to the launched process tree', ownershipFailures.length === 0, ownershipFailures.join('; ') || 'all samples owned')
  }
  if(driverTransport.isPoisoned())ok('WebDriver transport remained bounded and healthy',false,'session transport failed; no uncertain command replay')
  try { await wd('DELETE', S) }
  catch(error) { ok('WebDriver owned session teardown',false,String(error?.name??'Error')) }
}
console.log(`${results.filter(Boolean).length}/${results.length} checks passed`)
if (results.some((passed) => !passed)) process.exitCode = 1
else if (historyWitness === 'legacy-probe') {
  console.log('DIAGNOSTIC ONLY: real owned navigation intentionally not run; this is not fresh smoke acceptance.')
  process.exitCode = 2
}
if (isProfiling && profileSamples.length) note('native process and resource trace', profileTrace)
