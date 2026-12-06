import { describe, expect, it } from 'vitest'
import { loadOnboardingRecord, onboardingStorageKey, shouldOfferOnboarding, updateOnboardingRecord } from './onboarding'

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

  it('reports inaccessible storage and a failed initial write without pretending setup is new', () => {
    const unreadable = { getItem: () => { throw new Error('blocked') }, setItem: () => {} } as unknown as Storage
    expect(loadOnboardingRecord(unreadable, 'default')).toMatchObject({ status: 'recovery_required', recoveryIssue: 'storage_unavailable', persistence: 'failed' })

    const unwritable = { getItem: () => null, setItem: () => { throw new Error('full') } } as unknown as Storage
    expect(loadOnboardingRecord(unwritable, 'default')).toMatchObject({ status: 'recovery_required', recoveryIssue: 'persistence_failed', persistence: 'failed' })
  })
})
