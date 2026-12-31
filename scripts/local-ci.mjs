#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import {
  closeSync, existsSync, fstatSync, fsyncSync, mkdirSync, mkdtempSync,
  accessSync, chmodSync, openSync, readFileSync, realpathSync, rmSync, statfsSync,
  writeFileSync, writeSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  HOSTED_ONLY_GATES, parseLocalCiArgs,
  compareInstalledLock, effectiveAvailableMemory, effectiveCpuCount,
  validateGateRecords, validateNodeRuntime, validatePlaywrightManifest,
  validateResourceBudget,
} from './local-ci-policy.mjs'

const ROOT = realpathSync(fileURLToPath(new URL('../', import.meta.url)))
const GIB = 1024 ** 3
const REQUIRED_GATES = Object.freeze([
  'locked npm dependency graph',
  'existing complete ci-local command chain',
  'real Chromium visual operators',
  'P01 production route mount operator',
  'Linux fixture-only native runtime operator',
])

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    env: options.env ?? process.env,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    timeout: options.timeout ?? 15_000,
    stdio: options.input === undefined ? ['ignore', 'pipe', 'pipe'] : ['pipe', 'pipe', 'pipe'],
    input: options.input,
  })
  return {
    status: result.status,
    signal: result.signal ?? null,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error?.message ?? null,
  }
}

function git(args) {
  const result = run('git', args)
  if (result.status !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr.trim()}`)
  return result.stdout.trim()
}

function availableMemory() {
  let host = os.freemem()
  try {
    const text = readFileSync('/proc/meminfo', 'utf8')
    const match = /^MemAvailable:\s+(\d+) kB$/m.exec(text)
    if (match) host = Number(match[1]) * 1024
  } catch {}
  let limit = Number.NaN
  let current = Number.NaN
  try {
    const rawLimit = readFileSync('/sys/fs/cgroup/memory.max', 'utf8').trim()
    if (rawLimit !== 'max') limit = Number(rawLimit)
    current = Number(readFileSync('/sys/fs/cgroup/memory.current', 'utf8').trim())
  } catch {
    try {
      limit = Number(readFileSync('/sys/fs/cgroup/memory/memory.limit_in_bytes', 'utf8').trim())
      current = Number(readFileSync('/sys/fs/cgroup/memory/memory.usage_in_bytes', 'utf8').trim())
    } catch {}
  }
  return effectiveAvailableMemory(host, limit, current)
}

function availableCpus() {
  const host = os.availableParallelism?.() ?? os.cpus().length
  try {
    const [quotaText, periodText] = readFileSync('/sys/fs/cgroup/cpu.max', 'utf8').trim().split(/\s+/)
    if (quotaText !== 'max') return effectiveCpuCount(host, Number(quotaText), Number(periodText))
  } catch {
    try {
      const quota = Number(readFileSync('/sys/fs/cgroup/cpu/cpu.cfs_quota_us', 'utf8').trim())
      const period = Number(readFileSync('/sys/fs/cgroup/cpu/cpu.cfs_period_us', 'utf8').trim())
      if (quota > 0) return effectiveCpuCount(host, quota, period)
    } catch {}
  }
  return host
}

function measureIo(directory) {
  const target = path.join(directory, `.io-probe-${process.pid}-${randomUUID()}`)
  const bytes = Buffer.alloc(8 * 1024 ** 2, 0x5a)
  const start = process.hrtime.bigint()
  let fd
  try {
    fd = openSync(target, 'wx', 0o600)
    let offset = 0
    while (offset < bytes.length) offset += writeSync(fd, bytes, offset, bytes.length - offset, offset)
    fsyncSync(fd)
    closeSync(fd)
    fd = undefined
    const elapsedSeconds = Number(process.hrtime.bigint() - start) / 1e9
    return bytes.length / Math.max(elapsedSeconds, 0.001)
  } finally {
    if (fd !== undefined) closeSync(fd)
    rmSync(target, { force: true })
  }
}

function resources(includeIo = false, evidenceRoot = os.tmpdir()) {
  const stat = statfsSync(ROOT)
  const evidenceStat = statfsSync(evidenceRoot)
  const values = {
    freeDiskBytes: stat.bavail * stat.bsize,
    evidenceFreeDiskBytes: evidenceStat.bavail * evidenceStat.bsize,
    availableMemoryBytes: availableMemory(),
    cpuCount: availableCpus(),
    loadAverage1m: os.loadavg()[0],
  }
  if (includeIo) values.ioBytesPerSecond = measureIo(evidenceRoot)
  return values
}

function checkResources(includeIo = false, evidenceRoot = os.tmpdir()) {
  const values = resources(includeIo, evidenceRoot)
  const failures = validateResourceBudget(values)
  if (failures.length) throw new Error(`Resource floor failed: ${failures.join('; ')}`)
  if (values.loadAverage1m > values.cpuCount * 1.5) {
    throw new Error(`Host load average ${values.loadAverage1m.toFixed(2)} exceeds ${values.cpuCount} CPUs × 1.5`)
  }
  return values
}

function requireCleanCommittedCandidate() {
  const status = git(['status', '--porcelain=v1', '--untracked-files=all'])
  if (status) throw new Error('Full qualification requires an exact clean committed candidate; working-tree/index/untracked files are present')
  return {
    head: git(['rev-parse', 'HEAD']),
    tree: git(['rev-parse', 'HEAD^{tree}']),
    status: 'clean',
  }
}

function createEvidenceRoot() {
  const requested = process.env.KINORA_LOCAL_CI_EVIDENCE_PARENT
  const parent = requested ? path.resolve(requested) : path.join(os.tmpdir(), 'kinora-local-ci')
  mkdirSync(parent, { recursive: true, mode: 0o700 })
  const realParent = realpathSync(parent)
  const relative = path.relative(ROOT, realParent)
  if (!relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`))) {
    throw new Error('Qualification evidence must be stored outside the checkout')
  }
  const parentFd = openSync(realParent, 'r')
  const stat = fstatSync(parentFd)
  closeSync(parentFd)
  if (process.platform !== 'win32' && stat.uid !== process.getuid()) throw new Error('Evidence parent must be owned by the current user')
  if (process.platform !== 'win32' && (stat.mode & 0o077) !== 0) throw new Error('Evidence parent must be owner-private (mode 0700 or stricter)')
  const destination = mkdtempSync(path.join(realParent, 'run-'))
  if (process.platform !== 'win32') chmodSync(destination, 0o700)
  return destination
}

function acquireHeavyLock() {
  const lockPath = '/tmp/kinora-local-ci-full.lock'
  let fd
  try {
    fd = openSync(lockPath, 'wx', 0o600)
    writeSync(fd, `${JSON.stringify({ pid: process.pid, host: os.hostname(), root: ROOT, startedAt: new Date().toISOString() })}\n`)
    fsyncSync(fd)
  } catch (error) {
    if (fd !== undefined) closeSync(fd)
    if (error?.code === 'EEXIST') throw new Error(`Another full Kinora qualification owns ${lockPath}; inspect it and wait, do not remove it automatically`)
    rmSync(lockPath, { force: true })
    throw error
  }
  return () => {
    closeSync(fd)
    rmSync(lockPath, { force: false })
  }
}

function toolVersion(command, args = ['--version']) {
  const result = run(command, args)
  if (result.status !== 0) throw new Error(`${command} is unavailable: ${result.stderr.trim() || result.error || `exit ${result.status}`}`)
  return (result.stdout || result.stderr).trim().split('\n')[0]
}

function verifyFullPrerequisites() {
  const node = toolVersion(process.execPath)
  const npm = toolVersion('npm')
  const runtimeFailures = validateNodeRuntime(node.replace(/^Node\.js\s+/i, '').replace(/^v/, 'v'), npm.replace(/^npm\s+/i, ''))
  if (runtimeFailures.length) throw new Error(runtimeFailures.join('; '))
  if (process.platform !== 'linux') throw new Error('Full local parity currently requires a qualified Linux runner')
  const chromium = process.env.KINORA_CHROMIUM
  const playwrightManifest = process.env.PW_REQUIRE
  const nativeDriver = process.env.KINORA_NATIVE_DRIVER_BIN
  if (!chromium || !path.isAbsolute(chromium) || !existsSync(chromium)) throw new Error('Set KINORA_CHROMIUM to an existing qualified Chromium executable; no browser is installed here')
  if (!playwrightManifest || !path.isAbsolute(playwrightManifest) || !existsSync(playwrightManifest)) throw new Error('Set PW_REQUIRE to an existing pre-provisioned Playwright package manifest; no package is installed here')
  const wrapperManifest = JSON.parse(readFileSync(playwrightManifest, 'utf8'))
  if (wrapperManifest.private !== true) throw new Error('PW_REQUIRE must name the private pre-provisioned Playwright package root manifest')
  const actualPlaywrightManifest = path.join(path.dirname(playwrightManifest), 'node_modules', 'playwright-core', 'package.json')
  if (!existsSync(actualPlaywrightManifest)) throw new Error('PW_REQUIRE does not resolve to a pre-provisioned playwright-core package')
  validatePlaywrightManifest(JSON.parse(readFileSync(actualPlaywrightManifest, 'utf8')))
  if (!nativeDriver || !path.isAbsolute(nativeDriver) || !existsSync(nativeDriver)) throw new Error('Set KINORA_NATIVE_DRIVER_BIN to the existing qualified tauri-driver executable')
  try { accessSync(nativeDriver, 1) } catch { throw new Error('KINORA_NATIVE_DRIVER_BIN is not executable') }
  if (process.env.KINORA_DISPOSABLE_NATIVE_RUNNER !== '1') throw new Error('Set KINORA_DISPOSABLE_NATIVE_RUNNER=1 only on a dedicated disposable native runner')
  const needed = ['ffmpeg', 'ffprobe', 'cargo', 'rustc', 'sudo', 'unshare', 'ip', 'setpriv', 'timeout', 'dbus-run-session', 'xvfb-run', 'xauth', 'WebKitWebDriver', 'gst-inspect-1.0', 'gst-launch-1.0', 'pulseaudio', 'pactl', 'dpkg-query']
  const missing = needed.filter((tool) => run('bash', ['-lc', `command -v ${tool}`]).status !== 0)
  if (missing.length) throw new Error(`Required pre-provisioned Linux runtime tools missing: ${missing.join(', ')}`)
  const namespace = run('sudo', ['-n', 'unshare', '--net', '--', 'true'])
  if (namespace.status !== 0) throw new Error(`Passwordless isolated network namespace prerequisite failed: ${namespace.stderr.trim() || namespace.error || `exit ${namespace.status}`}`)
  return {
    node,
    npm,
    chromium: `${chromium} (${toolVersion(chromium)})`,
    playwrightManifest,
    playwrightVersion: '1.55.0',
    cargo: toolVersion('cargo'),
    rustc: toolVersion('rustc'),
    ffmpeg: toolVersion('ffmpeg', ['-version']),
    nativeDriver,
    nativeDriverSha256: createHash('sha256').update(readFileSync(nativeDriver)).digest('hex'),
    nativeDisposable: true,
  }
}

function runGate(name, command, args, env, logPath, timeout = 4 * 60 * 60 * 1000) {
  const startedAt = new Date().toISOString()
  console.log(`==> ${name}`)
  const fd = openSync(logPath, 'wx', 0o600)
  let output
  try {
    output = spawnSync(command, args, { cwd: ROOT, env, stdio: ['ignore', fd, fd], timeout })
    fsyncSync(fd)
  } finally { closeSync(fd) }
  const status = output.status === 0 && !output.error ? 'PASS' : 'FAIL'
  console.log(`${status}: ${name}; log=${logPath}`)
  return { name, status, command: [command, ...args], startedAt, completedAt: new Date().toISOString(), exitCode: output.status, signal: output.signal ?? null, spawnError: output.error?.message ?? null, log: path.basename(logPath) }
}

function writeReceipt(file, receipt) {
  writeFileSync(file, `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 })
}

function full() {
  let releaseLock
  try { releaseLock = acquireHeavyLock() }
  catch (error) { console.error(`NOT_QUALIFIED: ${error.message}`); return 1 }
  let receipt = {
    schema: 1,
    runner: 'kinora-local-ci-parity',
    status: 'NOT_QUALIFIED',
    candidate: null,
    lockfileSha256: null,
    installedLockSha256: null,
    npmGraphSha256: null,
    runtime: null,
    budget: null,
    requiredGates: REQUIRED_GATES,
    gates: [],
    hostedOnlyGates: HOSTED_ONLY_GATES,
    hostedCiStillRequired: true,
  }
  const gates = []
  let exit = 1
  let evidence
  try {
    evidence = createEvidenceRoot()
    const source = requireCleanCommittedCandidate()
    receipt.candidate = source
    const budget = checkResources(true, evidence)
    receipt.budget = budget
    const runtime = verifyFullPrerequisites()
    receipt.runtime = runtime
    const lockfileSha256 = createHash('sha256').update(readFileSync(path.join(ROOT, 'package-lock.json'))).digest('hex')
    Object.assign(receipt, { lockfileSha256 })
    const npmGraph = run('npm', ['ls', '--all', '--json'], { timeout: 120_000 })
    writeFileSync(path.join(evidence, 'npm-ls.json'), npmGraph.stdout, { mode: 0o600, flag: 'wx' })
    const npmGraphSha256 = createHash('sha256').update(npmGraph.stdout).digest('hex')
    const sourceLock = JSON.parse(readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'))
    const hiddenLockPath = path.join(ROOT, 'node_modules', '.package-lock.json')
    const hiddenLockBytes = existsSync(hiddenLockPath) ? readFileSync(hiddenLockPath) : null
    const installedLockSha256 = hiddenLockBytes ? createHash('sha256').update(hiddenLockBytes).digest('hex') : null
    Object.assign(receipt, { installedLockSha256, npmGraphSha256 })
    const lockErrors = existsSync(hiddenLockPath)
      ? compareInstalledLock(sourceLock, JSON.parse(hiddenLockBytes.toString('utf8')))
      : ['node_modules/.package-lock.json is missing']
    if (npmGraph.status !== 0 || lockErrors.length) {
      gates.push({ name: 'locked npm dependency graph', status: 'FAIL', command: ['npm', 'ls', '--all', '--json'], exitCode: npmGraph.status, lockErrors, log: 'npm-ls.json' })
      throw new Error(`Installed npm dependency graph is not exact/healthy: ${npmGraph.stderr.trim() || npmGraph.error || `exit ${npmGraph.status}`}${lockErrors.length ? `; lock identity: ${lockErrors.slice(0, 8).join('; ')}` : ''}`)
    }
    const graph = JSON.parse(npmGraph.stdout)
    if (graph.problems?.length) {
      gates.push({ name: 'locked npm dependency graph', status: 'FAIL', command: ['npm', 'ls', '--all', '--json'], exitCode: npmGraph.status, lockErrors: graph.problems, log: 'npm-ls.json' })
      throw new Error(`npm reports dependency graph problems: ${graph.problems.slice(0, 8).join('; ')}`)
    }
    const operatorReceipt = path.join(evidence, 'operator-preflight.json')
    const env = {
      ...process.env,
      KINORA_LOCAL_CI_RESOURCE_GUARDS: '1',
      KINORA_REQUIRE_QUALIFIED_BROWSER: '1',
      KINORA_REQUIRE_QUALIFIED_NATIVE: '1',
      KINORA_OPERATOR_EVIDENCE_ROOT: evidence,
      KINORA_NATIVE_DRIVER_BIN: runtime.nativeDriver,
      KINORA_DISPOSABLE_NATIVE_RUNNER: '1',
      KINORA_OPERATOR_RECEIPT: operatorReceipt,
    }
    gates.push({ name: 'locked npm dependency graph', status: 'PASS', command: ['npm', 'ls', '--all', '--json'], exitCode: npmGraph.status, lockIdentity: 'package-lock.json compared with node_modules/.package-lock.json', log: 'npm-ls.json' })
    gates.push(runGate('existing complete ci-local command chain', 'bash', ['scripts/ci-local.sh'], env, path.join(evidence, 'ci-local.log')))
    if (existsSync(operatorReceipt)) {
      const operator = JSON.parse(readFileSync(operatorReceipt, 'utf8'))
      const browserStatus = operator.browser?.status === 'PASS' ? 'PASS' : 'NOT_RUN_OR_FAILED'
      const nativeStatus = operator.native?.status === 'PASS' ? 'PASS' : 'NOT_RUN_OR_FAILED'
      gates.push({ name: 'real Chromium visual operators', status: browserStatus, sourceReceipt: 'operator-preflight.json', browser: operator.browser })
      const p01Complete = path.join(evidence, `browser-${source.head}`, 'p01-route-mount', 'complete.txt')
      const p01Text = existsSync(p01Complete) ? readFileSync(p01Complete, 'utf8').trim() : ''
      gates.push({ name: 'P01 production route mount operator', status: p01Text === `P01 route witness verified for exact source SHA ${source.head}.` ? 'PASS' : 'NOT_RUN_OR_FAILED', evidence: existsSync(p01Complete) ? path.relative(evidence, p01Complete) : null })
      gates.push({ name: 'Linux fixture-only native runtime operator', status: nativeStatus, sourceReceipt: 'operator-preflight.json', native: operator.native })
    } else {
      gates.push(...REQUIRED_GATES.slice(2).map((name) => ({ name, status: 'UNKNOWN' })))
    }
    const finalSource = requireCleanCommittedCandidate()
    if (finalSource.head !== source.head || finalSource.tree !== source.tree) {
      throw new Error('Candidate HEAD/tree changed during qualification')
    }
    const gateErrors = validateGateRecords(REQUIRED_GATES, gates)
    if (gateErrors.length) throw new Error(`Required gate inventory incomplete: ${gateErrors.join('; ')}`)
    Object.assign(receipt, {
      status: 'LOCAL_QUALIFIED_HOSTED_CI_REQUIRED',
      candidate: source,
      lockfileSha256,
      runtime,
      budget,
      gates,
      candidateRecheckedAt: new Date().toISOString(),
      evidenceDirectory: evidence,
      completedAt: new Date().toISOString(),
    })
    exit = 0
  } catch (error) {
    Object.assign(receipt, { failure: error.message, gates, evidenceDirectory: evidence ?? null, completedAt: new Date().toISOString() })
  } finally {
    try {
      if (receipt) {
        if (evidence) writeReceipt(path.join(evidence, 'receipt.json'), receipt)
        console.log(JSON.stringify(receipt, null, 2))
      }
    } finally { releaseLock() }
  }
  return exit
}

function fast() {
  const output = spawnSync('bash', ['.githooks/pre-commit'], { cwd: ROOT, stdio: 'inherit', timeout: 60 * 60 * 1000 })
  if (output.error) console.error(output.error.message)
  return output.status === 0 && !output.error ? 0 : output.status ?? 1
}

function main() {
  let options
  try { options = parseLocalCiArgs(process.argv.slice(2)) }
  catch (error) { console.error(error.message); return 2 }
  if (options.mode === 'help') {
    console.log('Usage: npm run ci:local:fast | npm run ci:local\nFast runs the existing pre-commit edit checks. Full runs the complete Node/Rust suite plus required real Chromium, P01, and fixture-only Linux native runtime operators. Full requires a clean committed candidate and pre-provisioned tools; it never installs dependencies or bypasses sandbox checks.')
    return 0
  }
  if (options.mode === 'resources') {
    try { console.log(JSON.stringify(checkResources(false), null, 2)); return 0 }
    catch (error) { console.error(error.message); return 1 }
  }
  if (options.mode === 'fast') return fast()
  return full()
}

process.exitCode = main()
