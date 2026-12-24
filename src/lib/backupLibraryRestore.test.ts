import { describe, expect, it } from 'vitest'
import { hasRestorableEncryptedLibraryBackup, mergeLibraryBackup, prepareEncryptedLibraryBackup, readPortableLibraryBackup } from './backupLibraryRestore'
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


describe('encrypted personal library restore choices', () => {
  const current = {
    ...sanitizeLibrary(null),
    favourites: ['movie:shared','movie:existing'], watchlist: ['movie:existing'],
    progress: { 'movie:shared': { pos: 80, dur: 100, at: 1 } },
    history: [{ ref: 'movie:existing', at: 8 }, { ref: 'movie:shared', at: 1 }],
    collections: [{ id: 'same', name: 'Current', items: ['movie:existing'], createdAt: 1 }],
    reminders: ['authored@1'], recentSearches: ['Hello','Existing'],
  }
  const incoming = {
    favourites: ['movie:shared','movie:incoming'], watchlist: [],
    progress: { 'movie:shared': { pos: 50, dur: 100, at: 2 }, 'movie:incoming': { pos: 10, dur: 100, at: 3 } },
    history: [{ ref: 'movie:shared', at: 5 }, { ref: 'movie:incoming', at: 4 }],
    collections: [{ id: 'same', name: 'Imported', items: ['movie:incoming'], createdAt: 5 }],
    recentSearches: ['hello','Incoming'],
  }
  it('merges only included validated sections and keeps live progress/collections on conflicts', () => {
    expect(prepareEncryptedLibraryBackup(incoming, current, 'merge')).toEqual({
      ok: true, library: {
        ...current, favourites: ['movie:shared','movie:existing','movie:incoming'],
        progress: { ...incoming.progress, ...current.progress },
        history: [{ ref: 'movie:existing', at: 8 }, { ref: 'movie:shared', at: 5 }, { ref: 'movie:incoming', at: 4 }],
        recentSearches: ['Hello','Existing','Incoming'],
      },
    })
  })
  it('admits represented valid sections, including explicit empty replacement, rather than phantom data', () => {
    for (const value of [undefined, null, {}, { unknown: [] }, { watchlist: null }, { watchlist: [42] }])
      expect(hasRestorableEncryptedLibraryBackup(value)).toBe(false)
    expect(hasRestorableEncryptedLibraryBackup({ watchlist: [] })).toBe(true)
    expect(hasRestorableEncryptedLibraryBackup({ progress: {} })).toBe(true)
    expect(prepareEncryptedLibraryBackup({ watchlist: [] }, current, 'merge')).toEqual({ ok: true, library: current })
    expect(prepareEncryptedLibraryBackup({ watchlist: [] }, current, 'replace')).toEqual({ ok: true, library: { ...current, watchlist: [] } })
  })
  it('explicit replace clears included empty sections but preserves omitted ones', () => {
    expect(prepareEncryptedLibraryBackup({ favourites: [], watchlist: ['movie:incoming'] }, current, 'replace'))
      .toEqual({ ok: true, library: { ...current, favourites: [], watchlist: ['movie:incoming'] } })
    expect(prepareEncryptedLibraryBackup({}, current, 'replace')).toEqual({ ok: true, library: null })
  })
  it('rejects malformed data for both modes without changing the current library', () => {
    const before = structuredClone(current)
    for (const mode of ['merge','replace'] as const) {
      expect(prepareEncryptedLibraryBackup({ favourites: ['movie:valid'], progress: [1] }, current, mode)).toEqual({ ok: false })
      expect(prepareEncryptedLibraryBackup({ collections: [{ id: 'bad', items: [12] }] }, current, mode)).toEqual({ ok: false })
    }
    expect(current).toEqual(before)
  })
})
