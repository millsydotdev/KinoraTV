import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { plan, verifyReport } from './frontend-test-plan.mjs'

const root = path.resolve('fixture-root')
const heavy = 'src/screens/GuideFlows.test.tsx'
const regular = 'src/lib/example.test.ts'
const listing = [regular, heavy].map((file) => ({ file: path.join(root, file) }))
const report = () => ({
  success: true,
  numTotalTests: 2,
  testResults: [regular, heavy].map((file) => ({
    name: path.join(root, file), status: 'passed',
    assertionResults: [{ status: 'passed' }],
  })),
})

test('all discovered files are partitioned once, with contention-prone files serial', () => {
  const result = plan(root, listing)
  assert.deepEqual(result.files, [regular, heavy])
  assert.deepEqual(result.groups, [
    { name: 'timing-sensitive-01', workers: 1, files: [heavy] },
    { name: 'remaining', workers: 2, files: [regular] },
  ])
  assert.throws(() => plan(root, [...listing, listing[0]]), /Duplicate/)
  assert.throws(() => plan(root, [{ file: '../outside.test.ts' }]), /escapes/)
  assert.throws(() => plan(root, listing, 4), /workers/)
})

test('report must contain exactly the expected nonempty assertion inventory', () => {
  assert.deepEqual(verifyReport(root, [regular, heavy], report()), {
    accepted: true, counts: { passed: 2, failed: 0, skipped: 0, todo: 0, pending: 0 },
  })
  const missing = report()
  missing.testResults.pop()
  assert.throws(() => verifyReport(root, [regular, heavy], missing), /exact planned/)
  const empty = report()
  empty.testResults[0].assertionResults = []
  assert.throws(() => verifyReport(root, [regular, heavy], empty), /No executed assertions/)
  const duplicate = report()
  duplicate.testResults.push(duplicate.testResults[0])
  assert.throws(() => verifyReport(root, [regular, heavy], duplicate), /Duplicate/)
  const wrongCount = report()
  wrongCount.numTotalTests = 3
  assert.throws(() => verifyReport(root, [regular, heavy], wrongCount), /disagrees/)
})

test('even a green Vitest summary does not accept skipped, pending, todo or failed assertions', () => {
  for (const status of ['skipped', 'pending', 'todo', 'failed']) {
    const incomplete = report()
    incomplete.testResults[0].assertionResults[0].status = status
    assert.equal(verifyReport(root, [regular, heavy], incomplete).accepted, false, status)
  }
})

test('observed contention-sensitive screen suites are serialized without omitting any file', () => {
  const sensitive = [
    'src/screens/DvrCatchup.test.tsx',
    'src/screens/GenreDiscovery.test.tsx',
    'src/screens/LocalMediaOnboarding.test.tsx',
    'src/screens/InternationalDiscovery.test.tsx',
    'src/screens/SmartTvCorrectionsRegression.test.tsx',
    'src/screens/GateD9Virtualization.test.tsx',
  ].sort()
  const result = plan(root, [...sensitive, regular].map(file => ({file: path.join(root, file)})))
  assert.deepEqual(result.groups, [
    ...sensitive.map((file, index) => ({name: `timing-sensitive-${String(index + 1).padStart(2, '0')}`, workers: 1, files: [file]})),
    {name: 'remaining', workers: 2, files: [regular]},
  ])
  assert.equal(result.files.length, sensitive.length + 1)
  assert.deepEqual(plan(root, [regular, ...sensitive.slice().reverse()].map(file => ({file: path.join(root, file)}))), result)
  assert.equal(new Set(result.groups.map(group => group.name)).size, result.groups.length)
  assert.deepEqual(result.groups.flatMap(group => group.files).sort(), result.files)
})

test('ordinary frontend plans the exact Node suite inventory once, including Reader focus and Notice gesture, outside Vitest discovery', () => {
  const nodeSuites = [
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
  ].sort()
  const result = plan(root, listing)
  assert.deepEqual(result.nodeSuiteFiles, nodeSuites)
  for (const file of nodeSuites) {
    assert.ok(!result.groups.some(group => group.files.includes(file)), file)
    assert.throws(() => plan(root, [...listing, { file }]), /Node-only suite unexpectedly discovered/)
  }
})
