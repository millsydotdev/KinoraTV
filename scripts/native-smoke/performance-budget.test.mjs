import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluateMemoryBudget, evaluateScrollBudget, readPerformanceBudget, summarizeProcessSamples } from './performance-budget.mjs'

test('scroll budget passes at the limit and fails above it', () => {
  assert.deepEqual(evaluateScrollBudget({ p95: 50 }, { maxP95Ms: 50 }), [])
  assert.deepEqual(evaluateScrollBudget({ p95: 51 }, { maxP95Ms: 50 }), ['scroll p95 51 ms exceeds 50 ms'])
})

test('memory budget checks peak, growth, and missing processes', () => {
  const measurements = { Kinora: { peakBytes: 200 * 1048576, growthBytes: 40 * 1048576 } }
  const budget = { Kinora: { maxPeakMiB: 200, maxGrowthMiB: 50 } }
  assert.deepEqual(evaluateMemoryBudget(measurements, budget), [])
  assert.deepEqual(evaluateMemoryBudget(measurements, { Kinora: { maxGrowthMiB: 30 } }), ['Kinora growth 40.0 MiB exceeds 30 MiB'])
  assert.deepEqual(evaluateMemoryBudget({}, budget), ['Kinora memory measurement is missing'])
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

test('invalid and empty budgets fail closed', () => {
  assert.throws(() => evaluateScrollBudget({ p95: 1 }, { maxP95Ms: 0 }), /positive number/)
  assert.throws(() => evaluateMemoryBudget({}, {}), /at least one process/)
  assert.throws(() => readPerformanceBudget('[]'), /JSON object/)
  assert.throws(() => readPerformanceBudget('{}'), /scroll and\/or memory limits/)
  assert.throws(() => evaluateMemoryBudget({}, { Kinora: { maxGrowth: 10 } }), /maxPeakMiB or maxGrowthMiB/)
})
