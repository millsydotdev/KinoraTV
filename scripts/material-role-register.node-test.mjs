import test from 'node:test'
import assert from 'node:assert/strict'
import { preserveMaterialRoleMetadata } from './material-role-register.mjs'

test('inventory refresh preserves curated register and per-surface evidence', () => {
  const previous = {
    sourceCommit: 'curated-source-commit',
    stage03InteractionCascade: { runtimeStatus: 'review remains open' },
    package01Evidence: 'evidence bundle',
    surfaces: [
      { id: 'sidebar', consumerStatus: 'fully-integrated-and-runtime-verified', stage03cEvidence: ['sidebar.png'], ownerNote: 'reviewed' },
      { id: 'retired-role', stage03cEvidence: ['retired.png'] },
    ],
  }
  const generated = {
    sourceCommit: 'generated-commit',
    surfaces: [
      { id: 'sidebar', consumerStatus: 'integrated' },
      { id: 'header', consumerStatus: 'unverified' },
    ],
  }

  assert.deepEqual(preserveMaterialRoleMetadata(previous, generated), {
    sourceCommit: 'curated-source-commit',
    stage03InteractionCascade: { runtimeStatus: 'review remains open' },
    package01Evidence: 'evidence bundle',
    sourceCommit: 'curated-source-commit',
    surfaces: [
      { id: 'sidebar', consumerStatus: 'fully-integrated-and-runtime-verified', stage03cEvidence: ['sidebar.png'], ownerNote: 'reviewed' },
      { id: 'header', consumerStatus: 'unverified' },
    ],
  })
})
