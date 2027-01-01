#!/usr/bin/env node
// Source inventory for original P01. Route declarations come from the existing
// p01-route-census operator; this file adds source families and evidence joins.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const p01RouteOperator = 'scripts/p01-route-census.mjs'
const operator226 = 'scripts/e2e/specialist-education-language.browser.mjs'

function git(rootPath, args) {
  return execFileSync('git', ['-C', rootPath, ...args], { encoding: 'utf8' }).trim()
}

function lineAt(text, index) {
  return text.slice(0, index).split('\n').length
}

function importedSpecs(text) {
  const found = []
  const fromPattern = /\bfrom\s*['"]([^'"]+)['"]/g
  for (const match of text.matchAll(fromPattern)) {
    found.push({ specifier: match[1], line: lineAt(text, match.index) })
  }
  const sideEffectPattern = /^\s*import\s*['"]([^'"]+)['"]/gm
  for (const match of text.matchAll(sideEffectPattern)) {
    found.push({ specifier: match[1], line: lineAt(text, match.index) })
  }
  // Include lazy screens and other literal dynamic imports in the source graph.
  // A dependency edge is not evidence that the module was actually loaded.
  const dynamicPattern = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g
  for (const match of text.matchAll(dynamicPattern)) {
    found.push({ specifier: match[1], line: lineAt(text, match.index), kind: 'dynamic' })
  }
  return found
}

function resolveTrackedImport(importer, specifier, tracked) {
  if (!specifier.startsWith('.')) return null
  const cleanSpecifier = specifier.split(/[?#]/, 1)[0]
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(importer), cleanSpecifier))
  const candidates = [base]
  const knownExtension = /\.(?:tsx?|jsx?|css|scss|json|svg|png|jpe?g|webp|avif|woff2?|ttf|otf|mp4|webm|m4s|m3u8)$/i.test(base)
  if (!knownExtension) {
    for (const ext of ['.tsx', '.ts', '.jsx', '.js', '.css', '.scss', '.json']) candidates.push(`${base}${ext}`)
    for (const ext of ['.tsx', '.ts', '.jsx', '.js', '.css', '.scss', '.json']) candidates.push(`${base}/index${ext}`)
  }
  return candidates.find((candidate) => tracked.has(candidate)) ?? null
}

function sourceRecord(kind, source, line, detail = '') {
  return {
    sourceId: `${kind}:${source}:${line}${detail ? `:${detail}` : ''}`,
    source,
    line,
    detail,
    sourceDisposition: 'present',
    runtimeAcceptance: 'awaiting_acceptance',
    visualAcceptance: 'awaiting_acceptance',
    nativeAcceptance: 'awaiting_acceptance',
  }
}

function merge226Evidence(inventory, report) {
  const education = inventory.routes.find((row) => row.path === '/education')
  const language = inventory.routes.find((row) => row.path === '/language')
  assert.ok(education && language, 'P01 route census must retain Education and Language routes')
  const pending = (operator) => ({ status: 'pending', operator, reason: 'no exact-SHA browser receipt supplied' })
  const evidence = { '/education': pending(operator226), '/language': pending(operator226) }
  if (!report) return evidence
  if (!inventory.snapshot.commit || report.stamp !== inventory.snapshot.commit) {
    const stale = { status: 'stale', operator: operator226, reportSha: report.stamp ?? null, expectedSha: inventory.snapshot.commit }
    return { '/education': stale, '/language': stale }
  }
  if (!Array.isArray(report.failures) || !Array.isArray(report.reports)) {
    const invalid = { status: 'invalid_receipt', operator: operator226, reason: 'expected failures and reports arrays' }
    return { '/education': invalid, '/language': invalid }
  }
  if (report.failures.length) {
    const failed = { status: 'failed', operator: operator226, failureCount: report.failures.length }
    return { '/education': failed, '/language': failed }
  }
  if (report.staticRouteEntryCount !== inventory.routeCounts.declarations ||
      !/^[0-9a-f]{64}$/.test(report.indexSha256 ?? '') ||
      !/^[0-9a-f]{64}$/.test(report.authoredManifestSha256 ?? '')) {
    const invalid = { status: 'invalid_receipt', operator: operator226, reason: 'route count or authored build/fixture digest is missing' }
    return { '/education': invalid, '/language': invalid }
  }
  const key = (scene) => `${scene.width}-${scene.profile}`
  const educationExpected = new Set(['1440-owner', '390-owner', '1440-empty', '390-child'])
  const languageExpected = new Set(['1440-owner', '390-owner', '1440-empty'])
  const expectedProfileId = (scene) => scene.profile === 'child' ? 'curated-child' : 'default'
  const goodScene = (scene) => Array.isArray(scene.captures) && scene.captures.length > 0 &&
    scene.captures.every((capture) => capture && typeof capture.filename === 'string' && capture.filename.length > 0 && /^[0-9a-f]{64}$/.test(capture.sha256 ?? '')) &&
    scene.profileDataUnchanged === true &&
    scene.profileBinding?.syntheticFixture === true &&
    scene.profileBinding.activeProfileId === expectedProfileId(scene) &&
    /^[0-9a-f]{64}$/.test(scene.profileBinding.stateSha256 ?? '') &&
    scene.profileBinding.unchangedDuringScene === true &&
    scene.captures.every((capture) => capture.profileId === scene.profileBinding.activeProfileId && capture.profileStateSha256 === scene.profileBinding.stateSha256)
  const educationScenes = report.reports.filter(goodScene)
  const educationKeys = new Set(educationScenes.map(key))
  const hasEducation = educationExpected.size === educationScenes.length && [...educationExpected].every((item) => educationKeys.has(item))
  const languageScenes = educationScenes.filter((scene) => scene.language === true)
  const languageKeys = new Set(languageScenes.map(key))
  const hasLanguage = languageExpected.size === languageScenes.length && [...languageExpected].every((item) => languageKeys.has(item))
  const observed = (route, sceneCount) => ({
    status: 'observed',
    operator: operator226,
    reportSha: report.stamp,
    scenarioCount: sceneCount,
    scope: 'source-matched Chromium evidence from disposable synthetic profiles only; real-profile, owner, and visual acceptance remain separate',
  })
  return {
    '/education': hasEducation ? observed('/education', educationScenes.length) : { status: 'partial', operator: operator226, reportSha: report.stamp, scenarioCount: educationScenes.length, expectedScenarios: [...educationExpected] },
    '/language': hasLanguage ? observed('/language', languageScenes.length) : { status: 'partial', operator: operator226, reportSha: report.stamp, scenarioCount: languageScenes.length, expectedScenarios: [...languageExpected] },
  }
}

export function mergeRouteMountEvidence(inventory, report, report226 = null) {
  const censusRows = inventory.routes.filter((route) => route.kind !== 'development')
  const lessonEvidence = merge226Evidence(inventory, report226)
  const lessonOwned = lessonEvidence['/education'].status === 'observed' && lessonEvidence['/language'].status === 'observed'
  const lessonPaths = ['/education', '/language']
  const lessonAttempted = report226 !== null
  const routeRows = lessonAttempted ? censusRows.filter((route) => !lessonPaths.includes(route.path)) : censusRows
  const pending = Object.fromEntries(censusRows.map((route) => [route.path, { status: 'pending', reason: 'no exact-SHA route witness supplied' }]))
  if (!report) {
    if (lessonAttempted) Object.assign(pending, lessonEvidence)
    return { evidence: pending, expectedRouteCount: routeRows.length, lessonOwnedBy226: lessonOwned, duplicateVisitPaths: [] }
  }
  if (!inventory.snapshot.commit || report.commit !== inventory.snapshot.commit) {
    const stale = Object.fromEntries(censusRows.map((route) => [route.path, { status: 'stale', reportSha: report.commit ?? null, expectedSha: inventory.snapshot.commit }]))
    if (lessonAttempted) Object.assign(stale, lessonEvidence)
    return { evidence: stale, expectedRouteCount: routeRows.length, lessonOwnedBy226: lessonOwned, duplicateVisitPaths: [] }
  }
  if (!Array.isArray(report.results) || !Array.isArray(report.pageErrors)) {
    const invalid = Object.fromEntries(censusRows.map((route) => [route.path, { status: 'invalid_receipt', reason: 'expected results and pageErrors arrays' }]))
    if (lessonAttempted) Object.assign(invalid, lessonEvidence)
    return { evidence: invalid, expectedRouteCount: routeRows.length, lessonOwnedBy226: lessonOwned, duplicateVisitPaths: [] }
  }
  const excludedRoutePatterns = report.excludedRoutePatterns ?? []
  const expectedExcludedRoutePatterns = lessonAttempted ? lessonPaths : []
  if (report.staticRouteEntryCount !== inventory.routeCounts.declarations ||
      !Number.isSafeInteger(report.runtimeRouteCount) ||
      report.runtimeRouteCount !== report.results.length ||
      report.devOnlyRoutesSkipped !== inventory.routeCounts.development ||
      report.excludedRouteCount !== expectedExcludedRoutePatterns.length ||
      JSON.stringify(excludedRoutePatterns) !== JSON.stringify(expectedExcludedRoutePatterns)) {
    const invalid = Object.fromEntries(censusRows.map((route) => [route.path, { status: 'invalid_receipt', reason: 'static, runtime, development, or specialist-exclusion route count is inconsistent' }]))
    if (lessonAttempted) Object.assign(invalid, lessonEvidence)
    return { evidence: invalid, expectedRouteCount: routeRows.length, lessonOwnedBy226: lessonOwned, duplicateVisitPaths: [] }
  }
  if (report.pageErrors.length) {
    const failed = Object.fromEntries(censusRows.map((route) => [route.path, { status: 'failed', pageErrorCount: report.pageErrors.length }]))
    if (lessonAttempted) Object.assign(failed, lessonEvidence)
    return { evidence: failed, expectedRouteCount: routeRows.length, lessonOwnedBy226: lessonOwned, duplicateVisitPaths: [] }
  }
  const byPattern = new Map()
  for (const result of report.results) {
    const list = byPattern.get(result.routePattern) ?? []
    list.push(result)
    byPattern.set(result.routePattern, list)
  }
  const duplicateVisitPaths = lessonAttempted ? lessonPaths.filter((route) => byPattern.has(route)) : []
  const mergedGeneralResults = report.results.filter((result) => !(lessonAttempted && lessonPaths.includes(result.routePattern)))
  const exactCount = mergedGeneralResults.length === routeRows.length
  const evidence = {}
  for (const route of censusRows) {
    if (lessonAttempted && lessonPaths.includes(route.path)) {
      evidence[route.path] = lessonEvidence[route.path]
      continue
    }
    const matches = byPattern.get(route.path) ?? []
    if (matches.length > 1) {
      evidence[route.path] = { status: 'duplicate', operator: 'kinora-runtime-route-mount-witness.mjs', count: matches.length }
      continue
    }
    const result = matches[0]
    if (!result) {
      evidence[route.path] = { status: exactCount ? 'missing' : 'partial', operator: 'kinora-runtime-route-mount-witness.mjs' }
      continue
    }
    const actualSegments = typeof result.finalPath === 'string' ? result.finalPath.split('?')[0].split('/').filter(Boolean) : []
    const patternSegments = route.path === '*' ? [] : route.path.split('/').filter(Boolean)
    const pathOkay = route.path === '*' || (
      actualSegments.length === patternSegments.length && patternSegments.every((segment, index) => segment.startsWith(':') ? actualSegments[index].length > 0 : actualSegments[index] === segment)
    )
    const redirectOkay = route.kind === 'redirect' ? result.finalPath === route.redirectTo : pathOkay
    const sourceOkay = result.component === route.component && result.source === (route.source ?? route.declarationSource)
    const mountOkay = result.observed?.mainVisible === true && Number.isSafeInteger(result.observed?.mainChildCount) && result.observed.mainChildCount > 0 && result.observed.routeSkeletonCount === 0
    const captureOkay = typeof result.screenshot?.filename === 'string' && result.screenshot.filename.length > 0 && /^[0-9a-f]{64}$/.test(result.screenshot.sha256 ?? '')
    const countOkay = exactCount && !(lessonAttempted && lessonPaths.includes(result.routePattern))
    evidence[route.path] = mountOkay && sourceOkay && captureOkay && redirectOkay && countOkay
      ? { status: 'observed', operator: 'kinora-runtime-route-mount-witness.mjs', routePattern: route.path, finalPath: result.finalPath, scope: 'mounted main visibility only; visual/native/owner acceptance remains separate' }
      : { status: 'partial', operator: 'scripts/e2e/p01-production-route-mount.browser.mjs', routePattern: route.path, reason: !countOkay ? 'route count or duplicate operator ownership mismatch' : !sourceOkay ? 'component or source mapping differs from the source census' : !captureOkay ? 'screenshot filename or SHA-256 is missing' : !redirectOkay ? 'redirect target mismatch' : !mountOkay ? 'settled main mount or child evidence is missing' : 'route witness is incomplete' }
  }
  return { evidence, expectedRouteCount: routeRows.length, lessonOwnedBy226: lessonOwned, duplicateVisitPaths }
}

export function buildProductionInventory(rootPath = root) {
  const routeCensus = JSON.parse(execFileSync(process.execPath, [path.join(rootPath, p01RouteOperator)], { cwd: rootPath, encoding: 'utf8' }))
  const commit = git(rootPath, ['rev-parse', 'HEAD'])
  const tree = git(rootPath, ['rev-parse', 'HEAD^{tree}'])
  const trackedPaths = git(rootPath, ['ls-files', '-z']).split('\0').filter(Boolean)
  const tracked = new Set(trackedPaths)
  const treeOutput = execFileSync('git', ['-C', rootPath, 'ls-tree', '-r', '-z', 'HEAD'], { encoding: 'utf8' })
  const sourceBlobs = new Map(treeOutput.split('\0').filter(Boolean).map((entry) => {
    const [metadata, source] = entry.split('\t')
    const [, type, blob] = metadata.split(' ')
    return [source, type === 'blob' ? blob : null]
  }))
  // The census reads working files. A changed checkout can still be inventoried,
  // but its contents cannot be joined to an exact-commit browser receipt.
  const changed = git(rootPath, ['diff', '--name-only', '--no-renames', '-z', 'HEAD']).split('\0').filter(Boolean)
  for (const source of changed) {
    if (!source.startsWith('src/')) continue
    if (tracked.has(source) && existsSync(path.join(rootPath, source))) {
      sourceBlobs.set(source, git(rootPath, ['hash-object', '--', source]))
    } else sourceBlobs.delete(source)
  }
  // Ignore generated evidence outside src, but reject untracked source inputs.
  const untrackedSource = git(rootPath, ['ls-files', '--others', '--exclude-standard', '-z', '--', 'src/'])
  const identity = changed.length || untrackedSource ? { commit: null, tree: null, baseCommit: commit, baseTree: tree } : { commit, tree }
  const attachBlobs = (rows) => rows.map((row) => ({ ...row, sourceBlob: sourceBlobs.get(row.source ?? row.importer ?? row.declarationSource) ?? null }))
  const textByPath = new Map()
  const read = (source) => {
    if (!textByPath.has(source)) textByPath.set(source, readFileSync(path.join(rootPath, source), 'utf8'))
    return textByPath.get(source)
  }
  const screenPaths = trackedPaths.filter((source) => /^src\/screens\/(?:[^/]+\.tsx|settings\/[^/]+\.tsx)$/.test(source) && !source.endsWith('.test.tsx'))
  const routePathCounts = new Map()
  for (const route of routeCensus.routes) routePathCounts.set(route.path, (routePathCounts.get(route.path) ?? 0) + 1)
  const routes = routeCensus.routes.map((route) => {
    const sourceExists = route.source
      ? tracked.has(route.source) && existsSync(path.join(rootPath, route.source))
      : (route.kind === 'redirect' || route.kind === 'fallback') && tracked.has('src/App.tsx')
    const duplicate = (routePathCounts.get(route.path) ?? 0) > 1
    return {
      sourceId: `route:${route.path}:${route.appLine}`,
      ...route,
      declarationSource: route.source ?? 'src/App.tsx',
      sourceDisposition: duplicate ? 'duplicate' : sourceExists ? 'present' : route.source ? 'broken' : 'missing',
      runtimeEvidence: { status: 'awaiting_acceptance' },
      visualAcceptance: 'awaiting_acceptance',
      nativeAcceptance: 'awaiting_acceptance',
      evidenceOperator: route.path === '/education' || route.path === '/language' ? operator226 : null,
    }
  })

  const imports = new Map()
  const importEdges = []
  const sourceFiles = trackedPaths.filter((file) => /^src\/.*\.(?:tsx?|jsx?)$/.test(file) && !file.endsWith('.test.tsx') && !file.endsWith('.test.ts'))
  for (const source of sourceFiles) {
    const text = read(source)
    const rows = importedSpecs(text).map((item) => {
      const resolved = resolveTrackedImport(source, item.specifier, tracked)
      return { importer: source, kind: 'static', ...item, resolved }
    })
    imports.set(source, rows)
    importEdges.push(...rows.filter((row) => row.resolved))
  }

  const importGraph = new Map()
  for (const edge of importEdges) {
    if (!importGraph.has(edge.importer)) importGraph.set(edge.importer, [])
    importGraph.get(edge.importer).push(edge.resolved)
  }
  const reachable = new Set(['src/App.tsx'])
  for (const route of routes) if (route.source) reachable.add(route.source)
  const pendingSources = [...reachable]
  while (pendingSources.length) {
    const source = pendingSources.pop()
    for (const target of importGraph.get(source) ?? []) {
      if (!reachable.has(target)) {
        reachable.add(target)
        pendingSources.push(target)
      }
    }
  }

  const screenModules = screenPaths.map((source) => {
    const bindings = routes.filter((route) => route.source === source).map((route) => route.sourceId)
    const devOnly = source.endsWith('/MaterialLab.tsx')
    return {
      sourceId: `screen:${source}`,
      source,
      sourceDisposition: 'present',
      routeBindings: bindings,
      mountClassification: devOnly ? 'development_only_source' : bindings.length ? 'route_source' : reachable.has(source) ? 'static_import_reachable' : 'no_static_import_path_found',
      mountEvidenceStatus: devOnly ? 'dev_only_source' : bindings.length || reachable.has(source) ? 'source_path_found' : 'unknown',
      runtimeAcceptance: 'awaiting_acceptance',
      visualAcceptance: 'awaiting_acceptance',
      nativeAcceptance: 'awaiting_acceptance',
    }
  })

  const componentImporters = new Map(sourceFiles
    .filter(source => source.startsWith('src/components/') && source.endsWith('.tsx'))
    .map(source => [source, new Set()]))
  const styleImporters = new Map()
  for (const edge of importEdges) {
    if (edge.resolved.startsWith('src/components/')) {
      const rows = componentImporters.get(edge.resolved) ?? new Set()
      rows.add(edge.importer)
      componentImporters.set(edge.resolved, rows)
    }
    if (/\.(?:css|scss)$/.test(edge.resolved)) {
      const rows = styleImporters.get(edge.resolved) ?? new Set()
      rows.add(edge.importer)
      styleImporters.set(edge.resolved, rows)
    }
  }
  const sharedComponents = [...componentImporters].sort(([a], [b]) => a.localeCompare(b)).map(([source, importers]) => ({
    sourceId: `component:${source}`,
    source,
    sourceDisposition: tracked.has(source) ? 'present' : 'broken',
    directImporters: [...importers].sort(),
    shared: importers.size > 1,
    importObserved: importers.size > 0,
    runtimeAcceptance: 'awaiting_acceptance',
    visualAcceptance: 'awaiting_acceptance',
    nativeAcceptance: 'awaiting_acceptance',
  }))
  const stylesheets = trackedPaths.filter((source) => /^src\/.*\.(?:css|scss)$/.test(source)).sort().map((source) => ({
    sourceId: `style:${source}`,
    source,
    sourceDisposition: 'present',
    directImporters: [...(styleImporters.get(source) ?? [])].sort(),
    staticImportObserved: styleImporters.has(source),
    runtimeAcceptance: 'awaiting_acceptance',
    visualAcceptance: 'awaiting_acceptance',
    nativeAcceptance: 'awaiting_acceptance',
  }))

  const featureSource = 'src/lib/featureFlags.ts'
  const featureText = read(featureSource)
  const featureKeys = [...featureText.matchAll(/^\s*key:\s*'([^']+)'/gm)].map((match) => match[1])
  const conditionalMounts = []
  const jsxConditionalMounts = []
  const featureCalls = /\b(?:useFeatureFlag|isFeatureEnabled)\(\s*['"]([^'"]+)['"]\s*\)/g
  for (const source of sourceFiles) {
    const text = read(source)
    for (const match of text.matchAll(featureCalls)) {
      conditionalMounts.push({ ...sourceRecord('feature-flag-use', source, lineAt(text, match.index), match[1]), flag: match[1], flagDefined: featureKeys.includes(match[1]) })
    }
    if (source === 'src/App.tsx') {
      for (const match of text.matchAll(/import\.meta\.env\.DEV/g)) {
        conditionalMounts.push({ ...sourceRecord('dev-gate', source, lineAt(text, match.index), 'development-only route/surface'), expression: 'import.meta.env.DEV' })
      }
    }
    for (const [index, snippet] of text.split('\n').entries()) {
      if (!/(?:&&|\?)\s*</.test(snippet)) continue
      const tag = snippet.match(/<([A-Z][A-Za-z0-9.]*)\b/)?.[1] ?? null
      jsxConditionalMounts.push({
        ...sourceRecord('jsx-conditional', source, index + 1, tag ?? 'unresolved-tag'),
        element: tag,
        expression: snippet.trim().slice(0, 220),
        evidenceKind: 'source-lexical JSX condition; runtime state is unverified',
      })
    }
  }
  const flags = featureKeys.map((key) => ({
    sourceId: `feature-flag:${key}`,
    key,
    source: featureSource,
    sourceDisposition: 'present',
    useSites: conditionalMounts.filter((row) => row.flag === key).map((row) => row.sourceId),
    runtimeAcceptance: 'awaiting_acceptance',
    visualAcceptance: 'awaiting_acceptance',
    nativeAcceptance: 'awaiting_acceptance',
  }))
  for (const row of conditionalMounts) {
    if (row.flag) row.sourceDisposition = row.flagDefined ? 'present' : 'broken'
  }

  const settingsFiles = screenPaths.filter((source) => source === 'src/screens/Settings.tsx' || source.startsWith('src/screens/settings/'))
  const preferenceRows = []
  const preferenceWrites = []
  const settingSections = new Set()
  for (const source of settingsFiles) {
    const text = read(source)
    for (const match of text.matchAll(/\browId:\s*['"]([^'"]+)['"]/g)) {
      preferenceRows.push({ ...sourceRecord('setting-control', source, lineAt(text, match.index), match[1]), rowId: match[1] })
    }
    for (const match of text.matchAll(/\bsetPref\s*\(\s*['"]([^'"]+)['"]/g)) {
      preferenceWrites.push({
        ...sourceRecord('settings-pref-write', source, lineAt(text, match.index), match[1]),
        preferenceField: match[1],
        persistedKeyExpression: "profileId === 'default' ? 'kinora.prefs.v2' : `kinora.prefs.v2.${profileId}`",
      })
    }
    for (const match of text.matchAll(/\bsection:\s*['"]([^'"]+)['"]/g)) settingSections.add(match[1])
  }
  const persistedKeySources = []
  const preferenceStorageFiles = [...new Set([
    'src/state/store.tsx', featureSource, 'src/lib/appearanceLooks.ts', 'src/lib/sidebarNavigation.ts', ...settingsFiles,
  ])].filter((source) => tracked.has(source))
  for (const source of preferenceStorageFiles) {
    const text = read(source)
    const storageLiteral = /(['"`])([^\n]*?kinora\.[^\n]*?)\1/g
    for (const match of text.matchAll(storageLiteral)) {
      persistedKeySources.push({
        ...sourceRecord('persisted-preference-key', source, lineAt(text, match.index), match[2]),
        keyExpression: match[2],
        keyKind: match[1] === '`' ? 'profile-or-runtime-template' : 'literal',
      })
    }
  }
  const nativeDependencies = [...imports.values()].flat().filter((edge) => /(?:^|\/)lib\/native$/.test(edge.specifier)).map((edge) => ({
    sourceId: `native-import:${edge.importer}:${edge.line}`,
    importer: edge.importer,
    line: edge.line,
    specifier: edge.specifier,
    resolved: edge.resolved,
    sourceDisposition: edge.resolved ? 'present' : 'broken',
    runtimeAcceptance: 'awaiting_acceptance',
    nativeAcceptance: 'awaiting_acceptance',
  }))
  const brokenImports = [...imports.values()].flat().filter((edge) => edge.specifier.startsWith('.') && !edge.resolved).map((edge) => ({
    sourceId: `broken-import:${edge.importer}:${edge.line}`,
    importer: edge.importer,
    line: edge.line,
    specifier: edge.specifier,
    sourceDisposition: 'broken',
    runtimeAcceptance: 'awaiting_acceptance',
    visualAcceptance: 'awaiting_acceptance',
    nativeAcceptance: 'awaiting_acceptance',
  }))

  return {
    schema: 'kinora-p01-production-inventory/v1',
    snapshot: { ...identity, applicationVersion: routeCensus.applicationVersion },
    routeOperator: p01RouteOperator,
    evidenceScope: 'Static source inventory only. No route mount, visual, native, device, or owner acceptance is inferred.',
    conditionalCoverage: 'Includes explicit useFeatureFlag and DEV gates plus line-local JSX &&/? conditions. Multiline and indirect state-driven mounts remain pending runtime/source-graph review.',
    acceptanceCriteria: [
      'Every tracked production screen and route is listed against this exact source snapshot.',
      'Conditional/flagged mounts, imported styles, shared component importers, Settings controls, and native API dependencies retain stable source IDs.',
      'Source dispositions describe only tracked-source presence, missing targets, duplicate route declarations, and broken route targets.',
      'Functional, visual, native, and owner acceptance remain separate and require exact-SHA evidence.',
    ],
    routeCounts: {
      declarations: routeCensus.routeDeclarationCount,
      production: routeCensus.productionScreenRouteCount,
      development: routeCensus.developmentRouteCount,
      redirect: routeCensus.redirectCount,
      fallback: routeCensus.fallbackCount,
    },
    routes: attachBlobs(routes),
    imports: attachBlobs(importEdges),
    modules: attachBlobs(sourceFiles.map(source => ({ source }))),
    screenModules: attachBlobs(screenModules),
    conditionalMounts: attachBlobs(conditionalMounts),
    jsxConditionalMounts: attachBlobs(jsxConditionalMounts),
    featureFlags: attachBlobs(flags),
    stylesheets: attachBlobs(stylesheets),
    sharedComponents: attachBlobs(sharedComponents),
    settings: {
      sourceFiles: settingsFiles,
      controlRows: attachBlobs(preferenceRows.map((row) => ({ ...row, persistenceMapping: 'not directly proven by rowId alone' }))),
      preferenceWrites: attachBlobs(preferenceWrites),
      sections: [...settingSections].sort(),
      persistedKeySources: attachBlobs(persistedKeySources),
      unmappedControlIds: preferenceRows.map((row) => row.sourceId),
    },
    nativeDependencies: attachBlobs(nativeDependencies),
    brokenImports: attachBlobs(brokenImports),
    runtimeOperators: {
      educationLanguage: {
        id: 'S02-#226',
        script: operator226,
        report: '226-education-language.json',
        routes: ['/education', '/language'],
        operatorAvailableInSnapshot: tracked.has(operator226),
        reportAvailableInWorkspace: existsSync(path.join(rootPath, '226-education-language.json')),
        disposition: tracked.has(operator226) ? 'separate-operator-present' : 'no-separate-operator-or-report; covered once by the general route witness',
      },
      generalRouteMount: {
        script: 'scripts/e2e/p01-production-route-mount.browser.mjs',
        plan: 'scripts/e2e/p01-production-route-mount.plan.json',
        routeCount: routes.filter((route) => route.kind !== 'development').length,
        scope: 'single exact-SHA Chromium traversal of all non-development route declarations plus seven nested Settings section cases and named local interactions',
      },
      remainingRoutes: 'The general witness covers Education and Language exactly once while no separate #226 operator/report is available in this snapshot.',
    },
  }
}

// The fast pre-install census has no npm prerequisites. The operator that
// joins the built preview also has Vite, so walk its real TS/JSX syntax here.
// Source ancestry gives candidates for review, never mounted-state receipts.
export async function buildSourceDetails(inventory, rootPath = root) {
  const { parseSync } = await import('vite')
  const controls = [], conditional = [], native = [], preferences = []
  const modules = new Map(inventory.modules.map(row => [row.source, row]))
  const routes = new Map()
  const edges = new Map()
  for (const { importer, resolved } of inventory.imports) {
    if (!edges.has(importer)) edges.set(importer, [])
    edges.get(importer).push(resolved)
  }
  for (const route of inventory.routes.filter(row => row.kind === 'production' && row.source)) {
    const pending = new Set([route.source])
    for (const source of pending) {
      if (!routes.has(source)) routes.set(source, [])
      routes.get(source).push(route.path)
      for (const next of edges.get(source) ?? []) if (modules.has(next)) pending.add(next)
    }
  }
  for (const [source, { sourceBlob }] of modules) {
    const text = readFileSync(path.join(rootPath, source), 'utf8')
    // Reject a changed preimage between census and parsing. Project source
    // files are UTF-8 with LF endings, as required by .gitattributes.
    const actualBlob = createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest('hex')
    assert.equal(actualBlob, sourceBlob, `Source changed during inventory: ${source}`)
    const syntax = parseSync(source, text)
    assert.equal(syntax.errors.length, 0, `Cannot inventory invalid syntax in ${source}`)
    const excerpt = node => text.slice(node.start, node.end).replace(/\s+/g, ' ').slice(0, 200)
    const lineStarts = [0]
    for (const match of text.matchAll(/\n/g)) lineStarts.push(match.index + 1)
    function record(node, kind, context) {
      let low = 0, high = lineStarts.length
      while (low + 1 < high) {
        const mid = (low + high) >>> 1
        if (lineStarts[mid] <= node.start) low = mid
        else high = mid
      }
      const column = node.start - lineStarts[low] + 1
      return { ...sourceRecord(kind, source, low + 1, String(column)), column, sourceBlob,
        owner: context.owner, routes: routes.get(source) ?? [], condition: context.condition }
    }
    function visit(node, context) {
      if (!node?.type) return
      const { type } = node
      if (type === 'FunctionDeclaration' || type === 'FunctionExpression' || type === 'ArrowFunctionExpression') {
        context = { ...context, owner: node.id?.name ?? context.binding ?? context.owner, binding: null }
      }
      if (type === 'VariableDeclarator') context = { ...context, binding: node.id?.name }
      if (type === 'CallExpression') {
        const fn = node.callee.name ?? node.callee.property?.name
        const arg = node.arguments[0]
        const literal = typeof arg?.value === 'string' ? arg.value : null
        if (fn === 'createPortal') context = { ...context, portal: true }
        if (fn === 'invoke' && source === 'src/lib/native.ts') {
          native.push({ ...record(node, 'bridge-call', context), command: literal, dynamic: literal === null })
        }
        if (fn === 'setPref') preferences.push({ ...record(node, 'preference', context), key: literal, dynamic: literal === null })
      }
      if (type === 'JSXOpeningElement') {
        const element = excerpt(node.name)
        const attrs = new Map(node.attributes.filter(a => a.type === 'JSXAttribute').map(a => [a.name.name, a.value]))
        const handler = ['onClick', 'onChange', 'onSelect', 'onSubmit', 'onPress'].find(key => attrs.has(key))
        if (handler || ['button', 'a', 'input', 'select', 'textarea', 'Link', 'NavLink', 'Switch'].includes(element)) {
          const value = attrs.get(handler)?.expression
          const to = attrs.get('to') ?? attrs.get('href')
          controls.push({ ...record(node, 'control', context), element,
            handler: value?.type === 'Identifier' ? value.name : handler ? 'inline_or_expression' : null,
            event: handler ?? null, id: attrs.get('id')?.value ?? null,
            destination: typeof to?.value === 'string' && to.value.startsWith('/') ? to.value : null,
            disabledWhen: attrs.has('disabled') ? (attrs.get('disabled') ? excerpt(attrs.get('disabled')) : 'true') : null })
        }
        if (context.condition && /^[A-Z]/.test(element)) {
          conditional.push({ ...record(node, 'mount', context), element, portal: context.portal })
        }
      }
      for (const [key, child] of Object.entries(node)) {
        if (!child || typeof child !== 'object') continue
        let branch = context
        if (type === 'LogicalExpression' && key === 'right') {
          branch = { ...context, condition: `${excerpt(node.left)} ${node.operator}` }
        } else if ((type === 'ConditionalExpression' || type === 'IfStatement') && (key === 'consequent' || key === 'alternate')) {
          branch = { ...context, condition: (key === 'alternate' ? 'else ' : '') + excerpt(node.test) }
        }
        if (Array.isArray(child)) for (const item of child) visit(item, branch)
        else visit(child, branch)
      }
    }
    visit(syntax.program, { owner: null, condition: null, portal: false })
  }
  return { scope: 'Static syntax only. Routes are possible import ancestors including type imports, not runtime reachability. Indirect handlers, renderer ownership and native outcomes require separate proof.',
    controls, conditional, native, preferences }
}

export { merge226Evidence }

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const inventory = buildProductionInventory()
  const reportIndex = process.argv.indexOf('--226-report')
  const report = reportIndex >= 0 ? JSON.parse(readFileSync(process.argv[reportIndex + 1], 'utf8')) : null
  const mountIndex = process.argv.indexOf('--route-mount-report')
  const mountReport = mountIndex >= 0 ? JSON.parse(readFileSync(process.argv[mountIndex + 1], 'utf8')) : null
  if (mountReport || process.argv.includes('--source-details')) inventory.sourceDetails = await buildSourceDetails(inventory)
  const mounted = mergeRouteMountEvidence(inventory, mountReport, report)
  inventory.routes = inventory.routes.map((route) => ({
    ...route,
    runtimeEvidence: mounted.evidence[route.path] ?? route.runtimeEvidence,
  }))
  inventory.runtimeMerge = { expectedGeneralRouteCount: mounted.expectedRouteCount, lessonOwnedBy226: mounted.lessonOwnedBy226, duplicateVisitPaths: mounted.duplicateVisitPaths }
  process.stdout.write(`${JSON.stringify(inventory, null, 2)}\n`)
}
