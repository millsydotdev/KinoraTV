const assert = require('node:assert/strict')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const path = require('node:path')
const test = require('node:test')

const operator = import('./p01-production-inventory.mjs')
const receiptFields = { staticRouteEntryCount: 45, indexSha256: 'a'.repeat(64), authoredManifestSha256: 'b'.repeat(64) }
const profileScene = (width, profile, language, filename, digest) => {
  const profileId = profile === 'child' ? 'curated-child' : 'default'
  return {
    width, profile, language, captures: [{ filename, sha256: 'a'.repeat(64), profileId, profileStateSha256: digest }], profileDataUnchanged: true,
    profileBinding: { syntheticFixture: true, activeProfileId: profileId, stateSha256: digest, unchangedDuringScene: true },
  }
}
const specialistOperatorSource = fs.readFileSync(path.join(__dirname, 'e2e/specialist-education-language.browser.mjs'), 'utf8')
const runtimeResult = (route, index = 0) => ({
  routePattern: route.path,
  component: route.component,
  source: route.source ?? route.declarationSource,
  finalPath: route.kind === 'redirect' ? route.redirectTo : route.path,
  observed: { mainVisible: true, mainChildCount: 1, routeSkeletonCount: 0 },
  screenshot: { filename: `route-${index}.png`, sha256: 'a'.repeat(64) },
})

test('production inventory reuses the exact route operator and inventories tracked source families', async () => {
  const { buildProductionInventory } = await operator
  const inventory = buildProductionInventory()
  assert.equal(inventory.routeOperator, 'scripts/p01-route-census.mjs')
  assert.deepEqual(inventory.routeCounts, { declarations: 45, production: 42, development: 1, redirect: 1, fallback: 1 })
  assert.equal(inventory.routes.length, 45)
  assert.equal(inventory.runtimeOperators.educationLanguage.operatorAvailableInSnapshot, true)
  assert.equal(inventory.runtimeOperators.educationLanguage.reportAvailableInWorkspace, false)
  assert.equal(inventory.runtimeOperators.generalRouteMount.routeCount, 44)
  assert.equal(inventory.screenModules.length, 52)
  assert.equal(inventory.screenModules.find((row) => row.source.endsWith('/MaterialLab.tsx')).mountEvidenceStatus, 'dev_only_source')
  assert.equal(inventory.screenModules.filter((row) => row.source.startsWith('src/screens/settings/')).length, 5)
  assert.equal(new Set(inventory.screenModules.map((row) => row.sourceId)).size, 52)
  assert.equal(inventory.featureFlags.length, 15)
  assert.ok(inventory.conditionalMounts.some((row) => row.source === 'src/App.tsx' && row.detail === 'development-only route/surface'))
  assert.ok(inventory.stylesheets.length > 0)
  assert.ok(inventory.sharedComponents.some((row) => row.shared && row.directImporters.length > 1))
  assert.ok(inventory.settings.controlRows.length > 0)
  assert.ok(inventory.settings.sections.length > 0)
  assert.ok(inventory.settings.persistedKeySources.some((row) => row.keyExpression.includes('kinora.prefs.v2')))
  assert.ok(inventory.settings.persistedKeySources.some((row) => row.keyExpression.includes('kinora.feature_flags.v1')))
  assert.ok(inventory.settings.preferenceWrites.some((row) => row.preferenceField === 'refreshSchedule'))
  assert.equal(inventory.settings.unmappedControlIds.length, inventory.settings.controlRows.length)
  assert.ok(inventory.nativeDependencies.some((row) => row.importer === 'src/screens/Settings.tsx'))
  assert.equal(inventory.brokenImports.length, 0)
  assert.ok(inventory.brokenImports.every((row) => row.sourceDisposition === 'broken'))
  assert.ok(inventory.screenModules.every((row) => ['development_only_source', 'route_source', 'static_import_reachable', 'no_static_import_path_found'].includes(row.mountClassification)))
  for (const route of inventory.routes) {
    assert.equal(route.sourceDisposition, 'present', `${route.path} route source must be tracked and present`)
    assert.equal(route.runtimeEvidence.status, 'awaiting_acceptance')
    assert.equal(route.visualAcceptance, 'awaiting_acceptance')
    assert.equal(route.nativeAcceptance, 'awaiting_acceptance')
  }
})

test('inventory identifies current component bytes and refuses exact-SHA joins for changed checkouts', async () => {
  const { buildProductionInventory, merge226Evidence, mergeRouteMountEvidence } = await operator
  const inventory = buildProductionInventory()
  const git = (...args) => execFileSync('git', args, { cwd: path.resolve(__dirname, '..'), encoding: 'utf8' }).trim()
  const components = inventory.sharedComponents
  const current = git('hash-object', '--', ...components.map((item) => item.source)).split('\n')
  assert.deepEqual(components.map((item) => item.sourceBlob), current)
  const head = git('rev-parse', 'HEAD')
  if (git('diff', '--name-only', 'HEAD') || git('ls-files', '--others', '--exclude-standard', '--', 'src/')) {
    assert.equal(inventory.snapshot.commit, null)
    assert.equal(inventory.snapshot.tree, null)
    assert.equal(inventory.snapshot.baseCommit, head)
  } else {
    assert.equal(inventory.snapshot.commit, head)
    assert.equal(inventory.snapshot.tree, git('rev-parse', 'HEAD^{tree}'))
  }
  const dirty = { ...inventory, snapshot: { commit: null, tree: null, baseCommit: head } }
  for (const sha of [null, head]) {
    assert.equal(merge226Evidence(dirty, { stamp: sha })['/education'].status, 'stale')
    assert.equal(mergeRouteMountEvidence(dirty, { commit: sha }).evidence['/movies'].status, 'stale')
  }
})

test('#226 browser receipt includes the exact static route census count', async () => {
  const { buildProductionInventory } = await operator
  const inventory = buildProductionInventory()
  assert.match(specialistOperatorSource, /const routeCensus\s*=\s*JSON\.parse\(execFileSync\(process\.execPath,\s*\[path\.join\(root,\s*'scripts\/p01-route-census\.mjs'\)\]/)
  assert.match(specialistOperatorSource, /staticRouteEntryCount:\s*routeCensus\.routeDeclarationCount/)
  assert.equal(inventory.routeCounts.declarations, 45)
})

test('#226 report joins only the two existing routes and only on exact SHA with complete scenarios', async () => {
  const { buildProductionInventory, merge226Evidence } = await operator
  const inventory = buildProductionInventory()
  inventory.snapshot.commit = 'a'.repeat(40) // synthetic receipt fixture
  const absent = merge226Evidence(inventory, null)
  assert.equal(absent['/education'].status, 'pending')
  assert.equal(absent['/language'].status, 'pending')

  const reports = [
    profileScene(1440, 'owner', true, 'owned-fold.png', 'd'.repeat(64)),
    profileScene(390, 'owner', true, 'owned-fold.png', 'd'.repeat(64)),
    profileScene(1440, 'empty', true, 'empty-lesson-library.png', 'e'.repeat(64)),
    profileScene(390, 'child', false, 'child-restricted-lessons.png', 'c'.repeat(64)),
  ]
  const matched = merge226Evidence(inventory, { stamp: inventory.snapshot.commit, failures: [], reports, ...receiptFields })
  assert.equal(matched['/education'].status, 'observed')
  assert.equal(matched['/education'].scenarioCount, 4)
  assert.equal(matched['/language'].status, 'observed')
  assert.equal(matched['/language'].scenarioCount, 3)
  assert.equal(matched['/education'].operator, 'scripts/e2e/specialist-education-language.browser.mjs')
  assert.equal(Object.hasOwn(matched['/education'], 'acceptance'), false)

  const stale = merge226Evidence(inventory, { stamp: '0'.repeat(40), failures: [], reports, ...receiptFields })
  assert.equal(stale['/education'].status, 'stale')
  assert.equal(stale['/language'].status, 'stale')
  const partial = merge226Evidence(inventory, { stamp: inventory.snapshot.commit, failures: [], reports: reports.slice(0, 1), ...receiptFields })
  assert.equal(partial['/education'].status, 'partial')
  assert.equal(partial['/language'].status, 'partial')
  const failed = merge226Evidence(inventory, { stamp: inventory.snapshot.commit, failures: [{ route: '/education' }], reports, ...receiptFields })
  assert.equal(failed['/education'].status, 'failed')
  const malformedCapture = merge226Evidence(inventory, { stamp: inventory.snapshot.commit, failures: [], reports: reports.map((scene, index) => index === 0 ? { ...scene, captures: [{ filename: 'missing-hash.png' }] } : scene), ...receiptFields })
  assert.equal(malformedCapture['/education'].status, 'partial')
  const mismatchedProfile = merge226Evidence(inventory, { stamp: inventory.snapshot.commit, failures: [], reports: reports.map((scene, index) => index === 0 ? { ...scene, captures: [{ ...scene.captures[0], profileStateSha256: 'f'.repeat(64) }] } : scene), ...receiptFields })
  assert.equal(mismatchedProfile['/education'].status, 'partial')
})

test('general route witness joins 42 routes when #226 owns Education and Language', async () => {
  const { buildProductionInventory, merge226Evidence, mergeRouteMountEvidence } = await operator
  const inventory = buildProductionInventory()
  inventory.snapshot.commit = 'a'.repeat(40) // synthetic receipt fixture
  const lesson = { stamp: inventory.snapshot.commit, failures: [], reports: [
    profileScene(1440, 'owner', true, 'owned.png', 'd'.repeat(64)),
    profileScene(390, 'owner', true, 'owned.png', 'd'.repeat(64)),
    profileScene(1440, 'empty', true, 'empty.png', 'e'.repeat(64)),
    profileScene(390, 'child', false, 'child.png', 'c'.repeat(64)),
  ], ...receiptFields }
  const lessonOnly = mergeRouteMountEvidence(inventory, null, lesson)
  assert.equal(lessonOnly.evidence['/education'].status, 'observed')
  assert.equal(lessonOnly.evidence['/language'].status, 'observed')
  assert.equal(lessonOnly.evidence['/movies'].status, 'pending')
  const expected = inventory.routes.filter((route) => route.kind !== 'development' && !['/education', '/language'].includes(route.path))
  const report = {
    commit: inventory.snapshot.commit,
    staticRouteEntryCount: 45,
    runtimeRouteCount: expected.length,
    devOnlyRoutesSkipped: 1,
    excludedRoutePatterns: ['/education', '/language'],
    excludedRouteCount: 2,
    pageErrors: [],
    results: expected.map(runtimeResult),
  }
  const merged = mergeRouteMountEvidence(inventory, report, lesson)
  assert.equal(merged.expectedRouteCount, 42)
  assert.equal(merged.lessonOwnedBy226, true)
  assert.equal(merged.evidence['/education'].status, 'observed')
  assert.equal(merged.evidence['/language'].status, 'observed')
  assert.equal(merged.evidence['/guide'].status, 'observed')
  assert.equal(merged.evidence['/guide'].finalPath, '/live')
  assert.equal(merged.evidence['/movies'].status, 'observed')
  assert.deepEqual(merged.duplicateVisitPaths, [])

  const unfiltered = inventory.routes.filter((route) => route.kind !== 'development').map(runtimeResult)
  const duplicateRun = mergeRouteMountEvidence(inventory, { ...report, runtimeRouteCount: 44, results: unfiltered }, lesson)
  assert.deepEqual(duplicateRun.duplicateVisitPaths, ['/education', '/language'])
  assert.equal(duplicateRun.evidence['/education'].operator, 'scripts/e2e/specialist-education-language.browser.mjs')
  assert.equal(duplicateRun.evidence['/movies'].status, 'observed')

  const stale = mergeRouteMountEvidence(inventory, { ...report, commit: '0'.repeat(40) }, lesson)
  assert.equal(stale.evidence['/movies'].status, 'stale')
  const partial = mergeRouteMountEvidence(inventory, { ...report, results: report.results.slice(0, 1), runtimeRouteCount: 1 }, lesson)
  assert.equal(partial.evidence['/'].status, 'partial')
  assert.equal(partial.evidence['/discover'].status, 'partial')
  const failed = mergeRouteMountEvidence(inventory, { ...report, pageErrors: ['synthetic page error'] }, lesson)
  assert.equal(failed.evidence['/movies'].status, 'failed')
  const wrongPath = mergeRouteMountEvidence(inventory, {
    ...report,
    results: report.results.map((result) => result.routePattern === '/movies' ? { ...result, finalPath: '/series/not-a-movie' } : result),
  }, lesson)
  assert.equal(wrongPath.evidence['/movies'].status, 'partial')
  const wrongCount = mergeRouteMountEvidence(inventory, { ...report, staticRouteEntryCount: 44 }, lesson)
  assert.equal(wrongCount.evidence['/movies'].status, 'invalid_receipt')
})

test('general route witness can cover Education and Language when no complete #226 receipt exists', async () => {
  const { buildProductionInventory, mergeRouteMountEvidence } = await operator
  const inventory = buildProductionInventory()
  inventory.snapshot.commit = 'a'.repeat(40) // synthetic receipt fixture
  const expected = inventory.routes.filter((route) => route.kind !== 'development')
  const report = {
    commit: inventory.snapshot.commit,
    staticRouteEntryCount: 45,
    runtimeRouteCount: expected.length,
    devOnlyRoutesSkipped: 1,
    excludedRoutePatterns: [],
    excludedRouteCount: 0,
    pageErrors: [],
    results: expected.map(runtimeResult),
  }
  const merged = mergeRouteMountEvidence(inventory, report)
  assert.equal(merged.expectedRouteCount, 44)
  assert.equal(merged.evidence['/education'].status, 'observed')
  assert.equal(merged.evidence['/language'].status, 'observed')
})

test('the inventory follows flags in shared components and inventories all tracked component sources', async () => {
  const { buildProductionInventory } = await operator
  const inventory = buildProductionInventory()
  const flag = inventory.conditionalMounts.find(row => row.source === 'src/components/PageHeader.tsx' && row.flag === 'dlnaCasting')
  assert.equal(flag?.flagDefined, true)
  assert.ok(inventory.featureFlags.find(row => row.key === 'dlnaCasting').useSites.includes(flag.sourceId))
  const components = execFileSync('git', ['ls-files', '-z', 'src/components/'], { encoding: 'utf8' })
    .split('\0').filter(name => name.endsWith('.tsx') && !name.endsWith('.test.tsx'))
  const recorded = new Set(inventory.sharedComponents.map(row => row.source))
  assert.deepEqual(components.filter(name => !recorded.has(name)), [])
  assert.ok(inventory.imports.some(row => row.kind === 'dynamic' && row.importer === 'src/App.tsx' && row.resolved === 'src/screens/Library.tsx'))
  assert.ok(inventory.screenModules.find(row => row.source === 'src/screens/Library.tsx').mountEvidenceStatus === 'source_path_found')
})
