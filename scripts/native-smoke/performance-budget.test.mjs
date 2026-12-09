import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { evaluateMemoryBudget, evaluateMemorySamples, evaluateScrollBudget, evaluateScrollBudgets, readPerformanceBudget, summarizeCombinedRss, summarizeProcessSamples } from './performance-budget.mjs'

test('scroll budget passes at the limit and fails above it', () => {
  assert.deepEqual(evaluateScrollBudget({ p95: 50 }, { maxP95Ms: 50 }), [])
  assert.deepEqual(evaluateScrollBudget({ p95: 51 }, { maxP95Ms: 50 }), ['scroll p95 51 ms exceeds 50 ms'])
})

test('both scroll axes are checked independently against the same limit', () => {
  assert.deepEqual(evaluateScrollBudgets({ vertical: { p95: 21 }, horizontal: { p95: 136 } }, { maxP95Ms: 50 }), [
    'horizontal scroll p95 136 ms exceeds 50 ms',
  ])
})

test('memory budget checks peak, growth, and missing processes', () => {
  const measurements = { Kinora: { peakBytes: 200 * 1048576, growthBytes: 40 * 1048576 } }
  const budget = { Kinora: { maxPeakMiB: 200, maxGrowthMiB: 50 } }
  assert.deepEqual(evaluateMemoryBudget(measurements, budget), [])
  assert.deepEqual(evaluateMemoryBudget(measurements, { Kinora: { maxGrowthMiB: 30 } }), ['Kinora growth 40.0 MiB exceeds 30 MiB'])
  assert.deepEqual(evaluateMemoryBudget({}, budget), ['Kinora memory measurement is missing'])
})

test('reference budget keeps scroll and playback process limits enforceable', () => {
  const budget = readPerformanceBudget(fs.readFileSync(new URL('./performance-budget.json', import.meta.url), 'utf8'))
  assert.deepEqual(evaluateScrollBudget({ p95: 19 }, budget.scroll), [])
  assert.deepEqual(evaluateMemoryBudget({
    kinora: { peakBytes: 224.5 * 1048576, growthBytes: -12 * 1048576 },
    WebKitNetworkProcess: { peakBytes: 67.5 * 1048576, growthBytes: -2 * 1048576 },
    WebKitWebProcess: { peakBytes: 498.4 * 1048576, growthBytes: -30 * 1048576 },
  }, budget.memory), [])
})

test('process summary tracks RSS, file descriptors, and threads across samples', () => {
  const summary = summarizeProcessSamples([
    { processes: [{ process: 'kinora', rssBytes: 100, fdCount: 4, threadCount: 3 }] },
    { processes: [{ process: 'kinora', rssBytes: 140, fdCount: 6, threadCount: 5 }] },
  ])
  assert.deepEqual(summary.kinora, {
    baselineBytes: 100,
    peakBytes: 140,
    finalBytes: 140,
    growthBytes: 40,
    peakFileDescriptors: 6,
    finalFileDescriptors: 6,
    peakThreads: 5,
    finalThreads: 5,
  })
})

test('profile memory budget checks sampled per-process peak and growth', () => {
  assert.deepEqual(evaluateMemorySamples([
    { processes: [
      { process: 'kinora', rssBytes: 250 * 1048576 },
      { process: 'WebKitWebProcess', rssBytes: 500 * 1048576 },
    ] },
    { processes: [
      { process: 'kinora', rssBytes: 303.9 * 1048576 },
      { process: 'WebKitWebProcess', rssBytes: 525 * 1048576 },
    ] },
  ], {
    kinora: { maxPeakMiB: 300, maxGrowthMiB: 100 },
    WebKitWebProcess: { maxPeakMiB: 600, maxGrowthMiB: 100 },
  }), ['kinora peak 303.9 MiB exceeds 300 MiB'])
})

test('combined RSS reports simultaneous process baseline, peak, final, and growth', () => {
  assert.deepEqual(summarizeCombinedRss([
    { processes: [{ rssBytes: 100 }, { rssBytes: 400 }] },
    { processes: [{ rssBytes: 303 }, { rssBytes: 525 }] },
  ]), { baselineBytes: 500, peakBytes: 828, finalBytes: 828, growthBytes: 328 })
})

test('invalid and empty budgets fail closed', () => {
  assert.throws(() => evaluateScrollBudget({ p95: 1 }, { maxP95Ms: 0 }), /positive number/)
  assert.throws(() => evaluateMemoryBudget({}, {}), /at least one process/)
  assert.throws(() => readPerformanceBudget('[]'), /JSON object/)
  assert.throws(() => readPerformanceBudget('{}'), /scroll and\/or memory limits/)
  assert.throws(() => evaluateMemoryBudget({}, { Kinora: { maxGrowth: 10 } }), /maxPeakMiB or maxGrowthMiB/)
})
