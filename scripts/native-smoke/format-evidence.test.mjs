import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluateHevcFixture } from './format-evidence.mjs'

const base = {
  mimeSupported: true,
  sourceChanged: true,
  routeMatches: true,
  fixtureRequested: true,
  fixtureMediaFetched: true,
  playheadSeconds: 2,
  paused: false,
  readyState: 3,
  width: 640,
  height: 360,
  decodedFrameDelta: 20,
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
    decodedFrameDelta: 0,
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
    decodedFrameDelta: 0,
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
    decodedFrameDelta: 0,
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

test('cumulative pre-switch frames and playlist-only requests cannot prove HEVC decode', () => {
  assert.equal(evaluateHevcFixture({ ...base, decodedFrameDelta: 0 }).passed, false)
  assert.equal(evaluateHevcFixture({ ...base, fixtureMediaFetched: false }).passed, false)
  assert.equal(evaluateHevcFixture({ ...base, fixtureRequested: false, mimeSupported: false, recoveryPhase: 'unsupported', diagnosis: 'No HEVC decoder' }).passed, false)
})

test('explicit unsupported can be proven before media segments are fetched', () => {
  assert.equal(evaluateHevcFixture({
    ...base,
    fixtureMediaFetched: false,
    mimeSupported: false,
    playheadSeconds: 0,
    paused: true,
    readyState: 0,
    width: 0,
    height: 0,
    decodedFrameDelta: 0,
    recoveryPhase: 'unsupported',
    diagnosis: 'No HEVC decoder available.',
  }).passed, true)
})


test('malformed decoder counters and dimensions cannot satisfy decoded-frame evidence', () => {
  for (const [field, value] of [
    ['readyState', '3'], ['readyState', Infinity], ['width', '640'], ['width', Infinity],
    ['height', NaN], ['height', Infinity], ['decodedFrameDelta', '20'], ['decodedFrameDelta', Infinity],
  ]) {
    assert.equal(evaluateHevcFixture({ ...base, [field]: value }).passed, false, `${field}=${String(value)} must not count as decoded evidence`)
  }
})
