import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { evaluateGuideMemory, evaluateMemoryBudget, evaluateScrollBudget, readPerformanceBudget, summarizeProcessSamples } from './performance-budget.mjs'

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

test('invalid and empty budgets fail closed', () => {
  assert.throws(() => evaluateScrollBudget({ p95: 1 }, { maxP95Ms: 0 }), /positive number/)
  assert.throws(() => evaluateMemoryBudget({}, {}), /at least one process/)
  assert.throws(() => readPerformanceBudget('[]'), /JSON object/)
  assert.throws(() => readPerformanceBudget('{}'), /scroll and\/or memory limits/)
  assert.throws(() => evaluateMemoryBudget({}, { Kinora: { maxGrowth: 10 } }), /maxPeakMiB or maxGrowthMiB/)
})


test('Guide resident memory budget checks late spikes and fails closed on incomplete runs', () => {
  const sample = (label, mib) => ({ label, processes: [{ process: 'WebKitWebProcess', rssBytes: mib * 1048576 }] })
  const normal = [sample('cold', 410), sample('stage:guide-ready', 455), sample('stage:post-browse', 510)]
  const budget = { WebKitWebProcess: { maxPeakMiB: 600, maxGrowthMiB: 100 } }
  assert.deepEqual(evaluateGuideMemory(normal, budget), [])
  assert.deepEqual(evaluateGuideMemory([...normal, sample('source-refresh', 641), sample('leaving-guide', 510)], budget), [
    'WebKitWebProcess peak 641.0 MiB exceeds 600 MiB',
  ])
  assert.deepEqual(evaluateGuideMemory(normal.slice(0, 2), budget), [
    'Guide memory trace is incomplete: missing ready or post-browse sample',
  ])
  assert.deepEqual(evaluateGuideMemory([normal[0], normal[1], sample('stage:post-browse', 571)], budget), [
    'WebKitWebProcess growth 116.0 MiB exceeds 100 MiB',
  ])
})

test('Guide budget refuses a marked boundary without a measured WebKit process', () => {
  const complete = (label, mib) => ({ label, processes: [{ process: 'WebKitWebProcess', rssBytes: mib * 1048576 }] })
  const missing = (label) => ({ label, processes: [{ process: 'kinora', rssBytes: 1048576 }] })
  const budget = { WebKitWebProcess: { maxPeakMiB: 600, maxGrowthMiB: 100 } }
  const heading = 'Guide memory trace is incomplete: missing WebKit RSS at '
  assert.deepEqual(evaluateGuideMemory([complete('stage:guide-ready', 450), missing('stage:post-browse')], budget), [
    heading + 'stage:post-browse',
  ])
  assert.deepEqual(evaluateGuideMemory([missing('stage:guide-ready'), complete('stage:post-browse', 80)], budget), [
    heading + 'stage:guide-ready',
  ])
  assert.deepEqual(evaluateGuideMemory([complete('stage:guide-ready', 450), complete('stage:post-browse', 0)], budget), [
    heading + 'stage:post-browse',
  ])
})
