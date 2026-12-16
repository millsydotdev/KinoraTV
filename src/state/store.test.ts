import { describe, expect, it } from 'vitest'
import { defaultPrefs, dropSourceRefs, emptyLibrary, prefsForViewMode, sanitizePrefs } from './store'
import { defaultAppearance } from '../lib/theme'
import { defaultMaterial } from '../lib/material'

describe('saved preferences', () => {
  it('fills missing guide preferences from current safe defaults', () => {
    const partial = sanitizePrefs({ demoMode: true } as any)
    expect(partial.timeFormat).toBe(defaultPrefs.timeFormat)
    expect(partial.guideZoom).toBe(defaultPrefs.guideZoom)
    expect(partial.guideColumnWidth).toBe(defaultPrefs.guideColumnWidth)
    expect(partial.guideShowMetadata).toBe(defaultPrefs.guideShowMetadata)
    expect(partial.guidePrimeTimeHour).toBe(defaultPrefs.guidePrimeTimeHour)
    expect(partial.guideShowOverview).toBe(defaultPrefs.guideShowOverview)
    expect(partial.guideStart).toBe(defaultPrefs.guideStart)
  })

  it('sanitizes guide column width and metadata visibility', () => {
    const partial = sanitizePrefs({ ...defaultPrefs, guideColumnWidth: 'huge', guideShowMetadata: 'yes', guidePrimeTimeHour: 29 } as any)
    expect(partial.guideColumnWidth).toBe('standard')
    expect(partial.guideShowMetadata).toBe(true)
    expect(partial.guidePrimeTimeHour).toBe(23)
    expect(sanitizePrefs({ ...defaultPrefs, guideShowMetadata: false } as any).guideShowMetadata).toBe(false)
    expect(sanitizePrefs({ ...defaultPrefs, guideShowOverview: false } as any).guideShowOverview).toBe(false)
  })

  it('defaults new profiles to Spatial Glass and preserves an existing Classic profile', () => {
    expect(defaultPrefs).toMatchObject({ theme: 'slate', themeMode: 'slate', accent: 'teal', material: { preset: 'spatial' } })
    const savedClassic = sanitizePrefs({ ...defaultPrefs, theme: 'dark', themeMode: 'dark', accent: 'red', customAccent: '#e50d24', material: defaultMaterial } as any)
    expect(savedClassic).toMatchObject({ theme: 'dark', themeMode: 'dark', accent: 'red', customAccent: '#e50d24' })
  })

  it('defaults legacy transparency settings to false and sanitizes invalid values', () => {
    expect((defaultPrefs as any).reduceTransparency).toBe(false)
    expect(sanitizePrefs({ ...defaultPrefs, reduceTransparency: true } as any).reduceTransparency).toBe(true)
    expect(sanitizePrefs({ ...defaultPrefs, reduceTransparency: 'yes' } as any).reduceTransparency).toBe(false)
  })

  it('restores each profile’s desktop layout after switching to TV and relaunching', () => {
    for (const layoutMode of ['standard', 'compact', 'wide'] as const) {
      const old = sanitizePrefs({ ...defaultPrefs, layoutMode, accent: 'violet' })
      const tv = prefsForViewMode(old)
      expect(tv).toMatchObject({ layoutMode: 'tv', viewMode: 'tv', desktopLayoutMode: layoutMode })
      const reloaded = sanitizePrefs(JSON.parse(JSON.stringify(tv)))
      expect(prefsForViewMode(reloaded, 'desktop')).toEqual(old)
    }
    const legacyTv = sanitizePrefs({ ...defaultPrefs, viewMode: 'tv', layoutMode: 'tv', desktopLayoutMode: 'tv' } as any)
    expect(prefsForViewMode(legacyTv)).toMatchObject({ layoutMode: 'standard', viewMode: 'desktop' })
  })

  it('defaults interface sounds on and keeps an explicit opt-out', () => {
    const { interfaceSoundLevel, ...legacyPrefs } = defaultPrefs
    const defaultPrefsBeforeSoundLevel = JSON.parse(JSON.stringify(legacyPrefs))
    expect(interfaceSoundLevel).toBe(100)
    expect(sanitizePrefs(defaultPrefsBeforeSoundLevel).interfaceSoundLevel).toBe(100)
    expect(sanitizePrefs({ ...defaultPrefs, interfaceSoundLevel: 37.4 }).interfaceSoundLevel).toBe(37)
    expect(sanitizePrefs({ ...defaultPrefs, interfaceSoundLevel: -3 }).interfaceSoundLevel).toBe(0)
    expect(sanitizePrefs({ ...defaultPrefs, interfaceSoundLevel: 120 }).interfaceSoundLevel).toBe(100)
    expect(sanitizePrefs({ ...defaultPrefs, interfaceSoundLevel: Number.NaN }).interfaceSoundLevel).toBe(100)
    expect(defaultPrefs.soundFeedback).toBe(true)
    expect(sanitizePrefs({ demoMode: true } as any).soundFeedback).toBe(true)
    expect(sanitizePrefs({ ...defaultPrefs, soundFeedback: false } as any).soundFeedback).toBe(false)
    expect(sanitizePrefs({ ...defaultPrefs, soundFeedback: 'no' } as any).soundFeedback).toBe(true)
  })

  it('fills incomplete subtitle preferences without changing actual selected display roles', () => {
    expect(sanitizePrefs(JSON.parse('{"guideZoom":2}'))).toMatchObject({
      subtitles: false, subtitleSize: 'medium', subtitleStyle: 'shadow', subtitleLanguage: 'English',
    })
    expect(sanitizePrefs({ ...defaultPrefs, subtitles: true, subtitleSize: 'large', subtitleStyle: 'boxed', subtitleLanguage: 'French' })).toMatchObject({
      subtitles: true, subtitleSize: 'large', subtitleStyle: 'boxed', subtitleLanguage: 'French',
    })
  })

  it('defaults old background task detail and accepts only supported preference values', () => {
    expect(sanitizePrefs({ demoMode: true } as any).taskFeedbackDetail).toBe('detailed')
    expect(sanitizePrefs({ ...defaultPrefs, taskFeedbackDetail: 'unsupported' } as any).taskFeedbackDetail).toBe('detailed')
    expect(sanitizePrefs({ ...defaultPrefs, taskFeedbackDetail: 'technical' }).taskFeedbackDetail).toBe('technical')
    expect(sanitizePrefs({ ...defaultPrefs, taskFeedbackDetail: 'essential' }).taskFeedbackDetail).toBe('essential')
  })

  it('drops the removed source-checking settings so they are no longer stored', () => {
    const stored = { ...defaultPrefs, autoRefresh: true, refreshInterval: '12h', validateOnAdd: true, dropAfterFailures: '5', parallelChecks: 8 }
    const clean = sanitizePrefs(stored)
    for (const key of ['autoRefresh', 'refreshInterval', 'validateOnAdd', 'dropAfterFailures', 'parallelChecks']) expect(key in clean).toBe(false)
    expect(clean).toEqual(defaultPrefs)
  })

  it('migrates old preference records and recovers invalid appearance values', () => {
    const migrated = sanitizePrefs({ ...defaultPrefs, theme: 'light', themeMode: undefined, appearance: undefined, appearanceVersion: undefined } as any)
    expect(migrated.themeMode).toBe('light')
    expect(migrated.appearanceVersion).toBe(3)
    expect(migrated.appearance).toEqual(defaultAppearance)
    const recovered = sanitizePrefs({ ...defaultPrefs, theme: 'slate', themeMode: 'system', appearance: { accentDistribution: 'wild', accentIntensity: 8, secondaryAccent: 'red', environmentTint: '#12ab9F', roleOverrides: { navigationSelection: 4, focus: 0.5, fake: 1 } } } as any)
    expect(recovered.themeMode).toBe('system')
    expect(recovered.appearance).toEqual({ accentDistribution: 'balanced', accentIntensity: 1, secondaryAccentMode: 'automatic', secondaryAccent: null, environmentTint: '#12ab9f', roleOverrides: { navigationSelection: 1, focus: 0.5 } })
    const invalidMode = sanitizePrefs({ ...defaultPrefs, theme: 'oled', themeMode: 'not-a-theme' } as any)
    expect(invalidMode.themeMode).toBe('oled')
  })

  it('adds versioned geometry, typography and motion without changing appearance version 3', () => {
    const migrated = sanitizePrefs({ ...defaultPrefs, geometry: undefined, typography: undefined, motion: undefined, appearanceVersion: 3 } as any)
    expect(migrated.appearanceVersion).toBe(3)
    expect(migrated.geometry).toEqual(defaultPrefs.geometry)
    expect(migrated.typography).toEqual(defaultPrefs.typography)
    expect(migrated.motion).toEqual(defaultPrefs.motion)

    const bounded = sanitizePrefs({ ...defaultPrefs,
      geometry: { version: 0, preset: 'custom', intensity: 300, overrides: { player: 80 } },
      typography: { version: 0, textScale: 200, headingScale: 80, lineHeight: 4 },
      motion: { version: 0, intensity: 'bounce' },
    } as any)
    expect(bounded.geometry).toMatchObject({ version: 1, preset: 'custom', intensity: 100, overrides: { player: 32 } })
    expect(bounded.typography).toMatchObject({ version: 1, textScale: 150, headingScale: 85, lineHeight: 1.8 })
    expect(bounded.motion).toEqual(defaultPrefs.motion)
    expect(bounded.material).toEqual(defaultPrefs.material)
    expect(bounded.appearance).toEqual(defaultPrefs.appearance)
  })

  it('keeps a valid explicit theme mode and migrates version 1 companion values', () => {
    const explicit = sanitizePrefs({ ...defaultPrefs, theme: 'light', themeMode: 'dark' } as any)
    expect(explicit.theme).toBe('light')
    expect(explicit.themeMode).toBe('dark')

    const legacy = sanitizePrefs({ ...defaultPrefs, theme: 'dark', themeMode: 'dark', accent: 'red', customAccent: '#f20d24', appearanceVersion: 1,
      appearance: { accentDistribution: 'balanced', accentIntensity: 1, secondaryAccent: '#ff253b', environmentTint: null } } as any)
    expect(legacy.appearanceVersion).toBe(3)
    expect(legacy.appearance.secondaryAccentMode).toBe('inherited')
    expect(legacy.appearance.secondaryAccent).toBeNull()
  })

  it('migrates version 2 colour preferences without dropping roles and sanitizes material overrides', () => {
    const migrated = sanitizePrefs({ ...defaultPrefs, appearanceVersion: 2, appearance: { ...defaultPrefs.appearance, roleOverrides: { focus: 0.75 } }, material: {
      preset: 'spatial', values: { ...defaultPrefs.material.values, opacity: 0.2 }, surfaces: { sidebar: { opacity: 0.4 }, unknown: { blur: 30 }, header: { blur: Number.NaN } },
    } } as any)
    expect(migrated.appearanceVersion).toBe(3)
    expect(migrated.appearance.roleOverrides.focus).toBe(0.75)
    expect(migrated.material.values.opacity).toBe(0.35)
    expect(migrated.material.surfaces).toEqual({ sidebar: { opacity: 0.4 } })
  })
})

describe('removing a playlist source from the library', () => {
  it('drops only that source’s channel references, wherever they are', () => {
    const library = {
      ...emptyLibrary,
      favourites: ['channel:pl-a~tvg_3a_one', 'channel:pl-ab~tvg_3a_x', 'movie:harbour-lights', 'channel:northlight-one'],
      watchlist: ['channel:pl-a~name_3a_ff', 'series:fathom'],
      history: [{ ref: 'channel:pl-a~tvg_3a_one', at: 1 }, { ref: 'movie:velvet-hour', at: 2 }],
      collections: [{ id: 'c1', name: 'Mixed', items: ['channel:pl-a~tvg_3a_one', 'movie:northbound'], createdAt: 1 }],
      recentSearches: ['news'],
    }
    const after = dropSourceRefs(library, 'pl-a')
    expect(after.favourites).toEqual(['channel:pl-ab~tvg_3a_x', 'movie:harbour-lights', 'channel:northlight-one'])
    expect(after.watchlist).toEqual(['series:fathom'])
    expect(after.history).toEqual([{ ref: 'movie:velvet-hour', at: 2 }])
    expect(after.collections[0]?.items).toEqual(['movie:northbound'])
    expect(after.recentSearches).toEqual(['news'])
  })
})
