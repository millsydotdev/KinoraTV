import { describe, expect, it } from 'vitest'
import { mergeLibraryBackup, readPortableLibraryBackup } from './backupLibraryRestore'
import { sanitizeLibrary } from './migrate'

describe('portable Library snapshots', () => {
  const empty = sanitizeLibrary(null)
  it('requires all sections, including explicit empty values', () => {
    expect(readPortableLibraryBackup({ watchlist: ['movie:one'] })).toBeNull()
    expect(readPortableLibraryBackup({})).toBeNull()
    expect(readPortableLibraryBackup(empty)).toEqual(empty)
    expect(readPortableLibraryBackup({ ...empty, watched: ['movie:one'] })).toEqual({ ...empty, watched: ['movie:one'] })
  })
  it('rejects malformed entries rather than silently dropping them during replacement', () => {
    expect(readPortableLibraryBackup({ ...empty, progress: [{ pos: 0 }] })).toBeNull()
    expect(readPortableLibraryBackup({ ...empty, recentSearches: [42] })).toBeNull()
    expect(readPortableLibraryBackup({ ...empty, collections: [{ id: 'one', name: 'One', items: [42], createdAt: 100 }] })).toBeNull()
    expect(readPortableLibraryBackup({ ...empty, reminders: null })).toBeNull()
  })
  it('leaves the separate partial viewing-data restore semantics unchanged', () => {
    expect(mergeLibraryBackup({ watchlist: ['movie:one'] }, { ...empty, favourites: ['movie:two'] }))
      .toEqual({ ok: true, library: { ...empty, watchlist: ['movie:one'], favourites: ['movie:two'] } })
  })
})
