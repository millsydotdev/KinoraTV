import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FULL_RESOURCE_FLOOR, HOSTED_ONLY_GATES, compareInstalledLock, parseLocalCiArgs,
  effectiveAvailableMemory, effectiveCpuCount,
  validateGateRecords, validateNodeRuntime, validatePlaywrightManifest,
  validateResourceBudget,
} from './local-ci-policy.mjs'

test('full runner CLI accepts only the documented modes', () => {
  assert.deepEqual(parseLocalCiArgs(['fast']), { mode: 'fast' })
  assert.deepEqual(parseLocalCiArgs(['full']), { mode: 'full' })
  assert.deepEqual(parseLocalCiArgs(['--check-resources']), { mode: 'resources' })
  assert.equal(parseLocalCiArgs([]).mode, 'help')
  assert.throws(() => parseLocalCiArgs(['--skip-browser']), /Usage:/)
})

test('runtime versions fail closed below the supported Node and npm engines', () => {
  assert.deepEqual(validateNodeRuntime('v22.24.0', '10.9.9'), [])
  assert.match(validateNodeRuntime('v20.19.0', '10.9.9')[0], /Node\.js 22/)
  assert.match(validateNodeRuntime('v24.22.3', '11.19.1')[0], /Node\.js 22/)
  assert.match(validateNodeRuntime('v22.24.0', '9.9.0')[0], /npm 10/)
})

test('resource guard refuses low disk, memory, CPU, and scratch I/O', () => {
  const enough = { freeDiskBytes: 16 * 1024 ** 3, availableMemoryBytes: 12 * 1024 ** 3, cpuCount: 8, ioBytesPerSecond: 20 * 1024 ** 2 }
  assert.deepEqual(validateResourceBudget(enough), [])
  assert.equal(validateResourceBudget(enough).length, 0)
  const low = { freeDiskBytes: 1, availableMemoryBytes: 1, cpuCount: 1, ioBytesPerSecond: 1 }
  assert.equal(validateResourceBudget(low).length, 4)
  assert.ok(FULL_RESOURCE_FLOOR.freeDiskBytes >= 12 * 1024 ** 3)
})

test('a missing, duplicate, failed, or unknown gate cannot qualify', () => {
  const expected = ['unit', 'browser', 'native']
  assert.deepEqual(validateGateRecords(expected, expected.map((name) => ({ name, status: 'PASS' }))), [])
  assert.match(validateGateRecords(expected, [{ name: 'unit', status: 'PASS' }]).join('\n'), /browser: expected exactly one/)
  assert.match(validateGateRecords(expected, [...expected.map((name) => ({ name, status: 'PASS' })), { name: 'browser', status: 'PASS' }]).join('\n'), /expected exactly one/)
  assert.match(validateGateRecords(expected, expected.map((name) => ({ name, status: name === 'native' ? 'NOT_RUN' : 'PASS' }))).join('\n'), /native: NOT_RUN/)
  assert.match(validateGateRecords(expected, [...expected.map((name) => ({ name, status: 'PASS' })), { name: 'extra', status: 'PASS' }]).join('\n'), /unplanned gate/)
})

test('browser runtime requires the exact pre-provisioned Playwright version', () => {
  assert.doesNotThrow(() => validatePlaywrightManifest({ version: '1.55.0' }))
  assert.throws(() => validatePlaywrightManifest({ version: '1.56.0' }), /exactly 1\.55\.0/)
  assert.ok(HOSTED_ONLY_GATES.some((gate) => gate.includes('Android')))
})

test('installed npm snapshot must match lock versions, integrities, and paths', () => {
  const lock = { lockfileVersion: 3, packages: {
    '': {},
    'node_modules/a': { version: '1.2.3', resolved: 'https://registry.example/a.tgz', integrity: 'sha512-good' },
    'node_modules/optional-platform': { version: '2.0.0', optional: true },
  } }
  const installed = { lockfileVersion: 3, packages: {
    'node_modules/a': { version: '1.2.3', resolved: 'https://registry.example/a.tgz', integrity: 'sha512-good' },
  } }
  assert.deepEqual(compareInstalledLock(lock, installed), [])
  assert.match(compareInstalledLock(lock, { ...installed, packages: {
    'node_modules/a': { version: '1.2.4', resolved: 'https://registry.example/a.tgz', integrity: 'sha512-good' },
  } }).join('\n'), /version differs/)
  assert.match(compareInstalledLock(lock, { ...installed, packages: {
    'node_modules/a': { ...installed.packages['node_modules/a'], integrity: 'sha512-wrong' },
  } }).join('\n'), /integrity differs/)
  assert.match(compareInstalledLock(lock, { ...installed, packages: {
    ...installed.packages,
    'node_modules/extraneous': { version: '9.0.0' },
  } }).join('\n'), /absent from package-lock/)
  assert.equal(FULL_RESOURCE_FLOOR.cpuCount, 4)
})

test('resource budget respects container memory, CPU quota, and separate evidence storage', () => {
  assert.equal(effectiveAvailableMemory(16 * 1024 ** 3, 10 * 1024 ** 3, 4 * 1024 ** 3), 6 * 1024 ** 3)
  assert.equal(effectiveAvailableMemory(16, Number.NaN, Number.NaN), 16)
  assert.equal(effectiveCpuCount(8, 5_000, 1_000), 5)
  assert.equal(effectiveCpuCount(8, 15_000, 1_000), 8)
  assert.match(validateResourceBudget({
    freeDiskBytes: 20 * 1024 ** 3,
    evidenceFreeDiskBytes: 2 * 1024 ** 3,
    availableMemoryBytes: 20 * 1024 ** 3,
    cpuCount: 8,
  }).join('\n'), /evidence disk/)
})

test('FFmpeg version probe uses its single-hyphen option', async () => {
  const { readFileSync } = await import('node:fs')
  const source = readFileSync(new URL('./local-ci.mjs', import.meta.url), 'utf8')
  assert.ok(source.includes("ffmpeg: toolVersion('ffmpeg', ['-version'])"))
})
