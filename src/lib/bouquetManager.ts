import type { Channel } from '../data/types'
import { parseBackupBouquets } from './backupCollectionRestore'

export interface Bouquet {
  id: string
  name: string
  channelIds: string[]
  icon?: string
  createdAt: number
  updatedAt: number
}

export interface BouquetConfig {
  version: 1
  hiddenCategories: string[]
  categoryOrder: string[]
  bouquets: Bouquet[]
}

const DEFAULT_CONFIG: BouquetConfig = {
  version: 1,
  hiddenCategories: [],
  categoryOrder: [],
  bouquets: [],
}

export function getBouquetStorageKey(profileId?: string): string {
  return profileId ? `kinora.bouquets.v1.${profileId}` : 'kinora.bouquets.v1'
}

export function loadBouquetConfig(profileId?: string): BouquetConfig {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_CONFIG }
  try {
    const raw = localStorage.getItem(getBouquetStorageKey(profileId))
    if (!raw) return { ...DEFAULT_CONFIG }
    const parsed = JSON.parse(raw) as Partial<BouquetConfig>
    return {
      version: 1,
      hiddenCategories: Array.isArray(parsed.hiddenCategories) ? parsed.hiddenCategories : [],
      categoryOrder: Array.isArray(parsed.categoryOrder) ? parsed.categoryOrder : [],
      bouquets: Array.isArray(parsed.bouquets) ? parsed.bouquets : [],
    }
  } catch {
    return { ...DEFAULT_CONFIG }
  }
}

function readWritableBouquetConfig(profileId?: string): BouquetConfig | null {
  if (typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(getBouquetStorageKey(profileId))
    return raw === null ? { ...DEFAULT_CONFIG } : parseBackupBouquets(JSON.parse(raw))
  } catch { return null }
}

export function saveBouquetConfig(config: BouquetConfig, profileId?: string): boolean {
  if (typeof localStorage === 'undefined') return false
  try {
    localStorage.setItem(getBouquetStorageKey(profileId), JSON.stringify(config))
    return true
  } catch {
    return false
  }
}

export function isCategoryHidden(category: string, config: BouquetConfig): boolean {
  return config.hiddenCategories.includes(category)
}

export function toggleCategoryVisibility(category: string, profileId?: string): boolean {
  const config = readWritableBouquetConfig(profileId)
  if (!config) return !isCategoryHidden(category, loadBouquetConfig(profileId))
  const isHidden = config.hiddenCategories.includes(category)
  return setCategoryVisibility(category, isHidden, profileId) ? isHidden : !isHidden
}

export function setCategoryVisibility(category: string, visible: boolean, profileId?: string): boolean {
  const config = readWritableBouquetConfig(profileId)
  if (!config) return false
  const isCurrentlyHidden = config.hiddenCategories.includes(category)
  if (visible === !isCurrentlyHidden) return true
  return saveBouquetConfig({
    ...config,
    hiddenCategories: visible ? config.hiddenCategories.filter(c => c !== category) : [...config.hiddenCategories, category],
  }, profileId)
}

export function reorderCategories(newOrder: string[], profileId?: string): boolean {
  const config = readWritableBouquetConfig(profileId)
  return config !== null && saveBouquetConfig({ ...config, categoryOrder: newOrder }, profileId)
}

export function resetCategoryPreferences(profileId?: string): boolean {
  const config = readWritableBouquetConfig(profileId)
  return config !== null && saveBouquetConfig({ ...config, hiddenCategories: [], categoryOrder: [] }, profileId)
}

export function applyCategoryPreferences(categories: string[], config: BouquetConfig): string[] {
  // 1. Filter out hidden categories
  const visible = categories.filter((cat) => !config.hiddenCategories.includes(cat))

  // 2. Apply custom ordering if specified
  if (!config.categoryOrder || config.categoryOrder.length === 0) {
    return visible
  }

  const orderMap = new Map<string, number>()
  config.categoryOrder.forEach((cat, index) => {
    orderMap.set(cat, index)
  })

  return [...visible].sort((a, b) => {
    const orderA = orderMap.has(a) ? orderMap.get(a)! : 9999
    const orderB = orderMap.has(b) ? orderMap.get(b)! : 9999
    if (orderA !== orderB) return orderA - orderB
    return a.localeCompare(b)
  })
}

export function createBouquet(
  name: string,
  channelIds: string[],
  icon?: string,
  profileId?: string,
): Bouquet | null {
  const config = readWritableBouquetConfig(profileId)
  if (!config) return null
  const trimmed = name.trim() || 'My Channels'
  const timestamp = Date.now()
  const bouquet: Bouquet = {
    id: `bq-${timestamp}-${Math.random().toString(36).slice(2, 7)}`,
    name: trimmed,
    channelIds: Array.from(new Set(channelIds)),
    icon: icon || 'sparkles',
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  const nextConfig: BouquetConfig = {
    ...config,
    bouquets: [...config.bouquets, bouquet],
  }
  if (config.bouquets.some(existing => existing.id === bouquet.id)) return null
  return saveBouquetConfig(nextConfig, profileId) ? bouquet : null
}

export function updateBouquet(
  id: string,
  updates: Partial<Pick<Bouquet, 'name' | 'channelIds' | 'icon'>>,
  profileId?: string,
): Bouquet | null {
  const config = readWritableBouquetConfig(profileId)
  if (!config) return null
  const index = config.bouquets.findIndex((b) => b.id === id)
  if (index === -1) return null

  const existing = config.bouquets[index]!
  const updated: Bouquet = {
    ...existing,
    name: updates.name !== undefined ? updates.name.trim() || existing.name : existing.name,
    channelIds: updates.channelIds !== undefined ? Array.from(new Set(updates.channelIds)) : existing.channelIds,
    icon: updates.icon !== undefined ? updates.icon : existing.icon,
    updatedAt: Date.now(),
  }

  const nextBouquets = [...config.bouquets]
  nextBouquets[index] = updated
  return saveBouquetConfig({ ...config, bouquets: nextBouquets }, profileId) ? updated : null
}

export function deleteBouquet(id: string, profileId?: string): boolean {
  const config = readWritableBouquetConfig(profileId)
  if (!config) return false
  const filtered = config.bouquets.filter((b) => b.id !== id)
  if (filtered.length === config.bouquets.length) return false
  return saveBouquetConfig({ ...config, bouquets: filtered }, profileId)
}

export function getChannelsForBouquet(bouquet: Bouquet, allChannels: Channel[]): Channel[] {
  const idSet = new Set(bouquet.channelIds)
  return allChannels.filter((c) => idSet.has(c.id))
}
