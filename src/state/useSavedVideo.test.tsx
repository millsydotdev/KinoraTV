// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { getDownloads, type DownloadItem } from '../lib/native'
import { useSavedVideo } from './useSavedVideo'

vi.mock('../lib/native', () => ({ getDownloads: vi.fn() }))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const saved = {
  id: 'example-video', url: 'https://fixture.example/media.mp4', title: 'Saved film',
  kind: 'movie', extension: 'mp4', artworkUrl: null, status: 'completed',
  downloadedBytes: 40, totalBytes: 40, speedBps: 0, etaSeconds: null,
  errorMessage: null, filePath: null, createdAt: 1, completedAt: 2,
} satisfies DownloadItem

describe('saved video lookup under the active profile', () => {
  it('does not display a late prior-profile result, reuse an earlier profile result, or look up Kids Mode playback', async () => {
    const ref = 'download:example-video/video.mp4'
    let finishPrior!: (items: DownloadItem[]) => void
    let finishCurrent!: (items: DownloadItem[]) => void
    let finishReturn!: (items: DownloadItem[]) => void
    const pending = () => new Promise<DownloadItem[]>((resolve) => { finishPrior = resolve })
    const lookup = vi.mocked(getDownloads)
      .mockImplementationOnce(pending)
      .mockImplementationOnce(() => new Promise((resolve) => { finishCurrent = resolve }))
      .mockImplementationOnce(() => new Promise((resolve) => { finishReturn = resolve }))
    function Fixture({ profile, allowed }: { profile: string; allowed: boolean }) {
      const value = useSavedVideo(ref, profile, allowed)
      return <span>{value.status === 'ready' ? value.item.title : value.status}</span>
    }
    const host = document.createElement('div')
    const root = createRoot(host)
    const render = (profile: string, allowed: boolean) => act(async () => root.render(<Fixture profile={profile} allowed={allowed} />))
    try {
      await render('first', true)
      await render('current', true)
      await act(async () => finishPrior([{ ...saved, title: 'Prior scope' }]))
      expect(host.textContent).toBe('loading')
      await act(async () => finishCurrent([saved]))
      expect(host.textContent).toBe('Saved film')

      await render('kids', false)
      expect(host.textContent).toBe('restricted')
      expect(lookup).toHaveBeenCalledTimes(2)

      await render('current', true)
      expect(host.textContent).toBe('loading')
      await act(async () => finishReturn([]))
      expect(host.textContent).toBe('unavailable')
    } finally {
      await act(async () => root.unmount())
    }
  })
})
