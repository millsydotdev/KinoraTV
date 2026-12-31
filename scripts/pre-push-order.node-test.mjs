import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const hook = fileURLToPath(new URL('../.githooks/pre-push', import.meta.url))
const bash = spawnSync('bash', ['-c', 'command -v bash'], { encoding: 'utf8' })
assert.equal(bash.status, 0, 'The Bash hook requires Bash')
const shell = bash.stdout.trim()
assert.ok(path.isAbsolute(shell))

const policyInvocation = 'node scripts/pre-push-dev.mjs origin /tmp/local'
const ciInvocation = 'npm run ci:local'

function exercise(t, { policyStatus = 75, ciStatus = 0, missingTool = '' } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'kinora-prepush-order-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const bin = path.join(root, 'bin')
  const trace = path.join(root, 'trace')
  mkdirSync(bin)
  writeFileSync(trace, '')

  const install = (name, body) => writeFileSync(path.join(bin, name), '#!/bin/sh\n' + body + '\n', { mode: 0o700 })
  install('git', '[ "$*" = "rev-parse --show-toplevel" ] || exit 91\nprintf "%s\\n" "$FAKE_REPO"')

  if (missingTool !== 'node') {
    install('node', [
      'line="node $*"',
      'printf "%s\\n" "$line" >> "$TRACE"',
      '[ "$PWD" = "$FAKE_REPO" ] || exit 93',
      '[ "$1" = "scripts/pre-push-dev.mjs" ] || exit 94',
      'exit "$POLICY_STATUS"',
    ].join('\n'))
  }
  if (missingTool !== 'npm') {
    install('npm', [
      'line="npm $*"',
      'printf "%s\\n" "$line" >> "$TRACE"',
      '[ "$PWD" = "$FAKE_REPO" ] || exit 95',
      '[ "$*" = "run ci:local" ] || exit 96',
      'exit "$CI_STATUS"',
    ].join('\n'))
  }

  const run = spawnSync(shell, ['--noprofile', '--norc', hook, 'origin', '/tmp/local'], {
    cwd: root,
    env: {
      PATH: bin,
      FAKE_REPO: root,
      TRACE: trace,
      POLICY_STATUS: String(policyStatus),
      CI_STATUS: String(ciStatus),
    },
    encoding: 'utf8',
  })
  assert.ifError(run.error)
  const lines = readFileSync(trace, 'utf8').trim().split('\n').filter(Boolean)
  return { status: run.status, lines, stdout: run.stdout, stderr: run.stderr }
}

test('successful development policy exits before the full gate', t => {
  const r = exercise(t, { policyStatus: 0 })
  assert.equal(r.status, 0)
  assert.deepEqual(r.lines, [policyInvocation])
  assert.doesNotMatch(r.stdout, /ci:local/)
})

test('only the dedicated full-gate sentinel delegates once to the exact ci:local entry point', t => {
  const r = exercise(t, { policyStatus: 75 })
  assert.equal(r.status, 0)
  assert.deepEqual(r.lines, [policyInvocation, ciInvocation])
  assert.equal(r.lines.filter(line => line === ciInvocation).length, 1)
  assert.match(r.stdout, /single fail-closed full local qualification path/)
})

test('every non-sentinel policy refusal blocks without invoking the full gate', t => {
  for (let policyStatus = 1; policyStatus <= 255; policyStatus += 1) {
    if (policyStatus === 75) continue
    const r = exercise(t, { policyStatus })
    assert.equal(r.status, policyStatus, `policy exit ${policyStatus} must be propagated`)
    assert.deepEqual(r.lines, [policyInvocation], `policy exit ${policyStatus} must not fall through to ci:local`)
  }
})

test('all representative full-gate exit statuses are propagated unchanged', t => {
  for (const ciStatus of [0, 1, 2, 47, 126, 127, 128, 143, 255]) {
    const r = exercise(t, { policyStatus: 75, ciStatus })
    assert.equal(r.status, ciStatus, `ci:local exit ${ciStatus} must reach the push hook caller`)
    assert.deepEqual(r.lines, [policyInvocation, ciInvocation])
  }
})

test('missing Node blocks before policy or full-gate claims', t => {
  const r = exercise(t, { missingTool: 'node' })
  assert.equal(r.status, 127)
  assert.deepEqual(r.lines, [])
  assert.match(r.stderr, /node:.*not found|node: command not found/i)
})

test('missing npm after the full-gate sentinel fails closed with shell status 127', t => {
  const r = exercise(t, { policyStatus: 75, missingTool: 'npm' })
  assert.equal(r.status, 127)
  assert.deepEqual(r.lines, [policyInvocation])
  assert.match(r.stderr, /npm:.*not found|npm: command not found/i)
})
