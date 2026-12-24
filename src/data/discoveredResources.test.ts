import { describe, expect, it } from 'vitest'
import { DISCOVERED_RESOURCES } from './discoveredResources'

describe('external source art ownership', () => {
  it('never labels authored Kinora sample assets as discovered external source art', () => {
    expect(DISCOVERED_RESOURCES.filter(r => r.artworkUrl && !r.artworkUrl.startsWith('https://'))).toEqual([])
    for (const id of ['res-mov-internet-archive-features', 'res-mov-prelinger-archives', 'res-mov-open-culture', 'res-mov-loc-film-registry']) {
      const record = DISCOVERED_RESOURCES.find(r => r.id === id)!
      expect(record).toBeDefined()
      expect(record.artworkUrl).toBeUndefined()
    }
  })
})

describe('discovered podcast sources', () => {
  it('keeps podcast source identity separate from catalogue verification notes', () => {
    const podcasts = DISCOVERED_RESOURCES.filter((resource) => resource.category === 'podcasts')
    const find = (id: string) => podcasts.find((resource) => resource.id === id)
    expect(find('res-podcasts-abc-rn-hour')).toMatchObject({
      provider: 'ABC Radio National',
      provides: 'Direct ABC feed verified HTTP 200 with daily Australian public radio broadcasts.',
      verificationStatus: 'verified',
    })
    expect(find('res-pod-in-our-time')?.provider).toBe('BBC Radio 4')
    expect(find('res-podcasts-moments-in-sa-history')).toMatchObject({ provider: '' })
    expect(find('res-podcasts-moments-in-sa-history')?.provides).toContain('RSS feed')
    expect(podcasts.filter((resource) => resource.provider && resource.provider === resource.provides)).toEqual([])
  })

  it('uses the live official Radiolab feed artwork and feed metadata', () => {
    const radiolab = DISCOVERED_RESOURCES.find((resource) => resource.id === 'res-pod-radiolab')

    expect(radiolab).toMatchObject({
      url: 'https://feeds.simplecast.com/EmVW7VGp',
      lastVerified: '2026-12-05',
      verificationStatus: 'working',
      artworkUrl: 'https://image.simplecastcdn.com/images/2c9187d6-9dff-4257-bc55-469cf13afd48/60a2cfed-b8ca-460b-abb8-8ab0afb3fa8c/3000x3000/radiolab-showsquare-3000x3000.jpg?aid=rss_feed',
    })
    expect(radiolab?.compatibilityNotes).toContain('not been live-verified')
  })

  it('uses the official Hardcore History image included in its feed metadata', () => {
    const hardcoreHistory = DISCOVERED_RESOURCES.find((resource) => resource.id === 'res-pod-hardcore-history')

    expect(hardcoreHistory).toMatchObject({
      lastVerified: '2026-12-05',
      verificationStatus: 'working',
      artworkUrl: 'https://www.dancarlin.com/graphics/DC_HH_iTunes.jpg',
    })
    expect(hardcoreHistory?.compatibilityNotes).toContain('has not been live-verified')
  })
})
