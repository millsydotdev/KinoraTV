import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { IconName } from '../components/Icon'
import { clearTraktTokens } from '../lib/trakt'
import { clearPodcastProfile } from './podcastSubscriptions'
import {
  hashPin,
  verifyPin,
  isValidPinFormat,
  isPinVerificationLockedOut,
  getPinLockoutRemainingSeconds,
  recordPinSuccess,
  recordPinFailure,
  type StoredPinHash,
} from '../lib/crypto'

export interface UserProfile {
  id: string
  name: string
  avatarColor: string
  avatarIcon: IconName
  isKids: boolean
  pin?: string
  createdAt: number
}

interface ProfileContextType {
  profiles: UserProfile[]
  activeProfile: UserProfile
  isKidsMode: boolean
  parentalPin: string | null
  setParentalPin: (pin: string | null) => { success: boolean; error?: string }
  verifyParentalPin: (pin: string) => boolean
  requiresPinToSwitch: (targetProfileId: string) => boolean
  switchProfile: (id: string) => void
  switchProfileWithPin: (id: string, enteredPin?: string) => { success: boolean; requiresPin?: boolean; error?: string }
  addProfile: (name: string, isKids?: boolean, avatarColor?: string, avatarIcon?: IconName, pin?: string) => UserProfile
  updateProfile: (id: string, updates: Partial<UserProfile>) => void
  deleteProfile: (id: string) => Promise<boolean>
}

const PROFILES_KEY = 'kinora.profiles.v1'
const ACTIVE_PROFILE_KEY = 'kinora.active_profile.v1'

// These unsuffixed keys are read and written for the primary profile only.
// Never infer ownership from other unsuffixed Kinora keys: settings, sources and sample data may be shared.
const PRIMARY_PROFILE_STORAGE_KEYS = new Set([
  'kinora.library.v1', // Primary profile's migration source.
  'kinora.library.v2',
  'kinora.prefs.v2',
  'kinora.userPreferences.v1', // Primary profile's compatibility alias.
  'kinora.onboarding.v2',
  'kinora.personalMediaLibrary.v1',
  'kinora.audio_queue.v1',
  'kinora.recently_played_stations.v1',
  'kinora.appearance.looks.v1',
])
const PARENTAL_PIN_KEY = 'kinora.parental_pin.v1'
const PARENTAL_PIN_SECURE_KEY = 'kinora.parental_pin_secure.v1'

function readParentalPin(): { hash: StoredPinHash | null; invalid: boolean } {
  try {
    const secure = localStorage.getItem(PARENTAL_PIN_SECURE_KEY)
    if (secure !== null) {
      const value: unknown = JSON.parse(secure)
      if (value && typeof value === 'object') {
        const pin = value as Record<string, unknown>
        const validSalt = typeof pin.salt === 'string' && /^[\da-f]{32,128}$/i.test(pin.salt)
        const validHash = typeof pin.hash === 'string' && /^[\da-f]{64}$/i.test(pin.hash)
        const validV1 = (pin.version === 1 || pin.version === undefined) && validSalt && validHash
        const validV2 = pin.version === 2 && pin.algorithm === 'pbkdf2-sha256' && validSalt && validHash &&
          typeof pin.iterations === 'number' && Number.isInteger(pin.iterations) && pin.iterations >= 1 && pin.iterations <= 1_000_000
        if (validV1 || validV2) return { hash: pin as unknown as StoredPinHash, invalid: false }
      }
      return { hash: null, invalid: true }
    }

    const legacy = localStorage.getItem(PARENTAL_PIN_KEY)
    if (legacy === null) return { hash: null, invalid: false }
    if (!isValidPinFormat(legacy)) return { hash: null, invalid: true }
    const hash = hashPin(legacy)
    localStorage.setItem(PARENTAL_PIN_SECURE_KEY, JSON.stringify(hash))
    localStorage.removeItem(PARENTAL_PIN_KEY)
    return { hash, invalid: false }
  } catch {
    return { hash: null, invalid: true }
  }
}

const DEFAULT_PROFILES: UserProfile[] = [
  {
    id: 'default',
    name: 'Primary User',
    avatarColor: '#e50914',
    avatarIcon: 'user',
    isKids: false,
    createdAt: Date.now(),
  },
]

const PROFILE_ICONS: IconName[] = ['user', 'heart', 'star', 'sparkles', 'tv', 'film', 'gaming', 'music']

function isStoredProfile(value: unknown): value is UserProfile {
  if (!value || typeof value !== 'object') return false
  const profile = value as Record<string, unknown>
  if (
    typeof profile.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(profile.id) ||
    typeof profile.name !== 'string' || !profile.name.trim() || profile.name.length > 64 ||
    typeof profile.avatarColor !== 'string' || !/^#[\da-f]{6}$/i.test(profile.avatarColor) ||
    typeof profile.avatarIcon !== 'string' || !PROFILE_ICONS.includes(profile.avatarIcon as IconName) ||
    typeof profile.isKids !== 'boolean' || typeof profile.createdAt !== 'number' ||
    !Number.isFinite(profile.createdAt) || profile.createdAt < 0
  ) return false

  if (profile.pin === undefined) return true
  if (typeof profile.pin !== 'string') return false
  if (/^\d{4}$/.test(profile.pin)) return true
  try {
    const pin = JSON.parse(profile.pin) as Record<string, unknown>
    return typeof pin.salt === 'string' && /^[\da-f]{32,128}$/i.test(pin.salt) &&
      typeof pin.hash === 'string' && /^[\da-f]{64}$/i.test(pin.hash) &&
      (pin.version === undefined || pin.version === 1 ||
        (pin.version === 2 && pin.algorithm === 'pbkdf2-sha256' &&
          typeof pin.iterations === 'number' && Number.isInteger(pin.iterations) &&
          pin.iterations >= 1 && pin.iterations <= 1_000_000))
  } catch {
    return false
  }
}

const ProfileContext = createContext<ProfileContextType | null>(null)

export function ProfileProvider({ children }: { children: ReactNode }) {
  const [profiles, setProfiles] = useState<UserProfile[]>(() => {
    try {
      const saved = localStorage.getItem(PROFILES_KEY)
      if (saved) {
        const parsed: unknown = JSON.parse(saved)
        if (Array.isArray(parsed)) {
          const seen = new Set<string>()
          const valid = parsed.filter((profile): profile is UserProfile => {
            if (!isStoredProfile(profile) || seen.has(profile.id)) return false
            seen.add(profile.id)
            return true
          })
          if (valid.length > 0) return valid
        }
      }
    } catch {
      // Storage unavailable
    }
    return DEFAULT_PROFILES
  })

  const [activeId, setActiveId] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(ACTIVE_PROFILE_KEY)
      if (saved) return saved
    } catch {
      // Storage unavailable
    }
    return 'default'
  })

  const [parentalPin, setParentalPinState] = useState(readParentalPin)
  const parentalPinHash = parentalPin.hash

  useEffect(() => {
    try {
      localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles))
    } catch {}
  }, [profiles])

  useEffect(() => {
    try {
      localStorage.setItem(ACTIVE_PROFILE_KEY, activeId)
    } catch {}
  }, [activeId])

  const setParentalPin = (pin: string | null): { success: boolean; error?: string } => {
    let hashed: StoredPinHash | null = null
    if (pin !== null) {
      if (!isValidPinFormat(pin)) {
        return { success: false, error: 'PIN must be exactly 4 numeric digits.' }
      }
      hashed = hashPin(pin)
    }

    try {
      const previousSecure = localStorage.getItem(PARENTAL_PIN_SECURE_KEY)
      const previousLegacy = localStorage.getItem(PARENTAL_PIN_KEY)
      try {
        if (hashed) localStorage.setItem(PARENTAL_PIN_SECURE_KEY, JSON.stringify(hashed))
        else localStorage.removeItem(PARENTAL_PIN_SECURE_KEY)
        localStorage.removeItem(PARENTAL_PIN_KEY)
      } catch {
        try {
          if (previousSecure === null) localStorage.removeItem(PARENTAL_PIN_SECURE_KEY)
          else localStorage.setItem(PARENTAL_PIN_SECURE_KEY, previousSecure)
          if (previousLegacy === null) localStorage.removeItem(PARENTAL_PIN_KEY)
          else localStorage.setItem(PARENTAL_PIN_KEY, previousLegacy)
        } catch {
          // Keep the in-memory PIN unchanged when storage cannot complete the update.
        }
        return { success: false, error: 'Could not save parental PIN settings. Check browser storage and try again.' }
      }
    } catch {
      return { success: false, error: 'Could not access parental PIN settings. Check browser storage and try again.' }
    }

    setParentalPinState({ hash: hashed, invalid: false })
    return { success: true }
  }

  const verifyParentalPin = (pin: string): boolean => {
    if (parentalPin.invalid) return false
    if (!parentalPinHash) return true
    if (isPinVerificationLockedOut()) return false

    const matches = verifyPin(pin, parentalPinHash)
    if (matches) {
      recordPinSuccess()
      return true
    } else {
      recordPinFailure()
      return false
    }
  }

  const activeProfile: UserProfile = profiles.find((p) => p.id === activeId) ?? profiles[0] ?? DEFAULT_PROFILES[0]!

  const requiresPinToSwitch = (targetProfileId: string): boolean => {
    const target = profiles.find((p) => p.id === targetProfileId)
    if (!target) return false

    // If currently in Kids Mode and switching to an adult profile, requires PIN if set
    if (activeProfile.isKids && !target.isKids && (parentalPinHash || parentalPin.invalid)) {
      return true
    }

    // If target profile has its own PIN
    if (target.pin) {
      return true
    }

    return false
  }

  const switchProfileWithPin = (
    id: string,
    enteredPin?: string,
  ): { success: boolean; requiresPin?: boolean; error?: string } => {
    const target = profiles.find((p) => p.id === id)
    if (!target) return { success: false, error: 'Profile not found' }
    if (activeProfile.isKids && !target.isKids && parentalPin.invalid) {
      return { success: false, requiresPin: true, error: 'Stored parental PIN data is unreadable. Restore valid PIN data before switching profiles.' }
    }

    if (requiresPinToSwitch(id)) {
      if (isPinVerificationLockedOut()) {
        const remaining = getPinLockoutRemainingSeconds()
        return { success: false, requiresPin: true, error: `Locked out. Try again in ${remaining}s.` }
      }

      if (!enteredPin) {
        return { success: false, requiresPin: true }
      }

      if (!isValidPinFormat(enteredPin)) {
        return { success: false, requiresPin: true, error: 'PIN must be exactly 4 numeric digits.' }
      }

      let verified = false
      if (target.pin) {
        if (target.pin.length === 4 && /^\d{4}$/.test(target.pin)) {
          verified = enteredPin.trim() === target.pin.trim()
        } else {
          try {
            const parsed = JSON.parse(target.pin) as StoredPinHash
            verified = verifyPin(enteredPin, parsed)
          } catch {
            verified = enteredPin.trim() === target.pin.trim()
          }
        }
      } else if (parentalPinHash) {
        verified = verifyPin(enteredPin, parentalPinHash)
      } else {
        verified = true
      }

      if (!verified) {
        const fail = recordPinFailure()
        if (fail.lockedOut) {
          return { success: false, requiresPin: true, error: 'Too many incorrect attempts. Locked out for 30s.' }
        }
        return { success: false, requiresPin: true, error: `Incorrect PIN. ${fail.remainingAttempts} attempts remaining.` }
      }

      recordPinSuccess()
    }

    setActiveId(id)
    return { success: true }
  }

  const switchProfile = (id: string) => {
    const res = switchProfileWithPin(id)
    if (!res.success && res.requiresPin) {
      return
    }
  }

  const latestProfiles = useRef(profiles)
  latestProfiles.current = profiles

  // Write first so a failed create or edit never becomes visible as a saved profile.
  const persistProfileEdit = (next: UserProfile[]) => {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(next))
    latestProfiles.current = next
    setProfiles(next)
  }

  const addProfile = (
    name: string,
    isKids = false,
    avatarColor = '#3b82f6',
    avatarIcon: IconName = 'user',
    pin?: string,
  ): UserProfile => {
    const id = `profile-${crypto.randomUUID()}`
    let storedPin: string | undefined = undefined
    if (pin && isValidPinFormat(pin)) {
      storedPin = JSON.stringify(hashPin(pin))
    }
    const newProfile: UserProfile = {
      id,
      name: name.trim() || 'User',
      avatarColor,
      avatarIcon,
      isKids,
      pin: storedPin,
      createdAt: Date.now(),
    }
    persistProfileEdit([...latestProfiles.current, newProfile])
    return newProfile
  }

  const updateProfile = (id: string, updates: Partial<UserProfile>) => {
    const sanitized = { ...updates }
    if (sanitized.pin !== undefined) {
      if (sanitized.pin && isValidPinFormat(sanitized.pin)) {
        sanitized.pin = JSON.stringify(hashPin(sanitized.pin))
      } else if (sanitized.pin === '') {
        sanitized.pin = undefined
      }
    }
    const current = latestProfiles.current
    if (!current.some((profile) => profile.id === id)) throw new Error('Household profile is no longer available.')
    persistProfileEdit(current.map((profile) => (
      profile.id === id ? { ...profile, ...sanitized, id: profile.id } : profile
    )))
  }

  const deleteProfile = async (id: string): Promise<boolean> => {
    if (profiles.length <= 1 || !profiles.some((profile) => profile.id === id)) return false
    let scopedEntries: Array<[string, string]> = []
    try {
      const suffix = `.${id}`
      const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index))
        .filter((key): key is string => key !== null && key.startsWith('kinora.')
          && (key.endsWith(suffix) || (id === 'default' && PRIMARY_PROFILE_STORAGE_KEYS.has(key))))
      scopedEntries = keys.map((key) => [key, localStorage.getItem(key) ?? ''])
      for (const [key] of scopedEntries) localStorage.removeItem(key)
    } catch {
      try { for (const [key, value] of scopedEntries) localStorage.setItem(key, value) } catch { /* Best-effort rollback after a storage failure. */ }
      return false
    }
    try {
      await clearTraktTokens(id)
      if (!await clearPodcastProfile(id)) throw new Error('Podcast data could not be cleared.')
      localStorage.removeItem(`kinora.trakt_config.v2.${id}`)
    } catch {
      try { for (const [key, value] of scopedEntries) localStorage.setItem(key, value) } catch { /* Best-effort rollback after secure cleanup failure. */ }
      return false
    }

    const next = profiles.filter((profile) => profile.id !== id)
    setProfiles(next)
    if (activeId === id) setActiveId(next[0]?.id ?? 'default')

    return true
  }

  return (
    <ProfileContext.Provider
      value={{
        profiles,
        activeProfile,
        isKidsMode: activeProfile.isKids,
        parentalPin: parentalPinHash || parentalPin.invalid ? '****' : null,
        setParentalPin,
        verifyParentalPin,
        requiresPinToSwitch,
        switchProfile,
        switchProfileWithPin,
        addProfile,
        updateProfile,
        deleteProfile,
      }}
    >
      {children}
    </ProfileContext.Provider>
  )
}

const defaultProfileContext: ProfileContextType = {
  profiles: DEFAULT_PROFILES,
  activeProfile: DEFAULT_PROFILES[0]!,
  isKidsMode: false,
  parentalPin: null,
  setParentalPin: () => ({ success: true }),
  verifyParentalPin: () => true,
  requiresPinToSwitch: () => false,
  switchProfile: () => {},
  switchProfileWithPin: () => ({ success: true }),
  addProfile: (name: string) => ({
    id: 'default',
    name,
    avatarColor: '#e50914',
    avatarIcon: 'user',
    isKids: false,
    createdAt: Date.now(),
  }),
  updateProfile: () => {},
  deleteProfile: async () => false,
}

export function useProfiles(): ProfileContextType {
  const ctx = useContext(ProfileContext)
  return ctx ?? defaultProfileContext
}
