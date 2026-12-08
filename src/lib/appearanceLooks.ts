import { defaultPrefs, sanitizePrefs, type Prefs } from '../state/store'

const LOOK_KEYS = ['theme', 'themeMode', 'accent', 'customAccent', 'appearance', 'material', 'geometry', 'typography', 'motion'] as const
const ROOT_KEYS = ['app', 'kind', 'version', 'looks'] as const
const LOOK_RECORD_KEYS = ['id', 'name', 'createdAt', 'updatedAt', 'settings'] as const

export type AppearanceLookSettings = Pick<Prefs, typeof LOOK_KEYS[number]>
export interface AppearanceLook {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  settings: AppearanceLookSettings
}

export interface AppearanceLooksFile {
  app: 'Kinora'
  kind: 'appearance-looks'
  version: 1
  looks: AppearanceLook[]
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value))
const hasOnlyKeys = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).every((key) => keys.includes(key))

export function appearanceLookSettings(prefs: Prefs): AppearanceLookSettings {
  return Object.fromEntries(LOOK_KEYS.map((key) => [key, prefs[key]])) as AppearanceLookSettings
}

export function appearanceLooksStorageKey(profileId: string) {
  return profileId === 'default' ? 'kinora.appearance.looks.v1' : `kinora.appearance.looks.v1.${profileId}`
}

export function parseAppearanceLooks(value: unknown): AppearanceLook[] | null {
  if (!isRecord(value) || !hasOnlyKeys(value, ROOT_KEYS) || value.app !== 'Kinora' || value.kind !== 'appearance-looks' || value.version !== 1 || !Array.isArray(value.looks)) return null
  const ids = new Set<string>()
  const looks: AppearanceLook[] = []
  for (const entry of value.looks) {
    if (!isRecord(entry) || !hasOnlyKeys(entry, LOOK_RECORD_KEYS) || typeof entry.id !== 'string' || !/^look-[a-z0-9-]{1,72}$/i.test(entry.id) || ids.has(entry.id) ||
      typeof entry.name !== 'string' || !entry.name.trim() || entry.name.trim().length > 48 ||
      typeof entry.createdAt !== 'number' || !Number.isFinite(entry.createdAt) || typeof entry.updatedAt !== 'number' || !Number.isFinite(entry.updatedAt) ||
      !isRecord(entry.settings) || !hasOnlyKeys(entry.settings, LOOK_KEYS) || LOOK_KEYS.some((key) => !(key in (entry.settings as Record<string, unknown>)))) return null
    const raw = entry.settings as Partial<Prefs>
    if (typeof raw.theme !== 'string' || typeof raw.themeMode !== 'string' || typeof raw.accent !== 'string' || typeof raw.customAccent !== 'string' ||
      !isRecord(raw.appearance) || !isRecord(raw.material) || !isRecord(raw.geometry) || !isRecord(raw.typography) || !isRecord(raw.motion)) return null
    const settings = appearanceLookSettings(sanitizePrefs({ ...defaultPrefs, ...raw }))
    ids.add(entry.id)
    looks.push({ id: entry.id, name: entry.name.trim(), createdAt: entry.createdAt, updatedAt: entry.updatedAt, settings })
  }
  return looks
}

export function loadAppearanceLooks(storage: Pick<Storage, 'getItem'>, profileId: string): { looks: AppearanceLook[]; error?: string } {
  try {
    const raw = storage.getItem(appearanceLooksStorageKey(profileId))
    if (!raw) return { looks: [] }
    const looks = parseAppearanceLooks(JSON.parse(raw))
    return looks ? { looks } : { looks: [], error: 'Saved looks data is invalid.' }
  } catch {
    return { looks: [], error: 'Saved looks could not be read.' }
  }
}

export function saveAppearanceLooks(storage: Pick<Storage, 'setItem'>, profileId: string, looks: AppearanceLook[]): boolean {
  try {
    storage.setItem(appearanceLooksStorageKey(profileId), JSON.stringify({ app: 'Kinora', kind: 'appearance-looks', version: 1, looks } satisfies AppearanceLooksFile))
    return true
  } catch {
    return false
  }
}
