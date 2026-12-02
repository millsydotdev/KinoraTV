import { describe, expect, it } from 'vitest'
import { isImgurUrl } from './mediaUrl'

describe('isImgurUrl', () => {
  it('matches the hostname exactly, including subdomains', () => {
    expect(isImgurUrl('https://imgur.com/image.png')).toBe(true)
    expect(isImgurUrl('https://i.imgur.com/image.png')).toBe(true)
    expect(isImgurUrl('https://imgur.com.attacker.test/image.png')).toBe(false)
    expect(isImgurUrl('https://example.test/imgur.com/image.png')).toBe(false)
    expect(isImgurUrl('not a URL')).toBe(false)
  })
})
