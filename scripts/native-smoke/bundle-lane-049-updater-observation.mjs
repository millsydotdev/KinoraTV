import assert from 'node:assert/strict'

export const STAGING_UPDATES_DISABLED = 'Staging updates are disabled until a signed staging manifest is available.'
const WRONG_LANE = "Update manifest is outside the installed bundle's release lane."

// Validates values captured from the real package UI and native IPC. It does
// not create or simulate a native receipt; callers supply the observed values.
export function assertUpdaterLaneObservation({ lane, label, switchPresent, autoBefore, autoAfter, channel, controlCount, uiText, laneCheck, installCheck }) {
  assert.ok(lane === 'production' || lane === 'staging', 'unknown installed updater lane')

  if (lane === 'staging') {
    assert.equal(switchPresent, false, 'staging must not expose automatic updater controls')
    assert.equal(autoBefore, null)
    assert.equal(autoAfter, null)
    assert.equal(channel, null, 'staging must not expose a release channel selector')
    assert.equal(controlCount, 0, 'staging update row must contain no interactive updater controls')
    assert.ok(uiText.includes(STAGING_UPDATES_DISABLED), 'staging disabled status must be visible')
    assert.deepEqual(laneCheck, { code: 'blocked', message: STAGING_UPDATES_DISABLED })
    assert.deepEqual(installCheck, { code: 'blocked', message: STAGING_UPDATES_DISABLED })
    return true
  }

  assert.equal(switchPresent, true, 'production must expose its updater preference')
  assert.equal(autoBefore, label === 'production-reopen' ? 'false' : 'true')
  assert.equal(autoAfter, 'false', 'production automatic checks must be disabled for the isolation run')
  assert.equal(channel, 'stable')
  assert.deepEqual(laneCheck, { code: 'blocked', message: WRONG_LANE })
  assert.equal(installCheck, null, 'production operator must not attempt an update installation')
  return true
}
