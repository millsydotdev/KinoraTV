export const ONBOARDING_VERSION = 2
export const ONBOARDING_LEGACY_KEY = 'kinora.setup.v1'

export type OnboardingStatus = 'not_started' | 'in_progress' | 'paused' | 'deferred' | 'completed' | 'cancelled' | 'recovery_required'
export type OnboardingPath = 'easy' | 'advanced' | null
export type OnboardingInterest = 'tv' | 'films' | 'music' | 'radio' | 'podcasts' | 'books' | 'audiobooks'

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
}

const statusValues = new Set<OnboardingStatus>(['not_started', 'in_progress', 'paused', 'deferred', 'completed', 'cancelled', 'recovery_required'])
const interestValues = new Set<OnboardingInterest>(['tv', 'films', 'music', 'radio', 'podcasts', 'books', 'audiobooks'])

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
  }
}

function parseRecord(raw: string, now: number): OnboardingRecord | null {
  try {
    const value = JSON.parse(raw) as Partial<OnboardingRecord>
    if (value.version !== ONBOARDING_VERSION || !value.status || !statusValues.has(value.status)) return null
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
  const current = storage.getItem(key)
  if (current) return parseRecord(current, now) ?? emptyOnboardingRecord(now)

  const record = emptyOnboardingRecord(now)
  if (profileId === 'default') {
    const legacyRaw = storage.getItem(ONBOARDING_LEGACY_KEY)
    if (legacyRaw) {
      try {
        const legacy = JSON.parse(legacyRaw) as { done?: unknown; step?: unknown }
        if (legacy.done === true) {
          record.status = 'completed'
          record.completedAt = now
        } else if (typeof legacy.step === 'string' && legacy.step) {
          record.status = 'in_progress'
          record.step = legacy.step.slice(0, 80)
          record.startedAt = now
        }
      } catch {
        // Corrupt legacy state remains untouched and starts a recoverable journey.
      }
    } else {
      record.legacyConfigured = existingConfiguration
    }
  }

  try { storage.setItem(key, JSON.stringify(record)) } catch { /* The in-memory journey remains usable. */ }
  return record
}

export function updateOnboardingRecord(record: OnboardingRecord, changes: Partial<OnboardingRecord>, now = Date.now()): OnboardingRecord {
  const next: OnboardingRecord = { ...record, ...changes, version: ONBOARDING_VERSION, updatedAt: now }
  if (changes.status === 'completed') next.completedAt = now
  if (changes.status && changes.status !== 'completed') next.completedAt = null
  if (changes.status === 'in_progress' && !next.startedAt) next.startedAt = now
  return next
}

export function shouldOfferOnboarding(record: OnboardingRecord): boolean {
  return !record.legacyConfigured && (record.status === 'not_started' || record.status === 'in_progress' || record.status === 'paused' || record.status === 'recovery_required')
}
