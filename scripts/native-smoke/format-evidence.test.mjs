import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluateHevcFixture } from './format-evidence.mjs'

const base = {
  mimeSupported: true,
  sourceChanged: true,
  routeMatches: true,
  fixtureRequested: true,
  playheadSeconds: 2,
  paused: false,
  readyState: 3,
  width: 640,
  height: 360,
  decodedFrames: 20,
  presentedCurrentSource: true,
  recoveryPhase: '',
  diagnosis: '',
}

test('HEVC status text cannot replace observed decode when MIME reports support', () => {
  const outcome = evaluateHevcFixture({
    ...base,
    playheadSeconds: 0,
    paused: true,
    readyState: 0,
    width: 0,
    height: 0,
    decodedFrames: 0,
    recoveryPhase: 'failed',
    diagnosis: 'The stream could not be decoded.',
  })
  assert.deepEqual(outcome, {
    passed: false,
    outcome: 'no decoded frames or explicit unsupported diagnosis',
  })
})

test('actual advanced decoded HEVC frames pass even when MIME probing disagrees', () => {
  assert.equal(evaluateHevcFixture({ ...base, mimeSupported: false }).passed, true)
})

test('unsupported is accepted only with a matching runtime refusal and diagnosis', () => {
  assert.deepEqual(evaluateHevcFixture({
    ...base,
    mimeSupported: false,
    playheadSeconds: 0,
    paused: true,
    readyState: 0,
    width: 0,
    height: 0,
    decodedFrames: 0,
    recoveryPhase: 'unsupported',
    diagnosis: 'Your system has no decoder for this video format.',
  }), {
    passed: true,
    outcome: 'unsupported with explicit recovery diagnosis',
  })
})

test('a generic error or non-decoding loading state does not pass as unsupported', () => {
  const incomplete = {
    ...base,
    mimeSupported: false,
    playheadSeconds: 0,
    paused: true,
    readyState: 0,
    width: 0,
    height: 0,
    decodedFrames: 0,
  }
  assert.equal(evaluateHevcFixture({ ...incomplete, recoveryPhase: 'failed', diagnosis: 'Network error.' }).passed, false)
  assert.equal(evaluateHevcFixture({ ...incomplete, recoveryPhase: 'buffering', diagnosis: 'Loading.' }).passed, false)
})

test('decoded frames from the prior source or a different route cannot satisfy HEVC evidence', () => {
  assert.equal(evaluateHevcFixture({ ...base, sourceChanged: false }).passed, false)
  assert.equal(evaluateHevcFixture({ ...base, routeMatches: false }).passed, false)
  assert.equal(evaluateHevcFixture({ ...base, fixtureRequested: false }).passed, false)
  assert.equal(evaluateHevcFixture({ ...base, presentedCurrentSource: false }).passed, false)
})
