// @vitest-environment happy-dom
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProfileProvider, useProfiles, type UserProfile } from './profiles'
import { resetPinLockoutStateForTesting } from '../lib/crypto'
import * as nativeModule from '../lib/native'

vi.mock('../lib/native', () => ({
  isTauri: vi.fn(() => false),
  clearTraktCredentialsVault: vi.fn(async () => true),
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('ProfileProvider and useProfiles', () => {
  let host: HTMLDivElement
  let root: Root
  let currentContext: ReturnType<typeof useProfiles> | null = null

  function Harness() {
    const ctx = useProfiles()
    useEffect(() => {
      currentContext = ctx
    })
    return null
  }

  beforeEach(() => {
    localStorage.clear()
    resetPinLockoutStateForTesting()
    vi.mocked(nativeModule.isTauri).mockReturnValue(false)
    vi.mocked(nativeModule.clearTraktCredentialsVault).mockResolvedValue(true)
    currentContext = null
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('provides the default primary user profile out of the box', async () => {
    await act(async () => {
      root.render(
        <ProfileProvider>
          <Harness />
        </ProfileProvider>,
      )
    })

    expect(currentContext).not.toBeNull()
    expect(currentContext?.activeProfile.id).toBe('default')
    expect(currentContext?.activeProfile.name).toBe('Primary User')
    expect(currentContext?.isKidsMode).toBe(false)
    expect(currentContext?.parentalPin).toBeNull()
  })

  it('restores only unique profiles with valid persisted fields and PIN hashes', async () => {
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'profile-good', name: 'Good', avatarColor: '#3b82f6', avatarIcon: 'gaming', isKids: true, createdAt: 1 },
      { id: 'profile-bad-icon', name: 'Bad icon', avatarColor: '#3b82f6', avatarIcon: 'missing', isKids: false, createdAt: 2 },
      { id: 'profile-bad-pin', name: 'Bad PIN', avatarColor: '#3b82f6', avatarIcon: 'user', isKids: false, pin: '{"salt":"x","hash":"x"}', createdAt: 3 },
      { id: 'profile-good', name: 'Duplicate', avatarColor: '#3b82f6', avatarIcon: 'user', isKids: false, createdAt: 4 },
      { id: 'profile-bad-date', name: 'Bad date', avatarColor: '#3b82f6', avatarIcon: 'user', isKids: false, createdAt: 'yesterday' },
    ]))

    await act(async () => {
      root.render(<ProfileProvider><Harness /></ProfileProvider>)
    })

    expect(currentContext?.profiles.map((profile) => profile.id)).toEqual(['profile-good'])
  })

  it('adds a new household profile and allows switching to it', async () => {
    await act(async () => {
      root.render(
        <ProfileProvider>
          <Harness />
        </ProfileProvider>,
      )
    })

    await act(async () => {
      currentContext?.addProfile('Charlie', true, '#10b981', 'gaming')
    })

    expect(currentContext?.profiles).toHaveLength(2)
    const kidsProfile = currentContext?.profiles.find((p: UserProfile) => p.name === 'Charlie')
    expect(kidsProfile).toBeDefined()
    expect(kidsProfile?.isKids).toBe(true)

    await act(async () => {
      if (kidsProfile) currentContext?.switchProfile(kidsProfile.id)
    })

    expect(currentContext?.activeProfile.name).toBe('Charlie')
    expect(currentContext?.isKidsMode).toBe(true)
  })

  it('generates distinct profile IDs when profiles are created in the same millisecond', async () => {
    await act(async () => {
      root.render(<ProfileProvider><Harness /></ProfileProvider>)
    })

    const now = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)
    let first = ''
    let second = ''
    await act(async () => {
      first = currentContext!.addProfile('First').id
      second = currentContext!.addProfile('Second').id
    })
    now.mockRestore()

    expect(first).not.toBe(second)
    expect(first).toMatch(/^profile-[0-9a-f-]{36}$/)
  })

  it('keeps failed profile edits out of the saved list and merges later same-task changes', async () => {
    await act(async () => {
      root.render(<ProfileProvider><Harness /></ProfileProvider>)
    })
    const key = 'kinora.profiles.v1'
    const original = localStorage.getItem(key)
    const write = localStorage.setItem.bind(localStorage)
    const blocked = vi.spyOn(localStorage, 'setItem').mockImplementation((name, value) => {
      if (name === key) throw new DOMException('Fixture full', 'QuotaExceededError')
      write(name, value)
    })
    try {
      expect(() => currentContext!.addProfile('Temporary')).toThrow()
      expect(() => currentContext!.updateProfile('default', { name: 'Unstored name' })).toThrow()
      expect(currentContext!.profiles.map((profile) => profile.name)).toEqual(['Primary User'])
      expect(localStorage.getItem(key)).toBe(original)
    } finally {
      blocked.mockRestore()
    }

    await act(async () => {
      const added = currentContext!.addProfile('Retry')
      currentContext!.updateProfile(added.id, { name: 'Renamed' })
      currentContext!.addProfile('Another profile')
      const stored = JSON.parse(localStorage.getItem(key)!) as UserProfile[]
      expect(stored.map((profile) => profile.name)).toEqual(['Primary User', 'Renamed', 'Another profile'])
    })
    expect(currentContext!.profiles.map((profile) => profile.name)).toEqual(['Primary User', 'Renamed', 'Another profile'])
  })

  it('manages parental PIN configuration, salted hashing and verification', async () => {
    await act(async () => {
      root.render(
        <ProfileProvider>
          <Harness />
        </ProfileProvider>,
      )
    })

    expect(currentContext?.parentalPin).toBeNull()

    // Rejects non-4-digit PIN
    await act(async () => {
      const res = currentContext?.setParentalPin('12')
      expect(res?.success).toBe(false)
    })
    expect(currentContext?.parentalPin).toBeNull()

    // Sets valid 4-digit PIN
    await act(async () => {
      const res = currentContext?.setParentalPin('1234')
      expect(res?.success).toBe(true)
    })

    // Active indicator is truthy, not plaintext
    expect(currentContext?.parentalPin).toBe('****')

    // Confirm plaintext is never stored in localStorage
    expect(localStorage.getItem('kinora.parental_pin.v1')).toBeNull()

    // Confirm salted hash is stored
    const secureRaw = localStorage.getItem('kinora.parental_pin_secure.v1')
    expect(secureRaw).not.toBeNull()
    const secureParsed = JSON.parse(secureRaw!)
    expect(secureParsed.salt).toBeDefined()
    expect(secureParsed.hash).toHaveLength(64)
    expect(secureParsed.hash).not.toBe('1234')

    // Correct PIN verifies
    expect(currentContext?.verifyParentalPin('1234')).toBe(true)
    // Incorrect PIN fails
    expect(currentContext?.verifyParentalPin('9999')).toBe(false)

    // Remove PIN
    await act(async () => {
      currentContext?.setParentalPin(null)
    })

    expect(currentContext?.parentalPin).toBeNull()
    expect(localStorage.getItem('kinora.parental_pin_secure.v1')).toBeNull()
  })

  it('enforces lockout after 5 consecutive failed PIN attempts', async () => {
    await act(async () => {
      root.render(
        <ProfileProvider>
          <Harness />
        </ProfileProvider>,
      )
    })

    await act(async () => {
      currentContext?.setParentalPin('4321')
    })

    // 4 failed attempts
    for (let i = 0; i < 4; i++) {
      expect(currentContext?.verifyParentalPin('0000')).toBe(false)
    }

    // 5th failed attempt triggers lockout
    expect(currentContext?.verifyParentalPin('0000')).toBe(false)

    // Even the correct PIN is rejected during lockout
    expect(currentContext?.verifyParentalPin('4321')).toBe(false)
  })

  it('keeps parental PIN state unchanged and reports storage failures', async () => {
    await act(async () => root.render(<ProfileProvider><Harness /></ProfileProvider>))

    const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    let result = currentContext!.setParentalPin('2468')
    expect(result.success).toBe(false)
    expect(currentContext?.parentalPin).toBeNull()
    setItem.mockRestore()

    await act(async () => {
      currentContext!.setParentalPin('2468')
    })
    const removeItem = vi.spyOn(localStorage, 'removeItem').mockImplementation((key) => {
      if (key === 'kinora.parental_pin_secure.v1') throw new Error('blocked')
    })
    result = currentContext!.setParentalPin(null)
    expect(result.success).toBe(false)
    expect(currentContext?.parentalPin).toBe('****')
    expect(localStorage.getItem('kinora.parental_pin_secure.v1')).not.toBeNull()
    removeItem.mockRestore()
  })

  it('enforces PIN challenge when switching from a Kids profile to an Adult profile', async () => {
    await act(async () => {
      root.render(
        <ProfileProvider>
          <Harness />
        </ProfileProvider>,
      )
    })

    await act(async () => {
      currentContext?.setParentalPin('5678')
      currentContext?.addProfile('Junior', true)
    })

    const junior = currentContext?.profiles.find((p: UserProfile) => p.name === 'Junior')!
    expect(junior).toBeDefined()

    // Switch into Kids profile (allowed without PIN)
    await act(async () => {
      currentContext?.switchProfile(junior.id)
    })

    expect(currentContext?.activeProfile.name).toBe('Junior')
    expect(currentContext?.isKidsMode).toBe(true)

    // Attempting to switch back to adult profile requires PIN
    expect(currentContext?.requiresPinToSwitch('default')).toBe(true)

    // Switching with wrong PIN fails
    let res: { success: boolean; error?: string } = { success: false }
    await act(async () => {
      res = currentContext?.switchProfileWithPin('default', '0000') ?? { success: false }
    })
    expect(res.success).toBe(false)
    expect(currentContext?.activeProfile.name).toBe('Junior')

    // Switching with correct PIN succeeds
    await act(async () => {
      res = currentContext?.switchProfileWithPin('default', '5678') ?? { success: false }
    })
    expect(res.success).toBe(true)
    expect(currentContext?.activeProfile.name).toBe('Primary User')
    expect(currentContext?.isKidsMode).toBe(false)
  })

  it.each(['{damaged', '{"salt":"aabb","hash":"bad","version":1}'])(
    'fails closed when saved parental PIN data is corrupt (%s)', async (savedPin) => {
      localStorage.setItem('kinora.profiles.v1', JSON.stringify([
        { id: 'adult', name: 'Adult', avatarColor: '#3b82f6', avatarIcon: 'user', isKids: false, createdAt: 1 },
        { id: 'kids', name: 'Kids', avatarColor: '#10b981', avatarIcon: 'heart', isKids: true, createdAt: 2 },
      ]))
      localStorage.setItem('kinora.active_profile.v1', 'kids')
      localStorage.setItem('kinora.parental_pin_secure.v1', savedPin)

      await act(async () => root.render(<ProfileProvider><Harness /></ProfileProvider>))

      expect(currentContext?.parentalPin).toBe('****')
      expect(currentContext?.verifyParentalPin('1234')).toBe(false)
      expect(currentContext?.requiresPinToSwitch('adult')).toBe(true)

      let result: { success: boolean; error?: string } = { success: true }
      await act(async () => {
        result = currentContext!.switchProfileWithPin('adult', '1234')
      })
      expect(result.success).toBe(false)
      expect(result.error).toMatch(/parental PIN data/i)
      expect(currentContext?.activeProfile.id).toBe('kids')
      expect(localStorage.getItem('kinora.parental_pin_secure.v1')).toBe(savedPin)
    },
  )

  it('fails closed when parental PIN storage cannot be read', async () => {
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'adult', name: 'Adult', avatarColor: '#3b82f6', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'kids', name: 'Kids', avatarColor: '#10b981', avatarIcon: 'heart', isKids: true, createdAt: 2 },
    ]))
    localStorage.setItem('kinora.active_profile.v1', 'kids')
    const read = localStorage.getItem.bind(localStorage)
    const readPin = vi.spyOn(localStorage, 'getItem').mockImplementation((key) => {
      if (key === 'kinora.parental_pin_secure.v1') throw new Error('storage unavailable')
      return read(key)
    })

    await act(async () => root.render(<ProfileProvider><Harness /></ProfileProvider>))

    expect(currentContext?.parentalPin).toBe('****')
    expect(currentContext?.requiresPinToSwitch('adult')).toBe(true)
    expect(currentContext?.switchProfileWithPin('adult', '1234').success).toBe(false)
    expect(currentContext?.activeProfile.id).toBe('kids')
    readPin.mockRestore()
  })

  it('cleans up scoped profile storage when deleting a profile', async () => {
    await act(async () => {
      root.render(
        <ProfileProvider>
          <Harness />
        </ProfileProvider>,
      )
    })

    let newProfileId = ''
    await act(async () => {
      const p = currentContext?.addProfile('TempUser', false)
      newProfileId = p?.id ?? ''
    })

    // Populate scoped storage keys
    localStorage.setItem(`kinora.library.v2.${newProfileId}`, JSON.stringify({ watched: [] }))
    localStorage.setItem(`kinora.personalMediaLibrary.v1.${newProfileId}`, JSON.stringify({ items: {} }))
    localStorage.setItem(`kinora.binge_settings.v1.${newProfileId}`, JSON.stringify({ enabled: true }))

    expect(localStorage.getItem(`kinora.personalMediaLibrary.v1.${newProfileId}`)).not.toBeNull()

    // Delete profile
    await act(async () => {
      await currentContext?.deleteProfile(newProfileId)
    })

    // Scoped keys must be purged
    expect(localStorage.getItem(`kinora.library.v2.${newProfileId}`)).toBeNull()
    expect(localStorage.getItem(`kinora.personalMediaLibrary.v1.${newProfileId}`)).toBeNull()
    expect(localStorage.getItem(`kinora.binge_settings.v1.${newProfileId}`)).toBeNull()
  })

  it('keeps a profile and reports failure when scoped storage cleanup fails', async () => {
    await act(async () => {
      root.render(<ProfileProvider><Harness /></ProfileProvider>)
    })
    let profileId = ''
    await act(async () => {
      profileId = currentContext!.addProfile('Retained').id
    })
    localStorage.setItem(`kinora.test.${profileId}`, 'data')
    vi.spyOn(localStorage, 'removeItem').mockImplementationOnce(() => { throw new Error('storage blocked') })

    let deleted = true
    await act(async () => {
      deleted = await currentContext!.deleteProfile(profileId)
    })

    expect(deleted).toBe(false)
    expect(currentContext?.profiles.some((profile) => profile.id === profileId)).toBe(true)
    vi.restoreAllMocks()
  })

  it('restores preceding primary-only records if a later local cleanup write fails', async () => {
    await act(async () => { root.render(<ProfileProvider><Harness /></ProfileProvider>) })
    let siblingId = ''
    await act(async () => { siblingId = currentContext!.addProfile('Disposable sibling').id })
    await act(async () => currentContext!.switchProfile(siblingId))
    localStorage.setItem('kinora.library.v2', '{"watchlist":["movie:primary"]}')
    localStorage.setItem('kinora.prefs.v2', '{"theme":"slate"}')
    const originalRemove = localStorage.removeItem.bind(localStorage)
    const remove = vi.spyOn(localStorage, 'removeItem').mockImplementation((key) => {
      if (key === 'kinora.prefs.v2') throw new Error('Fixture storage error')
      originalRemove(key)
    })

    let deleted = true
    try {
      await act(async () => { deleted = await currentContext!.deleteProfile('default') })
      expect(remove).toHaveBeenCalledWith('kinora.library.v2')
      expect(remove).toHaveBeenCalledWith('kinora.prefs.v2')
      expect(deleted).toBe(false)
      expect(currentContext?.profiles.some((profile) => profile.id === 'default')).toBe(true)
      expect(currentContext?.activeProfile.id).toBe(siblingId)
      expect(localStorage.getItem('kinora.library.v2')).toBe('{"watchlist":["movie:primary"]}')
      expect(localStorage.getItem('kinora.prefs.v2')).toBe('{"theme":"slate"}')
    } finally {
      remove.mockRestore()
    }
  })

  it('clears secure Trakt credentials before deleting a native profile', async () => {
    await act(async () => {
      root.render(<ProfileProvider><Harness /></ProfileProvider>)
    })
    let profileId = ''
    await act(async () => { profileId = currentContext!.addProfile('Native profile').id })
    localStorage.setItem(`kinora.library.v2.${profileId}`, JSON.stringify({ watched: ['movie:tmdb:1'] }))
    vi.mocked(nativeModule.isTauri).mockReturnValue(true)
    vi.mocked(nativeModule.clearTraktCredentialsVault).mockResolvedValue(false)

    let deleted = true
    await act(async () => { deleted = await currentContext!.deleteProfile(profileId) })

    expect(nativeModule.clearTraktCredentialsVault).toHaveBeenCalledWith(profileId)
    expect(localStorage.getItem(`kinora.library.v2.${profileId}`)).toContain('movie:tmdb:1')
    expect(deleted).toBe(false)
    expect(currentContext?.profiles.some((profile) => profile.id === profileId)).toBe(true)
  })
})
