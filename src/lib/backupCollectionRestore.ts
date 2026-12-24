import type { Bouquet, BouquetConfig } from './bouquetManager'
import type { SmartCollection, SmartCollectionConfig, SmartRuleField } from './smartCollections'

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const identifier = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0
const timestamp = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0
const stringList = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string')
const distinctIds = (rows: { id: string }[]) => new Set(rows.map(row => row.id)).size === rows.length

/** Admit canonical envelopes or complete legacy row arrays; never replace data with an invalid empty fallback. */
export function parseBackupBouquets(value: unknown): BouquetConfig | null {
  const config = Array.isArray(value) ? { bouquets: value } : value
  if (!record(config) || (config.version !== undefined && config.version !== 1) || !Array.isArray(config.bouquets)) return null
  if ((config.hiddenCategories !== undefined && !stringList(config.hiddenCategories)) ||
      (config.categoryOrder !== undefined && !stringList(config.categoryOrder))) return null
  const bouquets: Bouquet[] = []
  for (const row of config.bouquets) {
    if (!record(row) || !identifier(row.id) || !identifier(row.name) || !stringList(row.channelIds) ||
        !timestamp(row.createdAt) || !timestamp(row.updatedAt) ||
        (row.icon !== undefined && typeof row.icon !== 'string')) return null
    bouquets.push({ id: row.id, name: row.name, channelIds: [...row.channelIds],
      ...(typeof row.icon === 'string' ? { icon: row.icon } : {}), createdAt: row.createdAt, updatedAt: row.updatedAt })
  }
  if (!distinctIds(bouquets)) return null
  return { version: 1, hiddenCategories: Array.isArray(config.hiddenCategories) ? [...config.hiddenCategories] : [],
    categoryOrder: Array.isArray(config.categoryOrder) ? [...config.categoryOrder] : [], bouquets }
}

const fields: SmartRuleField[] = ['mediaType', 'genre', 'yearMin', 'yearMax', 'minRating', 'watchedStatus', 'resolution', 'keyword']
export function parseBackupSmartCollections(value: unknown): SmartCollectionConfig | null {
  const config = Array.isArray(value) ? { collections: value } : value
  if (!record(config) || (config.version !== undefined && config.version !== 1) || !Array.isArray(config.collections)) return null
  const collections: SmartCollection[] = []
  for (const row of config.collections) {
    if (!record(row) || !identifier(row.id) || !identifier(row.name) || !Array.isArray(row.rules) ||
        (row.matchMode !== 'all' && row.matchMode !== 'any') || !timestamp(row.createdAt) || !timestamp(row.updatedAt) ||
        (row.description !== undefined && typeof row.description !== 'string') ||
        (row.icon !== undefined && typeof row.icon !== 'string') ||
        (row.sortBy !== undefined && !['year', 'rating', 'title'].includes(row.sortBy as string)) ||
        (row.sortOrder !== undefined && !['asc', 'desc'].includes(row.sortOrder as string))) return null
    const rules: SmartCollection['rules'] = []
    for (const rule of row.rules) {
      if (!record(rule) || !fields.includes(rule.field as SmartRuleField) ||
          (typeof rule.value !== 'string' && !(typeof rule.value === 'number' && Number.isFinite(rule.value)))) return null
      rules.push({ field: rule.field as SmartRuleField, value: rule.value })
    }
    collections.push({ id: row.id, name: row.name, rules, matchMode: row.matchMode,
      ...(typeof row.description === 'string' ? { description: row.description } : {}),
      ...(typeof row.icon === 'string' ? { icon: row.icon } : {}),
      ...(row.sortBy !== undefined ? { sortBy: row.sortBy as SmartCollection['sortBy'] } : {}),
      ...(row.sortOrder !== undefined ? { sortOrder: row.sortOrder as SmartCollection['sortOrder'] } : {}),
      createdAt: row.createdAt, updatedAt: row.updatedAt })
  }
  if (!distinctIds(collections)) return null
  return { version: 1, collections }
}
