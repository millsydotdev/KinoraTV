#!/usr/bin/env node
// Completes the hosted #204 family matrix by binding the existing production
// Player and tour browser operators to the six independently checked overlay
// receipts emitted earlier in run-hosted-visual.sh. It adds no fixture page.
import assert from 'node:assert/strict'
import { validateOverlayModeLog } from './overlay-204-mode-log.mjs'
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdir, readFile, readdir, lstat, writeFile } from 'node:fs/promises'
import path from 'node:path'

const root = process.cwd()
const head = process.env.KINORA_E2E_EXPECTED_SHA
const evidenceRoot = path.resolve(process.env.KINORA_VISUAL_EVIDENCE ?? '')
const out = path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR ?? '')
const manifestPath = process.env.KINORA_E2E_DIST_MANIFEST
const manifestDigest = process.env.KINORA_E2E_DIST_MANIFEST_SHA256
const node = process.env.VISUAL_NODE ?? process.execPath
const chromium = process.env.KINORA_CHROMIUM
const browserTools = process.env.KINORA_BROWSER_TOOLS
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

assert.match(head ?? '', /^[a-f0-9]{40}$/, 'Exact hosted source commit is required')
assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), head)
assert.equal(execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { encoding: 'utf8' }).trim(), '',
  'Use the exact committed hosted source with no untracked source inputs')
assert.ok(path.isAbsolute(evidenceRoot) && path.isAbsolute(out) && out.startsWith(evidenceRoot + path.sep))
assert.ok(manifestPath && path.isAbsolute(manifestPath) && /^[a-f0-9]{64}$/.test(manifestDigest ?? ''))
assert.ok(chromium && path.isAbsolute(chromium) && browserTools && path.isAbsolute(browserTools))
assert.equal(process.env.KINORA_204_EXACT_HOSTED, '1')

const manifestBytes = await readFile(manifestPath)
assert.equal(sha(manifestBytes), manifestDigest, 'Pre-browser compiled asset manifest digest changed')
const expectedAssets = new Map()
for (const line of manifestBytes.toString('utf8').trimEnd().split('\n')) {
  const match = /^([a-f0-9]{64})  (dist\/[^\\]+)$/.exec(line)
  assert.ok(match, 'Malformed pre-browser compiled asset manifest')
  assert.ok(match[2].split('/').every(part => part && part !== '.' && part !== '..'))
  assert.ok(!expectedAssets.has(match[2]), 'Duplicate compiled path in asset manifest')
  expectedAssets.set(match[2], match[1])
}
assert.ok(expectedAssets.has('dist/index.html'))
async function verifyDist() {
  const actual = []
  async function walk(dir) {
    const stat = await lstat(dir)
    assert.ok(stat.isDirectory() && !stat.isSymbolicLink(), 'Compiled output directories must not be symlinks')
    for (const name of await readdir(dir)) {
      const file = path.posix.join(dir, name)
      const entry = await lstat(file)
      if (entry.isDirectory() && !entry.isSymbolicLink()) await walk(file)
      else {
        assert.ok(entry.isFile() && !entry.isSymbolicLink() && expectedAssets.has(file), `Unexpected compiled file ${file}`)
        assert.equal(sha(await readFile(file)), expectedAssets.get(file), `Compiled asset changed: ${file}`)
        actual.push(file)
      }
    }
  }
  await walk('dist')
  assert.deepEqual(actual.sort(), [...expectedAssets.keys()].sort(), 'Compiled file inventory differs from manifest')
}
await verifyDist()
const expectedIndexDigest = expectedAssets.get('dist/index.html')
async function verifyServedIndex(origin, label) {
  const response = await fetch(origin + '/')
  assert.equal(response.status, 200, `${label}: owned preview index must be served`)
  const bytes = Buffer.from(await response.arrayBuffer())
  assert.equal(sha(bytes), expectedIndexDigest, `${label}: served index must match the exact build manifest`)
  assert.deepEqual(bytes, await readFile(path.join(root, 'dist/index.html')), `${label}: served index differs from exact dist bytes`)
  return sha(bytes)
}

const prior = [
  ['priority', '096-context-palette-priority.json'],
  ['resize', '096-context-submenu-resize-receipt.json'],
  ['material', '096-context-submenu-resize-receipt.json'],
  ['gesture', 'receipt.json'],
  ['notice-1440', 'notice-204-1440-receipt.json'],
  ['notice-390', 'notice-204-390-receipt.json'],
]
const existingReceipts = []
for (const [mode, receiptName] of prior) {
  const modeDir = path.join(evidenceRoot, 'overlay-204', mode)
  const operatorLog = await readFile(path.join(modeDir, 'operator.txt'), 'utf8')
  const bytes = await readFile(path.join(modeDir, receiptName))
  const modeEvidence = validateOverlayModeLog(operatorLog, { mode, receiptName, head, manifestDigest, receiptSha256: sha(bytes) })
  const receipt = JSON.parse(bytes)
  assert.equal(receipt.head, head, `${mode}: existing receipt must match the exact source head`)
  existingReceipts.push({ ...modeEvidence, file: receiptName, bytes: bytes.length, sha256: sha(bytes) })
}

await mkdir(out, { recursive: true })
async function runOperator(label, script, environment, timeoutMs) {
  const result = spawnSync(node, [script], {
    cwd: root,
    env: { ...process.env, ...environment },
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 8 * 1024 * 1024,
  })
  const stdout = result.stdout ?? ''
  const stderr = result.stderr ?? ''
  await writeFile(path.join(out, `${label}.stdout.txt`), stdout)
  await writeFile(path.join(out, `${label}.stderr.txt`), stderr)
  if (result.error) throw new Error(`${label} operator failed to start or exceeded ${timeoutMs}ms: ${result.error.message}`)
  assert.equal(result.status, 0, `${label} operator failed: ${stderr.slice(-4000)}\n${stdout.slice(-4000)}`)
  assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), head,
    `${label}: source head changed during browser qualification`)
  assert.equal(execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { encoding: 'utf8' }).trim(), '',
    `${label}: browser operator changed or created source inputs`)
  return { exitCode: result.status, stdoutSha256: sha(Buffer.from(stdout)), stderrSha256: sha(Buffer.from(stderr)) }
}

const playerDir = path.join(out, 'player')
await mkdir(playerDir, { recursive: true })
const player = await runOperator('player-control-hub', 'scripts/e2e/player-control-hub.cdp.mjs', {
  KINORA_CHROMIUM: chromium,
  KINORA_E2E_EVIDENCE_DIR: playerDir,
  KINORA_E2E_PORT: '4271',
  KINORA_E2E_DIST_INDEX_SHA256: expectedIndexDigest,
  KINORA_CDP_PORT: '9371',
  KINORA_CDP_PROFILE: `/tmp/kinora-overlay-204-player-${process.pid}`,
}, 360_000)
const playerOutput = await readFile(path.join(out, 'player-control-hub.stdout.txt'), 'utf8')
assert.ok(playerOutput.includes('PASS: Player Control Hub drawer'))
const playerLines = playerOutput.split('\n').map(line => { try { return JSON.parse(line) } catch { return null } })
const playerIndexLine = playerLines.find(value => value?.overlayFamily === 'player')
assert.equal(playerIndexLine?.servedIndexSha256, expectedIndexDigest, 'Player operator must prove its live served index')
const playerInputLine = playerLines.find(value => value?.overlayFamily === 'player-input')
assert.ok(playerInputLine && playerInputLine.count > 0 && playerInputLine.enterOpens >= 4 &&
  playerInputLine.escapeDismissals >= 4 && playerInputLine.audioActivation === true,
  'Player operator must return actual trusted Enter, Escape, and submenu input evidence')
const playerSafeAreaLine = playerLines.find(value => value?.overlayFamily === 'player-safe-area')
assert.deepEqual(playerSafeAreaLine, {
  overlayFamily: 'player-safe-area', classification: 'supported',
  cases: [
    { viewport: '375x812-safe-area', requestedInsets: { top: 42, right: 18, bottom: 28, left: 12 }, measuredInsets: { top: 42, right: 18, bottom: 28, left: 12 } },
    { viewport: '375x812-asymmetric-safe-area', requestedInsets: { top: 42, right: 28, bottom: 28, left: 24 }, measuredInsets: { top: 42, right: 28, bottom: 28, left: 24 } },
  ],
  clearedInsets: { top: 0, right: 0, bottom: 0, left: 0 },
}, 'Player receipt must prove real nonzero env() insets and explicit clear/restore')
const playerScreenshots = []
for (const name of (await readdir(playerDir)).sort()) {
  if (!name.endsWith('.png')) continue
  const bytes = await readFile(path.join(playerDir, name))
  assert.ok(bytes.length > 1000, `Player screenshot is empty: ${name}`)
  playerScreenshots.push({ file: name, bytes: bytes.length, sha256: sha(bytes) })
}
assert.deepEqual(playerScreenshots.map(item => item.file), [
  'player-control-hub-1024x768.png', 'player-control-hub-1440x900.png',
  'player-control-hub-375x812-asymmetric-safe-area.png', 'player-control-hub-375x812-safe-area.png',
  'player-control-hub-375x812.png', 'player-control-hub-720x450.png',
  'player-control-hub-audio-375x812.png',
])

const tours = []
for (const adaptation of ['desktop', 'touch', 'tv']) {
  const label = `tour-${adaptation}`
  const captureDir = path.join(out, label)
  await mkdir(captureDir, { recursive: true })
  const adaptationValue = adaptation === 'desktop' ? '' : adaptation
  const servedIndexSha256 = await verifyServedIndex('http://127.0.0.1:4213', label + ' before browser')
  const run = await runOperator(label, 'scripts/e2e/tour-overlay-escape.browser.mjs', {
    KINORA_E2E_ORIGIN: 'http://127.0.0.1:4213',
    KINORA_BROWSER_TOOLS: browserTools,
    KINORA_CHROMIUM: chromium,
    KINORA_184_ADAPTATION: adaptationValue,
    KINORA_CAPTURE_DIR: captureDir,
  }, 180_000)
  assert.equal(await verifyServedIndex('http://127.0.0.1:4213', label + ' after browser'), servedIndexSha256)
  await verifyDist()
  const stdout = await readFile(path.join(out, `${label}.stdout.txt`), 'utf8')
  const summaryLine = stdout.trim().split('\n').at(-1)
  const summary = JSON.parse(summaryLine)
  assert.equal(summary.adaptation, adaptation === 'desktop' ? 'desktop-escape' : adaptation)
  assert.equal(summary.foregroundBeforeTour, true)
  assert.equal(summary.routeRetained, true)
  assert.equal(summary.protectedState, true)
  assert.ok(summary.trustedInput?.clicks >= 3, `${adaptation}: tour must preserve trusted click evidence`)
  if (adaptation === 'touch') assert.ok(summary.trustedInput.pointerDowns > 0 && summary.trustedInput.pointerUps > 0)
  else assert.ok(summary.trustedInput.keyboardKeys.length > 0, `${adaptation}: tour must preserve trusted keyboard evidence`)
  const screenshots = []
  for (const name of (await readdir(captureDir)).sort()) {
    const bytes = await readFile(path.join(captureDir, name))
    assert.ok(name.endsWith('.png') && bytes.length > 1000)
    screenshots.push({ file: name, bytes: bytes.length, sha256: sha(bytes) })
  }
  if (adaptation !== 'desktop') assert.equal(screenshots.length, 1)
  tours.push({ adaptation, run, summary, servedIndexSha256, screenshots })
}
await verifyDist()

const report = {
  row: '#204 / S18.2',
  head,
  tree: execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { encoding: 'utf8' }).trim(),
  compiledManifestSha256: manifestDigest,
  priorVerifiedModes: existingReceipts,
  player: { ...player, trustedInput: playerInputLine, safeArea: playerSafeAreaLine, screenshots: playerScreenshots },
  tours,
  qualification: 'browser operators passed if this report is created; no physical or native-device claim',
}
await writeFile(path.join(out, 'overlay-204-family-matrix.receipt.json'), JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify({ head, priorModes: existingReceipts.length, playerScreenshots: playerScreenshots.length, tourCases: tours.length }))
