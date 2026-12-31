import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { createPlayerScreenshotEvidence } from './player-control-hub-screenshot-evidence.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const operator = readFileSync(path.join(here, 'player-control-hub.cdp.mjs'), 'utf8')

test('screenshot evidence hashes the exact PNG bytes and binds runtime, viewport, surface, preferences, and fixture', () => {
  const bytes = Buffer.from('synthetic PNG bytes')
  const evidence = createPlayerScreenshotEvidence({
    filename: 'player-control-hub-375x812.png',
    bytes,
    sourceCommit: 'a'.repeat(40),
    distIndexSha256: 'b'.repeat(64),
    runtime: { node: 'v22.0.0', chromium: 'Chrome/123.0' },
    viewport: { label: '375x812', width: 375, height: 812, dpr: 2, safeInsets: { top: 0, right: 0, bottom: 0, left: 0 } },
    mountedSurface: 'player-control-hub-open',
    preferences: 'demoMode=true in the scripted fixture; preference variants are not exercised by this operator',
    sourceFixture: 'scripted localStorage fixture: onboarding completed, demoMode=true, profile id default',
  })
  assert.equal(evidence.sha256, createHash('sha256').update(bytes).digest('hex'))
  assert.equal(evidence.filename, 'player-control-hub-375x812.png')
  assert.equal(evidence.sourceCommit, 'a'.repeat(40))
  assert.equal(evidence.distIndexSha256, 'b'.repeat(64))
  assert.equal(evidence.runtime.chromium, 'Chrome/123.0')
  assert.equal(evidence.viewport.width, 375)
  assert.equal(evidence.viewport.dpr, 2)
  assert.equal(evidence.mountedSurface, 'player-control-hub-open')
  assert.match(evidence.preferences, /not exercised/)
  assert.match(evidence.sourceFixture, /demoMode=true/)
})

test('CDP operator writes screenshot-bound provenance records alongside the PNG captures', () => {
  assert.match(operator, /createPlayerScreenshotEvidence\(/)
  assert.match(operator, /screenshotEvidence\.push\(/)
  assert.match(operator, /player-control-hub-screenshot-evidence\.json/)
  assert.match(operator, /distIndexSha256:\s*builtIndexSha256/)
  assert.ok(operator.indexOf('assert.deepEqual(servedIndex, localIndex') < operator.indexOf('builtIndexSha256 = expectedIndexDigest ?? localIndexDigest'),
    'the bound build digest is recorded only after served and local indexes match')
})

test('operator binds HEAD only from a clean source checkout', () => {
  const status = operator.indexOf("['status', '--porcelain', '--untracked-files=all']")
  const cleanGuard = operator.indexOf("assert.equal(sourceStatus, '', 'Screenshot provenance requires a clean source checkout')")
  const commit = operator.indexOf("['rev-parse', 'HEAD']")
  assert.ok(status >= 0 && cleanGuard > status && commit > cleanGuard)
})

test('evidence-write failure cannot skip browser and process cleanup', () => {
  const write = operator.indexOf("writeFileSync(path.join(evidenceDir, 'player-control-hub-screenshot-evidence.json')")
  const caught = operator.indexOf('evidenceWriteError = error', write)
  const reset = operator.indexOf('Emulation.setSafeAreaInsetsOverride', write)
  const close = operator.indexOf('cdp?.ws.close()', write)
  const kill = operator.indexOf("chrome.kill('SIGTERM')", write)
  const reportFailure = operator.indexOf('process.exitCode = 1', write)
  assert.ok(write >= 0 && caught > write && reset > caught && close > reset && kill > close && reportFailure > kill)
})

test('evidence rejects malformed build identity and incomplete viewport metadata', () => {
  const base = {
    filename: 'capture.png', bytes: Buffer.from('x'), sourceCommit: 'a'.repeat(40), distIndexSha256: 'b'.repeat(64),
    runtime: { node: 'v22', chromium: 'Chrome' }, viewport: { width: 375, height: 812, dpr: 2 },
    mountedSurface: 'drawer', preferences: 'defaults', sourceFixture: 'synthetic',
  }
  assert.throws(() => createPlayerScreenshotEvidence({ ...base, sourceCommit: 'short' }))
  assert.throws(() => createPlayerScreenshotEvidence({ ...base, viewport: { width: 375, height: 812, dpr: NaN } }))
})
