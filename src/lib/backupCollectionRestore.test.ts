import { describe, expect, it } from 'vitest'
import { parseBackupBouquets, parseBackupSmartCollections } from './backupCollectionRestore'
import { inspectBackupPayload, type KinoraBackupPayload } from './encryptedBackup'

describe('profile collection backup envelopes', () => {
  const bouquet = { id: 'authored-bq', name: 'Authored', channelIds: [], createdAt: 1, updatedAt: 2 }
  const smart = { id: 'authored-sc', name: 'Authored smart', rules: [{ field: 'mediaType', value: 'movie' }], matchMode: 'all', createdAt: 1, updatedAt: 2 }
  it('normalizes valid old arrays, preserves current envelopes, and counts actual canonical records', () => {
    const bq = { version: 1, bouquets: [bouquet], hiddenCategories: ['Authored'], categoryOrder: ['Authored'] }
    const sc = { version: 1, collections: [smart] }
    expect(parseBackupBouquets(bq)).toEqual(bq)
    expect(parseBackupBouquets([bouquet])).toEqual({ version: 1, bouquets: [bouquet], hiddenCategories: [], categoryOrder: [] })
    expect(parseBackupSmartCollections(sc)).toEqual(sc)
    expect(parseBackupSmartCollections([smart])).toEqual(sc)
    const payload: KinoraBackupPayload = { app: 'Kinora', version: 3, exportedAt: '2026-12-01', prefs: {}, library: {}, bouquets: bq, smartCollections: sc }
    expect(inspectBackupPayload(payload).itemCounts).toMatchObject({ bouquets: 1, smartCollections: 1 })
  })
  it('rejects malformed or duplicate records rather than turning invalid data into an empty replacement', () => {
    expect(parseBackupBouquets([bouquet, bouquet])).toBeNull()
    expect(parseBackupBouquets([{ ...bouquet, channelIds: [42] }])).toBeNull()
    expect(parseBackupSmartCollections([smart, smart])).toBeNull()
    expect(parseBackupSmartCollections([{ ...smart, rules: [{ field: 'invalid', value: 'x' }] }])).toBeNull()
    expect(parseBackupSmartCollections({ version: 2, collections: [smart] })).toBeNull()
  })
})
