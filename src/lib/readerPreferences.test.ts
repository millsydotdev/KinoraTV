// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_READER_PREFERENCES, loadReaderPreferences, saveReaderPreferences } from './readerPreferences'

describe('reader preferences', () => {
  afterEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('keeps settings separate by profile', () => {
    saveReaderPreferences('profile-a', { ...DEFAULT_READER_PREFERENCES, theme: 'sepia', fontSize: 24 })
    expect(loadReaderPreferences('profile-a')).toMatchObject({ theme: 'sepia', fontSize: 24 })
    expect(loadReaderPreferences('profile-b')).toEqual(DEFAULT_READER_PREFERENCES)
  })

  it('migrates the legacy preference record to the default profile only', () => {
    const legacy = { ...DEFAULT_READER_PREFERENCES, theme: 'light', fontFamily: 'sans' }
    localStorage.setItem('kinora.reader_prefs.v1', JSON.stringify(legacy))

    expect(loadReaderPreferences('profile-a')).toEqual(DEFAULT_READER_PREFERENCES)
    expect(localStorage.getItem('kinora.reader_prefs.v1')).not.toBeNull()
    expect(loadReaderPreferences('default')).toEqual(legacy)
    expect(localStorage.getItem('kinora.reader_prefs.v1.default')).toBe(JSON.stringify(legacy))
    expect(localStorage.getItem('kinora.reader_prefs.v1')).toBeNull()
  })

  it('preserves legacy values when the scoped migration write fails', () => {
    const legacy = JSON.stringify({ ...DEFAULT_READER_PREFERENCES, fontSize: 22 })
    localStorage.setItem('kinora.reader_prefs.v1', legacy)
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('quota') })

    expect(loadReaderPreferences('default')).toMatchObject({ fontSize: 22 })
    expect(localStorage.getItem('kinora.reader_prefs.v1')).toBe(legacy)
  })
})
