import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluateVideoQualitySample } from './video-quality-evidence.mjs'

test('missing quality telemetry cannot pass an active-video native witness', () => {
  for (const sample of [null, undefined]) assert.equal(evaluateVideoQualitySample(sample).passed, false)
})

test('finite positive samples preserve the existing dropped-frame threshold', () => {
  assert.equal(evaluateVideoQualitySample({ total: 100, dropped: 5 }).passed, true)
  assert.equal(evaluateVideoQualitySample({ total: 100, dropped: 11 }).passed, false)
})

test('zero, malformed and impossible counters fail closed', () => {
  for (const sample of [
    { total: 0, dropped: 0 }, { total: '100', dropped: 0 }, { total: Infinity, dropped: 0 },
    { total: 100, dropped: '0' }, { total: 100, dropped: NaN }, { total: 100, dropped: Infinity },
    { total: 100, dropped: -1 }, { total: 100, dropped: 101 },
  ]) assert.equal(evaluateVideoQualitySample(sample).passed, false, JSON.stringify(sample))
})
