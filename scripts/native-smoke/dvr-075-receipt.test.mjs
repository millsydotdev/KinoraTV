import assert from 'node:assert/strict'
import test from 'node:test'
import { EXPECTED_DVR_075_PASSES, validateDvr075Receipt } from './validate-dvr-075-receipt.mjs'

const validLog = () => [
  ...EXPECTED_DVR_075_PASSES.map(name => `PASS  [dev:dvr-075] ${name}`),
  '17/17 checks passed',
].join('\n')

test('accepts exactly 17 phase passes, including native startup and CSP, with one 17/17 summary', () => {
  assert.deepEqual(validateDvr075Receipt(validLog()), { passed: true, passCount: 17, summaryCount: 1 })
})

test('rejects missing or duplicate app-start and CSP passes', () => {
  for (const required of ['app starts', 'no CSP violations']) {
    const omitted = validLog().replace(`PASS  [dev:dvr-075] ${required}\n`, '')
    assert.equal(validateDvr075Receipt(omitted).passed, false, `missing ${required}`)
    const duplicated = validLog() + `\nPASS  [dev:dvr-075] ${required}`
    assert.equal(validateDvr075Receipt(duplicated).passed, false, `duplicate ${required}`)
  }
})

test('rejects duplicate product lines, omitted product checks, and unexpected passes', () => {
  const names = [...EXPECTED_DVR_075_PASSES]
  names[names.length - 1] = names[2]
  assert.equal(validateDvr075Receipt([...names.map(name => `PASS  [dev:dvr-075] ${name}`), '17/17 checks passed'].join('\n')).passed, false)
  assert.equal(validateDvr075Receipt(validLog().replace(EXPECTED_DVR_075_PASSES[4], 'unexpected PASS')).passed, false)
})

test('rejects phase failures, skips, not-run evidence, and contradictory summary rows', () => {
  const valid = validLog()
  for (const line of [
    'FAIL  [dev:dvr-075] dvr075 failed check',
    'SKIP  [dev:dvr-075] dvr075 skipped check',
    'NOT RUN [dev:dvr-075] dvr075 prerequisite missing',
    'diagnostic: SKIP [dev:dvr-075] dvr075 hidden skipped status',
  ]) assert.equal(validateDvr075Receipt(valid + `\n${line}`).passed, false, line)
  assert.equal(validateDvr075Receipt(valid.replace('17/17 checks passed', '16/17 checks passed')).passed, false)
  assert.equal(validateDvr075Receipt(valid + '\n16/17 checks passed').passed, false)
  assert.equal(validateDvr075Receipt(null).passed, false)
})

test('accepts the independently observed native DVR log shape and rejects early summaries', () => {
  const observed = 'PASS  [dev:dvr-075] app starts\nPASS  [dev:dvr-075] dvr075 exact configured quota and actual native disk capacity distinguished\nPASS  [dev:dvr-075] dvr075 past schedule does not imply catch-up or recording eligibility\nPASS  [dev:dvr-075] dvr075 real atomic-write obstruction refuses schedule without ghost row or files\nPASS  [dev:dvr-075] dvr075 exact padding-only overlap requires explicit consent and preserves first owner\nPASS  [dev:dvr-075] dvr075 exact scheduled identity, programme timestamps and padding survive document reload\nPASS  [dev:dvr-075] dvr075 cancellation affects exactly selected durable scheduled owner\nPASS  [dev:dvr-075] dvr075 exact confirmed deletion survives reload and leaves other owner untouched\nPASS  [dev:dvr-075] dvr075 obstructed series-rule save rolls back native and durable ownership without ghost rule\nPASS  [dev:dvr-075] dvr075 authored rule persists exact retention, episode limit and padding through native handler\nPASS  [dev:dvr-075] dvr075 series-rule owner and retention policy survive a cold document reload\nPASS  [dev:dvr-075] dvr075 pause and resume preserve exact durable series-rule identity and policy\nPASS  [dev:dvr-075] dvr075 edit updates retained-age and episode caps for the same durable rule owner\nPASS  [dev:dvr-075] dvr075 deleting series rule removes only its owner and preserves unrelated scheduled recording\nPASS  [dev:dvr-075] dvr075 automatic series match creates exact native and durable scheduled EPG owner\nPASS  [dev:dvr-075] dvr075 production HLS completion and background quota cleanup preserve protected owner\nPASS  [dev:dvr-075] no CSP violations\n17/17 checks passed'
  assert.equal(validateDvr075Receipt(observed).passed, true)
  assert.equal(validateDvr075Receipt('17/17 checks passed\n' + observed.replace('\n17/17 checks passed', '')).passed, false)
})
