import { describe, expect, it } from 'vitest'
import { claimAutomaticSetupOpen, loadOnboardingRecord, onboardingStorageKey, shouldOfferOnboarding, updateOnboardingRecord } from './onboarding'

function storage(seed: Record<string, string> = {}): Storage {
  const values = new Map(Object.entries(seed))
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value) },
  } as Storage
}

describe('onboarding lifecycle persistence', () => {
  it('migrates completed and resumable legacy setup without deleting the old record', () => {
    const completedStorage = storage({ 'kinora.setup.v1': JSON.stringify({ done: true }) })
    const completed = loadOnboardingRecord(completedStorage, 'default', 42)
    expect(completed.status).toBe('completed')
    expect(completed.completedAt).toBe(42)
    expect(completedStorage.getItem('kinora.setup.v1')).toBe('{"done":true}')

    const resumed = loadOnboardingRecord(storage({ 'kinora.setup.v1': JSON.stringify({ done: false, step: 'guide' }) }), 'default', 43)
    expect(resumed).toMatchObject({ status: 'in_progress', step: 'guide', startedAt: 43 })
  })

  it('preserves an empty legacy setup record for deliberate recovery', () => {
    const local = storage({ 'kinora.setup.v1': '' })

    expect(loadOnboardingRecord(local, 'default', 44)).toMatchObject({ status: 'recovery_required', recoveryIssue: 'corrupt_record' })
    expect(local.getItem('kinora.setup.v1')).toBe('')
    expect(local.getItem(onboardingStorageKey('default'))).toBeNull()
  })

  it.each(['[]', '42', '"setup"', 'true'])('preserves parseable non-record legacy data %s for recovery', (raw) => {
    const local = storage({ 'kinora.setup.v1': raw })

    expect(loadOnboardingRecord(local, 'default', 45)).toMatchObject({ status: 'recovery_required', recoveryIssue: 'corrupt_record' })
    expect(local.getItem('kinora.setup.v1')).toBe(raw)
    expect(local.getItem(onboardingStorageKey('default'))).toBeNull()
  })

  it.each([
    JSON.stringify({ done: 'true' }),
    JSON.stringify({ step: [] }),
    JSON.stringify({ done: false, step: 4 }),
  ])('preserves malformed legacy setup fields %s for recovery', (raw) => {
    const local = storage({ 'kinora.setup.v1': raw })

    expect(loadOnboardingRecord(local, 'default', 46)).toMatchObject({ status: 'recovery_required', recoveryIssue: 'corrupt_record' })
    expect(local.getItem('kinora.setup.v1')).toBe(raw)
    expect(local.getItem(onboardingStorageKey('default'))).toBeNull()
  })

  it('keeps legacy configured installs out of first-run routing without claiming onboarding completed', () => {
    const record = loadOnboardingRecord(storage(), 'default', 1, true)
    expect(record).toMatchObject({ status: 'not_started', legacyConfigured: true })
    expect(shouldOfferOnboarding(record)).toBe(false)
  })

  it('scopes new profile state independently and offers its own setup', () => {
    const local = storage()
    const profile = loadOnboardingRecord(local, 'profile-2', 2, true)
    expect(onboardingStorageKey('profile-2')).toBe('kinora.onboarding.v2.profile-2')
    expect(profile).toMatchObject({ status: 'not_started', legacyConfigured: false })
    expect(shouldOfferOnboarding(profile)).toBe(true)
  })

  it('offers setup once per unfinished profile during the launch session', () => {
    const offeredProfiles = new Set<string>()
    expect(claimAutomaticSetupOpen('default', false, 'not_started', '/', offeredProfiles)).toBe(true)
    expect(claimAutomaticSetupOpen('default', false, 'not_started', '/', offeredProfiles)).toBe(false)
    expect(claimAutomaticSetupOpen('profile-2', false, 'not_started', '/', offeredProfiles)).toBe(true)
    expect(claimAutomaticSetupOpen('profile-2', true, 'not_started', '/', offeredProfiles)).toBe(false)
    expect(claimAutomaticSetupOpen('profile-3', false, 'not_started', '/settings', offeredProfiles)).toBe(false)
    expect(offeredProfiles).toEqual(new Set(['default', 'profile-2']))
  })

  it('does not reopen Setup immediately after a direct Setup visit is paused', () => {
    const offeredProfiles = new Set<string>()

    expect(claimAutomaticSetupOpen('default', false, 'not_started', '/setup', offeredProfiles)).toBe(false)
    expect(claimAutomaticSetupOpen('default', false, 'paused', '/', offeredProfiles)).toBe(false)
    expect(offeredProfiles).toEqual(new Set(['default']))
  })

  it('honours a saved pause at cold launch without marking unfinished setup done', () => {
    const paused = updateOnboardingRecord(loadOnboardingRecord(storage(), 'default', 1), { status: 'paused', step: 'appearance' }, 2)
    expect(shouldOfferOnboarding(paused)).toBe(true)

    const offeredProfiles = new Set<string>()
    expect(claimAutomaticSetupOpen('default', false, paused.status, '/', offeredProfiles)).toBe(false)
    expect(offeredProfiles.size).toBe(0)
    // Opening Setup directly is still possible and marks this profile offered for this launch.
    expect(claimAutomaticSetupOpen('default', false, paused.status, '/setup', offeredProfiles)).toBe(false)
    expect(offeredProfiles.has('default')).toBe(true)
    expect(paused.step).toBe('appearance')
  })

  it.each(['not_started', 'in_progress', 'recovery_required'] as const)('continues to offer eligible %s setup at cold launch', (status) => {
    expect(claimAutomaticSetupOpen('default', false, status, '/', new Set())).toBe(true)
  })

  it('records explicit completion time and clears it when a journey is reopened', () => {
    const started = updateOnboardingRecord(loadOnboardingRecord(storage(), 'default', 1), { status: 'in_progress' }, 2)
    expect(started.startedAt).toBe(2)
    const completed = updateOnboardingRecord(started, { status: 'completed' }, 3)
    expect(completed.completedAt).toBe(3)
    const reopened = updateOnboardingRecord(completed, { status: 'in_progress' }, 4)
    expect(reopened.completedAt).toBeNull()
    expect(shouldOfferOnboarding(reopened)).toBe(true)
  })

  it('restores recovery state and bounded setup progress fields', () => {
    const record = loadOnboardingRecord(storage({
      'kinora.onboarding.v2': JSON.stringify({
        version: 2,
        status: 'recovery_required',
        completedSteps: ['welcome', 'channels', '../unsafe', 7],
        pendingOperations: ['guide-import'],
        unresolvedRequirements: ['source-access'],
      }),
    }), 'default', 5)
    expect(record).toMatchObject({
      status: 'recovery_required',
      completedSteps: ['welcome', 'channels'],
      pendingOperations: ['guide-import'],
      unresolvedRequirements: ['source-access'],
    })
    expect(shouldOfferOnboarding(record)).toBe(true)
  })

  it('restores the reason and resume state for persisted recovery records', () => {
    const record = loadOnboardingRecord(storage({
      [onboardingStorageKey('default')]: JSON.stringify({
        version: 2,
        status: 'recovery_required',
        recoveryIssue: 'persistence_failed',
        recoveryResumeStatus: 'paused',
      }),
    }), 'default', 5)

    expect(record).toMatchObject({
      status: 'recovery_required',
      recoveryIssue: 'persistence_failed',
      recoveryResumeStatus: 'paused',
      persistence: 'failed',
    })
  })

  it('preserves malformed and unsupported records for deliberate recovery', () => {
    const malformed = '{not-json'
    const broken = storage({ [onboardingStorageKey('default')]: malformed })
    expect(loadOnboardingRecord(broken, 'default').recoveryIssue).toBe('corrupt_record')
    expect(broken.getItem(onboardingStorageKey('default'))).toBe(malformed)

    const future = JSON.stringify({ version: 99, status: 'completed' })
    const newer = storage({ [onboardingStorageKey('default')]: future })
    expect(loadOnboardingRecord(newer, 'default').recoveryIssue).toBe('unsupported_version')
    expect(newer.getItem(onboardingStorageKey('default'))).toBe(future)
  })

  it('preserves an empty stored record as corrupt for deliberate recovery', () => {
    const broken = storage({ [onboardingStorageKey('default')]: '' })

    expect(loadOnboardingRecord(broken, 'default', 5)).toMatchObject({ status: 'recovery_required', recoveryIssue: 'corrupt_record' })
    expect(broken.getItem(onboardingStorageKey('default'))).toBe('')
  })

  it.each([
    { step: 42 },
    { interests: 'tv' },
    { path: 'quick' },
    { completedSteps: 'channels' },
    { startedAt: 'yesterday' },
    { completedAt: false },
    { updatedAt: null },
    { legacyConfigured: 'false' },
    { recoveryIssue: 'unknown' },
    { status: 'recovery_required', recoveryResumeStatus: 'recovery_required' },
  ])('preserves malformed current setup fields %o for deliberate recovery', (fields) => {
    const raw = JSON.stringify({ version: 2, status: 'in_progress', ...fields })
    const local = storage({ [onboardingStorageKey('default')]: raw })

    expect(loadOnboardingRecord(local, 'default', 6)).toMatchObject({ status: 'recovery_required', recoveryIssue: 'corrupt_record' })
    expect(local.getItem(onboardingStorageKey('default'))).toBe(raw)
  })

  it('reports inaccessible storage and a failed initial write without pretending setup is new', () => {
    const unreadable = { getItem: () => { throw new Error('blocked') }, setItem: () => {} } as unknown as Storage
    expect(loadOnboardingRecord(unreadable, 'default')).toMatchObject({ status: 'recovery_required', recoveryIssue: 'storage_unavailable', persistence: 'failed' })

    const unwritable = { getItem: () => null, setItem: () => { throw new Error('full') } } as unknown as Storage
    expect(loadOnboardingRecord(unwritable, 'default')).toMatchObject({ status: 'recovery_required', recoveryIssue: 'persistence_failed', persistence: 'failed' })
  })
})
