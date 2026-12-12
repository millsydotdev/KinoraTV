// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { MAX_BOOK_FILE_BYTES } from '../lib/bookLimits'
import { bookCacheKey, cacheBookFile, canMigrateLegacyBookCache, getBookshelfStorageKey, loadBookshelf } from './bookshelf'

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

  it('rejects cached files above the shared Reader file limit before reading them', async () => {
    const file = {
      name: 'Large.pdf',
      size: MAX_BOOK_FILE_BYTES + 1,
      arrayBuffer: () => { throw new Error('File bytes should not be read') },
    } as unknown as File

    await expect(cacheBookFile('pdf:large', file, 'profile-a')).resolves.toBe(false)
  })
})

describe('saved Bookshelf records', () => {
  it('keeps bounded local metadata per profile and drops unsupported optional artwork without losing books', () => {
    const item = {
      id: 'epub:sample',
      title: 'Sample',
      author: 'Reader',
      format: 'epub',
      addedAt: '2026-12-08T00:00:00.000Z',
      lastOpenedAt: '2026-12-08T00:00:00.000Z',
    }
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jVkYAAAAASUVORK5CYII='
    localStorage.clear()
    localStorage.setItem(getBookshelfStorageKey('profile-a'), JSON.stringify([
      { ...item, series: ' Test collection ', shelfCover: png },
      { ...item, id: 'epub:malformed', series: 'x'.repeat(161), shelfCover: 'https://fixture.invalid/cover.png' },
    ]))
    expect(loadBookshelf('profile-a')).toMatchObject([
      { ...item, series: 'Test collection', shelfCover: png },
      { ...item, id: 'epub:malformed', series: undefined, shelfCover: undefined },
    ])
    expect(loadBookshelf('profile-b')).toEqual([])
  })

  it('keeps valid legacy entries and skips malformed rows', () => {
    const valid = {
      id: 'txt:sample',
      title: 'Sample',
      author: 'Reader',
      format: 'txt',
      addedAt: '2026-12-08T00:00:00.000Z',
      lastOpenedAt: '2026-12-08T00:00:00.000Z',
    }
    localStorage.setItem(getBookshelfStorageKey('profile-a'), JSON.stringify([
      valid,
      null,
      { ...valid, format: 'other' },
      { ...valid, hasCachedFile: 'yes' },
    ]))

    expect(loadBookshelf('profile-a')).toEqual([valid])
  })
})
