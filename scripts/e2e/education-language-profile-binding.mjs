import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const PROFILE_BUCKETS = [
  'activeProfileId', 'profiles',
  'defaultState', 'childState',
  'defaultPreferences', 'childPreferences',
  'defaultOnboarding', 'childOnboarding',
]

export function profileStateSha256(snapshot) {
  assert.ok(snapshot && typeof snapshot === 'object', 'profile snapshot is required')
  assert.ok(PROFILE_BUCKETS.every((key) => Object.hasOwn(snapshot, key)), 'profile snapshot must include both default and child buckets')
  return createHash('sha256').update(JSON.stringify(snapshot)).digest('hex')
}

export function profileSnapshotUnchanged(before, after) {
  return PROFILE_BUCKETS.every((key) => before?.[key] === after?.[key])
}
