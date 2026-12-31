export const FULL_RESOURCE_FLOOR = Object.freeze({
  freeDiskBytes: 12 * 1024 ** 3,
  availableMemoryBytes: 8 * 1024 ** 3,
  cpuCount: 4,
  ioBytesPerSecond: 8 * 1024 ** 2,
})

export const HOSTED_ONLY_GATES = Object.freeze([
  'GitHub secret scanning and CodeQL',
  'Docker Buildx/Trivy image validation and GHCR workflow behavior',
  'Android TV and Android Remote build/signing/metadata matrices',
  'Linux package and multi-platform release builds',
  'release, staging, store, and publication workflows',
  'physical-device, assistive-technology, and audible-output acceptance',
])

export function parseLocalCiArgs(args) {
  if (args.length === 0 || args[0] === '--help' || args[0] === '-h') {
    return { mode: 'help' }
  }
  if (args.length === 1 && ['fast', 'full', '--check-resources'].includes(args[0])) {
    return { mode: args[0] === '--check-resources' ? 'resources' : args[0] }
  }
  throw new Error('Usage: node scripts/local-ci.mjs [fast|full|--check-resources]')
}

export function validateNodeRuntime(version, npmVersion) {
  const node = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version ?? '')
  const npm = /^(\d+)\.(\d+)\.(\d+)/.exec(npmVersion ?? '')
  const failures = []
  if (!node || Number(node[1]) !== 22) failures.push('Node.js 22 is required for CI parity')
  if (!npm || Number(npm[1]) < 10) failures.push('npm 10 or newer is required')
  return failures
}

export function validateResourceBudget(resources, floor = FULL_RESOURCE_FLOOR) {
  const failures = []
  if (!Number.isFinite(resources.freeDiskBytes) || resources.freeDiskBytes < floor.freeDiskBytes) {
    failures.push(`free disk below ${floor.freeDiskBytes} bytes`)
  }
  if (!Number.isFinite(resources.availableMemoryBytes) || resources.availableMemoryBytes < floor.availableMemoryBytes) {
    failures.push(`available memory below ${floor.availableMemoryBytes} bytes`)
  }
  if (resources.evidenceFreeDiskBytes !== undefined && resources.evidenceFreeDiskBytes < floor.freeDiskBytes) {
    failures.push(`evidence disk below ${floor.freeDiskBytes} bytes`)
  }
  if (!Number.isInteger(resources.cpuCount) || resources.cpuCount < floor.cpuCount) {
    failures.push(`CPU count below ${floor.cpuCount}`)
  }
  if (resources.ioBytesPerSecond !== undefined &&
      (!Number.isFinite(resources.ioBytesPerSecond) || resources.ioBytesPerSecond < floor.ioBytesPerSecond)) {
    failures.push(`scratch I/O below ${floor.ioBytesPerSecond} bytes per second`)
  }
  return failures
}

export function effectiveAvailableMemory(hostAvailable, cgroupLimit, cgroupCurrent) {
  if (!Number.isFinite(hostAvailable) || hostAvailable < 0) return 0
  if (!Number.isFinite(cgroupLimit) || cgroupLimit <= 0 || !Number.isFinite(cgroupCurrent) || cgroupCurrent < 0) return hostAvailable
  return Math.min(hostAvailable, Math.max(0, cgroupLimit - cgroupCurrent))
}

export function effectiveCpuCount(hostCount, quota, period) {
  if (!Number.isInteger(hostCount) || hostCount < 1) return 0
  if (!Number.isFinite(quota) || quota <= 0 || !Number.isFinite(period) || period <= 0) return hostCount
  return Math.min(hostCount, Math.floor(quota / period))
}

export function validateGateRecords(required, records) {
  const failures = []
  for (const name of required) {
    const matching = records.filter((record) => record.name === name)
    if (matching.length !== 1) {
      failures.push(`${name}: expected exactly one recorded result, got ${matching.length}`)
      continue
    }
    if (matching[0].status !== 'PASS') failures.push(`${name}: ${matching[0].status ?? 'UNKNOWN'}`)
  }
  for (const record of records) {
    if (!required.includes(record.name)) failures.push(`${record.name}: unplanned gate result`)
  }
  return failures
}

export function validatePlaywrightManifest(manifest, expectedVersion = '1.55.0') {
  if (!manifest || manifest.version !== expectedVersion) {
    throw new Error(`The pre-provisioned Playwright package must be exactly ${expectedVersion}`)
  }
}

export function compareInstalledLock(lock, installed) {
  const failures = []
  if (!lock || !installed || lock.lockfileVersion !== installed.lockfileVersion) {
    failures.push('package-lock and node_modules hidden lock versions differ')
    return failures
  }
  const expected = lock.packages ?? {}
  const actual = installed.packages ?? {}
  for (const [location, locked] of Object.entries(expected)) {
    if (location === '') continue
    const materialized = actual[location]
    if (!materialized) {
      if (!locked.optional) failures.push(`${location}: required locked package is absent`)
      continue
    }
    for (const field of ['version', 'resolved', 'integrity']) {
      if ((locked[field] ?? null) !== (materialized[field] ?? null)) {
        failures.push(`${location}: installed ${field} differs from package-lock`)
      }
    }
  }
  for (const location of Object.keys(actual)) {
    if (location && !Object.hasOwn(expected, location)) failures.push(`${location}: installed package is absent from package-lock`)
  }
  return failures
}
