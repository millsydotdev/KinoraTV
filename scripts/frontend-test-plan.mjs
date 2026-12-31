// Exact full-inventory partition and reporter verification. No timeout/retry changes.
import path from 'node:path'

// Exact Node-only inventory carried by the ordinary frontend suite.
export const NODE_SUITE_FILES = Object.freeze([
  'scripts/material-role-register.node-test.mjs',
  'scripts/colour-classifier.node-test.mjs',
  'scripts/generate-changelog.node-test.cjs',
  'scripts/draft-changelog.node-test.cjs',
  'scripts/android-update-verifier.node-test.cjs',
  'scripts/operator-preflight.node-test.mjs',
  'scripts/native-smoke/control-readiness.test.mjs',
  'scripts/staging-artifacts.node-test.cjs',
  'scripts/generate-sbom.node-test.cjs',
  'scripts/native-smoke/bundle-lane-049-identity.test.mjs',
  'scripts/e2e/fixtures/reader-focus-observer.test.mjs',
  'scripts/e2e/player-control-hub-safe-area.node-test.cjs',
  'scripts/local-ci.node-test.mjs',
  'scripts/e2e/overlay-204-notice-gesture.test.mjs',
  'scripts/e2e/overlay-204-serialization.test.mjs',
])

export const SERIAL_FILES = Object.freeze([
  'src/screens/Setup.test.tsx',
  'src/screens/GuideFlows.test.tsx',
  'src/screens/XtreamMoviesSeries.test.tsx',
  'src/components/DownloadsModal.test.tsx',
  'src/screens/SettingsHonesty.test.tsx',
  'src/screens/HomeRedesignLayout.test.tsx',
  'src/screens/BooksOpdsFlow.test.tsx',
  'src/screens/HomeXtreamVisibility.test.tsx',
  'src/screens/MediaCategoryScreens.test.tsx',
  'src/screens/SearchMusicQueue.test.tsx',
  'src/components/GenreArtworkSettings.reset.test.tsx',
  'src/lib/release-pipeline.test.ts',
  // Full integration DOM renders observed exceeding 5s while competing
  // with another worker. Preserve original timeouts and execute each once.
  'src/screens/DvrCatchup.test.tsx',
  'src/screens/GenreDiscovery.test.tsx',
  'src/screens/LocalMediaOnboarding.test.tsx',
  // Full real directory/filter integration timed out with two competing workers;
  // exact isolated file passed all four unchanged tests.
  'src/screens/InternationalDiscovery.test.tsx',
  'src/screens/SmartTvCorrectionsRegression.test.tsx',
  // High-scale Guide suite asserts wall-clock mount performance. Isolate it
  // from other workers rather than changing any measured threshold.
  'src/screens/GateD9Virtualization.test.tsx',
])

export function normalizeFile(root, file) {
  if (typeof file !== 'string' || !file) throw new Error('Missing test file path')
  const relative = path.relative(root, path.resolve(root, file)).split(path.sep).join('/')
  if (!relative || relative.startsWith('../') || path.isAbsolute(relative)) {
    throw new Error('Test file escapes project root')
  }
  return relative
}

function unique(files, label) {
  if (new Set(files).size !== files.length) throw new Error(`Duplicate files in ${label}`)
  if (!files.length) throw new Error(`No files in ${label}`)
  return [...files].sort()
}

export function plan(root, listing, workers = 2) {
  if (!Number.isInteger(workers) || workers < 1 || workers > 2) {
    throw new Error('Frontend test workers must be 1 or 2')
  }
  const files = unique(listing.map((item) => normalizeFile(root, item.file)), 'Vitest discovery')
  const nodeSuiteFiles = unique(NODE_SUITE_FILES, 'Node suite inventory')
  const nodeSuiteSet = new Set(nodeSuiteFiles)
  if (files.some((file) => nodeSuiteSet.has(file))) {
    throw new Error('Node-only suite unexpectedly discovered by Vitest')
  }
  const critical = new Set(SERIAL_FILES)
  const serial = files.filter((file) => critical.has(file))
  const regular = files.filter((file) => !critical.has(file))
  const groups = [
    // Keep each timing-sensitive file in its own Vitest invocation, rather
    // than sharing a long-lived runner/transform context across heavy suites.
    ...serial.map((file, index) => ({ name: `timing-sensitive-${String(index + 1).padStart(2, '0')}`, workers: 1, files: [file] })),
    ...(regular.length ? [{ name: 'remaining', workers, files: regular }] : []),
  ]
  const union = unique(groups.flatMap((group) => group.files), 'test partition')
  if (JSON.stringify(union) !== JSON.stringify(files)) throw new Error('Test partition is incomplete')
  return { files, groups, nodeSuiteFiles }
}

export function verifyReport(root, expected, report) {
  if (!Array.isArray(report.testResults)) throw new Error('Vitest JSON result missing testResults')
  const files = unique(report.testResults.map((result) => normalizeFile(root, result.name)), 'Vitest report')
  if (JSON.stringify(files) !== JSON.stringify([...expected].sort())) {
    throw new Error('Vitest report does not match the exact planned file inventory')
  }
  const counts = { passed: 0, failed: 0, skipped: 0, todo: 0, pending: 0 }
  for (const result of report.testResults) {
    if (!Array.isArray(result.assertionResults) || result.assertionResults.length === 0) {
      throw new Error(`No executed assertions reported for ${normalizeFile(root, result.name)}`)
    }
    for (const assertion of result.assertionResults) {
      if (!Object.hasOwn(counts, assertion.status)) throw new Error('Unknown assertion status')
      counts[assertion.status] += 1
    }
    if (result.status !== 'passed' && result.status !== 'failed') throw new Error('Unknown file status')
  }
  if (Object.values(counts).reduce((sum, count) => sum + count, 0) !== report.numTotalTests) {
    throw new Error('Vitest assertion inventory disagrees with reported total')
  }
  return {
    counts,
    accepted: report.success === true && report.testResults.every((result) => result.status === 'passed')
      && counts.failed === 0 && counts.skipped === 0 && counts.todo === 0 && counts.pending === 0,
  }
}
