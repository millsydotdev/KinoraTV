import { describe, expect, it } from 'vitest'
import { downloadAdmissionNotice, downloadArtworkForStorage, genericDownloadAddressAllowed, mediaServerDownloadNotice } from './downloadAdmission'

describe('direct download admission', () => {
  it('does not derive permission from a URL and cannot override a provider refusal', () => {
    const url='https://files.example.test/movie.mp4'
    expect(downloadAdmissionNotice(url,'unknown')).toMatch(/not offered/)
    expect(downloadAdmissionNotice(url,'provider-denied')).toMatch(/does not permit/)
    expect(downloadAdmissionNotice(url,'personal-file-unconfirmed')).toMatch(/Confirm/)
    expect(downloadAdmissionNotice(url,'personal-file-confirmed')).toBeNull()
    expect(downloadAdmissionNotice(url,'provider-file')).toBeNull()
  })
  it('rejects adaptive and protected files even when the source claims permission', () => {
    expect(downloadAdmissionNotice('https://files.example.test/video.m3u8','provider-file')).toMatch(/playlist/)
    expect(downloadAdmissionNotice('https://files.example.test/item','provider-file','application/dash+xml')).toMatch(/playlist/)
    expect(downloadAdmissionNotice('https://files.example.test/item.%6d3u8','provider-file')).toMatch(/playlist/)
    expect(downloadAdmissionNotice('https://files.example.test/item%2Elcpl','provider-file')).toMatch(/Protected/)
    expect(downloadAdmissionNotice('https://files.example.test/item.%61csm','personal-file-confirmed')).toMatch(/Protected/)
    expect(downloadAdmissionNotice('https://files.example.test/item.epub','provider-file','application/vnd.readium.lcp.license.v1.0+json')).toMatch(/Protected/)
    expect(downloadAdmissionNotice('https://secret:secret@files.example.test/item.mp4','provider-file')).toMatch(/No supported/)
    expect(downloadAdmissionNotice('https://files.example.test/enclosure?hint=video.m3u8','provider-file','audio/wav')).toBeNull()
  })
  it('refuses unknown or credential-shaped addresses and omits unsafe artwork without rejecting benign id/hint', () => {
    for (const denied of [
      'https://example.com/video.mp4?token=authored-private',
      'https://example.com/video.mp4?X-Amz-Signature=authored-private',
      'https://example.com/video.mp4?unknown=short',
      'https://example.com/video.mp4?id=one&ID=two',
      'https://example.com/video.mp4?hint=a%2Fb',
      'https://example.com/movie/fixture-user/fixture-pass/25.mp4',
      'https://example.com/%74oken/authored-private/video.mp4',
      'https://example.com/public%2Fprivate/video.mp4',
      'https://example.com/token/authored-private/../../video.mp4',
      'https://example.com/token/authored-private/%2e%2e/%2E%2E/video.mp4',
      'https://example.com/tok\nen/authored-private/../../video.mp4',
      'https://example.com/vi\tdeo.mp4',
      'https://example.com/%00video.mp4',
      'https://example.com/video.mp4#authored-private',
      'https://example.com/0123456789abcdef0123456789abcdef/video.mp4',
    ]) {
      expect(genericDownloadAddressAllowed(denied)).toBe(false)
      const notice = downloadAdmissionNotice(denied, 'provider-file')
      expect(notice).toMatch(/Credential-bearing/)
      expect(notice).not.toContain('authored-private')
      expect(downloadArtworkForStorage(denied)).toBeNull()
    }
    const allowed = 'https://example.com/enclosure?id=disc-090&hint=playlist.m3u8'
    expect(genericDownloadAddressAllowed(allowed)).toBe(true)
    expect(downloadAdmissionNotice(allowed, 'provider-file', 'audio/wav')).toBeNull()
    expect(downloadArtworkForStorage('https://example.com/art.jpg')).toBe('https://example.com/art.jpg')
    expect(downloadArtworkForStorage('/assets/cover.jpg')).toBeNull()
  })
  it('does not use media-server playback as a substitute for a secure provider download path', () => {
    expect(mediaServerDownloadNotice('denied')).toMatch(/does not permit/)
    expect(mediaServerDownloadNotice('allowed')).toMatch(/secure media-server downloads are not supported/)
    expect(mediaServerDownloadNotice()).toMatch(/not confirmed/)
  })
})
