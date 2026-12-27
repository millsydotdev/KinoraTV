import { describe, expect, it } from 'vitest'
import { downloadAdmissionNotice } from './downloadAdmission'
import { createInitialUpdaterState, reduceUpdateCheckResult } from './updaterState'

describe('release boundary regressions', () => {
  it('keeps a failed update check distinct from a successful check', () => {
    const prior = { ...createInitialUpdaterState('0.7.0', 'stable'), lastSuccessfulCheckAt: '2026-01-01T00:00:00.000Z' }
    const next = reduceUpdateCheckResult(prior, null)
    expect(next.stage).toBe('failed')
    expect(next.lastSuccessfulCheckAt).toBe(prior.lastSuccessfulCheckAt)
    expect(next.error).toBeTruthy()
  })

  it.each(['https://fixture.invalid/video%2Em3u8?name=movie.mp4',
    'https://fixture.invalid/book%2Elcpl?name=book.epub'])(
    'refuses a disguised unsupported download even with ownership confirmation: %s',
    url => {
      expect(downloadAdmissionNotice(url, 'personal-file-confirmed')).toBeTruthy()
    },
  )

  it('allows an explicitly confirmed direct file through the frontend admission check', () => {
    expect(downloadAdmissionNotice('https://fixture.invalid/movie.mp4', 'personal-file-confirmed')).toBeNull()
    expect(downloadAdmissionNotice('https://fixture.invalid/movie.mp4', 'personal-file-unconfirmed')).toBeTruthy()
  })
})
