const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { createHash } = require('node:crypto')
const test = require('node:test')

const root = path.resolve(__dirname, '../..')
const plan = JSON.parse(fs.readFileSync(path.join(__dirname, 'p01-production-route-mount.plan.json'), 'utf8'))
const inventoryOperator = import('../p01-production-inventory.mjs')
const verifier = import('./verify-p01-production-route-mount.mjs')
const browserOperatorSource = fs.readFileSync(path.join(__dirname, 'p01-production-route-mount.browser.mjs'), 'utf8')
const specialistOperatorSource = fs.readFileSync(path.join(__dirname, 'specialist-education-language.browser.mjs'), 'utf8')
const profileBinding = import('./education-language-profile-binding.mjs')

function captureFile(root, filename, content, receipt = {}) {
  fs.mkdirSync(root, { recursive: true })
  const bytes = Buffer.from(content)
  fs.writeFileSync(path.join(root, filename), bytes)
  return { filename, sha256: createHash('sha256').update(bytes).digest('hex'), ...receipt }
}

function reportFor(inventory, report226 = null, captureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kinora-p01-route-test-'))) {
  const specialistRoutes = report226 ? ['/education', '/language'] : []
  const routeRecords = inventory.routes.filter((route) => route.kind !== 'development' && !specialistRoutes.includes(route.path))
  return {
    schema: plan.schema,
    commit: inventory.snapshot.commit,
    staticRouteEntryCount: inventory.routeCounts.declarations,
    devOnlyRoutesSkipped: inventory.routeCounts.development,
    excludedRoutePatterns: specialistRoutes,
    excludedRouteCount: specialistRoutes.length,
    runtimeRouteCount: routeRecords.length,
    settingsStateCount: plan.settings_state_cases.length,
    settingsSectionResults: plan.settings_state_cases.map((state) => ({
      path: state.path,
      label: state.label,
      moduleSources: state.module_sources,
      mounted: true,
      mountChecks: state.mount_checks.map((check) => ({ ...check, count: 1, mounted: true })),
    })),
    results: routeRecords.map((route, index) => {
      const routePlan = plan.route_records.find((item) => item.route_pattern === route.path)
      const filename = `route-${index + 1}.png`
      const screenshot = captureFile(captureRoot, filename, `synthetic screenshot for ${route.path}`)
      return {
        routePattern: route.path,
        component: routePlan.component,
        source: routePlan.source,
        finalPath: routePlan.expected_final_path,
        observed: {
          mainVisible: true,
          mainChildCount: 1,
          routeSkeletonCount: 0,
          sidebarVisible: !['/setup', '/watch/:ref'].includes(route.path),
        },
        screenshot,
      }
    }),
    pageErrors: [],
    actions: {
      moviesSort: { before: 'title', selected: 'newest', after: 'newest', urlAfter: 'newest', selector: 'select[aria-label="Sort"]' },
      homeHub: { closed: true },
      commandPalette: { close: 'Escape' },
      shortcuts: { close: 'Escape' },
      noItemPlayback: { status: 'Nothing to play here' },
    },
    native: 'not exercised by browser witness',
    physicalDevices: 'not exercised by browser witness',
  }
}

test('route plan exactly follows the source census and excludes only the DEV route', async () => {
  const { buildProductionInventory } = await inventoryOperator
  const inventory = buildProductionInventory()
  assert.equal(plan.route_count, inventory.routeCounts.declarations)
  const specialistOperator = inventory.runtimeOperators.educationLanguage
  assert.equal(specialistOperator.operatorAvailableInSnapshot, true)
  assert.equal(specialistOperator.reportAvailableInWorkspace, false)
  assert.equal(plan.runtime_route_count_excluding_dev_only, 44)
  assert.deepEqual(plan.route_records.map((route) => route.route_pattern), inventory.routes.map((route) => route.path))
  assert.deepEqual(plan.route_records.map((item) => ({ path: item.route_pattern, component: item.component, source: item.source, kind: item.disposition })), inventory.routes.map((item) => ({ path: item.path, component: item.component, source: item.source ?? item.declarationSource, kind: item.kind === 'development' ? 'exclude_production_dev_only' : item.kind === 'redirect' ? 'redirect' : 'route_mount' })))
  assert.equal(plan.route_records.filter((route) => route.disposition === 'exclude_production_dev_only').length, 1)
  assert.equal(plan.settings_state_cases.length, 7)
  const themeMode = plan.settings_state_cases.find((state) => state.label === 'Appearance').mount_checks.find((check) => check.name === 'Theme mode')
  assert.deepEqual(themeMode.scope, { role: 'region', name: 'Theme' }, 'Theme mode is mounted in its Theme region, a sibling of the broader Appearance region')
  for (const state of plan.settings_state_cases) {
    for (const source of state.module_sources) assert.ok(inventory.screenModules.some((row) => row.source === source), `${state.label}: source module must be present in inventory`)
    for (const check of state.mount_checks) {
      assert.ok(state.module_sources.includes(check.source))
      if (check.viaSource) assert.ok(state.module_sources.includes(check.viaSource))
    }
  }
})

test('scoped Settings markers settle visibly before exact runtime uniqueness checks', () => {
  const waitAt = browserOperatorSource.indexOf("await markerScope.waitFor({state:'visible'})")
  const scopeCountAt = browserOperatorSource.indexOf('assert.equal(await markerScope.count(),1')
  assert.ok(waitAt >= 0 && scopeCountAt > waitAt, 'the scoped Theme region must settle visibly before its exact-one count')
  assert.match(browserOperatorSource, /assert\.equal\(await marker\.count\(\),1/)
})

test('Appearance Theme witness opens the source-backed native disclosure before checking its region', () => {
  const appearance = plan.settings_state_cases.find((state) => state.label === 'Appearance')
  assert.ok(appearance.module_sources.includes('src/screens/Settings.tsx'))
  assert.deepEqual(appearance.open_disclosures, [{ selector: 'details.appearance-customize', summary: 'Fine-tune colours, surfaces, type, motion and layout', source: 'src/screens/Settings.tsx' }])
  const clickAt = browserOperatorSource.indexOf('await summary.click()')
  const nativeOpenAt = browserOperatorSource.indexOf('node instanceof HTMLDetailsElement&&node.open),true')
  assert.ok(clickAt >= 0 && nativeOpenAt > clickAt, 'the actual summary click must open native details before asserting it open')
})

test('Movies Sort witness chooses a different option and waits for both DOM and URL state', () => {
  const chooseAt = browserOperatorSource.indexOf('sortOptions.find(option=>option.value!==before)')
  const selectAt = browserOperatorSource.indexOf('await sort.selectOption(nextSortOption.value)')
  const settleAt = browserOperatorSource.indexOf("const urlSort=new URL(location.href).searchParams.get('sort')??'title'")
  const verifyDomAt = browserOperatorSource.indexOf('assert.equal(after,nextSortOption.value')
  const verifyUrlAt = browserOperatorSource.indexOf('assert.equal(urlAfter,nextSortOption.value')
  assert.ok(chooseAt >= 0 && selectAt > chooseAt && settleAt > selectAt && verifyDomAt > settleAt && verifyUrlAt > verifyDomAt, 'Sort must choose a non-current value, select it, wait for matching DOM and URL state, then assert both')
})

test('#226 binds every screenshot to unchanged disposable profile state', () => {
  assert.match(specialistOperatorSource, /profileSnapshot=\(\)=>page\.evaluate/)
  assert.match(specialistOperatorSource, /defaultState:localStorage\.getItem\(stateKey\)/)
  assert.match(specialistOperatorSource, /childState:localStorage\.getItem\(stateKey\+'\.curated-child'\)/)
  assert.match(specialistOperatorSource, /defaultPreferences:localStorage\.getItem\('kinora\.prefs\.v2'\)/)
  assert.match(specialistOperatorSource, /defaultOnboarding:localStorage\.getItem\('kinora\.onboarding\.v2'\)/)
  assert.match(specialistOperatorSource, /captures\.push\(\{state,filename,sha256:hash\(bytes\),profileId:key,profileStateSha256:profileStateSha256\(await profileSnapshot\(\)\)\}\)/)
  assert.match(specialistOperatorSource, /profileBinding:\{syntheticFixture:true,activeProfileId:key,stateSha256:stateSha,unchangedDuringScene:true\}/)
  assert.match(specialistOperatorSource, /profileSnapshotUnchanged\(before,after\)/)
})

test('#226 profile binding detects a default-only or child-only mutation during a child scene', async () => {
  const { profileSnapshotUnchanged, profileStateSha256 } = await profileBinding
  const before = {
    activeProfileId: 'curated-child', profiles: '["synthetic roster"]',
    defaultState: '{"items":[]}', childState: '{"items":["child fixture"]}',
    defaultPreferences: '{"theme":"slate"}', childPreferences: '{"theme":"matte"}',
    defaultOnboarding: '{"status":"completed"}', childOnboarding: '{"status":"completed"}',
  }
  const initialDigest = profileStateSha256(before)
  for (const bucket of ['defaultState', 'childState']) {
    const after = { ...before, [bucket]: before[bucket] + ' changed' }
    assert.notEqual(profileStateSha256(after), initialDigest, `${bucket}-only change must alter the bound digest`)
    assert.equal(profileSnapshotUnchanged(before, after), false, `${bucket}-only change must fail unchanged-state assertion`)
  }
})

test('only an exact complete receipt with real route, settings, action and screenshot fields verifies', async () => {
  const [{ buildProductionInventory }, { verifyP01RouteMountReceipt }] = await Promise.all([inventoryOperator, verifier])
  const inventory = buildProductionInventory()
  // These generated receipts are verifier fixtures, independent of the checkout state.
  inventory.snapshot.commit = 'a'.repeat(40)
  const captureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kinora-p01-route-test-'))
  const report = reportFor(inventory, null, captureRoot)
  const captureDirs = { route: captureRoot }
  assert.equal(verifyP01RouteMountReceipt(inventory, report, null, captureDirs).routeCount, 44)

  const checkSort = (fields) => verifyP01RouteMountReceipt(inventory, {
    ...report, actions: { ...report.actions, moviesSort: { ...report.actions.moviesSort, ...fields } },
  }, null, captureDirs)
  assert.equal(checkSort({ before: 'newest', selected: 'title', after: 'title', urlAfter: 'title' }).routeCount, 44)
  for (const fields of [
    { before: undefined }, { after: undefined }, { selected: undefined }, { urlAfter: undefined },
    { before: '' }, { before: 'newest' }, { selected: 'oldest' }, { urlAfter: 'title' },
    { selected: true, after: true, urlAfter: true }, { before: 'invalid' },
    { selected: 'invalid', after: 'invalid', urlAfter: 'invalid' },
  ]) assert.throws(() => checkSort(fields), /Movies Sort/)

  const dirty = { ...inventory, snapshot: { commit: null } }
  assert.throws(() => verifyP01RouteMountReceipt(dirty, { ...report, commit: null }, null, captureDirs), /checked-out source SHA/)
  const stale = { ...report, commit: '0'.repeat(40) }
  assert.throws(() => verifyP01RouteMountReceipt(inventory, stale, null, captureDirs), /checked-out source SHA/)
  const duplicate = { ...report, results: [...report.results, report.results[0]], runtimeRouteCount: 45 }
  assert.throws(() => verifyP01RouteMountReceipt(inventory, duplicate, null, captureDirs), /all non-development declarations/)
  const missingScreenshotHash = { ...report, results: report.results.map((item, index) => index ? item : { ...item, screenshot: { filename: 'route-1.png' } }) }
  assert.throws(() => verifyP01RouteMountReceipt(inventory, missingScreenshotHash, null, captureDirs), /screenshot SHA-256/)
  const wrongScreenshotHash = { ...report, results: report.results.map((item, index) => index ? item : { ...item, screenshot: { ...item.screenshot, sha256: 'f'.repeat(64) } }) }
  assert.throws(() => verifyP01RouteMountReceipt(inventory, wrongScreenshotHash, null, captureDirs), /screenshot bytes must match SHA-256/)
  const missingSettings = { ...report, settingsStateCount: report.settingsStateCount - 1 }
  assert.throws(() => verifyP01RouteMountReceipt(inventory, missingSettings, null, captureDirs), /every nested Settings case/)
  const nonUniqueSettingMarker = { ...report, settingsSectionResults: report.settingsSectionResults.map((row, index) => index ? row : { ...row, mountChecks: row.mountChecks.map((check, checkIndex) => checkIndex ? check : { ...check, count: 2 }) }) }
  assert.throws(() => verifyP01RouteMountReceipt(inventory, nonUniqueSettingMarker, null, captureDirs), /unique source-backed nested module markers/)
  const pageError = { ...report, pageErrors: ['synthetic error'] }
  assert.throws(() => verifyP01RouteMountReceipt(inventory, pageError, null, captureDirs), /uncaught browser errors/)
})

test('#226 owns Education and Language only when its complete exact-SHA receipt is supplied', async () => {
  const [{ buildProductionInventory }, { verifyP01RouteMountReceipt }] = await Promise.all([inventoryOperator, verifier])
  const inventory = buildProductionInventory()
  inventory.snapshot.commit = 'a'.repeat(40)
  const specialistCaptureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinora-p01-226-test-'))
  const routeCaptureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinora-p01-route-test-'))
  const indexFile = path.join(specialistCaptureDir, 'index.html')
  const authoredManifest = path.join(specialistCaptureDir, 'A-master.m3u8')
  fs.writeFileSync(indexFile, '<html>synthetic compiled app</html>')
  fs.writeFileSync(authoredManifest, '#EXTM3U\nsynthetic authored fixture\n')
  const report226 = {
    stamp: inventory.snapshot.commit,
    staticRouteEntryCount: inventory.routeCounts.declarations,
    failures: [],
    indexSha256: createHash('sha256').update(fs.readFileSync(indexFile)).digest('hex'),
    authoredManifestSha256: createHash('sha256').update(fs.readFileSync(authoredManifest)).digest('hex'),
    reports: [
      { width: 1440, profile: 'owner', language: true, captures: [captureFile(specialistCaptureDir, 'owner-desktop.png', 'owner desktop', { profileId: 'default', profileStateSha256: 'a'.repeat(64) })], profileDataUnchanged: true, profileBinding: { syntheticFixture: true, activeProfileId: 'default', stateSha256: 'a'.repeat(64), unchangedDuringScene: true } },
      { width: 390, profile: 'owner', language: true, captures: [captureFile(specialistCaptureDir, 'owner-mobile.png', 'owner mobile', { profileId: 'default', profileStateSha256: 'a'.repeat(64) })], profileDataUnchanged: true, profileBinding: { syntheticFixture: true, activeProfileId: 'default', stateSha256: 'a'.repeat(64), unchangedDuringScene: true } },
      { width: 1440, profile: 'empty', language: true, captures: [captureFile(specialistCaptureDir, 'empty-desktop.png', 'empty desktop', { profileId: 'default', profileStateSha256: 'b'.repeat(64) })], profileDataUnchanged: true, profileBinding: { syntheticFixture: true, activeProfileId: 'default', stateSha256: 'b'.repeat(64), unchangedDuringScene: true } },
      { width: 390, profile: 'child', language: false, captures: [captureFile(specialistCaptureDir, 'child-mobile.png', 'child mobile', { profileId: 'curated-child', profileStateSha256: 'c'.repeat(64) })], profileDataUnchanged: true, profileBinding: { syntheticFixture: true, activeProfileId: 'curated-child', stateSha256: 'c'.repeat(64), unchangedDuringScene: true } },
    ],
  }
  const routeReport = reportFor(inventory, report226, routeCaptureDir)
  const captureDirs = { route: routeCaptureDir, educationLanguage: specialistCaptureDir, indexFile, authoredManifest }
  const summary = verifyP01RouteMountReceipt(inventory, routeReport, report226, captureDirs)
  assert.equal(summary.routeCount, 42)
  assert.equal(summary.specialistRouteCount, 2)
  const duplicateCaptureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinora-p01-duplicate-test-'))
  const duplicate = { ...routeReport, results: [...routeReport.results, ...reportFor(inventory, null, duplicateCaptureDir).results.filter((item) => item.routePattern === '/education')], runtimeRouteCount: 43 }
  assert.throws(() => verifyP01RouteMountReceipt(inventory, duplicate, report226, captureDirs), /all non-development declarations/)
  const wrong226Hash = { ...report226, reports: report226.reports.map((scene, index) => index ? scene : { ...scene, captures: [{ ...scene.captures[0], sha256: 'f'.repeat(64) }] }) }
  assert.throws(() => verifyP01RouteMountReceipt(inventory, routeReport, wrong226Hash, captureDirs), /screenshot bytes must match SHA-256/)
  const unboundProfile = { ...report226, reports: report226.reports.map((scene, index) => index ? scene : { ...scene, captures: [{ ...scene.captures[0], profileStateSha256: 'f'.repeat(64) }] }) }
  assert.throws(() => verifyP01RouteMountReceipt(inventory, routeReport, unboundProfile, captureDirs), /#226|Education|Language|scenario/i)
})
