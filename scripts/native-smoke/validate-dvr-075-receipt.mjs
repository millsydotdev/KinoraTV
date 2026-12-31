import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const EXPECTED_DVR_075_PASSES = Object.freeze([
  'app starts',
  'no CSP violations',
  'dvr075 exact configured quota and actual native disk capacity distinguished',
  'dvr075 past schedule does not imply catch-up or recording eligibility',
  'dvr075 real atomic-write obstruction refuses schedule without ghost row or files',
  'dvr075 exact padding-only overlap requires explicit consent and preserves first owner',
  'dvr075 exact scheduled identity, programme timestamps and padding survive document reload',
  'dvr075 cancellation affects exactly selected durable scheduled owner',
  'dvr075 exact confirmed deletion survives reload and leaves other owner untouched',
  'dvr075 obstructed series-rule save rolls back native and durable ownership without ghost rule',
  'dvr075 authored rule persists exact retention, episode limit and padding through native handler',
  'dvr075 series-rule owner and retention policy survive a cold document reload',
  'dvr075 pause and resume preserve exact durable series-rule identity and policy',
  'dvr075 edit updates retained-age and episode caps for the same durable rule owner',
  'dvr075 deleting series rule removes only its owner and preserves unrelated scheduled recording',
  'dvr075 automatic series match creates exact native and durable scheduled EPG owner',
  'dvr075 production HLS completion and background quota cleanup preserve protected owner',
])

const prefix = 'PASS  [dev:dvr-075] '

export function validateDvr075Receipt(text) {
  if (typeof text !== 'string') return { passed: false, reason: 'receipt text is missing' }
  const lines = text.split(/\r?\n/)
  const summaries = lines.filter(line => /^\d+\/\d+ checks passed$/.test(line))
  if (summaries.length !== 1 || summaries[0] !== '17/17 checks passed') {
    return { passed: false, reason: 'exactly one non-contradictory 17/17 summary is required' }
  }
  if (lines.some(line => line.includes('[dev:dvr-075]') && /\b(?:FAIL|SKIP|NOT RUN)\b/.test(line))) {
    return { passed: false, reason: 'DVR phase contains failed, skipped, or not-run evidence' }
  }

  const phasePasses = lines.filter(line => line.startsWith(prefix))
  if (lines.slice(lines.indexOf(summaries[0]) + 1).some(line => line.startsWith(prefix))) {
    return { passed: false, reason: 'DVR terminal summary preceded a phase PASS' }
  }
  const actual = phasePasses.map(line => line.slice(prefix.length))
  const counts = new Map()
  for (const description of actual) counts.set(description, (counts.get(description) ?? 0) + 1)
  const missingOrDuplicate = EXPECTED_DVR_075_PASSES.filter(description => counts.get(description) !== 1)
  const unexpected = actual.filter(description => !EXPECTED_DVR_075_PASSES.includes(description))
  if (actual.length !== 17 || missingOrDuplicate.length || unexpected.length) {
    return {
      passed: false,
      reason: 'exact 17-line phase PASS inventory mismatch',
      missingOrDuplicate,
      unexpected,
      actualCount: actual.length,
    }
  }
  return { passed: true, passCount: actual.length, summaryCount: summaries.length }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  let text
  try {
    if (process.argv.length !== 3) throw new Error('one receipt path is required')
    text = readFileSync(process.argv[2], 'utf8')
  } catch {
    console.error('FAIL: exact DVR receipt is unavailable')
    process.exitCode = 1
  }
  if (text !== undefined) {
    const result = validateDvr075Receipt(text)
    if (!result.passed) {
      console.error('FAIL: ' + result.reason)
      process.exitCode = 1
    } else {
      console.log('PASS: exact 17-line DVR phase inventory and 17/17 summary verified')
    }
  }
}
