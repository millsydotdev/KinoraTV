import { describe, expect, it } from 'vitest'
import { DISCOVERED_RESOURCES, UNKNOWN_CATALOGUE_PUBLISHER } from './discoveredResources'
import { cataloguePublisherLabel, cataloguePublisherName, catalogueTrackPublisherLabel } from './cataloguePublisher'

describe('curated publisher metadata integrity', () => {
  it('does not present any duplicated capability or description as a catalogue publisher', () => {
    const missing = DISCOVERED_RESOURCES.filter(resource => resource.provider === UNKNOWN_CATALOGUE_PUBLISHER)
    expect(missing).toHaveLength(239)
    expect(new Set(missing.map(resource => resource.id)).size).toBe(239)
    for (const resource of DISCOVERED_RESOURCES) {
      if (resource.provider !== UNKNOWN_CATALOGUE_PUBLISHER) {
        expect(resource.provider).not.toBe(resource.provides)
        expect(resource.provider).not.toBe(resource.description)
      }
    }
    const known = DISCOVERED_RESOURCES.find(resource => resource.id === 'res-epg-bbc-open-schedules')!
    expect(cataloguePublisherName(known)).toBe('British Broadcasting Corporation')
    const oxford = DISCOVERED_RESOURCES.find(resource => resource.id === 'res-edu-oxford-podcasts')!
    expect(oxford.provides).toContain('Offers direct RSS podcast feeds')
    expect(cataloguePublisherLabel(oxford)).toBe(UNKNOWN_CATALOGUE_PUBLISHER)
    expect(cataloguePublisherName(oxford)).toBeUndefined()
  })

  it('requires the exact catalogue playback endpoint for historical audio queue credits', () => {
    const source=DISCOVERED_RESOURCES.find(resource=>resource.id==='res-music-imslp')!
    const old={id:source.id,streamUrl:source.playbackUrl!,provider:source.provides}
    expect(catalogueTrackPublisherLabel(old)).toBe(UNKNOWN_CATALOGUE_PUBLISHER)
    expect(catalogueTrackPublisherLabel({...old,provider:'Custom credit'})).toBe('Custom credit')
    expect(catalogueTrackPublisherLabel({...old,streamUrl:'https://fixture.invalid/other.wav'})).toBe(old.provider)
    expect(catalogueTrackPublisherLabel({...old,id:'other-identity'})).toBe(old.provider)
  })

  it('suppresses only the exact old duplicated catalogue value without changing saved bytes or custom credits', () => {
    const source = DISCOVERED_RESOURCES.find(resource => resource.id === 'res-edu-oxford-podcasts')!
    const legacy = { ...source, provider: source.provides }
    const before = JSON.stringify(legacy)
    expect(cataloguePublisherName(legacy)).toBeUndefined()
    expect(cataloguePublisherLabel(legacy)).toBe(UNKNOWN_CATALOGUE_PUBLISHER)
    expect(JSON.stringify(legacy)).toBe(before)
    expect(cataloguePublisherName({ ...legacy, provider: 'A user supplied publisher' })).toBe('A user supplied publisher')
    expect(cataloguePublisherName({ ...legacy, id: 'other-identity' })).toBe(source.provides)
    expect(cataloguePublisherName({ ...legacy, url: 'https://custom.example.test/feed' })).toBe(source.provides)
    expect(cataloguePublisherName({ ...source, provider: '' })).toBeUndefined()
  })
})
