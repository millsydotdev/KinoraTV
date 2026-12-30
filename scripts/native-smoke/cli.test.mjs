import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { assertUpdaterLaneObservation, STAGING_UPDATES_DISABLED } from './bundle-lane-049-updater-observation.mjs'

function temporaryDirectory(t) {
  const path = mkdtempSync(join(tmpdir(), 'kinora-smoke-cli-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}

function executable(path, script) {
  writeFileSync(path, '#!/bin/bash\n' + script + '\n')
  chmodSync(path, 0o700)
}

test('an unsupported phase fails before profile or driver setup', (t) => {
  const profile = join(temporaryDirectory(t), 'untouched')
  const run = fileURLToPath(new URL('./run.sh', import.meta.url))
  const result = spawnSync('bash', [run, 'gate', 'dev', 'm3u'], {
    env: { ...process.env, KINORA_SMOKE_DIR: profile }, encoding: 'utf8', timeout: 5000,
  })
  assert.equal(result.status, 2, result.stderr)
  assert.match(result.stderr, /Unsupported native smoke phase or build kind: m3u/)
  assert.equal(existsSync(profile), false)
  assert.doesNotMatch(result.stdout, /PASS|running before/)
})

test('fresh phase validates without connecting to the native driver', () => {
  const smoke = fileURLToPath(new URL('./smoke.mjs', import.meta.url))
  const result = spawnSync(process.execPath, [smoke, '--check-phase', 'fresh', 'dev'], {
    encoding: 'utf8', timeout: 5000,
  })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, '')
})

test('Reader native scope admits only its explicitly fresh disposable development owner', (t) => {
  const smoke = fileURLToPath(new URL('./smoke.mjs', import.meta.url))
  const run = fileURLToPath(new URL('./run.sh', import.meta.url))
  const accepted = spawnSync(process.execPath, [smoke, '--check-phase', 'reader-258', 'dev'], {encoding:'utf8',timeout:5000})
  assert.equal(accepted.status,0,accepted.stderr)
  const release = spawnSync(process.execPath, [smoke, '--check-phase', 'reader-258', 'release'], {encoding:'utf8',timeout:5000})
  assert.equal(release.status,2,release.stderr)
  const profile = join(temporaryDirectory(t),'untouched')
  for (const [owner,admission,diagnostic] of [
    ['wrong-owner','1','FAIL: reader-258 requires ci-reader-258 owner'],
    ['ci-reader-258','0','FAIL: reader-258 requires explicit disposable admission'],
  ]) {
    const result=spawnSync('bash',[run,owner,'dev','reader-258'],{
      env:{...process.env,KINORA_SMOKE_DIR:profile,KINORA_258_DISPOSABLE:admission},
      encoding:'utf8',timeout:5000,
    })
    assert.equal(result.status,1,result.stderr)
    assert.equal(result.stderr.trim(),diagnostic)
    assert.equal(existsSync(profile),false)
    assert.doesNotMatch(result.stdout,/running before|PASS/)
  }
  const retained=join(profile,'env-ci-reader-258')
  mkdirSync(retained,{recursive:true})
  const marker=join(retained,'retained-owner.txt')
  writeFileSync(marker,'must not touch')
  const refused=spawnSync('bash',[run,'ci-reader-258','dev','reader-258'],{
    env:{...process.env,KINORA_SMOKE_DIR:profile,KINORA_258_DISPOSABLE:'1'},
    encoding:'utf8',timeout:5000,
  })
  assert.equal(refused.status,1,refused.stderr)
  assert.equal(refused.stderr.trim(),'FAIL: reader-258 refuses retained owner directory')
  assert.equal(readFileSync(marker,'utf8'),'must not touch')
  assert.equal(existsSync(join(retained,'data')),false)
  assert.doesNotMatch(refused.stdout,/running before|PASS/)
})

function runGate(t, { nativeStatus = 0, ready = true, requireNative = false } = {}) {
  const repo = temporaryDirectory(t)
  const bin = join(repo, 'bin')
  const native = join(repo, 'scripts', 'native-smoke')
  const target = join(repo, 'src-tauri', 'target', 'debug')
  mkdirSync(bin)
  mkdirSync(native, { recursive: true })
  mkdirSync(target, { recursive: true })
  copyFileSync(fileURLToPath(new URL('../quality-gate.sh', import.meta.url)), join(repo, 'scripts', 'quality-gate.sh'))
  for (const tool of ['git', 'npm', 'npx', 'node', 'cargo', 'tauri-driver', 'WebKitWebDriver']) {
    executable(join(bin, tool), 'exit 0')
  }
  executable(join(bin, 'curl'), ready ? 'exit 0' : 'exit 22')
  executable(join(target, 'kinora'), 'exit 0')
  executable(join(native, 'run.sh'), [
    'echo "Native stub: $*"',
    'test "$1 $2 $3" = "gate dev fresh" || exit 99',
    'test -d "$KINORA_SMOKE_DIR" || exit 98',
    'exit ' + nativeStatus,
  ].join('\n'))
  return spawnSync('bash', [join(repo, 'scripts', 'quality-gate.sh')], {
    env: { ...process.env, PATH: bin + ':' + process.env.PATH, TMPDIR: repo, KINORA_REQUIRE_NATIVE_SMOKE: requireNative ? '1' : '0' },
    encoding: 'utf8', timeout: 5000,
  })
}

test('Gate 5 calls the fixture-backed fresh phase when ready', (t) => {
  const result = runGate(t)
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /Native stub: gate dev fresh/)
  assert.match(result.stdout, /PASS: Native Tauri startup, fresh M3U import and CSP checks passed/)
})

test('Gate 5 reports NOT RUN rather than a pass if a prerequisite is missing', (t) => {
  const result = runGate(t, { ready: false })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /NATIVE GATE 5 NOT RUN/)
  assert.doesNotMatch(result.stdout, /PASS: Native|Native stub|ALL KINORA/)
})

test('Gate 5 fails closed when native runtime evidence is required and unavailable', (t) => {
  const result = runGate(t, { ready: false, requireNative: true })
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /Native Gate 5 is required/)
  assert.doesNotMatch(result.stdout, /PASS: Native|ALL KINORA/)
})

test('Gate 5 propagates a failed smoke without printing a pass', (t) => {
  const result = runGate(t, { nativeStatus: 17 })
  assert.equal(result.status, 17, result.stderr)
  assert.match(result.stdout, /Native stub: gate dev fresh/)
  assert.match(result.stderr, /FAIL: Native Tauri fresh smoke did not pass \(exit 17\)/)
  assert.doesNotMatch(result.stdout, /PASS: Native|ALL KINORA/)
})

function probeRunner(t, { fixture = 0, vite = 0, phase = 'fresh', kind = 'dev', driver = true, binary = true, isolatedPath = false } = {}) {
  const repo = temporaryDirectory(t)
  const bin = join(repo, 'bin')
  const native = join(repo, 'scripts', 'native-smoke')
  const profile = join(repo, 'profile')
  const appDir = kind === 'release' ? join(profile, 'pkg', 'usr', 'bin') : join(repo, 'src-tauri', 'target', 'debug')
  const app = join(appDir, 'kinora')
  mkdirSync(bin)
  mkdirSync(native, { recursive: true })
  copyFileSync(fileURLToPath(new URL('./run.sh', import.meta.url)), join(native, 'run.sh'))
  executable(join(bin, 'dirname'), 'printf "%s\\n" "${1%/*}"')
  executable(join(bin, 'node'), 'if [[ "$2" != --check-phase ]]; then echo "Reached native test phase"; fi')
  if (driver) executable(join(bin, 'tauri-driver'), 'exec /usr/bin/tail -f /dev/null')
  executable(join(bin, 'WebKitWebDriver'), 'exit 0')
  executable(join(bin, 'sleep'), 'exit 0')
  if (binary) {
    mkdirSync(appDir, { recursive: true })
    executable(app, 'exit 0')
  }
  executable(join(bin, 'curl'), [
    'case "${!#}" in',
    '  *:18765/channels.m3u) state="$FIXTURE_STATUS" ;;',
    '  *:5199/) state="$VITE_STATUS" ;;',
    '  *) exit 99 ;;',
    'esac',
    'if [[ "$state" == 22 && "$*" != *"-f"* ]]; then exit 0; fi',
    'exit "$state"',
  ].join('\n'))
  const result = spawnSync('/bin/bash', [join(native, 'run.sh'), 'probe', kind, phase], {
    env: { ...process.env, PATH: bin + (isolatedPath ? '' : ':' + process.env.PATH), KINORA_SMOKE_DIR: profile,
      KINORA_SMOKE_READY_TIMEOUT_S: '0', FIXTURE_STATUS: String(fixture), VITE_STATUS: String(vite) },
    encoding: 'utf8', timeout: 3000,
  })
  result.profile = profile
  return result
}

test('native runner reports missing executable or drivers before creating a profile', (t) => {
  for (const [options, message] of [
    [{ binary: false, isolatedPath: true }, /native executable not found/],
    [{ binary: false, kind: 'release', isolatedPath: true }, /native executable not found/],
    [{ driver: false, isolatedPath: true }, /required native smoke tool 'tauri-driver' not found/],
  ]) {
    const result = probeRunner(t, options)
    assert.equal(result.status, 1, result.stderr)
    assert.match(result.stderr, message)
    assert.equal(existsSync(result.profile), false)
    assert.doesNotMatch(result.stdout, /running before|Reached native test phase/)
  }
})

test('native runner rejects a fixture HTTP error before the native test phase', (t) => {
  const result = probeRunner(t, { fixture: 22 })
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /Fixture server was not ready/)
  assert.doesNotMatch(result.stdout, /Reached native test phase/)
})

test('native runner times out absent Vite before the native test phase', (t) => {
  const result = probeRunner(t, { vite: 7 })
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /Vite was not ready/)
  assert.doesNotMatch(result.stdout, /Reached native test phase/)
})

test('native runner accepts ready services and skips the fixture for intentional offline-all', (t) => {
  for (const result of [probeRunner(t), probeRunner(t, { fixture: 7, phase: 'offline-all' })]) {
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /Reached native test phase/)
  }
})

test('bundle lane updater receipt preserves production controls and wrong-lane refusal', () => {
  const wrongLane = { code: 'blocked', message: "Update manifest is outside the installed bundle's release lane." }
  assert.equal(assertUpdaterLaneObservation({
    lane: 'production', label: 'production-first', switchPresent: true,
    autoBefore: 'true', autoAfter: 'false', channel: 'stable', uiText: 'Automatic update checks', laneCheck: wrongLane,
    controlCount: 1, installCheck: null,
  }), true)
  assert.equal(assertUpdaterLaneObservation({
    lane: 'production', label: 'production-reopen', switchPresent: true,
    autoBefore: 'false', autoAfter: 'false', channel: 'stable', uiText: 'Automatic update checks', laneCheck: wrongLane,
    controlCount: 1, installCheck: null,
  }), true)
})

test('bundle lane updater receipt requires staging controls absent and disabled guard first', () => {
  const staging = {
    lane: 'staging', label: 'staging-first', switchPresent: false,
    autoBefore: null, autoAfter: null, channel: null, controlCount: 0, uiText: STAGING_UPDATES_DISABLED,
    laneCheck: { code: 'blocked', message: STAGING_UPDATES_DISABLED },
    installCheck: { code: 'blocked', message: STAGING_UPDATES_DISABLED },
  }
  assert.equal(assertUpdaterLaneObservation(staging), true)
  assert.throws(() => assertUpdaterLaneObservation({ ...staging, switchPresent: true }), /staging must not expose automatic updater controls/)
  assert.throws(() => assertUpdaterLaneObservation({ ...staging, controlCount: 1 }), /must contain no interactive updater controls/)
  assert.throws(() => assertUpdaterLaneObservation({
    ...staging,
    laneCheck: { code: 'blocked', message: "Update manifest is outside the installed bundle's release lane." },
  }), /Staging updates are disabled/)
  assert.throws(() => assertUpdaterLaneObservation({ ...staging, installCheck: null }), /Staging updates are disabled/)
})
