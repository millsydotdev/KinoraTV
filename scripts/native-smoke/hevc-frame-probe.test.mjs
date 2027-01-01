import assert from 'node:assert/strict'
import test from 'node:test'
import { installHevcFrameProbe } from './hevc-frame-probe.mjs'

function fixture() {
  let nextId = 0
  const callbacks = new Map()
  const listeners = new Map()
  const cancelled = []
  const video = {
    currentSrc: 'blob:hevc',
    currentTime: 0.5,
    isConnected: true,
    requestVideoFrameCallback(callback) {
      const id = ++nextId
      callbacks.set(id, callback)
      return id
    },
    cancelVideoFrameCallback(id) {
      cancelled.push(id)
      callbacks.delete(id)
    },
    addEventListener(name, callback) {
      const rows = listeners.get(name) ?? new Set()
      rows.add(callback)
      listeners.set(name, rows)
    },
    removeEventListener(name, callback) { listeners.get(name)?.delete(callback) },
  }
  return {
    video,
    callbacks,
    cancelled,
    dispatch(name) { for (const callback of [...(listeners.get(name) ?? [])]) callback() },
    frame(id, metadata = { presentedFrames: 0 }) {
      const callback = callbacks.get(id)
      assert.ok(callback, `expected pending frame callback ${id}`)
      callbacks.delete(id)
      callback(0, metadata)
    },
  }
}

test('frame probe cancels promptly when the media element starts a different source', () => {
  const f = fixture()
  const probe = installHevcFrameProbe(f.video, 'blob:hevc')
  f.video.currentSrc = 'blob:alternate'
  f.dispatch('loadstart')
  assert.deepEqual(f.cancelled, [1])
  assert.equal(f.callbacks.size, 0)
  probe.cancel()
  assert.deepEqual(f.cancelled, [1])
})

test('frame probe stops if a callback observes a different current source', () => {
  const f = fixture()
  installHevcFrameProbe(f.video, 'blob:hevc')
  f.video.currentSrc = 'blob:alternate'
  f.frame(1)
  assert.equal(f.callbacks.size, 0)
  assert.deepEqual(f.cancelled, []) // callback 1 was already consumed
})

test('frame probe records only the expected source then removes its listeners', () => {
  const f = fixture()
  const probe = installHevcFrameProbe(f.video, 'blob:hevc')
  f.video.currentTime = 2
  f.frame(1, { presentedFrames: 4 })
  assert.deepEqual({
    observedSource: probe.observedSource,
    presentedFrames: probe.presentedFrames,
    playheadSeconds: probe.playheadSeconds,
  }, { observedSource: 'blob:hevc', presentedFrames: 4, playheadSeconds: 2 })
  assert.equal(f.callbacks.size, 0)
  f.video.currentSrc = 'blob:alternate'
  f.dispatch('loadstart')
  assert.equal(f.callbacks.size, 0)
})

test('explicit phase cleanup cancels the outstanding callback and is idempotent', () => {
  const f = fixture()
  const probe = installHevcFrameProbe(f.video, 'blob:hevc')
  probe.cancel()
  probe.cancel()
  assert.deepEqual(f.cancelled, [1])
  assert.equal(f.callbacks.size, 0)
})

test('probe does not register when cancellation support is missing', () => {
  const f = fixture()
  f.video.cancelVideoFrameCallback = undefined
  const probe = installHevcFrameProbe(f.video, 'blob:hevc')
  assert.equal(probe.supported, false)
  assert.equal(f.callbacks.size, 0)
})
