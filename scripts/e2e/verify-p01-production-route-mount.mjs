#!/usr/bin/env node
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { buildProductionInventory, mergeRouteMountEvidence } from '../p01-production-inventory.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const plan = JSON.parse(readFileSync(path.join(root, 'scripts/e2e/p01-production-route-mount.plan.json'), 'utf8'))

function verifyCapture(filename, expectedHash, root, label) {
  assert.ok(root, `${label}: screenshot directory is required`)
  assert.equal(path.basename(filename), filename, `${label}: screenshot must be a local basename`)
  assert.match(filename, /\.png$/i, `${label}: screenshot must be PNG`)
  assert.match(expectedHash ?? '', /^[0-9a-f]{64}$/, `${label}: screenshot SHA-256 is required`)
  const bytes = readFileSync(path.join(root, filename))
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expectedHash, `${label}: screenshot bytes must match SHA-256`)
}

export function verifyP01RouteMountReceipt(inventory, report, report226 = null, captureDirs = {}, receiptPlan = plan) {
  assert.equal(report.schema, receiptPlan.schema, 'receipt schema must match the authored route plan')
  assert.ok(inventory.snapshot.commit, 'a clean checked-out source SHA is required')
  assert.equal(report.commit, inventory.snapshot.commit, 'route receipt must match the checked-out source SHA')
  assert.equal(report.staticRouteEntryCount, inventory.routeCounts.declarations, 'receipt must report all static declarations')
  const specialistRoutes = report226 ? ['/education', '/language'] : []
  assert.deepEqual(report.excludedRoutePatterns, specialistRoutes, 'specialist routes must be excluded only when the #226 operator was run')
  assert.equal(report.excludedRouteCount, specialistRoutes.length)
  const expectedRoutes = inventory.routes.filter((route) => route.kind !== 'development' && !specialistRoutes.includes(route.path))
  assert.equal(report.runtimeRouteCount, expectedRoutes.length, 'receipt must visit all non-development declarations')
  assert.equal(report.devOnlyRoutesSkipped, inventory.routeCounts.development, 'only the authored development route is counted as development-only')
  assert.deepEqual(report.pageErrors, [], 'uncaught browser errors fail route acceptance')
  assert.equal(report.results.length, expectedRoutes.length, 'every production route must have one result')

  const expectedPatterns = expectedRoutes.map((route) => route.path)
  const observedPatterns = report.results.map((result) => result.routePattern)
  assert.deepEqual([...observedPatterns].sort(), [...expectedPatterns].sort(), 'route report must match the census exactly')
  assert.equal(new Set(observedPatterns).size, observedPatterns.length, 'duplicate route visits are forbidden')
  for (const route of expectedRoutes) {
    const result = report.results.find((item) => item.routePattern === route.path)
    const finalPath = receiptPlan.route_records.find((item) => item.route_pattern === route.path)?.expected_final_path
    assert.ok(result, `${route.path}: route result is required`)
    assert.equal(result.finalPath, finalPath, `${route.path}: final path must match the authored route plan`)
    assert.equal(result.component, route.component, `${route.path}: component mapping must match the exact source census`)
    assert.equal(result.source, route.source ?? route.declarationSource, `${route.path}: source mapping must match the exact source census`)
    assert.equal(result.observed?.mainVisible, true, `${route.path}: main#main must be visible`)
    assert.ok(result.observed.mainChildCount > 0, `${route.path}: settled main must have a visible child`)
    assert.equal(result.observed.sidebarVisible, !['/setup', '/watch/:ref'].includes(route.path), `${route.path}: shell condition must match App state`)
    assert.equal(result.observed.routeSkeletonCount, 0, `${route.path}: route skeleton must settle before capture`)
    assert.ok(result.screenshot && typeof result.screenshot.filename === 'string', `${route.path}: screenshot filename is required`)
    assert.match(result.screenshot.sha256 ?? '', /^[0-9a-f]{64}$/, `${route.path}: screenshot SHA-256 is required`)
    verifyCapture(result.screenshot.filename, result.screenshot.sha256, captureDirs.route, route.path)
  }

  assert.equal(report.settingsStateCount, receiptPlan.settings_state_cases.length, 'every nested Settings case must be visited')
  assert.equal(report.settingsSectionResults.length, receiptPlan.settings_state_cases.length)
  for (const state of receiptPlan.settings_state_cases) {
    const result = report.settingsSectionResults.find((item) => item.path === state.path && item.label === state.label)
    assert.ok(result?.mounted, `${state.label}: mounted Settings region is required`)
    assert.deepEqual(result.moduleSources, state.module_sources, `${state.label}: source module map must match the plan`)
    assert.deepEqual(result.mountChecks, state.mount_checks.map((check) => ({ ...check, count: 1, mounted: true })), `${state.label}: unique source-backed nested module markers must be mounted`)
  }
  const sort = report.actions?.moviesSort
  const options = new Set(['title', 'newest', 'oldest']) // src/screens/Movies.tsx
  assert.ok(options.has(sort?.before), 'Movies Sort must report a supported prior option')
  assert.ok(options.has(sort.selected), 'Movies Sort must identify a supported selected option')
  assert.notEqual(sort.before, sort.selected, 'Movies Sort must change state')
  assert.equal(sort.after, sort.selected, 'Movies Sort DOM must match the selected option')
  assert.equal(sort.urlAfter, sort.selected, 'Movies Sort URL must match the selected option')
  assert.equal(report.actions?.homeHub?.closed, true, 'Live & Library panel must open and close')
  assert.equal(report.actions?.commandPalette?.close, 'Escape')
  assert.equal(report.actions?.shortcuts?.close, 'Escape')
  assert.equal(report.actions?.noItemPlayback?.status, 'Nothing to play here')
  assert.equal(report.native, 'not exercised by browser witness')
  assert.equal(report.physicalDevices, 'not exercised by browser witness')

  const merged = mergeRouteMountEvidence(inventory, report, report226)
  assert.equal(merged.expectedRouteCount, expectedRoutes.length)
  assert.deepEqual(merged.duplicateVisitPaths, [])
  for (const route of expectedRoutes) assert.equal(merged.evidence[route.path]?.status, 'observed', `${route.path}: inventory join must observe the route`)
  for (const route of specialistRoutes) assert.equal(merged.evidence[route]?.status, 'observed', `${route}: #226 evidence must be complete`)
  if (report226) {
    assert.ok(captureDirs.educationLanguage, '#226 capture directory is required')
    assert.ok(captureDirs.indexFile, '#226 compiled index path is required')
    assert.ok(captureDirs.authoredManifest, '#226 authored HLS manifest path is required')
    assert.equal(createHash('sha256').update(readFileSync(captureDirs.indexFile)).digest('hex'), report226.indexSha256, '#226 compiled index bytes must match their reported SHA-256')
    assert.equal(createHash('sha256').update(readFileSync(captureDirs.authoredManifest)).digest('hex'), report226.authoredManifestSha256, '#226 authored HLS manifest bytes must match their reported SHA-256')
    for (const scene of report226.reports) {
      for (const capture of scene.captures) verifyCapture(capture.filename, capture.sha256, captureDirs.educationLanguage, `/226 ${scene.width}-${scene.profile}`)
    }
  }
  return { commit: report.commit, routeCount: report.runtimeRouteCount, specialistRouteCount: specialistRoutes.length, settingsStateCount: report.settingsStateCount, native: report.native, physicalDevices: report.physicalDevices }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const reportPath = process.argv[2]
  assert.ok(reportPath, 'usage: node scripts/e2e/verify-p01-production-route-mount.mjs <receipt.json>')
  const report226Path = process.argv[3] ? path.resolve(process.argv[3]) : null
  const report226 = report226Path ? JSON.parse(readFileSync(report226Path, 'utf8')) : null
  const captureDirs = {
    route: path.join(path.dirname(path.resolve(reportPath)), 'captures'),
    educationLanguage: report226Path ? path.dirname(report226Path) : null,
    indexFile: report226Path ? path.join(root, 'dist/index.html') : null,
    authoredManifest: report226Path && process.env.KINORA_226_HLS_DIR ? path.join(process.env.KINORA_226_HLS_DIR, 'A-master.m3u8') : null,
  }
  const summary = verifyP01RouteMountReceipt(buildProductionInventory(), JSON.parse(readFileSync(reportPath, 'utf8')), report226, captureDirs)
  process.stdout.write(`${JSON.stringify({ status: 'verified', ...summary })}\n`)
}
