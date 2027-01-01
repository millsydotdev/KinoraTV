import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolvePlayerPreview } from './player-control-hub-preview.mjs'

test('reuses a verified loopback preview without owning or spawning it', () => {
  assert.deepEqual(resolvePlayerPreview({ origin: 'http://127.0.0.1:4213/' }), {
    origin: 'http://127.0.0.1:4213',
    owned: false,
    port: 4213,
  })
})

test('retains standalone owned preview behavior when no origin is supplied', () => {
  assert.deepEqual(resolvePlayerPreview({ port: '4271' }), {
    origin: 'http://127.0.0.1:4271',
    owned: true,
    port: 4271,
  })
})

test('rejects non-loopback, non-HTTP, credentialed, or path-scoped external previews', () => {
  for (const origin of [
    'https://127.0.0.1:4213/',
    'http://localhost:4213/',
    'http://127.0.0.1:0/',
    'http://127.0.0.1:4213/path',
    'http://user@127.0.0.1:4213/',
    'http://127.0.0.1:4213/?x=1',
  ]) assert.throws(() => resolvePlayerPreview({ origin }), /loopback HTTP preview/)
})

test('rejects invalid owned preview ports', () => {
  assert.throws(() => resolvePlayerPreview({ port: '0' }), /valid TCP port/)
  assert.throws(() => resolvePlayerPreview({ port: '65536' }), /valid TCP port/)
})
