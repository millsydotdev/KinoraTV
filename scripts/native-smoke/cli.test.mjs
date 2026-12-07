import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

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

function runGate(t, { nativeStatus = 0, ready = true } = {}) {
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
    env: { ...process.env, PATH: bin + ':' + process.env.PATH, TMPDIR: repo },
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

test('Gate 5 propagates a failed smoke without printing a pass', (t) => {
  const result = runGate(t, { nativeStatus: 17 })
  assert.equal(result.status, 17, result.stderr)
  assert.match(result.stdout, /Native stub: gate dev fresh/)
  assert.match(result.stderr, /FAIL: Native Tauri fresh smoke did not pass \(exit 17\)/)
  assert.doesNotMatch(result.stdout, /PASS: Native|ALL KINORA/)
})
