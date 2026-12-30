import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { identifyNativeBinary } from './native-binary-identity.mjs'

test('native binary identity binds the canonical file path, byte count, and SHA-256', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'kinora-binary-identity-'))
  try {
    const file = join(directory, 'kinora-fixture')
    const bytes = Buffer.from('synthetic native executable identity fixture\n')
    writeFileSync(file, bytes)
    assert.deepEqual(await identifyNativeBinary(file), {
      path: file,
      sizeBytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    })
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('native binary identity rejects missing and non-file inputs', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'kinora-binary-identity-'))
  try {
    await assert.rejects(identifyNativeBinary(join(directory, 'missing')), /ENOENT/)
    await assert.rejects(identifyNativeBinary(directory), /not a regular file/)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
