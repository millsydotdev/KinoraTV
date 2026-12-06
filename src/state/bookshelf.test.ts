// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { bookCacheKey, canMigrateLegacyBookCache, getBookshelfStorageKey } from './bookshelf'

describe('profile-scoped book cache keys', () => {
  it('keeps the legacy default key while separating identical books across profiles', () => {
    expect(bookCacheKey('epub:sample-title')).toBe('epub:sample-title')
    expect(bookCacheKey('epub:sample-title', 'profile-a')).not.toBe(bookCacheKey('epub:sample-title', 'profile-b'))
  })

  it('migrates an unscoped cached file only when one profile owns its bookshelf entry', () => {
    localStorage.clear()
    localStorage.setItem(getBookshelfStorageKey('profile-a'), JSON.stringify([{ id: 'txt:private-file' }]))
    expect(canMigrateLegacyBookCache('txt:private-file', 'profile-a')).toBe(true)

    localStorage.setItem(getBookshelfStorageKey('profile-b'), JSON.stringify([{ id: 'txt:private-file' }]))
    expect(canMigrateLegacyBookCache('txt:private-file', 'profile-a')).toBe(false)
    expect(canMigrateLegacyBookCache('txt:private-file', 'profile-b')).toBe(false)
  })
})
