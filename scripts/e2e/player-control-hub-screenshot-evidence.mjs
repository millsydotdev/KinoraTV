import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

export function createPlayerScreenshotEvidence({
  filename, bytes, sourceCommit, distIndexSha256, runtime, viewport, mountedSurface, preferences, sourceFixture,
}) {
  assert.equal(typeof filename, 'string')
  assert.ok(Buffer.isBuffer(bytes), 'Screenshot evidence must hash the exact PNG bytes written to disk')
  assert.match(sourceCommit, /^[a-f0-9]{40}$/)
  assert.match(distIndexSha256, /^[a-f0-9]{64}$/)
  assert.ok(runtime && typeof runtime.node === 'string' && typeof runtime.chromium === 'string')
  assert.ok(viewport && Number.isFinite(viewport.width) && Number.isFinite(viewport.height) && Number.isFinite(viewport.dpr))
  assert.equal(typeof mountedSurface, 'string')
  assert.equal(typeof preferences, 'string')
  assert.equal(typeof sourceFixture, 'string')
  return {
    filename,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    sourceCommit,
    distIndexSha256,
    runtime,
    viewport,
    mountedSurface,
    preferences,
    sourceFixture,
  }
}
