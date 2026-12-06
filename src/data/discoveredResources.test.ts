import { describe, expect, it } from 'vitest'
import { DISCOVERED_RESOURCES } from './discoveredResources'

describe('discovered podcast sources', () => {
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
