// @vitest-environment happy-dom
import { describe, expect, it, beforeEach } from 'vitest'
import {
  filterSourceIndexEntries,
  isSourceIndexStale,
  listSourceIndexCategories,
  loadSavedSourceIndexes,
  removeSavedSourceIndex,
  saveSourceIndex,
  SOURCE_INDEX_STALE_MS,
  uniqueImportName,
} from './sourceIndex'
import type { SourceIndexReport } from './native'

const sampleReport: SourceIndexReport = {
  sourceUrl: 'https://github.com/example-org/public-broadcasts',
  resolvedUrl: 'https://raw.githubusercontent.com/example-org/public-broadcasts/main/README.md',
  title: 'Public Broadcasts',
  fetchedAt: 10_000,
  skipped: 0,
  entries: [
    { id: 'idx-0', name: 'United Kingdom', url: 'https://cdn.example.com/uk.m3u', kind: 'playlist', category: 'Countries', country: 'UK', channels: 45 },
    { id: 'idx-1', name: 'Côte d’Ivoire', url: 'https://cdn.example.com/ci.m3u', kind: 'playlist', category: 'Countries', country: 'CI', channels: 12 },
    { id: 'idx-2', name: 'UK XMLTV Schedule', url: 'https://cdn.example.com/uk.xml.gz', kind: 'guide', category: 'EPG Guides', country: 'UK', channels: null },
  ],
}

describe('sourceIndex', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('saves, updates, caches, and removes user-supplied source indexes cleanly', () => {
    expect(loadSavedSourceIndexes()).toEqual([])
    const saved = saveSourceIndex(sampleReport)
    expect(saved).toHaveLength(1)
    expect(saved[0]!.title).toBe('Public Broadcasts')

    // Updating the same sourceUrl replaces in-place instead of duplicating
    const updated = saveSourceIndex({ ...sampleReport, fetchedAt: 20_000 })
    expect(updated).toHaveLength(1)
    expect(updated[0]!.fetchedAt).toBe(20_000)

    const afterRemove = removeSavedSourceIndex(updated[0]!.id)
    expect(afterRemove).toEqual([])
  })

  it('filters by kind, category, and accent-insensitive query', () => {
    expect(filterSourceIndexEntries(sampleReport.entries, { kind: 'guide' })).toHaveLength(1)
    expect(filterSourceIndexEntries(sampleReport.entries, { query: 'cote' }).map((e) => e.id)).toEqual(['idx-1'])
    expect(listSourceIndexCategories(sampleReport.entries)).toEqual(['Countries', 'EPG Guides'])
  })

  it('detects staleness and produces unique import names within 48 chars', () => {
    const [saved] = saveSourceIndex(sampleReport)
    expect(isSourceIndexStale(saved!, 10_000 + SOURCE_INDEX_STALE_MS)).toBe(false)
    expect(isSourceIndexStale(saved!, 10_000 + SOURCE_INDEX_STALE_MS + 1)).toBe(true)

    expect(uniqueImportName('UK', 'Public', [])).toBe('Public - UK')
    expect(uniqueImportName('UK', 'Public', ['public - uk'])).toBe('Public - UK 2')
  })
})
