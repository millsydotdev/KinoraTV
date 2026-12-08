import { describe, expect, it } from 'vitest'
import { defaultPrefs } from '../state/store'
import { appearanceLookSettings, appearanceLooksStorageKey, loadAppearanceLooks, parseAppearanceLooks, saveAppearanceLooks } from './appearanceLooks'

const look = {
  id: 'look-current',
  name: 'Night cinema',
  createdAt: 1,
  updatedAt: 2,
  settings: appearanceLookSettings(defaultPrefs),
}

describe('profile-scoped appearance looks', () => {
  it('round-trips the versioned appearance-only document', () => {
    const storage = new Map<string, string>()
    const adapter = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    }
    expect(saveAppearanceLooks(adapter, 'default', [look])).toBe(true)
    expect(loadAppearanceLooks(adapter, 'default').looks).toEqual([look])
    expect(storage.get(appearanceLooksStorageKey('default'))).not.toContain('playlist')
    expect(appearanceLooksStorageKey('junior')).toBe('kinora.appearance.looks.v1.junior')
  })

  it('rejects unsupported versions, duplicate ids, and fields outside the appearance contract', () => {
    const document = { app: 'Kinora', kind: 'appearance-looks', version: 1, looks: [look] }
    expect(parseAppearanceLooks({ ...document, version: 2 })).toBeNull()
    expect(parseAppearanceLooks({ ...document, looks: [look, look] })).toBeNull()
    expect(parseAppearanceLooks({ ...document, looks: [{ ...look, settings: { ...look.settings, streamUrl: 'https://private.invalid' } }] })).toBeNull()
    expect(parseAppearanceLooks({ ...document, credential: 'private' })).toBeNull()
  })

  it('reports corrupted stored look documents instead of silently treating them as empty', () => {
    const result = loadAppearanceLooks({ getItem: () => '{invalid' }, 'default')
    expect(result.looks).toEqual([])
    expect(result.error).toBe('Saved looks could not be read.')
  })
})
