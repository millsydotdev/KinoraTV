export const ONBOARDING_VERSION = 2
export const ONBOARDING_LEGACY_KEY = 'kinora.setup.v1'

export type OnboardingStatus = 'not_started' | 'in_progress' | 'paused' | 'deferred' | 'completed' | 'cancelled' | 'recovery_required'
export type OnboardingPath = 'easy' | 'advanced' | null
export type OnboardingInterest = 'tv' | 'films' | 'music' | 'radio' | 'podcasts' | 'books' | 'audiobooks'
export type OnboardingRecoveryIssue = 'corrupt_record' | 'unsupported_version' | 'storage_unavailable' | 'storage_conflict' | 'persistence_failed'
export type OnboardingPersistence = 'durable' | 'session_only' | 'failed' | 'corrupted'

export interface OnboardingRecord {
  version: 2
  status: OnboardingStatus
  path: OnboardingPath
  step: string
  interests: OnboardingInterest[]
  completedSteps: string[]
  pendingOperations: string[]
  unresolvedRequirements: string[]
  startedAt: number | null
  updatedAt: number
  completedAt: number | null
  legacyConfigured: boolean
  recoveryIssue: OnboardingRecoveryIssue | null
  recoveryResumeStatus: OnboardingStatus | null
  persistence: OnboardingPersistence
}

const statusValues = new Set<OnboardingStatus>(['not_started', 'in_progress', 'paused', 'deferred', 'completed', 'cancelled', 'recovery_required'])
const interestValues = new Set<OnboardingInterest>(['tv', 'films', 'music', 'radio', 'podcasts', 'books', 'audiobooks'])
const recoveryIssueValues = new Set<OnboardingRecoveryIssue>(['corrupt_record', 'unsupported_version', 'storage_unavailable', 'storage_conflict', 'persistence_failed'])

export function onboardingStorageKey(profileId: string): string {
  return profileId === 'default' ? 'kinora.onboarding.v2' : `kinora.onboarding.v2.${profileId}`
}

export function emptyOnboardingRecord(now = Date.now()): OnboardingRecord {
  return {
    version: ONBOARDING_VERSION,
    status: 'not_started',
    path: null,
    step: 'welcome',
    interests: [],
    completedSteps: [],
    pendingOperations: [],
    unresolvedRequirements: [],
    startedAt: null,
    updatedAt: now,
    completedAt: null,
    legacyConfigured: false,
    recoveryIssue: null,
    recoveryResumeStatus: null,
    persistence: 'durable',
  }
}

function parseRecord(raw: string, now: number): OnboardingRecord | null {
  try {
    const value = JSON.parse(raw) as Partial<OnboardingRecord>
    if (value.version !== ONBOARDING_VERSION || !value.status || !statusValues.has(value.status)) return null
    if (value.path !== undefined && value.path !== null && value.path !== 'easy' && value.path !== 'advanced') return null
    if (value.step !== undefined && (typeof value.step !== 'string' || value.step.length > 80)) return null
    if (value.interests !== undefined && !Array.isArray(value.interests)) return null
    if ([value.completedSteps, value.pendingOperations, value.unresolvedRequirements].some((items) => items !== undefined && !Array.isArray(items))) return null
    if ((value.startedAt !== undefined && value.startedAt !== null && typeof value.startedAt !== 'number') || (value.completedAt !== undefined && value.completedAt !== null && typeof value.completedAt !== 'number') || (value.updatedAt !== undefined && typeof value.updatedAt !== 'number')) return null
    if (value.legacyConfigured !== undefined && typeof value.legacyConfigured !== 'boolean') return null
    if (value.recoveryIssue !== undefined && value.recoveryIssue !== null && (value.status !== 'recovery_required' || !recoveryIssueValues.has(value.recoveryIssue))) return null
    if (value.recoveryResumeStatus !== undefined && value.recoveryResumeStatus !== null && (value.status !== 'recovery_required' || !statusValues.has(value.recoveryResumeStatus) || value.recoveryResumeStatus === 'recovery_required')) return null
    const recoveryIssue = value.status === 'recovery_required' && typeof value.recoveryIssue === 'string' && recoveryIssueValues.has(value.recoveryIssue)
      ? value.recoveryIssue
      : value.status === 'recovery_required' ? 'corrupt_record' : null
    return {
      ...emptyOnboardingRecord(now),
      ...value,
      version: ONBOARDING_VERSION,
      path: value.path === 'easy' || value.path === 'advanced' ? value.path : null,
      step: typeof value.step === 'string' && value.step.length <= 80 ? value.step : 'welcome',
      interests: Array.isArray(value.interests) ? [...new Set(value.interests.filter((interest): interest is OnboardingInterest => typeof interest === 'string' && interestValues.has(interest as OnboardingInterest)))] : [],
      completedSteps: readIdentifiers(value.completedSteps),
      pendingOperations: readIdentifiers(value.pendingOperations),
      unresolvedRequirements: readIdentifiers(value.unresolvedRequirements),
      startedAt: typeof value.startedAt === 'number' ? value.startedAt : null,
      updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : now,
      completedAt: typeof value.completedAt === 'number' ? value.completedAt : null,
      legacyConfigured: value.legacyConfigured === true,
      recoveryIssue,
      recoveryResumeStatus: value.status === 'recovery_required' ? value.recoveryResumeStatus ?? null : null,
      persistence: recoveryIssue === 'persistence_failed' || recoveryIssue === 'storage_unavailable' || recoveryIssue === 'storage_conflict'
        ? 'failed'
        : recoveryIssue ? 'corrupted' : 'durable',
    }
  } catch {
    return null
  }
}

function readIdentifiers(value: unknown): string[] {
  return Array.isArray(value)
    ? [...new Set(value.filter((item): item is string => typeof item === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(item)))].slice(0, 64)
    : []
}

export function loadOnboardingRecord(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  profileId: string,
  now = Date.now(),
  existingConfiguration = false,
): OnboardingRecord {
  const key = onboardingStorageKey(profileId)
  let current: string | null
  try {
    current = storage.getItem(key)
  } catch {
    return recoveryRecord(now, 'storage_unavailable')
  }
  if (current !== null) {
    const parsed = parseRecord(current, now)
    if (parsed) return observeCheckpoint(parsed, key, current)
    let issue: OnboardingRecoveryIssue = 'corrupt_record'
    try {
      const version = (JSON.parse(current) as { version?: unknown }).version
      if (typeof version === 'number' && version !== ONBOARDING_VERSION) issue = 'unsupported_version'
    } catch { /* Keep the corrupt record untouched for recovery. */ }
    return observeCheckpoint(recoveryRecord(now, issue), key, current)
  }

  const record = emptyOnboardingRecord(now)
  let legacyRaw: string | null | undefined
  if (profileId === 'default') {
    try { legacyRaw = storage.getItem(ONBOARDING_LEGACY_KEY) } catch { return recoveryRecord(now, 'storage_unavailable') }
    if (legacyRaw !== null) {
      try {
        const parsed: unknown = JSON.parse(legacyRaw)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return observeCheckpoint(recoveryRecord(now, 'corrupt_record'), key, null, legacyRaw)
        const legacy = parsed as { done?: unknown; step?: unknown }
        if (legacy.done !== undefined && typeof legacy.done !== 'boolean') return observeCheckpoint(recoveryRecord(now, 'corrupt_record'), key, null, legacyRaw)
        if (legacy.step !== undefined && typeof legacy.step !== 'string') return observeCheckpoint(recoveryRecord(now, 'corrupt_record'), key, null, legacyRaw)
        if (legacy.done === true) {
          record.status = 'completed'
          record.completedAt = now
        } else if (typeof legacy.step === 'string' && legacy.step) {
          record.status = 'in_progress'
          record.step = legacy.step.slice(0, 80)
          record.startedAt = now
        }
      } catch {
        return observeCheckpoint(recoveryRecord(now, 'corrupt_record'), key, null, legacyRaw)
      }
    } else {
      record.legacyConfigured = existingConfiguration
    }
  }

  observeCheckpoint(record, key, null, legacyRaw)
  return persistOnboardingRecord(storage, profileId, record, record)
}

// Keep the exact observed checkpoint outside the JSON record. A retry after a
// failed write may still see its own bytes if only the readback was denied.
interface Checkpoint {
  key: string
  previous: string | null
  legacy?: string | null
  attempted?: string
}
const checkpoints = new WeakMap<OnboardingRecord, Checkpoint>()

function observeCheckpoint(record: OnboardingRecord, key: string, previous: string | null, legacy?: string | null) {
  checkpoints.set(record, { key, previous, legacy })
  return record
}

export function persistOnboardingRecord(
  storage: Pick<Storage, 'getItem' | 'setItem'>, profileId: string,
  current: OnboardingRecord, next: OnboardingRecord,
  stillOwned: () => boolean = () => true,
): OnboardingRecord {
  const key = onboardingStorageKey(profileId)
  const expected = checkpoints.get(current)
  if (!expected || expected.key !== key) return recoveryRecord(next.updatedAt, 'storage_unavailable')
  let previous: string | null
  try {
    previous = storage.getItem(key)
    if ((previous !== expected.previous && previous !== expected.attempted) ||
        (previous === null && expected.legacy !== undefined && storage.getItem(ONBOARDING_LEGACY_KEY) !== expected.legacy)) {
      return recoveryRecord(next.updatedAt, 'storage_conflict')
    }
  } catch { return recoveryRecord(next.updatedAt, 'storage_unavailable') }
  if (!stillOwned()) return recoveryRecord(next.updatedAt, 'storage_unavailable')
  const attempted = JSON.stringify(next)
  try {
    storage.setItem(key, attempted)
    if (storage.getItem(key) === attempted) return observeCheckpoint(next, key, attempted)
  } catch { /* Keep the exact retry intent if writing or confirmation failed. */ }
  const failure: OnboardingRecord = {
    ...next, status: 'recovery_required', recoveryIssue: 'persistence_failed',
    recoveryResumeStatus: next.status, persistence: 'failed',
  }
  checkpoints.set(failure, { key, previous, legacy: expected.legacy, attempted })
  return failure
}

function recoveryRecord(now: number, issue: OnboardingRecoveryIssue): OnboardingRecord {
  return { ...emptyOnboardingRecord(now), status: 'recovery_required', recoveryIssue: issue, persistence: issue === 'corrupt_record' || issue === 'unsupported_version' ? 'corrupted' : 'failed' }
}

export function updateOnboardingRecord(record: OnboardingRecord, changes: Partial<OnboardingRecord>, now = Date.now()): OnboardingRecord {
  const next: OnboardingRecord = { ...record, ...changes, version: ONBOARDING_VERSION, updatedAt: now }
  if (changes.status === 'completed') next.completedAt = now
  if (changes.status && changes.status !== 'completed') next.completedAt = null
  if (changes.status === 'in_progress' && !next.startedAt) next.startedAt = now
  return next
}

export function shouldOfferOnboarding(record: OnboardingRecord): boolean {
  return record.status === 'recovery_required' || (!record.legacyConfigured && (record.status === 'not_started' || record.status === 'in_progress' || record.status === 'paused'))
}

export function claimAutomaticSetupOpen(profileId: string, setupDone: boolean, status: OnboardingStatus, pathname: string, offeredProfiles: Set<string>): boolean {
  if (pathname === '/setup') {
    offeredProfiles.add(profileId)
    return false
  }
  // A saved pause is a deliberate exit, not an interrupted first run.
  if (setupDone || status === 'paused' || pathname !== '/' || offeredProfiles.has(profileId)) return false
  offeredProfiles.add(profileId)
  return true
}
